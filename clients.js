'use strict';
// The directory contains one row per contact. Repeat appointments have their
// own IDs and slots. The stable calendar UID survives moving a slot or promoting
// a repeat appointment when the primary appointment is canceled.
const Clients=(()=>{
  const lengths=typeof module!=='undefined'?require('./units.js'):Units;
  const privacy=typeof module!=='undefined'?require('./privacy.js'):CalendarPrivacy;
  const places=typeof module!=='undefined'?require('./meetings.js'):Meetings;
  const pageSize=12;
  let query='',scope='all',offset=0, draft=null, undo=null,period='',coverage='all';
  const compare=(a,b)=>(a.date+' '+a.time).localeCompare(b.date+' '+b.time);
  const history=(s=state)=>s.history||[];
  const hasExtras=(id,s=state)=>history(s).some(v=>v.ownerId===id);
  function find(id,s=state){
    return history(s).find(v=>v.id===id)||(draft?.id===id?draft:null);
  }
  const contact=(id,s=state)=>s.visits.find(v=>v.id===id);
  const dates=(p,s=state)=>[...(p.status==='booked'?[p]:[]),...history(s).filter(v=>v.ownerId===p.id)].sort(compare);
  function additional(p){
    const {name,address,phone,county,area,lat,lon,matched,notes}=p;
    return M.record({ownerId:p.id,units:p.units,name,address,phone,county,area,lat,lon,matched,notes});
  }
  function reset(){query='';scope='all';offset=0;draft=null;undo=null;period='';coverage='all'}
  function setMonth(date){
    const month=Frequency.month(date);
    if(period!==month){period=month;offset=0}
  }
  function chooseMonth(date){
    setMonth(date);
    if(typeof Planning!=='undefined')Planning.selectMonth(period);
  }
  function resolveReplacement(s,v,uid){
    // Quick booking only closes a gap for the month being booked. An explicit
    // replacement can cross a month boundary without closing another gap.
    const owner=v.ownerId||v.id;
    const pending=(s.outcomes||[]).filter(o=>o.ownerId===owner&&o.pending&&
      (uid?o.uid===uid:o.date.slice(0,7)===v.date.slice(0,7)));
    const prior=pending.sort(compare)[0];
    if(prior){prior.pending=false;prior.replacementUid=v.calendarUid}
  }
  function save(id,slot,s=state){
    const v=contact(id,s)||find(id,s);
    if(!v)throw Error('This client is no longer available. Open the directory again.');
    const adding=v.status!=='booked';
    if(!adding&&v.seen===true)throw Error('Undo Seen before changing this appointment.');
    if(v===draft){
      if(!contact(v.ownerId,s))throw Error('Cannot book a visit for a removed client.');
      (s.history??=[]).push(v);
      draft=null;
    }
    if(adding){v.calendarUid=M.record().id;delete v.privateUid;delete v.meeting;delete v.seen}
    if(Object.hasOwn(slot,'meeting')){
      if(slot.meeting)v.meeting=places.snapshot(slot.meeting);
      else delete v.meeting;
    }
    Object.assign(v,{date:slot.date,time:slot.time,duration:slot.duration,status:'booked',
      bookedUnitMinutes:slot.bookedUnitMinutes||lengths.minutes(s)});
    privacy.prepare(s);
    if(adding)resolveReplacement(s,v,slot.replacementUid);
    undo=null;
    return v;
  }
  function cancel(id,to='todo',s=state,logged=false){
    const p=contact(id,s);
    const v=p||find(id,s);
    if(v?.status==='booked'&&v.seen===true)throw Error('Undo Seen before canceling this appointment.');
    if(v?.status==='booked'&&!logged){
      const prior=s.outcomes?.find(o=>o.ownerId===(v.ownerId||v.id)&&o.replacementUid===(v.calendarUid||v.id));
      if(prior){prior.pending=true;delete prior.replacementUid}
    }
    undo=null;
    if(!p){s.history=history(s).filter(v=>v.id!==id);return}
    delete p.meeting;delete p.seen;
    const extras=history(s).filter(v=>v.ownerId===id).sort(compare);
    if(extras.length){
      const next=extras.find(v=>v.date>=M.iso(new Date()))||extras.at(-1);
      if(next.meeting)p.meeting=places.snapshot(next.meeting);
      if(next.seen===true)p.seen=true;
      Object.assign(p,{date:next.date,time:next.time,duration:next.duration,bookedUnitMinutes:lengths.bookedMinutes(s,next),status:'booked',privateUid:next.privateUid,calendarUid:next.calendarUid||next.id});
      s.history=history(s).filter(v=>v.id!==next.id);
    }else{
      Object.assign(p,{status:to,date:'',time:'',duration:null});
      delete p.privateUid;delete p.calendarUid;delete p.bookedUnitMinutes;
    }
  }

  // RFC 5545 TEXT escaping and UTF-8 line folding. Local times are floating,
  // so importing into a local calendar preserves the displayed wall clock.
  const clean=s=>String(s??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'')
    .replace(/\\/g,'\\\\').replace(/\r\n|\r|\n/g,'\\n').replace(/[,;]/g,'\\$&');
  function fold(line){
    let result='',size=0;
    for(const ch of line) {
      const cp=ch.codePointAt(0), bytes=cp<128?1:cp<2048?2:cp<65536?3:4;
      if(size+bytes>75){result+='\r\n ';size=1}
      result+=ch;size+=bytes;
    }
    return result;
  }
  function clockString(date,time,delta=0){
    const value=new Date(date+'T'+time+':00Z');
    if(!Number.isFinite(value.getTime())||value.toISOString().slice(0,16)!==date+'T'+time)
      throw Error('One appointment has an invalid date or time. Correct it before exporting.');
    value.setUTCMinutes(value.getUTCMinutes()+delta);
    return value.toISOString().slice(0,19).replace(/[-:]/g,'');
  }
  function ics(s,rows,{details=false,now=new Date()}={}){
    const coded=privacy.enabled(s);
    if(coded){rows=privacy.events(s,rows);details=false}
    else if(details)rows=rows.map(places.project(s));
    const stamp=now.toISOString().slice(0,19).replace(/[-:]/g,'')+'Z';
    const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Daymark//Visit Planner 0.17.0//EN','CALSCALE:GREGORIAN'];
    for(const v of rows.filter(v=>v.status==='booked'||(!v.status&&v.label)).sort(compare)){
      const block=!v.status;
      const title=coded?v.summary:block?(details?v.label:'Busy'):(details&&v.name?'Visit with '+v.name:'Visit');
      if(!v.id||!Number.isInteger(v.duration)||v.duration<=0)throw Error('A booking is missing a valid duration or ID.');
      const uid=encodeURIComponent(v.calendarUid||v.id);
      lines.push('BEGIN:VEVENT','UID:'+uid+'@daymark.local','DTSTAMP:'+stamp,
        'DTSTART:'+clockString(v.date,v.time),'DTEND:'+clockString(v.date,v.time,v.duration),
        'SUMMARY:'+clean(title),'CLASS:PRIVATE','TRANSP:OPAQUE','STATUS:CONFIRMED');
      if(details&&!block&&v.address)lines.push('LOCATION:'+clean(v.address));
      lines.push('END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    return lines.map(fold).join('\r\n')+'\r\n';
  }
  function selectRows(s,scope,date,calendar=true,blocks=true){
    const d=new Date(date+'T12:00:00Z');
    d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);
    const monday=d.toISOString().slice(0,10);
    d.setUTCDate(d.getUTCDate()+6);
    const sunday=d.toISOString().slice(0,10);
    const source=[...s.visits,...history(s),...((!calendar||blocks)&&scope!=='area'?s.blocks:[])];
    const resolve=places.project(s);
    return source.filter(v=>{
      if((calendar||scope==='week'||scope==='day'||scope==='month')&&v.status&&v.status!=='booked')return false;
      if(scope==='month')return v.date?.slice(0,7)===date.slice(0,7);
      if(scope==='week')return v.date>=monday&&v.date<=sunday;
      if(scope==='day')return v.date===date;
      if(scope==='area')return resolve(v).area===s.active;
      return true;
    }).sort(compare);
  }
  function report(s,rows,{details=false}={}){
    const coded=privacy.enabled(s);
    if(coded){rows=privacy.events(s,rows);details=false}
    else if(details)rows=rows.map(places.project(s));
    const unitFields=v=>{
      if(v.status!=='booked')return ['',''];
      const rate=lengths.bookedMinutes(s,v),n=v.duration/rate;
      return Number.isInteger(n)?[n,rate]:['',''];
    };
    if(!details)return Intake.csv([['Type','Date','Time','Minutes','Units','Minutes per unit'],...rows
      .filter(v=>v.status==='booked'||(!v.status&&v.label))
      .map(v=>[coded?v.summary:v.status?'Visit':'Busy',v.date,v.time,v.duration,...unitFields(v)])]);
    const columns=['Name','Address','Phone','County','Area','Proposed date','Status','Date','Time','Minutes','Notes','Latitude','Longitude','Units','Minutes per unit'];
    return Intake.csv([columns,...rows.map(v=>[v.name||v.label,v.address,v.phone,v.county,v.area||'',s.targets[v.area],M.statuses[v.status]||'Blocked',v.date,v.time,v.time?v.duration:'',v.notes,v.lat,v.lon,...unitFields(v)])]);
  }
  function exportDialog(selection){
    if(!state.visits.length&&!state.blocks.length&&!history().length)return snack('No contacts or bookings to export.');
    const monday=addDays(day,-((dateOf(day).getDay()+6)%7));
    const mode=tab==='schedule'?CalendarView.mode():'all';
    const coded=privacy.enabled(state);
    modal('Export',`${privacy.panel(state,'export')}
      ${coded&&state.visits.length?'<small class="hint">Turn off calendar privacy to export a client list or include personal details.</small>':state.visits.length?`<div class="roster-export between"><div><h3>Caselist (.xlsx)</h3><p class="hint">Fill a blank Excel form with selected clients.</p></div>${btn('caselist','Caselist','source')}</div><div class="roster-export between"><div><h3>Client list (.csv)</h3>
        <p class="hint">One row per client for reimport, including visit plans and units.</p></div>${btn('rosterReview','Export clients','user')}</div>`:''}
      <label class="field">Schedule to include
      <select id="exportScope">
        <option value="all">All dates and areas</option>
        <option value="day" ${mode==='day'?'selected':''}>${pretty(day,true)}</option>
        <option value="week" ${mode==='week'?'selected':''}>Week of ${pretty(monday)}</option>
        <option value="month" ${mode==='month'?'selected':''}>${dateOf(day).toLocaleDateString('en-US',{month:'long',year:'numeric'})}</option>
        ${active()?'<option value="area">'+(state.active?'Area '+state.active:'Unassigned')+'</option>':''}
      </select></label>
      <div class="stack"><h3>Calendar file (.ics)</h3>
      <p class="hint">Import the file into your calendar in the same time zone. This is a snapshot. Later changes won’t sync, and importing twice may create duplicates.</p>
      <label class="check"><input id="icsBlocks" type="checkbox" checked>Include blocked time</label>
      ${coded?'':'<label class="check"><input id="icsDetails" type="checkbox">Include client names, addresses and block titles</label>'}
      <span class="infobox" id="icsSummary"></span>
      <div>${btn('saveIcs','Save calendar','calendar','solid')}</div></div>
      <div class="stack client-report"><h3>Schedule report (.csv)</h3>
        ${coded?'<p class="hint">Includes codes, dates, times, durations and units for scheduled entries.</p>':`<p class="hint">By default, only the event type, date, time, duration and units appear. A detailed report for all dates or an area also lists clients without appointments.</p>
        <label class="check"><input id="csvDetails" type="checkbox">Include names, addresses, phone numbers, notes and coordinates</label>`}
        <span class="infobox" id="csvSummary"></span>
        <div>${btn('saveCsv','Save CSV','export')}</div></div>
      <p class="warning">Exports are unencrypted. Keep them private. Only include client details when authorized.</p>`);
    if(selection?.scope){
      $('#exportScope').value=selection.scope;
      $('#icsBlocks').checked=selection.blocks;
    }
    function update(){
      const scope=val('exportScope'),blocks=$('#icsBlocks'),details=$('#icsDetails')?.checked;
      blocks.disabled=scope==='area';
      const selected=selectRows(state,scope,day,true,blocks.checked),n=selected.length;
      const example=coded&&selected.find(v=>v.status==='booked');
      $('#icsSummary').textContent=num(n,'event')+' · '+(coded?
        (example?'Example event · '+privacy.title(state,example)+'. ':n?'Only "Busy" appears. ':'')+'No contact details. File is unencrypted.':
        (details?'Names and locations included.':'Only "Visit" and "Busy" appear.')+' No phone numbers or call notes.');
      $('#modal [data-act=saveIcs]').disabled=!n;
      const csvDetails=$('#csvDetails')?.checked;
      const count=selectRows(state,scope,day,!csvDetails,true).length;
      $('#csvSummary').textContent=num(count,'row')+' · '+(csvDetails?'Includes private information.':'Contact details omitted.');
      $('#modal [data-act=saveCsv]').disabled=!count;
    }
    for(const el of $$('#exportScope,#icsBlocks,#icsDetails,#csvDetails'))el.onchange=update;
    update();
  }
  function rosterReview(){
    if(privacy.enabled(state))return fail('Client list export is off while calendar privacy is on.');
    modal('Export client list',`<div class="warning">This CSV will be readable outside Daymark. It contains private client details. Save it only in an approved, protected local folder.</div>
      <h3>${num(state.visits.length,'client')} · All areas</h3>
      <p>Includes client IDs, names, phone numbers, addresses, coordinates, notes, units per visit and repeat plans. To import it, choose Add visits or Link CSV.</p>
      <p class="hint">Use the same unit length (${Units.minutes(state)} minutes) and default visit length on the receiving PC. Caselist fields stay in Daymark and have their own Excel export. Bookings and blocked time are separate schedule exports. Purging Daymark cannot remove an exported file.</p>
      <label class="check"><input id="privateRoster" type="checkbox">I understand this file contains unencrypted client information.</label>`,
      btn('export','Back','','ghost')+btn('rosterWrite','Save client CSV','export','solid'));
    const confirm=$('[data-act=rosterWrite]');
    confirm.disabled=true;$('#privateRoster').onchange=()=>{confirm.disabled=!$('#privateRoster').checked};
  }
  async function rosterWrite(){
    if(privacy.enabled(state)||!$('#privateRoster')?.checked||!state.visits.length)return;
    const result=Roster.csv(state);
    if(new TextEncoder().encode(result).length>7999997)return fail('This client list exceeds the 8 MB CSV import limit.');
    if(await native('exportRoster',result)){dismiss();snack('Client CSV saved. Keep this file private.')}
  }
  async function output(calendar){
    const coded=privacy.enabled(state),run=Session.current(),form=$('#exportScope');
    const details=!coded&&!!$(calendar?'#icsDetails':'#csvDetails')?.checked;
    if(coded){
      privacy.prepare(state);
      const saved=await Session.save();
      if(Session.locked()||Session.current()!==run||!dialog.open||form!==$('#exportScope')||!privacy.enabled(state))return;
      if(!saved||hasError)return fail('Could not save calendar codes. Retry saving before exporting.');
    }
    const rows=selectRows(state,val('exportScope'),day,calendar||!details,calendar?$('#icsBlocks').checked:true);
    if(!rows.length)return fail('No entries in this selection.');
    const text=calendar?ics(state,rows,{details}):report(state,rows,{details});
    if(await native(calendar?'exportIcs':'export',text)){dismiss();snack(calendar?'Calendar file saved':'CSV saved')}
  }

  // Keep search and pagination in session memory. Clear on lock.
  function page(){
    const groups=M.areas(state);
    period=period||Frequency.month(day);
    if(scope!=='all'&&!groups.some(a=>String(a.n)===scope))scope='all';
    return `<div class="between intro clients-intro">
      <div><h1>Clients</h1><p class="muted">${num(state.visits.length,'saved contact')}</p></div>
      <div class="row">${btn('caselist','Caselist','source')}${btn('export','Export','export')}${btn('add','Import list','plus')}${btn('single','Add client','plus','solid')}</div></div>
      <section class="panel client-panel">
        <div class="between frequency-tools">
          <div><h3>Visit plans</h3><p id="coverageSummary" class="hint" role="status"></p></div>
          ${Frequency.navigation(period,'coveragePeriod')}
        </div>
        <div class="row client-tools">
          <label class="client-search grow">${ic('search')}<input type="search" id="clientSearch" value="${esc(query)}" aria-label="Search saved clients" placeholder="Search name, phone, address, ID or code"></label>
          <select id="coverageFilter" aria-label="Filter by visit plan">
            ${Object.entries({all:'All clients',missing:'Missing visits',rebook:'Needs rebooking',scheduled:'All scheduled',complete:'All seen',tracked:'All plans',none:'As needed'}).map(([key,label])=>`<option value="${key}" ${coverage===key?'selected':''}>${label}</option>`).join('')}
          </select>
          <select aria-label="Filter by area" id="clientArea">
            <option value="all">All areas</option>
            ${groups.map(a=>`<option value="${a.n}" ${scope===String(a.n)?'selected':''}>${a.n?'Area '+a.n+' · '+esc(a.title):'Unassigned'}</option>`).join('')}
          </select>
        </div>
        <div id="clientUndoBar"></div>
        <div id="clientResults"></div>
        <div class="between end" id="clientPaging"></div>
      </section>`;
  }
  function afterPaint(){
    const search=$('#clientSearch'),area=$('#clientArea');
    if(!search||!area)return;
    search.oninput=()=>{query=search.value;offset=0;results()};
    area.onchange=()=>{scope=area.value;offset=0;results()};
    $('#coverageFilter').onchange=()=>{coverage=val('coverageFilter');offset=0;results()};
    results();
  }
  function clientLabel(p){return p.name||p.address}
  function preferenceLink(p){
    const date=period||Frequency.month(day);
    const hint=typeof VisitPreference==='undefined'?'':VisitPreference.caption(state,p,date);
    return `<button type="button" class="link" data-act="visitPreferences" data-id="${esc(p.id)}" data-period="${date}">Preferred times</button>${hint?`<small class="hint">${esc(hint)}</small>`:''}`;
  }
  const pending=p=>typeof Planning==='undefined'?[]:Planning.pending(state,p,period);
  function results(){
    if(!$('#clientResults'))return;
    const term=query.toLowerCase().trim(), digits=term.replace(/\D/g,'');
    const all=state.visits.filter(p=>(scope==='all'||String(p.area)===scope)&&(
      !term||privacy.matches(p,term)||[p.name,p.address,p.phone,p.csvId,p.county,p.addressLabel,p.phoneLabel,...(p.phones||[]).flatMap(f=>[f.number,f.label]),...(p.addresses||[]).flatMap(f=>[f.address,f.label,f.county]),...CaseList.search(p)].join(' ').toLowerCase().includes(term)||
      (digits.length>=3&&/^[\d+\-()\s.]+$/.test(term)&&phones(p).some(f=>f.number.replace(/\D/g,'').includes(digits)))
    )).sort((a,b)=>clientLabel(a).localeCompare(clientLabel(b),'en',{sensitivity:'base'}));
    const plans=new Map(all.filter(Frequency.kind).map(p=>[p.id,Frequency.progress(state,p,period)]));
    const missing=[...plans.values()].filter(r=>r.missing);
    const total=missing.reduce((n,r)=>n+r.missing,0),past=missing.reduce((n,r)=>n+r.missed,0);
    $('#coverageSummary').textContent=plans.size?num(plans.size,'plan')+' · '+num(total,'visit')+' missing for '+num(missing.length,'client')+(past?' · '+past+' too late to book':''):'Choose Set frequency on a client to track repeat visits.';
    const rows=all.filter(p=>{
      const r=plans.get(p.id);
      return coverage==='all'||(coverage==='missing'&&r?.missing)||(coverage==='rebook'&&pending(p).length)||
        (coverage==='scheduled'&&r?.required&&!r.missing&&!r.complete)||(coverage==='complete'&&r?.complete)||
        (coverage==='tracked'&&r)||(coverage==='none'&&!r);
    });
    offset=Math.max(0,Math.min(offset,Math.floor((rows.length-1)/pageSize)*pageSize));
    const shown=rows.slice(offset,offset+pageSize);
    const previous=offset?btn('clientPrev','Previous','left'):'';
    const next=offset+pageSize<rows.length?btn('clientNext','Next page','right'):'';
    $('#clientPaging').innerHTML=`<small>${rows.length?`${offset+1}–${offset+shown.length} of ${rows.length}`:'No results'}</small><div class="row">${previous}${next}</div>`;
    $('#clientResults').innerHTML=shown.length?
      `<div class="client-row client-head eyebrow"><span>Client</span><span>Area</span><span>Appointments</span><span>Visit frequency</span><span>Book a new visit</span></div>`+shown.map(row).join(''):
      `<div class="nothing"><h3>${state.visits.length?'No matching clients':'Keep your clients here'}</h3><p>${state.visits.length?'Try a different search, visit plan or area.':'Add a client once to book future visits without entering the address again.'}</p>${state.visits.length?'':btn('single','Add client','plus','solid')}</div>`;
    const recent=undo&&get(undo.id);
    $('#clientUndoBar').innerHTML=recent&&!recent.seen&&recent.calendarUid===undo.uid?
      `<div class="between infobox"><span>Booked ${esc(clientLabel(recent))} · ${pretty(recent.date)} at ${C.fmt(recent.time)}</span>${btn('clientUndo','Undo','','btn')}</div>`:'';
  }
  function row(p){
    const booked=dates(p).filter(v=>Frequency.month(v.date)===period);
    const next=booked.find(v=>!v.seen&&new Date(v.date+'T'+v.time+':00').getTime()+v.duration*60000>Date.now());
    const event=next||booked.at(-1);
    const needs=pending(p).length;
    const last=booked.at(-1)?.date;
    const preferred=state.targets[p.area]||day;
    const pref=Frequency.month(preferred)===period?preferred:period;
    const range=typeof Planning!=='undefined'?Planning.scopeFor(period,p.area):undefined;
    const plan=Frequency.kind(p)?Frequency.plan(state,p,period,undefined,range):null;
    const start=last&&Frequency.month(last)===period&&last>=pref?addDays(last,1):pref;
    const regular=plan?null:Suggest.best(p,start,range);
    const slot=plan?plan.suggestions[0]:regular&&Frequency.month(regular.date)===period?regular:null;
    const already=undo&&undo.client===p.id&&get(undo.id)?.calendarUid===undo.uid;
    let quick='<span class="hint">No suggested opening</span>';
    if(slot){
      const when=pretty(slot.date)+' · '+C.fmt(slot.time);
      quick=`<button type="button" data-act="quickVisit" class="btn client-quick"
        data-id="${esc(p.id)}" data-when="${esc(slot.date)}" data-time="${esc(slot.time)}" data-length="${slot.duration}"
        title="Book ${esc(clientLabel(p))} at ${esc(p.address)} for ${slot.duration} minutes" aria-label="Book ${esc(clientLabel(p))} on ${when} for ${slot.duration} minutes">
        ${ic('plus')}${when}</button>`;
    }
    if(plan&&!slot)quick=`<span class="hint">${!plan.required?'Tracking starts later':plan.complete?'All visits seen':!plan.missing?'All visits scheduled':!plan.remaining?'No weeks left':'No opening this month'}</span>`;
    if(already&&!plan)quick=btn('clientHistory','Booked · View visits','check','btn client-quick',p.id);
    return `<article class="client-row" data-client="${esc(p.id)}">
      <div class="namewrap">
        <button class="contact" data-act="edit" data-id="${esc(p.id)}"><b>${esc(clientLabel(p))}</b>${privacy.code(state,p)?'<small class="client-code">'+privacy.code(state,p)+'</small>':''}${p.name?'<small>'+esc(p.address)+'</small>':''}</button>
        ${p.phone?phoneButton(p):''}
        ${p.addresses?.length?`<small class="other-locations">${p.addresses.length+1} addresses</small>`:''}
        ${state.prefs?.caseTemplate?btn('editCaselist','Caselist fields','','link case-link',p.id):''}
      </div>
      <div>${p.area?btn('area','Area '+p.area,'','link',p.area):btn('edit','Locate','','link',p.id)}</div>
      <div class="client-visits">${event?
        `<button type="button" class="contact" data-act="clientHistory" data-id="${esc(p.id)}"><b>${pretty(event.date)} · ${C.fmt(event.time)}</b><small>${next?'Next visit':event.seen?'Seen':'Last booking'} · ${num(booked.length,'booking')}</small></button>`:
        p.status==='booked'?'<small class="hint">None this month</small>':`<span class="tag ${p.status}">${esc(M.statuses[p.status])}</span>`}
        ${needs?`<small class="client-pending">Needs rebooking (${needs})</small>`:''}
        ${btn('clientHistory','Visit history','','link',p.id)}
      </div>
      <div class="client-freq"><small class="client-duration">${Units.preferred(state,p)}</small>${plan?'<b>'+Frequency.label(p)+'</b>':''}${Frequency.badge(p,period,plan)}${preferenceLink(p)}</div>
      <div class="client-actions">${slot&&(p.addresses?.length||state.mileage?.places?.office)?'<small class="hint">Quick book at '+esc(p.addressLabel||'primary address')+'</small>':''}${quick}${slot?.reason&&(!already||plan)?'<small class="client-why">'+esc(slot.reason)+'</small>':''}${btn('clientBook',p.addresses?.length||state.mileage?.places?.office?'Choose time or place':slot?'Choose another time':'Choose any time','','link',p.id)}</div></article>`;
  }
  function phones(p){
    return [{label:p.phoneLabel||'Primary',number:p.phone},...(p.phones||[])].filter(f=>f.number);
  }
  function phoneButton(p){
    const multi=phones(p).length>1;
    return btn('phone',esc(p.phone)+(multi?' <b>+'+(phones(p).length-1)+'</b>':''),'phone','phone',p.id,multi?'Choose a phone number to copy':'Copy '+p.phone);
  }
  async function phone(id){
    const v=get(id),p=v?.ownerId?get(v.ownerId):v;
    if(!p)return;
    const options=phones(p);
    if(!options.length)return fail('No phone numbers saved for this client.');
    if(options.length===1){await native('copy',options[0].number);return snack('Phone number copied')}
    modal('Copy a phone number',`<h3>${esc(clientLabel(p))}</h3>
      <div class="scroll">${options.map((f,i)=>`<button type="button" class="pick" data-act="copyNumber" data-id="${esc(p.id)}" data-index="${i}">
      ${ic('phone')}<span class="grow namewrap"><b>${esc(f.number)}</b><small>${esc(f.label||'Other')}${i===0&&p.phoneLabel?' · Primary':''}</small></span><span class="link">Copy</span></button>`).join('')}</div>
      <p class="hint">Copied numbers are available to other apps through the Windows clipboard.</p>`,btn('edit','Edit numbers','edit','btn',p.id)+btn('close','Cancel','','ghost'));
  }
  async function copyNumber(id,el){
    const p=contact(id),number=p&&phones(p)[Number(el.dataset.index)]?.number;
    if(!number||!dialog.contains(el))return;
    await native('copy',number);
    if(dialog.contains(el)){dismiss();snack('Phone number copied')}
  }
  function timeline(p,s=state){
    const outcomes=(s.outcomes||[]).filter(o=>o.ownerId===p.id);
    const appointments=dates(p,s);
    const byUid=new Map(appointments.map(v=>[v.calendarUid||v.id,v]));
    const entries=outcomes.map(o=>({
      ...o,replacement:byUid.get(o.replacementUid)
    }));
    for(const v of appointments)entries.push({date:v.date,time:v.time,kind:v.seen===true?'seen':'booked',visit:v});
    return entries.sort(compare);
  }
  function historyRow(p,entry,coded){
    const {kind,date,time,visit:v}=entry;
    const status={booked:'Scheduled',seen:'✓ Seen',missed:'No-show',cancel:'Canceled',moved:'Rescheduled'}[kind];
    const when=(d,t)=>pretty(d)+' at '+C.fmt(t);
    let buttons='',description='';
    if(v){
      const venue=v.meeting?[v.meeting.label,v.meeting.address].filter(Boolean).join(' · '):p.address;
      description=Units.label(state,v)+(coded||!venue?'':' · '+venue);
      if(v.seen)buttons=btn('undoSeen','Undo Seen','','link',v.id);
      else{
        if(typeof Outcomes!=='undefined'&&Outcomes.canSee(v))buttons=btn('markSeen','Mark seen','check','btn',v.id);
        buttons+=btn('book','Reschedule','','link',v.id);
      }
    }else if(kind==='moved'){
      description='Moved to '+when(entry.newDate,entry.newTime);
    }else if(entry.pending){
      description='Needs rebooking';
      buttons=btn('bookReplacement','Book replacement','','btn',entry.uid);
    }else if(entry.replacement){
      description='Rebooked for '+when(entry.replacement.date,entry.replacement.time);
    }else if(entry.replacementUid)description='Replacement booked';
    return `<li class="history-row">
      <div class="namewrap"><span class="history-status ${kind}">${status}</span>
        <b>${when(date,time)}</b><small>${esc(description)}</small></div>
      ${buttons?`<div class="history-buttons">${buttons}</div>`:''}
    </li>`;
  }
  function clientHistory(id){
    const p=contact(id);if(!p)return;
    const entries=timeline(p),coded=privacy.enabled(state);
    modal('Visit history',`<div class="between"><h3 class="namewrap">${esc(coded?privacy.title(state,p):clientLabel(p))}</h3>
      <div class="client-freq">${preferenceLink(p)}</div></div>
      ${entries.length?`<ol class="scroll history-list" aria-label="All appointments in date order">${entries.map(e=>historyRow(p,e,coded)).join('')}</ol>
      <p class="hint">Choose Reschedule to move or cancel a visit. Booking another visit keeps existing appointments.</p>`:
      '<p class="hint">No appointments yet. Book a visit to start this client’s history.</p>'}`,
      btn('edit','Edit client','user','ghost',id)+btn('clientBook',entries.length?'Book another visit':'Book a visit','plus','solid',id),true);
  }
  function clientBook(id,slot='',priorUid='',suggesting=false){
    const p=contact(id);
    if(!p)return fail('That contact is no longer available.');
    draft=p.status==='booked'?additional(p):null;
    appointment(draft?.id||p.id,false,slot,suggesting);
    // A dismissed dialog must not tie a later booking to this replacement.
    const field=priorUid&&$('#visitdate');
    if(field)field.replacementUid=priorUid;
  }
  const planningSnapshot=()=>JSON.stringify({planning:state.planning,targets:state.targets});
  function quickVisit(id,el){
    if(!el.isConnected||el.disabled)return;
    const p=contact(id);if(!p)return fail('That contact is no longer available.');
    const {when:date,time,length}=el.dataset,duration=Number(length);
    if(duration!==lengths.duration(state,p))return fail('The usual visit length changed. Select an updated time.');
    const problem=C.check(state,date,time,duration);
    if(problem){results();return fail(problem)}
    if(p.frequency){
      const concern=Frequency.warning(state,{id:'',ownerId:id},date);
      if(concern)return fail(concern);
    }else if(undo?.client===id&&get(undo.id)?.calendarUid===undo.uid)return;
    const prior=p.status,oldDay=day,oldPeriod=period,before=planningSnapshot();
    draft=p.status==='booked'?additional(p):null;
    const v=save(draft?.id||p.id,{date,time,duration});
    day=date;
    if(typeof Planning!=='undefined')Planning.booked(date,p.area);
    undo={client:id,id:v.id,uid:v.calendarUid,prior,oldDay,oldPeriod,before,after:planningSnapshot()};
    refresh();
    return true;
  }
  function recent(){
    const v=undo&&get(undo.id);
    return v&&!v.seen&&v.calendarUid===undo.uid?{client:undo.client,date:v.date,time:v.time}:null;
  }
  function clientUndo(){
    if(!undo)return;
    const {id,uid,prior,oldDay,oldPeriod,before,after}=undo;
    const v=get(id);
    if(!v||v.seen||v.calendarUid!==uid){undo=null;results();return fail('This appointment has changed. Open its details to review.')}
    // Undo a week fallback or month change along with the visit. Preserve any
    // independent navigation or new area proposals made since booking.
    if(day===v.date&&after===planningSnapshot()){
      const {planning,targets}=JSON.parse(before);
      if(planning)state.planning=planning;
      else delete state.planning;
      state.targets=targets;
      day=oldDay;period=oldPeriod;
    }
    cancel(id,prior);
    refresh('Booking undone');
  }
  if(typeof document!=='undefined'){
    Object.assign(actions,{
      clients(){tab='clients';render()},
      coveragePeriod(id,el){chooseMonth(el.dataset.period);refresh()},
      frequencyArea(area,el){
        query='';scope=String(area);offset=0;chooseMonth(el.dataset.period);
        coverage=Number(el.dataset.missing)?'missing':'all';
        tab='clients';dismiss();render();
      },
      phone,copyNumber,quickVisit,clientHistory,clientBook:id=>clientBook(id),clientUndo,
      clientPrev(){offset-=pageSize;results();$('#clientSearch').scrollIntoView({block:'nearest'})},
      clientNext(){offset+=pageSize;results();$('#clientSearch').scrollIntoView({block:'nearest'})},
      export:()=>exportDialog(),rosterReview,rosterWrite,saveCsv:()=>output(false),saveIcs:()=>output(true)
    });
  }
  return {page,month:()=>period,setMonth,phoneButton,afterPaint,history,timeline,hasExtras,find,save,cancel,reset,exportDialog,ics,selectRows,report,dates,book:clientBook,recent,quickVisit};
})();
if(typeof module!=='undefined')module.exports=Clients;
