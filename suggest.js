'use strict';
const Suggest=(()=>{
  const days=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  function hours(onSaved){
    const h=C.normalize(state.hours), after=typeof onSaved==='function'?onSaved:null;
    const original=[1,2,3,4,5,6,0];
    const names=key=>key.length===1?days[Number(key)]:pretty(key,true);
    const list=key=>key.length===1?h.week:h.exceptions;
    const period=(key,pair,i)=>`<div class="hours-period">
      <input type="time" aria-label="${names(key)} start ${i+1}" data-group="${key}" data-pair="${i}" data-at="0" value="${esc(pair[0])}">
      <span class="hint">to</span>
      <input type="time" aria-label="${names(key)} end ${i+1}" data-group="${key}" data-pair="${i}" data-at="1" value="${esc(pair[1])}">
      ${i?`<button type="button" class="sq" data-drop="${key}" title="Remove second period" aria-label="Remove second period">${ic('x')}</button>`:''}</div>`;
    function row(key){
      const pairs=list(key)[key],isException=key.length>1;
      return `<div class="hours-day">
        <label class="row"><input type="checkbox" data-enable="${key}" ${pairs.length?'checked':''}>${names(key)}</label>
        <div class="hours-pairs">${pairs.length?pairs.map((p,i)=>period(key,p,i)).join(''):'<span class="hint">Day off</span>'}</div>
        <div>${pairs.length===1?`<button type="button" class="link" data-split="${key}" title="Add a break by splitting this period">Split</button>`:''}
        ${isException?`<button type="button" class="link" data-revert="${key}" title="Restore weekday hours">Reset</button>`:''}</div>
      </div>`;
    }
    const initialUnits=Units.count(state);
    modal('Working hours & units',`<div class="unit-config">
      ${field('Minutes per unit','unitMinutes',Units.minutes(state),'number','min="1" max="1439" step="1"')}
      ${field('Default units per visit','defaultUnits',Math.max(1,Math.round(initialUnits)),'number','min="1" max="1439" step="1"')}
      ${field('Travel buffer (min)','gap',h.gap,'number','min="0" max="360"')}
      ${field('Monthly unit goal','monthlyUnits',h.monthlyUnits||'','number','min="1" max="999999" placeholder="Optional" step="1"')}</div>
      <div class="infobox" id="unitPreview" aria-live="polite"></div>
      <p class="hint">Use a different unit count in any client’s details. Changes apply to new bookings. Existing appointments keep their original times and units. Leave the monthly goal blank to turn it off.${!Number.isInteger(initialUnits)?' Saving converts your previous '+h.duration+'-minute default to whole units.':''}</p>
      <div class="between"><h3>Weekly availability</h3><button type="button" class="link" id="weekdayReset">Mon–Fri, 9 to 5</button></div>
      <div id="weekHours" class="hours-grid"></div>
      <p class="hint">Uncheck a day to take it off. Split a period for a regular break. This buffer is your usual minimum gap. Enter travel minutes or skip the minimum for a single pair when booking.</p>
      <div class="between"><h3>Date exceptions</h3><div class="row"><input id="overrideDate" aria-label="Exception date" value="${day}" type="date"><button type="button" id="overrideAdd" class="btn">Add date</button></div></div>
      <div id="overrides" class="hours-grid"></div>
      <p class="hint">Use an exception for a holiday or a day off. It replaces that day’s hours and keeps existing bookings.</p>
      <div id="hoursWarning" hidden class="warning"></div>`,foot('saveHours','Save hours'),true);
    function resetWarning(){
      $('#hoursWarning').hidden=true;
      $('#err').textContent='';
      $('#modal [data-act=saveHours]').textContent='Save hours';
    }
    function draw(){
      resetWarning();
      $('#weekHours').innerHTML=original.map(n=>row(String(n))).join('');
      $('#overrides').innerHTML=Object.keys(h.exceptions).sort().map(row).join('');
      for(const el of $$('#modal [data-enable]'))el.onchange=()=>{
        const key=el.dataset.enable;
        list(key)[key]=el.checked?[[h.from,h.to]]:[];
        draw();
      };
      for(const el of $$('#modal [data-group]'))el.oninput=()=>{
        const {group,pair,at}=el.dataset;
        list(group)[group][pair][at]=el.value;
        resetWarning();
      };
      for(const el of $$('#modal [data-split]'))el.onclick=()=>{
        const key=el.dataset.split, ranges=list(key)[key], [from,to]=ranges[0], a=C.min(from),b=C.min(to);
        if(!from||!to||b-a<3)return fail('Choose a longer period before adding a break.');
        const between=Math.min(60,Math.floor((b-a)/3));
        let before=Math.max(a+1,Math.floor((a+b-between)/30)*15);
        if(a<720&&b>780&&between===60)before=720;
        ranges.splice(0,1,[from,C.clock(before)],[C.clock(before+between),to]);
        draw();
      };
      for(const el of $$('#modal [data-drop]'))el.onclick=()=>{
        const key=el.dataset.drop, ranges=list(key)[key];
        ranges.splice(1,1);draw();
      };
      for(const el of $$('#modal [data-revert]'))el.onclick=()=>{delete h.exceptions[el.dataset.revert];draw()};
    }
    $('#overrideAdd').onclick=()=>{
      const key=val('overrideDate');
      if(!C.validDate(key))return fail('Choose a valid exception date.');
      if(!h.exceptions[key])h.exceptions[key]=h.week[dateOf(key).getDay()].map(x=>x.slice());
      draw();
      $('#overrides [data-enable="'+key+'"]').focus();
    };
    $('#weekdayReset').onclick=()=>{h.week=C.defaults().week;h.from='09:00';h.to='17:00';draw()};
    function previewUnits(){
      resetWarning();
      const n=+val('defaultUnits'),m=+val('unitMinutes'),t=+val('monthlyUnits');
      $('#unitPreview').textContent=Number.isInteger(n)&&Number.isInteger(m)&&m>0&&n>0&&m*n<1440?
        'Usual visit · '+n+' × '+m+' min = '+n*m+' min'+(t>0&&Number.isInteger(t)?'      /      Monthly goal · '+t+' units = '+Units.durationText(t*m):''):
        'Choose whole units and a visit shorter than a day.';
    }
    for(const el of $$('#gap,#unitMinutes,#defaultUnits,#monthlyUnits'))el.oninput=previewUnits;
    previewUnits();
    $('#modal [data-act=saveHours]').onclick=e=>{
      e.stopPropagation();
      if(!val('gap'))return fail('Enter the travel buffer in minutes.');
      const m=+val('unitMinutes'),n=+val('defaultUnits'),target=+val('monthlyUnits');
      if(!Number.isInteger(m)||m<=0||!Number.isInteger(n)||n<=0||m*n>=1440)return fail('Use positive whole minutes and units for a visit shorter than a day.');
      if(val('monthlyUnits')&&(!Number.isInteger(target)||target<1||target>999999))return fail('Choose a positive whole number for the monthly goal, or leave it blank.');
      if(state.visits.some(p=>p.units>0&&p.units*m>=1440))return fail('That unit size makes a client’s usual visit a full day or longer. Lower their unit count first.');
      h.gap=+val('gap');h.unitMinutes=m;h.duration=m*n;h.monthlyUnits=target;
      const issue=C.validate(h);if(issue)return fail(issue);
      const clashes=C.conflicts(state,h),warning=$('#hoursWarning');
      if(warning.hidden&&clashes.length){
        warning.textContent=num(clashes.length,'booking')+' outside the new hours or buffer. Check '+clashes.slice(0,3).map(p=>pretty(p.date)+' at '+C.fmt(p.time)).join(', ')+'. Saving keeps the original appointments.';
        warning.hidden=false;warning.scrollIntoView({block:'nearest'});
        e.currentTarget.textContent='Keep bookings and save';
        return;
      }
      const open=h.week.filter(w=>w.length);
      if(open.length){
        h.from=open.map(w=>w[0][0]).sort()[0];
        h.to=open.map(w=>w.at(-1)[1]).sort().at(-1);
      }
      state.hours=h;
      dismiss();refresh('Availability saved');if(after)after();
    };
    draw();
  }
  function best(p,preferredDate,scope){
    const duration=Units.duration(state,p);
    const [choice]=C.suggest(state,p.area,preferredDate,{limit:1,duration,scope,pattern:scope&&Planning.pattern(state,p,scope.month)});
    if(!choice)return null;
    const label=state.targets[p.area]===choice.date?'Proposed day':day===choice.date?'Selected day':'';
    return {date:choice.date,time:choice.times[0],duration,reason:'Best fit · '+C.reason(choice,label)};
  }
  function orderHelp(start,areaList=false,block=false,scope){
    if(scope)return `<details class="day-help"><summary>Why this order?</summary><p class="hint">We check working hours, blocked time, other visits and your travel gaps. ${scope.week?'We try your week first, then the next week with room in this month.':'We only suggest dates in this month.'} A day you choose comes first if it fits. ${areaList?'The count shows how many clients can fit one more visit. We favor days with room near other visits in this area, and avoid busy days in other areas.':'We weigh earlier openings, visits nearby and this client’s usual day or time.'}</p></details>`;
    const intro=areaList?'Your proposed day comes first when a visit fits. The count shows how many clients can fit one more visit, out of those who still need one. Choosing a day keeps existing bookings in place.':
      'Your selected day comes first if another time fits.';
    const factors=block?'Other openings are shown in date order.':
      'We favor earlier dates'+(areaList?', room for more clients and visits in this area':' and dates with visits in the same area or at the same pin')+
      '. Other visits and plans for another area can move a date down the list.';
    const check=block?'We skip times that overlap your calendar.':
      'We check working hours, blocked time, bookings and the gap you set between visits. Manual travel and gap changes apply only between the selected visits.';
    return `<details class="day-help"><summary>Why this order?</summary><p class="hint">We look six weeks ahead from ${pretty(start)}. ${intro} ${factors} ${check}</p></details>`;
  }
  function areaPanel(a){
    const scope=typeof Planning!=='undefined'?Planning.scopeFor(day,a.n):undefined;
    const clients=a.list.filter(v=>v.status!=='pass'&&(scope?Planning.needs(state,v,day):v.frequency?Frequency.progress(state,v,day).remaining>0:v.status!=='booked'));
    const lengths=clients.map(v=>Units.duration(state,v));
    const progress=scope&&clients.map(p=>p.frequency?Frequency.progress(state,p,day):null);
    const demand=lengths.length;
    if(!a.n||!demand)return '';
    const target=scope?Planning.target(a.n):state.targets[a.n]||'';
    const pref=target>=C.iso(new Date())?target:'';
    const shortest=Math.min(...lengths),longest=Math.max(...lengths);
    // Recheck the whole window with the actual mix of visit lengths.
    const days=C.suggest(state,a.n,pref,{scope,limit:3,demand,duration:shortest,
      fit:(open,d)=>Units.fit(open,scope?lengths.filter((_,i)=>Planning.eligible(progress[i],d)):lengths,state.hours.gap)});
    if(!days.length&&scope)return `<div class="suggest-area between"><span class="hint">${Planning.empty(scope)}</span>${btn('hours','Edit hours','clock','link')}</div>`;
    if(!days.length)return `<div class="suggest-area between"><span class="hint">No openings in the next six weeks${pref?' from '+pretty(pref):''}.</span>${btn('hours','Edit hours','clock','link')}</div>`;
    return `<div class="suggest-area">
      <div class="between"><b class="small">Suggested days</b><small>${shortest===longest?shortest+' min each':shortest+'-'+longest+' min'}</small></div>
      ${days[0].fallback?'<small class="scope-note">'+Planning.fallback(days[0].date)+'</small>':scope?.direct&&!days[0].direct?'<small>No visit fits on '+pretty(scope.direct)+'. Try one of these days.</small>':''}
      <div class="suggest-days">${days.map((c,index)=>`<button class="suggest-day ${c.preferred?'is-target':index===0?'is-first':''}" data-act="suggestDay" data-id="${c.date}" title="Use ${pretty(c.date,true)} for Area ${a.n}. Bookings stay in place.">
        <span class="day-rank">${C.tier(index)}</span><b>${pretty(c.date)}</b><small>${c.available} of ${demand} fit</small>
        <small>${C.reason(c)}</small></button>`).join('')}</div>
      ${orderHelp(pref||C.iso(new Date()),true,false,scope)}
    </div>`;
  }

  function bookingRate(id){
    const v=get(id);
    return v?.status==='booked'?Units.bookedMinutes(state,v):Units.minutes(state);
  }
  function bookingMinutes(id){
    const v=get(id),n=+val('visitUnits'),rate=bookingRate(id);
    const original=v?.status==='booked'?v.duration:Units.duration(state,v);
    if(val('visitUnits')===''&&!$('#visitUnits').validity.badInput&&original%rate)return original;
    return Number.isInteger(n)&&n>0&&n*rate<1440?n*rate:0;
  }
  function bookingMeeting(){
    const picker=$('#meetingPlace');
    return picker?picker.readMeeting():null;
  }
  function meetingField(choices,coded=false){
    if(choices.items.length===1)return '';
    return `<div class="meeting-field">
      <label class="field">Meeting location <select id="meetingPlace" aria-describedby="meetingInfo">
      ${choices.items.map(({point,label,previous},index)=>{
        const caption=[previous?'Current booking':!index&&label!=='Primary'?'Primary':'',label,
          coded?'':point.address||'Pinned location',M.isLocated(point)?'':'No pin'].filter(Boolean).join(' · ');
        return `<option value="${index}" ${index===choices.selected?'selected':''}>${esc(caption)}</option>`;
      }).join('')}</select></label>
      <small id="meetingInfo" class="hint" aria-live="polite"></small></div>`;
  }
  function appointment(id,block=false,slot='',suggesting=false){
    const v=block?state.blocks.find(b=>b.id===id):get(id);
    if(!block&&!v)return fail('Choose a client before booking.');
    const client=block?null:Meetings.owner(state,v);
    const lifecycle=!block&&typeof Outcomes!=='undefined';
    const coded=lifecycle&&v.status==='booked'&&CalendarPrivacy.enabled(state);
    const displayName=block?'':coded?CalendarPrivacy.title(state,v):client.name||client.address||'Visit';
    if(lifecycle&&v.seen){
      return modal('Completed visit',`<h3>${esc(displayName)}</h3>${Outcomes.buttons(v)}
        <p class="hint">${Units.label(state,v)} · This visit counts toward the client’s plan. Undo seen to make changes.</p>`,
        btn('clientHistory','History','','btn',client.id)+btn('close','Done','','solid'));
    }
    const choices=block?null:Meetings.options(state,v);
    const areaFor=Meetings.areaResolver(state);
    const visitArea=point=>block?0:point?areaFor(point):client.area||0;
    const editing=!!v&&(block||v.status==='booked');
    const duration=editing?v.duration:block?30:Units.duration(state,v);
    const rate=block?1:bookingRate(id);
    const whole=duration%rate===0;
    const requested=editing?v.date:day;
    const contextual=!block&&typeof Planning!=='undefined';
    const searchScope=d=>{
      if(!contextual)return undefined;
      const scope=Planning.scopeFor(d,client.area);
      if(editing||tab==='schedule'&&!suggesting||slot||d!==requested){
        if(scope.week&&Frequency.monday(d)!==Frequency.monday(scope.week))scope.week=Frequency.monday(d)<scope.month?scope.month:Frequency.monday(d);
        scope.direct=d;
      }else if(!state.planning&&state.targets[client.area]===d)scope.direct=d;
      return scope;
    };
    const scope=searchScope(requested);
    const pattern=scope&&Planning.pattern(state,client,requested,id);
    const proposal=scope?state.targets[client.area]||'':requested;
    const preferredPlan=scope&&!scope.direct&&!editing&&!slot&&client.frequency?
      Frequency.plan(state,client,requested,undefined,scope):null;
    const pick=preferredPlan?.suggestions[0];
    // A full or completed plan may still be intentionally overbooked. If
    // visits are missing, recommend only dates that can count toward them.
    const eligible=preferredPlan&&(preferredPlan.missing||!preferredPlan.required)?d=>Planning.eligible(preferredPlan,d):undefined;
    const [recommended]=pick?[{...pick,times:[pick.time]}]:C.suggest(state,visitArea(v?.meeting),proposal,{duration,block,skip:id,limit:1,scope,pattern,eligible,meeting:v?.meeting});
    const auto=!editing&&!slot&&recommended;
    const date=auto?recommended.date:requested;
    const time=editing?v.time:slot||recommended?.times[0]||'';
    const title=block?editing?'Edit blocked time':'Block time':editing?'Change appointment':'Book a visit';
    const retry=!block&&auto&&date!==requested&&requested>=C.iso(new Date())&&C.day(state,requested,id).some(e=>e.kind==='visit');
    const reason=auto?(scope?(recommended.fallback?Planning.fallback(date)+' ':'')+esc(pick?.reason||'Best fit · '+C.reason(recommended)):
      date!==requested?'No full opening on '+pretty(requested)+' with your usual settings. Try '+pretty(date,true)+'.':'')+
      (retry?' <button type="button" id="retryGap" class="link">Adjust gaps on '+pretty(requested)+'</button>':''):'';
    modal(title,`${block?field('What is this time for?','label',v?.label||'','text','placeholder="Lunch, travel, personal…" maxlength="100" autofocus'):`<div class="namewrap"><div class="between"><h3>${esc(displayName)}</h3>${!coded&&client.phone?'<span class="muted">'+esc(client.phone)+'</span>':''}</div>
    ${!coded&&choices.items.length===1&&client.name?'<p class="muted">'+esc(client.address)+'</p>':''}${!coded&&client.notes?'<div class="hint">'+esc(client.notes)+'</div>':''}</div>${editing&&lifecycle?Outcomes.buttons(v):''}${meetingField(choices,coded)}`}
    ${reason?'<p class="hint" id="dateReason">'+reason+'</p>':''}
    <div class="row">${field('Date','visitdate',date,'date')}${field('Start','time',time,'time')}${block?field('Minutes','duration',duration,'number','min="1" max="1439"'):field('Units this visit','visitUnits',whole?duration/rate:'','number','min="1" step="1" max="'+Math.floor(1439/rate)+'" placeholder="'+duration+' min"')}</div>
    ${block?'':`<div class="hint" id="unitCalculation" aria-live="polite"></div><section id="bookingTravel" class="travel-panel" aria-label="Travel and spacing" hidden></section>`}
    <p id="planNote" class="warning" hidden></p><div id="selectionSummary" aria-live="polite"></div>
    <div id="availability" class="stack"></div>
    ${editing&&!lifecycle?btn('cancelVisit',block?'Remove this block':'Cancel appointment','','link',id):''}`,foot(block?'saveBlock':'saveVisit',editing?'Save changes':block?'Block time':'Confirm booking',id),true);
    const error=$('#err');
    $('#selectionSummary').before(error);
    const picker=$('#meetingPlace');
    if(picker){
      picker.readMeeting=()=>{
        const item=choices.items[picker.selectedIndex];
        if(!item)throw Error('Choose a meeting location.');
        return item.meeting;
      };
      picker.onchange=()=>update(true);
    }
    let initialFrom=auto?requested:'',startsFrom='',currentAnchor='',offset=0;
    const travel=block?null:Travel.mount(v,client,update);
    if($('#retryGap'))$('#retryGap').onclick=()=>{
      $('#visitdate').value=requested;$('#time').value='';update(true,'place');
      $('#travelWindow')?.focus();
    };
    function update(reset=false,source=''){
      if(reset){initialFrom='';startsFrom='';offset=0;$('#dateReason')?.remove()}
      const d=val('visitdate'),len=block?+val('duration'):bookingMinutes(id);
      let t=val('time');
      const meeting=bookingMeeting(),area=visitArea(meeting);
      if(picker){
        const point=meeting||client;
        const status=!M.isLocated(point)?'Add a pin and select it again to estimate mileage.':
          area?'Area '+area:'Outside current areas';
        $('#meetingInfo').textContent=[coded?'':point.address,coded?'':status,meeting?'Saved for this visit only.':'Uses the client’s primary address.'].filter(Boolean).join(' · ');
      }
      if(!block)$('#unitCalculation').textContent=(len&&len%rate===0?(len/rate)+' × '+rate+' min = '+len+' min':len?'Keeping the original '+len+' minutes. Enter whole units to change it.':'Use whole units.')+' · This appointment only. The client’s usual visit stays the same.';
      const valid=C.validDate(d),now=new Date();
      const plan=travel?.prepare(d,t,meeting,source);
      const gaps=valid&&len&&!plan?.error?C.openings(state,d,len,id,block,now,plan?.params):[];
      if(travel){
        travel.preview(gaps,t,len,plan,source);
        t=val('time');
      }
      const msg=plan?.error||(!block&&!len?'Enter whole units for a visit shorter than a day.':C.check(state,d,t,len,id,block,now,plan?.params))||
        (travel&&!travel.within(t,len)?'Choose a start in the selected gap or select another pair of visits.':'');
      const unchanged=editing&&!block&&d===v.date&&t===v.time&&len===v.duration&&!$('#visitdate').dataset.rescheduling;
      error.textContent=unchanged&&!reset?'':msg;
      $('#modal [data-act='+(block?'saveBlock':'saveVisit')+']').disabled=!!msg;
      const note=valid&&!block?Frequency.warning(state,v,d):'';
      $('#planNote').hidden=!note;$('#planNote').textContent=note;
      $('#selectionSummary').innerHTML=msg?'':`<div class="infobox"><b>${pretty(d,true)} · ${C.range(C.min(t),C.min(t)+len)}</b>${block?'':plan.rules.length?' · Custom spacing for this visit':' · '+state.hours.gap+' min usual gap'}</div>`;
      $('#selectionSummary').hidden=!!msg;
      const container=$('#availability');
      if(!valid||!Number.isInteger(len)||len<1||len>1439||plan?.error){container.innerHTML='';return}
      const firstDay=C.iso(new Date()),searchFrom=initialFrom||d;
      currentAnchor=startsFrom||(searchFrom<firstDay?firstDay:searchFrom);
      // A later date can rank above an earlier one. Page through the ranked
      // list so a popular day never hides the openings that came before it.
      const range=initialFrom?scope:searchScope(d);
      if(range&&source==='visitdate')range.direct=d;
      const match=range&&Planning.pattern(state,client,d,id);
      const remaining=range&&client.frequency?Frequency.progress(state,client,d,now,id):null;
      const counts=remaining&&(remaining.missing||!remaining.required)?when=>Planning.eligible(remaining,when):undefined;
      const options=C.suggest(state,area,d,{duration:len,skip:id,block,scope:range,pattern:match,eligible:counts,from:range?'':currentAnchor,limit:42,meeting,now,travel:plan?.params})
        .map(c=>({...c,times:c.times.filter(at=>c.date!==d||at!==t)})).filter(c=>c.times.length);
      if(offset>=options.length)offset=0;
      const listed=options.slice(offset,offset+4).map((c,index)=>{
        const date=c.date,display=c.times.slice(0,4);if(!c.timeMatch)display.sort();
        const reason=c.timeMatch&&!display.includes(match?.time)?{...c,patternReason:''}:c;
        return `<div class="suggest-choices"><div class="grow"><span class="day-rank">${C.tier(index+offset)}</span><b>${pretty(date)}</b>
          <small>${C.reason(reason,'Selected day')}</small></div>
          <div class="flow">${display.map(at=>`<button class="btn" type="button" data-when="${date}" data-start="${at}" title="Choose ${pretty(date,true)} at ${C.fmt(at)}">${C.fmt(at)}</button>`).join('')}</div></div>`;
      }).join('');
      const openLabel=gaps.map(g=>C.range(g.start,g.end)).join(', ');
      const more=offset+4<options.length;
      container.innerHTML=`<div class="between"><h3>Other options</h3><div class="row">
        ${startsFrom||offset?'<button type="button" id="optionReset" class="link">First choices</button>':''}
        <button type="button" id="optionLater" class="link" ${range&&!more?'hidden':''}>${more?'More dates':range?'':'Next 6 weeks'} ${ic('right')}</button></div></div>
        ${listed?orderHelp(currentAnchor,false,block,range):''}
        <div class="suggest-list">${listed||'<p class="hint">'+(range?Planning.empty(range):'No additional opening in six weeks from '+pretty(currentAnchor)+'. Try a shorter visit or a later week.')+'</p>'}</div>
        <p class="hint">${openLabel?'Open '+pretty(d)+' from '+openLabel+'. Choose a time above or enter any start that fits.':'No opening on '+pretty(d)+' fits this length.'}</p>`;
      for(const b of $$('#availability [data-when]'))b.onclick=()=>{
        $('#visitdate').value=b.dataset.when;
        $('#time').value=b.dataset.start;
        update(true,'time');
      };
      $('#optionLater').onclick=()=>{
        if(range&&!more)return;
        if(more)offset+=4;
        else {startsFrom=C.plus(currentAnchor,42);offset=0}
        update();
      };
      if($('#optionReset'))$('#optionReset').onclick=()=>{startsFrom='';offset=0;update()};
    }
    for(const el of $$('#time,#visitdate,#duration,#visitUnits'))el.oninput=()=>update(true,el.id);
    update();
  }
  return {hours,best,areaPanel,appointment,bookingRate,bookingMinutes,bookingMeeting};
})();
if(typeof module!=='undefined')module.exports=Suggest;
else {
  actions.suggestDay=d=>actions.target(d);
  actions.unitGoal=()=>{Suggest.hours();$('#monthlyUnits').focus()};
}

