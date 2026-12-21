'use strict';
// A plan lives on a contact, never on an appointment. Recompute progress
// from current bookings after an edit, cancellation, CSV refresh or undo.
const Frequency=(()=>{
  const lengths=typeof module!=='undefined'?require('./units.js'):Units;
  const cal=typeof module!=='undefined'?require('./schedule.js'):Calendar;
  const labels={'':'As needed',once:'Once a month',twice:'Twice a month',three:'Three times a month',weekly:'Weekly'};
  const targetCounts={once:1,twice:2,three:3};
  const kind=p=>p&&Object.hasOwn(labels,p.frequency)?p.frequency:'';
  const perWeek=p=>Number.isInteger(p?.weeklyCount)&&p.weeklyCount>0&&p.weeklyCount<=7?p.weeklyCount:1;
  const label=p=>kind(p)==='weekly'&&perWeek(p)>1?perWeek(p)+' per week':labels[kind(p)];
  const month=d=>(cal.validDate(d)?d:cal.iso(new Date())).slice(0,7)+'-01';
  function shift(date,n=0){
    const d=new Date(month(date)+'T12:00:00');
    d.setMonth(d.getMonth()+Number(n));
    return cal.iso(d);
  }
  const monday=date=>cal.plus(date,-((new Date(date+'T12:00:00').getDay()+6)%7));
  const later=(a,b)=>a>b?a:b;
  const earlier=(a,b)=>a<b?a:b;
  const difference=(a,b)=>Math.round((Date.parse(a)-Date.parse(b))/86400000);
  const startFor=(p,now)=>cal.validDate(p?.frequencyStart)?p.frequencyStart:month(cal.iso(now));
  const eventsFor=(s,p)=>[p,...(s.history||[]).filter(v=>v.ownerId===p.id)]
    .filter(v=>v.status==='booked'&&cal.validDate(v.date)).sort((a,b)=>a.date.localeCompare(b.date)||String(a.time).localeCompare(String(b.time)));

  // A weekly period is one Mon-Sun week, including when it spans two
  // months. Monthly plans reset on the first and count every appointment
  // unless a contact specifically requires separate weeks.
  function progress(s,p,date,now=new Date(),omit=''){
    const type=kind(p), weekly=type==='weekly', first=month(date), last=cal.plus(shift(first,1),-1);
    const today=cal.iso(now), start=startFor(p,now), begin=later(first,start);
    const weeklyCount=perWeek(p),differentWeeks=!weekly&&targetCounts[type]>1&&p?.differentWeeks===true;
    const result={type,weekly,weeklyCount,differentWeeks,first,last,start,begin,weeks:[],
      required:0,booked:0,seen:0,scheduled:0,unconfirmed:0,complete:false,missing:0,remaining:0,missed:0,extra:0};
    if(!type||start>last)return result;
    const events=eventsFor(s,p).filter(v=>v.id!==omit&&v.date>=start);
    for(let mon=monday(begin);mon<=last;mon=cal.plus(mon,7)){
      const from=later(mon,weekly?start:begin),sun=cal.plus(mon,6);
      const to=weekly?sun:earlier(last,sun);
      const appointments=events.filter(v=>v.date>=from&&v.date<=to);
      const credit=Math.min(appointments.length,weekly?weeklyCount:differentWeeks?1:Infinity);
      // Credit attended visits first, even if they were booked after another
      // appointment in a week with a limit.
      const seen=Math.min(credit,appointments.filter(v=>v.seen===true).length);
      const unconfirmed=appointments.filter(v=>v.seen!==true&&(
        v.date<today||v.date===today&&v.time&&cal.min(v.time)+v.duration<=now.getHours()*60+now.getMinutes()
      )).length;
      result.weeks.push({mon,from,to,appointments,credit,seen,unconfirmed,past:to<today});
    }
    const {weeks}=result;
    result.required=weekly?weeks.length*weeklyCount:targetCounts[type];
    result.booked=Math.min(result.required,weeks.reduce((n,w)=>n+w.credit,0));
    result.seen=Math.min(result.required,weeks.reduce((n,w)=>n+w.seen,0));
    result.scheduled=result.booked-result.seen;
    result.complete=result.required>0&&result.seen===result.required;
    result.unconfirmed=weeks.reduce((n,w)=>n+w.unconfirmed,0);
    result.missing=result.required-result.booked;
    for(const w of weeks)w.short=weekly?weeklyCount-w.credit:differentWeeks?Math.min(result.missing,1-w.credit):result.missing;
    result.remaining=Math.min(result.missing,weeks.reduce((n,w)=>n+(w.past?0:w.short),0));
    result.missed=result.missing-result.remaining;
    result.extra=weeks.reduce((n,w)=>n+w.appointments.length,0)-result.booked;
    return result;
  }

  // For a week or month, find the best set of separate days. The largest
  // search is 31 choose 3 for monthly plans. Prefer spreading visits across
  // weeks, then nearby visits and the area's proposed day. If multiple dates
  // must be in one week they still count unless that client requires spacing.
  function choose(r,weeks,count,target,scope){
    if(!count)return;
    const from=r.weekly?weeks[0].from:r.begin;
    const length=difference(r.weekly?weeks[0].to:r.last,from)+1;
    const fixed=weeks.flatMap(w=>w.appointments.slice(0,w.credit).map(v=>difference(v.date,from)));
    const occupied=new Set(weeks.filter(w=>w.credit).map(w=>w.mon));
    const groups=[];
    for(const w of weeks){
      const options=w.choices.filter(c=>!w.appointments.some(v=>v.date===c.date))
        .map(choice=>({choice,w,index:difference(choice.date,from)}));
      if(!options.length)continue;
      if(r.differentWeeks)groups.push(options);
      else for(const opt of options)groups.push([opt]);
    }
    count=Math.min(count,groups.length);
    if(!count)return;
    const size=fixed.length+count;
    const minimum=Math.min(8,Math.round(length/size*.9));
    let best=[],bestScore=Infinity;
    const picks=[];
    function search(start){
      if(picks.length===count){
        const dates=[...fixed,...picks.map(entry=>entry.index)].sort((a,b)=>a-b);
        let score=0;
        for(let i=0;i<size;i++){
          const ideal=size===1?0:(i+.5)*length/size-.5;
          if(!scope||size>1)score+=Math.abs(dates[i]-ideal);
          if(i){
            const separation=dates[i]-dates[i-1];
            score+=Math.max(0,minimum-separation)*3;
            if(separation===1)score+=8;
          }
        }
        const used=new Set(occupied);
        for(const {choice,w} of picks){
          if(!r.weekly&&used.has(w.mon))score+=300;
          used.add(w.mon);
          // Calendar's score already includes proximity, crowding, date
          // and client preferences. Avoid counting these factors twice.
          if(scope){score-=choice.score;continue}
          if(choice.date===target)score-=r.weekly&&size>1?1:9;
          if(choice.near)score-=r.weekly&&size>1?1:4;
          else if(choice.other)score+=1;
        }
        if(score<bestScore){best=picks.slice();bestScore=score}
        return;
      }
      for(let i=start;i<=groups.length-(count-picks.length);i++){
        for(const option of groups[i]){
          picks.push(option);search(i+1);picks.pop();
        }
      }
    }
    search(0);
    for(const {w,choice} of best)w.picks.push(choice);
    for(const w of weeks)w.picks.sort((a,b)=>a.date.localeCompare(b.date));
  }
  function plan(s,p,date,now=new Date(),scope){
    const r=progress(s,p,cal.validDate(scope?.month)?scope.month:date,now);
    const today=cal.iso(now),duration=lengths.duration(s,p);
    const chosen=cal.validDate(scope?.week)?monday(scope.week):'';
    r.requestedWeek=chosen;
    r.focusWeek='';
    r.fallback=false;
    for(const w of r.weeks){w.choices=[];w.picks=[]}
    const open=r.weeks.filter(w=>!w.past&&w.short&&w.mon>=chosen);
    if(r.remaining&&open.length){
      // Credit follows the full Monday-Sunday week. A new suggestion always
      // stays inside the selected month, including at either end.
      const from=later(later(open[0].from,today),r.first),end=earlier(open.at(-1).to,r.last);
      const target=s.targets?.[p.area]||'';
      const pattern=typeof Planning!=='undefined'&&Planning.pattern?Planning.pattern(s,p,r.first):undefined;
      // Ask for the rest of the month first so a covered or repeat-only
      // week can't hide the next eligible week from this client's plan.
      const monthScope=scope?{...scope,month:r.first,week:''}:undefined;
      const options=from>end?[]:cal.suggest(s,p.area,target,{
        now,from,limit:42,horizon:difference(end,from)+1,duration,scope:monthScope,pattern
      });
      for(const w of open)w.choices=options.filter(d=>d.date>=w.from&&d.date<=w.to&&d.times.length);
      if(chosen){
        const focus=open.find(w=>w.choices.some(c=>!w.appointments.some(v=>v.date===c.date)))||
          open.find(w=>w.choices.length);
        r.focusWeek=focus?.mon||'';
        r.fallback=!!focus&&focus.mon!==chosen;
        for(const w of open){
          if(w!==focus)w.choices=[];
          else if(r.fallback)for(const c of w.choices)c.fallback=true;
        }
      }
      if(r.weekly)for(const w of open)choose(r,[w],w.short,target,scope);
      else choose(r,r.weeks,r.remaining,target,scope);
    }
    const picks=r.weeks.flatMap(w=>w.picks);
    if(scope)picks.sort((a,b)=>b.score-a.score||a.date.localeCompare(b.date));
    r.suggestions=picks.map(c=>({
      date:c.date,time:c.times[0],duration,reason:'Plan pick · '+cal.reason(c),fallback:!!c.fallback
    }));
    r.noRoom=chosen?(picks.length?0:Math.min(1,r.remaining)):r.remaining-picks.length;
    return r;
  }
  function warning(s,v,date,now=new Date()){
    if(!v||!cal.validDate(date))return '';
    const p=s.visits.find(x=>x.id===(v.ownerId||v.id));
    if(!kind(p))return '';
    const r=progress(s,p,date,now,v.id);
    if(date<r.start)return 'This visit falls before tracking starts and won’t count toward the plan.';
    const week=r.weeks.find(w=>date>=w.from&&date<=w.to);
    if((r.weekly&&week?.credit>=r.weeklyCount)||(r.differentWeeks&&week?.credit))
      return 'Already booked this week. An extra visit won’t count toward another week.';
    if(!r.missing)return r.complete?'This month’s target is already met. This would be an extra visit.':
      'This month’s target is already scheduled. This would be an extra visit.';
    return '';
  }

  // Compact form shared by contact intake, editing and the plan itself.
  function fields(p={}){
    const start=startFor(p,new Date());
    return `<div class="frequency-fields">
      <div class="row"><label class="field">Visit frequency<select id="frequency">
      ${Object.entries(labels).map(([k,label])=>`<option value="${k}" ${kind(p)===k?'selected':''}>${label}</option>`).join('')}</select></label>
      ${field('Track from','frequencyStart',start,'date','min="1900-01-01" max="9998-12-31"')}</div>
      <label class="field frequency-count">Visits per week<select id="weeklyCount">
        ${Array.from({length:7},(_,i)=>`<option value="${i+1}" ${perWeek(p)===i+1?'selected':''}>${i+1}</option>`).join('')}
      </select><small>Each Monday–Sunday week has its own target.</small></label>
      <label class="check frequency-spacing"><input type="checkbox" id="differentWeeks" ${p?.differentWeeks===true?'checked':''}>
        Require different weeks (count only one visit per Monday–Sunday week within the month)</label>
      <small class="frequency-help">Every booking counts by default, including visits in the same week.</small>
    </div>`;
  }
  function readFields(){
    const frequency=kind({frequency:val('frequency')});
    if(!frequency)return {frequency:'',frequencyStart:'',weeklyCount:1,differentWeeks:false};
    const start=val('frequencyStart')||month(cal.iso(new Date()));
    if(!$('#frequencyStart').validity.valid||!cal.validDate(start)||start<'1900-01-01'||start>'9998-12-31')
      throw Error('Choose a valid date to start tracking.');
    const weeklyCount=frequency==='weekly'?perWeek({weeklyCount:Number(val('weeklyCount'))}):1;
    const differentWeeks=targetCounts[frequency]>1&&$('#differentWeeks').checked;
    return {frequency,frequencyStart:start,weeklyCount,differentWeeks};
  }
  function monthLabel(date,short=false){
    return dateOf(month(date)).toLocaleDateString('en-US',{month:short?'short':'long',year:short?undefined:'numeric'});
  }
  function range(from,to){
    const f=d=>dateOf(d).toLocaleDateString('en-US',{month:'short',day:'numeric'});
    return f(from)+(from===to?'':'–'+(from.slice(0,7)===to.slice(0,7)?Number(to.slice(8)):f(to)));
  }
  function navigation(date,action,id=''){
    const value=month(date);
    const source=`data-act="${action}" data-id="${esc(id)}"`;
    const step=(n,label)=>`<button type="button" class="sq" ${source} data-period="${shift(value,n)}" ${value.slice(0,4)===(n<0?'1900':'9998')?'disabled':''} title="${label} month" aria-label="${label} month">${ic(n<0?'left':'right')}</button>`;
    return `<div class="frequency-nav">${step(-1,'Previous')}<button type="button" ${source} data-period="${month(cal.iso(new Date()))}" title="Go to current month">${monthLabel(value)}</button>${step(1,'Next')}</div>`;
  }
  const current=(id)=>state.visits.find(v=>v.id===id);
  function badge(p,date,precomputed=null){
    const r=precomputed||progress(state,p,date);
    const detail=r.type?label(p):'Set frequency';
    const status=r.complete?'is-met':r.missing?'is-due':r.required?'is-planned':'';
    const main=r.required?monthLabel(r.first,true)+' · '+r.seen+'/'+r.required+' seen':
      r.type?'Starts '+range(r.start,r.start):detail;
    const counts=r.required?r.scheduled+' scheduled · '+r.missing+' missing':'';
    const hint=r.unconfirmed?' Review attendance for '+num(r.unconfirmed,'past visit')+'.':'';
    return `<button type="button" class="frequency-badge ${status}" data-act="frequencyOpen"
      data-id="${esc(p.id)}" data-period="${r.first}" title="${esc(detail)}. ${main}. ${counts}${hint}">
      ${ic(r.complete?'check':'calendar')}<span>${main}${counts?' <small>'+counts+'</small>':''}</span></button>`;
  }
  function overview(list,date){
    const first=month(date);
    const plans=list.filter(kind).map(p=>progress(state,p,first));
    const missing=plans.reduce((n,r)=>n+r.missing,0);
    const active=plans.filter(r=>r.required);
    const status=active.length?monthLabel(first,true)+' · '+active.filter(r=>r.complete).length+'/'+active.length+
      ' complete · '+num(missing,'visit')+' missing':plans.length?'View plans for '+monthLabel(first,true):'Set visit frequency';
    return `<button class="frequency-overview link" type="button" data-act="frequencyArea" data-id="${list[0]?.area||0}" data-period="${first}" data-missing="${missing}">${ic('calendar')}${status}${ic('right')}</button>`;
  }
  function configure(id,period){
    const p=current(id);
    if(!p)return;
    modal('Visit frequency',`<div class="namewrap"><h3>${esc(p.name||p.address)}</h3>${p.name?'<p class="hint">'+esc(p.address)+'</p>':''}</div>
      ${fields(p)}<p class="hint">Changing the plan recalculates progress and keeps existing appointments. Choose As needed to turn tracking off.</p>`,
      btn('close','Cancel','','ghost')+`<button type="button" class="solid" data-act="frequencySave" data-id="${esc(id)}" data-period="${period}">Save plan</button>`);
    $('#frequency').focus();
  }
  function bookButton(p,r,choice,time,primary){
    const label=dateOf(choice.date).toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'})+' · '+cal.fmt(time);
    return `<button type="button" class="btn ${primary?'client-quick':'frequency-alt'}" data-act="frequencyBook"
      data-id="${esc(p.id)}" data-period="${r.first}" data-when="${choice.date}" data-time="${time}" data-length="${lengths.duration(state,p)}"
      aria-label="Book ${label}" title="Book a ${lengths.duration(state,p)}-minute visit">${primary?ic('plus')+label:cal.fmt(time)}</button>`;
  }
  // Picks cover separate missing visits. Compare their replacements only
  // within this week. A return on a booked day is always an explicit choice.
  function alternatives(w){
    const booked=new Set(w.appointments.map(v=>v.date));
    const otherDays=w.choices.filter(c=>!booked.has(c.date)&&!w.picks.includes(c));
    return [
      ...w.picks.filter(c=>c.times.length>1).map(c=>({c,times:c.times.slice(1),tier:'Plan day',reason:'Another time'})),
      ...otherDays.map((c,index)=>({c,times:c.times,tier:cal.tier(index),reason:cal.reason(c)})),
      ...w.choices.filter(c=>booked.has(c.date)).map(c=>({c,times:c.times,tier:'Repeat visit',reason:'Already seeing this client'}))
    ];
  }
  function weekRow(p,r,w){
    const filled=w.appointments.length, primary=w.picks.length;
    const inScope=!r.requestedWeek||w.mon===(r.focusWeek||r.requestedWeek);
    const status=r.weekly?w.seen+'/'+r.weeklyCount+' seen'+(w.credit>w.seen?' · '+(w.credit-w.seen)+' scheduled':'')+
      (w.past&&w.short?' · '+w.short+' missed':''):filled?num(filled,'booking'):!r.missing?'':w.past?'Past':
      !inScope?w.mon===r.requestedWeek?'Selected week':'':primary?'Suggested':w.choices.length?'Alternative':'No opening';
    const label=`<div class="frequency-window"><b>${range(w.from,w.to)}</b><small class="${filled||primary?'frequency-good':w.past&&r.weekly?'frequency-bad':''}">${status}</small></div>`;
    let body='';
    if(filled){
      body=w.appointments.map(v=>btn('book',(v.seen===true?'Seen · ':'Scheduled · ')+pretty(v.date)+' · '+
        cal.fmt(v.time),'edit','link',v.id)).join('');
    }
    if(w.short&&!w.past&&w.choices.length){
      const dates=alternatives(w);
      body+=w.picks.map(c=>`<div class="frequency-pick">
        <span class="day-rank">Plan pick</span>${bookButton(p,r,c,c.times[0],true)}<small>${cal.reason(c)}</small></div>`).join('');
      if(dates.length)body+=`<details><summary>${primary?'Other times':'See openings'}</summary>
          <p class="hint">Other days are ranked within this week by available time, client preferences and nearby visits. Same-day repeats appear last.</p>
          <div class="frequency-times">${dates.map(({c,times,tier,reason})=>`<div class="between">
          <div class="small"><span class="day-rank">${tier}</span><b>${pretty(c.date)}</b><small>${reason}</small></div>
          <div class="flow">${times.slice().sort().map(time=>bookButton(p,r,c,time,false)).join('')}</div></div>`).join('')}</div></details>`;
    }else if(w.short&&!w.past&&inScope)body+='<small>No time fits the visit and buffer.</small>';
    return `<div class="frequency-week">${label}<div class="frequency-slots">${body}</div>
      ${btn('frequencyWeek','Week','right','link',w.from,'View schedule for the week of '+pretty(w.mon))}</div>`;
  }
  function dashboard(id,date){
    const p=current(id);if(!p)return;
    const period=month(date);
    if(!kind(p))return configure(id,period);
    const scope=typeof Planning!=='undefined'&&Planning.scopeFor?Planning.scopeFor(period,p.area):undefined;
    const r=plan(state,p,period,new Date(),scope);
    const headline=!r.required?'Tracking starts '+pretty(r.start):
      r.complete?'✓ '+r.seen+' of '+r.required+' seen':
      !r.missing?r.booked+' of '+r.required+' booked':r.booked+' of '+r.required+' covered';
    const statuses=[];
    if(r.unconfirmed)statuses.push('Review '+num(r.unconfirmed,'past appointment')+' and mark each as seen, canceled or a no-show');
    if(r.missed)statuses.push(r.weekly||r.last<cal.iso(new Date())?num(r.missed,'visit')+' missed':r.missed+' can no longer fit in separate weeks');
    if(r.noRoom)statuses.push(r.requestedWeek?'No separate day fits a missing visit from this week through the end of '+monthLabel(period):
      'No separate open day for '+num(r.noRoom,'visit')+' at your current hours and length');
    if(r.extra)statuses.push(num(r.extra,'extra appointment')+(r.extra>1?' don’t':' doesn’t')+' increase coverage');
    const focus=r.weeks.find(w=>w.mon===r.focusWeek);
    const weekHint=focus?`<p class="hint">${r.fallback?'No additional visit fits the selected week. The next eligible week is':'Showing openings for'}
      <b>${range(later(focus.from,r.first),earlier(focus.to,r.last))}</b>. Choose the full month in the planner to see all weeks.</p>`:'';
    const recent=Clients.recent();
    const relevant=recent?.client===p.id&&r.weeks.some(w=>w.from<=recent.date&&w.to>=recent.date);
    const banner=relevant?`<div class="between infobox"><b>Booked ${pretty(recent.date)} at ${cal.fmt(recent.time)}</b><button type="button" data-act="frequencyUndo" class="btn" data-id="${esc(id)}" data-period="${period}">Undo</button></div>`:'';
    const rows=r.weeks.filter(w=>!r.requestedWeek||!r.focusWeek||w.mon===r.requestedWeek||
      w.mon===r.focusWeek||w.appointments.length).map(w=>weekRow(p,r,w)).join('');
    modal('Visit plan',`<div class="between"><div class="namewrap"><h3>${esc(p.name||p.address)}</h3><small>${p.name?esc(p.address)+' · ':''}${label(p)}</small></div>
      <button type="button" class="btn" data-act="frequencyEdit" data-id="${esc(id)}" data-period="${period}">${ic('gear')}Change frequency</button></div>
      <div class="frequency-progress between">
        <div><b class="${r.complete?'frequency-complete':''}">${headline}</b>${r.required?
          `<small>${r.seen} seen · ${r.scheduled} scheduled · ${r.missing} missing</small>`:''}</div>
        ${navigation(period,'frequencyOpen',id)}</div>
      ${banner}${statuses.length?'<div class="warning">'+statuses.join('. ')+'.</div>':''}
      ${weekHint}
      ${r.weeks.some(w=>w.choices.length)?`<p class="hint">${r.suggestions.length?'Each plan pick covers one missing visit. We balance spacing, client preferences and visits in the same area. ':''}<b>Choose a time to book ${lengths.preferred(state,p)} right away.</b></p>`:''}
      ${rows?`<div class="frequency-list">${rows}</div>`:`<button class="btn" data-act="frequencyOpen" data-id="${esc(id)}" data-period="${month(r.start)}">Go to ${monthLabel(r.start)}</button>`}
      <p class="hint">${r.weekly?'Each Monday–Sunday week has its own target. A week crossing months shares one target across both views.':r.differentWeeks?'Each month starts fresh. Only one booking per Monday–Sunday week counts within the month.':'Every visit counts toward this month, even when several fall in the same week.'}
      Mark visits seen to earn the monthly checkmark. Canceled visits and no-shows do not count.</p>`,
      btn('hours','Working hours','clock','ghost')+`<button type="button" data-act="planBookMonth" class="btn"
        data-id="${esc(id)}" data-period="${period}">${ic('plus')}Choose any time</button>`+btn('close','Done','check','solid'),true);
  }
  if(typeof document!=='undefined'){
    Object.assign(actions,{
      frequencyOpen:(id,el)=>dashboard(id,el.dataset.period),
      frequencyEdit:(id,el)=>configure(id,el.dataset.period),
      frequencyWeek(date){dismiss();CalendarView.open('week',date)},
      frequencySave(id,el){
        const p=current(id);if(!p)return;
        const values=readFields();
        const period=later(el.dataset.period,month(values.frequencyStart));
        Object.assign(p,values);
        dismiss();refresh(values.frequency?'Visit plan saved':'Tracking off. Bookings kept.');
        if(values.frequency)dashboard(id,period);
      },
      frequencyBook(id,el){
        const p=current(id);if(!p||!el.isConnected||el.disabled)return;
        if(Clients.quickVisit(id,el))dashboard(id,el.dataset.period);
      },
      frequencyUndo(id,el){
        if(Clients.recent()?.client!==id)return fail('That booking has changed. Review the schedule.');
        actions.clientUndo();dashboard(id,el.dataset.period);
      }
    });
  }
  return {labels,label,kind,month,shift,monday,progress,plan,alternatives,warning,fields,readFields,badge,overview,navigation,dashboard};
})();
if(typeof module!=='undefined')module.exports=Frequency;
