'use strict';
// The company sets how long one unit lasts. The contact stores the customary
// unit count. Saved appointments always keep their own duration and unit size.
const Units=(()=>{
  const positive=x=>Number.isInteger(x)&&x>0;
  function minutes(s){
    const m=s?.hours?.unitMinutes;
    return positive(m)&&m<=1440?m:15;
  }
  const valid=(s,n)=>(typeof n==='number'||typeof n==='string')&&positive(Number(n))&&Number(n)*minutes(s)<1440;
  function defaultMinutes(s){
    return positive(s?.hours?.duration)?s.hours.duration:60;
  }
  function count(s,p){
    if(positive(+p?.units))return +p.units;
    return defaultMinutes(s)/minutes(s);
  }
  function duration(s,p){return Math.round(count(s,p)*minutes(s))}
  function describe(n,m){
    const k=n/m;
    return (positive(k)?k+(k===1?' unit':' units')+' · ':'')+n+' min';
  }
  function preferred(s,p){return describe(duration(s,p),minutes(s))}
  function bookedMinutes(s,v){return positive(v?.bookedUnitMinutes)?v.bookedUnitMinutes:15}
  function label(s,v){
    if(v?.status==='booked'&&positive(v.duration))return describe(v.duration,bookedMinutes(s,v));
    return preferred(s,v);
  }
  // Fit a real mix of client lengths into free windows. Prefer shorter
  // visits when choosing a count. Never promise a partial slot.
  function fit(open,lengths,gap){
    const queue=lengths.slice().sort((a,b)=>a-b);
    let next=0,freeAt=0;
    for(const w of open){
      let at=Math.max(w.start,freeAt);
      while(next<queue.length && at+queue[next]<=w.end){
        at+=queue[next++]+gap;
        freeAt=at;
      }
    }
    return next;
  }
  function totals(s,date){
    const prefix=date.slice(0,7);
    let units=0,scheduled=0,visits=0,legacy=0;
    for(const v of [...s.visits,...(s.history||[])]){
      if(v.status!=='booked'||v.date?.slice(0,7)!==prefix)continue;
      const count=v.duration/bookedMinutes(s,v);
      if(positive(count))units+=count;
      else legacy++;
      scheduled+=v.duration;visits++;
    }
    return {units,scheduled,visits,legacy,target:s.hours.monthlyUnits||0};
  }
  const durationText=n=>(n>=60?Math.floor(n/60)+'h ':'')+(n%60||!n?(n%60)+'m':'');
  function monthPanel(s,date){
    const {units,scheduled,visits,legacy,target}=totals(s,date);
    const month=new Date(date+'T12:00:00').toLocaleString('en-US',{month:'long'});
    return `<section class="unit-meter" aria-label="Monthly units scheduled">
      <b>${month} · ${units}${target?' / '+target:''} units booked</b>
      ${target?`<progress value="${Math.min(units,target)}" max="${target}" aria-label="Scheduled units"></progress><span>${units>=target?'Goal met':(target-units)+' to go'}</span>`:''}
      <span>${num(visits,'visit')} · ${durationText(scheduled)}</span>
      ${legacy?'<span title="Older appointments not divisible by 15 minutes are included only in time totals.">'+legacy+' prior visits in minutes only</span>':''}
      ${btn('unitGoal',target?'Edit goal':'Set goal','gear','link')}
    </section>`;
  }
  return {minutes,valid,count,duration,preferred,bookedMinutes,describe,label,fit,totals,monthPanel,durationText};
})();
if(typeof module!=='undefined')module.exports=Units;
