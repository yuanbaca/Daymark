'use strict';
const Calendar=(()=>{
  const locations=()=>typeof module!=='undefined'?require('./meetings'):Meetings;
  const min=t=>Number(t.slice(0,2))*60+Number(t.slice(3,5));
  const clock=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
  const validTime=t=>typeof t==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  const iso=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  const noon=d=>new Date(d+'T12:00:00');
  const validDate=d=>/^[1-9]\d{3}-\d\d-\d\d$/.test(d)&&iso(noon(d))===d;
  const plus=(date,n)=>{const d=noon(date); d.setDate(d.getDate()+n); return iso(d)};
  function fmt(t) {
    let n=typeof t==='string'?min(t):t;
    return ((Math.floor(n/60)%12)||12)+':'+String(n%60).padStart(2,'0')+(n>=720?' PM':' AM');
  }
  const range=(a,b)=>fmt(a).replace(/ (AM|PM)$/,s=>fmt(b).endsWith(s)?'':s)+' – '+fmt(b);

  // Index 0 is Sunday, matching local getDay(). Each date override replaces
  // that weekday in full. An empty array represents a day off.
  function defaults() {
    return {from:'09:00',to:'17:00',duration:60,unitMinutes:15,gap:15,
      week:Array.from({length:7},(_,i)=>i===0||i===6?[]:[['09:00','17:00']]),exceptions:{}};
  }
  function normalize(h) {
    const week=h.week||Array.from({length:7},()=>[[h.from,h.to]]);
    return JSON.parse(JSON.stringify({...h,week,exceptions:h.exceptions||{}}));
  }
  function windows(s,date) {
    if(!validDate(date))return [];
    const h=s.hours, hours=h.exceptions?.[date]??h.week?.[noon(date).getDay()]??[[h.from,h.to]];
    const list=[];
    for(const [from,to] of hours){
      const start=min(from),end=min(to);
      if(list.at(-1)?.end===start)list.at(-1).end=end;
      else list.push({start,end});
    }
    return list;
  }
  const description=(s,date)=>windows(s,date).map(w=>range(w.start,w.end)).join(' and ')||'Day off';
  function allEvents(s) {
    return [...s.visits.filter(v=>v.status==='booked'),...(s.history||[]),...(s.blocks||[])];
  }
  function event(v){return {v,start:min(v.time),end:min(v.time)+v.duration,kind:v.status||v.ownerId?'visit':'block'}}
  function day(s,date,skip=''){
    const resolve=locations().project(s);
    return allEvents(s).filter(v=>v.id!==skip&&v.date===date).map(v=>event(resolve(v))).sort((a,b)=>a.start-b.start);
  }
  function cutoff(date,now){
    if(!now)return 0;
    const today=iso(now);
    if(date<today)return 1440;
    return date===today?now.getHours()*60+now.getMinutes()+Number(!!(now.getSeconds()||now.getMilliseconds())):0;
  }
  // Merge occupied segments AFTER applying each visit's buffer. A block can
  // appear first in the calendar while a later visit's buffer starts earlier.
  function standardGaps(s,date,events,asBlock,now) {
    const taken=events.map(e=>{
      const pad=(asBlock||e.kind==='block')?0:s.hours.gap;
      return {start:e.start-pad,end:e.end+pad};
    }).sort((a,b)=>a.start-b.start);
    const result=[], earliest=cutoff(date,now);
    for(const w of windows(s,date)){
      let last=Math.max(w.start,earliest);
      for(const t of taken){
        if(last>=w.end||t.start>=w.end)break;
        if(last<t.start)result.push({start:last,end:t.start,kind:'open'});
        last=Math.max(last,t.end);
      }
      if(last<w.end)result.push({start:last,end:w.end,kind:'open'});
    }
    return result;
  }
  // A travel choice is directional and belongs to two bookings, never to a
  // client or an area. A repeat promoted to the main booking keeps its UID.
  const travelKey=v=>v?.calendarUid||v?.id||'';
  const minutes=rule=>(rule?.drive??0)+(rule?.extra??0);
  const validRule=rule=>[rule?.drive??0,rule?.extra??0].every(n=>Number.isInteger(n)&&n>=0&&n<=1439);
  function travelGap(s,rule){
    if(!validRule(rule))return s.hours.gap;
    return Math.max(rule?.waive===true?0:s.hours.gap,minutes(rule));
  }

  // Work from unpadded openings so waiving one gap cannot shrink the gap
  // on the other side of a visit. A break splits free time but does not
  // become a travel endpoint. Manual travel ends at the destination's start.
  function travelPlan(s,date,events,skip,asBlock,now,draft){
    if(!s.travel?.length&&!draft?.length)return null;
    const today=r=>r?.date===date&&r.from&&r.to;
    const saved=Array.isArray(s.travel)?s.travel.filter(today):[];
    const rules=asBlock||!skip?[]:draft===undefined?saved:Array.isArray(draft)?draft.filter(today):[];
    if(!saved.length&&!rules.length)return null;
    const current=rules.length&&(s.visits.find(v=>v.id===skip)||s.history?.find(v=>v.id===skip));
    const key=travelKey(current)||skip;
    const find=(items,from,to)=>items.find(r=>r.from===from&&r.to===to);
    const visits=events.filter(e=>e.kind==='visit').sort((a,b)=>a.start-b.start);
    const free=standardGaps(s,date,events,true,null);
    const open=[],bounds=[],earliest=cutoff(date,now);
    let i=0;
    for(const g of free){
      while(i<visits.length&&visits[i].end<=g.start)i++;
      const prev=visits[i-1],next=visits[i];
      const left=travelKey(prev?.v),right=travelKey(next?.v);
      const incoming=find(rules,left,key),outgoing=find(rules,key,right);
      const protectedTrip=find(saved,left,right);
      let issue='';
      if(!validRule(incoming)||!validRule(outgoing))issue='Enter travel and extra time as whole minutes, zero or more.';
      const drive=minutes(incoming),onward=minutes(outgoing);
      // Only an explicit trip from this inserted visit to the old destination
      // can replace its reservation. A plain booking or a block cannot.
      const replacing=Array.isArray(draft)&&outgoing&&validRule(outgoing);
      const reserved=!replacing&&validRule(protectedTrip)?minutes(protectedTrip):0;
      const before=asBlock?0:travelGap(s,incoming);
      const after=Math.max(reserved,asBlock?0:travelGap(s,outgoing));
      // Editing details during an existing journey need not restart the
      // drive. A new estimate must allow time to drive from now onward.
      let depart=earliest;
      if(drive&&current?.date===date&&current.status==='booked'&&minutes(find(saved,left,key))===drive)
        depart=Math.min(earliest,min(current.time)-drive);
      const start=Math.max(earliest,Math.max(g.start,depart)+drive,prev?prev.end+before:0);
      const end=Math.min(g.end,next?next.start-after:1440);
      if(onward&&!free.some(w=>w.start<=next.start-onward&&w.end===next.start))
        issue='The drive to the following visit would cross blocked time or a break in working hours.';
      if(!issue&&start<end)open.push({start,end,kind:'open'});
      bounds.push({g,start,end,issue,drive,onward,reserved,before,after});
    }
    function checkTime(a,b){
      const w=bounds.find(x=>a>=x.g.start&&b<=x.g.end);
      if(!w)return 'Overlaps another booking or blocked time.';
      if(w.issue)return w.issue;
      if(a<w.start){
        if(w.drive)return w.start<1440?'Allow time for travel. The earliest start in this opening is '+fmt(w.start)+'.':'There is not enough travel time left today.';
        return 'Allow '+w.before+' minutes between visits. This is too close to the previous visit.';
      }
      if(b>w.end){
        if(w.reserved&&w.reserved>=w.after)return 'This time is reserved for travel to the following visit.';
        if(w.onward)return 'Allow '+w.after+' minutes between visits for travel and any minimum gap before the following visit.';
        return 'Allow '+w.after+' minutes between visits. This is too close to the following visit.';
      }
      return '';
    }
    return {open,checkTime};
  }
  function gaps(s,date,events,asBlock,now,skip,travel){
    return travelPlan(s,date,events,skip,asBlock,now,travel)?.open??standardGaps(s,date,events,asBlock,now);
  }
  function slots(s,date,skip='',asBlock=false,now=new Date(),travel){
    return gaps(s,date,day(s,date,skip),asBlock,now,skip,travel);
  }
  // Use the same resolved meeting areas and free intervals as booking.
  // Return only aggregate information for the proposed-day calendar.
  function daySummary(s,date,now=new Date()){
    const events=day(s,date),visits=events.filter(e=>e.kind==='visit');
    const areas=[...new Set(visits.map(e=>e.v.area||0))].sort((a,b)=>a-b);
    const open=gaps(s,date,events,false,now,'');
    const longest=open.reduce((minutes,g)=>Math.max(minutes,g.end-g.start),0);
    return {areas,count:visits.length,longest,off:!windows(s,date).length};
  }
  function check(s,date,time,duration,skip='',asBlock=false,now=new Date(),travel){
    if(!validDate(date)||!validTime(time)||!Number.isInteger(duration)||duration<1||duration>1440)return 'Enter a date, start time and length in minutes.';
    const a=min(time), b=a+duration;
    if(a<cutoff(date,now))return 'That time has passed. Choose a future opening.';
    const hours=windows(s,date);
    if(!hours.length)return 'This is a day off. Choose another date or change your availability.';
    if(!hours.some(w=>a>=w.start&&b<=w.end))return 'This time falls outside your availability. Choose an opening or change your hours.';
    const events=day(s,date,skip);
    const plan=travelPlan(s,date,events,skip,asBlock,now,travel);
    for(const e of events){
      const pad=(asBlock||e.kind==='block')?0:s.hours.gap;
      const who=s.prefs?.calendarPrivacy===true?(e.kind==='block'?'blocked time':'another visit'):
        e.v.label||e.v.name||'another visit';
      if(a<e.end&&b>e.start)return 'Overlaps '+who+' ('+range(e.start,e.end)+').';
      if(!plan&&a<e.end+pad&&b>e.start-pad)return 'Allow '+pad+' minutes between visits. This is too close to '+who+'.';
    }
    return plan?plan.checkTime(a,b):'';
  }
  function openings(s,date,duration,skip='',asBlock=false,now=new Date(),travel){
    return slots(s,date,skip,asBlock,now,travel).filter(g=>g.end-g.start>=duration);
  }
  // Carry the previous buffer through short breaks between split shifts.
  function capacity(open,duration,gap){
    let count=0,freeAt=0;
    for(const g of open){
      const start=Math.max(freeAt,g.start);
      if(g.end-start<duration)continue;
      const n=Math.floor((g.end-start+gap)/(duration+gap));
      count+=n; freeAt=start+n*(duration+gap);
    }
    return count;
  }
  function count(s,date,now=new Date()){
    return capacity(slots(s,date,'',false,now),s.hours.duration,s.hours.gap);
  }
  function validate(h){
    if(!Number.isInteger(h.duration)||h.duration<1||h.duration>1439)return 'Choose a visit length between 1 and 1,439 minutes.';
    if(!Number.isInteger(h.gap)||h.gap<0||h.gap>360)return 'Enter a buffer from 0 to 360 minutes.';
    const days=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
    const periods=normalize(h);
    let longest=0;
    for(const [label,list] of [...periods.week.map((x,i)=>[days[i],x]),...Object.entries(periods.exceptions)]){
      let prev=-1;
      for(const [from,to] of list){
        if(!validTime(from)||!validTime(to)||min(from)>=min(to))return 'Check '+label+'. The start must be before the end.';
        if(min(from)<prev)return 'Check '+label+'. Enter periods in order without overlaps.';
        prev=min(to);
        longest=Math.max(longest,min(to)-min(from));
      }
    }
    if(longest&&h.duration>longest)return 'The default visit is longer than every available period.';
    return '';
  }
  function conflicts(s,h,now=new Date()){
    const test={...s,hours:h};
    return allEvents(s).filter(v=>v.date>=iso(now)&&v.status==='booked'&&
      check(test,v.date,v.time,v.duration,v.id,false,null));
  }
  function canChange(s,h){
    const legacy=!h.week||h.week===s.hours.week&&(h.from!==s.hours.from||h.to!==s.hours.to);
    const hours=legacy?{...h,week:null}:h;
    const error=validate(hours);if(error)return error;
    const test={...s,hours};
    for(const v of allEvents(s)){
      const issue=check(test,v.date,v.time,v.duration,v.id,!v.status,null);
      if(issue)return 'Conflict on '+v.date+' at '+fmt(v.time)+'. '+issue;
    }
    return '';
  }

  // Offer the beginning and end of each gap, plus a midpoint for flexibility.
  // Adjacency is secondary to safety. Every returned choice fits a full gap.
  function startChoices(open,duration,neighbors,gap,visits){
    const times=new Set();
    for(const g of open){
      const last=g.end-duration;
      if(last<g.start)continue;
      const rounded=Math.ceil(g.start/15)*15;
      times.add(rounded<=last?rounded:g.start);
      if(gap&&visits.some(e=>e.end===g.start))times.add(g.start);
      times.add(last);
      if(last-g.start>=60)times.add(Math.round((g.start+last)/30)*15);
      for(const e of neighbors){
        if(e.end+gap===g.start)times.add(g.start);
      }
    }
    const rank=n=>neighbors.length?Math.min(...neighbors.map(e=>Math.min(Math.abs(n-e.end),Math.abs(n+duration-e.start)))):0;
    return [...times].sort((a,b)=>rank(a)-rank(b)||a-b).map(clock);
  }
  // A planning month is a hard boundary. A selected week may move forward
  // within it, but only when the whole week has no suitable opening.
  function planningRange(scope,today,from){
    const first=scope.month;
    if(!validDate(first)||!first.endsWith('-01'))return null;
    const end=noon(first);
    end.setMonth(end.getMonth()+1,0);
    const last=iso(end);
    let start=today>first?today:first,weekEnd='';
    if(scope.week){
      if(!validDate(scope.week))return null;
      const monday=plus(scope.week,-((noon(scope.week).getDay()+6)%7));
      weekEnd=plus(monday,6);
      if(weekEnd<first||monday>last)return null;
      if(start<monday)start=monday;
    }
    if(validDate(from)&&from>start)start=from;
    if(start>last)return null;
    return {start,last,weekEnd,direct:weekEnd&&scope.direct>weekEnd?'':scope.direct};
  }
  // The preferred minute may be between the usual quick choices. Test it
  // against exactly the same free intervals, including any manual drives.
  function matchPattern(pattern,date,open,duration,times){
    const weekday=noon(date).getDay(),weekdayMatch=pattern.weekday===weekday;
    const anniversaryMatch=pattern.anniversary===date;
    const wanted=validTime(pattern.time)?min(pattern.time):null;
    const timeMatch=wanted!==null&&open.some(g=>wanted>=g.start&&wanted+duration<=g.end);
    if(timeMatch){
      const at=times.indexOf(pattern.time);
      if(at>=0)times.splice(at,1);
      times.unshift(pattern.time);
    }
    const dayName=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][weekday];
    const label=pattern.explicit?'Preferred':'Usual';
    const patternReason=weekdayMatch?label+' '+dayName+(timeMatch?' at '+fmt(wanted):''):
      anniversaryMatch?(timeMatch?'Same date and time':'Same day of month'):
      timeMatch?label+' time':'';
    return {patternReason,weekdayMatch,timeMatch,anniversaryMatch};
  }
  function patternWeight(match,explicit){
    return (match.weekdayMatch?(explicit?28:18):0)+(match.timeMatch?10:0)+
      (match.anniversaryMatch?(match.timeMatch?28:12):0);
  }
  function suggest(s,area,preferred='',opt={}){
    const {now=new Date(),duration=s.hours.duration,block=false,skip='',limit=4,horizon=42,from='',demand=1,meeting}=opt;
    if(!Number.isInteger(duration)||duration<=0||duration>1439)return [];
    const today=iso(now),scope=opt.scope&&planningRange(opt.scope,today,from);
    if(opt.scope&&!scope)return [];
    const start=scope?scope.start:validDate(from)&&from>=today?from:validDate(preferred)&&preferred>=today?preferred:today;
    const indexed=new Map(),resolve=locations().project(s);
    for(const item of allEvents(s)){
      if(item.id===skip||item.date<start||(scope&&item.date>scope.last))continue;
      if(!indexed.has(item.date))indexed.set(item.date,[]);
      indexed.get(item.date).push(event(resolve(item)));
    }
    const busyTargets=new Set(Object.entries(s.targets||{}).filter(([k])=>Number(k)!==area).map(([,d])=>d));
    // A shared office might be outside every client group. Its appointments
    // can still be placed together without creating an artificial area.
    const pinned=Number.isFinite(meeting?.lat)&&Number.isFinite(meeting?.lon);
    const nearby=e=>area?e.v.area===area:pinned&&e.v.lat===meeting.lat&&e.v.lon===meeting.lon;
    const slots=[];
    let weekEnd=scope?.weekEnd;
    for(let i=0;i<horizon;i++){
      const date=plus(start,i);
      if(scope&&date>scope.last)break;
      if(weekEnd&&date>weekEnd){
        if(slots.length)break;
        weekEnd=plus(date,(7-noon(date).getDay())%7);
      }
      if(opt.eligible&&!opt.eligible(date))continue;
      const events=indexed.get(date)||[];
      const open=gaps(s,date,events,block,now,skip,opt.travel);
      // Area planning can use actual client lengths in these same gaps.
      // This keeps the displayed capacity and the ranking in agreement.
      const available=opt.fit?opt.fit(open,date):capacity(open,duration,block?0:s.hours.gap);
      if(!available)continue;
      const booked=events.filter(e=>e.kind==='visit'),neighbors=block?[]:booked.filter(nearby),near=neighbors.length;
      const times=startChoices(open,duration,neighbors,s.hours.gap,block?[]:booked);
      if(!times.length)continue;
      const other=booked.length-near;
      const match=!block&&opt.pattern?matchPattern(opt.pattern,date,open,duration,times):null;
      const affinity=match?patternWeight(match,opt.pattern.explicit):0;
      if(scope){
        const direct=date===scope.direct,otherTarget=!block&&busyTargets.has(date);
        const elsewhere=other?booked.filter(e=>!nearby(e)):[];
        const otherAreas=area?elsewhere.filter(e=>e.v.area).length:0;
        const occupied=elsewhere.reduce((sum,e)=>sum+e.end-e.start,0);
        const busy=!!other&&occupied*2>=windows(s,date).reduce((sum,w)=>sum+w.end-w.start,0);
        // Choosing a specific date outranks all preferences. An earlier
        // area proposal is a hint, not an invitation to overload that day.
        const space=3*Math.min(available,demand,8)+Math.min(available,6)/2;
        const together=near?14+Math.min(near,4):0;
        const elsewhereCost=other?6+Math.min(3*other,15)+(busy?15:0):0;
        const weight=block?0:space+together-elsewhereCost-(otherTarget?12:0)+(date===preferred?8:0)+affinity;
        slots.push({date,times,available,near,other,area,block,preferred:date===preferred,otherTarget,direct,
          fallback:!!scope.weekEnd&&date>scope.weekEnd,otherAreas,busy,...match,score:(direct?1000:0)+weight-i*.75});
        continue;
      }
      // An explicitly requested date wins. Otherwise prefer grouping with
      // nearby visits over a few days' wait, never over an entire month.
      const weight=block?0:(near?8+Math.min(near,3):0)-(other?3:0)-(busyTargets.has(date)?4:0)+Math.min(available,demand,6);
      slots.push({date,times,available,near,other,area,block,preferred:date===preferred,
        otherTarget:!block&&busyTargets.has(date),...match,score:(date===preferred?100:0)+weight+affinity-i});
    }
    return slots.sort((a,b)=>b.score-a.score).slice(0,limit);
  }
  // Rank only after the caller has filtered and ordered the displayed days.
  // Each explanation comes from the same events used to score the date.
  const tier=index=>'#'+(index+1)+' '+(index===0?'Best fit':index===1?'Next best':'Backup');
  function reason(choice,preferredLabel='Proposed day'){
    const {preferred,near,area,other,otherTarget,block}=choice;
    const first=choice.direct?'Selected day':preferred&&preferredLabel;
    const later=choice.fallback?'Later week':'';
    if(block)return first||later||'Full block fits';
    const group=near?near+(area?' in this area':' at this location'):'';
    const busy=choice.otherAreas?(choice.busy?'Busy in another area':
      choice.otherAreas===1?'1 visit in another area':choice.otherAreas+' visits in other areas'):
      otherTarget?'Another area planned':other?other+' other visit'+(other===1?'':'s'):'';
    return [later,first,choice.patternReason,group,busy].filter(Boolean).join(' · ')||'No visits booked';
  }
  return {min,clock,fmt,range,day,daySummary,slots,check,openings,count,canChange,validate,conflicts,defaults,normalize,windows,description,suggest,tier,reason,validDate,iso,plus,travelKey,travelGap};
})();
if(typeof module!=='undefined')module.exports=Calendar;
