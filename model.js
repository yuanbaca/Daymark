'use strict';
const Model = (() => {
  const modes={distance:'Maximum distance',count:'Number of areas',capacity:'Visits per day'};
  const statuses={todo:'To call',later:'Follow up',booked:'Booked',pass:'Declined'};
  const isLocated = p=>Number.isFinite(p.lat)&&Number.isFinite(p.lon)&&Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180;
  const iso = d => [d.getFullYear(),('0'+(d.getMonth()+1)).slice(-2),('0'+d.getDate()).slice(-2)].join('-');
  function nextTuesday(){let d=new Date(); d.setDate(d.getDate()+((2-d.getDay()+7)%7||7));return iso(d)}
  function fresh(){return {version:1,settings:{mode:'distance',value:5},visits:[],targets:{},active:0,hours:(typeof Calendar!=='undefined'?Calendar:require('./schedule')).defaults(),blocks:[],history:[],prefs:{}}}
  function record(data) {
    if(data?.frequency&&!data.frequencyStart)data={...data,frequencyStart:iso(new Date()).slice(0,7)+'-01'};
    return {id:Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join(''),name:'',phone:'',address:'',notes:'',county:'',lat:null,lon:null,area:0,status:'todo',date:'',time:'',matched:'',...data};
  }
  // Format an area title only. The offline address index verifies the state and location.
  const stateSuffix=/(?:^|\s)(?:AL|AK|AZ|AR|CA|CO|CT|DE|D\.?C|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|District of Columbia|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming)\.?$/i;
  function cityFrom(address) {
    if(!address)return '';
    const parts=address.trim().replace(/\s+/g,' ')
      .replace(/[\s,]+(?:U\.?S\.?(?:A\.?)?|United States(?: of America)?)$/i,'')
      .replace(/[\s,]+\d{5}(?:-\d{4})?$/,'').split(',').map(x=>x.trim()).filter(Boolean);
    parts.shift(); // Street and house number
    const last=parts.pop()||'';
    const name=last.replace(stateSuffix,'').trim()||parts.pop()||'';
    if(!name||/^(?:\d|#|(?:apt|apartment|suite|unit|bldg|floor)\b|ste\.?\s+#?\d)/i.test(name))return '';
    return /[a-z]/.test(name)&&/[A-Z]/.test(name)?name:name.toLowerCase().replace(/\b[a-z]/g,c=>c.toUpperCase());
  }
  function city(p) {return cityFrom(p.matched)||cityFrom(p.address)}
  function areaName(list) {
    const counts=new Map();
    for(const p of list){const c=city(p); if(c)counts.set(c,(counts.get(c)||0)+1)}
    return [...counts.keys()].sort((a,b)=>counts.get(b)-counts.get(a))[0]||'Local visits';
  }
  function county(name){
    const value=(name||'').trim().replace(/\s+county$/i,'');
    if(/[a-z]/.test(value)&&/[A-Z]/.test(value))return value;
    return value.toLowerCase().replace(/\b[a-z]/g,c=>c.toUpperCase()).replace(/ (Of|And) /g,s=>s.toLowerCase());
  }
  function countyLabel(name){
    const label=county(name);
    return !label||/\b(?:parish|borough|census area|municipality|planning region|district of columbia)$/i.test(label)?label:label+' County';
  }
  function areas(s) {
    let map=new Map();
    for (const p of s.visits) {
      if(!map.has(p.area))map.set(p.area,[]);
      map.get(p.area).push(p);
    }
    return [...map.keys()].sort((a,b)=>(a||Infinity)-(b||Infinity)).map(n=>({n,list:map.get(n),title:n?areaName(map.get(n)):'Review addresses'}));
  }
  function assign(s,visits) {
    let existing=areas(s).filter(a=>a.n), max=existing.at(-1)?.n||0;
    const unresolved=visits.filter(p=>!isLocated(p));
    unresolved.forEach(p=>p.area=0);
    const left=[];
    for(const p of visits.filter(isLocated)){
      const index=Geo.nearestArea(p,existing.map(a=>a.list),s.settings);
      if(index<0) left.push(p);
      else {p.area=existing[index].n; existing[index].list.push(p)}
    }
    for(const list of Geo.split(left,s.settings)){
      max++;
      for(const p of list)p.area=max;
    }
    s.visits.push(...visits);
    if(!s.visits.some(p=>p.area===s.active)||!s.active)s.active=areas(s)[0]?.n||0;
  }
  function remove(s,p){
    s.visits=s.visits.filter(x=>p.id!==x.id);
    if(!s.visits.some(x=>x.area===p.area))delete s.targets[p.area];
    if(!s.visits.some(x=>x.area===s.active))s.active=areas(s)[0]?.n||0;
  }
  function regroup(s,settings) {
    const groups=Geo.split(s.visits.filter(isLocated),settings);
    const old=areas(s).filter(a=>a.n), pairs=[];
    groups.forEach((g,i)=>{
      const freq=new Map();
      for (const p of g) if(p.area) freq.set(p.area,(freq.get(p.area)||0)+1);
      freq.forEach((size,n)=>pairs.push({i,n,size}));
    });
    // Preserve numbers and proposed dates when most members of an area stay together.
    const numbers=new Map(), used=new Set(), targets={};
    for(const {i,n} of pairs.sort((a,b)=>b.size-a.size)) {
      if(!used.has(n)&&!numbers.has(i)){
        numbers.set(i,n);used.add(n);
        if(s.targets[n])targets[n]=s.targets[n];
      }
    }
    let top=old.at(-1)?.n||0;
    groups.forEach((g,i)=>{const n=numbers.get(i)||++top;for(const p of g)p.area=n});
    s.targets=targets;s.settings={...settings};
    if(!s.visits.some(x=>x.area===s.active))s.active=areas(s)[0]?.n||0;
  }
  function matches(raw){
    const data=JSON.parse(raw);
    if(!Array.isArray(data?.result?.addressMatches))throw Error('The address service returned an unexpected result.');
    const items=data.result.addressMatches.map(m=>{
      const c=m.geographies?.Counties?.[0];
      return {exact:m.exact===true&&(!m.kind||m.kind==='address'),kind:m.kind,reason:m.reason||'',correction:m.correctedAddress||'',lat:m.coordinates?.y,lon:m.coordinates?.x,matched:m.matchedAddress||'',county:county(c?.BASENAME||c?.NAME||''),state:m.addressComponents?.state||''}
    }).filter(isLocated);
    if(data.result.reason)items.reason=String(data.result.reason);
    return items;
  }
  function demo() {
    const s=fresh();
    // Synthetic offsets keep the distances useful without tying the sample to a real map.
    const samples=[
      ['Clover Lantern',-.055,-.085,
        ['Sage Lantern','Tansy Mill','Bracken Song','Fern Hollow','Reed Meadow'],
        ['Leslie Ford','Ian Cole','Camila Reyes','Daniel Day','Sylvia Webb']],
      ['Pinefold',.075,-.04,
        ['Pine Weir','Pearl Fern','Heron Bell','Heath Gate','Owl Orchard','Silver Wren'],
        ['Sienna Park','Leo Tucker','Mae Brown','Asha Lane','Ivan Webb','Naomi Hughes']],
      ['Juniper Reach',-.048,.068,
        ['Aster Landing','Birch Compass','Maple Lark','Orchard Finch','Copper Nest','Sorrel Mill','Cedar Fable'],
        ['Jamie Porter','Morgan Ellis','Dana Brooks','Alex Chen','Jordan Hayes','Nora Bell','Sam Rivera']],
      ['Willow Quay',.069,.092,
        ['Lantern Quay','Briar Anchor','Wren Hill','Harebell Walk','Lily Sound','Olive Sail'],
        ['Theo Beck','Jess May','Ivy Reed','Kat Martin','Avery Kim','Max Walker']]
    ];
    const d=nextTuesday(), after=(offset)=>{const a=new Date(d+'T12:00');a.setDate(a.getDate()+offset);return iso(a)};
    samples.forEach(([place,lat,lon,roads,names],j)=>names.forEach((name,i)=>{
      const booked=i===3||i===5;
      s.visits.push(record({id:'demo'+j+i,name,address:(120+j*80+i*47)+' '+roads[i]+[' Ave',' Dr',' Blvd',' St'][i%4]+', '+place,
        phone:'555-01'+(10+j*10+i),area:j+1,lat:lat+[-.009,.011,.002,-.004,.013,-.014,.009][i],
        lon:lon+[.009,.017,-.013,.021,-.014,-.019,-.002][i],
        duration:60,status:booked?'booked':i===2?'later':'todo',notes:i===2?'Call back after 3 pm.':'',
        date:booked?after([-1,1,0,2][j]):'',time:booked?i===3?'10:15':'13:30':''}));
    }));
    for(const [i,f] of [[0,'twice'],[3,'three'],[5,'weekly']]){
      const p=s.visits.find(v=>v.id==='demo2'+i);p.frequency=f;p.frequencyStart=d.slice(0,7)+'-01';
    }
    s.blocks=[{id:'lunch',date:d,time:'12:00',duration:45,label:'Lunch'}];s.active=3;s.targets={1:after(-1),2:after(1),3:d,4:after(2)};return s;
  }
  return {statuses,modes,iso,fresh,record,isLocated,areas,areaName,county,countyLabel,city,assign,remove,regroup,matches,demo};
})();
if(typeof module!=='undefined') module.exports=Model;
