'use strict';
// A local, read-only view until a user chooses or clears one area's proposal.
// Only aggregate booking information enters the calendar, even in normal mode.
const Proposal=(()=>{
  const label=n=>n?'Area '+n:'Unassigned';
  const tint=n=>n?color(n):'var(--muted)';
  const trigger=date=>`<div class="proposal-trigger">
    <button type="button" class="btn calendar-btn" data-act="proposalOpen" data-current="${date}"
      aria-haspopup="dialog" aria-label="Proposed day, ${pretty(date,true)}">${ic('calendar')}${pretty(date)}${ic('down')}</button>
    ${date?btn('proposalClear','Clear','','link',date,'Clear proposed day for '+pretty(date,true)):''}
  </div>`;
  const long=new Intl.DateTimeFormat('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'});
  const monthName=new Intl.DateTimeFormat('en-US',{month:'long',year:'numeric'});
  const minMonth='1900-01-01',maxMonth='9998-12-01';
  const inRange=d=>d>=minMonth&&d<='9998-12-31'&&C.validDate(d);
  const dot=(hue,text)=>`<span><i style="--area:${hue}"></i>${text}</span>`;

  // A proposal is for the whole area, not a particular client. Use the
  // shortest visit still needed, falling back to the configured duration.
  function visitLength(month){
    let shortest=Infinity;
    for(const p of state.visits){
      if(p.area===state.active&&p.status!=='pass'&&Planning.needs(state,p,month))
        shortest=Math.min(shortest,Units.duration(state,p));
    }
    return Number.isFinite(shortest)?shortest:state.hours.duration;
  }
  function describe(date,now,minutes,privateMode){
    const summary=C.daySummary(state,date,now);
    const reason=date<C.iso(now)?'Past date':summary.off?'Day off':
      !summary.longest?'No time left':summary.longest<minutes?'No '+minutes+' min opening':'';
    const areas=privateMode?[]:summary.areas;
    const booked=summary.count?num(summary.count,'visit'):'No visits';
    const details=[booked,...areas.map(label),reason||'Up to '+Units.durationText(summary.longest).trim()+' free'].join(' · ');
    return {date,areas,count:summary.count,reason,details};
  }
  function tile(item,selected,cursor,current){
    const {date,areas,count,reason,details}=item;
    const chosen=date===selected,hasArea=areas.length>0;
    const title=long.format(dateOf(date))+', '+details+(chosen?', Proposed day':'');
    const hue=hasArea?tint(areas[0]):'var(--brand)';
    const bars=areas.length?areas.map(n=>`<i style="background:${tint(n)}"></i>`).join(''):'<i></i>';
    const tag=areas.length>1?(areas.length===2&&!areas.includes(0)?areas.join(' + '):areas.length+' areas'):
      hasArea?label(areas[0]):count?num(count,'visit'):reason==='Day off'?'Off':
      reason==='Past date'?'':reason==='No time left'?'Full':reason?'Short':'';
    return `<button type="button" data-act="proposalPick" data-id="${date}" data-proposal-date="${date}"
      class="proposal-day${count?' booked':''}${areas.length>1?' mixed':''}" style="--area:${hue}"
      tabindex="${date===cursor?0:-1}" aria-pressed="${chosen}" aria-disabled="${!!reason}"
      ${date===current?'aria-current="date"':''} aria-label="${esc(title)}" title="${esc(title)}"
      data-details="${esc(pretty(date)+' · '+details)}">
      <b>${Number(date.slice(8))}</b>${chosen?ic('check'):''}
      ${tag?`<span>${tag}</span>`:''}${count?`<em>${bars}</em>`:''}</button>`;
  }
  function show(month,focus='',nav=''){
    if(!state.active||!inRange(month))return;
    const now=new Date(),current=C.iso(now),privateMode=CalendarPrivacy.enabled(state);
    const selected=Planning.proposal(month),minutes=visitLength(month);
    const end=C.plus(Frequency.shift(month,1),-1);
    const items=[];
    for(let date=month;date<=end;date=C.plus(date,1))
      items.push(describe(date,now,minutes,privateMode));
    const fits=d=>d>=month&&d<=end;
    const cursor=focus||selected||(fits(day)?day:'')||(fits(current)?current:'')||items.find(i=>!i.reason)?.date||month;
    const areas=[...new Set(items.flatMap(i=>i.areas))].sort((a,b)=>a-b);
    const offset=(dateOf(month).getDay()+6)%7;
    const key=privateMode?dot('var(--brand)','Booked · area colors hidden for privacy'):areas.map(n=>dot(tint(n),label(n))).join('');
    const note=`Gray dates are past, days off or have no ${minutes}-minute opening.`;
    const shift=(n,icon,desc,stop)=>`<button type="button" class="sq" aria-label="${desc}" title="${desc}"
      data-act="proposalShift" data-id="${n}" ${stop?'disabled':''}>${ic(icon)}</button>`;
    modal(privateMode?'Proposed day':'Proposed day · Area '+state.active,`
      <section id="proposalCalendar" data-month="${month}" aria-label="Choose a proposed day">
        <div class="proposal-nav">
          ${shift(-1,'left','Previous month',month===minMonth)}
          <h3 aria-live="polite">${monthName.format(dateOf(month))}</h3>
          ${shift(1,'right','Next month',month===maxMonth)}
          ${btn('proposalToday','This month','','link')}
        </div>
        <p class="hint">Choose a date to propose it. ${note}</p>
        <div class="proposal-days">
          ${['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(name=>`<span aria-hidden="true">${name}</span>`).join('')}
          ${'<i aria-hidden="true"></i>'.repeat(offset)}
          ${items.map(i=>tile(i,selected,cursor,current)).join('')}
        </div>
        <div class="proposal-key">${dot('var(--off)','Unavailable')}${key}</div>
        <p class="proposal-detail" aria-live="polite"></p>
      </section>`,
      (selected?btn('proposalClear','Clear proposed day','x','link',selected,'Clear proposed day for '+pretty(selected,true)):'')+
      btn('close','Cancel','','ghost'));
    dialog.classList.add('proposal-dialog');
    const root=$('#proposalCalendar'),initial=root.querySelector('[tabindex="0"]');
    const update=button=>{root.querySelector('.proposal-detail').textContent=button.dataset.details};
    update(initial);
    root.onpointerover=e=>{
      const button=e.target.closest('[data-proposal-date]');
      if(button)update(button);
    };
    root.onfocusin=e=>{
      if(!e.target.dataset.proposalDate)return;
      root.querySelector('[tabindex="0"]').tabIndex=-1;
      e.target.tabIndex=0;
      update(e.target);
    };
    root.onkeydown=e=>{
      const d=e.target.dataset.proposalDate;
      if(!d||e.altKey||e.ctrlKey||e.metaKey)return;
      const wd=(dateOf(d).getDay()+6)%7;
      const step={ArrowLeft:-1,ArrowRight:1,ArrowDown:7,ArrowUp:-7,Home:-wd,End:6-wd}[e.key];
      const page=e.key==='PageUp'?-1:e.key==='PageDown'?1:0;
      if(step===undefined&&!page)return;
      e.preventDefault();
      const next=page?CalendarView.shift(d,'month',page):C.plus(d,step);
      if(!inRange(next))return;
      if(fits(next))root.querySelector('[data-proposal-date="'+next+'"]').focus();
      else show(Frequency.month(next),next);
    };
    const target=nav&&root.querySelector('[data-act=proposalShift][data-id="'+nav+'"]:enabled');
    (target||initial).focus({preventScroll:true});
  }
  const restore=()=>$('#app [data-act=proposalOpen]')?.focus({preventScroll:true});
  Object.assign(actions,{
    proposalOpen(){show(Planning.activeMonth())},
    proposalShift(n){
      const root=$('#proposalCalendar');
      if(root)show(Frequency.shift(root.dataset.month,Number(n)),'',n);
    },
    proposalToday(){show(Frequency.month(C.iso(new Date())))},
    proposalPick(d,el){
      if(!dialog.open||!el.closest('#proposalCalendar')||el.getAttribute('aria-disabled')==='true'||!inRange(d))return;
      const month=Frequency.month(d);
      // The user may have left the picker open past an opening or midnight.
      if(describe(d,new Date(),visitLength(month),CalendarPrivacy.enabled(state)).reason){
        show(month,d);return fail('That opening is no longer available. Choose another day.');
      }
      dismiss();actions.target(d);restore();
    },
    proposalClear(d){
      if(!C.validDate(d)||Planning.proposal(Frequency.month(d))!==d)return;
      if(Planning.clearProposal(Frequency.month(d))){
        if(dialog.open)dismiss();
        refresh('Proposed day cleared. Bookings unchanged.');restore();
      }
    }
  });
  return {trigger};
})();
