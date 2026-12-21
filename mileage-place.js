'use strict';
// A mileage place is never a contact. Only the parent's explicit confirm
// callback can carry these three fields into a day plan or saved location.
const MileagePlace=(()=>{
  let generation=0;
  function reset(){
    generation++;
    if(dialog.querySelector('#mileAddress')){
      dialog.replaceChildren();
      MapUI.mount();
    }
  }
  dialog.addEventListener('close',()=>{if(!dialog.open)reset()});
  function open(kind,existing,onAccept,onBack){
    if(Session.locked())return;
    const label=kind==='home'?'Home':kind==='office'?'Office':'Custom location';
    const place=existing&&M.isLocated(existing)?existing:null;
    const token=++generation,run=Session.current();
    const attrs='autocomplete="off" spellcheck="false"';
    const hasMap=canLocateAddress();
    const hint=kind==='custom'?'This location applies only to this day.':place?'Changing '+label+' affects all days using it. For one day, choose Another address.':label+' can be saved in your encrypted planner and reused on other days.';
    modal(label+' for mileage',`
      <div class="between"><span class="hint">${ic('lock')} ${hint}</span>${hasMap?`<span class="tag">${esc(intakeRegionLabel())}</span>`:''}</div>
      ${field('Street address, city, state and ZIP','mileAddress',existing?.address||'','text',attrs+' maxlength="500" autofocus')}
      ${hasMap?`<div class="row"><button id="mileLookup" type="button" class="btn">${ic('search')} Look up on this PC</button>
        <button id="milePlacePin" type="button" class="ghost">${ic('pin')} Place pin</button></div>`:
        `<p class="infobox">Enter coordinates below, or choose <b>Back</b> to record mileage manually. ${mapSetupHint()}</p>`}
      <button type="button" class="link" id="mileCoords">${ic('pin')} Paste coordinates</button>
      <div class="hint namewrap" id="matched" role="status">${place?'Check the saved position before confirming.':hasMap?'Look up the address, place a pin or enter coordinates below.':''}</div>
      <div id="mileMatches" hidden></div>
      <div id="pinLocator" hidden></div>
      <div class="row">
        ${field('Latitude','lat',place?.lat??'','number',attrs+' min="-90" max="90" step="any"')}
        ${field('Longitude','lon',place?.lon??'','number',attrs+' min="-180" max="180" step="any"')}
      </div>`,
      '<button class="ghost" type="button" id="mileBack">Back</button>'+
      '<button class="solid" type="button" id="mileConfirm" disabled>'+ic('check')+'Confirm location</button>',true);
    const input=$('#mileAddress'),lat=$('#lat'),lon=$('#lon'),status=$('#matched');
    const lookup=$('#mileLookup'),confirm=$('#mileConfirm'),box=$('#pinLocator'),choices=$('#mileMatches');
    const live=()=>generation===token&&run===Session.current()&&!Session.locked()&&dialog.open&&input.isConnected;
    const point=()=>({address:input.value.trim(),lat:lat.valueAsNumber,lon:lon.valueAsNumber});
    let request=0;
    function sync(){
      if(lookup)lookup.disabled=!canLocateAddress()||!input.value.trim();
      confirm.disabled=!box.hidden||!M.isLocated(point());
    }
    function clear(){
      request++;
      if(!box.hidden)hidePin();
      choices.replaceChildren();choices.hidden=true;
      $('#err').textContent='';
    }
    function pin(center=null){
      if(!live()||!canLocateAddress())return;
      clear();
      status.textContent='Choose a position on the offline map.';
      correctPin('mileage',null,center);
      const cancel=box.querySelector('.pinCancel');
      cancel.addEventListener('click',()=>{
        if(!live())return;
        status.textContent=M.isLocated(point())?'Position unchanged.':'Place a pin or enter coordinates.';
        sync();
      });
      // The shared pin control dispatches input on #lat after Use position.
      sync();
    }
    let fillingAddress=false;
    input.addEventListener('blur',()=>{if(input.value.trim())fillingAddress=false});
    function openPair(text){
      if(!live())return;
      clear();
      pairEditor(box,text,p=>{
        if(!live())return;
        lat.value=p.lat;lon.value=p.lon;
        fillingAddress=!input.value.trim();
        status.textContent='Coordinates entered · '+coordinateText(p);
        sync();
      },sync);
      sync();
    }
    $('#mileCoords').onclick=()=>openPair('');
    for(const el of [input,lat,lon])el.addEventListener('paste',e=>pairPaste(e,openPair));
    input.oninput=()=>{
      if(fillingAddress&&input.value.trim())return sync();
      fillingAddress=false;
      clear();lat.value=lon.value='';
      status.textContent=lookup?'Look up the new address or enter its coordinates.':'Enter coordinates for the new address.';
      sync();
    };
    lat.oninput=lon.oninput=()=>{
      clear();sync();
      status.textContent=confirm.disabled?'Enter a valid latitude and longitude.':'Check the position before confirming.';
    };
    $('#milePlacePin')?.addEventListener('click',()=>pin());
    input.onkeydown=e=>{
      if(e.key==='Enter'&&!e.isComposing){e.preventDefault();if(lookup)lookup.click();else lat.focus()}
    };
    lookup?.addEventListener('click',async()=>{
      if(!live()||!canLocateAddress()||!input.value.trim())return;
      if(typeof Coordinates!=='undefined'&&Coordinates.looksLike(input.value))return openPair(input.value);
      clear();
      const region=currentRegion,seq=request,address=input.value.trim();
      const active=()=>live()&&currentRegion===region&&canLocateAddress()&&request===seq&&address===input.value.trim();
      lat.value=lon.value='';sync();lookup.disabled=true;
      status.textContent='Searching the offline map…';
      try{
        const raw=await native('lookup',address);
        if(!active())return;
        const options=M.matches(raw);
        if(!options.length){
          status.textContent=reviewMessage(options);
        }else if(options.length===1&&options[0].exact){
          const m=options[0];
          lat.value=m.lat;lon.value=m.lon;
          status.textContent='Check this match before confirming · '+m.matched;
        }else{
          status.textContent=reviewMessage(options);
          choices.hidden=false;choices.className='scroll';
          options.forEach((m,i)=>{
            const button=document.createElement('button');
            button.type='button';button.className='pick namewrap';button.dataset.match=i;
            button.textContent=matchTitle(m)+' · '+(m.matched||m.lat+', '+m.lon);
            button.onclick=()=>{if(active())pin(m)};
            choices.append(button);
          });
        }
      }catch{
        if(active())status.textContent='Offline lookup unavailable. Try placing a pin or entering coordinates.';
      }finally{if(active())sync()}
    });
    $('#mileBack').onclick=()=>{if(live()){reset();onBack()}};
    confirm.onclick=()=>{
      if(!live()||!box.hidden)return;
      const p=point();
      if(!M.isLocated(p))return fail('Choose a position before continuing.');
      reset();onAccept(p);
    };
    sync();
  }
  return {open,reset};
})();
