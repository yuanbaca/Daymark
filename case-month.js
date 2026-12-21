'use strict';
// One month's case file is independent of its appointments. Bookings are
// resolved at preview/export time so moved and canceled slots stay current.
const CaseMonth=(()=>{
  const valid=m=>/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(m||'');
  function current(){
    const d=typeof day==='string'?day:new Date().toISOString();
    const m=typeof Clients!=='undefined'&&typeof tab!=='undefined'&&tab==='clients'?Clients.month?.():null;
    return (m||d).slice(0,7);
  }
  function label(m){
    return new Date(m+'-01T12:00:00').toLocaleString('en-US',{month:'long',year:'numeric'});
  }
  const status=(p,m)=>p.caseMonths?.[m]||{};
  const text=v=>String(v??'').trim();
  // Rows and column letters come from the user's workbook. Roles stay
  // attached to the same saved client data when the sheet is rearranged.
  const roles={
    name:'Client name',address:'Full primary address',appointmentDateTimes:'Appointment dates and times',appointmentDates:'Dates only',
    missed:'No-shows / cancellations',outreach:'Follow-up notes',secondary:'Secondary appointment'
  };
  const inferred=label=>{
    const text=String(label||'').toLowerCase().replace(/[^a-z]/g,'');
    if(/^(client|person|member|full|customer|individual)?name$/.test(text))return 'name';
    if(/^(residencelocation|(home|primary|full|residential)?address)$/.test(text))return 'address';
    if(/^(appointment|appt|scheduledvisit|visit)(dates?(and)?times?|times?|dates?)$/.test(text))return 'appointmentDateTimes';
    if(/^(noshows?(and)?(cancell?ations)?|missedvisits|cancell?ations)$/.test(text))return 'missed';
    if(/^(outreach|followup)/.test(text))return 'outreach';
    return /^[a-z]+(appt|appointment)$/.test(text)?'secondary':'';
  };
  function heading(t,key){
    const found=t?.caseLoad&&(t.columns?.find(c=>c.key===key)||
      t.columns?.find(c=>c.col===key||(!c.key&&(c.source??inferred(c.label))===key)));
    return found?.label||roles[key]||key;
  }
  const section=t=>(t?.caseLoad&&t.sectionLabel)||'Pending';
  const hasPending=t=>Number.isInteger(t?.pendingFirst)&&t.pendingFirst>0&&t.pendingEnd>=t.pendingFirst;
  const isPending=(t,p,m)=>hasPending(t)&&status(p,m).pending===true;
  const phoneHeading=c=>!c.formula&&/^(client|person|member|customer|primary|home|cell)?(phone(number|1)?|mobile|telephone|tel|cell|contactnumber)$/.test(String(c.label||'').toLowerCase().replace(/[^a-z0-9]/g,''));
  function map(form){
    const used=new Set();
    const pairName=form.caseLoad&&!form.columns.some(phoneHeading);
    return form.columns.map(c=>{
      const raw=Object.hasOwn(roles,c.key)?c.key:form.caseLoad&&phoneHeading(c)?'phone':inferred(c.label);
      const role=raw==='appointmentDates'?'appointmentDateTimes':raw;
      const key=c.formula||used.has(role)?'':role;
      if(key)used.add(key);
      return {...c,key,type:'text',extras:pairName&&key==='name'?['phone']:[],join:'lines'};
    });
  }
  function visitStamp(v,withTime){
    const date=Number(v.date.slice(5,7))+'/'+Number(v.date.slice(8,10));
    if(!withTime||!/^([01]\d|2[0-3]):[0-5]\d$/.test(v.time||''))return date;
    const h=Number(v.time.slice(0,2));
    return date+' '+(h%12||12)+v.time.slice(2)+(h<12?' AM':' PM');
  }
  function appointments(s,p,m){
    return [p,...(s.history||[]).filter(v=>v.ownerId===p.id&&p.id)]
      .filter(v=>v.status==='booked'&&v.date?.slice(0,7)===m)
      .sort((a,b)=>(a.date+(a.time||'')).localeCompare(b.date+(b.time||'')));
  }
  function dates(s,p,m,withTime=false){
    return appointments(s,p,m).map(v=>visitStamp(v,withTime));
  }
  function row(s,p,m){
    if(!valid(m))throw Error('Choose a month for the caselist.');
    const d=status(p,m),visits=appointments(s,p,m),days=visits.map(v=>visitStamp(v,false));
    return {name:text(p.name),address:text(p.address),
      appointmentDates:[days.join(', '),text(d.extraDates)].filter(Boolean).join(', '),
      appointmentDateTimes:[...visits.map(v=>visitStamp(v,true)),text(d.extraDates)].filter(Boolean).join('\n'),
      missed:text(d.missed),outreach:text(d.outreach),secondary:text(d.secondary)};
  }
  function capacities(t){
    const count=t.columns.filter(c=>c.key).length;
    const maximum=t.end-t.first+1,other=hasPending(t)?t.pendingEnd-t.pendingFirst+1:0;
    if(!count||!Number.isInteger(maximum)||maximum<1||maximum>500||
       (t.pendingFirst||t.pendingEnd)&&(!hasPending(t)||t.pendingFirst<=t.end||other>500))
      throw Error('Review the client rows and columns in the template.');
    return {maximum,other,perCopy:Math.min(500,Math.floor(30000/count))};
  }
  function limits(t,people,m){
    const pending=people.filter(p=>isPending(t,p,m)).length;
    const regular=people.length-pending,{maximum,other,perCopy}=capacities(t);
    return {regular,pending,maximum,other,overflow:regular>maximum||pending>other||people.length>perCopy};
  }
  function batches(t,people,m){
    const {maximum,other,perCopy}=capacities(t);
    const groups=[],sizes=[maximum,other],counts=[0,0],pages=[0,0];
    for(const p of people){
      const k=isPending(t,p,m)?1:0;
      while(counts[k]>=sizes[k]||groups[pages[k]]?.length>=perCopy){
        pages[k]++;counts[k]=0;
      }
      (groups[pages[k]]??=[]).push(p);
      counts[k]++;
    }
    return groups;
  }
  function combine(column,value){
    if(!column.key)return '';
    const separator=column.join==='comma'?', ':column.join==='space'?' ':'\n';
    return [column.key,...(column.extras||[])].map(k=>text(value(k))).filter(Boolean).join(separator);
  }
  function values(s,p,m,cols,read){
    const perMonth=row(s,p,m);
    return cols.map(c=>combine(c,k=>Object.hasOwn(perMonth,k)?perMonth[k]:read(s,p,k)));
  }
  function data(s,t,people,m,read){
    if(!valid(m))throw Error('Choose a month for the caselist.');
    if(limits(t,people,m).overflow)throw Error('Select fewer clients to fit the available rows in this copy.');
    const rows=[],pending=[],cols=t.columns.filter(c=>c.key);
    for(const p of people)(isPending(t,p,m)?pending:rows).push(values(s,p,m,cols,read));
    return {caseLoad:true,sheet:t.sheet,header:t.header,first:t.first,end:t.end,
      pendingFirst:t.pendingFirst||0,pendingEnd:t.pendingEnd||0,
      fields:cols.map(c=>({col:c.col,type:c.type||'text'})),rows,pending,month:m};
  }
  const monthPicker=(m,id)=>`<label class="field">Month<input type="month" id="${id}" value="${esc(m)}" min="1900-01" max="9999-12" required></label>`;
  function fields(p,m,fixed=false){
    return `<section class="month-file" aria-label="Monthly caselist details">
      <div class="case-month-head"><div><h3>Monthly caselist</h3>
      <p class="hint">The list uses the full primary address, even when a visit takes place elsewhere.</p></div>
      ${fixed?`<strong class="case-period">${esc(label(m))}</strong>`:monthPicker(m,'clientCaseMonth')}</div>
      <div id="monthlyEntries">${entries(p,m,status(p,m))}</div>
      </section>`;
  }
  function entries(p,m,values){
    const days=dates(state,p,m,true),template=state.prefs?.caseTemplate;
    const area=(key,title,placeholder)=>`<label class="field">${title}
      <textarea rows="3" maxlength="2000" id="month_${key}" autocomplete="off" spellcheck="false" placeholder="${placeholder}">${esc(values[key])}</textarea></label>`;
    return `<div class="case-bookings"><div>${ic('calendar')}<b>${num(days.length,'scheduled visit')}</b></div>
        <span>${days.length?days.join(' · '):'Dates appear here when you book visits.'}</span></div>
      <div class="case-grid">
        ${field('Additional dates','month_extraDates',values.extraDates||'','text','maxlength="300" autocomplete="off" placeholder="Optional dates outside Daymark"')}
        ${field(esc(heading(template,'secondary')),'month_secondary',values.secondary||'','text','maxlength="300" autocomplete="off" placeholder="Date or short note"')}
        ${area('missed',esc(heading(template,'missed')),'Logged when you release a visit, or add a note here')}
        ${area('outreach',esc(heading(template,'outreach')),'Dates, actions and follow-up')}
      </div>
      <label class="check case-pending" ${template?.caseLoad&&!hasPending(template)?'hidden':''}><input type="checkbox" id="month_pending" ${values.pending===true?'checked':''}>
        <span>List under <b>${esc(section(template))}</b> for ${esc(label(m))}</span></label>
      <p class="hint">These entries belong to this month. Only booked visits count toward the visit plan.</p>`;
  }
  // Keep drafts attached to this dialog only. Month changes must not save a
  // half-edited client or discard the entries just typed for the prior month.
  function mount(p={},fixedMonth){
    const container=$('#monthlyEntries');
    if(!container)return;
    const picker=$('#clientCaseMonth'),draft={...p.caseMonths};
    let m=fixedMonth||picker?.value;
    function collect(){
      if(!valid(m))throw Error('Choose a valid month.');
      const value={};
      for(const key of ['extraDates','secondary','missed','outreach']){
        const field=$('#month_'+key);
        if(field.value.length>field.maxLength)throw Error('Shorten the entry to '+field.maxLength+' characters.');
        if(field.value.trim())value[key]=field.value.trim();
      }
      if($('#month_pending').checked)value.pending=true;
      if(Object.keys(value).length)draft[m]=value;else delete draft[m];
    }
    if(picker)picker.onchange=()=>{
      if(!valid(picker.value)||!picker.checkValidity()){picker.value=m;return}
      collect();m=picker.value;
      container.innerHTML=entries(p,m,draft[m]||{});
    };
    container.readMonths=()=>{
      if(picker&&!picker.checkValidity())throw Error('Choose a valid month.');
      collect();
      return draft;
    };
  }
  function readMonths(p){
    return $('#monthlyEntries')?.readMonths?.()||p?.caseMonths;
  }
  return {valid,current,label,map,dates,status,row,limits,batches,data,values,monthPicker,fields,mount,readMonths,
    roles,hasPending,isPending,heading,section,combine};
})();
if(typeof module!=='undefined')module.exports=CaseMonth;
