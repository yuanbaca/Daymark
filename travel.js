'use strict';
// A travel decision belongs to one pair of appointments on one day. It
// never belongs to the person, the address, or the app-wide work settings.
const Travel=(()=>{
  const cal=typeof module!=='undefined'?require('./schedule'):Calendar;
  const places=typeof module!=='undefined'?require('./meetings'):Meetings;
  const key=v=>cal.travelKey(v);
  const valid=n=>Number.isInteger(n)&&n>=0&&n<=1439;
  const endpoint=v=>[v.address||'',v.lat??null,v.lon??null];
  const watched=new WeakMap();
  function sync(s){
    if(!s.travel?.length)return;
    const dates=new Set(s.travel.map(r=>r.date)),resolve=places.project(s);
    const items=[...s.visits,...(s.history||[])].filter(v=>v.status==='booked'&&dates.has(v.date))
      .sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time));
    const before=new Map(),seen=new Set();
    for(let i=1;i<items.length;i++){
      const a=items[i-1],b=items[i];
      if(a.date===b.date)before.set(key(b),[a,b]);
    }
    s.travel=s.travel.filter(r=>{
      const pair=before.get(r.to);
      if(!pair||key(pair[0])!==r.from||pair[1].date!==r.date||seen.has(r.to)||
        !valid(r.drive)||!valid(r.extra)||typeof r.waive!=='boolean'||!(r.waive||r.drive||r.extra))return false;
      seen.add(r.to);
      // A client edit or a linked list can change a primary location. Mark
      // the saved trip for review. Never duplicate locations in saved rules.
      const points=JSON.stringify(pair.map(v=>endpoint(resolve(v))));
      if(watched.has(r)&&watched.get(r)!==points)r.review=true;
      watched.set(r,points);
      return true;
    });
    if(!s.travel.length)delete s.travel;
  }
  function commit(s,prior,booked,rules){
    const uid=key(booked);
    const rest=(s.travel||[]).filter(r=>r.from!==prior&&r.to!==prior&&r.from!==uid&&r.to!==uid);
    for(const r of rules){
      rest.push({date:booked.date,from:r.from===prior?uid:r.from,to:r.to===prior?uid:r.to,
        drive:r.drive,extra:r.extra,waive:r.waive});
    }
    if(rest.length){s.travel=rest;sync(s)}
    else delete s.travel;
  }
  function choice(gaps,len,prev,next){
    const start=prev?.end??0,end=next?.start??1440;
    const fits=gaps.map(g=>({first:Math.max(g.start,start),last:Math.min(g.end,end)-len})).filter(g=>g.first<=g.last);
    if(!fits.length)return null;
    const first=fits[0].first,last=fits.at(-1).last;
    const round=prev?Math.ceil(first/15)*15:Math.floor(last/15)*15;
    const at=fits.some(f=>round>=f.first&&round<=f.last)?round:prev?first:last;
    return {first,last,at};
  }
  // The panel owns its draft only for the lifetime of the booking dialog.
  function mount(v,client,rerender){
    const root=$('#bookingTravel'),uid=key(v),gap=state.hours.gap,original=JSON.stringify(endpoint(v.meeting||client));
    const drafts=new Map();
    let events=[],index=0,date='',place='',prev,next,chosen=null,drawn='',review=false;
    const visitName=e=>CalendarPrivacy.enabled(state)?CalendarPrivacy.title(state,e.v):e.v.name||'Visit';
    const compact=e=>visitName(e).slice(0,44);
    const stored=()=>place===original?(state.travel||[]).filter(r=>r.date===date&&(r.from===uid||r.to===uid)):[];
    const tag=(from,to)=>JSON.stringify([from,to]);
    const adjacent=(from,to)=>drafts.get(tag(from,to))||stored().find(r=>r.from===from&&r.to===to);
    const separation=(side,e)=>{
      const prior=side==='in',from=prior?key(e.v):uid,to=prior?uid:key(e.v);
      const rule=adjacent(from,to);
      review=review||!!rule?.review;
      const label=(prior?'From ':'To ')+compact(e);
      const when=prior?'Ends at '+cal.fmt(e.end):'Starts at '+cal.fmt(e.start);
      const number=(k,title,val)=>`<label class="field">${title}<input type="number" min="0" max="1439" step="1" inputmode="numeric" placeholder="0" id="${k}${side}" value="${val||''}" aria-label="${esc(label+' · '+title)}"></label>`;
      return `<div class="travel-leg" data-leg="${side}">
        <div class="travel-caption"><b>${esc(label)}</b><small>${when}</small></div>
        ${number('drive','Drive (min)',rule?.drive)}${number('extra','Extra (min)',rule?.extra)}
        <label class="travel-skip"><input id="waive${side}" type="checkbox" ${rule?.waive&&!rule.review?'checked':''} aria-label="${esc('Skip the usual gap '+label.toLowerCase())}"><span>Skip ${gap} min gap<small>Same location</small></span></label>
      </div>`;
    };
    function draw(){
      prev=events[index-1];next=events[index];review=false;
      root.hidden=!events.length;
      if(root.hidden){root.replaceChildren();return}
      const options=Array.from({length:events.length+1},(_,i)=>{
        const a=events[i-1],b=events[i];
        const label=(a?'After '+cal.fmt(a.end):'Before '+cal.fmt(b.start))+(a&&b?' · before '+cal.fmt(b.start):'');
        return `<option value="${i}" ${index===i?'selected':''}>${label}</option>`;
      }).join('');
      const rows=(prev?separation('in',prev):'')+(next?separation('out',next):'');
      const changed=(state.travel||[]).some(r=>r.date===date&&(r.from===uid||r.to===uid))&&place!==original;
      const split=prev&&next&&(state.travel||[]).some(r=>r.date===date&&r.from===key(prev.v)&&r.to===key(next.v));
      root.innerHTML=`<div class="travel-top"><h3>${ic('route')}Travel & spacing</h3>
        <select id="travelWindow" aria-label="Place this visit between appointments">${options}</select></div>
        ${rows}
        <div class="hint travel-hint">Drive and extra minutes (like parking) ${gap?'count toward the usual gap. Skipping the gap keeps any minutes you enter.':'are optional. Your usual gap is zero.'}</div>
        ${review||changed||split?`<div class="warning">${review?'A meeting place changed. Check these times and the gap before saving.':changed?'New location. Check travel again for this visit.':'This booking will replace the trip between these visits. Check both travel times.'}</div>`:''}
        <div class="travel-offer"><div id="travelResult" role="status"></div><button type="button" class="btn" id="useTravelTime" hidden></button></div>`;
      if(!gap)for(const box of root.querySelectorAll('.travel-skip'))box.hidden=true;
      $('#travelWindow').onchange=()=>{
        index=+val('travelWindow');rerender(true,'place');
      };
      for(const input of root.querySelectorAll('input'))input.oninput=()=>rerender(true,'travel');
      $('#useTravelTime').onclick=()=>{
        if(chosen===null)return;
        $('#time').value=cal.clock(chosen);
        rerender(true,'time');
      };
    }
    function read(){
      const rules=[],params=stored().filter(r=>!drafts.has(tag(r.from,r.to))).concat([...drafts.values()].filter(r=>r.drive||r.extra||r.waive));
      let error='';
      for(const [side,e] of [['in',prev],['out',next]]){
        if(!e)continue;
        const readNumber=k=>{
          const input=$('#'+k+side);
          if(!input.validity.valid||!valid(+input.value))error='Enter travel and extra time in whole minutes from 0 to 1,439.';
          return +input.value;
        };
        const from=side==='in'?key(e.v):uid,to=side==='in'?uid:key(e.v);
        const r={date,from,to,drive:readNumber('drive'),extra:readNumber('extra'),waive:$('#waive'+side).checked};
        const pos=params.findIndex(x=>x.from===from&&x.to===to);
        if(pos>=0)params.splice(pos,1);
        if(!error)drafts.set(tag(from,to),r);
        if(r.waive||r.drive||r.extra){rules.push(r);params.push(r)}
      }
      return {params,rules,error,uid};
    }
    function prepare(d,t,meeting,source){
      const point=JSON.stringify(endpoint(meeting||client));
      const changed=d!==date||point!==place;
      if(changed){
        drafts.clear();date=d;place=point;
        events=cal.validDate(d)?cal.day(state,d,v.id).filter(e=>e.kind==='visit'):[];
      }
      if(changed||(source==='time'&&t)){
        index=t?events.filter(e=>e.start<cal.min(t)).length:events.length;
      }
      const signature=JSON.stringify([d,point,index]);
      if(drawn!==signature){drawn=signature;draw()}
      return read();
    }
    function within(t,len){
      if(!t||!len)return true;
      const at=cal.min(t);
      return (!prev||at>=prev.end)&&(!next||at+len<=next.start);
    }
    function preview(gaps,t,len,plan,source){
      chosen=null;
      if(!events.length)return;
      const out=$('#travelResult'),use=$('#useTravelTime');
      use.hidden=true;out.textContent='';
      if(!len||plan.error)return;
      const pick=choice(gaps,len,prev,next);
      if(!pick){
        out.textContent='No full visit fits here. Try a different gap, length or date.';
        return;
      }
      const before=plan.rules.find(r=>r.to===uid),after=plan.rules.find(r=>r.from===uid);
      let at=pick.at;
      if(prev&&before?.waive&&pick.first===prev.end)at=pick.first;
      else if(next&&after?.waive&&pick.last+len===next.start&&(!prev||!before))at=pick.last;
      chosen=at;
      const parts=[];
      if(prev){
        const drive=before?.drive||0,ready=prev.end+cal.travelGap(state,before);
        if(drive&&ready===pick.first)parts.push('Arrive around '+cal.fmt(prev.end+drive));
        parts.push('Earliest start '+cal.fmt(pick.first));
      }
      if(next&&(!prev||pick.first!==pick.last))parts.push('Start by '+cal.fmt(pick.last));
      if(source==='place')$('#time').value=t=cal.clock(at);
      use.hidden=cal.clock(at)===t;
      use.textContent='Use '+cal.fmt(at);
      out.textContent=parts.join(' · ');
    }
    root.readTravel=()=>{const plan=read();return {...plan,within}};
    return {prepare,preview,within};
  }
  return {sync,commit,choice,mount};
})();
if(typeof module!=='undefined')module.exports=Travel;
