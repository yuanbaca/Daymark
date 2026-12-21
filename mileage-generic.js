'use strict';
// Generic daily mileage tables. Only the selected sheet, destination and daily totals
// go back to the host. Workbook bytes and cell contents stay in the Windows process.
const MileageGeneric={
  open(date,info,back,save,active){
    const sheets=info.sheets;
    if(!Array.isArray(sheets)||!sheets.length)throw Error('Choose a workbook with a visible worksheet.');
    const best=sheets.reduce((k,s,i)=>s.score>sheets[k].score?i:k,0);
    const P=MileagePlan, rows=P.month(state,date).rows;
    const estimates=rows.filter(r=>r.source==='Estimate').length;
    const manual=rows.filter(r=>r.source==='Manual').length;
    const missing=rows.length-estimates-manual;
    const month=dateOf(date).toLocaleDateString('en-US',{month:'long',year:'numeric'});
    modal('Fill Excel workbook',`<section class="mile-page stack" id="excelTable">
      <div class="between"><h3>${month}</h3><span class="hint">${num(manual,'manual day')} &middot; ${num(estimates,'estimated day')}${missing?' &middot; '+num(missing,'day')+' without miles skipped':''}</span></div>
      <p class="hint">Check the suggested columns and row numbers against the blank workbook. Daymark fills one row per day.</p>
      <div class="mile-choices">
        <label class="field">Worksheet<select id="excelSheet">${sheets.map((s,i)=>`<option value="${i}" ${best===i?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
        <label class="field">Row layout<select id="excelLayout"><option value="compact">Consecutive rows</option><option value="day">One row per calendar day</option></select></label>
        <label class="field">Date column<input id="excelDate" type="text" placeholder="A" autocomplete="off"></label>
        <label class="field">Miles column<input id="excelMiles" type="text" placeholder="B" autocomplete="off"></label>
        <label class="field"><span id="excelFirstLabel">First data row</span><input id="excelFirst" type="number" min="1" max="1048576" step="1"></label>
        <label class="field">Last data row<input id="excelLast" type="number" min="1" max="1048576" step="1"></label>
      </div>
      <p class="hint" id="excelHelp"></p>
      ${estimates?'<label class="check"><input type="checkbox" id="excelEstimates">Include estimates for days without a manual entry</label>':''}
      <div id="excelReview" class="mile-summary" role="status"></div>
      <div id="excelPreview" class="mile-preview"></div>
      <p class="warning">Save a new, unencrypted copy. Daymark adds only dates and miles. All existing workbook content stays in the copy.</p>
      </section>`,'<button class="ghost" id="excelBack">Back to log</button><button class="solid" id="excelWrite">'+ic('export')+'Save Excel copy</button>',true);
    const button=$('#excelWrite'),preview=$('#excelPreview'),summary=$('#excelReview');
    let writing=false;
    const live=()=>button.isConnected&&active();
    const byDate=()=>val('excelLayout')==='day';
    const validColumn=s=>/^[A-Z]{1,3}$/.test(s)&&(s.length<3||s<='XFD');
    function selectSheet(){
      const s=sheets[+val('excelSheet')];
      $('#excelLayout').value=s.byDay?'day':'compact';
      $('#excelDate').value=s.date||'';
      $('#excelMiles').value=s.miles||'';
      $('#excelFirst').value=s.first;
      $('#excelLast').value=s.last;
      review();
    }
    function review(){
      const byDay=byDate(),sheet=sheets[+val('excelSheet')].name;
      const dateColumn=val('excelDate').toUpperCase(),milesColumn=val('excelMiles').toUpperCase();
      const firstRow=+val('excelFirst'),lastRow=+val('excelLast');
      $('#excelFirstLabel').textContent=byDay?'Row for day 1':'First data row';
      $('#excelDate').placeholder=byDay?'Blank for printed dates':'A';
      $('#excelHelp').textContent=byDay?
        'The first row must correspond to the 1st of this month. Leave the date column blank to keep printed dates. Check the day numbers before saving.':
        'Use column letters and leave out headings and totals. Days without mileage take no space.';
      const entries=P.forSheet(state,date,!!$('#excelEstimates')?.checked);
      button.disabled=true;
      preview.replaceChildren();
      const error=$('#err');
      error.textContent='';
      summary.textContent=entries.length?
        num(entries.length,'day')+'  ·  '+P.asMiles(entries.reduce((n,r)=>n+r.miles,0))+' to export':
        'No manual entries this month. Enter manual miles or choose to include estimates.';
      if(!entries.length)return;
      if(((!byDay||dateColumn)&&!validColumn(dateColumn))||!validColumn(milesColumn))
        return void(error.textContent='Use column letters from A through XFD.');
      if(dateColumn===milesColumn)return void(error.textContent='Choose separate columns for dates and miles.');
      if(!Number.isInteger(firstRow)||!Number.isInteger(lastRow)||firstRow<1||lastRow<firstRow||lastRow>1048576)
        return void(error.textContent='Check your first and last rows. Excel rows run from 1 to 1,048,576.');
      const destination=(r,i)=>firstRow+(byDay?Number(r.date.slice(-2))-1:i);
      const end=destination(entries[entries.length-1],entries.length-1);
      if(end>lastRow)return void(error.textContent='The last entry needs row '+end+'. Check the layout and available rows.');
      preview.innerHTML=entries.map((r,i)=>{
        const n=destination(r,i),cells=(dateColumn?dateColumn+n+', ':'')+milesColumn+n;
        const src=rows.find(x=>x.date===r.date).source;
        return `<div><span>${pretty(r.date)} &middot; ${src}</span><small>${cells}</small><b>${P.asMiles(r.miles)}</b></div>`;
      }).join('');
      button.disabled=writing;
      return {sheet,dateColumn,milesColumn,firstRow,lastRow,byDay,trips:Object.fromEntries(entries.map(e=>[e.date,e.miles]))};
    }
    $('#excelBack').onclick=()=>{if(live()&&!writing)back()};
    $('#excelSheet').onchange=selectSheet;
    for(const input of $$('#excelTable input,#excelLayout'))input.oninput=review;
    selectSheet();
    button.onclick=async()=>{
      if(!live()||writing||button.disabled)return;
      const payload=review();
      if(!payload)return;
      writing=true;
      const controls=$$('#excelTable input,#excelTable select,#excelBack,#excelWrite');
      for(const el of controls)el.disabled=true;
      try{await save(payload)}
      catch(e){if(live())fail(e.message)}
      finally{
        writing=false;
        if(live())for(const el of controls)el.disabled=false;
      }
    };
  }
};
