let draft='',rows=[],recheck=false,stopRequested=false,editResult=null;
const signature=v=>JSON.stringify([v.name,v.address,v.phone].map(normalize));
const normalize=a=>a.replace(/\s+/g,' ').trim().toLowerCase();
// The sample map is for exploring. Address searches always use a real, saved map.
const canLocateAddress=()=>!demo&&currentRegion?.ready===true;
const intakeRegionLabel=()=>currentRegion?.region||'the selected area';
const mapSetupHint=()=>demo
  ?'Address lookup and pin placement are off in sample mode.'
  :'To look up addresses or place pins, choose a map in Settings → Offline map.';
function exampleAddress(i=0){
  return ['123 Example Rd','456 Sample Ave'][i]+', City, State ZIP';
}

function preferredUnitField(p){
  const max=Math.floor(1439/Units.minutes(state));
  return `<div class="row">
    ${field('Units per appointment (optional)','preferredUnits',p?.units??'','number','inputmode="numeric" min="1" max="'+max+'" step="1" placeholder="Company default" aria-describedby="unitHelp"')}
    <div class="grow hint" id="unitHelp"><span id="unitPreview" role="status"></span><br>
    ${Units.minutes(state)} min per unit. Leave blank for the company default (${esc(Units.preferred(state,{}))}).${p?.status==='booked'?' Existing bookings keep their length.':''}</div>
  </div>`;
}
function readPreferredUnits(){
  if($('#preferredUnits').validity.badInput)throw Error('Enter whole units, or leave blank for the company default.');
  return Intake.readUnits(val('preferredUnits'),state);
}
function showPreferredUnits(){
  const input=$('#preferredUnits'),preview=$('#unitPreview');
  input.oninput=()=>{
    try{
      const units=readPreferredUnits();
      preview.textContent=units?'Future visits · '+Units.preferred(state,{units}):'Using company default';
    }catch(err){preview.textContent=err.message}
  };
  input.oninput();
}

function addVisits(reset=true){
  if(reset)draft='';
  modal('Add visits',`${demo?'<div class="infobox">Practice only. Use fictional details. End sample mode to enter or import your own clients.</div>':''}
    <div class="row">${btn('single','Add one client','user','btn')}<span class="tag">One-time import</span>${btn('sourceOpen','Linked CSV','source','link')}</div>
    <div class="between"><h3>Paste addresses or open a CSV</h3>${btn('template','CSV template','export','link')}</div>
    <label class="field">One address per line, or Name | Address | Phone
    <textarea id="paste" rows="6" autofocus spellcheck="false" placeholder="${esc(exampleAddress())}&#10;${esc(exampleAddress(1))}">${esc(draft)}</textarea></label>
    ${btn('sourceImport','Choose a local CSV or text file','source','btn')}
    <p class="hint">Paste spreadsheet columns with headers or open a UTF-8 CSV, including an exported Daymark client list. Keep Client IDs intact. Only Address is required. Include street number, city, state and ZIP for local lookup. Use Linked CSV for updates to existing clients.</p>
    <p class="hint">Optional plan columns include Frequency, Track From, Weekly Count, Different Weeks and Units. Each unit is ${Units.minutes(state)} minutes here. Blank Units use the company default. Unit (singular) is an apartment number.</p>
    <p class="hint">Up to 1,000 clients and 8 MB. Preview runs on this PC. Store unencrypted CSVs privately.</p>`,foot('preview','Preview list'),true);
  actions.sourceImport=async()=>{
    const run=Session.current(),box=$('#paste');
    const raw=await native('sourceImport');
    if(!raw||run!==Session.current()||!box.isConnected)return;
    const file=JSON.parse(raw);
    if(file.error)return fail(file.error);
    box.value=file.csv;$('#err').textContent='';
  };
}
let singleDraft=false;
function single(previous={}){
  if($('#paste'))draft=$('#paste').value;
  const p=typeof previous==='object'?previous:{};
  modal('Add client',ClientFields.html(p,true),
    btn('back','Import a list','source','ghost')+btn('singleReview','Review client','right','solid'),true);
  ClientFields.mount(p);
}
function singleReview(){
  const data=M.record(ClientFields.read());
  if(state.visits.length>=1000)return fail('This list supports up to 1,000 clients.');
  if(state.visits.some(p=>signature(p)===signature(data)))return fail('This client is already on your list.');
  rows=[data];recheck=false;singleDraft=true;review();
}
function editSingle(){single(rows[0])}
function preview(){
  singleDraft=false;
  draft=$('#paste').value;
  if(draft.length>8000000||new TextEncoder().encode(draft).length>8000000)return fail('Paste a list of 8 MB or less.');
  const result=Intake.parse(draft,{state});
  if(result.errors.length)return fail(result.errors.slice(0,10).join('\n'));
  if(!result.rows.length)return fail('Paste one or more complete addresses.');
  const current=state.visits, known=new Set(current.map(signature));
  const withoutId=new Set(current.filter(p=>!p.csvId).map(signature));
  const knownIds=new Set([...Roster.ids(current).values()].map(normalize)),seenIds=new Set();
  rows=[];
  for(const p of result.rows){
    if(p.address.length>500||p.notes.length>4000||p.name.length>150||p.phone.length>60||(p.county||'').length>80||(p.clientId||'').length>100)return fail('A field is too long. Check IDs, names, phone numbers, notes and addresses.');
    const key=signature(p),id=normalize(p.clientId||'');
    if(id&&seenIds.has(id))return fail('Repeated Client ID. Give each client a unique ID before importing.');
    if(id)seenIds.add(id);
    if(id?knownIds.has(id)||withoutId.has(key):known.has(key))continue;
    known.add(key);
    if(!id)withoutId.add(key);
    const {clientId,...contact}=p;
    rows.push(M.record({...contact,csvId:clientId||'',county:M.county(p.county)}));
  }
  if(!rows.length)return fail('These clients are already on your list. Use Linked CSV to review updates or edit a client directly.');
  if(rows.length+current.length>1000)return fail('This preview supports up to 1,000 visits. Reduce the list and try again.');
  recheck=false;
  review(result.rows.length-rows.length);
}
// Batch lookup can also place secondary destinations without adding them
// as separate clients or changing the primary grouping address.
function reviewLocations(){return rows.flatMap(p=>[p,...(p.addresses||[])])}
function review(skipped=0,after=false){
  const locations=reviewLocations(),missing=locations.filter(p=>!M.isLocated(p));
  let locationIndex=0;
  const body=rows.map(p=>{
    const phones=[{label:p.phoneLabel,number:p.phone},...(p.phones||[])].filter(v=>v.number);
    const numbers=phones.map(v=>`<br><small>${v.label?esc(v.label)+' · ':''}${esc(v.number)}</small>`).join('');
    const places=[{...p,label:p.addressLabel},...(p.addresses||[])].map((v,i)=>{
      const status=M.isLocated(v)?(v.county?esc(M.countyLabel(v.county)):'Located'):'<span class="note">'+esc(v.issue||'Not located')+'</span>';
      const label=v.label||(!i?'Primary':'Meeting site');
      const key=locationIndex++;
      const check=btn('reviewPin',M.isLocated(v)?'Check pin':v.issue?'Review location':'Add pin','','minilink',key);
      return `<div class="${i?'client-alt':''}"><b>${esc(label)}</b> · ${status}<br>${esc(v.address)}${v.matched?'<br><small>Matched '+esc(v.matched)+'</small>':''}${check?'<br>'+check:''}</div>`;
    }).join('');
    return `<tr><td>${esc(p.name||'—')}${numbers}</td><td>${places}</td>
      <td>${esc(Frequency.label(p))}${p.differentWeeks?' · Separate weeks':''}<br><small>${p.units?'':'Company default · '}${esc(Units.preferred(state,p))}</small></td></tr>`;
  }).join('');
  const lookup=missing.length&&!after&&canLocateAddress();
  reviewContext={skipped,after};
  modal(recheck?'Review unassigned addresses':singleDraft?'Review client':'Review your list',`<p><b>${num(rows.length,'client')}</b> · ${locations.length-missing.length} located · ${missing.length} unlocated${skipped?' · '+skipped+' duplicates skipped':''}</p>
    <div class="scroll"><table class="client-review"><thead><tr><th>Contact</th><th>Locations</th><th>Visit plan</th></tr></thead><tbody>${body}</tbody></table></div>
    ${lookup?`<div class="infobox">Search the offline map for ${esc(intakeRegionLabel())}. Only unique address matches with a verified city or ZIP are placed automatically.</div>`:''}
    ${missing.length&&!canLocateAddress()?`<div class="infobox">${demo?'':'You can save these addresses now. '}${mapSetupHint()}</div>`:''}
    ${missing.length?`<p class="hint">Primary addresses without a location appear in <b>Needs review</b>. ${demo?'You can enter coordinates in the client details.':!canLocateAddress()?'Once a map is ready, select <b>Find locations</b> there. For other meeting places, edit the client.':'You can edit a client later to place missing pins.'}</p>`:''}
    ${!missing.length?'<div class="infobox">Ready to group by '+esc(M.modes[state.settings.mode].toLowerCase())+' · '+settingText(state.settings)+'.</div>':''}`,
    (recheck?btn('close','Cancel','','ghost'):btn(singleDraft?'editSingle':'back','Back','left','ghost'))+
    (lookup?btn('keep',recheck?'Keep existing pins':'Add without lookup','','btn')+btn('lookup','Look up '+missing.length,'pin','solid'):btn('keep',recheck?'Apply results':singleDraft?'Add client':'Add clients','','solid')),true);
}
let reviewContext={skipped:0,after:false};
actions.reviewPin=(id,button)=>{
  const place=reviewLocations()[Number(id)];
  if(!place)return;
  const primary=rows.includes(place);
  const {skipped,after}=reviewContext;
  const rowData={...place,label:primary?place.addressLabel:place.label};
  const top=button?.closest('.scroll')?.scrollTop||0;
  modal('Review location',`<div id="clientFields" data-mode="edit">${ClientFields.placeRow(rowData,false,0)}</div>
    <p class="hint">Changes stay in the preview until you apply the list.</p>`,
    btn('reviewCancel','Back to list','','ghost')+btn('reviewUse','Update preview','check','solid'),true);
  dialog.classList.add('client-editor');
  const row=$('.client-place');
  if(!primary){
    row.querySelector('.client-place-tools small').textContent='Meeting address';
    row.querySelector('[data-part=address]').closest('label').firstChild.textContent='Meeting address';
  }
  ClientFields.bindLocations();
  const back=()=>{
    review(skipped,after);
    $('#modal .scroll').scrollTop=top;
  };
  $('#modal [data-act=reviewCancel]').onclick=e=>{e.stopPropagation();if(!busy)back()};
  $('#modal [data-act=reviewUse]').onclick=e=>{
    e.stopPropagation();
    if(busy||Session.locked())return;
    try{
    const {label,...next}=ClientFields.readPlace(row);
    const owner=rows.find(p=>p===place||p.addresses?.includes(place));
    if(!owner)return;
    if([owner,...(owner.addresses||[])].some(p=>p!==place&&normalize(p.address)===normalize(next.address)))
      return fail('This client already has that address.');
    Object.assign(place,next,primary?{addressLabel:label}:{label});
    delete place.issue;
    back();
    }catch(e){fail(e.message)}
  };
  if(place.issue&&canLocateAddress())return actions.locateOne('',row.querySelector('[data-act=locateOne]'));
};
async function lookup(){
  if(!canLocateAddress())return fail(mapSetupHint());
  const run=Session.current();

  stopRequested=false;busy=true;
  const region=currentRegion,cache=new Map(), missing=reviewLocations().filter(p=>!M.isLocated(p));
  modal('Finding locations','<p id="progress"></p><progress style="width:100%" id="bar" value="0" max="'+missing.length+'"></progress><p class="hint">Checking the offline map on this PC. You can stop and keep completed results.</p>',btn('stop','Stop after this address','','btn'));
  let problem='',n=0;
  try {
    for(const p of missing){
      if(stopRequested)break;
      $('#progress').textContent='Checking address '+(n+1)+' of '+missing.length;
      const key=normalize(p.address);
      if(!cache.has(key)) {
        if(n&&n%25===0)await new Promise(r=>setTimeout(r,0));
        if(stopRequested||!canLocateAddress()||Session.current()!==run)break;
        cache.set(key,M.matches(await native('lookup',p.address)));
      }
      if(region!==currentRegion){problem='The active map changed. Review these results and try again.';break}
      if(stopRequested||Session.current()!==run||!canLocateAddress())break;
      const m=cache.get(key);
      if(m.length===1&&m[0].exact) {
        // The offline index verifies the state, including names and omitted state fields.
        const {lat,lon,county,matched}=m[0];
        Object.assign(p,{lat,lon,county:county||p.county,matched});
      } else p.issue=m.length?matchTitle(m[0]):'No match';
      $('#bar').value=++n;
    }
  }catch(e){problem=e.message}
  finally{if(Session.current()===run){busy=false;review(0,true);if(problem)fail(problem)}}
}
function keep(){
  reviewLocations().forEach(p=>{delete p.issue});
  if(recheck){const ids=new Set(rows.map(p=>p.id));state.visits=state.visits.filter(p=>!ids.has(p.id))}
  M.assign(state,rows);
  if(rows.length===1)state.active=rows[0].area;
  filter='all';if(!singleDraft||tab!=='clients')tab='plan';day=chosen();
  const missing=reviewLocations().filter(p=>!M.isLocated(p)).length;
  const msg=(recheck?'Reviewed ':'Added ')+num(rows.length,'client')+(missing?' · '+missing+' unlocated':'');
  rows=[];draft='';singleDraft=false;recheck=false;dismiss();refresh(msg)
}
function edit(id,section){
  const v=get(id),p=v?.ownerId?get(v.ownerId):v;
  if(!p)return snack('This client is no longer available.');
  modal('Edit client',ClientFields.html(p,false),foot('saveEdit','Save changes',p.id),true);
  ClientFields.mount(p,section==='cases'?'cases':'contact');
}
function hidePin(el=$('#pinLocator')){
  if(!el||el.hidden)return;
  el.hidden=true;el.replaceChildren();MapUI.mount();
}
function correctPin(id,btnEl,center=null){
  if(!canLocateAddress())return fail(mapSetupHint());
  // The mileage picker uses the same pin control outside client entry.
  const row=btnEl?.closest('.client-place');
  const input=(key,fallback=key)=>row?row.querySelector('[data-part="'+key+'"]'):$('#'+fallback);
  const box=input('pin','pinLocator'),lat=input('lat'),lon=input('lon');
  if(!box.hidden)return hidePin(box);
  for(const other of $$('.client-pin:not([hidden])'))hidePin(other);
  const original=M.isLocated({lat:lat.valueAsNumber,lon:lon.valueAsNumber});
  let base=center||(original?{lat:lat.valueAsNumber,lon:lon.valueAsNumber}:null);
  let zoom=center?18:original?18:10;
  if(!base){
    // Keep an existing pin when editing, but don't center new pins on a previous region.
    base=Geo.center(state.visits.filter(p=>Geo.inRegion(p,currentRegion)));
    if(!Geo.inRegion(base,currentRegion)){
      base=regionCenter();
      if(currentRegion){
        const {north,south,west,east}=currentRegion;
        if([north,south,west,east].every(Number.isFinite)){
          zoom=Math.max(9,Math.min(13,MapUI.fit([MapUI.project(north,west),MapUI.project(south,east)],636,335).z));
        }
      }
    }
  }
  let newPoint=null;
  const region=currentRegion;
  const config={original:!!original&&!center,zoom,update(lat,lon,z,status){
    const valid=status==='ready'&&z>=17&&currentRegion===region;
    newPoint=valid?{lat:lat.toFixed(7),lon:lon.toFixed(7)}:null;
    const message=region!==currentRegion?'Map changed. Reopen this pin.':
      ({outside:'Outside this map. Move back into the covered area.',error:'Map could not load. Use Retry.',hidden:'Show streets to place a pin.',moving:'Positioning…'})[status]||
      (z<17?'Zoom in to choose a precise location.':valid?newPoint.lat+', '+newPoint.lon:'Loading the area under the crosshair…');
    const line=box.querySelector('.pinStatus');
    if(!line)return;
    line.textContent=message;
    box.querySelector('.usePin').disabled=!valid;
  }};
  box.hidden=false;
  box.innerHTML=`${center?'<p class="pin-finding"><b>'+esc(matchTitle(center))+'</b> '+esc(center.matched)+'<br>'+esc(center.reason||'Verify this location before using it.')+'</p>':''}
    <p class="small">Drag the map to put the crosshair over the entrance. Shift + arrow keys make small adjustments. ${original&&!center?'The blue marker shows the old position.':''}</p>
    ${MapUI.markup([{n:1,list:[{...base,id}]}],1,636,335,true,config)}
    ${center?.correction?'<label class="apply-spelling"><input type="checkbox" class="useSpelling"><span>Also correct the address to <b>'+esc(center.correction)+'</b></span></label>':''}
    <div class="between"><small class="pinStatus"></small><div class="row"><button type="button" class="ghost pinCancel">Cancel</button><button type="button" disabled class="solid usePin">Use position</button></div></div>`;
  box.querySelector('.pinCancel').onclick=()=>hidePin(box);
  box.querySelector('.usePin').onclick=()=>{
    if(!canLocateAddress())return fail(mapSetupHint());
    if(!newPoint||region!==currentRegion)return;
    const point=newPoint;
    if(box.querySelector('.useSpelling')?.checked&&center?.correction){
      const address=input('address','mileAddress');
      address.value=center.correction;
      address.dispatchEvent(new Event('input',{bubbles:true}));
    }
    lat.value=point.lat;lon.value=point.lon;
    hidePin(box);lat.dispatchEvent(new Event('input',{bubbles:true}));input('status','matched').textContent='Manual position · Save changes to apply.';
  };
  MapUI.mount();box.scrollIntoView({block:'end'});
}
function saveEdit(id){
  const p=get(id),q={...p,...ClientFields.read(p)};
  if(q.address!==p.address||q.lat!==p.lat||q.lon!==p.lon){
    const target=state.targets[p.area];
    const group=state.visits.filter(v=>v.area===p.area&&v.id!==id);
    // An empty old area should not strand a newly promoted office pin
    // when it is already close to another distance-based group.
    const rejoin=!group.length&&state.settings.mode==='distance'&&M.isLocated(q)&&
      Geo.nearestArea(q,M.areas(state).filter(a=>a.n&&a.n!==p.area).map(a=>a.list),state.settings)>=0;
    if(p.area&&M.isLocated(q)&&!rejoin&&(!group.length||Geo.nearestArea(q,[group],state.settings)===0))Object.assign(p,q);
    else{
      M.remove(state,p);M.assign(state,[q]);state.active=q.area;
      if(q.area===p.area&&target)state.targets[q.area]=target;
      day=chosen();
    }
  }else Object.assign(p,q);
  filter='all';dismiss();refresh('Client updated')
}
Object.assign(actions,{
  add:()=>addVisits(),single,singleReview,editSingle,back:()=>addVisits(false),preview,keep,lookup,stop(){stopRequested=true;$('#progress').textContent='Finishing the current address…'},
  resolve(){
    if(!canLocateAddress())return !demo&&actions.diagnostic?actions.diagnostic():fail(mapSetupHint());
    singleDraft=false;recheck=true;
    rows=state.visits.filter(p=>!p.area).map(p=>({...p,addresses:(p.addresses||[]).map(v=>({...v}))}));
    review();
  },
  template:async()=>{const status=await native('export',Intake.csv([Intake.template]));if(status)$('#err').textContent='Template saved.'},
  edit,saveEdit,correctPin,
  delete(id){if(Clients.hasExtras(id))return fail('Cancel additional appointments before removing this client.');const p=get(id);modal('Remove client?',`<p>Remove ${esc(p.name||p.address)}${p.status==='booked'?' and the confirmed appointment on '+pretty(p.date)+' at '+C.fmt(p.time):''}?</p>`,btn('edit','Back','','btn',id)+btn('confirmDelete','Remove client','','danger',id))},
  confirmDelete(id){M.remove(state,get(id));day=chosen();filter='all';dismiss();refresh('Client removed')}
});


function matchTitle(m){
  if(m.kind==='spelling')return 'Did you mean?';
  if(m.kind==='rangeSpelling')return 'Did you mean? · Estimated pin';
  if(m.kind==='range')return 'Estimated block';
  if(m.kind==='streetSpelling')return 'Did you mean? · Street only';
  if(m.kind==='street')return 'Street only';
  return m.exact?'House match':'Possible match';
}
function reviewMessage(items){
  const m=items[0];
  if(!m)return 'No match. '+(items.reason||'Check the street, city and ZIP.')+' Try pasting coordinates or placing a pin.';
  return (m.reason||'Choose a starting point, then check the entrance on the map.')+' Nothing is placed until you confirm.';
}
function coordinatePreview(p){
  if(!canLocateAddress()||!Geo.inRegion(p,currentRegion)||Math.abs(p.lat)>85.051128)return '';
  return MapUI.markup([{n:1,list:[{...p,id:'coordinate-preview'}]}],1,370,210,false,{preview:true,mark:true,zoom:18});
}
function coordinateText(p){
  return 'Latitude '+Number(p.lat.toFixed(8))+' · Longitude '+Number(p.lon.toFixed(8));
}
// Only intercept a coordinate pair the user explicitly pastes inside a location field.
function pairPaste(e,open){
  if(typeof Coordinates==='undefined'||!e.clipboardData)return;
  const text=e.clipboardData.getData('text/plain');
  if(!Coordinates.looksLike(text))return;
  e.preventDefault();
  open(text);
}
function pairEditor(box,initial,apply,cancel){
  if(!box||Session.locked()||!dialog.open)return;
  hidePin(box);
  const run=Session.current();
  box.hidden=false;
  box.innerHTML=`<div class="pair-editor">
      <label class="field">Paste latitude and longitude
        <input type="text" class="pair-input" maxlength="180" autocomplete="off" spellcheck="false" placeholder="Latitude, longitude">
      </label>
      <p class="hint">Paste both numbers together, latitude first. Include any minus sign. Daymark checks the pair on this PC.</p>
      <div class="pair-info" role="status"></div>
      <div class="pair-preview"></div>
      <div class="flow pair-actions"><button class="link pair-swap" type="button" hidden>Swap numbers</button><div class="grow"></div>
        <button class="ghost pair-cancel" type="button">Cancel</button>
        <button class="solid pair-apply" type="button" disabled>Use coordinates</button></div>
    </div>`;
  const input=box.querySelector('.pair-input'),info=box.querySelector('.pair-info'),view=box.querySelector('.pair-preview'),
    use=box.querySelector('.pair-apply'),swap=box.querySelector('.pair-swap');
  const live=()=>run===Session.current()&&!Session.locked()&&dialog.open&&input.isConnected;
  let pending=null;
  function draw(){
    if(!live())return;
    view.replaceChildren();
    const text=input.value.trim(),p=Coordinates.parse(text);
    pending=p;
    use.disabled=!p;
    swap.hidden=!p||Math.abs(p.lon)>90;
    info.className='pair-info';
    if(!p){
      info.textContent=text?'Enter two valid numbers. Latitude runs from −90 to 90 and longitude from −180 to 180. Paste the coordinates, not a map link.':'';
      if(text)info.classList.add('note');
    }else{
      info.textContent=coordinateText(p);
      const preview=coordinatePreview(p);
      if(preview){
        view.innerHTML=preview;
        info.textContent+=' · Check the blue marker.';
      }else if(canLocateAddress()){
        const flipped=!swap.hidden&&Geo.inRegion({lat:p.lon,lon:p.lat},currentRegion);
        info.classList.add('note');
        info.textContent+=flipped?' · Outside your map. Swapping the numbers would put this point inside it. Check the order.':' · Outside your map. Check the order and signs. This pin can be used for grouping, but mileage may be unavailable.';
      }else info.textContent+=' · No street preview. Check the order and signs before using this pin.';
    }
    MapUI.mount();
  }
  input.oninput=draw;
  input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();draw();use.focus()}};
  swap.onclick=()=>{if(pending){input.value=pending.lon+', '+pending.lat;draw()}};
  box.querySelector('.pair-cancel').onclick=()=>{if(live()){hidePin(box);cancel?.()}};
  use.onclick=()=>{
    if(!live()||!pending||!M.isLocated(pending))return;
    hidePin(box);apply(pending);
  };
  input.value=initial||'';draw();input.focus();box.scrollIntoView({block:'nearest'});
}

