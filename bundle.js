const fs=require('node:fs');
const src=f=>fs.readFileSync(__dirname+'/'+f,'utf8');
const js=['geo','units','import','model','meetings','roster','schedule','travel','map','coordinates','app','actions','client-fields','intake-ui','recommend','suggest','privacy','clients','case-month','caselist','frequency','source','calendar-view','mileage-plan','mileage-place','mileage-sheet','mileage-generic','mileage-trip','mileage','removal','preference','planning','proposal','outcomes','session','tour'].map(n=>src(n+'.js')).join('\n;\n');
const css=['style','map','recommend','suggest','clients','frequency','source','theme','client-fields','caselist','case-month','calendar-view','removal','mileage','tour','setup','location','travel','planning','proposal','preference','outcomes'].map(n=>src(n+'.css')).join('\n');
new Function(js);
fs.writeFileSync(__dirname+'/daymark.html',src('base.html').replace('/*CSS*/',()=>css).replace('/*JS*/',()=>js));
