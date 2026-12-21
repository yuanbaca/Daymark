'use strict';
// A code belongs to the saved contact. Event UIDs belong to individual bookings.
// Neither uses the person's initials, address, external ID or general calendar UID.
const CalendarPrivacy=(()=>{
  const enabled=s=>s?.prefs?.calendarPrivacy===true;
  const validCode=x=>typeof x==='string'&&/^[A-HJ-NP-Z]{3}-[2-9]{3}$/.test(x);
  const validUid=x=>typeof x==='string'&&/^[0-9a-f]{32}$/.test(x);
  function newCode(){
    const chars='ABCDEFGHJKLMNPQRSTUVWXYZ';
    const b=crypto.getRandomValues(new Uint8Array(6));
    // Sample uniformly from 24 letters and 8 digits, excluding I, O, 0 and 1.
    let value='';
    for(let i=0;i<3;i++){
      while(b[i]>=240)b[i]=crypto.getRandomValues(new Uint8Array(1))[0];
      value+=chars[b[i]%24];
    }
    return value+'-'+Array.from(b.slice(3),n=>2+n%8).join('');
  }
  const newUid=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
  function assign(rows,key,valid,generate,reserved=new Set()){
    const missing=[];
    for(const row of rows){
      if(!valid(row[key])||reserved.has(row[key]))missing.push(row);
      else reserved.add(row[key]);
    }
    for(const row of missing){
      let candidate;
      do{candidate=generate()}while(reserved.has(candidate));
      reserved.add(candidate);
      row[key]=candidate;
    }
    return missing.length>0;
  }
  function prepare(s){
    if(!enabled(s))return false;
    const clients=s.visits||[];
    const events=[...clients,...(s.history||[])].filter(v=>v.status==='booked').concat(s.blocks||[]);
    const used=new Set(events.flatMap(v=>[v.id,v.calendarUid]));
    const changed=assign(clients,'privateCode',validCode,newCode);
    return assign(events,'privateUid',validUid,newUid,used)||changed;
  }
  function code(s,v){
    const p=v?.ownerId?s.visits.find(p=>p.id===v.ownerId):v;
    return validCode(p?.privateCode)?p.privateCode:'';
  }
  function title(s,v){
    if(!v.status)return 'Busy';
    const value=code(s,v);
    return value?'Visit '+value:'Visit';
  }
  function matches(p,query){
    const term=query.toUpperCase().replace(/^VISIT\s+/,'').replace(/[\s-]/g,'');
    return /^[A-HJ-NP-Z]{3}[2-9]{1,3}$/.test(term)&&validCode(p.privateCode)&&p.privateCode.replace('-','').startsWith(term);
  }
  // Only these fields may cross the export boundary. Never use an ordinary
  // event as a fallback if a code or a repeat appointment cannot be resolved.
  function events(s,rows){
    const owners=new Map(),codes=new Set(),uids=new Set();
    function invalid(){throw Error('Could not verify calendar codes. Review the bookings before exporting.')}
    for(const p of s.visits){
      if(!p.id||owners.has(p.id)||!validCode(p.privateCode)||codes.has(p.privateCode))invalid();
      owners.set(p.id,p.privateCode);
      codes.add(p.privateCode);
    }
    const mapped=[];
    for(const v of rows){
      const block=!v.status&&v.label;
      if(!block&&v.status!=='booked')continue;
      const code=block?'':owners.get(v.ownerId??v.id);
      if(!block&&!code)invalid();
      const {privateUid:uid,date,time,duration,bookedUnitMinutes}=v;
      if(!validUid(uid)||uids.has(uid)||uid===v.calendarUid||uid===v.id)invalid();
      uids.add(uid);
      if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||
         typeof time!=='string'||!/^\d{2}:\d{2}$/.test(time)||!Number.isInteger(duration)||duration<1)
        throw Error('Check the date, time and length of each appointment before exporting.');
      mapped.push({id:uid,date,time,duration,bookedUnitMinutes:Number.isInteger(bookedUnitMinutes)?bookedUnitMinutes:undefined,
        status:block?undefined:'booked',label:block?'Busy':undefined,summary:block?'Busy':'Visit '+code});
    }
    return mapped;
  }
  function panel(s,origin){
    const on=enabled(s);
    return '<div class="privacy-options"><div class="between"><h3>'+ic('lock')+' Calendar privacy</h3>'+
      '<button type="button" data-act="calendarPrivacy" data-id="'+origin+'" role="switch" aria-label="Calendar privacy" aria-checked="'+on+'" class="btn privacy-toggle">'+(on?'On':'Off')+'<i></i></button></div>'+
      '<p class="hint">Use a code like <b>Visit KMP-482</b> on the calendar and in schedule exports. Blocks appear as <b>Busy</b>. Search the code in Clients to find the person.</p>'+
      (on?'<p class="hint">Names stay visible in Clients, call lists and editors. Dates, times and repeat patterns remain visible in exports.</p>':'')+'</div>';
  }
  return {enabled,prepare,code,title,matches,events,panel};
})();
if(typeof module!=='undefined')module.exports=CalendarPrivacy;
