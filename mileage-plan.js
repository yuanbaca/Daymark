'use strict';
// A day's travel follows appointment order. Personal blocks never become destinations.
// Places and saved totals live only in the encrypted planner. Trip geometry is transient.
const MileagePlan=(()=>{
  const node=typeof module!=='undefined';
  const cal=node?require('./schedule'):Calendar, geo=node?require('./geo'):Geo;
  const located=p=>!!p&&Number.isFinite(p.lat)&&Number.isFinite(p.lon)&&Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180;
  const preset=k=>k==='home'||k==='office';
  const distance=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
  const round=n=>Math.round((n+Number.EPSILON)*10)/10;
  const asMiles=n=>distance(n)?round(n).toFixed(1)+' mi':'—';
  function actual(value){
    const t=String(value??'').trim();
    if(!t)return null;
    if(!/^\d{1,4}(\.\d)?$/.test(t))throw Error('Enter miles from 0 to 9999.9, with up to one decimal place.');
    return Number(t);
  }
  function clean(p){
    return located(p)?{address:String(p.address||'').trim().slice(0,500),lat:p.lat,lon:p.lon}:null;
  }
  function draft(s,date){
    const m=s.mileage||{},saved=m.days?.[date];
    const start=saved?.start??(preset(m.preferred)&&m.places?.[m.preferred]?m.preferred:'');
    const finish=saved?.finish||'last';
    return {start,finish,actual:saved?.actual??null,places:{home:clean(m.places?.home),office:clean(m.places?.office)},
      startPlace:clean(saved?.startPlace),finishPlace:clean(saved?.finishPlace)};
  }
  function endpoint(plan,side){
    const choice=plan[side];
    if(choice==='return'&&side==='finish')return endpoint(plan,'start');
    return preset(choice)?plan.places[choice]:choice==='custom'?plan[side+'Place']:null;
  }
  // A meeting point overrides the current contact pin only for this visit.
  // An unpinned alternate must never silently become a trip to the home.
  const destination=(v,owner)=>owner&&(v.meeting||owner);
  function visits(s,date){
    const owners=new Map(s.visits.map(v=>[v.id,v]));
    return cal.day(s,date).filter(e=>e.kind==='visit'&&e.v.status==='booked').map(({v})=>{
      const owner=owners.get(v.ownerId||v.id),point=destination(v,owner);
      return {id:v.id,clientId:owner?.id,time:v.time,source:v,client:owner,point:located(point)?point:null};
    });
  }
  function route(s,date,plan){
    const list=visits(s,date);
    const stops=[{role:'start',point:endpoint(plan,'start')},...list];
    if(plan.finish!=='last'&&list.length)stops.push({role:'finish',point:endpoint(plan,'finish')});
    return {date,stops,count:list.length};
  }
  // One request per adjacent pair so cancel, lock and changing the day can
  // interrupt a long trip. Never bridge two stops across an unlocated visit.
  async function measure(trip,road,active=()=>true,progress=()=>{}){
    const legs=[],cache=new Map();
    let sum=0,direct=0,missing=0,unrouted=0;
    for(let i=1;i<trip.stops.length;i++){
      if(!active())return null;
      const a=trip.stops[i-1].point,b=trip.stops[i].point;
      let miles=null,line=null;
      if(located(a)&&located(b)){
        line=geo.miles(a,b);
        direct+=line;
        const coords=[a.lat,a.lon,b.lat,b.lon],key=coords.join(',');
        if(line===0)miles=0;
        else if(cache.has(key))miles=cache.get(key);
        else {
          try{
            const value=await road(coords);
            if(distance(value)&&value>0&&value+0.002>=line*.995)miles=value;
          }catch{}
          if(!active())return null;
          cache.set(key,miles);
        }
        if(miles===null)unrouted++;
        else sum+=miles;
      }else missing++;
      legs.push({miles,line});progress(legs);
    }
    const estimate=!trip.count||missing||unrouted?null:round(sum);
    return {legs,estimate,direct:trip.count&&!missing?round(direct):null,missing,unrouted};
  }
  function save(s,date,plan,result,n){
    const recorded=actual(plan.actual);
    if(!cal.validDate(date))throw Error('Choose a valid date.');
    const manualOnly=!plan.start&&recorded!==null&&result==null;
    if(!manualOnly&&(!located(endpoint(plan,'start'))||
       (plan.finish!=='last'&&!located(endpoint(plan,'finish')))))throw Error('Choose a start and finish, or enter manual miles.');
    const m=s.mileage??={};
    m.places={};
    for(const k of ['home','office'])if(located(plan.places[k]))m.places[k]=clean(plan.places[k]);
    if(preset(plan.start))m.preferred=plan.start;
    const record={start:plan.start,finish:manualOnly?'last':plan.finish,visits:n,actual:recorded,
      estimate:!manualOnly&&n>0&&distance(result?.estimate)?round(result.estimate):null};
    for(const side of ['start','finish'])if(record[side]==='custom')record[side+'Place']=clean(plan[side+'Place']);
    (m.days??={})[date]=record;
    sync(s);
  }
  // Drop only the affected estimate when an appointment, pin or shortcut
  // changes. Keep actual miles entered by the user. No client list is copied
  // into mileage records or persisted as a route fingerprint.
  const seen=new WeakMap();
  function sync(s){
    const days=s.mileage?.days;
    if(!days)return;
    const owners=new Map(s.visits.map(p=>[p.id,p])),byDay=new Map();
    for(const v of [...s.visits,...(s.history||[])]){
      if(v.status!=='booked'||!days[v.date])continue;
      const p=destination(v,v.ownerId?owners.get(v.ownerId):v);
      if(!byDay.has(v.date))byDay.set(v.date,[]);
      byDay.get(v.date).push([v.time,v.id,p?.lat,p?.lon]);
    }
    for(const [date,rec] of Object.entries(days)){
      if(rec.stale)continue;
      const items=byDay.get(date)||[];
      const plan=draft(s,date);
      const endpoints=['start','finish'].map(side=>{const p=endpoint(plan,side);return [p?.lat,p?.lon]});
      const shape=JSON.stringify([endpoints,items.sort((a,b)=>a[0].localeCompare(b[0]))]);
      if(items.length!==rec.visits||seen.has(rec)&&seen.get(rec)!==shape){
        rec.estimate=null;rec.stale=true;
      }
      seen.set(rec,shape);
    }
  }
  // One mileage value per day for reporting. Zero is an explicit override.
  function reported(rec){
    if(distance(rec?.actual))return {miles:rec.actual,source:'Manual'};
    if(!rec?.stale&&distance(rec?.estimate))return {miles:rec.estimate,source:'Estimate'};
    return {miles:null,source:'Missing'};
  }
  function badge(s,date){
    const rec=s.mileage?.days?.[date];
    if(distance(rec?.actual))return asMiles(rec.actual)+' actual';
    if(distance(rec?.estimate))return asMiles(rec.estimate)+' est.';
    if(typeof currentRegion!=='undefined'&&(!currentRegion.ready||demo))return 'Enter miles';
    return rec?.stale?'Recalculate':'Estimate';
  }
  function month(s,date){
    const rows=Object.entries(s.mileage?.days||{}).filter(([d])=>cal.validDate(d)&&d.slice(0,7)===date.slice(0,7))
      .sort(([a],[b])=>a.localeCompare(b)).map(([d,r])=>({date:d,visits:r.stale?null:r.visits,
        estimate:!r.stale&&distance(r.estimate)?r.estimate:null,actual:distance(r.actual)?r.actual:null,stale:!!r.stale,...reported(r)}));
    function total(key){
      const recorded=rows.filter(r=>distance(r[key]));
      return {count:recorded.length,miles:recorded.length?round(recorded.reduce((n,r)=>n+r[key],0)):null};
    }
    return {rows,estimated:total('estimate'),actual:total('actual'),reported:total('miles')};
  }
  function forSheet(s,date,includeEstimates=false){
    return month(s,date).rows.filter(r=>r.source==='Manual'||includeEstimates&&r.source==='Estimate')
      .map(r=>({date:r.date,miles:r.miles}));
  }
  function csv(s,date){
    const intake=node?require('./import'):Intake;
    return intake.csv([['Date','Scheduled visits','Estimated miles','Actual miles','Miles used','Source'],
      ...month(s,date).rows.map(r=>[r.date,Number.isInteger(r.visits)?r.visits:'',r.estimate?.toFixed(1)??'',r.actual?.toFixed(1)??'',r.miles?.toFixed(1)??'',r.source])]);
  }
  return {draft,endpoint,route,visits,measure,actual,save,month,csv,reported,forSheet,badge,asMiles,sync,located,preset};
})();
if(typeof module!=='undefined')module.exports=MileagePlan;
