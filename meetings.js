'use strict';
// A client's main address stays linked to their contact record. A different
// meeting point belongs to one booking, even if a preset is later changed.
const Meetings=(()=>{
  const geo=typeof module!=='undefined'?require('./geo'):Geo;
  const model=typeof module!=='undefined'?require('./model'):Model;
  const owner=(s,v)=>v.ownerId?s.visits.find(p=>p.id===v.ownerId):v;
  function snapshot(p){
    const pinned=model.isLocated(p);
    return {id:String(p.id||''),label:String(p.label||'Other'),address:String(p.address||''),
      lat:pinned?p.lat:null,lon:pinned?p.lon:null,county:String(p.county||''),matched:String(p.matched||'')};
  }
  const same=(a,b)=>a.address===b.address&&a.lat===b.lat&&a.lon===b.lon;
  function options(s,v){
    const p=owner(s,v);
    if(!p)throw Error('This client is no longer available.');
    const items=[{point:p,label:p.addressLabel||'Primary',meeting:null}];
    function add(place,previous=false){
      const point=snapshot(place);
      items.push({point,label:point.label,meeting:point,previous});
      return items.length-1;
    }
    for(const entry of p.addresses||[])if(entry.address||model.isLocated(entry))add(entry);
    const office=s.mileage?.places?.office;
    if(office&&model.isLocated(office)&&!items.some(item=>same(item.point,office)))
      add({...office,id:'office',label:'Office'});
    let selected=0;
    if(v.meeting){
      selected=items.findIndex(o=>o.meeting&&o.label===v.meeting.label&&same(o.point,v.meeting));
      if(selected<0)selected=add(v.meeting,true);
    }
    return {items,selected};
  }
  // Assign an alternate pin to an existing geographic area for display and
  // suggestions only. This never changes the contact list or consumes capacity.
  function areaResolver(s){
    const known=new Map();
    let groups;
    return point=>{
      if(!model.isLocated(point))return 0;
      const key=point.lat+','+point.lon;
      if(!known.has(key)){
        if(!groups){
          const index=new Map();
          for(const p of s.visits)if(p.area&&model.isLocated(p)){
            if(!index.has(p.area))index.set(p.area,[]);
            index.get(p.area).push(p);
          }
          groups=[...index.values()];
        }
        const settings=s.settings?.mode==='distance'?{mode:'distance',value:s.settings.value}:{mode:'count',value:1};
        const at=geo.nearestArea(point,groups,settings);
        known.set(key,at<0?0:groups[at][0].area);
      }
      return known.get(key);
    };
  }
  // Project only when displaying or exporting visits. Never copy a place's
  // id, label or any arbitrary imported properties into the appointment.
  function project(s){
    const areaFor=areaResolver(s);
    let owners;
    return v=>{
      if(v.status!=='booked'||(!v.meeting&&!v.ownerId))return v;
      let p=v;
      if(v.ownerId){
        owners??=new Map(s.visits.map(c=>[c.id,c]));
        p=owners.get(v.ownerId);
        if(!p)return v;
      }
      const point=v.meeting||p;
      const area=v.meeting?areaFor(point):p.area;
      return {...v,name:p.name,phone:p.phone,area,address:point.address,county:point.county,
        lat:point.lat,lon:point.lon,matched:point.matched};
    };
  }
  return {owner,snapshot,options,areaResolver,project};
})();
if(typeof module!=='undefined')module.exports=Meetings;
