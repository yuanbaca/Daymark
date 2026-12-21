let proposed=null;
function grouping(){
  const points=state.visits.filter(M.isLocated),mode=state.settings.mode;
  if(!points.length)return snack('Locate at least one address before grouping visits.');
  const defaults={distance:5,count:Math.min(points.length,4),capacity:6};defaults[mode]=state.settings.value;
  const words={distance:'Limit the distance in miles between any two visits.',count:'Create this many compact areas. Sizes may vary.',capacity:'Limit the number of visits in each area.'};
  modal('Compare groupings',`<p>Try a limit for each method, then choose a plan. Distances are straight-line miles. County lines do not split nearby visits.</p>
    ${Recommend.panel(points)}<div class="options">${Object.entries(M.modes).map(([k,v])=>`<div class="opt" data-mode="${k}">
    <label class="row"><input type="radio" value="${k}" name="mode" ${mode===k?'checked':''}><strong>${v}</strong></label>
    <small class="grow">${words[k]}</small>
    <input aria-label="${v}" type="number" id="mode-${k}" value="${defaults[k]}" min="${k==='distance'?'.1':'1'}" step="${k==='distance'?'.5':'1'}">
    <div id="result-${k}"></div></div>`).join('')}</div>
    <div id="comparison" class="stack"></div><p class="hint">Confirmed appointments stay put. Area numbers and proposed dates follow the largest matching groups where possible. Check the proposed days after applying. Unlocated addresses stay in review.</p>`,foot('regroup','Apply grouping'),true);
  for(const el of $$('.opt')) {
    el.onclick=()=>{el.querySelector('[type=radio]').checked=true;compare()};
    el.oninput=()=>{el.querySelector('[type=radio]').checked=true;compare()};
  }
  compare();
}
function compare(){
  const selected=$('[name=mode]:checked').value;
  const points=state.visits.filter(M.isLocated);
  proposed=null; $('#comparison').innerHTML='';
  for(const mode in M.modes){
    const value=Number(val('mode-'+mode)), out=$('#result-'+mode);
    out.parentNode.classList.toggle('on',selected===mode);
    if(mode==='distance'?!(value>=.1&&value<=5000):!Number.isInteger(value)||value<1||value>(mode==='count'?points.length:1000)){
      out.innerHTML='<small class="error">Enter '+(mode==='distance'?'0.1 to 5,000 miles':mode==='count'?'1 to '+points.length:'1 to 1,000')+'</small>';continue;
    }
    const groups=Geo.split(points,{mode,value});
    const spreads=groups.map(g=>Geo.span(g)),sizes=groups.map(g=>g.length);
    out.innerHTML=`<b>${num(groups.length,'area')}</b><br><small>${Math.min(...sizes)===Math.max(...sizes)?num(sizes[0],'visit'):Math.min(...sizes)+'–'+Math.max(...sizes)+' visits'} each<br>Up to ${Math.max(...spreads).toFixed(1)} mi across</small>`;
    if(selected===mode) {
      proposed={mode,value};
      $('#comparison').innerHTML=`<h3>${M.modes[mode]} preview</h3><div class="scroll"><table><thead><tr><th>Near</th><th>Visits</th><th>Farthest pair</th></tr></thead><tbody>${groups.map((g,i)=>`<tr><td>${esc(M.areaName(g))}</td><td>${g.length}</td><td>${spreads[i].toFixed(1)} mi</td></tr>`).join('')}</tbody></table></div>`;
    }
  }
  $('[data-act=regroup]').disabled=!proposed;
}
function hours(){return Suggest.hours()}
function findContact(slot=null) {
  const picking=slot!==null;
  const list=state.visits.filter(v=>!picking||v.status!=='pass').sort((a,b)=>Number(b.area===state.active)-Number(a.area===state.active));
  modal(picking?'Choose a visit':'Find a contact',`${picking?'<div class="infobox">'+pretty(day,true)+(slot?' · '+C.fmt(slot):'')+' · Current area first</div>':''}${field('Name, phone, address or calendar code','query','','search','autofocus')}<div class="scroll" id="results"></div>`,picking?btn('blockAt','Block time instead','plus','link',slot):'');
  function update(){
    const q=val('query').toLowerCase(),digits=/^[+()\d .-]+$/.test(q)?q.replace(/\D/g,''):'';
    const matches=p=>!q||CalendarPrivacy.matches(p,q)||[p.name,p.phone,p.phoneLabel,p.address,p.addressLabel,p.csvId,
      'Area '+p.area,p.county,...(p.phones||[]).flatMap(x=>[x.label,x.number]),
      ...(p.addresses||[]).flatMap(x=>[x.label,x.address,x.county])].join(' ').toLowerCase().includes(q)||
      digits&&[p.phone,...(p.phones||[]).map(x=>x.number)].some(n=>(n||'').replace(/\D/g,'').includes(digits));
    $('#results').innerHTML=list.filter(matches).map(p=>`<button class="pick" data-act="${picking?'pickVisit':'edit'}" data-id="${p.id}" data-slot="${slot||''}"><div class="namewrap grow"><b>${esc(p.name||p.address)}</b> ${CalendarPrivacy.code(state,p)?'<small class="client-code">'+CalendarPrivacy.code(state,p)+'</small>':''}<small>${esc(p.name?p.address:p.phone)}</small>${picking?'<small>'+Units.preferred(state,p)+'</small>':''}</div><small>${picking&&p.frequency?Frequency.progress(state,p,day).missing+' missing · ':''}${p.area?'Area '+p.area:'Unassigned'}</small>${ic('right')}</button>`).join('')||'<div class="nothing">No matching '+(picking?'available ':'')+'visits.</div>';
  }
  $('#query').oninput=update;update();
}
function appointment(id,block=false,slot='',suggesting=false){return Suggest.appointment(id,block,slot,suggesting)}
function saveEvent(id,block){
  const prior=!block&&get(id);
  if(prior?.seen)return fail('Undo Seen before editing this visit.');
  const date=val('visitdate'),time=val('time'),duration=block?+val('duration'):Suggest.bookingMinutes(id);
  const moved=prior?.status==='booked'&&(prior.date!==date||prior.time!==time);
  if(!moved&&$('#visitdate').dataset.rescheduling)return fail('Choose a different date or start time to reschedule this visit.');
  if(!block&&!duration)return fail('Enter a whole number of units for this appointment.');
  const travel=block?null:$('#bookingTravel').readTravel();
  if(travel?.error)return fail(travel.error);
  const issue=C.check(state,date,time,duration,id,block,new Date(),travel?.params);if(issue)return fail(issue);
  if(travel&&!travel.within(time,duration))return fail('Choose a start in the selected gap or select another pair of visits.');
  if(block) {
    const b=state.blocks.find(b=>b.id===id)||{id:M.record().id};
    Object.assign(b,{date,time,duration,label:val('label')||'Busy'});
    if(!id)state.blocks.push(b);
  } else {
    const change=moved&&typeof Outcomes!=='undefined'&&Outcomes.snapshot(prior,'moved',date,time);
    const p=Clients.save(id,{date,time,duration,bookedUnitMinutes:Suggest.bookingRate(id),meeting:Suggest.bookingMeeting(),
      replacementUid:$('#visitdate').replacementUid});
    Travel.commit(state,travel.uid,p,travel.rules);
    if(change)(state.outcomes??=[]).push(change);
    const area=Meetings.project(state)(p).area;
    if(typeof Planning!=='undefined')Planning.booked(date,area);
    else if(area&&!state.targets[area])state.targets[area]=date;
    filter='all';
  }
  day=date;dismiss();refresh((block?'Blocked':moved?'Rescheduled':'Booked')+' · '+pretty(date)+' at '+C.fmt(time));
}
function removeEvent(id,to='todo',preset=''){
  const p=get(id)||state.blocks.find(b=>b.id===id);
  if(!p)return fail('This appointment is no longer available.');
  if(p.seen)return fail('Undo Seen before removing this visit.');
  const tracked=typeof Outcomes!=='undefined'&&p.status==='booked';
  const allowMissed=!tracked||Outcomes.started(p);
  if(preset==='missed'&&!allowMissed)return fail('You can log a no-show once the visit starts.');
  const person=Meetings.owner(state,p)||p;
  const subject=CalendarPrivacy.enabled(state)?CalendarPrivacy.title(state,p):(person.name||person.label||person.address);
  const outcome=p.status==='booked'?`<label class="field">Caselist entry for ${dateOf(p.date).toLocaleDateString('en-US',{month:'long',year:'numeric'})}
      <select id="visitOutcome">
        <option value="">Release time only</option>
        <option value="cancel">Log cancellation</option>
        ${allowMissed?'<option value="missed">Log no-show</option>':''}
      </select></label>${tracked?'<p class="hint" id="outcomeHelp"></p>':''}`:'';
  modal(p.status?'Cancel appointment?':'Remove blocked time?',`<p>Free up ${pretty(p.date)} at ${C.fmt(p.time)} for ${esc(subject)}?</p>
    ${outcome}${p.status&&!p.ownerId&&!Clients.hasExtras(p.id)?'<p class="hint">Call status will be set to '+M.statuses[to]+'.</p>':''}`,btn('close','Keep time','','btn')+btn('removeEvent','Free up time','','danger',id));
  const confirm=$('#modal [data-act=removeEvent]');
  confirm.dataset.to=to;
  if(tracked){
    const select=$('#visitOutcome');
    select.value=preset;
    select.onchange=()=>{
      const choice=select.value;
      $('#mt').textContent=choice==='missed'?'Record a no-show?':choice?'Cancel visit?':'Release this time?';
      confirm.textContent=choice==='missed'?'Record no-show':choice?'Cancel visit':'Release time only';
      $('#outcomeHelp').textContent=choice?'This updates the caselist and marks the visit for rebooking.':'This removes the booking without adding a caselist note or a new replacement reminder.';
    };
    select.onchange();
  }
}
function releaseEvent(id,el){
  const visit=get(id),choice=$('#visitOutcome')?.value;
  let message='Time released',record;
  if(visit){
    if(visit.seen)return fail('Undo Seen before removing this visit.');
    let note;
    if(choice){
      // Capture the original booking before cancel can promote another one.
      const client=Meetings.owner(state,visit);
      if(!client||visit.status!=='booked')return fail('Reopen the appointment to check its current status.');
      const month=visit.date.slice(0,7),prior=client.caseMonths?.[month]?.missed||'';
      const status=choice==='missed'?'No-show':'Cancellation';
      const stamp=Number(month.slice(5))+'/'+Number(visit.date.slice(8))+' '+C.fmt(visit.time);
      const entry=prior+(prior&&!prior.endsWith('\n')?'\n':'')+stamp+' '+status;
      if(entry.length>2000)return fail('This would exceed 2,000 characters. Shorten the no-show and cancellation field in this month’s caselist or choose Release time only. The visit is still booked.');
      if(typeof Outcomes!=='undefined'){
        if(choice==='missed'&&!Outcomes.started(visit))return fail('You can log a no-show once the visit starts.');
        record=Outcomes.snapshot(visit,choice);
      }
      note={client,month,entry};
      message=status+' recorded in the caselist. Time released.';
    }
    Clients.cancel(id,el.dataset.to,state,!!choice);
    if(note){
      note.client.caseMonths??={};
      (note.client.caseMonths[note.month]??={}).missed=note.entry;
    }
    if(record)(state.outcomes??=[]).push(record);
  }else state.blocks=state.blocks.filter(b=>b.id!==id);
  dismiss();refresh(record?'':message);
  if(record)Outcomes.followUp(record);
}
function changeStatus(v,next){
  if(next==='booked')return appointment(v.id);
  if(v.seen)return fail('Undo Seen before changing the call status.');
  if(v.status==='booked')return removeEvent(v.id,next);
  v.status=next;refresh();
}
function detail(){
  const groups=M.areas(state).filter(a=>a.n),a=active();
  modal('Area overview',`<div class="overview">${overview(groups,state.active,636,315)}</div>
    <p class="hint">Drag to pan, scroll to zoom and select a marker for details. ${demo?'These fictional pins show how nearby visits form areas.':currentRegion.ready?'Area distances use straight lines. Daily mileage uses the street map.':'Only pins are shown. Choose an offline map in Settings to see streets.'}</p>
    ${a?.n?btn('points','Show individual visits in Area '+a.n,'pin'):''}`,'',true)
}
function points(){
  const a=active();modal('Area '+a.n+' · '+a.title,`<div class="overview">${overview([a],a.n,636,310,true)}</div>
    <div class="scroll" id="maplist">${a.list.map((p,i)=>btn('edit',(i+1)+'. '+esc(p.name||p.address)+' &nbsp; <small>'+esc(p.name?p.address:'')+'</small>','','pick',p.id)).join('')}</div>`,btn('mapDetail','Area overview','left','link'),true)
}
function help(){Tour.welcome()}
const actions={
  close:dismiss,help,export:()=>Clients.exportDialog(),search:()=>findContact(),plan(){tab='plan';day=chosen();render()},schedule(){CalendarView.open('month',day)},
  area:selectArea,mapDetail:detail,points,filter:k=>{filter=k;render()},group:grouping,
  regroup(){if(!proposed)return;M.regroup(state,proposed);if(state.planning){state.planning.targets={};state.planning.direct=''}day=chosen();filter='all';dismiss();refresh('Areas updated. Confirmed visits kept their times.')},
  hours,
  phone:async id=>{await native('copy',get(id).phone);snack('Phone number copied')},
  maps(id){
    const v=get(id),p=v&&Meetings.project(state)(v);
    if(!p||!M.isLocated(p))return fail('Place a pin in the client details first.');
    modal(demo?'Practice map':currentRegion.ready?'Offline map':'Visit location · pins only',`<h3>${esc(p.name||'Visit')}</h3><p>${esc([p.meeting?.label,p.address].filter(Boolean).join(' · '))}</p>${overview([{n:p.area||0,list:[p]}],p.area||0,636,315,true)}`,btn('edit','Edit client','edit','btn',p.ownerId||p.id)+btn('close','Done','','solid'),true);
  },
  book:id=>appointment(id),slot:t=>findContact(t),pickVisit:(id,el)=>Clients.book(id,el.dataset.slot),
  block:id=>appointment(id,true),blockAt:t=>appointment('',true,t),
  chooseTime:t=>{$('#time').value=t;$('#time').oninput()},
  saveBlock:id=>saveEvent(id,true),saveVisit:id=>saveEvent(id,false),
  cancelVisit:id=>removeEvent(id),removeEvent:releaseEvent,
  step:n=>{day=addDays(day,n);render()},today(){day=today;render()},viewDate:d=>{day=d;render()},target:d=>{if(!state.active)return;state.targets[state.active]=d;day=d;refresh('Proposed day updated. Bookings unchanged.')},
  returnDay(){day=chosen();render()},retrySave:persist
};
document.addEventListener('click',async e=>{
  const el=e.target.closest('[data-act]');if(!el||el.disabled||(Session.locked()&&el.dataset.act!=='unlock')||busy&&!['stop','lock'].includes(el.dataset.act))return;
  if(demo&&Tour.fileAction(el.dataset.act))return Tour.fileHint();
  try {await actions[el.dataset.act](el.dataset.id||'',el)}catch(error){fail(error.message)}
});
document.addEventListener('change',e=>{
  const el=e.target;
  if(el.dataset.date==='view'&&C.validDate(el.value))actions.viewDate(el.value)
  if(el.dataset.status){let v=get(el.dataset.status),next=el.value;el.value=v.status;changeStatus(v,next)}
});
dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault()});
document.addEventListener('keydown',e=>{if(!Session.locked()&&e.ctrlKey&&e.key==='f'&&!dialog.open){e.preventDefault();findContact()}});

