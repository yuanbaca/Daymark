// A linked CSV is a read-only input. Keep only accepted rows in the
// encrypted working file so a local edit can survive the next comparison.
const CsvSource = (() => {
  'use strict';
  const norm = x => String(x ?? '').trim().toLowerCase().replace(/\s+/g,' ');
  const textFields = ['name','phone','phoneLabel','address','addressLabel','county','notes'];
  const labels = {name:'Name',phone:'Phone',phoneLabel:'Phone label',phones:'Additional numbers',address:'Address',addressLabel:'Address label',addresses:'Additional locations',county:'County',notes:'Notes',location:'Coordinates',frequency:'Frequency',frequencyStart:'Track from',weeklyCount:'Visits per week',differentWeeks:'Separate weeks',units:'Units per appointment'};
  const coord = p => Number.isFinite(p?.lat) && Number.isFinite(p?.lon) ? p.lat+', '+p.lon : '';
  const ident = row => norm(row.clientId || row.csvId);
  const values = p => [norm(p.name),norm(p.address),norm(p.phone).replace(/\D/g,'')];
  const same = (a,b) => JSON.stringify(a)===JSON.stringify(b);

  function parseSource(csv,settings) {
    const {rows,errors}=Intake.parse(csv,{source:true,state:settings});
    if(errors.length) throw Error(errors.slice(0,5).join('\n'));
    if(rows.length>1000)throw Error('Link a CSV with at most 1,000 clients.');
    const ids=new Set(), seen=new Map();
    for(const [i,row] of rows.entries()){
      if(row.name.length>150||row.phone.length>60||row.address.length>500||
        (row.county||'').length>80||row.notes.length>4000||(row.clientId||'').length>100)
          throw Error('A field is too long in client row '+(i+1)+'. Check the original spreadsheet.');
      const id=ident(row), signature=JSON.stringify(values(row));
      if(id&&ids.has(id))throw Error('Repeated Client ID in client row '+(i+1)+'. Give each client a unique ID.');
      if(seen.has(signature)&&(!id||!seen.get(signature)))throw Error('Duplicate contact in client row '+(i+1)+'. Remove duplicate rows or give each contact a distinct Client ID.');
      if(id)ids.add(id);
      seen.set(signature,id);
      row.county=M.county(row.county);
    }
    return rows;
  }

  // Keep the accepted file snapshot separate from the editable contacts.
  // A file can supply a place, never its internal ID, match or booked visits.
  function localList(field,list){
    return list.map(({slot,...item})=>field==='phones'?item:{matched:'',...item,id:item.id||M.record().id});
  }
  function extraChanges(field,current,old,row){
    const incoming=row[field],prior=old?.[field]||[];
    if(!incoming?.length||same(incoming,prior))return;
    const before=current[field]||[],after=before.slice(),used=new Set();
    const phone=field==='phones',key=phone?'number':'address';
    const main=item=>item&&(phone?{phone:item.number,phoneLabel:item.label}:{...item,addressLabel:item.label});
    let conflict=false,changed=false;
    for(const [index,next] of incoming.entries()){
      const slot=next.slot??index,previous=prior.find((v,i)=>(v.slot??i)===slot);
      // Match the old number or address first, so local reordering is safe.
      // Only offer to replace an unmatched entry after a conflict review.
      const find=value=>before.findIndex((v,i)=>!used.has(i)&&v[key]===value);
      let n=find(previous?.[key]);
      if(n<0)n=find(next[key]);
      // An alternate promoted to primary is already present, including
      // when the original CSV has gaps between its numbered columns.
      if(n<0&&previous?.[key]===next[key]&&next[key]===current[phone?'phone':'address'])continue;
      if(n<0&&before[slot]&&!used.has(slot)&&(previous||!prior.length))n=slot;
      if(n>=0)used.add(n);
      if(same(previous,next))continue;
      if(n<0){
        if(after.length>=9)throw Error('A client would exceed 10 '+(phone?'phone numbers':'locations')+'. Review the CSV or remove an unused entry.');
        after.push(next);changed=true;conflict||=!!previous;
        continue;
      }
      const changes=compare(main(before[n]),main(previous),main(next),true);
      if(!changes.length)continue;
      changed=true;
      const updated={...before[n]};
      for(const change of changes){
        const {field:f,after:value}=change;
        conflict||=change.conflict;
        if(f==='phoneLabel'||f==='addressLabel')updated.label=value;
        if(f==='phone')updated.number=value;
        if(f==='address'){updated.address=value;updated.matched=''}
        if(f==='county')updated.county=value;
        if(f==='location'){updated.lat=value?next.lat:null;updated.lon=value?next.lon:null;updated.matched=''}
      }
      after[n]=updated;
    }
    if(changed)return {field,before,after,conflict};
  }

  function compare(current, old, row, nested=false) {
    const updates=[], changedAddress=row.address!==current.address&&(!old||row.address!==old.address);
    const preserveLocalAddress=!!old&&old.address===row.address&&current.address!==row.address;
    const preserveLocalPhone=!!old&&old.phone===row.phone&&current.phone!==row.phone;
    for(const f of textFields){
      const after=row[f]||'',before=current[f]||'';
      // A label describes the source value, even if a different local
      // number or address now occupies this primary or alternate slot.
      if(preserveLocalPhone&&f==='phoneLabel')continue;
      if(preserveLocalAddress&&(f==='addressLabel'||f==='county'))continue;
      // A blank source cell never clears a local entry. Coordinates and
      // county are invalidated separately if the address changes.
      if(!after||after===before||(old&&old[f]===after&&!((f==='county')&&changedAddress)))continue;
      updates.push({field:f,before,after,conflict:!!before&&(!old||old[f]!==before)});
    }
    if(!nested)for(const field of ['phones','addresses']){
      const change=extraChanges(field,current,old,row);
      if(change)updates.push(change);
    }
    for(const field of ['frequency','frequencyStart','weeklyCount','differentWeeks','units']){
      // No Units column leaves a preference alone. Clearing an existing
      // cell explicitly returns future appointments to the company default.
      const before=field==='units'?current.units??'':current[field],after=row[field];
      if(!Object.hasOwn(row,field)||after===before||old&&old[field]===after)continue;
      const conflict=field==='units'?before!==(old?.units??''):before!=null&&(!old||before!==old[field]);
      updates.push({field,before,after,conflict});
    }
    if(preserveLocalAddress)return updates;
    const incoming=coord(row), local=coord(current);
    const stale=changedAddress&&(!incoming||old&&coord(old)===incoming);
    if(stale&&local)updates.push({field:'location',before:local,after:'',conflict:false});
    else if(incoming&&incoming!==local&&(!old||coord(old)!==incoming))
      updates.push({field:'location',before:local,after:incoming,conflict:!!local&&(!old||coord(old)!==local)});
    if(changedAddress&&!row.county&&current.county)
      updates.push({field:'county',before:current.county,after:'',conflict:false});
    return updates;
  }

  function diff(visits,rows,links=[]){
    const byId=new Map(links.map(l=>[l.id,l.row]));
    const records=visits.map(p=>({p,id:p.id,old:byId.get(p.id)}));
    // Allow a user to export a manual list, edit every contact field, and
    // link that file without creating duplicate clients or losing bookings.
    const roster=typeof module!=='undefined'&&module.exports?require('./roster'):Roster;
    const ids=roster.ids(visits);
    const exported=new Map(records.map(r=>[norm(ids.get(r.id)),r]));
    const live=new Set(visits.map(p=>p.id));
    for(const link of links)if(!live.has(link.id))records.push({id:link.id,old:link.row});
    const index=new Map();
    function key(type,parts){return type+JSON.stringify(parts)}
    function keys(r){
      const [n,a,p]=values(r),id=ident(r);
      return [id?key('id',id):'',key('exact',[n,a,p]),n&&a?key('na',[n,a]):'',
        n&&p?key('np',[n,p]):'',a&&p?key('ap',[a,p]):'',p?key('phone',p):'',
        n?key('name',n):'',a?key('address',a):''];
    }
    for(const rec of records){
      for(const r of [rec.old,rec.p].filter(Boolean)){
        for(const k of keys(r).filter(Boolean)){
          if(!index.has(k))index.set(k,new Set());
          index.get(k).add(rec);
        }
      }
    }
    const entries=[], attached=new Set();
    for(const row of rows){
      let match=exported.get(ident(row)),weak=false,ambiguous=false;
      const hints=keys(row);
      for(let i=0;!match&&i<hints.length;i++){
        if(!hints[i])continue;
        const options=[...(index.get(hints[i])||[])].filter(r=>{
          const known=ident(r.old||r.p)||ident(r.p||{});
          return !known||!ident(row)||known===ident(row);
        });
        if(options.length>1){ambiguous=true;continue}
        if(options.length===1){
          // A shared address alone is not identity. Flag it as a possible
          // match instead of merging two members of the same household.
          match=options[0];weak=i>=5||ambiguous;break;
        }
      }
      if(!match){
        entries.push({kind:ambiguous?'uncertain':'add',row,mode:ambiguous?'skip':'add',updates:[]});
        continue;
      }
      if(attached.has(match.id)){
        entries.push({kind:'uncertain',row,mode:'skip',updates:[]});continue;
      }
      attached.add(match.id);
      const {p,old,id}=match;
      if(!p){
        entries.push({kind:same(old,row)?'same':'removed',row,id,old,mode:'keep',updates:[]});continue;
      }
      const updates=compare(p,old,row);
      const kind=weak?'possible':updates.some(u=>u.conflict)?'conflict':updates.length?'update':same(old,row)?'same':'link';
      const mode=weak?'skip':kind==='conflict'?'keep':'apply';
      entries.push({kind,row,p,id,old,mode,updates});
    }
    for(const r of records)if(r.p&&r.old&&!attached.has(r.id))entries.push({kind:'missing',p:r.p,id:r.id,old:r.old,mode:'keep',updates:[]});
    return entries;
  }

  // Always stage the merge on a copy. No scheduling, history, availability
  // or call-status fields are read from the spreadsheet.
  function applyPlan(original,entries,file){
    const s={...original,visits:original.visits.map(p=>({...p})),targets:{...original.targets}};
    const contacts=new Map(s.visits.map(v=>[v.id,v])), links=[], toAssign=[];
    const moved=new Set(), modified=new Set();
    let added=0,updated=0;
    for(const entry of entries){
      const {row,id,old,mode,kind,updates}=entry;
      if(kind==='missing')continue; // Keep the person. Forget only the source association.
      if(mode==='skip'){
        if(old)links.push({id,row:old});
        continue;
      }
      if(mode==='add'){
        const {clientId,...fields}=row;
        for(const f of ['phones','addresses'])if(fields[f])fields[f]=localList(f,fields[f]);
        const p=M.record({...fields,csvId:clientId||''});
        links.push({id:p.id,row});
        toAssign.push(p);added++;modified.add(p.id);continue;
      }
      const p=contacts.get(id);
      links.push({id,row});
      if(!p)continue;
      if(row.clientId)p.csvId=row.clientId;
      if(mode==='keep'||!updates.length)continue;
      for(const change of updates){
        const {field,after}=change;
        if(field==='location'){
          p.lat=after?row.lat:null;p.lon=after?row.lon:null;p.matched='';
          moved.add(id);
        }else{
          p[field]=field==='phones'||field==='addresses'?localList(field,after):after;
          if(field==='address'){p.matched='';moved.add(id)}
        }
      }
      if(p.frequency&&!p.frequencyStart)p.frequencyStart=M.iso(new Date()).slice(0,7)+'-01';
      modified.add(id);updated++;
    }
    if(s.visits.length+added>1000)throw Error('This would exceed 1,000 clients. Select fewer additions.');
    if(moved.size){
      s.visits=s.visits.filter(p=>!moved.has(p.id));
      for(const id of moved)toAssign.push(contacts.get(id));
      for(const key of Object.keys(s.targets))if(!s.visits.some(p=>p.area===+key))delete s.targets[key];
    }
    if(toAssign.length)M.assign(s,toAssign);
    const count=s.visits.filter(p=>modified.has(p.id)&&!M.isLocated(p)).length;
    s.source={token:file.token,name:file.name,synced:new Date().toISOString(),links};
    return {s,added,updated,count};
  }

  let active=null, generation=0;
  function reset(){active=null;generation++}
  const manageButton=()=>btn('sourceOpen','CSV source','','ghost');
  function open(){
    if(demo)return Tour.fileHint();
    reset();
    const file=state.source;
    const previous=file?`<div class="infobox source-name"><b>${esc(file.name)}</b>
      <p>${file.links.length} linked · Last synced ${esc(new Date(file.synced).toLocaleString())}</p></div>`:'';
    modal('Linked CSV',`${previous}
      <p>${file?'Daymark checks this file at startup. Save edits in your spreadsheet, then check again here.':'Link one client spreadsheet. Daymark checks it when you open the app, and you can check again at any time.'}</p>
      <p class="hint">Use a UTF-8 CSV with an Address column. Add a unique Client ID for each person so phone and address changes match reliably. Otherwise Daymark compares names, addresses and phone numbers.</p>
      <p class="warning">Daymark only reads this file. The original CSV is outside the encrypted app and remains readable wherever you store it. Keep it in a private folder.</p>
      <p class="hint">Use a Daymark client export here or start from the template. Keep Client IDs intact. Bookings and call status stay in Daymark. Address lookup is a separate step.</p>
      <details><summary>More numbers and meeting places</summary>
        <p class="hint">Use Phone Label and Address Label for the main entries. Add Phone 2 and Phone 2 Label for another number. Add Location 2 and Location 2 Label for a separate meeting address. Address 2 means an apartment or suite.</p>
        <p class="hint">Optional columns include Location 2 County, Location 2 Latitude and Location 2 Longitude. Repeat with numbers up to 10. To remove an entry, edit the client in Daymark.</p></details>
      <p class="hint">Frequency accepts once, twice, three, weekly or as needed. Add Weekly Count for multiple visits per week. Units sets the length of future appointments in ${Units.minutes(state)}-minute units. A blank Units cell uses the company default. Omit that column to keep local preferences.</p>
      <div class="between">${btn('template','CSV template','export','link')}${file?btn('sourceUnlink','Unlink file','','link'):''}</div>`,
      (file?btn('sourcePick','Choose another CSV','','btn')+btn('sourceCheck','Check now','','solid'):btn('close','Cancel','','ghost')+btn('sourcePick','Choose CSV','','solid')));
  }

  function chooseOptions(e,index){
    const choices={
      add:[['add','Add client'],['skip','Later']],
      possible:[['skip','Later'],['apply','Update match'],['add','Add separately']],
      uncertain:[['skip','Later'],['add','Add separately']],
      conflict:[['keep','Keep local'],['apply','Use CSV']],
      update:[['apply','Use CSV'],['keep','Keep local']],
      removed:[['keep','Keep removed'],['add','Restore']],
      link:[['apply','Link existing'],['skip','Later']]
    };
    if(!choices[e.kind])return '<small>Keep client</small>';
    return `<select data-source-row="${index}" aria-label="Decision for ${esc(e.row.name||e.row.address)}">${choices[e.kind].map(([v,l])=>`<option value="${v}" ${e.mode===v?'selected':''}>${l}</option>`).join('')}</select>`;
  }
  function rowView(e,i){
    const words={add:'New client',possible:'Check match',uncertain:'Ambiguous match',link:'Existing client',
      update:'Changed',conflict:'Local conflict',missing:'Missing from CSV',removed:'Removed locally'};
    const r=e.row||e.p;
    const title=`<b>${esc(r.name||r.address)}</b>${r.clientId?'<small> · '+esc(r.clientId)+'</small>':''}`;
    const list=items=>items?.map(v=>[v.label,v.number||v.address,v.county,coord(v)].filter(Boolean).join(' · ')).join(' / ')||'';
    const str=(v,f)=>Array.isArray(v)?list(v)||'None':f==='units'?(v?'':'Company default · ')+Units.preferred(state,{units:v}):
      typeof v==='boolean'?(v?'Yes':'No'):v===''&&f==='frequency'?'As needed':v??'blank';
    const text=e.updates.map(u=>`<div>${u.conflict?'<b>Local edit · </b>':''}${labels[u.field]} <del>${esc(str(u.before,u.field))}</del> → <b>${esc(u.field==='location'&&!u.after?'Needs review':str(u.after,u.field))}</b></div>`).join('');
    const locationChanged=e.updates.some(u=>u.field==='address'||u.field==='location'||u.field==='addresses');
    const extra=locationChanged?'<small>Check the location and area after applying. Booking times stay fixed.</small>':'';
    const details=e.kind==='missing'?'Kept in Daymark, including appointments.':
      e.kind==='uncertain'?'Add a unique Client ID or choose to add this person separately.':
      e.kind==='possible'?'Confirm the match with '+esc(e.p.name||e.p.address)+' before updating.':'';
    return `<tr><td><small>${words[e.kind]}</small>${title}<small>${esc(r.address)}${r.phone?' · '+esc(r.phone):''}</small></td>
      <td>${details}${text||(!details?esc([r.phoneLabel,r.addressLabel,list(r.phones),list(r.addresses),r.county,coord(r),r.frequency==='weekly'?(r.weeklyCount||1)+' per week':r.frequency,r.frequencyStart,r.differentWeeks?'Separate weeks':'',Object.hasOwn(r,'units')||e.kind==='add'?str(r.units,'units'):'',r.notes].filter(Boolean).join(' · ')||'No other details'):'')}${extra}</td>
      <td>${chooseOptions(e,i)}</td></tr>`;
  }
  function preview(file,entries,linking){
    const visible=entries.filter(e=>e.kind!=='same');
    const missed=visible.filter(e=>e.kind==='missing').length;
    const conflicts=visible.filter(e=>['conflict','possible','uncertain','removed'].includes(e.kind)).length;
    const added=visible.filter(e=>e.kind==='add').length;
    const dirty=visible.length-added-missed;
    active={file,entries,demo,original:state};
    modal('Review CSV changes',`<div class="source-name"><b>${esc(file.name)}</b><p>${added} new · ${dirty} to review · ${missed} missing · ${entries.length-visible.length} unchanged</p></div>
      ${conflicts?'<p class="warning">Review possible matches and conflicting edits. Keep local preserves your current details. Use CSV applies the listed changes, including any conflicting notes.</p>':''}
      ${visible.length?`<div class="scroll source-table"><table><thead><tr><th>Client</th><th>Details</th><th>Action</th></tr></thead><tbody>${entries.map((e,i)=>e.kind==='same'?'':rowView(e,i)).join('')}</tbody></table></div>`:'<p>The CSV has no changes.</p>'}
      <p class="hint">Blank Units cells use the company default. Other blank cells leave existing details intact. Existing bookings keep their length. Address changes may require a new map lookup. Missing clients stay on your list. Later asks again at the next check.</p>`,
      btn('close','Cancel','','ghost')+btn('sourceApply',linking?'Link & apply':'Apply choices','','solid'),true);
    for(const control of $$('[data-source-row]'))control.onchange=()=>{entries[+control.dataset.sourceRow].mode=control.value};
  }
  async function check(pick=false,manual=false){
    if(demo||!pick&&!state.source)return;
    if(busy)return;
    const current=++generation, original=state;
    const token=pick?'':state.source.token;
    let result;
    try{
      if(manual)modal('Checking CSV','<p>Reading the saved spreadsheet…</p>');
      const raw=await native(pick?'sourcePick':'sourceRead',token);
      if(current!==generation||original!==state)return;
      if(!raw){if(manual&&dialog.open)open();return}
      result=JSON.parse(raw);
      if(result.error)throw Error(result.error);
      const rows=parseSource(result.csv,state);
      const file={name:result.name,token:result.token};
      const entries=diff(state.visits,rows,pick?[]:state.source.links);
      if(!pick&&entries.every(e=>e.kind==='same')){
        if(manual&&dialog.open){dismiss();snack('The linked CSV is up to date.')}
        return;
      }
      // An automatic check must never replace an active booking or edit dialog.
      if((!manual&&dialog.open)||(manual&&(!dialog.open||$('#mt')?.textContent!=='Checking CSV'))){
        if(!manual)snack('Your CSV changed. Open Linked CSV to review it.');
        return;
      }
      preview(file,entries,pick);
    }catch(err){
      if(current!==generation||original!==state)return;
      if(!manual&&dialog.open){snack('CSV check failed. Open Linked CSV to try again.');return}
      if(manual&&(!dialog.open||$('#mt')?.textContent!=='Checking CSV'))return;
      modal('Could not check CSV',`<p class="source-name">${esc(err.message)}</p><p class="hint">Your list and appointments are unchanged.</p>`,btn('close','Close','','ghost')+manageButton());
    }
  }
  function apply(){
    if(demo||!active||active.original!==state||active.demo!==demo)return fail('Check the CSV again to refresh this preview.');
    const {file,entries}=active;
    const {s,added,updated,count}=applyPlan(state,entries,file);
    Object.assign(state,{visits:s.visits,active:s.active,targets:s.targets,source:s.source});
    reset();filter='all';tab='plan';day=chosen();dismiss();
    refresh(added+' added · '+updated+' updated'+(count?' · '+count+' need locations':' · CSV linked'));
    if(count)modal('Locate new addresses',`<p>${count} new or changed ${count===1?'client needs a location':'clients need locations'} before grouping.</p><p class="hint">Enter coordinates in Needs review, or review unlocated addresses using the offline map.</p>`,
      btn('close','Later','','ghost')+btn('resolve','Review addresses','','solid'));
  }
  function unlink(){
    modal('Unlink this CSV?','<p>Stop checking the spreadsheet. All clients, existing bookings and the original file stay in place.</p>',
      btn('sourceOpen','Back','','ghost')+btn('sourceDetach','Unlink CSV','','solid'));
  }
  if(typeof actions!=='undefined')Object.assign(actions,{
    sourceOpen:open,sourcePick:()=>check(true,true),sourceCheck:()=>check(false,true),sourceApply:apply,sourceUnlink:unlink,
    sourceDetach(){reset();delete state.source;dismiss();refresh('CSV unlinked. Clients and bookings kept.')}
  });
  // A delayed close event from an unrelated dialog must not cancel a new
  // automatic read. Manual reads also check that their dialog is still open.
  if(typeof dialog!=='undefined')dialog.addEventListener('close',()=>{if(!dialog.open&&active)reset()});
  return {open,check:()=>check(false,false),reset,parseSource,diff,applyPlan};
})();
if(typeof module!=='undefined')module.exports=CsvSource;
