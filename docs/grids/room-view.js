// The map and the cutaway share one floor, one route and one preview position.
// Only the current room survives the response. The owner aborts every listener on exit.
function roomView({$,el,room,layout,select,guard,signal}) {
  const listen = (target,type,handler) => target.addEventListener(type,handler,{signal});
  const click = (id,fn) => listen($(id),'click',fn);
  const pressed = (id,on) => $(id).setAttribute('aria-pressed',String(on));
  const text = (id,value) => { if ($(id).textContent!==value) $(id).textContent=value; };
  const pins = new Map([['civic-center','City Hall'],['hub','Polis Hub'],['treasury','Treasury'],
    ['court','Court'],['immigration','Immigration'],['commons-archive','Archive'],['commons-workshop','Workshop']]);
  const rooms = layout.rooms;
  const {length:L,width:W} = room.size;
  const hall = room.kind==='hall';
  const stack = id => id.replace(/-d\d+$/,'');
  const levels = hall ? rooms.filter(r=>r.kind==='hall').sort((a,b)=>a.x-b.x)
    : rooms.filter(r=>r.wing===room.wing && stack(r.id)===stack(room.id)).sort((a,b)=>a.deck-b.deck);
  const step = n => select(levels[(levels.indexOf(room)+n+levels.length)%levels.length]);
  click('prevRoom',()=>step(1));
  click('nextRoom',()=>step(-1));
  $('prevRoom').disabled=$('nextRoom').disabled=levels.length<2;
  text('roomDeck',hall?'HUB':'D'+room.deck);
  text('roomAddress',hall?'Genesis  /  '+(room.id==='civic-center'?'Civic Center':'Spine hall'):'Wing '+room.wing+'  /  '+room.id);
  text('roomSize',+L.toFixed(1)+' × '+ +W.toFixed(1)+' m');
  text('roomAll','All '+rooms.length+' Rooms');
  $('roomSearch').value=$('allSearch').value='';
  function fold(on) {
    $('plan').classList.toggle('folded',on);
    $('foldPanel').setAttribute('aria-expanded',String(!on));
    text('foldPanel',on?'+':'−');
  }
  fold(false);
  click('foldPanel',()=>fold(!$('plan').classList.contains('folded')));
  function tab(inside) {
    fold(false);
    $('insideTab').hidden=!inside;
    $('allTab').hidden=inside;
    pressed('roomInside',inside);
    pressed('roomAll',!inside);
  }
  tab(true);
  click('roomInside',()=>tab(true));
  click('roomAll',()=>{ tab(false); directory(); });
  for (const [id,title] of pins) {
    const target=rooms.find(r=>r.id===id);
    if (!target) continue;
    const b=el('button',title);
    b.setAttribute('aria-pressed',String(room===target));
    b.onclick=()=>target===room?fit():select(target);
    $('quickRooms').append(b);
  }
  let wing='All';
  for (const name of ['All','Hub',...layout.wings.map(w=>w.id).filter(Boolean).sort()]) {
    const b=el('button',name);
    b.onclick=()=>{ wing=name; directory(); };
    $('wingChoices').append(b);
  }
  function row(title,description,icon,note,active,choose) {
    const b=el('button'), words=el('span');
    words.append(el('b',title),el('small',description));
    b.append(el('i',icon),words,el('small',note));
    b.title=title+' · '+description;
    b.setAttribute('aria-current',String(active));
    b.onclick=choose;
    return b;
  }
  function directory() {
    for (const b of $('wingChoices').children) b.setAttribute('aria-pressed',String(b.textContent===wing));
    const q=$('allSearch').value.trim();
    const results=q ? guideSearch(rooms,q).map(m=>m.room) : rooms;
    const list=results.filter(r=>wing==='All'||(wing==='Hub'?r.kind==='hall':r.wing===wing));
    $('allRooms').replaceChildren(...list.map(r=>row(pins.get(r.id)||r.name,
      r.home?'Private home · Door only':r.id,r.home?'⌂':r.kind==='hall'?'◆':'▤',
      r.kind==='hall'?'Hub':'D'+r.deck,r===room,()=>r===room?tab(true):select(r))));
    if (!list.length) $('allRooms').append(el('p','No matching rooms in this section.'));
  }
  listen($('allSearch'),'input',directory);

  let floor,here,route,dest,scene,frame,previous=0,landmarks=[];
  let walk=roomWalk(null,{type:'clear'});
  const speed=1.3;
  function status() {
    const remaining=walk.metres-walk.distance;
    $('walkCard').classList.toggle('active',!!dest);
    text('walkTarget',dest?.name || 'Choose a destination');
    text('walkInfo',!dest?'Select a landmark or floor point.' : !route?'No open path to this point.' :
      remaining>0 ? remaining.toFixed(1)+' m  ·  ~'+Math.ceil(remaining/speed)+' sec  ·  '+(walk.running?'Walking':walk.distance?'Paused':'Route ready') :
      walk.metres?'Arrived':'At this point');
    $('roomWalk').disabled=remaining<=0;
    $('clearWalk').disabled=!dest;
    text('roomWalk',walk.running?'Pause':walk.distance && remaining?'Resume':'Walk Route');
  }
  status();
  function nearby() {
    const q=$('roomSearch').value.toLowerCase().trim();
    const list=landmarks.filter(p=>(p.name+' '+p.detail+' '+p.kind.replaceAll('_',' ')).toLowerCase().includes(q));
    $('poiList').replaceChildren(...list.map(p=>row(p.name,p.detail,p.icon,
      here?'~'+Math.round(Math.hypot(here.x-p.x,here.z-p.z))+' m':'',p===dest,()=>choose(p))));
    if (!list.length) $('poiList').append(el('p',q?'No matching landmarks.':'Choose an open point on the floor.'));
  }
  listen($('roomSearch'),'input',nearby);
  function directions() {
    const legs=[];
    const points=route?.points || [];
    for (let i=1;i<points.length;i++) {
      const dx=points[i].x-points[i-1].x, dz=points[i].z-points[i-1].z;
      const dir=dx>0?'right':dx<0?'left':dz>0?'down':'up';
      if (legs.at(-1)?.dir!==dir) legs.push({dir,d:0});
      legs.at(-1).d+=Math.abs(dx)+Math.abs(dz);
    }
    $('walkDetails').hidden=!legs.length;
    $('walkDetails').open=!!legs.length && innerWidth>=590 && innerHeight>=675;
    $('walkSteps').replaceChildren(...legs.map(l=>el('li','Go '+l.dir+' '+l.d.toFixed(1)+' m')));
    if (legs.length) $('walkSteps').append(el('li','Arrive at '+dest.name));
  }
  function choose(point,moveStart=false) {
    if (!floor || !guard.open()) return;
    tab(true);
    cancelAnimationFrame(frame);
    if (moveStart) here=floor.nearest(point.x,point.z);
    else if (here) here=floor.nearest(here.x,here.z);
    dest=moveStart?null:point;
    route=dest && floor.route(here,dest);
    walk=roomWalk(walk,{type:'select',metres:route?.metres||0});
    status(); directions(); nearby(); redraw();
    $('insideTab').scrollTop=0;
  }
  click('clearWalk',()=>{ if (floor?.start) choose(floor.start,true); });
  click('roomWalk',async()=>{
    if (!route || walk.distance>=walk.metres) return;
    if (walk.running) {
      walk=roomWalk(walk,{type:'pause'});
      cancelAnimationFrame(frame);
      status(); nearby(); return;
    }
    const selected=route;
    if (!await guard.check() || signal.aborted || route!==selected || !guard.open()) return;
    walk=roomWalk(walk,{type:'play'});
    previous=0;
    status();
    frame=requestAnimationFrame(tick);
  });
  function tick(time) {
    if (!walk.running || signal.aborted) return;
    if (!guard.open()) previous=0;
    else if (!previous || time-previous>=32) {
      if (previous) walk=roomWalk(walk,{type:'tick',metres:Math.min(100,time-previous)*speed/1000});
      previous=time;
      status(); redraw();
    }
    if (walk.running) frame=requestAnimationFrame(tick);
    else nearby();
  }
  function redraw() {
    if (!scene) return;
    const points=route?.points || [];
    let i=1,d=walk.distance;
    for (;i<points.length;i++) {
      const a=points[i-1],b=points[i],dx=b.x-a.x,dz=b.z-a.z;
      const span=Math.hypot(dx,dz);
      if (d<span && walk.distance<walk.metres) {
        here={x:a.x+dx*d/span,z:a.z+dz*d/span}; break;
      }
      d-=span; here=b;
    }
    scene.draw(here,points.slice(i),dest,points.at(-1));
  }
  function fit() { scene?.fit(); }
  function load(items) {
    const fixtures=roomFixtures(items);
    const counts=new Map();
    landmarks=fixtures.filter(p=>p.rank<9).sort((a,b)=>a.rank-b.rank);
    for (const p of landmarks) {
      const n=(counts.get(p.name)||0)+1;
      counts.set(p.name,n);
      if (n>1) p.name+=' '+n;
    }
    floor=roomFloor(room.size,fixtures.map(p=>p.item));
    here=floor.start;
    text('roomHint',fixtures.length+' objects  ·  Select a landmark to route  ·  Shift-click to move Nous');
    nearby();
    scene=roomScene({$,L,W,fixtures,landmarks,listen,click,pressed,choose,redraw});
    fit();
    if (!here) text('planContent','No walkable floor is available.');
  }
  function dispose() {
    cancelAnimationFrame(frame);
    scene?.dispose();
    scene=floor=route=here=dest=null;
    landmarks=[];
    $('roomSearch').value=$('allSearch').value='';
    $('walkDetails').hidden=true;
    $('walkDetails').open=false;
    for (const id of ['roomHint','roomAddress','roomSize','roomDeck','poiList','allRooms','wingChoices','quickRooms',
      'walkSteps','walkTarget','walkInfo']) $(id).replaceChildren();
  }
  return {load,dispose};
}

// Catalog silhouettes, map colour, symbol and label priority. High services are
// shown along their ground projection so the cutaway never gets a ceiling.
const roomCatalog = {
  door:['portal','#417cde','↦',2], entry_gate:['gate','#708ec6','↦',3],
  passport_booth:['booth','#698ee8','✦',1], access_reader:['screen','#7189b9','▣',5],
  reception_desk:['desk','#ed9052','◆',0], service_desk:['desk','#efa64c','★',0],
  police_desk:['desk','#607bd3','✦',0], counter:['desk','#e89872','◆',1],
  work_desk:['desk','#c69679','▰',5], console_table:['desk','#7e94b0','▣',2],
  workbench:['desk','#cd9161','▥',4], meeting_table:['table','#dda269','◈',4],
  speaker_dais:['table','#be8667','◖',1], seat:['seat','#586a88','▫',9],
  assembly_seat:['seat','#6879b3','▫',9], library_stack:['rack','#7b91da','▥',1],
  records_archive:['rack','#8182ce','▤',1], shelf:['rack','#8893b1','▥',4],
  data_vault:['vault','#525cad','▣',1], pickup_locker:['vault','#996dd4','▥',2],
  server_rack:['rack','#6d7ab7','▤',3], storage_rack:['rack','#8599bb','▤',4],
  tool_cabinet:['vault','#c57958','▣',4], cargo_crate:['vault','#be926b','▤',6],
  control_console:['screen','#5489dd','▣',2], kiosk:['screen','#6277d2','▣',1],
  search_terminal:['screen','#5968c8','⌕',1], vote_display:['screen','#8465be','▣',1],
  info_wall:['screen','#6e8abb','i',3], display_sheet:['sign','#858ac1','▤',4],
  fan_housing:['drum','#7594bc','✲',3], turbine_generator:['drum','#8c9fc4','✲',2],
  life_support_unit:['plant','#a3a1d0','⊕',2], coolant_tank:['drum','#568cdb','◉',3],
  compute_column:['drum','#8e7ce1','◉',1], power_core:['drum','#f4a755','ϟ',1],
  suppression_unit:['plant','#d96a64','✦',5], test_rig:['plant','#9774c5','◈',3],
  fabricator:['plant','#d4835d','▣',2], battery_bank:['plant','#9c8ac2','ϟ',3],
  power_panel:['screen','#c9805f','ϟ',5], network_switch:['rack','#738bb1','⇄',5],
  switchgear:['vault','#899abe','ϟ',4], heat_exchanger:['plant','#9995c5','✦',3],
  valve_manifold:['plant','#9d7879','✣',4], air_monitor:['screen','#899ac5','◉',6],
  charging_dock:['table','#628dd6','ϟ',2], robot_arm:['arm','#ec9c55','⚙',2],
  conveyor:['rack','#8695b2','⇄',4], gantry_crane:['gate','#dfa14f','↔',2],
  partition:['wall','#afbdd4','',9], guard_rail:['gate','#8498b8','',9],
  wall_rib:['wall','#b2bfd0','',9], truss_column:['wall','#92a4bf','',9],
  corridor_panel:['wall','#aabece','',9], round_wall:['wall','#b5c5da','',9],
  window:['wall','#96b3ee','',9], raised_deck:['platform','#afc1de','',9],
  column_platform:['drum','#8798b1','',9], pipe_run:['line','#8697b0','',9],
  cable_tray:['line','#637593','',9], floor_marking:['mark','#da9645','',9],
  light:['lamp','#fff5da','',9], light_ring:['ring','#ffb957','',9]
};
function roomFixtures(items) {
  const out=[];
  for (const item of items) {
    if (!item || typeof item.kind!=='string'||!Array.isArray(item.pos)||!Array.isArray(item.size)) continue;
    const {kind,pos:[x,y,z],size:[w,h,d],rotY=0}=item;
    if (![x,y,z,w,h,d,rotY].every(Number.isFinite) || Math.min(w,h,d)<=0 ||
      /tree|grass|garden|foliage|bush|shrub|planter/i.test(kind)) continue;
    const [shape,color,icon,rank]=Object.hasOwn(roomCatalog,kind)?roomCatalog[kind]:['wall','#90a4c2','◇',6];
    const type=kind.replaceAll('_',' ').replace(/^./,s=>s.toUpperCase());
    const detail=String(item.label||type).replace(/visitor passes/gi,'visits').replace(/show your DID/gi,'show passport').slice(0,150);
    const short=detail.split(/[:·]/)[0].trim();
    const name=short && short.length<41?short:type;
    out.push({item,kind,name,detail:name===detail?type:detail,shape,color,icon,rank,x,z,w,d,
      h:Math.min(3.5,h),base:Math.max(0,y-h/2),c:Math.cos(rotY),s:Math.sin(rotY)});
  }
  return out;
}

function roomScene({$,L,W,fixtures,landmarks,listen,click,pressed,choose,redraw}) {
  const canvas=$('roomCanvas'), mini=$('floorMini'), layer=document.createElement('canvas');
  const ctx=canvas.getContext('2d'), small=mini.getContext('2d'), art=layer.getContext('2d');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const cos=Math.sqrt(3)/2;
  let width,height,scale,ox,oy,zoom=1,panX=0,panY=0,iso=true,dpr=1,drag,location,hit=[];
  let pulse,latest,dirtyTime=0;
  const project=(x,z,h=0)=>iso?[ox+scale*cos*(x-z),oy+scale*((x+z)/2-h*.82)]:[ox+scale*x,oy+scale*z];
  function path(c,points,fill,stroke,line=1) {
    c.beginPath();
    for (const p of points) c.lineTo(...p);
    if (fill) { c.closePath(); c.fillStyle=fill; c.fill(); }
    if (stroke) { c.strokeStyle=stroke; c.lineWidth=line; c.stroke(); }
  }
  function disk(c,x,y,r,color,border,line=1) {
    c.beginPath(); c.arc(x,y,r,0,2*Math.PI); c.fillStyle=color; c.fill();
    if (border) { c.lineWidth=line; c.strokeStyle=border; c.stroke(); }
  }
  function footprint(p,u=0,v=0,w=1,d=1) {
    return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>{
      const x=p.w*(u+a*w/2),z=p.d*(v+b*d/2);
      return [p.x+p.c*x+p.s*z,p.z-p.s*x+p.c*z];
    });
  }
  function block(base,low,high,color) {
    const top=base.map(p=>project(...p,high));
    if (iso && high>low) {
      const bottom=base.map(p=>project(...p,low));
      for (let i=0;i<base.length;i++) {
        const j=(i+1)%base.length;
        if (top[i][0]<=top[j][0]) continue;
        const face=[bottom[i],bottom[j],top[j],top[i]];
        path(art,face,color);
        path(art,face,top[i][1]<top[j][1]?'#0c204443':'#0e21426e');
      }
    }
    path(art,top,color,'#10244726',.55);
  }
  function drawObject(p) {
    const {x,z,w,d,shape,h,color}=p;
    const base=footprint(p),lift=Math.min(p.base,1.8);
    const box=(u,v,a,b,start,end,tone=color)=>block(footprint(p,u,v,a,b),lift+h*start,lift+h*end,tone);
    const all=(top,tone=color)=>box(0,0,1,1,0,top,tone);
    if (['lamp','ring','mark','line'].includes(shape)) {
      art.save(); art.globalAlpha=shape==='mark'?.42:.18;
      if (shape==='ring') {
        art.beginPath(); art.ellipse(...project(x,z),scale*w/2,scale*d*(iso?.28:.5),0,0,2*Math.PI);
        art.strokeStyle=color; art.lineWidth=2; art.stroke();
      } else path(art,base.map(v=>project(...v)),color);
      art.restore(); return;
    }
    path(art,base.map(([a,b])=>project(a+.12,b+.09)),'#20355923');
    switch (shape) {
      case 'portal': case 'sign':
        block(base,0,shape==='portal'?.16:.08,color);
        break;
      case 'gate': case 'booth':
        if (shape==='booth') all(.44);
        for (const side of [-.44,.44]) box(side,0,.12,1,0,1);
        box(0,0,1,1,.94,1,shape==='gate'?'#a1b6d844':'#b5d0faab');
        break;
      case 'seat':
        all(.51); box(0,.42,1,.16,.51,1,'#40577c'); break;
      case 'table': case 'desk':
        box(0,0,.83,.78,0,.86,'#596981');
        box(0,0,1,1,.86,1);
        if (shape==='desk') box(-.21,.18,.24,.22,1,1.12,'#30476c');
        break;
      case 'screen':
        all(.82); box(0,.12,.92,.7,.82,1,'#354f82'); box(0,.12,.73,.46,1,1.01,'#91b9ff'); break;
      case 'rack': case 'vault': case 'plant':
        all(1);
        for (let j=-1;j<=1;j++) box(j*.3,0,.22,.82,1,1.01,shape==='rack'?'#ffffff45':'#23366356');
        break;
      case 'drum':
        block(Array.from({length:24},(_,i)=>[x+w*.5*Math.cos(i*Math.PI/12),z+d*.5*Math.sin(i*Math.PI/12)]),lift,lift+h,color);
        break;
      case 'arm':
        box(0,0,.6,.6,0,.44,'#667594'); box(0,0,.33,.33,.44,1); box(.18,0,.64,.24,.76,1);
        break;
      case 'wall': all(Math.min(1,1.25/h)); break;
      default: all(1);
    }
  }
  const sorted=fixtures.slice().sort((a,b)=>(a.x+a.z)-(b.x+b.z));
  function render() {
    if (!width || !height) return;
    const compact=height<520;
    const reserve=compact?132:212;
    scale=Math.max(1,Math.min((width-42)/(iso?cos*(L+W):L),Math.max(40,height-reserve)/(iso?(L+W)/2:W)))*zoom;
    ox=width/2+panX; oy=height/2+(compact?11:24)+panY;
    art.clearRect(0,0,width,height);
    const base=[[-L/2,-W/2],[L/2,-W/2],[L/2,W/2],[-L/2,W/2]];
    art.save(); art.shadowColor='#000a'; art.shadowBlur=32; art.shadowOffsetY=17;
    path(art,base.map(v=>project(...v,-.24)),'#91a9c6'); art.restore();
    block(base,-.3,0,'#e6edf8');
    art.save(); art.clip();
    const spacing=Math.max(1,Math.ceil(8/scale));
    for (let x=-L/2;x<L/2;x+=spacing) path(art,[project(x,-W/2),project(x,W/2)],null,'#7287a636',.8);
    for (let z=-W/2;z<W/2;z+=spacing) path(art,[project(-L/2,z),project(L/2,z)],null,'#7287a636',.8);
    for (const p of sorted) {
      if (p.rank<3 && p.shape!=='portal') {
        const pad=footprint(p,0,0,1+1.3/p.w,1+1.3/p.d);
        path(art,pad.map(v=>project(...v)),p.color+'30',p.color+'60',.7);
      }
      if (['lamp','mark','ring','line','platform'].includes(p.shape)) drawObject(p);
    }
    art.restore();
    if (iso) {
      block([base[0],base[1],[L/2,-W/2+.14],[-L/2,-W/2+.14]],0,.78,'#f6f9ff');
      block([base[0],[-L/2+.14,-W/2],[-L/2+.14,W/2],base[3]],0,.78,'#edf5ff');
    }
    for (const p of sorted) if (!['lamp','mark','ring','line','platform'].includes(p.shape)) drawObject(p);
    redraw();
  }
  function markers(here,end,dest) {
    const occupied=[], seen=new Set();
    const rect=(x,y,w,h)=>({x:x-w/2,y:y-h/2,w,h});
    const fits=b=>b.x>4 && b.y>40 && b.x+b.w<width-4 && b.y+b.h<height-42 &&
      !occupied.some(a=>b.x<a.x+a.w+4 && b.x+b.w>a.x-4 && b.y<a.y+a.h+4 && b.y+b.h>a.y-4);
    hit=[];
    if (here) occupied.push(rect(...project(here.x,here.z),32,32));
    if (end) {
      const [x,y]=project(end.x,end.z);
      occupied.push(rect(x,y-18,32,40));
    }
    ctx.font='550 12px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textBaseline='middle'; ctx.textAlign='center';
    let labels=0;
    for (const p of dest?[dest,...landmarks]:landmarks) {
      if ((p===dest && seen.has(p)) || (p!==dest && p.rank>4) || labels>=(width<520?3:7)) continue;
      const active=p===dest;
      if (!active && seen.has(p.kind) && p.rank>0) continue;
      const [x,y]=active && end ? project(end.x,end.z) : project(p.x,p.z,p.h);
      if (x<0 || x>width || y<0 || y>height) continue;
      const word=p.name.length>22?p.name.slice(0,21)+'…':p.name;
      const w=Math.ceil(ctx.measureText(word).width)+20;
      const box=[0,25,50,76].map(rise=>rect(Math.min(width-w/2-6,Math.max(w/2+6,x)),y-(active?58:24)-rise,w,25)).find(fits);
      if (!box) continue;
      seen.add(p); seen.add(p.kind); occupied.push(box); labels++;
      hit.push({...box,p});
      const cx=box.x+w/2;
      const tone=active?'#88480e':'#14243bf2', bottom=box.y+box.h;
      path(ctx,[[cx,bottom],[x,y-(active?34:0)]],null,active?'#b36017':'#24334aa0',1.5);
      ctx.beginPath(); ctx.roundRect(box.x,box.y,w,box.h,6);
      ctx.fillStyle=tone; ctx.fill(); ctx.strokeStyle=active?'#ffd68e':'#ffffff55'; ctx.lineWidth=1; ctx.stroke();
      path(ctx,[[cx-5,bottom-1],[cx,bottom+5],[cx+5,bottom-1]],tone);
      ctx.fillStyle='#fff'; ctx.fillText(word,cx,box.y+13);
    }
    ctx.font='bold 11px -apple-system, sans-serif';
    for (const p of landmarks) {
      if (p===dest || p.rank>5 || hit.length>=48) continue;
      const [x,y]=project(p.x,p.z,p.shape==='sign'||p.shape==='portal'?0:p.h);
      const box=rect(x,y-10,18,19);
      if (!fits(box)) continue;
      hit.push({...box,p}); occupied.push(box);
      path(ctx,[[x-5,y-5],[x,y+2],[x+5,y-5]],'#14223c');
      disk(ctx,x,y-11,9,'#13223d','#f5f9ff');
      ctx.fillStyle='white'; ctx.fillText(p.icon,x,y-10);
    }
  }
  function overview(here,points) {
    const w=mini.clientWidth,h=mini.clientHeight;
    if (!w || !h) return;
    const k=Math.min((w-4)/L,(h-4)/W);
    const at=(x,z)=>[w/2+k*x,h/2+k*z];
    small.clearRect(0,0,w,h);
    small.fillStyle='#23334a'; small.fillRect(...at(-L/2,-W/2),L*k,W*k);
    small.lineJoin='round';
    for (const p of sorted) {
      if (!['lamp','mark','ring','line','sign'].includes(p.shape)) path(small,footprint(p).map(v=>at(...v)),'#8094b1');
    }
    if (points.length) {
      const route=[here,...points].map(p=>at(p.x,p.z));
      path(small,route,null,'#ffb954',2); disk(small,...route.at(-1),3,'#ffbe58');
    }
    if (here) disk(small,...at(here.x,here.z),3,'#4385ff','#fff');
  }
  function draw(here,points,dest,end) {
    latest=[here,points,dest,end];
    dirtyTime=performance.now();
    location=here;
    if (!width || !height) return;
    ctx.clearRect(0,0,width,height);
    ctx.drawImage(layer,0,0,width,height);
    const route=here?[here,...points].map(p=>project(p.x,p.z)):[];
    if (points.length) {
      ctx.lineJoin='round'; ctx.lineCap='round';
      path(ctx,route,null,'#fff',7);
      path(ctx,route,null,'#c56a11',5);
      path(ctx,route,null,'#ffb948',3);
      ctx.setLineDash([4,10]); ctx.lineDashOffset=-performance.now()/75;
      path(ctx,route,null,'#fff2cf',2); ctx.setLineDash([]);
    }
    markers(here,end,dest);
    if (end) {
      const [x,y]=project(end.x,end.z);
      const gold=ctx.createLinearGradient(x,y-38,x,y);
      gold.addColorStop(0,'#ffe796'); gold.addColorStop(.5,'#ffa929'); gold.addColorStop(1,'#da650c');
      ctx.save(); ctx.shadowBlur=9; ctx.shadowColor='#8d46068a';
      ctx.beginPath(); ctx.moveTo(x,y); ctx.bezierCurveTo(x-5,y-6,x-15,y-14,x-15,y-23);
      ctx.arc(x,y-23,15,Math.PI,Math.PI*2); ctx.bezierCurveTo(x+15,y-14,x+5,y-6,x,y);
      ctx.fillStyle=gold; ctx.fill(); ctx.strokeStyle='#8c450e'; ctx.lineWidth=1.6; ctx.stroke();
      ctx.restore(); disk(ctx,x,y-23,7,'#8d470e','#fff5ce',2);
    }
    if (here) {
      const [x,y]=route[0];
      const r=reduced.matches?20:21+4*Math.sin(performance.now()/365);
      disk(ctx,x,y,r,'#176bff27','#3487ff72');
      disk(ctx,x,y,10,'#146bff','#fff',2.6);
      if (points.length) {
        ctx.save(); ctx.translate(x,y); ctx.rotate(Math.atan2(route[1][1]-y,route[1][0]-x));
        path(ctx,[[6,0],[-4,5],[-2,0],[-4,-5]],'white'); ctx.restore();
      }
    }
    overview(here,points);
  }
  function resize() {
    width=canvas.clientWidth; height=canvas.clientHeight;
    dpr=Math.min(devicePixelRatio||1,2);
    for (const c of [canvas,layer,mini]) {
      const ref=c===mini?mini:canvas;
      c.width=Math.round(ref.clientWidth*dpr); c.height=Math.round(ref.clientHeight*dpr);
      c.getContext('2d').scale(dpr,dpr);
    }
    render();
  }
  function fit() { zoom=1; panX=panY=0; resize(); }
  function camera(on) {
    iso=on; pressed('isoView',on); pressed('topView',!on); fit();
  }
  function magnify(f,x=width/2,y=height/2) {
    const next=Math.max(.55,Math.min(8,zoom*f));
    panX+=(x-ox)*(1-next/zoom); panY+=(y-oy)*(1-next/zoom);
    zoom=next; render();
  }
  click('roomFit',fit); click('floorFit',fit);
  click('isoView',()=>camera(true)); click('topView',()=>camera(false));
  click('roomOut',()=>magnify(.8)); click('roomIn',()=>magnify(1.25));
  click('roomCenter',()=>{
    if (!location) return;
    const [x,y]=project(location.x,location.z);
    panX+=width/2-x; panY+=height/2-y; render();
  });
  listen(canvas,'wheel',e=>{
    e.preventDefault(); magnify(Math.exp(-e.deltaY*.002),e.offsetX,e.offsetY);
  });
  listen(canvas,'pointerdown',e=>{
    if (e.button!==0 || !e.isPrimary) return;
    drag={x:e.offsetX,y:e.offsetY,panX,panY};
    canvas.setPointerCapture(e.pointerId);
  });
  listen(canvas,'pointermove',e=>{
    if (!e.isPrimary) return;
    if (!drag) {
      canvas.style.cursor=find(e.offsetX,e.offsetY)?'pointer':'crosshair'; return;
    }
    const x=e.offsetX-drag.x,y=e.offsetY-drag.y;
    if (Math.hypot(x,y)<4 && !drag.panning) return;
    drag.panning=true; panX=drag.panX+x; panY=drag.panY+y; render();
  });
  const find=(x,y)=>hit.find(b=>x>=b.x && x<=b.x+b.w && y>=b.y && y<=b.y+b.h)?.p;
  listen(canvas,'pointercancel',()=>{ drag=null; });
  listen(canvas,'pointerup',e=>{
    if (!drag || !e.isPrimary) return;
    const panning=drag.panning;
    drag=null;
    if (panning) return;
    const point=find(e.offsetX,e.offsetY);
    if (point && !e.shiftKey) return choose(point);
    const dx=(e.offsetX-ox)/scale,dy=(e.offsetY-oy)/scale;
    const x=iso?dy+dx/(2*cos):dx,z=iso?dy-dx/(2*cos):dy;
    if (Math.abs(x)<=L/2 && Math.abs(z)<=W/2) choose({x,z,name:'Floor point'},e.shiftKey);
  });
  pressed('isoView',true); pressed('topView',false);
  const observer=new ResizeObserver(resize);
  observer.observe(canvas); observer.observe(mini);
  if (!reduced.matches) pulse=setInterval(()=>{ if (latest && performance.now()-dirtyTime>75) draw(...latest); },90);
  return {fit,draw,dispose() {
    observer.disconnect(); clearInterval(pulse);
    for (const c of [canvas,layer,mini]) c.width=c.height=0;
    latest=null; hit=[];
  }};
}
