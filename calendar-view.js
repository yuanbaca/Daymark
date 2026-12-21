'use strict';
// Calendar is a view of the same local bookings and working hours as the planner.
// No appointments, notes or dates are retained in the view after a render.
const CalendarView=(()=>{
  const cal=typeof module!=='undefined'?require('./schedule'):Calendar;
  const labels={month:'Month',week:'Week',day:'Day'};
  const weekdays=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
  const stamp=d=>new Date(d+'T12:00:00');
  const fmt=(d,format)=>stamp(d).toLocaleDateString('en-US',format);
  const long=d=>fmt(d,{weekday:'long',month:'long',day:'numeric',year:'numeric'});
  const monday=d=>cal.plus(d,-((stamp(d).getDay()+6)%7));
  const month=d=>d.slice(0,7)+'-01';
  const last=d=>{const t=stamp(d);t.setMonth(t.getMonth()+1,0);return cal.iso(t)};
  const safe=d=>cal.validDate(d)&&d>='1001-01-01'&&d<='9998-12-31';
  let mode='month',preferredDay=0;

  function shift(date,view,amount,wanted=0){
    if(view!=='month')return cal.plus(date,(view==='week'?7:1)*amount);
    const t=stamp(month(date));
    t.setMonth(t.getMonth()+amount);
    const end=new Date(t.getFullYear(),t.getMonth()+1,0).getDate();
    t.setDate(Math.min(wanted||stamp(date).getDate(),end));
    return cal.iso(t);
  }
  function span(date,view){
    const first=view==='month'?month(date):view==='week'?monday(date):date;
    const end=view==='month'?last(date):view==='week'?cal.plus(first,6):date;
    const start=view==='month'?monday(first):first;
    const through=view==='month'?cal.plus(monday(end),6):end;
    const dates=[];
    for(let d=start;d<=through;d=cal.plus(d,1)) dates.push(d);
    return {first,end,dates};
  }
  function title({first,end}){
    if(mode==='month')return fmt(first,{month:'long',year:'numeric'});
    if(mode==='day')return long(first);
    const f=fmt(first,{day:'numeric',month:'short',year:first.slice(0,4)!==end.slice(0,4)?'numeric':undefined});
    const t=fmt(end,{day:'numeric',month:first.slice(0,7)!==end.slice(0,7)?'short':undefined,year:'numeric'});
    return first.slice(0,7)===end.slice(0,7)?f+'–'+Number(end.slice(8))+', '+end.slice(0,4):f+' – '+t;
  }
  // Attach the travel note to the second visit, even when a repeat becomes
  // the primary booking. Only minutes and fixed labels enter the view.
  function travelNotes(s,d,events){
    const notes=new Map();
    if(!s.travel?.length)return notes;
    const incoming=new Map(s.travel.filter(r=>r.date===d).map(r=>[r.to,r]));
    let previous;
    for(const {kind,v} of events){
      if(kind!=='visit')continue;
      const key=v.calendarUid||v.id,rule=incoming.get(key);
      if(previous&&rule?.from===previous){
        const {drive,extra,waive}=rule;
        const parts=[];
        if(Number.isInteger(drive)&&drive>0)parts.push(drive+' min drive');
        if(Number.isInteger(extra)&&extra>0)parts.push(extra+' min extra');
        let note=parts.join(' + ');
        if(waive===true)note=note?note+' · Usual gap waived':'No gap required';
        if(rule.review)note+=' · Check travel after location change';
        if(note)notes.set(v.id,note);
      }
      previous=key;
    }
    return notes;
  }
  // Give every view the same display fields. In privacy mode no free text,
  // location or area color reaches the grid, day rows or accessible labels.
  function entry({v,kind,start,end},privacy){
    const visit=kind==='visit';
    const item={id:v.id,date:v.date,time:v.time,kind,start,end,seen:visit&&v.seen===true,
      detail:visit?(v.seen?'✓ Seen · ':'')+Units.label(state,v):v.duration+' min',
      tint:visit?'var(--tone)':'var(--muted)'};
    if(privacy)return {...item,private:true,name:CalendarPrivacy.title(state,v)||(visit?'Visit':'Busy')};
    if(!visit)return {...item,name:v.label||'Busy'};
    const location=[v.meeting?.label,v.area?'Area '+Number(v.area):v.meeting?'':'Unassigned'].filter(Boolean).join(' · ');
    return {...item,name:v.name||v.address||'Visit',tint:color(v.area),
      area:location,clientId:v.ownerId||v.id,
      address:v.name&&v.address,phone:v.phone,located:M.isLocated(v)};
  }
  const describe=e=>[e.kind==='block'?'Edit block':'Edit visit',e.name,long(e.date),cal.range(e.start,e.end),
      e.area,e.detail,e.travel].filter(Boolean).join(' · ');
  function summary(d,now,privacy){
    const events=cal.day(state,d),entries=events.map(e=>entry(e,privacy));
    if(mode==='day'){
      const notes=travelNotes(state,d,events);
      for(const e of entries)if(e.kind==='visit')e.travel=notes.get(e.id);
    }
    const visits=entries.filter(e=>e.kind==='visit').length;
    const capacity=cal.count(state,d,now);
    const off=!cal.windows(state,d).length;
    const open=off?'Day off':d<today?'':capacity?capacity+' open':'Full';
    return {d,entries,visits,blocks:entries.length-visits,capacity,off,open,selected:d===day,current:d===today};
  }
  function controls(period,days){
    const totals=days.filter(s=>s.d>=period.first&&s.d<=period.end)
      .reduce((t,s)=>({visits:t.visits+s.visits,blocks:t.blocks+s.blocks,space:t.space+s.capacity}),{visits:0,blocks:0,space:0});
    const stats=[num(totals.visits,'visit'),num(totals.blocks,'block')];
    if(period.end>=today)stats.push(num(totals.space,'opening')+' at '+state.hours.duration+' min');
    const arrow=(n,word,icon)=>`<button type="button" class="sq" data-act="calStep" data-id="${n}" title="${word} ${mode}" aria-label="${word} ${mode}"
      ${safe(shift(day,mode,n,preferredDay))?'':'disabled'}>${ic(icon)}</button>`;
    return `<div class="between intro cal-heading">
      <div><h1 id="calTitle" aria-live="polite">${title(period)}</h1><p class="muted">${stats.join(' · ')}</p></div>
      <div class="row cal-tools">
        <div class="row cal-arrows">${arrow(-1,'Previous','left')}${btn('calToday','Today','','btn')}${arrow(1,'Next','right')}</div>
        <label class="btn calendar-btn cal-picker" title="Choose a date">${ic('calendar')}<span>${fmt(day,{month:'short',day:'numeric'})}</span>
          <input type="date" value="${day}" min="1001-01-01" max="9998-12-31" aria-label="Choose calendar date" data-date="view"></label>
        <div class="segments cal-modes" role="group" aria-label="Calendar view">${Object.entries(labels).map(([k,label])=>`<button type="button" data-act="calMode" data-id="${k}" class="${mode===k?'on':''}" aria-pressed="${mode===k}">${label}</button>`).join('')}</div>
        ${sq('hours','gear','Working hours')}
      </div>
    </div>`;
  }
  function dateButton(s,week){
    const marker=week?fmt(s.d,{weekday:'short'}):'';
    const status=[num(s.visits,'visit'),num(s.blocks,'block'),s.open].filter(Boolean).join(' · ');
    const title=(s.current?'Today · ':'')+long(s.d)+' · '+status;
    return `<button type="button" class="cal-date" data-act="calDay" data-id="${s.d}" aria-label="View ${title}" title="${title}" ${s.current?'aria-current="date"':''}>
      ${week?'<span>'+marker+'</span>':''}<b>${Number(s.d.slice(-2))}</b><small>${s.open}</small></button>`;
  }
  function eventButton(e,week=false){
    const {kind}=e,visit=kind==='visit';
    const time=week?cal.fmt(e.start):cal.fmt(e.start).replace(' AM','a').replace(' PM','p');
    const label=esc(describe(e));
    const name=e.private&&!week?e.name.replace(/^Visit /,''):e.name;
    return `<button type="button" class="cal-event cal-${kind}" data-act="${visit?'book':'block'}" data-id="${esc(e.id)}"
        style="--cal-color:${e.tint}" title="${label}" aria-label="${label}">
      <time datetime="${e.date}T${e.time}">${time}</time><b>${e.seen?'✓ ':''}${esc(name)}</b>
      ${week?`${e.private?'':'<small>'+(visit?esc(e.area):'Blocked')+'</small>'}<small>${esc(e.detail)}</small>`:''}
    </button>`;
  }
  function cell(s,week){
    const {d,entries}=s;
    const other=!week&&d.slice(0,7)!==day.slice(0,7);
    let body='';
    if(week){
      const windows=cal.slots(state,d);
      const items=[...entries,...windows].sort((a,b)=>a.start-b.start);
      body=items.map(e=>e.kind==='open'?opening(e,d,true):eventButton(e,true)).join('');
      if(!items.length)body='<div class="cal-week-empty">'+(s.off?'Day off':'No appointments')+'</div>';
    }else{
      body=entries.map(e=>eventButton(e)).join('');
    }
    return `<section aria-label="${long(d)}" data-cal-date="${d}" class="cal-cell${s.selected?' cal-selected':''}${s.current?' cal-current':''}${s.off?' cal-off':''}${other?' cal-other':''}">
      ${dateButton(s,week)}${body}
    </section>`;
  }
  function grid(days){
    const week=mode==='week';
    return `<div class="panel cal-grid cal-${mode}" style="--weeks:${days.length/7}">
      ${week?'':weekdays.map(n=>'<div class="cal-weekday" aria-hidden="true">'+n+'</div>').join('')}
      ${days.map(s=>cell(s,week)).join('')}
    </div>
    <div class="between cal-key"><span class="hint">${week?'Choose an opening to book or select an appointment to edit.':'Select a date for the day’s openings. Select a visit or block to edit it.'}</span>
        ${btn('calDay','View '+pretty(day),'right','link',day)}</div>`;
  }
  function opening(e,d,compact=false){
    const length=e.end-e.start,short=length<state.hours.duration;
    const range=cal.range(e.start,e.end);
    const label=(short?'Short opening':'Open')+' · '+length+' min';
    const title='Choose a client · '+long(d)+' · '+range+' · '+label;
    return `<button type="button" class="cal-free${short?' cal-short':''}" data-act="calSlot" data-id="${cal.clock(e.start)}" data-on="${d}" title="${title}" aria-label="${title}">
      <span><strong>${compact?cal.fmt(e.start):range}</strong><small>${label}</small></span>${ic('plus')}</button>`;
  }
  function appointmentRow(e){
    const visit=e.kind==='visit',name=esc(e.name),edit=visit?'book':'block';
    const content=e.private?btn(edit,'<b>'+name+'</b>'+ic('edit'),'','grow cal-private-edit',e.id,describe(e)):`
      <div class="grow namewrap">
        ${visit?btn('edit',name,'','cal-name',e.clientId,'Edit client · '+e.name):'<b>'+name+'</b>'}
        <p class="hint">${visit?esc(e.area)+(e.address?' · '+esc(e.address):''):'Blocked time'}</p>
        ${e.phone?Clients.phoneButton(get(e.clientId)):''}
      </div>
      <div class="row">${e.located?sq('maps','map','Show '+e.name+' on the offline map',e.id):''}
      ${sq(edit,'edit',describe(e),e.id)}</div>`;
    return `<article class="cal-entry" style="--cal-color:${e.tint}">
      <div class="cal-entry-time"><b>${cal.range(e.start,e.end)}</b><small>${esc(e.detail)}</small>
        ${e.travel?'<small class="cal-travel">'+esc(e.travel)+'</small>':''}</div>
      ${content}
    </article>`;
  }
  function daily(groups,s){
    const targets=groups.filter(a=>a.n&&state.targets[a.n]===day);
    const gaps=cal.slots(state,day);
    const past=day<today;
    return `<div class="dayview cal-day" data-cal-date="${day}">
      <section class="panel">
        <div class="between panelpad"><h2>Appointments</h2><div class="row">${past?'':btn('block','Block time','clock','btn')+btn('slot','Book visit','plus','solid')}</div></div>
        ${targets.length?`<div class="flow cal-targets"><small>Planned areas</small>${targets.map(a=>btn('area','Area '+a.n+' · '+esc(a.title),'pin','link',a.n)).join('')}</div>`:''}
        ${s.entries.map(appointmentRow).join('')||'<p class="nothing">No appointments or blocked time on this day.</p>'}
      </section>
      <aside class="panel">
        <div class="head-day"><div class="between"><h2>Availability</h2>${sq('hours','gear','Change working hours')}</div>
          <div class="hint">${cal.description(state,day)} · ${state.hours.gap} min default gap</div>
          <div class="hint">Adjust the gap between two visits when booking.</div></div>
        <div class="cal-gaps">${gaps.map(g=>opening(g,day)).join('')||
          '<p class="nothing">'+(past?'This day has passed.':s.off?'Day off. Set working hours to offer openings.':'No openings left on this day.')+'</p>'}</div>
      </aside>
    </div>`;
  }
  function reset(){mode='month';preferredDay=0}
  function privacyControl(enabled){
    const hint=enabled?'Calendar and schedule exports use codes. Opening an appointment can show client details.':
      'Use client codes in Calendar and schedule exports. Hide contact information and block labels.';
    return `<div class="cal-options">
      ${Units.monthPanel(state,day)}
      ${btn('mileage','Mileage','route','btn cal-mileage',day,'Estimate mileage for '+long(day))}
      <button class="btn cal-privacy" type="button" role="switch" aria-checked="${enabled}" data-act="calendarPrivacy" data-id="calendar"
        aria-label="Calendar privacy" aria-describedby="calPrivacyHint" title="${hint}">
        Calendar privacy <span aria-hidden="true">${enabled?'On':'Off'}</span>
      </button>
    </div>
    <p id="calPrivacyHint" class="hint" ${enabled?'':'hidden'}>${hint}</p>`;
  }
  function page(groups){
    if(!safe(day))day=cal.iso(new Date());
    const privacy=CalendarPrivacy.enabled(state);
    const now=new Date(),period=span(day,mode),days=period.dates.map(d=>summary(d,now,privacy));
    return `<section class="calendar-view${privacy?' cal-private':''}" aria-label="Calendar">${controls(period,days)}${privacyControl(privacy)}${mode==='day'?daily(privacy?[]:groups,days[0]):grid(days)}</section>`;
  }
  function open(next,date=day,step=false){
    if(!Object.hasOwn(labels,next)||!safe(date))return;
    if(!step)preferredDay=0;
    tab='schedule';day=date;mode=next;render();
  }
  if(typeof actions!=='undefined'){
    Object.assign(actions,{
      calMode:view=>open(view),
      calDay:date=>open('day',date),
      calToday:()=>open(mode,cal.iso(new Date())),
      calStep(n){
        if(mode==='month'&&!preferredDay)preferredDay=stamp(day).getDate();
        open(mode,shift(day,mode,Number(n),preferredDay),true);
      },
      calSlot(time,el){
        if(!safe(el.dataset.on))return;
        if(el.dataset.on!==day)open(mode,el.dataset.on);
        actions.slot(time);
      }
    });
    document.addEventListener('change',e=>{
      if(e.target.matches('.cal-picker input'))preferredDay=0;
    },true);
  }
  return {page,open,reset,span,shift,travelNotes,mode:()=>mode};
})();
if(typeof module!=='undefined')module.exports=CalendarView;
