'use strict';
// Parse only text supplied by the caller. Never guess axis order, extract a
// point from a URL or substitute a map center for a missing location.
const Coordinates=(()=>{
  const component=/^([NSEW])? *([+-]?)(\d+(?:\.\d+)?|\.\d+) *(?:° *(?:(\d+(?:\.\d+)?) *' *(?:(\d+(?:\.\d+)?) *")?)?)? *([NSEW])?$/;
  function axis(match,latitude){
    const [,before,sign,degrees,minutes,seconds,after]=match;
    const hemisphere=before||after;
    if(before&&after)return null;
    if(hemisphere&&!(latitude?'NS':'EW').includes(hemisphere))return null;
    const negative=hemisphere?hemisphere==='S'||hemisphere==='W':sign==='-';
    if(hemisphere&&sign&&negative!==(sign==='-'))return null;
    if((minutes&&degrees.includes('.'))||(seconds&&minutes.includes('.')))return null;
    const d=Number(degrees),m=Number(minutes||0),s=Number(seconds||0),limit=latitude?90:180;
    if(m>=60||s>=60||d>limit)return null;
    if(d===limit&&(m||s||/\.\d*[1-9]/.test(degrees)))return null;
    const value=d+(m+s/60)/60;
    return negative&&value?-value:value;
  }
  function inspect(raw){
    if(typeof raw!=='string'||raw.length>200)return null;
    let text=raw.trim().replace(/\s+/g,' ').replace(/[−﹣－]/g,'-')
      .replace(/[′‘’]/g,"'").replace(/[″“”]/g,'"').replace(/''/g,'"').toUpperCase();
    if(text.startsWith('(')&&text.endsWith(')'))text=text.slice(1,-1).trim();
    if(!text||/[^0-9NSEW+.,;°'" -]/.test(text))return null;
    // A comma or semicolon fixes the split. For a space-delimited pair,
    // spaces within a degrees/minutes/seconds value are not separators.
    const punctuation=text.search(/[,;]/);
    // A single isolated direction between two numbers could be a street.
    // Require punctuation or two labeled axes in that case.
    if(punctuation<0&&/^[^NSEW]+ [NSEW] [^NSEW]+$/.test(text))return null;
    let result=null;
    for(let i=0;i<text.length;i++){
      if(punctuation>=0?i!==punctuation:text[i]!==' ')continue;
      const a=component.exec(text.slice(0,i).trim()),b=component.exec(text.slice(i+1).trim());
      if(!a||!b)continue;
      if(!result)result={point:null};
      const lat=axis(a,true),lon=axis(b,false);
      if(lat===null||lon===null)continue;
      if(result.point)return {point:null};
      result.point={lat,lon};
    }
    return result;
  }
  return {parse:raw=>inspect(raw)?.point??null,looksLike:raw=>inspect(raw)!==null};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=Coordinates;
