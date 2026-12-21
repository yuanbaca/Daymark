'use strict';
const Removal=(()=>{
  const phoneKey=/phone|cellular|telephone|mobile|fax/i,noteKey=/note|comment/i;
  const caseKeys=row=>Object.keys(row.caseFields||{});
  const allRows=s=>[...s.visits,...s.history,...(s.source?.links||[]).map(l=>l.row).filter(Boolean)];
  const targetLists=s=>[s.targets,...Object.values(s.planning?.targets||{})];
  const pastOutcome=(o,today)=>o.date<today||!!o.newDate&&o.newDate<today;
  function inventory(s,today){
    const appointments=[...s.visits,...s.history].filter(v=>v.status==='booked');
    const targets=targetLists(s).flatMap(t=>Object.values(t));
    const outcomes=s.outcomes||[];
    const all=allRows(s);
    return {clients:s.visits.length,appointments:appointments.length,outcomes:outcomes.length,
      past:appointments.filter(v=>v.date<today).length+targets.filter(d=>d<today).length+outcomes.filter(o=>pastOutcome(o,today)).length,
      notes:all.filter(v=>v.notes||caseKeys(v).some(k=>noteKey.test(k))).length,
      phones:all.filter(v=>v.phone||v.phoneLabel||v.phones?.length||caseKeys(v).some(k=>phoneKey.test(k))).length,
      caseFields:all.filter(v=>caseKeys(v).length||Object.keys(v.caseMonths||{}).length).length+(s.prefs?.caseTemplate?1:0),source:s.source?1:0,
      mileage:Object.keys(s.mileage?.days||{}).length+Object.keys(s.mileage?.places||{}).length,
      blocks:s.blocks.length,dates:targets.length,hours:1};
  }
  function replace(s,fields,today){
    const next=JSON.parse(JSON.stringify(s)), choices=new Set(fields);
    if(choices.has('clients')){
      next.visits=[];next.history=[];next.active=0;next.targets={};
    }
    if(choices.has('appointments')||choices.has('past')){
      const entire=choices.has('appointments');
      const remove=v=>v.status==='booked'&&(entire||v.date<today);
      next.history=next.history.filter(v=>!remove(v));
      for(const p of next.visits){
        if(!remove(p)){if(entire){delete p.meeting;delete p.seen}continue}
        delete p.meeting;delete p.seen;
        const first=next.history.filter(v=>v.ownerId===p.id)
          .sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time))[0];
        if(first){
          Object.assign(p,{date:first.date,time:first.time,duration:first.duration,privateUid:first.privateUid,calendarUid:first.calendarUid||first.id,
            bookedUnitMinutes:first.bookedUnitMinutes||15});
          if(first.meeting)p.meeting=first.meeting;
          if(first.seen===true)p.seen=true;
          next.history=next.history.filter(v=>v!==first);
        }else{
          Object.assign(p,{date:'',time:'',duration:null,status:'todo'});
          delete p.privateUid;delete p.calendarUid;delete p.bookedUnitMinutes;
        }
      }
      for(const list of targetLists(next)){
        for(const [a,d] of Object.entries(list))if(entire||d<today)delete list[a];
      }
    }
    if(choices.has('clients')||choices.has('appointments')){
      delete next.travel;delete next.outcomes;delete next.planning;
    }else if(choices.has('past')){
      if(next.outcomes){
        next.outcomes=next.outcomes.filter(o=>!pastOutcome(o,today));
        if(!next.outcomes.length)delete next.outcomes;
      }
      for(const [month,list] of Object.entries(next.planning?.targets||{})){
        if(!Object.keys(list).length)delete next.planning.targets[month];
      }
      for(const m of Object.keys(next.planning?.cleared||{})){
        if(m<today.slice(0,7)+'-01')delete next.planning.cleared[m];
      }
      if(next.travel){
        next.travel=next.travel.filter(r=>r.date>=today);
        if(!next.travel.length)delete next.travel;
      }
    }
    if(choices.has('mileage'))delete next.mileage;
    if((choices.has('caseFields')||choices.has('clients'))&&next.prefs)delete next.prefs.caseTemplate;
    if(next.mileage?.days){
      if(choices.has('clients')||choices.has('appointments'))next.mileage.days={};
      else if(choices.has('past'))for(const date of Object.keys(next.mileage.days))if(date<today)delete next.mileage.days[date];
    }
    if(choices.has('blocks'))next.blocks=[];
    if(choices.has('hours')){
      const c=typeof module!=='undefined'?require('./schedule'):Calendar;
      const {duration,unitMinutes=15,monthlyUnits=0}=s.hours;
      next.hours={...c.defaults(),duration,unitMinutes,monthlyUnits};
    }
    for(const row of allRows(next)){
      if(choices.has('notes'))row.notes='';
      if(choices.has('phones')){row.phone='';delete row.phones;delete row.phoneLabel}
      if(choices.has('caseFields')){delete row.caseFields;delete row.caseMonths}
      else for(const key of caseKeys(row)){
        if((choices.has('phones')&&phoneKey.test(key))||(choices.has('notes')&&noteKey.test(key)))
          delete row.caseFields[key];
      }
    }
    if(['clients','source','phones','notes'].some(k=>choices.has(k)))delete next.source;
    return next;
  }
  function panel(){
    if(demo)return Tour.fileHint();
    const n=inventory(state,today);
    const options=[
      ['clients','Clients and all their visits',n.clients,'Removes saved clients, caselist settings, appointments, plans, pins, proposed dates and daily mileage records.'],
      ['appointments','All appointments and proposed dates',n.appointments||n.dates||n.outcomes,'Clears visit history, rebooking reminders, travel times, gap overrides and daily mileage. Keeps clients, monthly caselist entries and saved Home and Office.'],
      ['past','Past appointments',n.past,'Clears bookings, visit history, rebooking reminders, proposed dates and mileage records before today. Keeps today and future visits.'],
      ['notes','Client notes',n.notes,'Clears call notes, appointment notes and caselist fields labeled notes or comments.'],
      ['phones','Phone numbers',n.phones,'Clears phone numbers and labels on clients and appointment copies, including caselist phone and fax fields.'],
      ['caseFields','Caselist details',n.caseFields,'Clears caselist fields, entries for every month and the template link. Keeps client contacts, call notes and scheduled visits.'],
      ['source','CSV link and comparison history',n.source,'Stops automatic rechecks. Saved clients keep their IDs.'],
      ['blocks','Blocked time',n.blocks,'Removes all personal calendar blocks.'],
      ['mileage','Mileage and saved places',n.mileage,'Clears Home, Office, custom locations, saved estimates and actual miles. Keeps appointments and their saved meeting locations.'],
      ['hours','Working hours and date exceptions',1,'Restores weekday hours and buffer. Keeps your units and monthly goal.']
    ];
    const option=([key,label,count,help])=>`<label class="remove-choice"><input type="checkbox" data-remove="${key}" ${!count?'disabled':''}>
      <span><b>${label}</b><small>${help}</small></span></label>`;
    modal('Manage saved data',`<p>${num(n.clients,'client')+' · '+num(n.appointments,'appointment')+' · '+num(n.blocks,'block')}</p>
      <label class="remove-choice remove-all"><input type="checkbox" id="purgeAll"><span><b>Purge all data</b><small>Erase the entire private planner, backup, PIN, CSV link and preferences. Return to an empty planner.</small></span></label>
      <div id="partialChoices"><h3>Or remove selected items</h3>${options.map(option).join('')}</div>
      <p class="hint">This affects Daymark on this PC only. Public maps, source spreadsheets, exported files and copies you saved elsewhere stay in place.</p>`,
      btn('settings','Cancel','','ghost')+btn('removalReview','Review removal','','danger'));
    const all=$('#purgeAll'),inputs=$$('[data-remove]'),review=$('[data-act=removalReview]');
    function sync(){
      const has=k=>inputs.find(i=>i.dataset.remove===k)?.checked;
      const cascade=has('clients');
      for(const i of inputs){
        const k=i.dataset.remove;
        i.disabled=all.checked||!options.find(opt=>opt[0]===k)[2]||
          (cascade&&['appointments','past','notes','phones','caseFields','source'].includes(k))||
          (k==='past'&&has('appointments'))||(k==='source'&&(has('notes')||has('phones')));
        if(i.disabled)i.checked=false;
      }
      review.disabled=!all.checked&&!inputs.some(i=>i.checked);
    }
    for(const i of [all,...inputs])i.onchange=sync;
    sync();
  }
  function review(){
    const all=$('#purgeAll').checked, list=$$('[data-remove]:checked');
    if(!all&&!list.length)return;
    const keys=list.map(el=>el.dataset.remove);
    const unlink=!all&&state.source&&keys.some(k=>['clients','notes','phones'].includes(k));
    const message=all?'All private planner data, the automatic backup, preferences and PIN will be deleted. Daymark will reopen with an empty planner.':
      'Your selected data will be removed from the working file and its automatic backup. The PIN and remaining information will be kept.';
    const clearsDays=!all&&state.mileage?.days&&Object.keys(state.mileage.days).length&&!keys.includes('mileage')&&keys.some(k=>['clients','appointments','past'].includes(k));
    modal(all?'Purge all data?':'Remove selected data?',`<div class="warning"><b>This cannot be undone.</b> ${message}</div>
      ${all?'':'<ul>'+list.map(i=>'<li>'+esc(i.parentElement.querySelector('b').textContent)+'</li>').join('')+(clearsDays?'<li>'+((keys.includes('past'))?'Past':'All')+' mileage records, including actual miles and custom locations</li>':'')+(unlink?'<li>CSV link and comparison history, so the removed information stays out of Daymark</li>':'')+'</ul>'}
      <p class="hint">Original spreadsheets, exports, external backups, public maps and the clipboard are unaffected. File deletion does not securely erase a drive.</p>
      ${Session.enabled()?field('Current PIN','removalPin','','password','inputmode="numeric" autocomplete="off" maxlength="12"'):''}
      ${field('Type DELETE to confirm','deleteConfirm','','text','autocomplete="off" maxlength="6"')}`,
      btn('removalOpen','Cancel','','ghost')+btn('removeConfirmed',all?'Purge all data':'Remove selected data','','danger'));
    const go=$('[data-act=removeConfirmed]');
    const ready=()=>val('deleteConfirm')==='DELETE'&&(!Session.enabled()||val('removalPin').length>=6);
    go.disabled=true;
    for(const box of $$('#modal input'))box.oninput=()=>{go.disabled=!ready()};
    go.onclick=async e=>{
      e.stopPropagation();
      if(busy||!ready())return;
      const pin=Session.enabled()?val('removalPin'):'';
      if(Session.enabled())$('#removalPin').value='';
      go.disabled=true;
      try{await Session.erase(all,keys,pin)}
      catch(error){if(!Session.locked()&&go.isConnected){fail(error.message);go.disabled=!ready()}}
    };
  }
  if(typeof actions!=='undefined')Object.assign(actions,{removalOpen:panel,removalReview:review});
  return {inventory,replace};
})();
if(typeof module!=='undefined')module.exports=Removal;
