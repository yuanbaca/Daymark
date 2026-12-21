'use strict';
// A draft report lives only in this dialog. No client names, coordinates or addresses
// are used in it. The original encrypted log remains authoritative for daily totals.
const MileageTrip=(()=>{
  const tenths=v=>Math.round(Number(v)*10);
  const fixed=n=>(n/10).toFixed(1),display=n=>fixed(n)+' mi';
  function number(value,optional=false,odo=false){
    const s=String(value??'').trim();
    if(optional&&!s)return null;
    if(!(odo?/^\d{1,7}(\.\d)?$/:/^\d{1,4}(\.\d)?$/).test(s))
      throw Error(odo?'Enter an odometer reading with up to one decimal place.':'Enter miles from 0 to 9999.9 with up to one decimal place.');
    return tenths(s);
  }
  function capacity(info){
    if(!Number.isInteger(info.firstRow)||info.firstRow<1||!Number.isInteger(info.rowCount)||info.rowCount<1)
      throw Error('Reopen the blank mileage workbook to check the available trip rows.');
    return info.rowCount;
  }
  function check(days,info,approved){
    const limit=capacity(info);
    const lines=[];
    let gross=0,net=0,allocated=0,commute=0;
    for(const d of days){
      if(!d.include)continue;
      let total=0;
      for(const row of d.parts){
        const position=info.firstRow+lines.length;
        if(lines.length>=limit)throw Error('The form holds '+limit+' trip rows. Deselect days and save the rest in another copy.');
        const miles=number(row.miles),less=number(row.commute,true),other=number(row.allocated,true);
        const start=number(row.start,true,true),stop=number(row.stop,true,true);
        const issue=msg=>{throw Error(d.date+' · '+msg)};
        if((start==null)!==(stop==null))issue('Enter both odometer readings or leave both blank.');
        if(start!=null&&info.noOdo?.includes(position))issue('The stop cell on row '+position+' is protected. Leave both readings blank.');
        if(start!=null&&stop-start!==miles)issue('The odometer difference must equal the miles driven.');
        if((less||0)+(other||0)>miles)issue('Commute and allocated miles exceed distance.');
        total+=miles;commute+=less||0;allocated+=other||0;
        lines.push({date:d.date,from:row.from.trim(),to:row.to.trim(),program:row.program.trim(),
          miles:miles/10,commute:less==null?null:less/10,allocated:other==null?null:other/10,
          start:start==null?null:start/10,stop:stop==null?null:stop/10});
      }
      if(total!==tenths(d.miles))throw Error(d.date+' · Trips total '+display(total)+'. Match the saved '+display(tenths(d.miles))+' before saving.');
      gross+=total;
    }
    if(!lines.length)throw Error('Choose a mileage day to include in this copy.');
    net=gross-commute-allocated;
    return {lines,net,gross,commute,allocated,ready:info.preset==null||approved};
  }
  function part(miles='',from='',to=''){
    return {from,to,miles,commute:'',allocated:'',program:'',start:'',stop:''};
  }
  function open(date,info,back,save,active){
    const limit=capacity(info),P=MileagePlan,rows=P.month(state,date).rows;
    const days=rows.filter(r=>r.miles!=null).map(r=>{
      const plan=P.draft(state,r.date),stops=r.visits||0;
      const place=k=>({office:'Office',home:'Home',custom:'Other site'}[k]||'');
      const from=place(plan.start),end=plan.finish==='return'?from:place(plan.finish);
      const to=!stops?'':end?end+' via '+num(stops,'visit'):stops===1?'Visit 1':num(stops,'visit');
      return {...r,include:r.source==='Manual',end,from,to,parts:[part(r.miles.toFixed(1),from,to)]};
    });
    const estimates=days.filter(d=>d.source==='Estimate').length;
    const month=dateOf(date).toLocaleDateString('en-US',{month:'long',year:'numeric'});
    const money=n=>n.toLocaleString('en-US',{style:'currency',currency:'USD'});
    modal('Monthly mileage report',`<section class="mile-page stack" id="tripForm">
      <div class="between"><h3>${month}</h3><span class="hint">${esc(info.sheet)} worksheet &middot; ${money(info.rate)} per mile</span></div>
      <div id="tripSummary" class="mile-summary" role="status"></div>
      <p class="hint">Select the days to report. Open a day to edit trip labels, split its distance or enter deductions. Leave the odometer blank to use saved miles.</p>
      ${info.preset!=null?`<div class="warning"><label class="check"><input type="checkbox" id="tripReplace"><span>The template already deducts ${P.asMiles(info.preset)} on the first trip row. Replace that with the first trip’s commute shown below. A blank entry clears the old deduction.</span></label></div>`:''}
      <div class="between trip-actions">
        <div class="row"><button class="link" id="tripManual">Select manual days</button><button class="link" id="tripNone">Clear selection</button></div>
        ${estimates?`<label class="check"><input type="checkbox" id="tripEstimates">Include ${num(estimates,'estimated day')}</label>`:''}
      </div>
      <div id="tripDays"></div>
      <small>${rows.length>days.length?num(rows.length-days.length,'day')+' without miles skipped. ':''}Daymark adds no client names or addresses. Use non-identifying labels. Trip edits apply to this copy only.</small>
      <p class="warning">Review the unencrypted copy before submitting it. Other tabs and existing form details stay in the file. Complete your personal details and signatures separately.</p>
      </section>`,'<button class="ghost" id="tripBack">Back to log</button><button class="solid" id="tripWrite">'+ic('export')+'Save Excel copy</button>',true);
    dialog.classList.add('trip-dialog');
    const panel=$('#tripDays'),button=$('#tripWrite'),summary=$('#tripSummary');
    const live=()=>active()&&button.isConnected;
    let writing=false;
    const renderLine=(line,i,j,count)=>{
      const input=(key,title,placeholder='',numeric=true)=>`<label class="field">${title}<input type="text" data-key="${key}" value="${esc(line[key])}" placeholder="${esc(placeholder)}" maxlength="${numeric?9:60}" ${numeric?'inputmode="decimal"':''} autocomplete="off"></label>`;
      return `<div class="trip-leg" data-part="${j}">
        ${count>1?`<div class="between"><b>Trip ${j+1}</b><button class="link" data-do="remove">Remove trip</button></div>`:''}
        <div class="trip-fields">${input('from','From','Optional label',false)}${input('to','To','Optional label',false)}
          <div class="field">${input('miles','Miles driven','0.0').replace('<input','<input '+(count===1?'readonly':''))}
          ${count>1?'<button class="link" data-do="rest">Use remaining</button>':''}</div>
          ${input('commute','Less commute','0.0')}${input('allocated','Allocated','0.0')}</div>
        <details class="trip-extra" ${line.start||line.stop||line.program?'open':''}><summary>Odometer and project details</summary>
          <div class="trip-more">${input('start','Odometer start')}${input('stop','Odometer stop')}${input('program','Project or category','Optional',false)}</div>
        </details></div>`;
    };
    function paint(opened){
      panel.innerHTML=days.map((d,i)=>`<div class="trip-day" data-index="${i}">
        <div class="trip-heading">
          <input type="checkbox" data-choice="${i}" aria-label="Include ${d.date}" ${d.include?'checked':''}>
          <button data-do="show" aria-expanded="${opened.has(i)}"><b>${pretty(d.date)}</b><small>${d.source} &middot; ${num(d.parts.length,'trip')}</small>
            <strong>${P.asMiles(d.miles)}</strong>${ic('down')}</button>
        </div>
        <div class="trip-body" ${opened.has(i)?'':'hidden'}>
          ${d.parts.map((line,j)=>renderLine(line,i,j,d.parts.length)).join('')}
          <div class="between"><button class="link" data-do="add">${ic('plus')}Split into another trip</button>
          <small data-check>Trip distances must match the saved day.</small></div>
        </div></div>`).join('');
      review();
    }
    function review(){
      const err=$('#err');
      err.textContent='';
      button.disabled=true;
      const count=days.reduce((a,d)=>a+(d.include?d.parts.length:0),0);
      for(const card of panel.children){
        const d=days[+card.dataset.index];
        card.classList.toggle('is-out',!d.include);
        if(d.parts.length>1){
          const sum=d.parts.reduce((n,x)=>n+(tenths(x.miles)||0),0);
          card.querySelector('[data-check]').textContent=display(sum)+' of '+P.asMiles(d.miles);
        }
      }
      try{
        const result=check(days,info,!!$('#tripReplace')?.checked);
        const {net,gross,commute,allocated,ready}=result;
        summary.innerHTML=`<div class="between"><span>${display(net)} reimbursable</span><strong>${money(net*info.rate/10)}</strong></div>
          <p>${count} of ${limit} rows &middot; ${display(gross)} driven &middot; ${display(commute)} commute &middot; ${display(allocated)} allocated</p>`;
        if(!ready)summary.querySelector('span').textContent='Review the existing deduction';
        button.disabled=writing||!ready;
        return ready?{lines:result.lines,replaceCommute:info.preset!=null}:null;
      }catch(e){summary.textContent=count+' of '+limit+' rows · '+e.message;return null}
    }
    function select(fn){
      for(const [i,d] of days.entries()){
        d.include=fn(d);
        panel.querySelector(`[data-choice="${i}"]`).checked=d.include;
      }
      const opt=$('#tripEstimates');
      if(opt){
        const selected=days.filter(d=>d.source==='Estimate'&&d.include).length;
        opt.checked=selected===estimates;
        opt.indeterminate=selected>0&&selected<estimates;
      }
      review();
    }
    $('#tripBack').onclick=()=>{if(live()&&!writing)back()};
    $('#tripNone').onclick=()=>select(()=>false);
    $('#tripManual').onclick=()=>select(d=>d.source==='Manual');
    if($('#tripEstimates'))$('#tripEstimates').onchange=e=>select(d=>d.source==='Estimate'?e.target.checked:d.include);
    if($('#tripReplace'))$('#tripReplace').onchange=review;
    panel.oninput=e=>{
      if(!live()||writing)return;
      const el=e.target;
      const i=+el.closest('[data-index]').dataset.index;
      if(el.hasAttribute('data-choice')){
        days[i].include=el.checked;select(d=>d.include);
      }else if(el.dataset.key){
        const line=days[i].parts[+el.closest('[data-part]').dataset.part];
        line[el.dataset.key]=el.value;review();
      }
    };
    panel.onclick=e=>{
      const btn=e.target.closest('[data-do]');
      if(!btn||!live()||writing)return;
      const root=btn.closest('[data-index]'),i=+root.dataset.index,d=days[i],parts=d.parts;
      const j=Number(btn.closest('[data-part]')?.dataset.part);
      if(btn.dataset.do==='show'){
        const body=root.querySelector('.trip-body');
        body.hidden=!body.hidden;btn.setAttribute('aria-expanded',String(!body.hidden));return;
      }
      const expanded=new Set([...panel.querySelectorAll('[aria-expanded="true"]')].map(b=>+b.closest('[data-index]').dataset.index));
      if(btn.dataset.do==='add'){
        if(parts.length>=limit)return fail('This report allows up to '+limit+' trip rows.');
        const last=parts[parts.length-1];
        if(parts.length<=d.visits&&last.to===(parts.length===1?d.to:d.end)){
          last.to='Visit '+parts.length;
          parts.push(part('',last.to,d.end));
        }else parts.push(part('',last.to,''));
      }
      if(btn.dataset.do==='remove'){
        parts.splice(j,1);
        if(parts.length===1){
          parts[0].miles=d.miles.toFixed(1);
          if(parts[0].to==='Visit 1')parts[0].to=d.to;
        }
      }
      if(btn.dataset.do==='rest'){
        try{
          const rest=tenths(d.miles)-parts.reduce((n,x,k)=>k===j?n:n+number(x.miles),0);
          if(rest<0)throw Error('The other trips exceed your saved distance.');
          parts[j].miles=fixed(rest);
        }catch(e){return fail(e.message)}
      }
      paint(expanded);
    };
    paint(new Set([Math.max(0,days.findIndex(d=>d.include))]));
    button.onclick=async()=>{
      if(!live()||writing||button.disabled)return;
      const data=review();
      if(!data)return;
      writing=true;button.disabled=true;
      $('#tripForm').inert=true;$('#tripBack').disabled=true;
      try{await save(data)}
      catch(e){if(live())fail(e.message)}
      finally{
        writing=false;
        if(live()){$('#tripForm').inert=false;$('#tripBack').disabled=false;button.disabled=false}
      }
    };
  }
  return {open,check};
})();
if(typeof module!=='undefined')module.exports=MileageTrip;
