'use strict';
// Roster.csv(state) creates one row per client for Add visits or Linked CSV.
// The caller handles the unencrypted save dialog. Never export bookings,
// activity history, case-specific fields, tokens or application settings here.
const Roster=(()=>{
  const normalize=value=>String(value??'').trim().toLowerCase().replace(/\s+/g,' ');
  function ids(visits){
    const used=new Set(), result=new Map();
    // Reserve existing IDs first. Older one-time imports could repeat an ID.
    // The same client retains it even if a different area is selected or sorted.
    const clients=[...visits].sort((a,b)=>String(a.id).localeCompare(String(b.id)));
    for(const p of clients){
      const id=String(p.csvId||p.clientId||'').trim(), key=normalize(id);
      if(key&&id.length<=100&&!used.has(key)){
        result.set(p.id,id);
        used.add(key);
      }
    }
    for(const p of clients)if(!result.has(p.id)){
      // Every manually created contact has a persistent random local ID.
      const base='DM-'+p.id;
      let id=base,n=1;
      while(used.has(normalize(id)))id=base+'-'+(++n);
      result.set(p.id,id);
      used.add(normalize(id));
    }
    return result;
  }
  function coordinate(n){
    if(!Number.isFinite(n))return '';
    // The import format requires plain decimal coordinates near zero too.
    const [digits,power]=String(n).split('e-');
    return power?(n<0?'-':'')+'0.'+'0'.repeat(Number(power)-1)+digits.replace(/[-.]/g,''):digits;
  }
  function csv(state){
    const intake=typeof module!=='undefined'&&module.exports?require('./import'):Intake;
    const keys=ids(state.visits);
    const columns=['Client ID','Name','Address','Phone','County','Latitude','Longitude','Notes',
      'Frequency','Track From','Weekly Count','Different Weeks','Units'];
    // Keep the original short header for planners without contact labels or
    // extra details. Only emit numbered columns that someone actually uses.
    const extras=[];
    function add(label,value){columns.push(label);extras.push(value)}
    if(state.visits.some(p=>p.phoneLabel))add('Phone Label',p=>p.phoneLabel);
    if(state.visits.some(p=>p.addressLabel))add('Address Label',p=>p.addressLabel);
    const size=f=>Math.max(0,...state.visits.map(p=>p[f]?.length||0));
    const phones=size('phones'),addresses=size('addresses');
    for(let i=0;i<phones;i++){
      add('Phone '+(i+2),p=>p.phones?.[i]?.number);
      add('Phone '+(i+2)+' Label',p=>p.phones?.[i]?.label);
    }
    for(let i=0;i<addresses;i++){
      const location='Location '+(i+2);
      add(location,p=>p.addresses?.[i]?.address);
      add(location+' Label',p=>p.addresses?.[i]?.label);
      add(location+' County',p=>p.addresses?.[i]?.county);
      add(location+' Latitude',p=>coordinate(p.addresses?.[i]?.lat));
      add(location+' Longitude',p=>coordinate(p.addresses?.[i]?.lon));
    }
    const rows=state.visits.map(p=>[
      keys.get(p.id),p.name,p.address,p.phone,p.county,coordinate(p.lat),coordinate(p.lon),p.notes,
      p.frequency===''?'as needed':p.frequency,p.frequencyStart,p.weeklyCount,
      p.differentWeeks==null?'':p.differentWeeks?'yes':'no',p.units||'',...extras.map(value=>value(p))
    ]);
    return intake.csv([columns,...rows],{roster:true});
  }
  return {csv,ids};
})();
if(typeof module!=='undefined')module.exports=Roster;
