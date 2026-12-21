'use strict';
// A template contributes labels only. Values remain on the client in the
// encrypted planner. Explicit column selection determines the whole export.
const CaseList=(()=>{
  const monthly=typeof module!=='undefined'?require('./case-month'):CaseMonth;
  const common=[
    ['caseId','Record number'],['dob','Date of birth','date'],['program','Program'],
    ['worker','Assigned to'],['startDate','Start date','date'],['reviewDate','Review due','date'],
    ['email','Email address'],['alternateContact','Alternate contact'],['caseNotes','Caselist notes']
  ];
  const builtin=[['name','Client name'],['address','Primary address'],['allAddresses','All labeled addresses'],
    ['officeAddress','Office on client record'],['phone','Primary phone'],['allPhones','All labeled phones'],['county','County'],['csvId','Linked CSV ID'],
    ['units','Units per visit','number'],['frequency','Visit frequency'],['notes','Call notes']];
  for(let i=2;i<=10;i++)builtin.push(['phone'+i,'Phone '+i],['address'+i,'Address '+i]);
  const names=new Map([...common,...builtin].map(([key,label])=>[key,label]));
  const types=new Map([...common,...builtin].map(([key,,type])=>[key,type||'text']));
  const standard=new Set(builtin.map(([key])=>key));
  const clean=s=>String(s||'').trim().replace(/\s+/g,' ');
  const slug=s=>clean(s).toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'');
  function suggest(label,formula=false){
    if(formula)return '';
    const s=slug(label).replace(/^(?:client|consumer|customer|member|individual|person)_/,'');
    if(/^(full_)?name$/.test(s)||/^(client|consumer|customer|member|individual|person)$/.test(s))return 'name';
    if(/^(phone|telephone|tel|cell|mobile|primary_phone|phone_number|phone_1|home_phone|cell_phone|contact_number)$/.test(s))return 'phone';
    if(/^(phone_numbers|phones|contact_numbers)$/.test(s))return 'allPhones';
    if(/^(address|home_address|primary_address|address_1|full_address|residential_address)$/.test(s))return 'address';
    if(/^(addresses|meeting_places)$/.test(s))return 'allAddresses';
    if(s==='office_address')return 'officeAddress';
    if(/^(phone|address)_([2-9]|10)$/.test(s))return s.replace('_','');
    if(/^(alternate_phone|other_phone|secondary_phone)$/.test(s))return 'phone2';
    if(/^(id|case_number|case|case_id|record_number|account_number|case_no|account_id|case_num)$/.test(s))return 'caseId';
    if(/^(dob|date_of_birth|birth_date|birthdate|d_o_b)$/.test(s))return 'dob';
    if(/^(case_manager|worker|assigned_to|coordinator|cm)$/.test(s))return 'worker';
    if(/^(program|county)$/.test(s))return s;
    if(s==='alternate_contact')return 'alternateContact';
    if(/^(email|email_address|e_mail)$/.test(s))return 'email';
    if(/^(caselist_notes|case_notes|notes|comments)$/.test(s))return 'caseNotes';
    if(/^(start_date|admission_date|date_opened)$/.test(s))return 'startDate';
    if(/^(review_date|review_due|next_review)$/.test(s))return 'reviewDate';
    if(s==='units_per_visit')return 'units';
    if(s==='visit_frequency')return 'frequency';
    return /^(no|number|row|index|total|age|count|row_number)$/.test(s)?'':'custom';
  }
  function customKey(label,col){
    return 'custom_'+(slug(label).slice(0,100)||'field_'+col.toLowerCase());
  }
  function mapping(layout){
    if(layout.caseLoad)return monthly.map(layout);
    const used=new Set();
    return layout.columns.map(c=>{
      let key=suggest(c.label,c.formula);
      if(key==='custom'||used.has(key)&&key)key=customKey(c.label,c.col);
      if(used.has(key)&&key)key+='_'+c.col.toLowerCase();
      used.add(key);
      const type=types.get(key)||(/(?:^|_)(date|dob)(_|$)/.test(slug(c.label))?'date':'text');
      return {...c,key,type};
    });
  }
  const sources=c=>c.key?[c.key,...(c.extras||[])]:[];
  const sourceSet=t=>new Set((t?.columns||[]).flatMap(sources));
  const cellValue=(s,p,c)=>monthly.combine(c,k=>read(s,p,k));
  function definitions(p,template){
    const list=new Map();
    for(const c of template?.columns||[]){
      if(c.key&&!standard.has(c.key)&&!Object.hasOwn(monthly.roles,c.key))list.set(c.key,{key:c.key,label:c.label,type:c.sourceType||c.type});
    }
    for(const key of sourceSet(template))if(!list.has(key)&&/^custom_[a-z0-9_]+$/.test(key))
      list.set(key,{key,label:key.slice(7).replaceAll('_',' '),type:'text'});
    for(const [key,label,type='text'] of common)if(!list.has(key))list.set(key,{key,label,type});
    for(const key of Object.keys(p?.caseFields||{}))if(!list.has(key)&&/^custom_[a-z0-9_]+$/.test(key))
      list.set(key,{key,label:key.slice(7).replaceAll('_',' '),type:'text'});
    return [...list.values()];
  }
  function fields(p={},fixedMonth){
    const t=state.prefs?.caseTemplate;
    const cols=definitions(p,t),linked=sourceSet(t);
    function section(items){
      return `<div class="case-grid">${items.map(c=>{
        const value=p.caseFields?.[c.key]??'',id='case_'+c.key;
        const big=/notes|comment|remark|detail/i.test(c.label);
        // Changing a column's format must never clear an old value just
        // because a date or number input cannot display that value.
        let type=c.type;
        if(value&&type!=='text'){
          const test=document.createElement('input');test.type=type;test.value=value;
          if(test.value!==value)type='text';
        }
        return big?`<label class="field case-wide">${esc(c.label)}<textarea id="${id}" rows="3" maxlength="4000" autocomplete="off">${esc(value)}</textarea></label>`:
          field(esc(c.label),id,value,type,`autocomplete="off" maxlength="1000" ${type==='number'?'step="any"':''}`);
      }).join('')}</div>`;
    }
    const selected=cols.filter(c=>linked.has(c.key)),others=cols.filter(c=>!linked.has(c.key));
    const period=fixedMonth||monthly.current(),extra=monthly.fields(p,period,!!fixedMonth);
    if(!t||t.caseLoad)return `<div class="case-fields">
      ${extra}
      ${selected.length?'<b>More fields on this form</b>'+section(selected):''}
      ${!fixedMonth&&others.length?`<details><summary>Other client details · excluded from the monthly caselist</summary>${section(others)}</details>`:''}
      <p class="hint">${t?'Select Clients → Caselist to export the form.':'Choose Clients → Caselist to link your blank Excel form.'} Monthly notes stay out of calendar and CSV exports.</p>
    </div>`;
    return `<div class="case-fields">
       <p class="hint">${t?'Fields for '+esc(t.sheet)+'. Contact and visit details come from the first tab.':'Optional details for Excel. Choose Clients → Caselist to add fields from your blank workbook.'}</p>
       ${t?section(selected)+(others.length?`<details ${others.some(c=>p.caseFields?.[c.key])?'open':''}><summary>Other details · excluded from this workbook</summary>${section(others)}</details>`:''):section(others)}
       <details><summary>Monthly caselist · separate from this template</summary>${extra}</details>
       <p class="hint">Daymark keeps these details out of calendar, mileage and client CSV exports.</p></div>`;
  }
  function readFields(p={}){
    const values={...p.caseFields};
    for(const c of definitions(p,state.prefs?.caseTemplate)){
      const el=$('#case_'+c.key);
      if(!el)continue;
      if(el.validity?.badInput||!el.checkValidity())throw Error('Check '+c.label+'.');
      const value=el.value.trim();
      if(value)values[c.key]=value;else delete values[c.key];
    }
    return values;
  }
  function search(p){return [p.caseFields?.caseId,p.caseFields?.email]}
  function read(s,p,key){
    const join=(label,v)=>v?(label?label+': ':'')+v:'';
    if(key==='allPhones')return [join(p.phoneLabel,p.phone),...(p.phones||[]).map(e=>join(e.label,e.number))].filter(Boolean).join('\n');
    if(key==='officeAddress')return [ {label:p.addressLabel,address:p.address},...(p.addresses||[]) ].find(a=>/^office$/i.test(a.label))?.address||'';
    if(key==='allAddresses')return [join(p.addressLabel,p.address),...(p.addresses||[]).map(e=>join(e.label,e.address))].filter(Boolean).join('\n');
    if(/^phone\d/.test(key))return p.phones?.[Number(key.slice(5))-2]?.number||'';
    if(/^address\d/.test(key))return p.addresses?.[Number(key.slice(7))-2]?.address||'';
    if(key==='units')return String(p.units||Units.duration(s,p)/Units.minutes(s));
    if(key==='frequency')return p.frequency?Frequency.label(p):'';
    return String((standard.has(key)?p[key]:p.caseFields?.[key])??'');
  }
  function data(s,t,people,month){
    if(t.caseLoad)return monthly.data(s,t,people,month,read);
    const columns=t.columns.filter(c=>c.key);
    return {sheet:t.sheet,header:t.header,first:t.first,fields:columns.map(({col,type})=>({col,type})),
      rows:people.map(p=>columns.map(c=>cellValue(s,p,c)))};
  }
  let book=null;
  function reset(){
    const old=book;book=null;
    if(old&&!Session.locked()&&!demo)native('closeCaseExcel',old.token).catch(()=>{});
  }
  function home(){
    reset();
    const t=state.prefs.caseTemplate;
    modal('Caselist',`<div class="case-hero"><span>${ic('source')}</span><div><h3>${t?esc(t.name):'Use your own Excel form'}</h3>
      <p class="hint">${t?esc(t.sheet)+' · '+num(t.columns.filter(c=>c.key).length,'column')+' · Starts on row '+t.first:'Choose a blank .xlsx file. Daymark reads the column headings on this PC and adds the fields you select to the client form.'}</p></div></div>
      ${t?`<div class="row flow">${btn('caseOpen','Review layout','settings','btn','edit')}${btn('caseOpen','Change template','source','btn','new')}${btn('caseForget','Unlink','','link')}</div>`:''}
      <p class="hint">Use a trusted blank file without client records. Daymark fills a new copy each time. The original stays unchanged. Copies can retain the template’s headings, other sheets and author information.</p>
      ${t&&!state.visits.length?'<p class="infobox">Your template is ready. Add a client and open Caselist fields to fill in their details.</p>':''}
      ${CalendarPrivacy.enabled(state)?'<p class="warning">Turn off calendar privacy to export client details.</p>':''}`,
      btn('close','Close','','ghost')+(!t?btn('caseOpen','Choose blank workbook','source','solid','new'):
        !state.visits.length?btn('single','Add client','plus','solid'):CalendarPrivacy.enabled(state)?'':btn('caseOpen','Choose clients','right','solid','export')));
  }
  function forget(){
    delete state.prefs.caseTemplate;
    dismiss();refresh('Template unlinked. Client fields kept.');
  }
  async function open(id,button){
    const run=Session.current(),old=id==='new'?null:state.prefs.caseTemplate;
    if(!button.isConnected||demo)return;
    const controls=$$('#modal button');
    controls.forEach(b=>b.disabled=true);
    let response;
    try{response=await native('openCaseExcel',old?.link||'')}
    finally{controls.forEach(b=>b.disabled=false)}
    if(!response||run!==Session.current()||Session.locked())return;
    const next=JSON.parse(response);
    if(!dialog.open||!button.isConnected){await native('closeCaseExcel',next.token);return}
    book=next;
    if(old?.caseLoad&&monthly.valid(button.dataset.month)&&button.dataset.batch){
      book.month=button.dataset.month;
      const all=state.visits.slice().sort((a,b)=>(a.name||a.address).localeCompare(b.name||b.address));
      const part=monthly.batches(old,all,book.month)[Number(button.dataset.batch)];
      book.chosen=new Set((part||[]).map(p=>p.id));
    }
    const index=book.info.findIndex(l=>l.sheet===old?.sheet&&l.header===old?.header);
    if(id==='export'&&compatible(book.info[index],old)&&!reviewNeeded(old))return choose();
    configure(Math.max(0,index),old);
  }
  function option(key,label,current){
    return `<option value="${esc(key)}" ${key===current?'selected':''}>${esc(label)}</option>`;
  }
  // The workbook supplies possible headings. Keep the user's choices by
  // worksheet and column so a skipped field stays skipped after relaunch.
  // Existing users review any newly proposed fields before their first
  // export. Never silently add phone numbers to a previously saved form.
  const reviewNeeded=t=>t?.caseLoad&&t.formatVersion!==2;
  function compatible(sheet,t){
    if(!sheet||!t||sheet.sheet!==t.sheet||sheet.header!==t.header||!t.columns?.length)return false;
    if(sheet.caseLoad&&!t.caseLoad)return false;
    if(!t.columns.every(c=>sheet.columns.some(f=>f.col===c.col&&f.label===c.label&&(!c.key||!f.formula))))return false;
    if(t.caseLoad){
      try{validateRows(sheet,t);monthly.limits(t,[],'');}catch{return false}
      if(!sourceSet(t).has('name'))return false;
    }
    return true;
  }
  function validateRows(sheet,r){
    const {first,end,pendingFirst:a,pendingEnd:b}=r;
    if(!Number.isInteger(first)||first<=sheet.header||first>sheet.header+100)
      throw Error('Start the list within 100 rows below the headings.');
    if(!Number.isInteger(end)||end<first||end>=first+500)
      throw Error('Choose a last row at or after the first row. Use up to 500 rows per section.');
    const split=sheet.pendingFirst>0?sheet.pendingFirst-1:0;
    if(split&&end>=split)throw Error('End the first section before the divider on row '+split+'.');
    if(a!==0||b!==0){
      if(!Number.isInteger(a)||a<=end||split&&a<=split)
        throw Error('Start the second section after the first section'+(split?' and the divider on row '+split:'')+'.');
      if(!Number.isInteger(b)||b<a||b>=a+500||b>sheet.header+1200)
        throw Error('Choose 1 to 500 rows for the second section, ending by row '+(sheet.header+1200)+'.');
    }
  }
  function rowSettings(sheet,t){
    const split=(t||sheet).pendingFirst>0;
    const row=(label,id,value)=>field(label,id,value||'','number','step="1" min="'+(sheet.header+1)+'" max="'+(sheet.header+1200)+'"');
    const first=t?.first||sheet.first,end=t?.end||sheet.end||'';
    const label=t?.sectionLabel||sheet.sectionLabel||'Pending';
    return `<details id="caseRowSettings" class="case-layout-rows" ${!sheet.caseLoad||!end||split&&!(t||sheet).pendingEnd?'open':''}>
      <summary>${ic('settings')} <span>Client rows</span><span id="caseRangeSummary"></span>${ic('down')}</summary>
      <div class="case-range-body">
        <div class="case-row-pair">${row('First client row','caseFirst',first)}${row('Last client row','caseEnd',end)}</div>
        <label class="check"><input id="caseHasPending" type="checkbox" ${split?'checked':''}> Use a second section for pending clients</label>
        <div id="casePendingRows" class="case-row-pair" ${split?'':'hidden'}>
          ${row('First row in second section','casePendingFirst',t?.pendingFirst||sheet.pendingFirst)}
          ${row('Last row in second section','casePendingEnd',t?.pendingEnd||sheet.pendingEnd)}
          ${field('Section name in Daymark','caseSectionLabel',label,'text','maxlength="80" autocomplete="off"')}
        </div>
        <small class="hint">Use the row numbers in Excel. Leave out headings, totals and divider rows. These settings leave the text printed on your form unchanged.</small>
      </div></details><div id="caseRowIssue" class="error" role="alert" hidden></div>`;
  }
  function readLayout(sheet){
    const first=Number(val('caseFirst'));
    if(!$('#caseRowSettings')){
      if(!Number.isInteger(first)||first<=sheet.header||first>sheet.header+100)throw Error('Choose a first row within 100 rows below the headings.');
      return {first,end:sheet.end};
    }
    const split=$('#caseHasPending').checked;
    const setting={caseLoad:true,first,end:Number(val('caseEnd')),
      pendingFirst:split?Number(val('casePendingFirst')):0,pendingEnd:split?Number(val('casePendingEnd')):0,
      sectionLabel:split?(val('caseSectionLabel').trim()||'Pending'):''};
    if(split&&(!setting.pendingFirst||!setting.pendingEnd))throw Error('Enter the first and last client rows in the second section.');
    validateRows(sheet,setting);
    return setting;
  }
  function updateRows(sheet){
    const split=$('#caseHasPending').checked,summary=$('#caseRangeSummary'),notice=$('#caseRowIssue');
    $('#casePendingRows').hidden=!split;
    const span=(a,b)=>'Rows '+a+'–'+b+' ('+(b-a+1)+')';
    try{
      const t=readLayout(sheet);
      summary.textContent=span(t.first,t.end)+(split?'  ·  '+t.sectionLabel+' '+t.pendingFirst+'–'+t.pendingEnd+' ('+(t.pendingEnd-t.pendingFirst+1)+')':'');
      notice.textContent='';notice.hidden=true;
    }catch(e){
      summary.textContent='Check the rows';notice.hidden=false;notice.textContent=e.message;
    }
    $('#modal [data-act=caseConfirm]').disabled=!notice.hidden;
  }
  function configure(index,previous,mode){
    if(!book||!book.info[index])return home();
    const sheet=book.info[index],saved=previous?.sheet===sheet.sheet&&previous?.header===sheet.header?previous:null;
    const isMonthly=!!sheet.caseLoad||(mode?mode==='monthly':!!saved?.caseLoad);
    const t=saved&&!!saved.caseLoad===isMonthly?saved:null;
    const defaults=isMonthly?monthly.map(sheet):mapping(sheet);
    const upgrade=reviewNeeded(t);
    const cols=defaults.map(c=>{
      const before=t?.columns.find(x=>x.col===c.col&&x.label===c.label);
      if(c.formula)return {...c,key:''};
      if(before){
        const key=upgrade&&before.key==='appointmentDates'?'appointmentDateTimes':before.key;
        const extras=upgrade&&before.key==='name'&&!sourceSet(t).has('phone')?c.extras:before.extras;
        return {...c,key,source:key||before.source||c.key,extras:extras||[],join:before.join||'lines',type:before.sourceType||before.type||'text'};
      }
      return t?{...c,source:isMonthly?c.key:'',key:'',extras:[]}:c;
    });
    const selector=`<label class="field">Worksheet and heading row
      <select id="caseSheet">${book.info.map((s,i)=>option(i,s.sheet+' · Row '+s.header,index)).join('')}</select></label>
      ${sheet.caseLoad?'<span class="case-period">Monthly list</span>':`<label class="field">List type<select id="caseMode">
      ${option('standard','Client list',isMonthly?'monthly':'standard')}${option('monthly','Monthly list',isMonthly?'monthly':'standard')}</select></label>`}`;
    const typesFor=[['text','Text'],['date','Date'],['number','Number']];
    // Offer existing custom field names, never the stored values.
    const savedFields=new Map();
    for(const c of [...(state.prefs.caseTemplate?.columns||[]),...cols])
      for(const k of sources(c))if(/^custom_[a-z0-9_]+$/.test(k))savedFields.set(k,k.slice(7).replaceAll('_',' '));
    for(const p of state.visits)
      for(const k of Object.keys(p.caseFields||{}))if(/^custom_[a-z0-9_]+$/.test(k))savedFields.set(k,k.slice(7).replaceAll('_',' '));
    function options(key,extra=false){
      const group=(title,items)=>items.length?`<optgroup label="${title}">${items.map(([k,l])=>option(k,esc(l),key)).join('')}</optgroup>`:'';
      return (isMonthly?group('Monthly details',Object.entries(monthly.roles)):'')+
        group('Client details',builtin.filter(([k])=>!isMonthly||!Object.hasOwn(monthly.roles,k)))+
        group('Caselist fields',common)+group('Saved custom fields',[...savedFields])+
        (extra?'':option('custom','Own caselist field',key));
    }
    const controls=cols.map((c,i)=>{
      const source=(isMonthly?c.source:'')||c.key||'';
      const key=source.startsWith('custom_')&&(source===customKey(c.label,c.col)||!savedFields.has(source))?'custom':source;
      const label=esc(c.label);
      const include=isMonthly?`<input type="checkbox" data-case-col="${c.col}" aria-label="Include ${label}" ${c.key?'checked':''} ${c.formula?'disabled':''}>`:'';
      return `<div class="case-mapline" data-column="${i}">
        <div>${include}<small>${c.col}</small><b>${label}</b></div>
        <div class="case-cell-fields"><select aria-label="Source for ${label}" data-source ${c.formula?'disabled':''}>
          ${option('',c.formula?'Keep formula':'Leave blank',key)}${options(key)}
        </select><div class="case-extras"></div>
          <label class="case-join" hidden>Separate with<select data-case-join aria-label="Separate values for ${label}">
            ${option('lines','New line',c.join||'lines')}${option('comma','Comma',c.join)}${option('space','Space',c.join)}
          </select></label>
        </div>
        <div class="case-col-type"><button type="button" class="link" data-case-add aria-label="Add a field to ${label}">${ic('plus')}Add field</button>
          <select data-type aria-label="Format for ${label}">${typesFor.map(([k,l])=>option(k,l,c.type)).join('')}</select><small class="case-type-info"></small></div>
      </div>`;
    }).join('');
    modal(isMonthly?'Monthly client list':'Match caselist columns',`<div class="case-top case-layout-top">${selector}</div>
      ${isMonthly?rowSettings(sheet,t):`<div class="case-standard-start">${field('First client row','caseFirst',t?.first||sheet.first,'number','min="'+(sheet.header+1)+'" max="'+(sheet.header+100)+'" step="1"')}<p class="hint">Choose <b>Monthly list</b> above to include visit dates, monthly notes or a second section.</p></div>`}
      ${upgrade?'<p class="infobox">Review your monthly list once before exporting. Check the phone number under the name and start times in the appointment column. Remove any field you don’t want to share.</p>':''}
      <div class="case-guide"><p class="hint">${isMonthly?'Check the matching fields and uncheck columns to skip. ':''}Choose <b>Add field</b> to put more than one item in the same Excel cell.</p>
        <button type="button" id="caseRestore" class="link">Restore defaults</button></div>
      <div class="case-mapping"><div class="case-mapline eyebrow"><span>Excel heading</span><span>Fill with</span><span>Same cell</span></div>${controls}</div>
      <p class="hint">Daymark saves the link and your choices locally. Export fills a new copy. The original workbook stays unchanged.</p>`,
      btn('caselist','Back','left','ghost')+btn('caseConfirm','Save template','check','solid',index),true);
    dialog.classList.add('case-dialog','case-setup');
    $('#caseSheet').onchange=e=>configure(+e.target.value,previous);
    if($('#caseMode'))$('#caseMode').onchange=e=>configure(index,previous,e.target.value);
    $('#caseRestore').onclick=()=>configure(index,null,isMonthly?'monthly':'standard');
    if(isMonthly){
      for(const el of $$('#caseRowSettings input'))el.oninput=()=>updateRows(sheet);
      updateRows(sheet);
    }
    for(const row of $$('.case-mapline[data-column]')){
      const src=row.querySelector('[data-source]'),type=row.querySelector('[data-type]'),check=row.querySelector('[data-case-col]');
      const info=row.querySelector('.case-type-info'),more=row.querySelector('.case-extras');
      const add=row.querySelector('[data-case-add]'),separator=row.querySelector('.case-join');
      const col=cols[+row.dataset.column];
      function sync(){
        const on=src.value&&(!check||check.checked),combined=more.children.length>0;
        if(src.value!=='custom')type.value=types.get(src.value)||'text';
        type.disabled=!on||src.value!=='custom'||combined;
        type.hidden=type.disabled;
        info.hidden=!!on;
        info.textContent=src.disabled?'Formula':'Skipped';
        add.hidden=!on;
        more.hidden=!on||!combined;separator.hidden=more.hidden;
        row.classList.toggle('case-skipped',!on);
      }
      function addField(key=''){
        const field=document.createElement('div');
        field.className='case-cell-extra';
        field.innerHTML=`<select data-case-extra aria-label="Additional field for ${esc(col.label)}">
          ${option('','Choose field…',key)}${options(key,true)}</select>
          <button type="button" class="sq" data-case-remove aria-label="Remove additional field from ${esc(col.label)}" title="Remove this field">${ic('x')}</button>`;
        more.append(field);
        field.querySelector('button').onclick=()=>{field.remove();sync();add.focus()};
        if(!key){sync();field.querySelector('select').focus()}
      }
      add.onclick=()=>addField();
      for(const k of col.extras||[])addField(k);
      src.onchange=()=>{
        // A new primary source is a new mapping. Never leave hidden
        // extras behind when a user removes a column or changes its role.
        if(!src.value)more.replaceChildren();
        if(check)check.checked=!!src.value;
        sync();
      };
      if(check)check.onchange=()=>{
        if(check.checked&&!src.value){src.value='custom';src.focus()}
        sync();
      };
      sync();
    }
  }
  async function confirm(id,button){
    if(!book||demo)return;
    const sheet=book.info[+id],settings=readLayout(sheet);
    const keys=new Set();
    const columns=$$('.case-mapline[data-column]').map((row,i)=>{
      const c=sheet.columns[i],source=row.querySelector('[data-source]').value;
      const included=row.querySelector('[data-case-col]')?.checked!==false&&!c.formula;
      let key=source;
      if(source==='custom'){
        key=customKey(c.label,c.col);
        if(keys.has(key))key+='_'+c.col.toLowerCase();
      }
      const assignment=key;
      const extras=Array.from(row.querySelectorAll('[data-case-extra]'),el=>el.value);
      if(included&&extras.some(k=>!k))throw Error('Choose the additional field in column '+c.col+' or remove it with ×.');
      if(!included)key='';
      if(key&&[key,...extras].length!==new Set([key,...extras]).size)
        throw Error('Use each field only once in column '+c.col+'.');
      const join=row.querySelector('[data-case-join]').value;
      const sourceType=types.get(assignment)||row.querySelector('[data-type]').value;
      keys.add(key);
      return {...c,key,source:assignment,extras:assignment?extras:[],join,sourceType,type:extras.length?'text':sourceType};
    });
    if(!columns.some(c=>c.key))return fail('Choose at least one column to fill.');
    if(settings.caseLoad&&!sourceSet({columns}).has('name'))return fail('Choose Client name for one column in the monthly list.');
    const run=Session.current(),before=state.prefs.caseTemplate;
    const t={link:book.link,name:book.name,sheet:sheet.sheet,header:sheet.header,...settings,columns,formatVersion:2};
    state.prefs.caseTemplate=t;
    button.disabled=true;
    const saved=await Session.save();
    if(run!==Session.current()||Session.locked())return;
    if(!saved||hasError){
      if(before)state.prefs.caseTemplate=before;else delete state.prefs.caseTemplate;
      button.disabled=false;return fail('Could not save your template. Please retry.');
    }
    if(!button.isConnected||!dialog.open)return;
    snack('Caselist fields ready in each client record');
    if(state.visits.length&&!CalendarPrivacy.enabled(state))choose();else home();
  }
  function consent(t){
    const keys=[...sourceSet(t)],items=[];
    if(keys.includes('name'))items.push('names');
    if(keys.some(k=>/phone/i.test(k)))items.push('phone numbers');
    if(keys.some(k=>/address/i.test(k)))items.push('addresses');
    if(keys.some(k=>k==='appointmentDateTimes'))items.push('visit times');
    return 'This copy is unencrypted'+(items.length?' and includes '+items.join(', '):'')+'. It may retain branding, author details and other sheets. I’ll keep it private.';
  }
  function choose(){
    if(!book||demo||CalendarPrivacy.enabled(state))return home();
    const t=state.prefs.caseTemplate;
    const people=state.visits.slice().sort((a,b)=>(a.name||a.address).localeCompare(b.name||b.address));
    const cols=t.columns.filter(c=>c.key);
    if(t.caseLoad)return monthlyChoose(t,people);
    const extra=[...sourceSet(t)].filter(k=>!standard.has(k));
    const entries=people.map((p,i)=>{
      const missing=extra.filter(k=>!p.caseFields?.[k]);
      return `<div class="case-person"><label class="check"><input type="checkbox" class="case-include" data-id="${esc(p.id)}" ${!book.chosen||book.chosen.has(p.id)?'checked':''}>
        <span><b>${esc(p.name||p.address)}</b><small>${p.area?'Area '+p.area:'Unassigned'}${missing.length?' · '+missing.length+(missing.length===1?' optional field blank':' optional fields blank'):''}</small></span></label>
        ${btn('casePerson','Edit fields','edit','link',p.id)}</div>`;
    }).join('');
    modal('Export caselist',`<div class="case-hero"><span>${ic('source')}</span><div><h3>${esc(t.name)}</h3>
      <p class="hint">${esc(t.sheet)} · ${num(cols.length,'column')} · Row ${t.first} onward</p></div></div>
      <div class="between"><b id="caseCount" aria-live="polite"></b><div class="row">${btn('caseAll','Select all','','link','yes')}${btn('caseAll','Clear','','link','no')}</div></div>
      <div class="case-people">${entries}</div>
      <details class="case-preview"><summary>Preview the first selected row</summary><div id="caseExample"></div></details>
      <div id="caseLimit" class="hint"></div>
      <label class="check case-consent"><input type="checkbox" id="caseConsent">${consent(t)}</label>`,
      btn('caseRemap','Layout','settings','btn')+btn('close','Cancel','','ghost')+btn('caseSave','Save Excel copy','export','solid'),true);
    dialog.classList.add('case-dialog');
    for(const input of $$('.case-include,#caseConsent'))input.onchange=()=>{
      if(input.id!=='caseConsent')$('#caseConsent').checked=false;
      update();
    };
    update();
    $('.case-people').scrollTop=book.scroll||0;
  }
  function monthlyChoose(t,people){
    book.month=book.month||monthly.current();
    const period=book.month,split=monthly.hasPending(t);
    const batches=monthly.batches(t,people,period);
    const batchControl=batches.length>1?`<label class="case-batch">Select by copy
      <select id="caseBatch">${option('','Custom selection','')}${batches.map((part,i)=>{
        const {regular,pending}=monthly.limits(t,part,period);
        return option(i,'Copy '+(i+1)+' of '+batches.length+' · '+(split?regular+' regular · '+pending+' '+monthly.section(t):num(regular,'client')),-1);
      }).join('')}</select></label>`:'';
    const entries=people.map(p=>{
      const pending=monthly.isPending(t,p,period);
      const count=monthly.dates(state,p,period).length;
      return `<div class="case-person"><label class="check"><input type="checkbox" class="case-include" data-id="${esc(p.id)}" ${!book.chosen||book.chosen.has(p.id)?'checked':''}>
        <span><b>${esc(p.name||p.address)}</b><small>${p.name?'':'Name missing · '}${pending?esc(monthly.section(t)):p.area?'Area '+p.area:'Unassigned'} · ${num(count,'booking')}</small></span></label>
        ${btn('casePerson','Edit fields','edit','link',p.id)}</div>`;
    }).join('');
    modal('Export monthly caselist',`<div class="case-month-head"><div><h3>${esc(t.sheet)}</h3>
        <p class="hint">${esc(t.name)}</p></div>${monthly.monthPicker(period,'caseExportMonth')}</div>
      ${batchControl}
      <div class="between case-count-row"><b id="caseCount" aria-live="polite"></b><div class="row">${btn('caseAll','Select all','','link','yes')}${btn('caseAll','Clear','','link','no')}</div></div>
      <div class="case-people">${entries}</div>
      <div id="caseLimit" class="hint"></div>
      <details class="case-preview"><summary>Preview selected rows</summary><div id="caseMonthlyPreview"></div></details>
      <label class="check case-consent"><input type="checkbox" id="caseConsent">${consent(t)}</label>`,
      btn('caseRemap','Layout','settings','btn')+btn('close','Cancel','','ghost')+btn('caseSave','Save Excel copy','export','solid'),true);
    dialog.classList.add('case-dialog','case-monthly');
    const pick=$('#caseBatch');
    if(pick){
      pick.onchange=()=>{
        if(pick.value==='')return;
        const ids=new Set(batches[Number(pick.value)].map(p=>p.id));
        for(const row of $$('.case-include'))row.checked=ids.has(row.dataset.id);
        $('#caseConsent').checked=false;update();
      };
    }
    for(const input of $$('.case-include,#caseConsent'))input.onchange=()=>{
      if(input.id!=='caseConsent')$('#caseConsent').checked=false;
      update();
    };
    $('#caseExportMonth').onchange=e=>{
      const m=e.target.value;
      if(!monthly.valid(m)||!e.target.checkValidity()){e.target.value=period;return}
      remember();book.month=m;choose();
    };
    update();$('.case-people').scrollTop=book.scroll||0;
  }
  function monthlyUpdate(t,people,columns){
    const m=book.month,{regular,pending,maximum,other,overflow}=monthly.limits(t,people,m);
    const missing=people.some(p=>!p.name?.trim());
    const pick=$('#caseBatch');
    if(pick){
      const ids=new Set(people.map(p=>p.id));
      const all=$$('.case-include').map(input=>get(input.dataset.id)).filter(Boolean);
      const page=monthly.batches(t,all,m).findIndex(b=>b.length===ids.size&&b.every(p=>ids.has(p.id)));
      pick.value=page<0?'':String(page);
    }
    $('#caseCount').textContent=regular+' / '+maximum+(monthly.hasPending(t)?' regular · '+pending+' / '+other+' '+monthly.section(t):' clients');
    $('#caseLimit').className=overflow||missing?'error':'hint';
    $('#caseLimit').textContent=overflow?'Choose one copy above or uncheck some clients. Save each copy under a different name.':
      missing?'Select Edit fields to fill in missing names or leave those clients out.':
      monthly.label(m)+(columns.some(c=>sources(c).some(k=>k==='appointmentDates'||k==='appointmentDateTimes'))?' · Scheduled dates include repeat visits.':'')+' Check the preview before saving.';
    const preview=$('#caseMonthlyPreview');
    const show=()=>{
      if(!preview.parentElement.open){preview.replaceChildren();return}
      if(!people.length){preview.textContent='Select a client to preview.';return}
      let a=t.first,b=t.pendingFirst;
      const rows=people.slice().sort((p,q)=>Number(monthly.isPending(t,p,m))-Number(monthly.isPending(t,q,m)));
      preview.innerHTML=rows.map(p=>{
        const values=monthly.values(state,p,m,columns,read),isPending=monthly.isPending(t,p,m),idx=isPending?b++:a++;
        const place=idx>(isPending?t.pendingEnd:t.end)?'No space':'Row '+idx;
        return `<section><strong>${place}${isPending?' · '+esc(monthly.section(t)):''}</strong>${columns.map((c,i)=>`<div><b>${esc(c.label)}</b><span>${esc(values[i]||'—')}</span></div>`).join('')}</section>`;
      }).join('');
    };
    preview.parentElement.ontoggle=show;
    show();
    $('[data-act=caseSave]').disabled=!people.length||missing||overflow||!$('#caseConsent').checked;
  }
  function remember(){
    if(!book||!$('.case-people'))return;
    book.chosen=new Set(selected().map(p=>p.id));
    book.order=Array.from(book.chosen);
    book.scroll=$('.case-people').scrollTop;
  }
  function casePerson(id){
    if(!book||demo||CalendarPrivacy.enabled(state))return;
    remember();
    const p=state.visits.find(p=>p.id===id);
    if(!p)return choose();
    const i=book.order.indexOf(p.id);
    book.next=i>=0?book.order[i+1]:null;
    modal('Caselist fields',`<div class="case-hero"><span>${ic('user')}</span><div><h3>${esc(p.name||p.address)}</h3>
      <p class="hint">${esc([p.name&&p.address,p.phone].filter(Boolean).join(' · '))}</p></div></div>
      ${state.prefs.caseTemplate?.caseLoad&&!p.name?.trim()?field('Missing client name','caseMissingName','','text','maxlength="150" required autocomplete="off"'):''}
      ${fields(p,state.prefs.caseTemplate?.caseLoad?book.month:null)}`,
      btn('caseBack','Back','left','ghost')+(book.next?btn('caseNext','Save &amp; next','right','btn',p.id):'')+
      btn('caseApply','Save &amp; return','check','solid',p.id),true);
    dialog.classList.add('case-dialog');
    monthly.mount(p,state.prefs.caseTemplate?.caseLoad?book.month:null);
  }
  async function applyPerson(id,button){
    if(!book||demo||CalendarPrivacy.enabled(state))return;
    const run=Session.current(),p=state.visits.find(p=>p.id===id);
    if(!p)return choose();
    const next=button.dataset.act==='caseNext'&&book.next;
    const months=monthly.readMonths(p),values=readFields(p);
    if($('#caseMissingName')){
      const value=val('caseMissingName').trim();
      if(!value){$('#caseMissingName').focus();return fail('Enter the client name or go back and uncheck this client.')}
      p.name=value;
    }
    p.caseFields=values;
    if(months)p.caseMonths=months;
    const controls=$$('#modal button:enabled,#modal input:enabled,#modal textarea:enabled');
    controls.forEach(b=>b.disabled=true);
    const ok=await Session.save();
    if(Session.current()!==run||Session.locked())return;
    controls.forEach(b=>b.disabled=false);
    if(!ok||hasError)return fail('Changes are in memory. Retry saving before closing Daymark.');
    if(tab==='clients')Clients.afterPaint();
    if(!dialog.open||!button.isConnected||!book)return;
    if(next)casePerson(next);else choose();
  }
  function selected(){
    const people=new Map(state.visits.map(p=>[p.id,p]));
    return $$('.case-include:checked').map(el=>people.get(el.dataset.id)).filter(Boolean);
  }
  function update(){
    const t=state.prefs.caseTemplate,people=selected(),columns=t.columns.filter(c=>c.key),n=people.length;
    if(t.caseLoad)return monthlyUpdate(t,people,columns);
    const tooMany=n>500||n*columns.length>30000;
    $('#caseCount').textContent=n+' of '+state.visits.length+' selected';
    $('#caseLimit').textContent=tooMany?'Choose up to '+Math.min(500,Math.floor(30000/columns.length))+' clients per copy.':
      t.end&&t.first+n-1>t.end?'Your selection extends beyond the detected formatted rows. Check the form size before saving.':
      'Only mapped fields are included. Empty fields stay blank. Existing entries and formulas are protected.';
    $('#caseExample').innerHTML=n?columns.map(c=>`<div><b>${esc(c.label)}</b><span>${esc(cellValue(state,people[0],c)||'—')}</span></div>`).join(''):'Select a client to preview.';
    $('[data-act=caseSave]').disabled=!n||tooMany||!$('#caseConsent').checked;
  }
  function toggle(id){
    for(const item of $$('.case-include'))item.checked=id==='yes';
    $('#caseConsent').checked=false;
    update();
  }
  async function save(_,button){
    if(!book||demo||CalendarPrivacy.enabled(state)||!$('#caseConsent')?.checked||!button.isConnected)return;
    const t=state.prefs.caseTemplate,people=selected();
    if(!people.length||t.link!==book.link)return;
    if(!compatible(book.info.find(l=>l.sheet===t.sheet&&l.header===t.header),t))return fail('Review the layout before saving this copy.');
    if(t.caseLoad&&people.some(p=>!p.name?.trim()))return fail('Add a name in the client record or deselect clients without a name.');
    const request=data(state,t,people,book.month);
    const pick=$('#caseBatch');
    const batch=pick&&pick.value!==''?Number(pick.value)+1:0;
    const total=pick?pick.options.length-1:0;
    if(batch)request.copy=batch;
    if([...request.rows,...(request.pending||[])].some(r=>r.every(v=>!v.trim())))return fail('At least one client has no values in the selected columns. Review the columns or client selection.');
    const run=Session.current();
    const controls=$$('#modal button:enabled,#modal input:enabled,#modal select:enabled');
    controls.forEach(b=>b.disabled=true);
    try{
      const done=await native('saveCaseExcel',JSON.stringify({token:book.token,...request}));
      if(run!==Session.current()||Session.locked()||!button.isConnected)return;
      if(done==='saved'){
        book=null;
        if(batch&&batch<total){
          modal('Copy '+batch+' of '+total+' saved',`<p>Saved ${num(people.length,'client')} for ${esc(monthly.label(request.month))}. Keep the unencrypted file private.</p>
            <p class="hint">Review the next group before saving it under a separate name.</p>`,
            btn('close','Done','','ghost')+btn('caseOpen','Review copy '+(batch+1),'right','solid','export'));
          const more=$('#modal [data-act=caseOpen]');
          more.dataset.batch=String(batch);more.dataset.month=request.month;
        }else{dismiss();snack('Excel copy saved for '+num(people.length,'client')+'. Keep it private.')}
      }
    }finally{
      controls.forEach(b=>b.disabled=false);
    }
  }
  if(typeof document!=='undefined'){
    dialog.addEventListener('close',()=>{if(!dialog.open&&book)reset()});
    Object.assign(actions,{caselist:home,caseOpen:open,caseForget:forget,caseConfirm:confirm,caseAll:toggle,caseSave:save,
      casePerson,caseApply:applyPerson,caseNext:applyPerson,caseBack:choose,
      caseRemap(){if(!book)return home();remember();const t=state.prefs.caseTemplate;configure(book.info.findIndex(l=>l.sheet===t.sheet&&l.header===t.header),t)}});
  }
  return {fields,readFields,mountFields:monthly.mount,readMonths:monthly.readMonths,search,reset,mapping,definitions,read,data,suggest};
})();
if(typeof module!=='undefined')module.exports=CaseList;
