'use strict';
// Preferences affect ranked suggestions only. Derive past patterns on demand
// so cancellations, corrections and removals take effect immediately.
const VisitPreference=(()=>{
  const cal=typeof module!=='undefined'?require('./schedule'):Calendar;
  const days=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  const modes={auto:'Learn from visit history',monthly:'Same date and time each month',manual:'Choose a weekday or time',off:'No preference'};
  const timeOk=t=>typeof t==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t);
  const dayOk=n=>Number.isInteger(n)&&n>=0&&n<=6;
  function firstOf(date){
    const value=/^\d{4}-\d\d$/.test(date)?date+'-01':date;
    return (cal.validDate(value)?value:cal.iso(new Date())).slice(0,7)+'-01';
  }
  function owner(s,p){
    return p?.ownerId?s.visits.find(v=>v.id===p.ownerId):p;
  }
  function settings(pref){
    const mode=Object.hasOwn(modes,pref?.mode)?pref.mode:'auto';
    if(mode!=='manual')return {mode};
    return {mode,weekday:dayOk(pref.weekday)?pref.weekday:null,time:timeOk(pref.time)?pref.time:''};
  }
  // Keep the same day number when possible. A visit on the 31st points to
  // the end of February without rolling the requested date into March.
  function sameDate(first,date){
    const year=+first.slice(0,4),month=+first.slice(5,7);
    const end=new Date(year,month,0,12).getDate();
    return first.slice(0,8)+String(Math.min(end,+date.slice(8))).padStart(2,'0');
  }
  function recent(s,p,first,omitId){
    if(!p?.id)return [];
    return [p,...(s.history||[]).filter(v=>v.ownerId===p.id)]
      .filter(v=>v.status==='booked'&&cal.validDate(v.date)&&timeOk(v.time)&&
        (v.date<first||(v.seen===true&&v.date.slice(0,7)===first.slice(0,7)))&&
        (!omitId||v.id!==omitId&&v.calendarUid!==omitId))
      .sort((a,b)=>(b.date+b.time).localeCompare(a.date+a.time));
  }
  // A completed visit carries more weight than a reservation. Require a
  // majority on at least two distinct days before inferring a weekday.
  function strongest(visits,key){
    const groups=new Map();
    let total=0;
    for(const visit of visits){
      const val=key(visit),weight=visit.seen===true?3:1;
      if(!groups.has(val))groups.set(val,{val,weight:0,dates:new Set()});
      const group=groups.get(val);
      group.weight+=weight;group.dates.add(visit.date);total+=weight;
    }
    return [...groups.values()].find(g=>g.weight>total/2);
  }
  function infer(s,p,first,omitId,pref){
    const empty={weekday:null,time:'',anniversary:'',explicit:false};
    if(pref.mode==='off')return empty;
    if(pref.mode==='manual')return {...empty,weekday:pref.weekday,time:pref.time,explicit:true};
    const history=recent(s,p,first,omitId);
    if(pref.mode==='monthly'){
      const last=history.find(v=>v.date<first);
      return last?{...empty,anniversary:sameDate(first,last.date),time:last.time,explicit:true}:empty;
    }
    const visits=history.slice(0,12);
    if(!visits.length)return empty;
    const weekdayOf=v=>new Date(v.date+'T12:00:00').getDay();
    const dayGroup=strongest(visits,weekdayOf);
    if(dayGroup&&(dayGroup.dates.size>=2||p.frequency==='weekly')){
      const sameDay=visits.filter(v=>weekdayOf(v)===dayGroup.val);
      const time=strongest(sameDay,v=>v.time)?.val||'';
      return {...empty,weekday:dayGroup.val,time};
    }
    // The last visit is useful even before a pattern emerges. Keep its
    // date and time together instead of pairing unrelated observations.
    const latest=visits[0];
    if(latest.date<first&&!['twice','three','weekly'].includes(p.frequency))
      return {...empty,anniversary:sameDate(first,latest.date),time:latest.time};
    return {...empty,time:strongest(visits,v=>v.time)?.val||''};
  }
  function pattern(s,client,date,omitId=''){
    const p=owner(s,client);
    return infer(s,p,firstOf(date),omitId,settings(p?.visitPreference));
  }
  function describe(match,pref){
    const {weekday,time,anniversary,explicit}=match;
    const clock=time?cal.fmt(time):'';
    if(weekday!==null){
      const name=explicit?days[weekday]+'s':'Usual '+days[weekday];
      return name+(clock?' at '+clock:'');
    }
    if(anniversary){
      const date=new Date(anniversary+'T12:00:00');
      const label=date.toLocaleDateString('en-US',{month:'short',day:'numeric'});
      return (pref.mode==='monthly'?'Monthly':'From history')+' · '+label+(clock?' at '+clock:'');
    }
    if(clock)return (explicit?'Preferred ':'Usual ')+clock;
    if(pref.mode==='off')return 'No preference';
    if(pref.mode==='monthly')return 'Same time next month';
    return 'Learn from history';
  }
  function caption(s,client,date,omitId=''){
    const p=owner(s,client),pref=settings(p?.visitPreference);
    return describe(infer(s,p,firstOf(date),omitId,pref),pref);
  }
  function read(){
    const mode=val('preferenceMode'),weekday=val('preferenceWeekday');
    const pref=settings({mode,weekday:weekday===''?null:Number(weekday),time:val('preferenceTime')});
    if(mode==='manual'){
      if(!$('#preferenceTime').validity.valid)throw Error('Enter a complete time or clear the time field.');
      if(pref.weekday===null&&!pref.time)throw Error('Choose a weekday, a time or both.');
    }
    return pref;
  }
  function open(id,period=day){
    const p=state.visits.find(v=>v.id===id);
    if(!p)return fail('This client is no longer available.');
    const first=firstOf(period),pref=settings(p.visitPreference);
    const monthLabel=new Date(first+'T12:00:00').toLocaleDateString('en-US',{month:'long',year:'numeric'});
    const name=CalendarPrivacy.enabled(state)?CalendarPrivacy.title(state,p):p.name||p.address||'Client';
    modal('Visit preferences',`<div class="namewrap"><h3>${esc(name)}</h3></div>
      <label class="field">How should Daymark suggest visits?
        <select id="preferenceMode" autofocus>${Object.entries(modes).map(([k,title])=>`<option value="${k}" ${k===pref.mode?'selected':''}>${title}</option>`).join('')}</select></label>
      <div id="preferenceFields" class="preference-fields" ${pref.mode==='manual'?'':'hidden'}>
        <label class="field">Preferred weekday<select id="preferenceWeekday">
          <option value="">Any day</option>
          ${[1,2,3,4,5,6,0].map(i=>`<option value="${i}" ${i===pref.weekday?'selected':''}>${days[i]}</option>`).join('')}
        </select></label>
        ${field('Preferred time (optional)','preferenceTime',pref.time||'','time','step="60"')}
      </div>
      <div class="infobox preference-preview" aria-live="polite"><small>${esc(monthLabel)}</small><b id="preferenceExample"></b><p id="preferenceHint"></p></div>
      <p class="hint">These choices help rank available times. You can always choose another opening. Existing appointments stay in place.</p>`,
      `<button type="button" class="link preference-reset" id="resetPreference">Reset to automatic</button>`+foot('saveVisitPreferences','Save preferences',id));
    const mode=$('#preferenceMode'),fields=$('#preferenceFields');
    function update(){
      fields.hidden=mode.value!=='manual';
      const save=$('#modal [data-act=saveVisitPreferences]');
      const example=$('#preferenceExample'),help=$('#preferenceHint');
      try{
        const next=read(),match=infer(state,p,first,'',next);
        const any=match.weekday!==null||match.time||match.anniversary;
        example.textContent=next.mode==='auto'&&!any?'No clear pattern yet':describe(match,next);
        help.textContent={
          auto:'Daymark considers up to 12 recent visits. Seen visits carry more weight. Cancellations and no-shows are ignored.',
          monthly:match.anniversary?'Daymark uses the last visit before this month. A date beyond the end of a shorter month moves to the last day.':'Book a visit first. Later months can use the same day of the month and start time.',
          manual:'Leave the time blank to favor any opening on that day. Choose Any day to favor only the time.',
          off:'Daymark will ignore visit history when choosing times. You can still view past visits.'
        }[next.mode];
        save.disabled=false;
      }catch(e){example.textContent=e.message;help.textContent='';save.disabled=true}
    }
    for(const input of [mode,$('#preferenceWeekday'),$('#preferenceTime')])input.oninput=update;
    $('#resetPreference').onclick=()=>{
      mode.value='auto';$('#preferenceWeekday').value='';$('#preferenceTime').value='';update();
    };
    update();
  }
  function save(id,button){
    if(!button?.isConnected||button.disabled||!$('#preferenceMode'))return;
    const p=state.visits.find(v=>v.id===id);
    if(!p)return fail('This client is no longer available.');
    const pref=read();
    if(pref.mode==='auto')delete p.visitPreference;
    else p.visitPreference=pref;
    dismiss();refresh('Visit preferences saved');
  }
  if(typeof actions!=='undefined')Object.assign(actions,{
    visitPreferences:(id,el)=>open(id,el?.dataset?.period||day),
    saveVisitPreferences:save
  });
  return {pattern,caption,open};
})();
if(typeof module!=='undefined')module.exports=VisitPreference;
