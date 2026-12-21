'use strict';
// Completed visits stay on the calendar. Keep only slot metadata when a
// booking moves or is released, never a copy of the client or meeting place.
const Outcomes=(()=>{
  const cal=typeof module!=='undefined'?require('./schedule.js'):Calendar;
  const seenHint='Undo “Seen” before changing this visit.';
  const canSee=(v,now=new Date())=>v?.status==='booked'&&!v.seen&&cal.validDate(v.date)&&v.date<=cal.iso(now);
  function started(v,now=new Date()){
    return canSee(v,now)&&(v.date<cal.iso(now)||cal.min(v.time)<=now.getHours()*60+now.getMinutes());
  }
  function snapshot(v,kind,newDate,newTime){
    const event={ownerId:v.ownerId||v.id,uid:v.calendarUid||v.id,date:v.date,time:v.time,duration:v.duration,kind,pending:kind!=='moved'};
    if(kind==='moved')Object.assign(event,{newDate,newTime});
    return event;
  }
  const when=v=>pretty(v.date,true)+' at '+cal.fmt(v.time);
  function buttons(v,now=new Date()){
    if(v?.status!=='booked')return '';
    if(v.seen)return `<div class="visit-actions between"><b>Seen · ${when(v)}</b>
      ${btn('undoSeen','Undo seen','','btn',v.id)}</div>`;
    return `<section id="outcomeActions" class="visit-actions stack" aria-label="Appointment options">
      <div class="between"><b>Booked · ${when(v)}</b><div class="flow">
        ${canSee(v,now)?btn('markSeen','Mark seen','check','solid',v.id):''}
        ${btn('rescheduleVisit','Reschedule','calendar','btn',v.id)}
        ${started(v,now)?btn('missVisit','No-show','','btn',v.id):''}
        ${btn('cancelVisit','Cancel visit','','link',v.id)}
      </div></div>
    </section>`;
  }
  function booking(id){
    const v=get(id);
    if(!v||v.status!=='booked')throw Error('This visit is no longer booked. Please reopen the calendar.');
    return v;
  }
  function rescheduleVisit(id){
    const v=booking(id);
    if(v.seen)return fail(seenHint);
    const date=$('#visitdate'),save=$('#modal [data-act=saveVisit]');
    if(!date||!save)return fail('Reopen the visit to change its date or time.');
    $('#mt').textContent='Reschedule visit';
    const toolbar=$('#outcomeActions');
    toolbar.innerHTML=`<b>Current booking · ${when(v)}</b><p>Choose a new date or start time. Your original time stays booked until you save.</p>${btn('showAlternatives','See other openings','down','link')}`;
    save.textContent='Save new time';
    date.dataset.rescheduling='true';
    if(date.value===v.date&&val('time')===v.time)save.disabled=true;
    const current=cal.iso(new Date());
    if(date.value===v.date&&v.date<current){
      date.value=current;
      $('#time').value='';
      date.dispatchEvent(new Event('input',{bubbles:true}));
      if(!val('time'))$('#err').textContent='';
    }
    date.focus({preventScroll:true});
    date.scrollIntoView({block:'center'});
  }
  function showAlternatives(){
    const panel=$('#availability');
    if(!panel.childElementCount)return fail('Check the date and length of the visit to see available times.');
    panel.tabIndex=-1;
    panel.focus({preventScroll:true});
    panel.scrollIntoView({block:'start'});
  }
  function markSeen(id){
    const v=booking(id),now=new Date();
    if(!canSee(v,now))return fail(v.seen?seenHint:'You can mark a visit seen on the day of the appointment or later.');
    const p=Meetings.owner(state,v);
    const next=Clients.dates(p).find(other=>other!==v&&!other.seen&&!started(other,now)&&
      (other.date>v.date||other.date===v.date&&other.time>v.time));
    v.seen=true;
    dismiss();
    refresh();
    modal('Did you book the next visit?',`<div class="visit-actions"><b>Seen · ${when(v)}</b></div>
      <p>${next?'Your next booking is '+when(next)+'.':'There are no upcoming visits for this client in Daymark.'}</p>
      <div class="stack visit-follow-up">
        ${next?btn('clientHistory','Yes, review bookings','calendar','solid',p.id):btn('clientBook','Yes, enter the date and time','calendar','btn',p.id)}
        ${btn('bookAfterSeen','Book next now','plus',next?'btn':'solid',id)}
        ${btn('close',next?'Done':'Later','','ghost')}
      </div>`);
  }
  function bookAfterSeen(id){
    const v=booking(id);
    const p=Meetings.owner(state,v);
    Planning.next(p,v);
  }
  function undoSeen(id){
    const v=booking(id);
    if(!v.seen)return;
    modal('Undo seen?',`<p>The visit on ${when(v)} will stay booked. It will no longer count as completed.</p>`,
      btn('close','Keep as seen','','btn')+btn('confirmUndoSeen','Undo seen','','solid',id));
  }
  function confirmUndoSeen(id){
    const v=booking(id);
    delete v.seen;
    dismiss();
    refresh('This visit is booked again.');
    appointment(id);
  }
  function followUp(record){
    const label=record.kind==='missed'?'No-show':'Cancellation';
    modal('Book a replacement?',`<p>${label} recorded for ${when(record)}. This time is now free.</p>
      <p class="hint">This visit does not count toward the target. Daymark will remind you to book a replacement.</p>`,
      btn('close','Later','','btn')+btn('bookReplacement','Book replacement now','calendar','solid',record.uid));
  }
  function bookReplacement(uid){
    const record=state.outcomes?.find(o=>o.uid===uid&&o.pending);
    const p=record&&state.visits.find(v=>v.id===record.ownerId);
    if(!p)return fail('This replacement is no longer pending.');
    Planning.replace(p,record.date,uid);
  }
  if(typeof actions!=='undefined')Object.assign(actions,{
    markSeen,rescheduleVisit,showAlternatives,bookAfterSeen,undoSeen,confirmUndoSeen,bookReplacement,
    cancelVisit:id=>removeEvent(id,'todo','cancel'),
    missVisit:id=>removeEvent(id,'todo','missed')
  });
  return {buttons,canSee,started,snapshot,followUp};
})();
if(typeof module!=='undefined')module.exports=Outcomes;
