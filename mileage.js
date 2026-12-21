'use strict';
const Mileage=(()=>{
  const P=MileagePlan, miles=P.asMiles;
  let ctx=null,serial=0,excelToken=null;
  function releaseExcel(token=excelToken){
    if(!token)return;
    if(token===excelToken)excelToken=null;
    native('closeMileageExcel',token).catch(()=>{});
  }
  const labels={home:'Home',office:'Office',custom:'Another address',last:'Last appointment',return:'Return to start'};
  const canEstimate=()=>!demo&&currentRegion?.ready===true;
  const valid=d=>C.validDate(d)&&d>='1001-01-01'&&d<='9998-12-31';
  const dateTitle=d=>dateOf(d).toLocaleDateString('en-US',{month:'long',year:'numeric'});
  function reset(){
    releaseExcel();
    ctx=null;serial++;
    MileagePlace.reset();
    if(dialog.querySelector('.mile-page'))dialog.replaceChildren();
  }
  dialog.addEventListener('close',()=>{if(!dialog.open&&ctx)reset()});
  function open(date=day){
    if(Session.locked()||!valid(date))return;
    const plan=P.draft(state,date);
    ctx={date,plan,original:JSON.stringify(plan),result:null};
    show();
  }
  function navigate(fn){
    if(JSON.stringify(ctx.plan)===ctx.original)return fn();
    serial++;
    modal('Leave this day?',`<p class="mile-page">Your changes to mileage for ${pretty(ctx.date,true)} have not been saved.</p>`,
      '<button class="ghost" id="mileStay">Keep editing</button><button class="btn caution" id="mileLeave">Discard changes</button>');
    $('#mileStay').onclick=show;
    $('#mileLeave').onclick=fn;
  }
  function navigation(d,month=false){
    const shift=n=>month?CalendarView.shift(d.slice(0,7)+'-01','month',n,1):addDays(d,n);
    const arrow=n=>`<button class="sq" type="button" aria-label="${n<0?'Previous':'Next'} ${month?'month':'day'}" data-mile-date="${shift(n)}" ${valid(shift(n))?'':'disabled'}>${ic(n<0?'left':'right')}</button>`;
    return `<div class="row mile-nav">${arrow(-1)}${month?'<b>'+dateTitle(d)+'</b>':
      `<label class="btn calendar-btn">${ic('calendar')}${pretty(d,true)}${ic('down')}<input type="date" id="mileDate" aria-label="Mileage date" min="1001-01-01" max="9998-12-31" value="${d}"></label>`}${arrow(1)}</div>`;
  }
  function chooser(side){
    const {plan}=ctx,key=plan[side],start=side==='start',point=P.endpoint(plan,side);
    const choices=start?['','home','office','custom']:['last','return','home','office','custom'];
    const values=choices.map(k=>`<option value="${k}" ${k===key?'selected':''}>${labels[k]||'No route · manual only'}${P.preset(k)&&!plan.places[k]?' · Set up':''}</option>`).join('');
    const editable=P.preset(key)||key==='custom';
    let description=start?'Pick a saved place or enter an address.':key==='return'?'Includes the trip back.':'No return trip included.';
    if(editable)description=!point?'Choose a location.':CalendarPrivacy.enabled(state)?'Location hidden':point.address||'Pinned location';
    return `<div class="mile-location"><label class="field">${start?'Start at':'Finish at'}<select id="mile-${side}">${values}</select></label>
      <div class="between"><small>${esc(description)}</small>${editable?`<button class="link" data-mile-set="${side}">${point?'Edit':'Set up'}</button>`:''}</div></div>`;
  }
  function place(side,key){
    const current=ctx,plan=current.plan;
    serial++;
    const existing=P.preset(key)?plan.places[key]:plan[side+'Place'];
    MileagePlace.open(key,existing,p=>{
      if(ctx!==current)return;
      plan[side]=key;
      if(P.preset(key))plan.places[key]=p;
      else plan[side+'Place']=p;
      show();
    },()=>{if(ctx===current)show()});
  }
  function stopLabel(stop,i){
    if(stop.role){
      const start=stop.role==='start',k=ctx.plan[stop.role];
      return k==='custom'?(start?'Custom start':'Custom finish'):k==='return'?'Back to '+(ctx.plan.start==='custom'?'start':labels[ctx.plan.start]||'start'):labels[k]||'Starting location';
    }
    if(CalendarPrivacy.enabled(state))return CalendarPrivacy.title(state,stop.source);
    const place=stop.source.meeting;
    const name=stop.client?.name||place?.address||stop.client?.address||'Visit '+i;
    return place?name+' · '+place.label:name;
  }
  function lineUp(trip,legs=[]){
    return trip.stops.map((stop,i)=>{
      const leg=legs[i-1];
      const visit=!stop.role;
      const text=!i?'Start':!stop.point?'Missing pin':!trip.stops[i-1].point?(i===1?'Choose start':'Check previous pin'):
        !leg?'—':leg.miles===null?'No road match':leg.miles.toFixed(2)+' mi';
      return `<li class="mile-stop">
        <span class="mile-num">${visit?i:ic(stop.role==='start'?'pin':'check')}</span>
        <span class="mile-clock">${visit?C.fmt(stop.time):i?'Finish':'Depart'}</span>
        <span class="mile-name">${esc(stopLabel(stop,i))}${!stop.point&&visit?'<small>Check the visit location</small>':''}</span>
        <span class="mile-distance ${leg&&leg.miles===null?'mile-issue':''}">${text}${leg&&leg.miles===null&&leg.line!==null?'<small>'+miles(leg.line)+' direct</small>':''}</span>
      </li>`;
    }).join('');
  }
  function description(result){
    if(result.missing)return 'A visit needs a pin. Set it in Clients, reselect the meeting location on the appointment and reopen this day. No stops were skipped.';
    if(result.unrouted)return 'The offline map could not connect every stop. Verify pins and map coverage. Direct miles are straight-line distances only.';
    return 'Uses connected streets and short links to pins. One-way rules, turn restrictions and detours can change the distance.';
  }
  function manualPanel(visits,saved){
    const explanation=demo?'Enter a practice distance below. Sample mode uses no road data. Your changes disappear when you leave sample mode.':
      'Enter the miles you drove below. For road estimates, choose an offline map in Settings.';
    const prior=!demo&&!saved?.stale&&saved?.estimate!=null?
      `<p class="hint">Your last estimate was ${miles(saved.estimate)}. Saving manual miles keeps that estimate in the log.</p>`:'';
    return `<p class="infobox" id="mileDetails">${explanation}</p>${prior}
      ${visits.length?`<div class="mile-itinerary">
        <div class="between eyebrow"><span>${CalendarPrivacy.enabled(state)?'Stops · Calendar privacy on':'Stops'}</span><span>In appointment order</span></div>
        <ol id="mileStops">${visits.map((v,i)=>`<li class="mile-stop">
          <span class="mile-num">${i+1}</span><span class="mile-clock">${C.fmt(v.time)}</span>
          <span class="mile-name">${esc(stopLabel(v,i+1))}</span></li>`).join('')}</ol>
      </div>`:'<p class="hint">No visits booked for this day. You can still save mileage.</p>'}`;
  }
  async function calculate(trip){
    if(!canEstimate())return;
    const ticket=++serial,run=Session.current(),current=ctx;
    const live=()=>canEstimate()&&ticket===serial&&current===ctx&&run===Session.current()&&!Session.locked()&&dialog.open&&!!$('#mileStops');
    const road=async coords=>JSON.parse(await native('roadMiles',JSON.stringify(coords)));
    const result=await P.measure(trip,road,live,legs=>{
      if(live()&&legs.length<trip.stops.length-1)$('#mileTotal').textContent=legs.length+' of '+(trip.stops.length-1)+' legs';
    });
    if(!live()||!result)return;
    ctx.result=result;ctx.pending=false;
    $('#mileStops').innerHTML=lineUp(trip,result.legs);
    $('#mileTotal').textContent=result.estimate===null?'Incomplete':miles(result.estimate);
    $('#mileDetails').textContent=description(result);
    difference();
  }
  function difference(){
    const el=$('#mileDifference');
    if(!el)return;
    const value=$('#mileUsed'),est=ctx.result?.estimate,entered=String(ctx.plan.actual??'').trim();
    $('#mileClear').hidden=!entered;
    $('#mileClear').textContent=est==null?'Clear':'Use estimate';
    $('#mileSave').disabled=ctx.pending||(!ctx.result&&!entered);
    let n;
    try{n=P.actual(entered)}
    catch(e){$('#mileSave').disabled=true;value.textContent='Check entry';el.textContent=e.message;return}
    const result=P.reported({actual:n,estimate:est});
    value.textContent=result.miles===null?'—':miles(result.miles)+' · '+result.source;
    if(n===null){el.textContent=ctx.manualOnly?'Enter miles, including zero, to save this day.':'Enter miles to override the estimate, including zero.';return}
    if(est==null){el.textContent=demo?'Only the practice log will change.':'Manual miles will be used in the log and exports.';return}
    const diff=Math.round((n-est)*10)/10;
    el.textContent=(diff===0?'Matches the estimate.':miles(Math.abs(diff))+(diff>0?' above':' below')+' the estimate.')+' Manual miles take priority.';
  }
  function show(){
    serial++;
    const {date,plan}=ctx,routeAvailable=canEstimate();
    const trip=routeAvailable?P.route(state,date,plan):null;
    const visits=routeAvailable?null:P.visits(state,date);
    ctx.manualOnly=!routeAvailable;
    ctx.result=null;
    const saved=state.mileage?.days?.[date];
    const ready=routeAvailable&&P.located(P.endpoint(plan,'start'))&&(plan.finish==='last'||P.located(P.endpoint(plan,'finish')));
    const count=trip?.count??visits.length;
    ctx.pending=!!(count&&ready);
    modal('Daily mileage',`<section class="mile-page stack">
      <div class="between">${navigation(date)}<button type="button" class="btn" id="mileLog">${ic('calendar')} Monthly log</button></div>
      ${!routeAvailable?manualPanel(visits,saved):count?`<div class="mile-choices">${chooser('start')}${chooser('finish')}</div>
        <div class="mile-summary">
          <div class="between"><span>${ic('route')} Estimated mileage</span><strong id="mileTotal" role="status">${ready?'Calculating…':'—'}</strong></div>
          <p>${num(count,'visit')} in appointment order · ${plan.finish==='last'?'Ends at last visit':'Includes final drive'} · Blocks excluded</p>
        </div>
        <div class="mile-itinerary">
          <div class="between eyebrow"><span>${CalendarPrivacy.enabled(state)?'Stops · Calendar privacy on':'Stops'}</span><span>From previous stop</span></div>
          <ol id="mileStops">${lineUp(trip)}</ol>
        </div>
        <p id="mileDetails" class="hint">${ready?'Checking the roads on your offline map.':'Choose a start for a road estimate or enter your mileage below.'}</p>
        ${saved?.stale?'<small>The plan changed. Save again to update your estimate. Your manual miles are preserved.</small>':''}`:
        '<div class="nothing"><h3>No visits booked for this day</h3><p>You can still record mileage manually or select another day.</p></div>'}
      <div class="mile-report">
        <div class="between"><b>Miles used for reporting</b><strong id="mileUsed" role="status"></strong></div>
        <div class="row mile-actual"><label class="field">Manual miles<input id="mileActual" type="text" inputmode="decimal" maxlength="6" autocomplete="off" placeholder="e.g. 18.4" value="${esc(plan.actual??'')}"></label>
          <small id="mileDifference"></small><button type="button" class="link" id="mileClear" hidden>${ready&&count?'Use estimate':'Clear'}</button>
        </div>
      </div>
      ${demo?'':routeAvailable?'<small>Save day stores your mileage and any Home or Office changes in your encrypted planner.</small>':
        '<small>Save day stores your entry in your encrypted planner.</small>'}
      </section>`,`${saved?'<button class="link mile-forget" id="mileForget">Remove day</button>':''}
        ${btn('close','Cancel','','ghost')}<button class="solid" id="mileSave" disabled>${ic('check')}Save day</button>`,true);
    for(const b of $$('[data-mile-date]'))b.onclick=()=>navigate(()=>open(b.dataset.mileDate));
    $('#mileDate').onchange=e=>{const d=e.target.value;e.target.value=date;if(valid(d)&&d!==date)navigate(()=>open(d))};
    $('#mileLog').onclick=()=>log(date);
    if(saved)$('#mileForget').onclick=forget;
    $('#mileActual').oninput=e=>{$('#err').textContent='';plan.actual=e.target.value;difference()};
    $('#mileClear').onclick=()=>{
      const input=$('#mileActual');input.value='';input.dispatchEvent(new Event('input'));input.focus();
    };
    $('#mileSave').onclick=()=>save(count);
    difference();
    if(!count||!routeAvailable)return;
    for(const side of ['start','finish']){
      $('#mile-'+side).onchange=e=>{
        const key=e.target.value;
        if(key==='custom'||P.preset(key)&&!plan.places[key])place(side,key);
        else{plan[side]=key;show()}
      };
    }
    for(const el of $$('[data-mile-set]'))el.onclick=()=>place(el.dataset.mileSet,plan[el.dataset.mileSet]);
    if(ready)calculate(trip);
  }
  async function commit(change,message){
    const run=Session.current(),current=ctx;
    const validSession=()=>!Session.locked()&&Session.current()===run&&current===ctx;
    try{
      change();render();busy=true;
      for(const field of $$('#modal button,#modal input,#modal select'))field.disabled=true;
      const saved=await Session.save();
      if(!validSession())return;
      if(!saved||hasError){
        show();fail('This change is only in memory. Retry saving before closing Daymark.');return;
      }
      busy=false;dismiss();snack(demo?'Practice mileage updated for this session.':message);
    }catch(e){if(validSession())fail(e.message)}
    finally{if(Session.current()===run)busy=false}
  }
  function save(n){
    if(!ctx||ctx.pending||busy)return;
    const {date,result}=ctx;
    if(ctx.manualOnly){
      const actual=P.actual(ctx.plan.actual);
      if(actual===null)return;
      return commit(()=>{
        const saved=state.mileage?.days?.[date];
        if(saved){
          // A missing map must not erase a saved route or previous estimate.
          saved.actual=actual;
          P.sync(state);
        }else P.save(state,date,{...ctx.plan,start:'',finish:'last'},null,n);
      },'Mileage saved for '+pretty(date));
    }
    const plan=(n||state.mileage?.days?.[date])?ctx.plan:{...ctx.plan,start:'',finish:'last'};
    return commit(()=>P.save(state,date,plan,result,n),'Mileage saved for '+pretty(date));
  }
  function forget(){
    serial++;
    modal('Remove mileage for this day?',`<p class="mile-page">Remove the plan, any custom locations, estimate and actual miles for ${pretty(ctx.date,true)}? Bookings and saved Home and Office locations will stay.</p>`,
      '<button class="ghost" id="mileStay">Cancel</button><button class="danger" id="mileRemove">Remove mileage</button>');
    $('#mileStay').onclick=show;
    $('#mileRemove').onclick=()=>commit(()=>{delete state.mileage.days[ctx.date]},'Mileage removed');
  }
  function log(date){
    const ticket=++serial;
    const {rows,estimated,actual,reported}=P.month(state,date);
    const dirty=ctx.date.slice(0,7)===date.slice(0,7)&&JSON.stringify(ctx.plan)!==ctx.original;
    const total=(key,values)=>`<div><small>${key} · ${num(values.count,'day')}</small><strong>${miles(values.miles)}</strong></div>`;
    modal('Mileage log',`<section class="mile-page stack">
      <div class="between">${navigation(date,true)}<span class="hint">${num(rows.length,'saved day')}</span></div>
      ${dirty?'<p class="warning">This log only shows saved days. Go back and save your changes before exporting this month.</p>':''}
      ${rows.length?`<div class="mile-summary mile-totals">${total('Miles used',reported)}${total('Estimated',estimated)}${total('Manual',actual)}</div>
        <div class="mile-saved">
          <div class="mile-record eyebrow"><span>Date</span><span>Visits</span><span>Estimated</span><span>Manual</span><span>Miles used</span></div>
          ${rows.map(r=>`<button class="mile-record" data-mile-open="${r.date}"><b>${pretty(r.date)}</b><span>${r.visits??'—'}</span><span>${r.stale?'Recalculate':miles(r.estimate)}</span><span>${miles(r.actual)}</span><b>${miles(r.miles)}</b></button>`).join('')}
        </div><p class="hint">Select a day to edit it. Manual miles override the estimate for that day. ${rows.length>reported.count?num(rows.length-reported.count,'day')+' without mileage excluded. ':''}The log CSV includes both values and the source of the miles used.</p>
        <p class="warning">Exports are unencrypted. Daymark leaves client names and addresses out of mileage reports. Keep copies private.</p>`:
        '<div class="nothing"><h3>No saved mileage this month</h3><p>Choose Save day after estimating a trip or recording manual miles.</p></div>'}
      <small>Remove Home, Office and all mileage records in Settings under Purge data.</small></section>`,
      '<button class="ghost" id="mileBackDay">Back to day</button>'+(rows.length?'<button class="btn" id="mileCSV">'+ic('export')+'Save log CSV</button><button class="btn" id="mileSheet">Fill company CSV</button><button class="solid" id="mileExcel">'+ic('source')+'Fill Excel form</button>':''),true);
    for(const el of $$('[data-mile-date]'))el.onclick=()=>log(el.dataset.mileDate);
    for(const el of $$('[data-mile-open]'))el.onclick=()=>el.dataset.mileOpen===ctx.date?show():navigate(()=>open(el.dataset.mileOpen));
    $('#mileBackDay').onclick=show;
    if(!rows.length)return;
    if(demo){
      for(const b of $$('#mileCSV,#mileExcel,#mileSheet'))b.onclick=Tour.fileHint;
      return;
    }
    $('#mileCSV').disabled=dirty;
    $('#mileSheet').disabled=dirty||!reported.count;
    $('#mileSheet').onclick=()=>pickSheet(date,ticket);
    $('#mileExcel').disabled=dirty||!reported.count;
    $('#mileExcel').onclick=()=>pickExcel(date,ticket);
    $('#mileCSV').onclick=async()=>{
      try{
        const run=Session.current();
        if(!await Session.save())throw Error('Save your mileage before exporting.');
        if(run!==Session.current()||ticket!==serial||!dialog.open||Session.locked())return;
        if(await native('exportMileage',P.csv(state,date))&&ticket===serial)snack('Monthly mileage CSV saved');
      }catch(e){if(ticket===serial)fail(e.message)}
    };
  }
  async function pickExcel(date,ticket){
    const button=$('#mileExcel'),run=Session.current();
    const active=()=>ticket===serial&&run===Session.current()&&!Session.locked()&&dialog.open;
    button.disabled=true;
    try{
      const answer=await native('openMileageExcel',date.slice(0,7));
      if(!answer)return;
      const {token,info}=JSON.parse(answer);
      if(!active()||!button.isConnected){releaseExcel(token);return}
      excelToken=token;
      const live=()=>active()&&excelToken===token;
      const back=()=>{if(live()){releaseExcel(token);log(date)}};
      const save=async payload=>{
        if(!live())return false;
        if(!await Session.save())throw Error('Save your mileage before exporting.');
        if(!live())return false;
        const saved=await native('saveMileageExcel',JSON.stringify({...payload,token}));
        if(!saved||!live())return false;
        back();snack('Excel mileage copy saved');return true;
      };
      (info.trip?MileageTrip:MileageGeneric).open(date,info,back,save,live);
    }catch(e){if(active()){releaseExcel();fail(e.message)}}
    finally{if(active()&&button.isConnected)button.disabled=false}
  }
  async function pickSheet(date,ticket){
    const run=Session.current(),button=$('#mileSheet');
    const active=()=>ticket===serial&&run===Session.current()&&!Session.locked()&&dialog.open&&button.isConnected;
    button.disabled=true;
    try{
      const answer=await native('mileageTemplate');
      if(!active()||!answer)return;
      const selected=JSON.parse(answer);
      if(selected.error)throw Error(selected.error);
      const info=MileageSheet.inspect(selected.csv);
      sheet(date,selected.csv,info);
    }catch(e){if(active())fail(e.message)}
    finally{if(active())button.disabled=false}
  }
  function sheet(date,text,info){
    const run=Session.current(),ticket=++serial;
    const active=()=>run===Session.current()&&ticket===serial&&dialog.open&&!Session.locked()&&!!$('#mileWrite');
    const {rows}=P.month(state,date);
    const manual=rows.filter(r=>r.source==='Manual').length;
    const estimated=rows.filter(r=>r.source==='Estimate').length;
    const missing=rows.length-manual-estimated;
    const columns=selected=>'<option value="-1">Choose a column</option>'+info.headers.map((h,k)=>h?
      `<option value="${k}" ${selected===k?'selected':''}>${k+1} · ${esc(h)}</option>`:'').join('');
    modal('Fill company CSV',`<section class="mile-page stack">
      <div class="between"><h3>${dateTitle(date)}</h3><span class="hint">${num(rows.length,'saved day')}</span></div>
      <p class="hint">Choose the two columns to fill. Daymark writes one row per day and keeps the remaining columns blank.</p>
      <div class="mile-choices">
        <label class="field">Date column<select id="sheetDate" ${info.dated?'disabled':''}>${columns(info.dateIndex)}</select></label>
        <label class="field">Miles column<select id="sheetMiles">${columns(info.milesIndex)}</select></label>
      </div>
      ${info.dated?'<small>Daymark will match the dates already in this sheet.</small>':
        `<label class="field">Date format<select id="sheetFormat">${MileageSheet.formats.map(f=>'<option>'+f+'</option>').join('')}</select></label>`}
      <p class="hint">${num(manual,'day')} with manual miles · ${num(estimated,'day')} with estimates only${missing?' · '+num(missing,'day')+' without miles skipped':''}</p>
      ${estimated?`<label class="check"><input type="checkbox" id="sheetEstimates">Include estimates for days without a manual entry</label>`:''}
      <div id="sheetReview" class="mile-summary" role="status"></div>
      <div class="mile-preview" id="sheetPreview"></div>
      <p class="warning">Review the dates and miles before saving. Choose a new filename for the unencrypted copy. Your template stays unchanged.</p>
      </section>`,'<button class="ghost" id="sheetBack">Back to log</button><button class="solid" id="mileWrite">'+ic('export')+'Save a copy</button>',true);
    const button=$('#mileWrite');
    const values=()=>P.forSheet(state,date,!!$('#sheetEstimates')?.checked);
    const output=entries=>MileageSheet.fill(text,entries,{dateIndex:+val('sheetDate'),milesIndex:+val('sheetMiles'),
      format:$('#sheetFormat')?.value||MileageSheet.formats[0]});
    function review(){
      const entries=values();
      $('#err').textContent='';
      $('#sheetReview').textContent=entries.length?
        num(entries.length,'day')+' · '+miles(entries.reduce((n,r)=>n+r.miles,0))+' to export':
        'No manual entries for this month. Add manual miles or choose to include estimates.';
      $('#sheetPreview').innerHTML=entries.map(r=>`<div class="between"><span>${pretty(r.date,true)}</span><small>${rows.find(x=>x.date===r.date).source}</small><b>${miles(r.miles)}</b></div>`).join('');
      button.disabled=true;
      if(entries.length)try{output(entries);button.disabled=false}catch(e){$('#err').textContent=e.message}
    }
    $('#sheetBack').onclick=()=>log(date);
    for(const el of $$('#sheetDate,#sheetMiles,#sheetFormat,#sheetEstimates'))el.onchange=review;
    review();
    button.onclick=async()=>{
      if(!active()||button.disabled)return;
      button.disabled=true;
      try{
        const csv=output(values());
        if(!await Session.save())throw Error('Save your mileage before exporting.');
        if(!active())return;
        if(await native('exportMileageSheet',csv)&&active()){log(date);snack('Mileage sheet saved as a new CSV.')}
      }catch(e){if(active())fail(e.message)}
      finally{if(active())button.disabled=false}
    };
  }
  actions.mileage=date=>open(date||day);
  return {open,reset};
})();
