'use strict';
// Practice is a separate, temporary planner. All tour targets are real controls.
const Tour=(()=>{
  let index=-1,layer=null,target=null,sequence=0,raf=0,waiting=false,watch=null;
  const snapshots=[];
  const fileActions=new Set(['export','saveCsv','saveIcs','rosterWrite','template','sourceOpen','sourcePick','sourceImport',
    'sourceApply','sourceCheck','programUpdates','updateMap','pinSetup','pinRemove','pinCommit','removalOpen','phone','copyNumber','caselist','caseOpen','caseSave']);
  const endLabel=()=>Session.hasPlanner()?'End sample mode and return to my planner':'End sample mode and start fresh';
  const endButton=()=>btn('sampleEnd',endLabel(),'right','solid sample-end');
  function banner(){
    return `<aside class="sample-banner" aria-label="Sample mode">
      <div class="row"><span class="sample-dot"></span><strong>Sample mode</strong><span>Fictional visits · Changes are temporary</span></div>
      <div class="row">${btn('help','Replay walkthrough','help','link')}${endButton()}</div>
    </aside>`;
  }
  function fileHint(){
    if(!demo)return;
    modal('You’re in sample mode',`<p>Use the fictional visits and map to practice. End sample mode to work with your own files, clipboard, map or saved settings.</p>
      <p class="hint">Only practice changes will be discarded. ${Session.hasPlanner()?'Your saved planner will reopen.':'Your empty planner will be ready for setup.'}</p>`,
      btn('close','Keep exploring','','ghost')+endButton(),true);
  }
  function routeArt(finished=false){
    return `<div class="guide-art" aria-hidden="true"><svg viewBox="0 0 456 100" fill="none">
      <path d="M-25 31H481M-25 70H481M24 -5V115M76 -5V115M137 -5V115M208 -5V115M310 -5V115M367 -5V115M431 -5V115" stroke="currentColor" opacity=".1"/>
      <path d="M-8 92Q77 32 155 94T325 64T484 7" stroke="currentColor" stroke-width="8" opacity=".085"/>
      <path class="guide-route" d="M67 64C107 63 97 28 149 28H183C248 28 231 75 290 75S331 38 393 38" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
      ${[[67,64],[183,28],[290,75],[393,38]].map(([x,y],i)=>`<g transform="translate(${x} ${y})"><g class="guide-pin" style="--i:${i}">
        <circle r="20" fill="currentColor" opacity=".13"/><circle r="13" fill="var(--tone)" stroke="var(--panel)" stroke-width="2"/>
        ${finished||i===3?'<path d="M-5 0l3.5 4 7-8" stroke="white" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>':`<text y="4.5" text-anchor="middle" fill="white" font-size="12" font-weight="650">${i+1}</text>`}</g></g>`).join('')}
      </svg></div>`;
  }
  function welcome(){
    if(!state||Session.locked()||busy)return;
    reset();
    const first=!demo&&!state.prefs.tour&&!Session.hasPlanner();
    const another=Session.hasPlanner();
    const title=first?'Welcome to Daymark':demo?'Restart the walkthrough?':'Try the interactive walkthrough';
    const details=demo?'Restarting replaces your current practice changes with a new set of fictional visits.':
      another?'Your own planner stays saved. When you leave sample mode, you’ll return to it.':
      'Practice with fictional visits and a sample map. Nothing you try here will appear in your own planner.';
    modal(title,`${routeArt()}<div class="guide-intro">
      <h3>Practice planning your day</h3>
      <p>Follow the highlights to pick a day, book a visit and log mileage. ${another||demo?'Then explore the sample on your own.':'Choose Start fresh to skip practice and set up an empty planner.'}</p></div>
      <div class="guide-safety">${ic('lock')}<span>${details}</span></div>`,
      btn('tourSkip',demo?'Keep exploring':another?'Back to my planner':'Start fresh','','btn')+
      btn('tourStart',demo?'Restart walkthrough':'Start walkthrough','right','solid'));
    dialog.classList.add('guide-welcome');
    $('#modal .modalhead [data-act=close]').dataset.act='tourSkip';
  }
  function skip(){
    if(!state||Session.locked()||busy)return;
    if(!demo&&!state.prefs.tour)Session.finishWelcome();
    dismiss();
  }
  function finish(){
    reset();
    if(!demo||Session.locked())return;
    if(dialog.open)dialog.close();
    tab='plan';filter='all';render();window.scrollTo(0,0);
    const visit=get('demo20'),miles=state.mileage?.days?.[visit.date]?.actual;
    modal('Walkthrough complete',`${routeArt(true)}
      <div class="guide-intro"><h3>Your practice day is ready</h3>
      <p>You booked Jamie for ${pretty(visit.date)} at ${C.fmt(visit.time)} and logged ${MileagePlan.asMiles(miles)}. Try another booking, change a visit plan or review the mileage log.</p></div>
      <div class="guide-safety">${ic('help')}<span>Stay in sample mode as long as you like. Use the button at the top to discard practice changes and ${Session.hasPlanner()?'return to your planner.':'start with an empty planner.'}</span></div>`,
      endButton()+btn('tourExplore','Explore sample','right','solid'));
    dialog.classList.add('guide-welcome','guide-complete');
    $('#modal .modalhead [data-act=close]').dataset.act='tourExplore';
  }
  function explore(){
    if(!demo||busy||Session.locked())return;
    reset();if(dialog.open)dialog.close();
    window.scrollTo(0,0);
    $('nav .tabs .on')?.focus({preventScroll:true});
  }
  function end(){
    if(!demo||busy||Session.locked())return;
    const existing=Session.hasPlanner();
    if(Session.endSample())snack(existing?'Back in your planner. Practice changes discarded.':'Sample mode ended. Your planner is ready.');
  }

  // Each operation uses the same controls and event handlers as normal use.
  const steps=[
    {key:'area',q:'.area[data-id="3"]',title:'Choose Area 3',icon:'map',
      copy:()=> 'Jamie Porter lives in Juniper Reach. Use Plan for to choose a month and Week to narrow it down. For practice, select Area 3 to see nearby visits.'},
    {key:'date',q:()=>$('.suggest-day.is-target')||$('.suggest-day'),title:'Pick a day for this area',icon:'calendar',
      copy:t=>'Choose '+pretty(t.dataset.id,true)+'. It ranks #1 because it’s your proposed day and Jamie’s visit fits. If Jamie can’t make it, try #2, then #3.'},
    {key:'book',q:'[data-person="demo20"] [data-act="book"]',title:'Offer Jamie a visit',icon:'user',
      copy:()=> 'Select the calendar icon beside Jamie Porter. Daymark will look for an opening long enough for this visit.'},
    {key:'time',q:()=>$('#availability [data-when="'+val('visitdate')+'"]')||$('#availability [data-when]'),title:'Try another opening',icon:'clock',view:'booking',
      copy:t=>'Jamie needs a different time. Try '+C.fmt(t.dataset.start)+' on '+pretty(t.dataset.when)+'. Daymark leaves the gap you set between visits for travel.'},
    {key:'confirm',q:'#modal [data-act="saveVisit"]',title:'Confirm the booking',icon:'check',view:'booking',
      copy:()=> 'Four 15-minute units give Jamie an hour. Confirm the '+C.fmt(val('time'))+' visit to add it to the day’s schedule.'},
    {key:'calendar',q:'nav [data-act="schedule"]',title:'See the whole month',icon:'calendar',
      copy:()=> 'Jamie is booked for '+pretty(get('demo20').date)+' at '+C.fmt(get('demo20').time)+'. Open Calendar to see the appointment alongside the rest of the month.'},
    {key:'day',q:'.cal-modes [data-id="day"]',title:'Check your availability',icon:'clock',
      copy:()=> 'Choose Day to see the appointments and gaps for this date. Switch to Week whenever you need to compare nearby days.'},
    {key:'privacy',q:'.cal-privacy',title:'Hide names on the calendar',icon:'lock',
      copy:()=> 'Turn on Calendar privacy. Appointments will show a short code. Calendar and schedule exports will use those codes too.'},
    {key:'mileage',q:'.cal-mileage',title:'Record the day’s travel',icon:'route',
      copy:()=> 'Your calendar now shows codes. Open Mileage to see the day’s stops in appointment order.'},
    {key:'miles',q:'#mileActual',view:'mileage',input:true,title:'Enter practice miles',icon:'route',
      copy:()=> 'Type 12.4 or another sample distance and press Enter. Manual miles override the estimate, even when you enter zero.'},
    {key:'saveMiles',q:'#mileSave',view:'mileage',title:'Save the day',icon:'check',
      copy:()=> 'Select Save day. In your own planner, the monthly log lets you review mileage and fill a CSV or Excel form.'},
    {key:'clients',q:'nav [data-act="clients"]',title:'Find missing visits',icon:'user',
      copy:()=> 'Open Clients to review visit targets. The directory shows client details even when calendar privacy is on.'},
    {key:'plan',q:'[data-client="demo23"] [data-act="frequencyOpen"]',title:'Check Alex’s visit plan',icon:'calendar',
      copy:()=> 'Alex Chen needs three visits each month. Select the progress badge to see what’s booked and what’s missing.'},
    {key:'done',q:'#modal .modalfoot [data-act="close"]',view:'frequency',title:'Review the remaining visits',icon:'check',
      copy:()=> 'Alex has one visit booked and two still due. Available times can be booked here. Choose Done to finish the walkthrough.'}
  ];

  function detach(){
    cancelAnimationFrame(raf);
    watch?.disconnect();watch=null;
    if(target){
      target.removeAttribute('data-tour-current');
      const old=target.getAttribute('aria-describedby')?.split(' ').filter(x=>x!=='coach-description').join(' ');
      if(old)target.setAttribute('aria-describedby',old);else target.removeAttribute('aria-describedby');
    }
    target=null;
    layer?.remove();layer=null;
  }
  function reset(){
    detach();sequence++;index=-1;waiting=false;snapshots.length=0;
    document.body.classList.remove('guiding');
  }
  const visible=el=>!!el&&el.isConnected&&el.getClientRects().length!==0;
  const clamp=(n,lo,hi)=>Math.max(lo,Math.min(n,hi));
  function position(){
    if(!layer||!visible(target))return;
    const rect=target.getBoundingClientRect(),card=layer.querySelector('.coach');
    const W=document.documentElement.clientWidth,H=window.innerHeight;
    const pad=5,edge=13,gap=20,cw=card.offsetWidth,ch=card.offsetHeight;
    const x=rect.x+rect.width/2,y=rect.y+rect.height/2;
    const left=rect.left-pad,right=rect.right+pad,top=rect.top-pad,bottom=rect.bottom+pad;
    const ring=layer.querySelector('.coach-ring');
    Object.assign(ring.style,{left:left+'px',top:top+'px',width:(right-left)+'px',height:(bottom-top)+'px'});
    const rooms={left:left-cw-gap-edge,right:W-right-cw-gap-edge,above:top-ch-gap-edge,below:H-bottom-ch-gap-edge};
    const first=dialog.open?['left','right','below','above']:['below','above','right','left'];
    if(!dialog.open&&rect.width>145)first.unshift(x<W/2?'right':'left');
    const side=first.find(k=>rooms[k]>=0)||Object.keys(rooms).sort((a,b)=>rooms[b]-rooms[a])[0];
    const horizontal=side==='right'||side==='left';
    const X=clamp(side==='right'?right+gap:side==='left'?left-gap-cw:x-cw/2,edge,W-cw-edge);
    const Y=clamp(side==='below'?bottom+gap:side==='above'?top-gap-ch:y-ch/2,edge,H-ch-edge);
    Object.assign(card.style,{left:X+'px',top:Y+'px'});
    card.dataset.side=side;
    card.style.setProperty('--tip',(horizontal?clamp(y-Y,20,ch-20):clamp(x-X,20,cw-20))+'px');
    layer.style.visibility='visible';
  }
  function align(){
    if(!target||!layer)return;
    const r=target.getBoundingClientRect();
    const threshold=dialog.open?$('.modalhead')?.getBoundingClientRect().bottom||65:$('.sample-banner')?.getBoundingClientRect().height||54;
    const bottom=dialog.open?$('.modalfoot')?.getBoundingClientRect().top||dialog.getBoundingClientRect().bottom:innerHeight;
    const pinned=target.closest('.modalfoot');
    if(!pinned&&(r.top<threshold+9||r.bottom>bottom-10||r.left<0||r.right>innerWidth))
      target.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
    position();
  }
  function reposition(){if(layer){cancelAnimationFrame(raf);raf=requestAnimationFrame(position)}}
  document.addEventListener('scroll',reposition,true);
  window.addEventListener('resize',()=>{if(layer)align()});

  function record(){
    return {state:JSON.stringify(state),tab,filter,day,mode:CalendarView.mode(),
      time:$('#time')?.value,date:$('#visitdate')?.value,miles:$('#mileActual')?.value};
  }
  function back(){
    if(index<=0||waiting||busy)return;
    const prev=index-1,point=snapshots[prev];
    if(!point)return;
    sequence++;detach();dialog.close();dialog.replaceChildren();
    Mileage.reset();CalendarView.reset();Clients.reset();MapUI.reset();
    clearTimeout(timer);$('#snack').replaceChildren();
    state=JSON.parse(point.state);day=point.day;filter=point.filter;tab=point.tab;
    if(tab==='schedule')CalendarView.open(point.mode,day);else render();
    const view=steps[prev].view;
    if(view==='booking'){
      actions.book('demo20');
      $('#visitdate').value=point.date;$('#time').value=point.time;$('#time').oninput();
    }else if(view==='mileage'){
      actions.mileage(day);
      $('#mileActual').value=point.miles;$('#mileActual').dispatchEvent(new Event('input'));
    }else if(view==='frequency')actions.frequencyOpen('demo23',$('[data-client="demo23"] [data-act="frequencyOpen"]'));
    show(prev);
  }
  function show(n){
    if(!demo||Session.locked())return reset();
    if(n===steps.length)return finish();
    detach();waiting=false;index=n;
    const step=steps[index];
    const t=typeof step.q==='string'?$(step.q):step.q();
    if(!visible(t)||t.disabled){
      explore();snack('You can explore freely. Choose Replay walkthrough to try the guide again.');return;
    }
    target=t;
    snapshots[n]=record();snapshots.length=n+1;
    document.body.classList.add('guiding');
    layer=document.createElement('div');layer.id='tour-layer';
    layer.dataset.step=step.key;layer.style.visibility='hidden';
    // A native modal occupies the browser's top layer. Mount the coach inside
    // the active dialog so it can share focus and follow the real control.
    const host=dialog.open?dialog:document.body;
    if(layer.showPopover)layer.setAttribute('popover','manual');
    layer.innerHTML=`<div class="coach-ring" aria-hidden="true"></div>
      <section class="coach" aria-label="Interactive walkthrough" role="region">
        <div class="coach-head"><span class="coach-count">${ic(step.icon)} Step ${n+1} of ${steps.length}</span>
          ${btn('sampleEnd','Exit sample','x','link','',endLabel())}</div>
        <div class="coach-track" aria-hidden="true"><i style="--before:${n/steps.length};--now:${(n+1)/steps.length}"></i></div>
        <div aria-live="polite" id="coach-description"><h3>${esc(step.title)}</h3><p>${esc(step.copy(t))}</p></div>
        <div class="coach-controls">${n?btn('tourBack','Back','left','link'):''}
          ${btn('tourExplore','Explore freely','','link')}<span class="grow"></span>
          ${btn('tourNext',step.input?'Use 12.4':n===steps.length-1?'Finish':'Show me','right','solid')}</div>
      </section>`;
    host.append(layer);
    if(layer.showPopover)layer.showPopover();
    t.setAttribute('data-tour-current',step.key);
    t.setAttribute('aria-describedby',((t.getAttribute('aria-describedby')||'')+' coach-description').trim());
    if(step.input)syncInput();
    t.focus({preventScroll:true});
    align();
    watch=new ResizeObserver(reposition);watch.observe(t);watch.observe(layer.querySelector('.coach'));
    if(dialog.open)watch.observe(dialog);
  }
  function syncInput(){
    if(!layer||!steps[index]?.input)return;
    const b=layer.querySelector('[data-act=tourNext]');
    const entered=target.value.trim();
    b.textContent=entered?'Continue':'Use 12.4';
    b.disabled=!!entered&&$('#mileSave').disabled;
  }
  function advance(){
    if(waiting||busy||!target)return;
    const epoch=sequence,from=index;
    waiting=true;
    // The target's own handler runs first, including its native save callback.
    function after(){
      if(epoch!==sequence||index!==from||Session.locked())return;
      if(busy){setTimeout(after,30);return}
      clearTimeout(timer);$('#snack').replaceChildren();
      show(from+1);
    }
    setTimeout(after,0);
  }
  function next(){
    if(!target||waiting||busy)return;
    if(!steps[index].input){target.click();return}
    if(!target.value.trim()){
      target.value='12.4';target.dispatchEvent(new Event('input',{bubbles:true}));
    }
    if($('#mileSave').disabled){target.focus();return}
    advance();
  }
  function permitted(node){
    return target?.contains(node)||layer?.contains(node)||node.closest?.('[data-act="sampleEnd"],[data-act="lock"]');
  }
  function block(e){e.preventDefault();e.stopImmediatePropagation()}
  for(const name of ['pointerdown','mousedown','click','contextmenu','wheel','touchstart']){
    document.addEventListener(name,e=>{
      if(index<0)return;
      if(!permitted(e.target)||name==='wheel'&&!layer?.contains(e.target))return block(e);
      if(name==='click'&&target?.contains(e.target)&&!steps[index].input){
        if(waiting)return block(e);
        advance();
      }
    },{capture:true,passive:false});
  }
  document.addEventListener('input',e=>{if(index>=0&&e.target===target)syncInput()});
  document.addEventListener('keydown',e=>{
    if(index<0)return;
    if(e.ctrlKey&&e.key.toLowerCase()==='l')return;
    if(e.key==='Escape'){block(e);explore();return}
    if(e.key==='Tab'){
      block(e);
      const group=[target,...layer.querySelectorAll('button:not(:disabled)')].filter(visible);
      const at=group.indexOf(document.activeElement);
      group[(at+(e.shiftKey?-1:1)+group.length)%group.length]?.focus({preventScroll:true});return;
    }
    if(e.key==='Enter'&&steps[index].input&&e.target===target){block(e);next();return}
    if((e.ctrlKey&&e.key.toLowerCase()==='f')||!permitted(e.target))return block(e);
    if(e.target!==target||!steps[index].input){
      if(['ArrowDown','ArrowUp','PageDown','PageUp','Home','End'].includes(e.key))block(e);
    }
  },true);
  dialog.addEventListener('cancel',e=>{
    if(busy)return;
    if(index>=0||dialog.classList.contains('guide-complete')){e.preventDefault();explore()}
    else if(dialog.classList.contains('guide-welcome')){e.preventDefault();skip()}
  });
  async function start(){
    if(busy||Session.locked())return;
    if(await Session.beginSample())show(0);
  }
  Object.assign(actions,{tourStart:start,tourExplore:explore,tourBack:back,tourNext:next,tourSkip:skip,sampleEnd:end});
  return {welcome,banner,endButton,reset,fileHint,fileAction:act=>fileActions.has(act)};
})();
let changingMap=false;
function diagnostic(){
  if(demo){
    modal('Sample map',`<div id="mapHealth" class="infobox">These places and streets are fictional. You can practice without downloading a map.</div>
      <p>To set up your area, end sample mode and open Offline map in Settings.</p>`,
      btn('close','Keep exploring','','ghost')+Tour.endButton());
    return;
  }
  const info=currentRegion;
  const coverage=info.ready?`<div id="mapHealth" class="infobox">Saved on this PC${info.built?' · Built '+esc(info.built):''} · ${Number(info.points||0).toLocaleString()} address points</div>
    <div id="searchMap">${regionPreview()}</div>
    <div class="map-check">
      ${field('Check an address or coordinates','lookupAddress','','text','maxlength="300" autocomplete="off" spellcheck="false" placeholder="Street address, city, state, ZIP" aria-describedby="lookupHint"')}
      ${btn('testLookup','Check location','search','btn')}
    </div>
    <p class="hint" id="lookupHint">Enter a street address with ZIP, or paste latitude and longitude. This check stays on your PC and doesn't save a client.</p>`:
    `<div id="mapHealth" class="infobox">Download a map once to find addresses and group visits offline. You can set up your hours and calendar now.</div>`;
  modal('Offline map',`<div class="between map-choice">
      <h3>${esc(info.ready?info.region:'Choose your area')}</h3>
      ${btn('updateMap',info.ready?'Switch or update map':'Choose state & counties','map','solid')}
    </div>
    ${info.fallback?'<div class="warning">Your selected map couldn’t be opened. Choose a saved map or download it again.</div>':''}
    <p id="mapStatus" class="infobox" role="status"></p>
    ${coverage}
    <p id="checkOutput" class="infobox" role="status"></p>
    ${info.ready?`<div class="coverage-tip"><b>${info.rangeFiles?num(info.rangeFiles,'county file')+' in use':'Missing house numbers?'}</b>
      <p>${info.rangeFiles?Number(info.rangeCount).toLocaleString()+' street ranges can help estimate a block. Include the ZIP and confirm the pin.':'To add street ranges, choose <b>Switch or update map</b>, then <b>Improve address search</b>.'}</p>
      ${info.rangeWarning?'<p class="warning">Some county files could not load. Try downloading those files again.</p>':''}
      <p class="hint">An optional download requests a public county file from the US Census Bureau. Only the county selection and normal connection details are sent. You can also import the ZIP offline.</p></div>`:''}
    <p>Choose a state, then one or more counties or the whole state. A smaller area takes less space. Switching saved maps works offline and keeps your pins and appointments.</p>
    <p class="hint">Downloads request a state file from Geofabrik. The provider can see your IP address and state choice. Daymark looks up addresses and draws the map on this PC.</p>
    <p class="hint">© OpenStreetMap contributors · openstreetmap.org/copyright<br>Map data licensed under ODbL 1.0 · opendatacommons.org/licenses/odbl/1-0/</p>`,btn('settings','Settings','','ghost')+btn('close','Done','','solid'));
  const input=$('#lookupAddress'),button=$('#modal [data-act=testLookup]'),out=$('#checkOutput');
  if(input){
    input.oninput=()=>{
      out.textContent='';
      const panel=$('#searchMap');
      if(panel.dataset.preview){panel.innerHTML=regionPreview();delete panel.dataset.preview;MapUI.mount()}
    };
    input.onkeydown=e=>{
      if(e.key==='Enter'&&!e.isComposing){e.preventDefault();button.click()}
    };
  }
  mapProgress();
}
function mapProgress(message=''){
  const status=$('#mapStatus');
  if(!status)return;
  status.textContent=changingMap?'The map chooser is open. You can keep working in Daymark.':message;
  $('#modal [data-act=updateMap]').disabled=changingMap;
  const button=$('#modal [data-act=testLookup]');
  if(button)button.disabled=changingMap||button.hasAttribute('aria-busy');
}
actions.testLookup=async()=>{
  const input=$('#lookupAddress'),button=$('#modal [data-act=testLookup]'),out=$('#checkOutput');
  if(!input||button.disabled||!currentRegion.ready||!dialog.open||demo||Session.locked())return;
  const address=input.value.trim(),run=Session.current(),region=currentRegion;
  if(!address){out.textContent='Enter the street address and city first.';input.focus();return}
  const active=()=>out.isConnected&&dialog.open&&Session.current()===run&&region===currentRegion&&input.value.trim()===address;
  button.disabled=true;button.setAttribute('aria-busy','true');
  out.textContent='Checking the saved map…';
  try{
    const pair=Coordinates.parse(address);
    const showPin=p=>{
      const panel=$('#searchMap'),markup=coordinatePreview(p);
      if(!markup){out.textContent+=' Outside this map. Check coverage and coordinate order.';return}
      panel.innerHTML=markup;panel.dataset.preview='1';MapUI.mount();
    };
    if(pair){out.textContent=coordinateText(pair);showPin(pair);return}
    if(Coordinates.looksLike(address)){out.textContent='Check the numbers and put latitude first, then longitude.';return}
    const matches=M.matches(await native('lookup',address));
    if(!active())return;
    if(matches.length===1&&matches[0].exact){
      out.textContent='Local match · '+matches[0].matched;
      showPin(matches[0]);
    }else{
      out.textContent=reviewMessage(matches);
      for(const m of matches){
        const choice=document.createElement('button');
        choice.type='button';choice.className='pick namewrap';
        choice.textContent=matchTitle(m)+' · '+m.matched;
        choice.onclick=()=>{if(active()){showPin(m);$('#searchMap').scrollIntoView({block:'nearest'})}};
        out.append(choice);
      }
    }
  }catch{
    if(active())out.textContent='Couldn’t check this address. Try again or choose another map.';
  }finally{
    button.removeAttribute('aria-busy');button.disabled=changingMap;
    if(active())out.scrollIntoView({block:'nearest'});
  }
};
dialog.addEventListener('close',()=>{
  if(!dialog.open&&$('#lookupAddress')){$('#lookupAddress').value='';$('#checkOutput').textContent=''}
});
actions.updateMap=async(_,button)=>{
  if(changingMap||demo||Session.locked())return;
  const run=Session.current();
  changingMap=true;
  if(button)button.disabled=true;
  mapProgress();
  let message='';
  try{
    const result=await native('updateMap');
    if(!result){
      message=currentRegion.ready?'Canceled. Your saved map is unchanged.':'Canceled. You can choose a map later.';
      return;
    }
    currentRegion=JSON.parse(result);
    if(Session.locked()||demo)return;
    MapUI.refresh();render();
    if(dialog.open&&$('#mapStatus'))diagnostic();
    snack('Now using '+currentRegion.region+'. Existing pins are unchanged.');
  }catch(e){if(run===Session.current())fail(e.message)}
  finally{
    changingMap=false;
    if(button)button.disabled=false;
    mapProgress(message);
  }
};
actions.diagnostic=diagnostic;
Session.startup();
