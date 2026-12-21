'use strict';
const $=q=>document.querySelector(q), $$=q=>[...document.querySelectorAll(q)], M=Model,C=Calendar;
const esc=s=>String(s??'').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));
const icons={
  settings:'M4 6h4m4 0h8M4 12h10m4 0h2M4 18h2m4 0h10M12 6a2 2 0 11-4 0 2 2 0 014 0M18 12a2 2 0 11-4 0 2 2 0 014 0M10 18a2 2 0 11-4 0 2 2 0 014 0',
  sync:'M20 6v5h-5M4 18v-5h5M19 10a7.5 7.5 0 00-14-2M5 14a7.5 7.5 0 0014 2',
  source:'M3 4h18v16H3zM3 9h18M3 14h18M9 9v11',
  palette:'M12 2a10 10 0 000 20c2 0 3-1 2-3s0-4 3-4h2c2 0 3-1 3-4A10 10 0 0012 2M7 9h.1M11 6h.1M16 8h.1M7 14h.1',
  plus:'M5 12h14M12 5v14',x:'M6 6l12 12M6 18L18 6',down:'M6 9l6 6 6-6',left:'M14 6l-6 6 6 6',right:'M10 6l6 6-6 6',
  calendar:'M4 5h16v16H4zM4 10h16M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2',
  plan:'M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v6H3zM14 15h7v6h-7z',
  pin:'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1116 0M15 10a3 3 0 11-6 0 3 3 0 016 0',
  gear:'M4 7h5m5 0h6M4 17h10m5 0h1M12 7a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0M19 17a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0',
  export:'M12 3v12M7 10l5 5 5-5M4 15v5h16v-5',
  help:'M22 12a10 10 0 11-20 0 10 10 0 0120 0M9 9a3 3 0 116 0c0 2-3 2-3 5M12 17h.01',
  expand:'M4 9V4h5M4 4l6 6M20 15v5h-5m5 0-6-6M15 4h5v5M20 4l-6 6M4 15v5h5M4 20l6-6',
  phone:'M6 3h3l1.6 5L8 10c1 3 3 5 6 6l2-2.6 5 1.6v3c0 2-1 3-3 3C11 21 3 13 3 6c0-2 1-3 3-3Z',
  search:'M17 10a7 7 0 11-14 0 7 7 0 0114 0M15 15l6 6',
  edit:'M4 16L16 4q2-2 4 0t0 4L8 20l-5 1ZM14 6l4 4',note:'M4 3h16v12l-6 6H4ZM14 21v-6h6M8 8h8M8 12h4',
  clock:'M22 12a10 10 0 11-20 0 10 10 0 0120 0M12 6v6l4 2',
  lock:'M5 10h14v11H5ZM8 10V7a4 4 0 018 0v3M12 14v3',
  check:'M4 12l5 5L20 6',map:'M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2ZM9 3v16M15 5v16',
  route:'M5 18h13a3 3 0 000-6H7a3 3 0 010-6h11M14 2l4 4-4 4M6 18a2 2 0 11-4 0 2 2 0 014 0',
  user:'M16 8a4 4 0 11-8 0 4 4 0 018 0M4 20a8 6 0 0116 0'
};
function ic(name){return `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[name]}"/></svg>`}
const logo='<svg viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="11" fill="#116958"/><ellipse cx="20" cy="33" rx="9" ry="2.3" fill="#88d4ad"/><path fill="white" d="M20 6 C14 6 9 10 9 16 C9 23 20 33 20 33 C20 33 31 23 31 16 C31 10 26 6 20 6Z"/><circle cx="20" cy="16" r="4.3" fill="#116958"/></svg>';
const color=n=>n?['#5475ba','#b36c2e','#116958','#8662b4','#be5569','#278294','#647b39'][(n-1)%7]:'#98601e';
const btn=(act,label,icon='',cls='btn',id='',title='')=>`<button type="button" class="${cls}" data-act="${act}" data-id="${esc(id)}" ${title?`title="${esc(title)}" aria-label="${esc(title)}"`:''}>${icon?ic(icon):''}${label}</button>`;
const sq=(act,icon,title,id='',extra='')=>btn(act,'',icon,'sq '+extra,id,title);
const num=(n,thing)=>n+' '+thing+(n===1?'':'s');
const dateOf=s=>new Date(s+'T12:00:00'), addDays=(s,n)=>{const d=dateOf(s);d.setDate(d.getDate()+Number(n));return M.iso(d)};
const pretty=(date,long=false)=>date?dateOf(date).toLocaleDateString('en-US',{weekday:long?'long':'short',month:'short',day:'numeric',year:date.slice(0,4)!==today.slice(0,4)?'numeric':undefined}):'Choose date';
let today=M.iso(new Date());
const emptyRegion=()=>({ready:false,fallback:false,region:'No map selected',stateCode:'',south:0,west:0,north:0,east:0});
let currentRegion=emptyRegion();
function regionCenter(){
  const {south,west,north,east,focusLat,focusLon}=currentRegion;
  const lon=focusLon??(((west+east+(west>east?360:0))/2+540)%360-180);
  return {lat:focusLat??(south+north)/2,lon,lng:lon};
}
async function loadRegion(){
  try {
    const info=JSON.parse(await native('mapInfo'));
    currentRegion=info?.ready?{...emptyRegion(),...info}:{...emptyRegion(),fallback:!!info?.fallback};
  }catch{currentRegion={...emptyRegion(),fallback:true}}
}
function regionPreview(){
  const c=regionCenter(),r=currentRegion,width=(r.east-r.west+360)%360;
  const zoom=Math.max(9,Math.min(13,Math.round(Math.log2(490/Math.max(.01,width,r.north-r.south)))));
  return MapUI.markup([{n:1,list:[{id:'preview',...c}]}],1,370,210,false,{preview:true,zoom});
}
let day=today, state, demo=false, tab='plan', filter='all',timer, busy=false, hasError=false, revision=0;
let bridge=window.chrome?.webview, seq=0, pending=new Map();
bridge?.addEventListener('message',({data})=>{if(data.event==='minimized'){Session.minimized();return}const task=pending.get(data.id); if(task){pending.delete(data.id);if(data.error)task.reject(Error(data.error));else task.resolve(data.value)}});
const practiceCommands=new Set(['closeMileageExcel','lock']);
function native(command,text=''){
  if(demo&&!practiceCommands.has(command))return Promise.reject(Error('End sample mode before using files, the clipboard or updates.'));
  if(!bridge) {
    if(command==='load')return Promise.resolve(null);if(command==='security')return Promise.resolve('{}');
    if(command==='copy')return navigator.clipboard.writeText(text);
    return Promise.reject(Error('Use the Windows app for local saving, address lookup, maps and export.'));
  }
  return new Promise((resolve,reject)=>{let id=++seq;pending.set(id,{resolve,reject});bridge.postMessage({id,command,text})})
}
const snack=message=>{clearTimeout(timer);$('#snack').textContent=message;timer=setTimeout(()=>$('#snack').textContent='',3800)};
function persist(){return Session.save()}
const get=id=>state.visits.find(v=>v.id===id)||Clients.find(id);
const active=()=>M.areas(state).find(a=>a.n===state.active);
const chosen=()=>typeof Planning!=='undefined'?Planning.chosen():state.targets[state.active]||day;
const statusOptions=(selected,book=true)=>Object.entries(M.statuses).filter(([k])=>book||k!=='booked').map(([k,v])=>`<option value="${k}" ${selected===k?'selected':''}>${v}</option>`).join('');
const settingText=s=>({distance:s.value+' mi'+(s.cap?' / '+s.cap+' visits':' max'),count:num(s.value,'area'),capacity:s.value+' visits max'})[s.mode];
function picker(date,long=false,role='target'){
  if(role==='target')return Proposal.trigger(date);
  return `<label class="btn calendar-btn">${ic('calendar')}${pretty(date,long)}${ic('down')}<input type="date" value="${date}" aria-label="View day" data-date="${role}"></label>`;
}
function header(){
  return `<nav><div class="brand">${logo}Daymark</div>
    <div class="tabs">${btn('plan','Visit planner','plan',tab==='plan'?'on':'')}${btn('clients','Clients','user',tab==='clients'?'on':'')}${btn('schedule','Calendar','calendar',tab==='schedule'?'on':'')}</div>
    <div class="grow"></div>${demo?'':'<span class="wideonly hint" id="saved">'+(hasError?'Save failed':bridge?'Saved on this PC':'Preview only')+'</span>'}
    <div class="row">${sq('search','search','Find a contact')}${sq('export','export','Export schedule or CSV')}${sq('settings','settings','Settings and help')}${Session.enabled()?sq('lock','lock','Lock Daymark'):''}</div>
    ${btn('add',demo?'Add sample visit':'Add visits','plus','solid')}</nav>
    ${demo?Tour.banner():'<div id="updateNotice" aria-live="polite">'+(Session.updateBanner?.()||'')+'</div>'}
    ${hasError?'<div class="warning" id="storageError">Your changes are not saved. '+btn('retrySave','Retry save','','link')+'</div>':''}`;
}
function areasPanel(groups){
  const located=groups.filter(a=>a.n);
  return `<aside class="panel left"><div class="overview">${located.length?overview(located,state.active,310,206):'<div class="nothing">Add locations to see visits here.</div>'}${located.length?sq('mapDetail','expand','Expand area map','','mapbtn'):''}</div>
    <div class="end hint region-bar">${btn('diagnostic',esc(demo?'Practice map':currentRegion.ready?currentRegion.region:'Choose an offline map'),'map','link','','Map settings')}</div>
    <div class="grow"><div class="between listhead"><h3>Visit areas</h3>${btn('group',settingText(state.settings),'gear','link')}</div>
    <div class="areas">${groups.map(a=>`<button class="area ${state.active===a.n?'on':''}" data-act="area" data-id="${a.n}" style="--c:${color(a.n)}">
      <span class="n">${a.n||'!'}</span><span class="grow namewrap"><b>${a.n?'Area '+a.n:'Needs review'}</b><small>${esc(a.title)}${Planning.target(a.n)?' · '+dateOf(Planning.target(a.n)).toLocaleDateString('en-US',{weekday:'short'}):''}</small></span>
      <span class="cnt">${a.list.length}</span>${ic('right')}</button>`).join('')}</div></div>
    <div class="end hint">${ic('map')} &nbsp;Straight-line miles · check drive times</div>
  </aside>`;
}
function person(p){
  const external=!demo&&p.lat!=null&&p.lon!=null&&currentRegion.ready&&!Geo.inRegion(p,currentRegion);
  return `<article class="person" data-person="${p.id}"><div class="grow">
    <button class="contact" data-act="edit" data-id="${p.id}"><b class="namewrap">${esc(p.name||p.address)} ${p.notes?'<span class="note" title="'+esc(p.notes)+'">'+ic('note')+'</span>':''}</b>
    ${p.name?'<small>'+esc(p.address)+'</small>':''}</button>
    ${p.phone?Clients.phoneButton(p):btn('edit','Add phone','','minilink',p.id)} <div>${Frequency.badge(p,day)}</div><small class="client-duration">${Units.preferred(state,p)} per visit</small> ${external?'<span class="outside">Outside map</span>':''}</div>
    ${Planning.row(p)}</article>`;
}
function calls(a){
  const list=a.list.filter(p=>filter==='all'||Planning.category(p)===filter);
  const date=Planning.target(a.n);
  return `<section class="panel calls"><div class="callhead">
    <div class="between"><div class="grow namewrap"><div class="row"><span class="eyebrow" style="color:${color(a.n)}">${a.n?'Area '+a.n:'Unassigned'}</span></div><h2>${esc(a.title)}</h2></div>
      ${a.n?'<div class="stack" style="gap:4px"><span class="eyebrow">Proposed day</span>'+picker(date||'')+'</div>':demo?'':currentRegion.ready?btn('resolve','Find locations','pin','btn'):btn('diagnostic','Choose a map','map','btn')}</div>
    <p class="hint">${num(a.list.length,'client')}${a.n?' &nbsp;·&nbsp; '+Geo.span(a.list).toFixed(1)+' mi across &nbsp;·&nbsp; '+a.list.filter(p=>Planning.info(state,p,day).dates.length).length+' on the calendar':demo?' · Edit a row to add coordinates.':currentRegion.ready?' · Edit a row or retry address lookup.':' · Choose a map to find addresses. You can still book visits.'}</p>
    </div>
    ${Frequency.overview(a.list,day)}${a.n?Suggest.areaPanel(a):''}${Planning.filters(a.list)}
    ${list.map(person).join('')||'<div class="nothing">No matching visits. '+btn('filter','Show all','','link','all')+'</div>'}</section>`;
}
function agenda(){
  const coded=CalendarPrivacy.enabled(state);
  const h=state.hours, daily=C.day(state,day), count=daily.filter(e=>e.kind==='visit').length;
  const notes=state.travel?.length?CalendarView.travelNotes(state,day,daily):null;
  const events=[...daily,...C.slots(state,day)].sort((a,b)=>a.start-b.start);
  const target=Planning.target(state.active);
  return `<aside class="panel agenda"><div class="head-day">
    <div class="between"><span class="eyebrow">Day schedule</span><div class="row" style="gap:1px">${sq('step','left','Previous day',-1)}${sq('step','right','Next day',1)}</div></div>
    ${picker(day,true,'view')}
    <div class="hint">${count} booked &nbsp;·&nbsp; ${C.count(state,day)} openings at ${h.duration} min</div>
    </div>
    ${count?`<div class="between agenda-miles">${btn('mileage','Daily mileage','route','link',day)}<small>${MileagePlan.badge(state,day)}</small></div>`:''}
    ${tab==='plan'&&state.active&&target!==day?'<div class="infobox between" style="border-radius:0;padding:7px 10px">'+btn('target','Use for Area '+state.active,'check','link',day)+(target?btn('returnDay','Go back','','link'):'')+'</div>':''}
    <div class="daylist">${events.length?'':'<div class="nothing">No openings on this day. '+btn('hours','Edit availability','','link')+'</div>'}${events.map(({v,start,end,kind})=>{
      const open=kind==='open',block=kind==='block',short=open&&end-start<h.duration;
      const note=kind==='visit'&&notes?.get(v.id);
      return `<button class="ev ${kind} ${short?'short':''}" data-act="${open?'slot':block?'block':'book'}" data-id="${open?C.clock(start):v.id}" style="${kind==='visit'?'--c:'+(coded?'var(--brand)':color(v.area)):''}">
      <span class="grow"><span class="when">${C.range(start,end)}</span>
      ${open?'<small>'+(short?'Short opening':'Open')+' · '+(end-start)+' min</small>':'<b>'+esc(coded?CalendarPrivacy.title(state,v):block?v.label:v.name||v.address)+'</b>'+(block?'':'<small>'+(v.seen?'✓ Seen · ':'')+Units.label(state,v)+(!coded&&v.area?' · Area '+v.area:'') +(!coded&&M.city(v)?' · '+esc(M.city(v)):'')+'</small>')}
      ${note?'<small class="cal-travel">'+esc(note)+'</small>':''}</span>
      ${open?'<span class="sq">'+ic('plus')+'</span>':ic('right')}</button>`
    }).join('')}</div>
    <div class="between end">${btn('block','Block time','plus','link')}${btn('hours','Usual gap '+h.gap+' min','gear','link','','Change the default gap of '+h.gap+' minutes. Adjust individual gaps when booking.')}</div>
  </aside>`;
}
function mapIllustration(){
  return `<svg class="map-sketch" aria-hidden="true" viewBox="0 0 400 210" preserveAspectRatio="xMidYMid slice">
    <path fill="currentColor" opacity=".11" d="M0 0H125L96 85H0ZM255 123H400V210H240Z"/>
    <g fill="none"><path stroke="var(--paper)" stroke-width="6" d="M0 24H254L401 98M0 84H210L400 182M0 164H400M50 0V210M110 0L52 203M160 0V210M251 0L200 210M322 0V210M384 0L288 210"/>
    <path stroke="#6caccd" opacity=".46" stroke-width="17" d="M-20 98Q105 155 206 144T415 20"/>
    <path d="M86 155L118 81H230L254 44L316 70" stroke="var(--brand)" stroke-width="3" stroke-linecap="round" stroke-dasharray="4 7"/></g>
    ${[[86,155],[192,81],[316,70]].map(([x,y],i)=>`<g transform="translate(${x} ${y})"><path d="M0 0Q-19 -18 -19 -30A19 19 0 1 1 19 -30Q19 -18 0 0" fill="${color(i+1)}" stroke="white" stroke-width="2"/><text text-anchor="middle" y="-24" fill="white" font-size="17" font-weight="700">${i+1}</text></g>`).join('')}
  </svg>`;
}
function blankPlanner(){
  const item=(act,icon,label,body)=>`<button class="setup-item" data-act="${act}"><span class="setup-icon">${ic(icon)}</span><span class="grow"><b>${label}</b><small>${body}</small></span>${ic('right')}</button>`;
  return `<section class="setup-page">
    <div class="between intro"><div><h1>Visit planner</h1><p class="muted">Your visit list is empty</p></div>
      ${btn('help','Try the walkthrough','help')}</div>
    <div class="panel setup-grid"><div class="setup-copy">
      <h2>Plan your first visits</h2>
      <p class="hint">Choose a map to group nearby visits. You can also start scheduling without a map.</p>
      ${item('hours','clock','Working hours & units','Choose your days, visit length and travel buffer.')}
      ${item('single','user','Add your first client','Enter contact details and a meeting place.')}
      ${item('add','plus','Add a list','Paste several addresses or import a CSV file.')}
      ${item('sourceOpen','source',state.source?'Check your linked CSV':'Link a CSV','Optional. Check for changes when Daymark opens.')}
    </div><div class="setup-map">
      <div class="between"><div><span class="eyebrow">Offline map</span><h3>${esc(currentRegion.ready?currentRegion.region:currentRegion.fallback?'Map unavailable':'Choose your area')}</h3></div>${btn('diagnostic',currentRegion.ready?'Map settings':'Choose a map','map',currentRegion.ready?'btn':'solid')}</div>
      <div class="setup-preview">${currentRegion.ready?regionPreview():mapIllustration()}</div>
      <small>${currentRegion.ready?'Pan or zoom to check your area. Address lookups run on this PC.':currentRegion.fallback?'Open map settings to repair or replace your saved map.':'Pick a state and one or more counties. Download once, then look up addresses offline on this PC.'}</small>
    </div></div>
    <div class="setup-note">${ic('lock')}<span>${Session.enabled()?'Your planner has a PIN.':'You can set a PIN in Settings before adding client details.'}</span>${btn('settings','Settings','','link')}</div>
    </section>`;
}
function render(){
  if(!state||Session.locked())return;
  if(state.outcomes?.length){const ids=new Set(state.visits.map(p=>p.id));state.outcomes=state.outcomes.filter(o=>ids.has(o.ownerId))}
  CalendarPrivacy.prepare(state);
  MileagePlan.sync(state);
  if(state.travel)Travel.sync(state);
  today=M.iso(new Date());
  let groups=M.areas(state), a=active(), count=groups.filter(a=>a.n).length, counties=[...new Set(state.visits.map(p=>M.county(p.county)).filter(Boolean))];
  const scope=demo?'Fictional visits':counties.length===1?M.countyLabel(counties[0])+(state.visits.some(v=>!v.county)?' + unverified':''):counties.length?counties.length+' counties':currentRegion.region;
  const intro=`<div class="between intro"><div><h1>Visit planner</h1><p class="muted">${esc(scope)} &nbsp;·&nbsp; ${num(state.visits.length,'client')} &nbsp;·&nbsp; ${num(count,'area')}</p></div>
    <div class="row">${btn('sourceOpen',state.source?'CSV source':'Link CSV','source','btn')}${state.source?sq('sourceCheck','sync','Check CSV now'):''}${btn('group','Compare groupings','gear')}${btn('hours','Working hours','clock','btn compacthide')}</div></div>`;
  const page=tab==='clients'?Clients.page():tab==='schedule'?CalendarView.page(groups):a?intro+Planning.toolbar()+`<div class="layout">${areasPanel(groups)}${calls(a)}${agenda()}</div>`:blankPlanner();
  $('#app').classList.toggle('practice',demo);
  $('#app').innerHTML=header()+'<main class="wrap">'+page+'<div class="between footer"><span>'+ic('lock')+' &nbsp;'+(demo?'Fictional sample · changes are temporary':bridge?'Visit data saved locally for this Windows account':'Browser preview · changes are temporary')+'</span>'+btn('help','How Daymark works','','link')+'</div></main>';
  MapUI.mount(); if(tab==='clients')Clients.afterPaint();
}
function refresh(message){render();persist();if(message)snack(message)}
function selectArea(n){
  if(!M.areas(state).some(a=>a.n===Number(n)))return;
  state.active=Number(n);tab='plan';filter='all';day=chosen();dismiss();render()
}
const dialog=$('#modal');
function modal(title,content,foot='',wide=false){
  if(Session.locked())return;
  dialog.className=wide?'wide':'';
  dialog.innerHTML=`<div class="between modalhead"><h2 id="mt">${esc(title)}</h2>${sq('close','x','Close')}</div>
    <div class="stack modalbody">${content}<div id="err" class="error" role="alert"></div></div>
    ${foot?'<div class="row modalfoot">'+foot+'</div>':''}`;
  if(!dialog.open)dialog.showModal();
  MapUI.mount();dialog.scrollTop=0;dialog.querySelector('[autofocus]')?.focus();
}
function dismiss(){if(!busy)dialog.close()}
function fail(text){if(Session.locked())return;if(dialog.open&&$('#err')){$('#err').textContent=text;$('#err').scrollIntoView({block:'nearest'})}else snack(text)}
const foot=(act,text,id='')=>btn('close','Cancel','','ghost')+btn(act,text,'','solid',id);
const field=(title,id,value='',type='text',props='')=>`<label class="field">${title}<input id="${id}" type="${type}" value="${esc(value)}" ${props}></label>`;
const val=id=>$('#'+id).value.trim();
