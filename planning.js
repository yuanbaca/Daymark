'use strict';
// The month is a hard boundary for recommendations. Only a date the user
// deliberately picks is a strong preference, and only for that area.
const Planning=(()=>{
  const month=Frequency.month, monday=Frequency.monday, shift=Frequency.shift;
  const same=(d,m)=>C.validDate(d)&&month(d)===m;
  const weekStart=(d,m)=>monday(d)<m?m:monday(d);
  const title=m=>dateOf(m).toLocaleDateString('en-US',{month:'long',year:'numeric'});
  const short=d=>dateOf(d).toLocaleDateString('en-US',{month:'short',day:'numeric'});
  const activeMonth=()=>month(state.planning?.month||day);
  function scopeFor(period,area=state.active){
    const m=month(period),cfg=state.planning;
    const week=cfg?.month===m&&same(cfg.week,m)?weekStart(cfg.week,m):'';
    const direct=cfg?.month===m&&cfg.area===area&&same(cfg.direct,m)&&(!week||monday(cfg.direct)===monday(week))?cfg.direct:'';
    return {month:m,week,direct};
  }
  function range(m,w){
    const end=addDays(shift(m,1),-1),until=addDays(monday(w),6),last=until>end?end:until;
    return short(w)+(last===w?'':' – '+short(last));
  }
  function fallback(d){
    return 'Showing '+range(month(d),weekStart(d,month(d)))+', the next week with a suitable opening.';
  }
  function empty(scope){
    return 'No other openings '+(scope.week?'from '+short(scope.week)+' through the end of ':'in ')+title(scope.month)+'. Choose a different week or month, or check working hours.';
  }
  function first(scope){
    const start=scope.week||scope.month;
    if(same(today,scope.month)&&(!scope.week||monday(today)===monday(scope.week)))return today;
    return C.suggest(state,state.active,'',{scope,limit:1})[0]?.date||start;
  }
  // Browsing a proposal never switches the active planning month. A month
  // may have a saved date outside the current week, or in the archive.
  function proposal(m=activeMonth(),area=state.active){
    const current=state.targets[area],saved=state.planning?.targets?.[m]?.[area];
    return same(current,m)?current:same(saved,m)?saved:'';
  }
  function clearProposal(m=activeMonth(),area=state.active){
    const date=proposal(m,area);
    if(!area||!date)return false;
    const cfg=state.planning??{month:activeMonth(),week:'',direct:'',focus:day,targets:{}};
    state.planning=cfg;
    if(state.targets[area]===date)delete state.targets[area];
    const saved=cfg.targets?.[m];
    if(saved){
      delete saved[area];
      if(!Object.keys(saved).length)delete cfg.targets[m];
    }
    if(cfg.area===area&&cfg.direct===date)cfg.direct='';
    // Keep the user's explicit blank when a later booking would otherwise
    // fill the date automatically. Archive only month and area, no day.
    const cleared=(cfg.cleared??={})[m]??=[];
    if(!cleared.includes(area))cleared.push(area);
    return true;
  }
  function target(n){
    const {month:m,week:w}=scopeFor(activeMonth(),n),d=state.targets[n];
    return same(d,m)&&(!w||monday(w)===monday(d))?d:'';
  }
  function chosen(){
    const m=activeMonth(),scope=scopeFor(m);
    const focus=state.planning?.focus||day;
    return scope.direct||target(state.active)||(same(focus,m)&&(!scope.week||monday(focus)===monday(scope.week))?focus:first(scope));
  }
  function selectMonth(date){
    if(!C.validDate(date))return;
    const m=month(date),prev=state.planning;
    if(prev?.month!==m){
      const targets=prev?.targets||{};
      if(prev?.month)delete targets[prev.month];
      for(const [n,d] of Object.entries(state.targets)){
        if(C.validDate(d))(targets[month(d)]??={})[n]=d;
      }
      state.targets=targets[m]||{};
      delete targets[m];
      state.planning={month:m,week:'',direct:'',focus:'',targets,...(prev?.cleared?{cleared:prev.cleared}:{})};
      day=state.planning.focus=first(scopeFor(m));
      filter='all';
    }else day=chosen();
    Clients.setMonth?.(m);
  }
  function chooseWeek(w){
    const m=activeMonth();
    if(w&&!same(w,m))return;
    selectMonth(m);
    const cfg=state.planning;
    cfg.week=w?weekStart(w,m):'';
    cfg.direct='';
    const scope=scopeFor(m),top=C.suggest(state,state.active,target(state.active),{scope,limit:1})[0];
    day=cfg.focus=top&&!top.fallback?top.date:scope.week||first(scope);
    filter='all';refresh();
  }
  function focusDate(d,area=state.active,propose=false){
    if(!C.validDate(d))return;
    selectMonth(d);
    const cfg=state.planning;
    if(cfg.week)cfg.week=weekStart(d,cfg.month);
    cfg.area=area;cfg.direct=d;cfg.focus=day=d;
    if(propose&&area){
      state.targets[area]=d;
      if(cfg.cleared?.[cfg.month]){
        cfg.cleared[cfg.month]=cfg.cleared[cfg.month].filter(n=>n!==area);
        if(!cfg.cleared[cfg.month].length)delete cfg.cleared[cfg.month];
        if(!Object.keys(cfg.cleared).length)delete cfg.cleared;
      }
    }
  }
  function booked(date,area){
    selectMonth(date);
    const cfg=state.planning;
    if(cfg.week)cfg.week=weekStart(date,cfg.month);
    if(area&&!target(area)&&!cfg.cleared?.[cfg.month]?.includes(area))state.targets[area]=date;
    if(cfg.direct!==date)cfg.direct='';
    day=cfg.focus=date;
  }
  function toolbar(){
    const m=activeMonth(),scope=scopeFor(m),options=[];
    for(let w=m;w<shift(m,1);w=addDays(monday(w),7)){
      options.push(`<option value="${w}" ${scope.week===w?'selected':''}>${range(m,w)}</option>`);
    }
    const hint=scope.direct?'Trying '+pretty(scope.direct)+' first.':scope.week?'If this week is full, we’ll try the next available week in '+title(m)+'.':'Suggestions stay in '+title(m)+'. Choose a week to narrow the list.';
    return `<section class="planning-bar panel" aria-label="Planning dates">
      <div class="planning-period"><label class="eyebrow" for="planningMonth">Plan for</label>
        <div class="row">${sq('planShift','left','Previous month',-1)}<input type="month" id="planningMonth" value="${m.slice(0,7)}" min="1900-01" max="9998-12">${sq('planShift','right','Next month',1)}</div></div>
      <label class="planning-period"><span class="eyebrow">Week</span><select id="planningWeek"><option value="">Whole month</option>${options.join('')}</select></label>
      <div class="grow plan-explain"><span class="hint">${hint}</span>${scope.direct?btn('planClearDay','Clear day choice','','link'):''}</div>
      ${btn('planCurrent','This month','calendar','link')}</section>`;
  }
  function pattern(s,p,date,omitId=''){
    return p?VisitPreference.pattern(s,p,date,omitId):undefined;
  }
  const pending=(s,p,d)=>(s.outcomes||[]).filter(o=>o.pending&&o.ownerId===p.id&&same(o.date,month(d)));
  function info(s,p,d){
    const m=month(d),r=Frequency.progress(s,p,m),dates=Clients.dates(p,s).filter(v=>same(v.date,m));
    const missing=pending(s,p,d);
    const status=r.complete?'seen':missing.length?'rebook':p.status==='pass'?'pass':
      r.type?r.required?(r.missing?'todo':'booked'):'inactive':
      dates.length?'booked':p.status==='later'?'later':'todo';
    return {r,dates,status,missing};
  }
  function eligible(r,date){
    return !r?.type||date>=r.start&&r.weeks.some(w=>w.from<=date&&date<=w.to&&w.short>0);
  }
  function needs(s,p,d){
    const {status,r}=info(s,p,d);
    return ['rebook','later'].includes(status)||status==='todo'&&(!r.type||r.remaining>0);
  }
  function row(p){
    const {dates,status,missing,r}=info(state,p,day);
    const next=dates.find(v=>v.date===day)||dates.find(v=>!v.seen&&v.date>=today)||dates.at(-1);
    const date=next?(next.seen?'✓ ':'')+pretty(next.date)+' · '+C.fmt(next.time)+(dates.length>1?' +'+(dates.length-1):''):'';
    const statusText={booked:r.unconfirmed?'Confirm visit':'Scheduled',seen:'✓ Seen',rebook:'Needs rebooking',todo:'To book',inactive:'Starts later',later:'Call later',pass:'Skipped'};
    const label=p.status==='booked'||['rebook','inactive'].includes(status)?
      `<span class="status ${status}">${statusText[status]}</span>`:
      `<label class="status ${p.status}">${M.statuses[p.status]} ${ic('down')}<select aria-label="Call status for ${esc(p.name||p.address)}" data-status="${p.id}">${statusOptions(p.status)}</select></label>`;
    const action=status==='rebook'?btn('bookReplacement','Rebook','','btn',missing[0].uid):
      p.status==='booked'?sq('clientBook','plus','Book another visit',p.id):sq('book','calendar','Book a visit',p.id);
    return `<div class="appt">${label}${date?'<small>'+date+'</small>':''}${btn('clientHistory','History','','minilink',p.id,'Appointment history and changes')}
      ${btn('visitPreferences','Preferences','','minilink',p.id)}</div>${action}`;
  }
  function filters(list){
    const counts={all:list.length,todo:0,booked:0,seen:0};
    for(const p of list){
      const k=category(p);if(k in counts)counts[k]++;
    }
    return `<div class="tabs filter">${Object.entries({all:'All',todo:'To book',booked:'Scheduled',seen:'Seen'}).map(([k,label])=>btn('filter',label+' <span>'+counts[k]+'</span>','',filter===k?'on':'',k)).join('')}</div>`;
  }
  function category(p){
    const {status}=info(state,p,day);
    return ['later','rebook'].includes(status)?'todo':status;
  }
  function open(p,d,uid='',week=''){
    selectMonth(d);
    Object.assign(state.planning,{week,direct:''});
    day=state.planning.focus=week||first(scopeFor(d,p.area));
    dismiss();render();
    Clients.book(p.id,'',uid,true);
  }
  function next(p,v){
    let m=month(v.date);
    if(m<month(today))m=month(today);
    const r=Frequency.progress(state,p,m);
    if((!r.type&&m===month(v.date))||(r.type&&!r.remaining))m=shift(m,1);
    let w='';
    if(r.weekly&&r.remaining){
      const open=r.weeks.find(x=>x.short&&!x.past&&x.mon>=monday(v.date));
      if(open)w=weekStart(open.from<m?m:open.from,m);
      else m=shift(m,1);
    }
    open(p,m,'',w);
  }
  function replace(p,oldDate,uid){
    const m=month(oldDate<today?today:oldDate);
    open(p,m,uid,scopeFor(m).week);
  }
  function changeMonth(date){
    if(!C.validDate(date)||date<'1900-01-01'||date>'9998-12-31')return render();
    selectMonth(date);refresh();
  }
  Object.assign(actions,{
    planShift:n=>changeMonth(shift(activeMonth(),n)),planCurrent:()=>changeMonth(today),
    planClearDay(){const s=scopeFor(activeMonth());if(s.direct&&s.direct===target(state.active))clearProposal();chooseWeek(s.week)},
    planBookMonth(id,el){const p=get(id);if(p)open(p,el.dataset.period||day,'',scopeFor(el.dataset.period||day).week)},
    target(d){if(!state.active)return;focusDate(d,state.active,true);refresh('Proposed day updated. Bookings unchanged.')},
    viewDate(d){if(tab!=='plan'){day=d;render();return}focusDate(d);refresh()},
    step:n=>actions.viewDate(addDays(day,n)),today:()=>actions.viewDate(today),
    returnDay(){actions.viewDate(target(state.active)||chosen())}
  });
  document.addEventListener('change',e=>{
    if(e.target.id==='planningMonth')changeMonth(e.target.value+'-01');
    if(e.target.id==='planningWeek')chooseWeek(e.target.value);
  });
  return {selectMonth,scopeFor,chosen,booked,target,activeMonth,proposal,clearProposal,toolbar,pattern,pending,eligible,needs,info,category,row,filters,next,replace,fallback,empty};
})();