/* Local-only visit intake. No DOM, storage, network or locale-dependent numbers. */
(function (root) {
  'use strict';

  const columns = new Map();
  const key = s => s.toLowerCase().replace(/[\s._#-]/g, '');
  function define(field, names) {
    for (const n of names.split('|')) columns.set(key(n), field);
  }
  define('clientId', 'client id|customer id|contact id|record id|external id|id');
  define('name', 'name|full name|contact|contact name|client|client name|customer|customer name');
  define('first', 'first|first name|given name');
  define('last', 'last|last name|surname|family name');
  define('address', 'address|address 1|address line 1|street|street address|street address 1|full address|location|location 1|location 1 address|visit address');
  define('unit', 'address 2|address line 2|street address 2|unit|apt|suite');
  define('city', 'city|town|municipality');
  define('state', 'state|state code|state abbreviation|state name|province|region');
  define('zip', 'zip|zip code|zip+4|zip code+4|postal|postal code|postcode');
  define('county', 'county|county name|county equivalent|parish|borough|census area');
  define('country', 'country|country code');
  define('phone', 'phone|phone 1|phone number|phone number 1|telephone|tel|mobile|mobile phone|cell|cell phone');
  define('phoneLabel','phone label|primary phone label|phone 1 label|phone label 1');
  define('addressLabel','address label|primary address label|location label|location 1 label|location label 1');
  // Address 2 remains the second street line (apartment or suite).
  // Separate meeting places use numbered Location columns instead.
  for(let n=2;n<=10;n++){
    define('phone'+n,'phone '+n+'|phone number '+n);
    define('phoneLabel'+n,'phone '+n+' label|phone label '+n);
    define('location'+n,'location '+n+'|location '+n+' address');
    define('addressLabel'+n,'location '+n+' label|location label '+n);
    define('county'+n,'location '+n+' county');
    define('lat'+n,'location '+n+' latitude|location '+n+' lat');
    define('lon'+n,'location '+n+' longitude|location '+n+' lon');
  }
  define('lat', 'latitude|lat');
  define('lon', 'longitude|lon|lng|long');
  define('frequency','frequency|visit frequency');
  define('frequencyStart','track from|frequency start');
  define('weeklyCount','weekly count|visits per week');
  define('differentWeeks','different weeks|require different weeks');
  // Singular "Unit" is the apartment in a street address.
  define('units','units|units per appointment|visit units|appointment units|units per visit');
  define('notes', 'note|notes|comments|comment');

  const template=['Client ID','Name','Address','City','State','ZIP','Phone','County','Latitude','Longitude','Notes','Frequency','Track From','Weekly Count','Different Weeks','Units'];
  function readUnits(value,settings) {
    const raw=String(value??'').trim();
    if(!raw)return '';
    const units=typeof module!=='undefined'&&module.exports?require('./units'):Units;
    if(!/^[0-9]+$/.test(raw)||!units.valid(settings,Number(raw)))
      throw Error('Units must be a whole number from 1 to '+Math.floor(1439/units.minutes(settings))+', or blank for the company default.');
    return Number(raw);
  }

  // Spreadsheet applications can evaluate text even in quoted CSV cells.
  // Roster exports also escape a literal leading apostrophe and numeric IDs
  // and phones. Remove exactly one guard when reading these values back.
  const formula=/^(?:[\t\r\n]|[\s\u0000-\u001f\u200b-\u200f\u2060\ufeff]*[=+@\-＝＋＠－])/;
  function textGuard(s,field) {
    return formula.test(s)||s.startsWith("'")||s.trim()!==s||
      ((field==='clientId'||/^phone\d*$/.test(field))&&/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(s));
  }
  function readCell(s,field) {
    return s.startsWith("'")&&textGuard(s.slice(1),field)?s.slice(1):s;
  }

  // Quoted fields may include delimiters, doubled quotes and line breaks.
  // Keep the starting physical line so errors can be fixed in the original list.
  function* records(text, sep) {
    let line = 1, start = 1, values = [], field = '', quoted = false, closed = false;
    for (let i = 0; i <= text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === undefined) {
          yield {line:start, error:'Missing closing quote. Check the rest of the list.'};
          return;
        }
        if (c === '"') {
          if (text[i+1] === '"') { field += '"'; i++; }
          else { quoted = false; closed = true; }
        } else {
          field += c;
          if (c === '\n') line++;
        }
      } else if (c === sep || c === '\n' || c === undefined) {
        values.push(closed&&field.startsWith("'")?field:field.trim());
        field = ''; closed = false;
        if (c !== sep) {
          if (values.some(Boolean)) yield {line:start, values};
          values = []; start = ++line;
        }
      } else if (closed) {
        if (!/\s/.test(c)) {
          yield {line:start, error:'Unexpected text after a closing quote. For CSV, include a header row.'};
          const end = text.indexOf('\n', i);
          if (end < 0) return;
          i = end; start = ++line; field = ''; closed = false; values = [];
        }
      } else if (c === '"' && !field.trim()) {
        quoted = true; field = '';
      } else field += c;
    }
  }

  const join = (parts, sep) => parts.filter(Boolean).join(sep);
  const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
  function coordinates(data) {
    let lat = null, lon = null;
    if (data.lat || data.lon) {
      if (!data.lat || !data.lon) throw Error('Enter both latitude and longitude, or leave both blank.');
      if (!decimal.test(data.lat) || Math.abs(Number(data.lat)) > 90)
        throw Error('Latitude must be a decimal number from -90 to 90.');
      if (!decimal.test(data.lon) || Math.abs(Number(data.lon)) > 180)
        throw Error('Longitude must be a decimal number from -180 to 180.');
      lat = Number(data.lat); lon = Number(data.lon);
    }
    return {lat,lon};
  }
  // Keep the original numbered slot for sparse linked rows. Local address
  // IDs and map match descriptions never pass through an external file.
  function additional(data,linked) {
    const result={};
    for(const f of ['phoneLabel','addressLabel'])if(data[f]){
      if(data[f].length>40)throw Error('Use 40 characters or fewer for a label.');
      result[f]=data[f];
    }
    const put=(list,n,item)=>{
      if(linked&&list.length!==n-2)item.slot=n-2;
      list.push(item);
    };
    for(let n=2;n<=10;n++){
      const number=data['phone'+n],label=data['phoneLabel'+n]||'';
      if(number||label){
        if(!number?.trim())throw Error('Enter a number for Phone '+n+' or clear its label.');
        if(number.length>60||label.length>40)throw Error('Use up to 60 characters for Phone '+n+' and 40 for its label.');
        put(result.phones??=[],n,{label,number});
      }
      const address=data['location'+n],name=data['addressLabel'+n]||'',county=data['county'+n]||'';
      const lat=data['lat'+n],lon=data['lon'+n];
      if(address||name||county||lat||lon){
        if(!address?.trim())throw Error('Enter an address for Location '+n+' or clear its other fields.');
        if(address.length>500||name.length>40||county.length>80)
          throw Error('Use up to 500 characters for Location '+n+', 40 for its label and 80 for its county.');
        const model=typeof module!=='undefined'&&module.exports?require('./model'):M;
        try{
          const point={label:name,address,county:model.county(county),...coordinates({lat,lon})};
          if(!linked)Object.assign(point,{id:model.record().id,matched:''});
          put(result.addresses??=[],n,point);
        }catch(e){throw Error('Location '+n+' - '+e.message)}
      }
    }
    return result;
  }
  function visit(data,settings,linked) {
    if (!data.address?.trim()) throw Error('A street address is required.');
    const {lat,lon}=coordinates(data);
    const address = join([data.address, data.unit, data.city, join([data.state, data.zip], ' '), data.country], ', ');
    const plan={};
    if(Object.hasOwn(data,'units'))plan.units=readUnits(data.units,settings);
    if(data.frequency){
      const names=new Map([['once','once'],['onceamonth','once'],['monthly','once'],['1','once'],['twice','twice'],['twiceamonth','twice'],['2','twice'],['three','three'],['threetimesamonth','three'],['3','three'],['weekly','weekly'],['asneeded','']]);
      const k=key(data.frequency);
      if(!names.has(k))throw Error('Use once, twice, three, weekly or as needed for Frequency.');
      plan.frequency=names.get(k);
    }
    if(data.frequencyStart){
      const d=data.frequencyStart;
      if(!/^\d{4}-\d\d-\d\d$/.test(d)||d<'1900-01-01'||d>'9998-12-31'||isNaN(Date.parse(d))||new Date(d+'T12:00:00Z').toISOString().slice(0,10)!==d)
        throw Error('Track From must be a valid date like 2027-01-01.');
      plan.frequencyStart=d;
    }
    if(data.weeklyCount){
      if(!/^[1-7]$/.test(data.weeklyCount))throw Error('Weekly Count must be 1 to 7.');
      plan.weeklyCount=Number(data.weeklyCount);
    }
    if(data.differentWeeks){
      if(!/^(yes|no|true|false|1|0)$/i.test(data.differentWeeks))throw Error('Use yes or no for Different Weeks.');
      plan.differentWeeks=/^(yes|true|1)$/i.test(data.differentWeeks);
    }
    return {...plan,...additional(data,linked),...(data.clientId ? {clientId:data.clientId} : {}),
      name:data.name || join([data.first, data.last], ' '), address, phone:data.phone || '',
      lat, lon, ...(data.county ? {county:data.county} : {}), notes:data.notes || ''};
  }

  function parse(input, options = {}) {
    const text = String(input ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const rows = [], errors = [], result = {rows, errors};
    if (!text.trim()) {
      if (options.source) errors.push('The CSV is empty. Include an Address header and save the file.');
      return result;
    }
    if (/[\0\uFFFD]/.test(text)) {
      errors.push('Unexpected characters. Save the file as UTF-8 CSV or paste from the spreadsheet.');
      return result;
    }
    // Without a header, commas always belong to the address. Tabs and pipes
    // separate Name, Address and optional Phone. A blank Name is permitted.
    const first = text.match(/^[^\n]*\S[^\n]*$/m)[0];
    const separator = line => line.includes('\t') ? '\t' : line.includes('|') ? '|' : ',';
    const sep = options.source ? ',' : separator(first);
    const header = records(first, sep).next().value?.values || [];
    const fields = header.map(s => columns.get(key(s)));
    const countyType = new Map([['parish','Parish'],['borough','Borough'],['censusarea','Census Area']])
      .get(key(header[fields.indexOf('county')]||''));
    const hasHeader = fields.includes('address') || (fields[0] && fields.length > 1);
    function add(line, names, values) {
      try {
        const row=Object.fromEntries(names.map((n, i) => [n, hasHeader?readCell(values[i]||'',n):values[i]||'']));
        if(row.county&&countyType&&!row.county.toLowerCase().endsWith(' '+countyType.toLowerCase()))
          row.county+=' '+countyType;
        rows.push(visit(row,options.state,options.source));
      }
      catch (e) { errors.push('Line ' + line + ' — ' + e.message); }
    }
    if (options.source && !fields.includes('address')) {
      errors.push('A linked CSV requires headers including Address. Use a comma-separated UTF-8 file.');
      return result;
    }
    if (hasHeader) {
      if (!fields.includes('address')) errors.push('Include an Address column in the header.');
      fields.forEach((f, i) => {
        if (!f) errors.push('Column ' + (i+1) + ' has an unsupported or empty header. Rename it or remove the column.');
        else if (fields.indexOf(f) !== i) errors.push('Column ' + (i+1) + ' duplicates an earlier column.');
      });
      if (fields.includes('name') && (fields.includes('first') || fields.includes('last')))
        errors.push('Use either Name or separate First Name and Last Name columns.');
      if (errors.length) return result;
      // Pasting a single spreadsheet column headed "Address" does not
      // necessarily add CSV quotes around its embedded commas.
      const data = records(text, fields.length === 1 ? null : sep);
      data.next(); // header
      for (const {line, values, error} of data) {
        if (error) errors.push('Line ' + line + ' — ' + error);
        else if (values.length > fields.length)
          errors.push('Line ' + line + ' — More fields than headers. Quote addresses containing commas in CSV.');
        else add(line, fields, values);
      }
      if (!options.source && !rows.length && !errors.length) errors.push('The header has no visits below it.');
    } else {
      text.split('\n').forEach((raw, i) => {
        if (!raw.trim()) return;
        const delim = separator(raw);
        const {values, error} = records(raw, delim === ',' ? null : delim).next().value || {};
        const line = i + 1;
        if (error) errors.push('Line ' + line + ' — ' + error);
        else if (!values || values.length > 3)
          errors.push('Line ' + line + ' — Use a single address or Name | Address | Phone.');
        else add(line, values.length === 1 ? ['address'] : ['name','address','phone'], values);
      });
    }
    return result;
  }

  function csv(table,{roster=false}={}) {
    // Excel evaluates formulas even in quoted fields. Keep plain negative
    // numbers numeric for coordinates, but force potential formulas to text.
    const fields=roster?table[0].map(s=>columns.get(key(s))):[];
    const quote = (cell,index) => {
      let s = String(cell ?? '');
      const text=roster&&!/^(lat|lon)\d*$/.test(fields[index]);
      if(text?textGuard(s,fields[index]):formula.test(s)&&!/^-\d+(?:\.\d+)?$/.test(s))s="'"+s;
      return '"' + s.replace(/"/g, '""') + '"';
    };
    return table.map(row => row.map(quote).join(',')).join('\r\n');
  }

  root.Intake = {parse, csv, template, readUnits};
  if (typeof module !== 'undefined' && module.exports) module.exports = root.Intake;
})(globalThis);
