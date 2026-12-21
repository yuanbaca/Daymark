'use strict';
// Blank company CSVs stay separate from the client CSV importer. Inspect and
// validate the template again on export. Only dates and numeric miles are added.
const MileageSheet=(()=>{
  const formats=['MM/DD/YYYY','M/D/YYYY','YYYY-MM-DD'];
  const key=s=>s.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g,'');
  function isoDate(s){
    if(typeof s!=='string')return null;
    const us=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
    const iso=us?us[3]+'-'+us[1].padStart(2,'0')+'-'+us[2].padStart(2,'0'):s;
    if(!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(iso))return null;
    const date=new Date(iso+'T00:00:00Z');
    return Number.isFinite(+date)&&date.toISOString().slice(0,10)===iso?iso:null;
  }
  function formatDate(iso,format){
    const [y,m,d]=iso.split('-');
    if(format==='YYYY-MM-DD')return iso;
    return format==='M/D/YYYY'?Number(m)+'/'+Number(d)+'/'+y:m+'/'+d+'/'+y;
  }
  function parse(input){
    if(typeof input!=='string'||input.length>262144)throw Error('Choose a blank CSV up to 256 KB.');
    const text=input.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
    if(!text.trim())throw Error('Choose a CSV with a header row.');
    if(/[\x00-\x09\x0b-\x1f\x7f\uFFFD]/.test(text))throw Error('Save the template as a UTF-8 CSV without tabs.');
    // Keep the original cells, including quoting, whitespace and embedded
    // newlines. Unquoted commas and semicolons cannot be mixed.
    const cell=/(?:"((?:[^"]|"")*)"|([^",;\n]*))([,;\n]|$)/y;
    const records=[],dates=new Map();
    let delimiter='',headers,printedColumn=-1;
    do{
      const raw=[],values=[];
      let end;
      do{
        const m=cell.exec(text);
        if(!m)throw Error('Check the quotation marks in the CSV.');
        end=m[3];
        const value=m[1]===undefined?m[2]:m[1].replace(/""/g,'"');
        if(/^[\s\u200B-\u200F\u202A-\u202E\u2060-\u206F]*[=+@-]/.test(value.normalize('NFKC')))
          throw Error('Use a blank CSV without formulas.');
        values.push(value.trim());
        raw.push(m[0].slice(0,m[0].length-end.length));
        if(raw.length>128)throw Error('Choose a template with up to 128 columns.');
        if(end===','||end===';'){
          if(delimiter&&delimiter!==end)throw Error('Use one delimiter and quote any commas or semicolons in labels.');
          delimiter=end;
        }
      }while(end===','||end===';');
      if(!headers){
        if(values.length<2||values.filter(Boolean).length<2)throw Error('The first row needs at least two column labels.');
        const names=values.filter(Boolean).map(v=>v.toLowerCase());
        if(new Set(names).size!==names.length)throw Error('Use distinct column labels in the template.');
        headers=values;
      }else{
        if(raw.length===1&&raw[0]==='')while(raw.length<headers.length)raw.push('');
        if(raw.length!==headers.length)throw Error('All template rows must have the same number of columns.');
        for(let i=0;i<values.length;i++)if(values[i]){
          const date=isoDate(values[i]);
          if(!date||printedColumn!==-1&&printedColumn!==i)
            throw Error('Use a blank template. Only prefilled dates with a four-digit year are supported.');
          if(dates.has(date))throw Error('The template has duplicate dates. Use one row per day.');
          printedColumn=i;
          dates.set(date,raw);
        }
      }
      records.push(raw);
      if(records.length>1025)throw Error('Choose a template with up to 1,024 data rows.');
    }while(cell.lastIndex<text.length);
    const labels=headers.map(v=>key(v).replace(/(?:mmddyyyy|mdyyyy|yyyymmdd)$/,''));
    function find(pattern){
      const found=labels.filter(label=>pattern.test(label));
      return found.length===1?labels.indexOf(found[0]):-1;
    }
    const dateIndex=printedColumn!==-1?printedColumn:find(/^(?:trip|travel|visit|service|work|business|mileage|driving)?date$|^dateof(?:trip|travel|visit|service)$/);
    const milesIndex=find(/^(?:daily|total)?(?:business|travel|reported|actual|reimbursable|trip|work|businessvehicle)?(?:miles|mileage|mi)(?:driven|traveled|travelled|mi)?$/);
    return {info:{headers,dateIndex,milesIndex,delimiter,dated:dates.size},dates,records};
  }
  function inspect(text){return parse(text).info}
  function fill(text,rows,options={}){
    const {info,dates,records}=parse(text);
    const {dateIndex=info.dateIndex,milesIndex=info.milesIndex,format=formats[0]}=options;
    if(!formats.includes(format))throw Error('Choose a supported date format.');
    if(dateIndex===milesIndex||![dateIndex,milesIndex].every(i=>Number.isInteger(i)&&i>=0&&i<info.headers.length&&info.headers[i]))
      throw Error('Choose different labeled columns for dates and miles.');
    if(dates.size&&dateIndex!==info.dateIndex)throw Error('Choose the column with the prefilled dates.');
    if(!Array.isArray(rows)||!rows.length)throw Error('There are no miles to export for this month.');
    const logged=new Map();
    for(const entry of rows){
      const {date,miles}=entry||{};
      if(!date||isoDate(date)!==date||logged.has(date))throw Error('Each mileage entry needs a unique, valid date.');
      if(date.slice(0,7)!==rows[0].date.slice(0,7))throw Error('Export one month at a time.');
      if(!Number.isFinite(miles)||miles<0||miles>=1e6||+miles.toFixed(1)!==miles)
        throw Error('Each exported day needs numeric miles with up to one decimal place.');
      if(dates.size&&!dates.has(date))throw Error('The template is missing a date from the log. Check the month or use a blank template.');
      logged.set(date,miles.toFixed(1));
    }
    function put(row,i,value){row[i]=row[i].startsWith('"')?'"'+value+'"':value}
    let index=1;
    for(const date of [...logged.keys()].sort()){
      if(!dates.size&&index===records.length)records.push(Array(info.headers.length).fill(''));
      const row=dates.size?dates.get(date):records[index++];
      if(!dates.size)put(row,dateIndex,formatDate(date,format));
      put(row,milesIndex,logged.get(date));
    }
    const newline=text.includes('\r\n')?'\r\n':text.includes('\n')?'\n':'\r\n';
    const output=records.map(row=>row.join(info.delimiter)).join('\n')+(/[\r\n]$/.test(text)?'\n':'');
    return output.replace(/\n/g,newline);
  }
  return {inspect,fill,formats};
})();
if(typeof module!=='undefined')module.exports=MileageSheet;
