'use strict';
const Session=(()=>{
  let unsaved=null,pin=false,locked=true,serial=0,busyPin=false,minimizePending=false,last=Date.now(),lastSave=Promise.resolve(true),lastJSON='';
  // Only a successful save can precede a switch. The real planner is never
  // merged with a practice planner and no sample record is sent to the vault.
  let real=null;
  const media=window.matchMedia('(prefers-color-scheme: dark)');
  let appearance={mode:'system',theme:'pine',idle:10};
  const themeNames={pine:'Pine',lake:'Lake',iris:'Iris',rust:'Terracotta'};
  function paint(){
    const root=document.documentElement;
    root.dataset.theme=appearance.theme;root.dataset.dark=String(appearance.mode==='dark'||(appearance.mode==='system'&&media.matches));
  }
  media.addEventListener('change',paint);
  async function startup(skipCheck=false){
    try {
      const security=JSON.parse(await native('security'));
      pin=!!security.enabled;
      if(security.locked){showLock();return}
      await open(skipCheck);
    }catch(e){errorScreen(e)}
  }
  function errorScreen(e){
    locked=true;state=null;
    $('#app').innerHTML='<div class="nothing"><h2>Could not open Daymark</h2><p>'+esc(e.message)+'</p><p>No changes were made. See Start-Here.txt for recovery steps.</p></div>';
  }
  async function open(skipCheck=false){
    const data=await native('load'), saved=data?JSON.parse(data):null;
    if(saved&&(![1,2].includes(saved.version)||!Array.isArray(saved.visits)||!saved.hours||!saved.blocks))throw Error('Unrecognized file format.');
    demo=false;real=null;
    // Older builds stored a settings-only sample marker. Its empty planner
    // should stay empty while keeping the user's own setup.
    const legacy=saved?.sample===true&&!saved.visits.length&&!saved.blocks.length&&!saved.history?.length&&!saved.source&&!saved.mileage;
    state=!saved||legacy?M.fresh():saved;
    if(legacy){
      state.hours=saved.hours;
      state.settings=saved.settings||state.settings;
      state.prefs=saved.prefs||{};
    }
    const recovered=!!unsaved;
    if(recovered){state=unsaved;unsaved=null}
    state.version=2;state.history??=[];state.prefs??={};state.targets??={};
    delete state.sample;
    const assignedCodes=CalendarPrivacy.prepare(state);
    await loadRegion();
    appearance={mode:'system',theme:'pine',idle:10,...state.prefs.appearance};
    paint();locked=false;serial++;busy=false;hasError=false;tab='plan';filter='all';today=M.iso(new Date());day=state.planning?.focus||state.planning?.month||(state.targets[state.active]>=today?state.targets[state.active]:today);
    lastJSON=data||'';last=Date.now();render();
    if(recovered||assignedCodes){
      hasError=recovered;
      const run=serial;
      if(!await save()||locked||run!==serial||hasError)return;
      render();
    }
    if(skipCheck)return;
    if(state.prefs.checkUpdates===true&&!updateStarted)checkAtStartup();
    if(!state.prefs.tour&&!hasPlanner())Tour.welcome();
    else await sourceCheck();
  }
  async function sourceCheck(){
    if(!demo&&state?.source&&!locked)try{await CsvSource.check()}catch(e){if(!locked)fail(e.message)}
  }
  function hasPlanner(){
    const s=demo?real?.state:state;
    return !!(s&&(s.visits.length||s.blocks.length||s.history?.length||s.source||
      Object.keys(s.targets||{}).length||Object.keys(s.mileage?.days||{}).length||
      Object.values(s.mileage?.places||{}).some(Boolean)));
  }
  function resetView(){
    serial++;revision++;stopRequested=true;
    dialog.close();dialog.replaceChildren();clearTimeout(timer);$('#snack').replaceChildren();
    MapUI.reset();CsvSource.reset();Clients.reset();CaseList.reset();CalendarView.reset();Tour.reset();Mileage.reset();
    draft='';rows=[];editResult=null;recheck=false;proposed=null;
  }
  function finishWelcome(){
    if(locked||demo||!state)return Promise.resolve(false);
    state.prefs.tour=true;
    return bridge?save():Promise.resolve(true);
  }
  async function beginSample(){
    if(locked||busy||busyPin||!state)return false;
    if(!demo){
      const run=serial;
      let saved;
      busy=true;
      try{saved=await finishWelcome()}finally{if(run===serial)busy=false}
      if(locked||run!==serial)return false;
      if(!saved||hasError||(bridge&&lastJSON!==JSON.stringify(state))){
        fail('Save your current planner before starting the walkthrough.');
        return false;
      }
      real={state,day,tab,filter,mode:CalendarView.mode(),appearance:{...appearance},top:window.scrollY};
    }
    resetView();
    demo=true;
    state=M.demo();state.version=2;state.active=1;
    state.prefs={appearance:{...appearance}};
    day=state.targets[1];tab='plan';filter='all';
    render();window.scrollTo(0,0);
    return true;
  }
  function endSample(){
    if(!demo||!real||locked||busy)return false;
    const prior=real,restore=hasPlanner();
    resetView();
    real=null;demo=false;state=prior.state;
    appearance=prior.appearance;paint();
    day=restore?prior.day:M.iso(new Date());tab=restore?prior.tab:'plan';filter=restore?prior.filter:'all';
    if(tab==='schedule')CalendarView.open(prior.mode,day);
    else render();
    window.scrollTo(0,restore?prior.top:0);
    return true;
  }
  function save(){
    if(!state||locked)return Promise.resolve(false);
    CalendarPrivacy.prepare(state);
    MileagePlan.sync(state);
    if(state.travel)Travel.sync(state);
    if(demo)return Promise.resolve(true);
    if(!bridge)return Promise.resolve(false);
    const data=JSON.stringify(state);
    if(data===lastJSON&&!hasError)return lastSave;
    const r=++revision,run=serial;
    lastJSON=data;
    lastSave=native('save',data).then(()=>{
      if(r===revision&&serial===run&&!locked){hasError=false;const t=$('#saved');if(t)t.textContent='Saved on this PC';$('#storageError')?.remove()}
      return true;
    }).catch(e=>{
      if(serial===run&&!locked&&r===revision){hasError=true;render();snack(e.message)}
      return false;
    });
    return lastSave;
  }
  async function erase(all,keys,pass){
    if(demo)throw Error('End sample mode before managing saved data.');
    if(locked||busy||!state||!bridge)throw Error('Open the Windows planner first.');
    const run=serial;
    busyPin=busy=true;
    try{
      if(!await save()||serial!==run||hasError)throw Error('Could not confirm the last save. Nothing was removed.');
      const before=lastJSON;
      const next=all?null:JSON.stringify(Removal.replace(JSON.parse(before),keys,M.iso(new Date())));
      const token=await native('prepareRemoval',pass+'\n'+before);
      if(!token||run!==serial||before!==lastJSON||minimizePending)throw Error('The planner changed. Review your selection and try again.');
      if(all)updateResult=null;
      if(all)await native('removeAll',token);else await native('replacePrivate',token+'\n'+next);
      locked=true;resetView();
      lastJSON='';unsaved=null;lastSave=Promise.resolve(true);state=null;
      $('#app').innerHTML='<div class="nothing">Opening your planner.</div>';
      await startup(true);
      if(!locked)snack(all?'Private planner data removed. Your planner is empty.':'Selected data removed from Daymark and its backup.');
    }finally{
      busyPin=busy=false;
      if(minimizePending){minimizePending=false;if(pin&&!locked)await lock()}
    }
  }
  function settings(){
    const appearanceModes={light:'Light',dark:'Dark',system:'Use Windows'};
    const themes=`<div class="between"><h3>Appearance</h3><span class="hint">${demo?'Temporary in sample mode':'Saved automatically'}</span></div>
      <div class="segments">${Object.entries(appearanceModes).map(([k,v])=>btn('displayMode',v,'',appearance.mode===k?'on':'',k)).join('')}</div>
      <div class="themes">${Object.entries(themeNames).map(([k,v])=>btn('displayTheme','<i data-swatch="'+k+'"></i>'+v,'','btn '+(appearance.theme===k?'selected':''),k)).join('')}</div>`;
    if(demo){
      modal('Sample settings',`${themes}
        ${CalendarPrivacy.panel(state,'settings')}
        <div class="settingsSection settingsGrid">${btn('hours','Hours & units','clock')}${btn('help','Replay walkthrough','help')}</div>
        <p class="hint">Practice changes stay here. End sample mode to manage your PIN, saved planner or CSV files.</p>`,
        btn('close','Done','','ghost')+btn('sampleEnd',hasPlanner()?'End sample mode and return to my planner':'End sample mode and start fresh','','solid'));
      return;
    }
    modal('Settings',`${themes}
      <div class="settingsSection">
        <div class="between"><h3>Privacy</h3><span class="tag">${pin?'PIN enabled':'Windows encryption'}</span></div>
        <p class="hint">The client list and local backup are encrypted for this Windows account. A PIN adds a separate unlock requirement. Original CSVs, exports and copied text remain outside this protection.</p>
        <div class="row">${btn('pinSetup',pin?'Change PIN':'Set a PIN','lock') + (pin?btn('pinRemove','Remove PIN','','btn')+btn('lock','Lock now','','ghost'):'')}</div>
        ${pin?`<label class="field">Lock on minimize and after inactivity<select id="idleDelay">${[1,5,10,15,30,60].map(n=>'<option value="'+n+'" '+(n===appearance.idle?'selected':'')+'>'+n+' min</option>').join('')}</select></label>`:''}
      </div>
      ${CalendarPrivacy.panel(state,'settings')}
      <div class="settingsSection settingsGrid">
        ${btn('hours','Hours & units','clock')}${btn('sourceOpen','CSV source','source')}
        ${btn('diagnostic','Offline map','pin')}${btn('help','Replay walkthrough','help')}
      </div><div class="between settingsSection"><div><h3>Saved data</h3><p class="hint">Clear selected records or reset Daymark</p></div>${btn('removalOpen','Purge data','','btn caution')}</div>
      <div class="settingsSection"><div class="between"><h3>Daymark 0.17.0</h3>${btn('programUpdates','Program updates','sync')}</div><div id="updatePreference" class="hint">Checking setup…</div></div>`,btn('close','Done','','solid'));
    updateOptions($('#updatePreference'));
    if(pin)$('#idleDelay').onchange=e=>update('idle',Number(e.target.value),false);
  }
  actions.calendarPrivacy=origin=>{
    const selection=origin==='export'?{scope:val('exportScope'),blocks:$('#icsBlocks').checked}:null;
    const top=dialog.scrollTop;
    state.prefs.calendarPrivacy=!CalendarPrivacy.enabled(state);
    render();
    if(selection)Clients.exportDialog(selection);
    else if(origin==='settings')settings();
    if(dialog.open)dialog.scrollTop=top;
    $(dialog.open?'#modal .privacy-toggle':'.cal-privacy')?.focus({preventScroll:true});
    return save();
  };
  let updateStarted=false,updateResult=null,updateDismissed=false,updateBusy=false,updateSequence=0;
  const autoDownload=()=>state?.prefs?.downloadUpdates===true;
  function updateButton(){
    return updateResult?.ready?btn('programUpdates','Update &amp; restart','sync','solid','install'):
      btn('programUpdates','Review update','sync','btn','review');
  }
  function updateBanner(){
    if(!updateResult?.available||updateResult.error||updateDismissed||state?.prefs?.checkUpdates!==true||demo||locked)return '';
    const status=updateResult.ready?'downloaded and verified':'available';
    return `<div class="release-bar"><span>Daymark ${esc(updateResult.version)} is ${status}.</span>${updateButton()}${btn('hideUpdate','Later','','link')}</div>`;
  }
  function refreshUpdateNotice(){
    const area=$('#updateNotice');
    if(area)area.innerHTML=updateBanner();
    const status=$('#checkStatus'),review=$('#reviewAvailable'),check=$('#manualCheck');
    if(status)status.textContent=checkMessage();
    if(review)review.innerHTML=updateResult?.available&&!updateResult.error&&state?.prefs.checkUpdates?updateButton():'';
    if(check){
      check.disabled=updateBusy;
      check.hidden=!state?.prefs?.checkUpdates||!!updateResult?.ready;
    }
  }
  actions.hideUpdate=()=>{updateDismissed=true;refreshUpdateNotice()};
  async function checkAtStartup(){
    if(!bridge||locked||demo||updateBusy||!state.prefs.checkUpdates)return;
    updateStarted=true;updateBusy=true;updateDismissed=false;updateResult=null;
    const run=serial,request=++updateSequence;
    refreshUpdateNotice();
    try {
      const result=JSON.parse(await native('updateStatus',autoDownload()?'download':'check'));
      if(request===updateSequence&&run===serial&&!locked&&!demo&&state.prefs.checkUpdates)updateResult=result;
    }catch{
      if(request===updateSequence)updateResult={error:'Unavailable'};
    }finally{
      if(request===updateSequence){
        updateBusy=false;
        if(run===serial&&!locked&&!demo){
          refreshUpdateNotice();
          if(updateResult?.ready&&dialog.open&&$('#reviewAvailable button'))dialog.scrollTop=dialog.scrollHeight;
        }
        else updateStarted=false;
      }
    }
  }
  function checkMessage(){
    if(!state.prefs.checkUpdates)return 'Automatic checks are off.';
    if(updateBusy)return autoDownload()?'Checking GitHub and preparing any new update…':'Checking GitHub…';
    if(updateResult?.error)return updateResult?.available?'Could not download and verify this release. Try again in Program updates.':'Could not check for updates. Try again in Program updates.';
    if(updateResult?.ready)return 'Daymark '+updateResult.version+' is downloaded and verified.';
    if(updateResult?.available)return 'Version '+updateResult.version+' is available.';
    return updateResult?.version?'Daymark is up to date.':'Daymark will check when you next open your planner.';
  }
  async function updateOptions(area){
    const run=serial;
    let configured=false;
    try {configured=!!JSON.parse(await native('updateStatus'))?.configured}catch{}
    if(!area?.isConnected||run!==serial||locked||demo)return;
    if(!configured){
      area.textContent='Online updates are not connected in this edition. Program updates can still open a signed update file.';
      return;
    }
    const enabled=state.prefs.checkUpdates===true;
    area.innerHTML=`<label class="startup-check"><input type="checkbox" id="checkUpdates" ${enabled?'checked':''}>Check for updates when Daymark opens</label>
      <div id="autoOptions" ${enabled?'':'hidden'}>
        <label class="startup-check"><input type="checkbox" id="downloadUpdates" ${autoDownload()||!enabled&&state.prefs.downloadUpdates===undefined?'checked':''}>Download and verify updates automatically</label>
        <div>Daymark waits for you to click Update &amp; restart before installing.</div>
      </div>
      <div>GitHub can see your IP address. Client records and maps stay on this PC.</div>
      <div class="flow"><span id="checkStatus" role="status"></span>
        <button type="button" id="manualCheck" class="link" ${enabled?'':'hidden'}>Check now</button><span id="reviewAvailable"></span></div>`;
    const input=area.querySelector('#checkUpdates'),download=area.querySelector('#downloadUpdates');
    const check=area.querySelector('#manualCheck');
    check.onclick=checkAtStartup;
    refreshUpdateNotice();
    input.onchange=download.onchange=async()=>{
      if(run!==serial||locked||demo)return;
      input.disabled=download.disabled=check.disabled=true;
      const before=state.prefs.checkUpdates===true;
      state.prefs.checkUpdates=input.checked;
      state.prefs.downloadUpdates=download.checked;
      area.querySelector('#autoOptions').hidden=check.hidden=!input.checked;
      updateSequence++;updateBusy=false;updateResult=null;updateDismissed=false;
      if(before)try{await native('updateStatus','stop')}catch{}
      if(run!==serial||locked||demo)return;
      const ok=await save();
      if(run!==serial||locked||demo||!area.isConnected)return;
      input.disabled=download.disabled=false;
      refreshUpdateNotice();
      if(!ok)area.querySelector('#checkStatus').textContent='Save your planner to keep this setting.';
    };
  }
  actions.programUpdates=async(id,button)=>{
    if(demo)return fail('End sample mode before checking for updates.');
    const run=serial;
    button.disabled=true;
    try{
      if(!await save()||hasError)throw Error('Save your changes before opening the updater.');
      if(run===serial&&!locked)await native('programUpdates',id==='install'?'install':id==='review'?'review':'');
    }catch(e){if(serial===run&&!locked)fail(e.message)}
    finally{button.disabled=false}
  };
  function update(k,v,renew=true){
    appearance[k]=v;state.prefs.appearance={...appearance};paint();save();if(renew)settings();
  }
  const pinField=(text,id)=>field(text,id,'','password','inputmode="numeric" autocomplete="off" maxlength="12" pattern="[0-9]{6,12}"');
  function pinSetup(remove=false){
    if(demo)return fail('End sample mode before changing your PIN.');
    const title=remove?'Remove PIN':pin?'Change PIN':'Set a PIN';
    modal(title,`<div class="${remove?'infobox':'warning'}">${remove?'The data will still be encrypted for this Windows account. Anyone using this account can open Daymark without the PIN.':'Use 6 to 12 digits. You’ll need this PIN and the same Windows account to open your data. There is no PIN reset. Keep it in a safe place.'}</div>
      ${pin?pinField('Current PIN','currentPin'):''}${remove?'':pinField('New PIN','newPin')+pinField('Confirm PIN','confirmPin')}
      <p class="hint">${remove?'This also removes the PIN from the automatic backup.':'Daymark locks when minimized or idle. Finish edits before switching away. Your encrypted working file and automatic backup will both use the new PIN.'}</p>`,
      btn('settings','Cancel','','ghost')+btn('pinCommit',title,'',remove?'danger':'solid',remove?'remove':'set'));
    const inputs=$$('#modal input');inputs[0].focus();
    inputs.at(-1).onkeydown=e=>{if(e.key==='Enter')$('[data-act=pinCommit]').click()};
  }
  async function pinCommit(mode){
    if(demo)return fail('End sample mode before changing your PIN.');
    const next=mode==='remove'?'':val('newPin');
    if(mode!=='remove'&&!/^\d{6,12}$/.test(next))return fail('Choose 6 to 12 digits.');
    if(mode!=='remove'&&next!==val('confirmPin'))return fail('The two entries do not match.');
    if(pin&&!val('currentPin'))return fail('Enter the current PIN.');
    const current=pin?val('currentPin'):'';
    busyPin=busy=true;
    const button=$('[data-act=pinCommit]');button.disabled=true;
    try{
      if(!await save())throw Error('Could not save your list. PIN unchanged.');
      await native('setPin',JSON.stringify({current,next}));
      pin=!!next;last=Date.now();render();
      settings();
    }catch(e){fail(e.message)}
    finally{
      busyPin=busy=false;button.disabled=false;
      if(minimizePending){minimizePending=false;if(pin)lock()}
    }
  }
  function showLock(){
    locked=true;
    $('#app').innerHTML=`<main class="lockbg"><div class="panel lockcard stack"><div class="brand">${logo}Daymark</div><div><h1>Planner locked</h1><p class="hint">Enter your PIN to view clients and appointments.</p></div>${pinField('PIN','unlockPin')}<div role="alert" id="unlockError" class="error"></div>${btn('unlock','Unlock','lock','solid')}</div></main>`;
    const el=$('#unlockPin');el.focus();el.onkeydown=e=>{if(e.key==='Enter')$('[data-act=unlock]').click()};
  }
  async function lock(){
    if(busyPin){minimizePending=true;return}
    if(locked||!pin)return;
    // Leave no current view, hidden dialog or expired lookup on screen while locked.
    locked=true;resetView();lastJSON='';busy=false;
    if(demo){
      appearance=real.appearance;paint();
      demo=false;real=null;state=null;
    }
    $('#app').innerHTML='<div class="nothing">Locking…</div>';
    const previous=lastSave;
    try{
      const success=await previous;
      if(!success&&state)unsaved=state;
      await native('lock');
      state=null;day=today;showLock();
    }catch(e){state=null;errorScreen(e)}
  }
  async function unlock(){
    const pinText=val('unlockPin');const b=$('[data-act=unlock]');b.disabled=true;
    let ready=false;
    try{
      await native('unlock',pinText);ready=true;
      $('#unlockPin').value='';await open();
    }catch(e){
      if(ready)return errorScreen(e);
      $('#unlockError').textContent=e.message;$('#unlockPin').value='';$('#unlockPin').focus();b.disabled=false;
    }
  }
  function minimized(){if(pin||busyPin)lock()}
  for(const event of ['keydown','pointerdown','pointermove','wheel'])document.addEventListener(event,()=>{last=Date.now()},{passive:true});
  setInterval(()=>{if(!locked&&pin&&Date.now()-last>=appearance.idle*60000)lock()},3000);
  document.addEventListener('keydown',e=>{if(e.ctrlKey&&e.key.toLowerCase()==='l'&&pin){e.preventDefault();lock()}});
  Object.assign(actions,{settings,displayTheme:id=>update('theme',id),displayMode:id=>update('mode',id),pinSetup:()=>pinSetup(),pinRemove:()=>pinSetup(true),pinCommit,lock,unlock});
  return {startup,save,erase,updateBanner,sourceCheck,minimized,beginSample,endSample,hasPlanner,finishWelcome,enabled:()=>pin,locked:()=>locked,current:()=>serial};
})();

