'use strict';
// A single editor for the one-client add flow and the saved directory.
// The first phone and location stay in the legacy fields used for grouping.
const ClientFields=(()=>{
  const max=10;
  const root=()=>$('#clientFields');
  const list=k=>$$('#clientFields .client-'+k);
  const part=(row,k)=>row.querySelector('[data-part="'+k+'"]');
  const readPart=(row,k)=>part(row,k).value.trim();
  const isNew=()=>root().dataset.mode==='add';
  const office=()=>state.mileage?.places?.office;
  const attrs='autocomplete="off" spellcheck="false"';
  const options=(id,names)=>`<datalist id="${id}">${names.map(n=>'<option value="'+n+'"></option>').join('')}</datalist>`;
  function input(label,id,key,value,props,type='text'){
    return field(label,id,value,type,attrs+' data-part="'+key+'" '+props);
  }
  function editorId(creating,i,key){
    return i?'extra'+key[0].toUpperCase()+key.slice(1)+i:(creating?'s':'')+key;
  }
  function phoneRow(p,creating,i){
    const id=key=>editorId(creating,i,key);
    return `<div class="client-phone">
      ${input('Phone label',id('phoneLabel'),'label',p.label,'list="phoneTypes" maxlength="40" placeholder="Mobile, home…"')}
      ${input(i?'Phone number':'Primary phone',id('phone'),'number',p.number,'maxlength="60" placeholder="Number and extension"','tel')}
      <div class="row">${i?btn('primaryPhone','Make primary','','link')+sq('removePhone','x','Remove this phone'):btn('addPhone','Add phone','plus','btn')}</div>
    </div>`;
  }
  function placeRow(p,creating,i){
    const id=key=>editorId(creating,i,key);
    return `<div class="client-place" data-place-id="${esc(i?p.id||M.record().id:'')}" data-match-text="${esc(p.matched)}">
      <div class="client-place-inputs">
        ${input('Address label',id('addressLabel'),'label',p.label,'list="addressTypes" maxlength="40" placeholder="Home, office…"')}
        ${input(i?'Meeting address':'Primary address · Required',id('address'),'address',p.address,(i?'':'required ')+'maxlength="500" placeholder="'+esc(exampleAddress())+'"')}
      </div>
      <div class="flow client-place-tools">
        ${canLocateAddress()?btn('locateOne','Look up offline','search','link')+btn('correctPin','Place pin','pin','link',p.id||'new'):''}
        ${btn('pairEntry','Paste coordinates','pin','link')}
        <div class="grow"></div>
        ${i?btn('primaryAddress','Make primary','','link')+sq('removeAddress','x','Remove this address'):'<small>Used for area grouping</small>'}
      </div>
      <div data-part="status" ${i?'':'id="matched"'} class="hint" role="status">${esc(statusText(p))}</div>
      <div data-part="pin" ${i?'':'id="pinLocator"'} class="client-pin" hidden></div>
      <details class="client-coords"><summary>County and coordinates</summary>
        <div class="row">
          ${input('County',id('county'),'county',p.county,'maxlength="80"')}
          ${input('Latitude',id('lat'),'lat',p.lat??'','step="any" min="-90" max="90"','number')}
          ${input('Longitude',id('lon'),'lon',p.lon??'','step="any" min="-180" max="180"','number')}
        </div>
      </details>
    </div>`;
  }
  function statusText(p){
    return !M.isLocated(p)?'':p.matched?'Address match · '+p.matched:'Pin set · '+p.lat+', '+p.lon;
  }
  function html(p,creating){
    const id=k=>editorId(creating,0,k);
    const phones=[{label:p.phoneLabel,number:p.phone},...(p.phones||[])];
    const places=[{...p,label:p.addressLabel},...(p.addresses||[])];
    const cases=typeof CaseList!=='undefined'?CaseList.fields(p):'';
    const saved=office();
    const linked=!creating&&[p,...(state.history||[]).filter(v=>v.ownerId===p.id)]
      .some(v=>v.status==='booked'&&!v.meeting);
    return `<div id="clientFields" data-mode="${creating?'add':'edit'}">
      ${demo?'<p class="infobox">Practice only. Use fictional details.</p>':''}
      ${cases?`<div class="segments client-sections" role="group" aria-label="Client information">${btn('clientSection','Contact &amp; visits','user','on','contact')}${btn('clientSection','Caselist fields','source','','cases')}</div>`:''}
      <section id="clientContact" aria-label="Contact and visits">
        <div class="stack client-contact">
          <div class="client-name">
            ${field('Client name',id('name'),p.name,'text',attrs+' maxlength="150" placeholder="Full name (optional)"'+(creating?' autofocus':''))}
            ${!creating?`<div class="tag">${p.area?'Area '+p.area:'Needs review'}</div>`:''}
          </div>
          <div class="stack" id="clientPhones">${phones.map((v,i)=>phoneRow(v,creating,i)).join('')}</div>
          ${options('phoneTypes',['Mobile','Home','Work','Alternate','Other'])}
        </div>
        <section class="client-subsection">
          <div class="between"><h3>Visit locations</h3><div class="flow">
            ${saved?.address&&M.isLocated(saved)?btn('officeAddress','Use saved office','pin','link','','Copy the office from Mileage into this client'):''}
            ${btn('addAddress','Add address','plus','btn')}
          </div></div>
          ${canLocateAddress()?'':`<p class="infobox">${demo?'':'You can save the address now. '}${mapSetupHint()} You can also enter coordinates under <b>County and coordinates</b>.</p>`}
          ${linked?'<p class="hint">Changing the primary address also updates appointments booked there. Other meeting locations stay as booked.</p>':''}
          <div class="stack" id="clientPlaces">${places.map((v,i)=>placeRow(v,creating,i)).join('')}</div>
          ${options('addressTypes',['Home','Office','Work','Community','Other'])}
        </section>
        <section class="client-subsection">
          <h3>Visit plan</h3>${Frequency.fields(p)}${preferredUnitField(p)}
          <label class="field">Call notes<textarea id="${id('notes')}" rows="2" ${attrs} maxlength="4000" placeholder="Contact preferences or scheduling reminders">${esc(p.notes)}</textarea></label>
        </section>
        ${creating?'':`<div class="between client-subsection">
          ${btn('delete','Remove client','','link',p.id)}
          ${btn(p.status==='booked'?'clientHistory':'book',p.status==='booked'?'Appointments · '+pretty(p.date)+' at '+C.fmt(p.time):'Book visit','calendar','link',p.id)}
        </div>`}
      </section>
      ${cases?`<section id="clientCases" aria-label="Caselist fields" hidden>${cases}</section>`:''}
    </div>`;
  }
  function switchTo(tab){
    const cases=$('#clientCases');
    if(!cases)return;
    const showCases=tab==='cases',changed=showCases===cases.hidden;
    $('#clientContact').hidden=showCases;
    cases.hidden=!showCases;
    for(const button of $$('#clientFields .client-sections button')){
      const selected=button.dataset.id===tab;
      button.classList.toggle('on',selected);
      button.setAttribute('aria-pressed',String(selected));
    }
    if(changed)dialog.querySelector('.modalbody').scrollTop=0;
  }
  function dirty(){
    for(const b of $$('#clientFields [data-act="book"],#clientFields [data-act="clientHistory"]')){
      b.disabled=true;b.title='Save changes before continuing.';
    }
    $('#err').textContent='';
  }
  function invalidate(row){
    row.dataset.matchText='';
    delete row.dataset.awaitingAddress;
    part(row,'status').replaceChildren();
    if(!part(row,'pin').hidden)hidePin(part(row,'pin'));
  }
  function mount(p,tab='contact'){
    dialog.classList.add('client-editor');
    showPreferredUnits();
    switchTo(tab);
    bindLocations();
    if($('#clientCases'))CaseList.mountFields?.(p);
    limits();
  }
  function bindLocations(){
    root().addEventListener('focusout',e=>{if(e.target.dataset.part==='address'&&e.target.value.trim())delete e.target.closest('.client-place').dataset.awaitingAddress});
    root().addEventListener('paste',e=>{
      const row=e.target.closest('.client-place');
      if(row&&['address','lat','lon'].includes(e.target.dataset.part))
        pairPaste(e,text=>enterPair(row,text));
    });
    root().addEventListener('input',e=>{
      dirty();
      const row=e.target.closest('.client-place'),key=e.target.dataset.part;
      if(!row)return;
      if(key==='address'){
        if(row.dataset.awaitingAddress==='true'){
          if(!readPart(row,'address'))delete row.dataset.awaitingAddress;
          else return;
        }
        invalidate(row);
        for(const k of ['county','lat','lon'])part(row,k).value='';
        part(row,'status').textContent=readPart(row,'address')&&canLocateAddress()?'Look up the new address or set its pin.':'';
      }else if(key==='lat'||key==='lon'){
        invalidate(row);
        part(row,'status').textContent='Manual coordinates';
      }
    });
  }
  function enterPair(row,text=''){
    if(!row||busy)return;
    const saved=readPart(row,'address');
    for(const box of $$('.client-pin:not([hidden])'))hidePin(box);
    pairEditor(part(row,'pin'),text,p=>{
      if(readPart(row,'address')!==saved)return;
      part(row,'lat').value=p.lat;
      part(row,'lon').value=p.lon;
      part(row,'lat').dispatchEvent(new Event('input',{bubbles:true}));
      if(!saved)row.dataset.awaitingAddress='true';
      part(row,'status').textContent='Coordinates entered · '+coordinateText(p)+(saved?'':' · Add a street address or location label.');
    });
  }
  function limits(){
    root().querySelector('[data-act=addAddress]').disabled=list('place').length>=max;
    root().querySelector('[data-act=addPhone]').disabled=list('phone').length>=max;
  }
  function problem(element,message){
    const detail=element.closest('details');if(detail)detail.open=true;
    element.focus();
    throw Error(message);
  }
  function readPlace(row){
    const picker=part(row,'pin');
    const pending=picker.querySelector('.pair-input');
    if(pending)return problem(pending,'Choose Use coordinates or Cancel before saving.');
    if(!picker.hidden)return problem(picker.querySelector('.pinCancel'),'Choose Use position or Cancel before saving.');
    const address=readPart(row,'address'),label=readPart(row,'label'),county=M.county(readPart(row,'county'));
    const lat=part(row,'lat'),lon=part(row,'lon');
    const hasPin=!!(lat.value||lon.value||lat.validity.badInput||lon.validity.badInput);
    if(!address&&(row===list('place')[0]||label||county||hasPin))
      problem(part(row,'address'),'Enter the street, city, state and ZIP for this address.');
    const location={address,label,county,lat:null,lon:null,matched:row.dataset.matchText};
    if(hasPin){
      location.lat=lat.valueAsNumber;location.lon=lon.valueAsNumber;
      if(!M.isLocated(location))problem(lat,'Enter both latitude (−90 to 90) and longitude (−180 to 180).');
    }
    if(row.dataset.placeId)location.id=row.dataset.placeId;
    return location;
  }
  function read(p={}){
    const pre=isNew()?'s':'';
    let result;
    try{
      const phoneRows=list('phone').map(row=>{
        const label=readPart(row,'label'),number=readPart(row,'number');
        if(!number&&label)problem(part(row,'number'),'Enter a phone number or clear its label.');
        return {label,number};
      }).filter(v=>v.number);
      const [primary={},...phones]=phoneRows;
      const used=new Set();
      const [base,...addresses]=list('place').map(row=>{
        const place=readPlace(row),key=normalize(place.address);
        if(used.has(key))problem(part(row,'address'),'This address appears twice. Keep one copy of each meeting location.');
        if(key)used.add(key);
        return place;
      }).filter(v=>v.address);
      const {label:addressLabel,...place}=base;
      result={...place,addressLabel,addresses,phone:primary.number||'',phoneLabel:primary.label||'',phones,
        name:val(pre+'name'),notes:val(pre+'notes'),...Frequency.readFields(),units:readPreferredUnits()};
    }catch(error){switchTo('contact');throw error}
    if($('#clientCases')){
      try{
        result.caseFields=CaseList.readFields(p);
        const months=CaseList.readMonths?.(p);
        if(months)result.caseMonths=months;
      }
      catch(error){switchTo('cases');throw error}
    }
    return result;
  }
  function nextId(kind){
    let i=1;
    while($('#'+editorId(false,i,kind)))i++;
    return i;
  }
  function focusRow(row,key){
    dirty();limits();
    row.scrollIntoView({block:'center'});
    part(row,key).focus({preventScroll:true});
  }
  function addPhone(){
    if(list('phone').length>=max)return fail('Each client can have up to 10 phone numbers.');
    $('#clientPhones').insertAdjacentHTML('beforeend',phoneRow({},isNew(),nextId('phone')));
    focusRow(list('phone').at(-1),'number');
  }
  function addPlace(p={}){
    if(list('place').length>=max)return fail('Each client can have up to 10 addresses.');
    $('#clientPlaces').insertAdjacentHTML('beforeend',placeRow(p,isNew(),nextId('address')));
    focusRow(list('place').at(-1),'address');
  }
  function fillPlace(row,p){
    invalidate(row);
    for(const k of ['label','address','lat','lon','county'])part(row,k).value=p[k]??'';
    row.dataset.matchText=p.matched||'';
    part(row,'status').textContent=statusText(p);
  }
  function savedOffice(){
    const saved=office();
    if(!saved?.address||!M.isLocated(saved))return fail('Save an office address in Mileage first.');
    const rows=list('place');
    if(rows.some(row=>normalize(readPart(row,'address'))===normalize(saved.address)))
      return fail('This client already has the saved office address.');
    const empty=rows.find(row=>['address','label','county','lat','lon'].every(k=>!readPart(row,k)));
    const copy={address:saved.address,label:'Office',lat:saved.lat,lon:saved.lon};
    if(!empty)return addPlace(copy);
    fillPlace(empty,copy);focusRow(empty,'address');
  }
  function promotePhone(id,button){
    const row=button.closest('.client-phone'),first=list('phone')[0];
    if(!readPart(row,'number'))return problem(part(row,'number'),'Enter a number first.');
    for(const key of ['label','number']){
      const a=part(row,key),b=part(first,key);
      [a.value,b.value]=[b.value,a.value];
    }
    if(!readPart(row,'number')&&!readPart(row,'label'))row.remove();
    focusRow(first,'number');
  }
  function promoteAddress(id,button){
    const row=button.closest('.client-place'),first=list('place')[0];
    const next=readPlace(row);
    if(!next.address)return problem(part(row,'address'),'Enter an address first.');
    const old=['address','county','lat','lon','label'].some(k=>readPart(first,k))?readPlace(first):null;
    fillPlace(first,next);
    if(old){
      fillPlace(row,old);
      row.dataset.placeId=M.record().id;
    }else row.remove();
    MapUI.mount();
    focusRow(first,'address');
  }
  function removeRow(button,kind){
    button.closest('.client-'+kind).remove();
    MapUI.mount();dirty();limits();
    root().querySelector('[data-act='+(kind==='place'?'addAddress':'addPhone')+']').focus();
  }
  async function locateOne(id,button){
    if(!canLocateAddress())return fail(mapSetupHint());
    const row=button.closest('.client-place');
    const address=readPart(row,'address'),status=part(row,'status'),run=Session.current();
    if(!address)return problem(part(row,'address'),'Enter an address first.');
    if(typeof Coordinates!=='undefined'&&Coordinates.looksLike(address))return enterPair(row,address);
    hidePin(part(row,'pin'));
    const region=currentRegion;
    const live=()=>Session.current()===run&&region===currentRegion&&canLocateAddress()&&row.isConnected&&dialog.open&&readPart(row,'address')===address;
    busy=true;status.textContent='Checking the offline map…';$('#err').textContent='';
    try{
      const options=M.matches(await native('lookup',address));
      if(!live())return;
      if(!options.length){
        status.textContent=reviewMessage(options);
      }else if(options.length===1&&options[0].exact){
        const m=options[0];
        part(row,'lat').value=m.lat;part(row,'lon').value=m.lon;
        if(m.county)part(row,'county').value=m.county;
        row.dataset.matchText=m.matched||'';
        status.textContent='Check the match · '+m.matched;
        dirty();
      }else {
        status.textContent=reviewMessage(options);
        options.forEach(m=>{
          const choice=document.createElement('button');
          choice.type='button';choice.className='pick';
          choice.textContent=matchTitle(m)+' · '+(m.matched||m.lat+', '+m.lon);
          choice.onclick=()=>{if(live()&&!busy){hidePin(part(row,'pin'));correctPin('preview',button,m)}};
          status.appendChild(choice);
        });
      }
    }catch(error){if(live()){status.textContent='Lookup failed.';fail(error.message)}}
    finally{if(Session.current()===run)busy=false}
  }
  Object.assign(actions,{
    pairEntry:(_,b)=>enterPair(b.closest('.client-place')),
    clientSection:switchTo,addPhone,addAddress:()=>addPlace(),officeAddress:savedOffice,
    primaryPhone:promotePhone,primaryAddress:promoteAddress,
    removePhone:(_,b)=>removeRow(b,'phone'),removeAddress:(_,b)=>removeRow(b,'place'),
    editCaselist:id=>edit(id,'cases'),locateOne
  });
  return {html,mount,read,placeRow,bindLocations,readPlace};
})();
