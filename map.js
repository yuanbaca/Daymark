'use strict';
// Markers and streets are drawn locally. The bridge only reads the offline public extract.
const MapUI=(()=>{
  const limit=85.0511287798066, clip=(x,a,b)=>Math.max(a,Math.min(x,b)), wrap=x=>x-Math.floor(x);
  const delta=(x,center)=>wrap(x-center+.5)-.5;
  const size=z=>256*2**z;
  function project(lat,lon){
    const phi=clip(lat,-limit,limit)*Math.PI/180;
    return {x:wrap((lon+180)/360),y:clip((1-Math.asinh(Math.tan(phi))/Math.PI)/2,0,1)};
  }
  const latitude=y=>Math.atan(Math.sinh(Math.PI*(1-2*y)))*180/Math.PI;
  function fit(points,w,h){
    const xs=points.map(p=>p.x).sort((a,b)=>a-b),ys=points.map(p=>p.y);
    // The smallest interval on the longitude circle excludes its largest gap.
    let gap=0,left=xs[0];
    for(let i=0;i<xs.length;i++){
      const next=xs[i+1]??(xs[0]+1);
      if(next-xs[i]>gap){gap=next-xs[i];left=next}
    }
    const span=1-gap, top=Math.min(...ys),bottom=Math.max(...ys);
    const z=clip(Math.log2(Math.min(Math.max(w-95,30)/Math.max(span,1e-9),
       Math.max(h-98,30)/Math.max(bottom-top,1e-9))/256),0,16);
    return {x:wrap(left+span/2-12/size(z)),y:(top+bottom)/2,z};
  }
  function tiles(v,w,h) {
    const level=Math.round(v.z),n=2**level,step=size(v.z)/n;
    const startX=v.x*size(v.z)-w/2,startY=v.y*size(v.z)-h/2;
    const result=[];
    for(let y=Math.max(0,Math.floor(startY/step));y<Math.min(n,Math.ceil((startY+h)/step));y++)
      for(let x=Math.floor(startX/step);x<Math.ceil((startX+w)/step);x++){
        const col=(x%n+n)%n,left=Math.round(x*step-startX),top=Math.round(y*step-startY);
        const width=Math.round((x+1)*step-startX)-left,height=Math.round((y+1)*step-startY)-top;
        if(left>=w||top>=h||left+width<=0||top+height<=0)continue;
        // At low zoom the same tile can appear on both sides of the
        // viewport. Keep the public tile key separate from its screen copy.
        const t={key:level+'/'+col+'/'+y,left,top,width,height};
        if(col!==x)t.wrap=Math.floor(x/n);
        result.push(t);
      }
    return result;
  }
  const tileSlot=t=>t.wrap?t.key+'@'+t.wrap:t.key;
  const defs=new Map(), live=new Map(), inflight=new Map();
  let next=0, online=true, compactView=null, requests=[], generation=0, fetching=0;
  // Only render the tiles needed by the visible map. Panning discards
  // obsolete requests before they reach the native bridge.
  function pump(){
    while(fetching<2 && requests.length){
      const r=requests.shift();
      if(!r.active())continue;
      const id=r.key,cacheKey=generation+'|'+id;
      let ask=inflight.get(cacheKey);
      if(!ask){
        fetching++;
        ask=native('tile',id).then(data=>{
          if(!data || !data.startsWith('iVBOR'))throw Error('Street map unavailable');
          return 'data:image/png;base64,'+data;
        }).finally(()=>{inflight.delete(cacheKey);fetching--;pump()});
        inflight.set(cacheKey,ask);
      }
      ask.then(src=>r.done(src),()=>r.done(null));
    }
  }
  function markup(groups,active,w,h,detail,locator=null){
    const list=groups.filter(g=>g.list.length&&(g.n||detail&&g.list.every(p=>Number.isFinite(p.lat)&&Number.isFinite(p.lon))));
    if(!list.length)return '<div class="nothing">Add locations to see visits here.</div>';
    const id=String(++next);
    defs.set(id,{groups:list,active,detail,locator,compact:w<500});
    return `<div class="dm-map ${w<500?'dm-small':'dm-large'}" data-dm-map="${id}" role="region" tabindex="0" aria-label="Visit map. Drag to pan. Use the wheel or plus and minus to zoom. Home fits all locations.">
      <div class="dm-ground"></div><div class="dm-pins"></div>
      <div class="dm-bar"><button type="button" data-mapcmd="street" class="dm-street"></button>
      <button type="button" data-mapcmd="fit" title="Fit all visits" aria-label="Fit all visits">
      <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" fill="none" stroke-width="2"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 1v4m0 14v4M1 12h4m14 0h4"/></svg></button></div>
      <div class="dm-zoom"><button type="button" data-mapcmd="in" title="Zoom in" aria-label="Zoom in">+</button>
      <button type="button" data-mapcmd="out" title="Zoom out" aria-label="Zoom out">−</button></div>
      <span class="dm-scale"></span><span class="dm-credit" title="openstreetmap.org/copyright · Open Database License 1.0" hidden>© OpenStreetMap contributors · ODbL</span>
      <div class="dm-msg" aria-live="polite" hidden></div>
      <div class="dm-pop" hidden></div>
      <div class="dm-ask" hidden></div>
    </div>`;
  }
  function switchMode(value){
    online=value;generation++;requests=[];
    for(const m of live.values())m.mode();
  }
  function install(el,{groups,active,detail,compact,locator}){
    const find=s=>el.querySelector(s), ground=find('.dm-ground'), layer=find('.dm-pins'),
      popup=find('.dm-pop'),ask=find('.dm-ask'),msg=find('.dm-msg'),credit=find('.dm-credit');
    const pinning=!!locator&&!locator.preview;
    const marked=locator?.preview===true&&locator.mark===true;
    const fixedLayer=pinning||marked;
    // Hiding streets in a different view must never leave a blank pin picker.
    const streets=()=>!demo&&currentRegion.ready&&(fixedLayer||online);
    if(fixedLayer){
      const fitButton=find('[data-mapcmd=fit]');
      fitButton.title=marked?'Return to the pin':'Return to starting point';fitButton.setAttribute('aria-label',fitButton.title);
    }
    if(pinning){
      el.classList.add('dm-locator');
      el.setAttribute('aria-label','Position the crosshair. Drag or use arrow keys. Hold Shift with an arrow for a small adjustment. Plus and minus zoom. Home returns to the starting point.');
    }else if(marked){
      el.classList.add('dm-marked');
      el.setAttribute('aria-label','The blue marker shows the entered coordinates. Drag or zoom to inspect. Home returns to the pin.');
    }
    const points=groups.flatMap(g=>g.list.map((v,i)=>({...project(v.lat,v.lon),v,group:g.n,index:i+1})));
    const grouped=groups.map(g=>({g,pts:points.filter(p=>p.group===g.n),...projectCenter(g.list)}));
    function projectCenter(list){const p=Geo.center(list);return project(p.lat,p.lon)}
    const fingerprint=active+'|'+points.map(p=>p.v.id+'/'+p.x+'/'+p.y+'/'+p.group).join('|');
    let v,home, width=0,height=0, tabVisible=false, frame, timer, drag, seq=0, disposed=false, ungroup=0;
    let assigned=[], shared=compact&&!locator&&compactView?.fingerprint===fingerprint ? compactView : null;
    let required=[];
    const inDialog=el.closest('dialog');
    function visible(){
      return !disposed&&el.isConnected&&tabVisible&&!document.hidden&&
        (inDialog?inDialog.open:!document.querySelector('dialog[open]'));
    }
    const position=p=>({x:Math.round(delta(p.x,v.x)*size(v.z)+width/2),y:Math.round((p.y-v.y)*size(v.z)+height/2)});
    function resize(){
      const w=el.clientWidth,h=el.clientHeight;
      if(!w||!h||w===width&&h===height)return;
      const auto=!v||v===home;
      width=w;height=h;home=locator?{x:points[0].x,y:points[0].y,z:locator.zoom}:fit(points,w,h);
      if(auto)v=shared?.moved?{...shared.v}:home;
      ungroup=shared?.ungroup||ungroup;shared=null;
      draw();
    }
    function tell(text,retry=false){
      msg.hidden=!text;msg.innerHTML=text?esc(text)+(retry?' <button type="button" data-mapcmd="retry">Retry</button>':''):'';
    }
    function mode(){
      ask.hidden=true;credit.hidden=!streets();
      const b=find('.dm-street');
      b.disabled=fixedLayer||demo||!currentRegion.ready;
      b.textContent=demo?'Practice pins':!currentRegion.ready?'Pins only':streets()?'Offline streets':'Show streets';b.setAttribute('aria-pressed',String(streets()));
      b.title=demo?'Fictional locations':!currentRegion.ready?'Choose an offline map in Settings':fixedLayer?'Streets stay visible while checking a pin':online?'Hide the local map':'Show the offline street map';
      el.classList.toggle('dm-online',streets());
      tell('');ground.replaceChildren();
      if(v)draw();
    }
    function place(img,t){
      img.style.transform='translate('+t.left+'px,'+t.top+'px)';
      img.style.width=t.width+'px';img.style.height=t.height+'px';
    }
    // Check the current viewport, not just the last tile that responded.
    // A crosshair on a seam may need two or four separate images.
    function reportPin(){
      if(!pinning||!v||disposed||!el.isConnected)return;
      const lat=latitude(v.y),lon=360*v.x-180;
      let status;
      if(drag||frame)status='moving';
      else if(!streets())status='hidden';
      else if(!Geo.inRegion({lat,lon},currentRegion))status='outside';
      else{
        const tiles=new Map([...ground.children].map(e=>[e.dataset.slot,e]));
        const needed=required.map(slot=>tiles.get(slot));
        status=needed.some(e=>e?.dataset.failed)?'error':
          needed.length&&needed.every(e=>e?.complete&&e.naturalWidth===256&&e.naturalHeight===256)?'ready':'loading';
      }
      locator.update(lat,lon,v.z,status);
    }
    function fill(){
      if(!streets()||!v||!visible())return;
      const visibleTiles=tiles(v,width,height);
      if(pinning)visibleTiles.sort((a,b)=>Number(required.includes(tileSlot(b)))-Number(required.includes(tileSlot(a))));
      const old=new Map([...ground.children].map(e=>[e.dataset.slot,e]));
      const current=++seq,g=generation;
      let missing=false;
      for(const t of visibleTiles){
        const slot=tileSlot(t);
        let img=old.get(slot);
        if(img){
          old.delete(slot);
        }else{
          img=document.createElement('img');img.alt='';img.draggable=false;img.dataset.key=t.key;img.dataset.slot=slot;ground.append(img);
        }
        place(img,t);
        if(img.hasAttribute('src')&&!img.dataset.failed)continue;
        delete img.dataset.failed;
        const valid=()=>current===seq&&g===generation&&visible()&&streets();
        const failed=()=>{
          if(disposed||img.parentNode!==ground)return;
          img.dataset.failed='1';reportPin();
          if(!missing){missing=true;tell('Check the offline map in Settings.',true)}
        };
        requests.push({key:t.key,active:valid,done(src){
          if(!valid())return;
          if(src){
            img.onerror=failed;
            img.onload=()=>{
              if(img.parentNode!==ground||disposed)return;
              if(img.naturalWidth!==256||img.naturalHeight!==256)return failed();
              reportPin();
            };
            img.src=src;
          }else failed();
        }});
      }
      old.forEach(img=>img.remove());reportPin();pump();
    }
    function pin(x,y,c,label,title,entry,group=false,selected=false){
      const index=assigned.push(entry)-1;
      return `<button type="button" class="dm-marker ${group?'dm-group':''} ${selected?'dm-selected':''}" style="left:${x}px;top:${y}px;--dot:${c}" aria-label="${esc(title)}" title="${esc(title)}" data-map-index="${index}">${esc(label)}</button>`
    }
    function drawPins(){
      assigned=[];
      if(locator?.preview&&!marked)return;
      if(locator){
        const p=position(points[0]);
        layer.innerHTML=(locator.original||marked?'<span class="dm-initial" style="left:'+p.x+'px;top:'+p.y+'px"></span>':'')+
          (marked?'':'<span class="dm-target"></span>');
        return;
      }
      const labels=[],stops=[];
      let html='';
      for(const {g,pts,x,y} of grouped){
        const p=position({x,y}), c=color(g.n);
        const pixels=pts.map(q=>({...position(q),q}));
        const radius=Math.max(...pixels.map(b=>Math.hypot(b.x-p.x,b.y-p.y)));
        const groupedHere=!detail&&g.n!==ungroup&&pts.length>1&&radius<(compact?40:58)&&v.z<18;
        if(groupedHere){
          if(p.x<-radius-20||p.x>width+radius+20||p.y<-radius-20||p.y>height+radius+20)continue;
          const r=Math.max(radius+6,compact?19:23), isActive=g.n===active;
          html+=`<span class="dm-halo ${isActive?'dm-selected':''}" style="left:${p.x}px;top:${p.y}px;width:${r*2}px;height:${r*2}px;--dot:${c}"></span>`;
          for(const b of pixels)html+=`<i class="dm-pip" style="left:${b.x}px;top:${b.y}px;background:${c}"></i>`;
          html+=pin(p.x,p.y,c,g.n,'Area '+g.n+' · '+g.title+' · '+pts.length+' visits. Zoom in.',{group:g,pts},true,isActive);
          labels.push({...p,text:g.title==='Local visits'?'Area '+g.n:g.title,priority:isActive?1:0});
        }else{
          for(const b of pixels){
            if(b.x<0||b.y<0||b.x>width||b.y>height)continue;
            let prev=stops.find(s=>Math.hypot(b.x-s.x,b.y-s.y)<21);
            if(prev)prev.pts.push(b.q);else stops.push({...b,pts:[b.q]});
          }
        }
      }
      for(const {x,y,pts} of stops){
        const q=pts[0],n=pts.length;
        html+=pin(x,y,color(q.group),n>1?'+'+n:detail?q.index:q.group,
          n>1?n+' visits':(q.v.name||q.v.address)+(q.group?' · Area '+q.group:''),{pts},false,q.group===active);
      }
      const used=[];
      for(const p of labels.sort((a,b)=>b.priority-a.priority)){
        const w=p.text.length*6+12, x=clip(p.x,w/2+2,width-w/2-2),y=p.y+23;
        if(w>width-10||y>height-12||used.some(u=>Math.abs(x-u.x)<(w+u.w)/2&&Math.abs(y-u.y)<18)||
           labels.some(q=>Math.abs(x-q.x)<w/2+8&&Math.abs(y-q.y)<20))continue;
        used.push({x,y,w});
        html+=`<span class="dm-city" style="left:${x}px;top:${y}px">${esc(p.text)}</span>`;
      }
      layer.innerHTML=html;
    }
    function draw(){
      if(!v||disposed)return;
      popup.hidden=true;popup.replaceChildren();
      if(compact&&!locator)compactView={fingerprint,v:{...v},moved:v!==home,ungroup};
      find('[data-mapcmd=in]').disabled=v.z>=19;find('[data-mapcmd=out]').disabled=v.z<=0;
      const miles=24901.46*Math.cos(latitude(v.y)*Math.PI/180)/size(v.z);
      const feet=miles*56<.1;
      const units=feet?miles*5280:miles;
      const step=(feet?[1,2,5,10,20,25,50,100,200,250,500]:[.1,.2,.5,1,2,5,10,20,50,100,200,500,1000,2000,5000]).filter(n=>n<=units*56).at(-1)||1;
      const scale=find('.dm-scale');
      scale.textContent=step+(feet?' ft':' mi');scale.style.width=step/units+'px';
      const dx=Math.round(width/2-v.x*size(v.z)),dy=Math.round(height/2-v.y*size(v.z));
      el.style.backgroundPosition=dx+'px '+dy+'px';
      // At house-number zoom keep the public label legible through the pin.
      const close=Math.round(v.z)>=18;
      el.classList.toggle('dm-close',close);
      drawPins();
      const outside=streets()&&!Geo.inRegion({lat:latitude(v.y),lon:360*v.x-180},currentRegion);
      tell(outside?'Outside '+currentRegion.region+' · Choose another map in Settings':'');clearTimeout(timer);++seq;
      // Reuse the previous local tiles until the viewport settles.
      if(streets()){
        const visibleTiles=tiles(v,width,height);
        const locations=new Map(visibleTiles.map(t=>[tileSlot(t),t]));
        if(pinning){
          const radius=close?32:16;
          required=visibleTiles.filter(t=>t.left<width/2+radius&&t.left+t.width>width/2-radius&&
            t.top<height/2+radius&&t.top+t.height>height/2-radius).map(tileSlot);
        }
        for(const image of [...ground.children]){
          const t=locations.get(image.dataset.slot);
          if(t)place(image,t);else image.remove();
        }
        timer=setTimeout(fill,180);
      }
      reportPin();
    }
    function zoom(step,x=width/2,y=height/2){
      const z=clip(v.z+step,0,19);
      if(z===v.z)return;
      const ratio=1/size(v.z)-1/size(z);
      v={x:wrap(v.x+(x-width/2)*ratio),y:clip(v.y+(y-height/2)*ratio,0,1),z};
      if(step<0)ungroup=0;draw();
    }
    function showPin(index){
      const entry=assigned[index];if(!entry)return;
      if(entry.group){
        ungroup=entry.group.n;
        v=fit(entry.pts,width,height);draw();return;
      }
      popup.innerHTML=`<div class="dm-pophead"><b>${num(entry.pts.length,'visit')}</b><button type="button" data-mapcmd="close" aria-label="Close visit details">×</button></div>`+
      entry.pts.map(({v:p,group})=>`<div class="dm-info"><b>${esc(p.name||'Visit')}</b><p>${esc(p.address)}</p>
      <div>${group?btn('area','Area '+group,'','link',group):''}${btn('edit','Edit','','link',p.ownerId||p.id)}${btn('book',p.status==='booked'?'Reschedule':'Book','','link',p.id)}</div></div>`).join('');
      popup.hidden=false;popup.scrollTop=0;popup.querySelector('button').focus({preventScroll:true});
    }
    function move(x,y){
      v={x:wrap(v.x+x/size(v.z)),y:clip(v.y+y/size(v.z),0,1),z:v.z};
      draw();
    }
    const buttons={
      in:()=>zoom(1),out:()=>zoom(-1),fit(){ungroup=0;v=home;draw()},
      street(){switchMode(!online)},close(){popup.hidden=true},
      retry(){ground.replaceChildren();draw()},

    };
    el.addEventListener('click',e=>{
      const button=e.target.closest('button');
      if(!button){
        popup.hidden=true;return;
      }
      if(button.dataset.mapcmd)buttons[button.dataset.mapcmd]();
      else if(button.dataset.mapIndex!==undefined)showPin(+button.dataset.mapIndex);
    });
    el.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&(!ask.hidden||!popup.hidden)){
        e.preventDefault();e.stopPropagation();ask.hidden=true;popup.hidden=true;el.focus({preventScroll:true});return;
      }
      if(!ask.hidden||!popup.hidden)return;
      const step=e.shiftKey?1:64;
      const keys={ArrowRight:()=>move(step,0),ArrowLeft:()=>move(-step,0),ArrowUp:()=>move(0,-step),ArrowDown:()=>move(0,step),'+':buttons.in,'=':buttons.in,'-':buttons.out,Home:buttons.fit};
      if(Object.hasOwn(keys,e.key)){e.preventDefault();keys[e.key]()}
    });
    el.addEventListener('pointerdown',e=>{
      if(e.button!==0||e.target.closest('button,.dm-ask,.dm-pop')||drag||!ask.hidden)return;
      drag={id:e.pointerId,x:e.clientX,y:e.clientY};el.setPointerCapture(e.pointerId);
      el.classList.add('dm-moving');
      reportPin();
    });
    el.addEventListener('pointermove',e=>{
      if(!drag||drag.id!==e.pointerId)return;
      const dx=drag.x-e.clientX,dy=drag.y-e.clientY;drag.x=e.clientX;drag.y=e.clientY;
      if(!dx&&!dy)return;
      v={x:wrap(v.x+dx/size(v.z)),y:clip(v.y+dy/size(v.z),0,1),z:v.z};
      if(!frame)frame=requestAnimationFrame(()=>{frame=null;draw()});
    });
    el.addEventListener('lostpointercapture',()=>{
      drag=null;el.classList.remove('dm-moving');
      if(frame){cancelAnimationFrame(frame);frame=null;draw()}else reportPin();
    });
    const atPointer=(e,step)=>{const rect=el.getBoundingClientRect();zoom(step,e.clientX-rect.left,e.clientY-rect.top)};
    el.addEventListener('dblclick',e=>{if(!e.target.closest('button,.dm-ask,.dm-pop'))atPointer(e,1)});
    let lastWheel=-100;
    el.addEventListener('wheel',e=>{
      if(!ask.hidden||!popup.hidden||e.ctrlKey||!e.deltaY)return;
      e.preventDefault();
      if(e.timeStamp-lastWheel<90)return;
      lastWheel=e.timeStamp;atPointer(e,e.deltaY>0?-1:1);
    },{passive:false});
    const ro=new ResizeObserver(resize);ro.observe(el);
    function visibility(){
      if(!el.isConnected||inDialog&&!inDialog.open){dispose();return}
      if(streets()&&visible()){clearTimeout(timer);timer=setTimeout(fill,180)}
    }
    const io=new IntersectionObserver(([entry])=>{tabVisible=entry.isIntersecting;visibility()});io.observe(el);
    const mo=new MutationObserver(visibility);
    document.querySelectorAll('dialog').forEach(d=>mo.observe(d,{attributes:true,attributeFilter:['open']}));
    document.addEventListener('visibilitychange',visibility);
    function dispose(){
      disposed=true;ro.disconnect();io.disconnect();mo.disconnect();document.removeEventListener('visibilitychange',visibility);
      clearTimeout(timer);cancelAnimationFrame(frame);live.delete(el);
    }
    live.set(el,{dispose,mode});mode();resize();
  }
  function mount(){
    for(const [el,m] of live)if(!el.isConnected)m.dispose();
    document.querySelectorAll('[data-dm-map]').forEach(el=>{
      const def=defs.get(el.dataset.dmMap);
      if(def&&!live.has(el))install(el,def);
    });
    defs.clear();
  }
  function reset(){
    generation++;online=true;requests=[];defs.clear();compactView=null;
    for(const [el,m] of live){m.dispose();el.remove()}
  }
  return {markup,mount,reset,project,latitude,fit,tiles,refresh:()=>switchMode(true)};
})();
function overview(groups,active,W=330,H=205,detail=false){
  return MapUI.markup(groups,active,W,H,detail);
}
if(typeof module!=='undefined'&&module.exports)module.exports=MapUI;

