let currentRoomPresence;
if (typeof window !== 'undefined') {
  window.NoesisRoomView = {
    setPresence(room, markers) { currentRoomPresence?.(room, markers); },
  };
}

// P-FLOORAV-01: only the currently displayed room can replace its floor markers.
function floorPresence(room, incomingRoom, markers) {
  if (room !== incomingRoom || !Array.isArray(markers)) return null;
  let hasLocal = false;
  const valid = markers.filter(marker => {
    if (!marker || typeof marker.label !== 'string' || !marker.label.trim() || marker.label.length > 64
        || !Number.isInteger(marker.icon) || marker.icon < -1 || marker.icon > 7
        || typeof marker.self !== 'boolean') return false;
    if (marker.self) {
      if (hasLocal) return false;
      hasLocal=true;
    }
    return true;
  });
  return hasLocal ? valid : [];
}

// Peer positions are room-level presence. Lay out the pins near the entry on
// the projected floor and keep the local marker at its own preview position.
function floorPresencePoints(markers, local, entry, center) {
  let slot = 0;
  const direction = center[0] >= entry[0] ? 1 : -1;
  const depth = center[1] >= entry[1] ? 1 : -1;
  return markers.map(marker => {
    if (marker.self) return local;
    let point;
    do {
      const column = slot % 4 + 1;
      const row = Math.floor(slot++ / 4);
      point = [entry[0] + direction * column * 54, entry[1] + depth * row * 48];
    } while (Math.abs(point[0] - local[0]) < 48 && Math.abs(point[1] - local[1]) < 44);
    return point;
  });
}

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
  const plan = $('plan');
  delete plan.dataset.outline;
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

  let floor,here,route,dest,scene,frame,previous=0,landmarks=[],presence=[];
  const updatePresence = (incomingRoom, markers) => {
    const next=floorPresence(room.id,incomingRoom,markers);
    if (next===null || signal.aborted) return;
    presence=next;
    scene?.setPresence(presence, floor?.start);
  };
  currentRoomPresence=updatePresence;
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
  function load(items, outlineReason) {
    if (outlineReason) plan.dataset.outline = 'true';
    $('roomCanvas').setAttribute('aria-label', outlineReason
      ? 'Room footprint. Use the floor projection and zoom controls to inspect it.'
      : 'Room plan. Select a landmark or a floor point to preview a walk.');
    const style=getComputedStyle(plan);
    const finish=name=>style.getPropertyValue('--'+name).trim();
    const fixtures=roomFixtures(items,finish);
    const counts=new Map();
    landmarks=fixtures.filter(p=>p.rank<9).sort((a,b)=>a.rank-b.rank);
    for (const p of landmarks) {
      const n=(counts.get(p.name)||0)+1;
      counts.set(p.name,n);
      if (n>1) p.name+=' '+n;
    }
    if (outlineReason) {
      text('roomHint', outlineReason);
      $('poiList').replaceChildren();
    } else {
      floor=roomFloor(room.size,fixtures.map(p=>p.item));
      here=floor.start;
      text('roomHint',fixtures.length+' objects  ·  Select a landmark to route  ·  Shift-click to move Nous');
      nearby();
    }
    scene=roomScene({$,L,W,fixtures,finish,landmarks,listen,click,pressed,choose,redraw});
    scene.setPresence(presence, floor?.start);
    fit();
    if (!outlineReason && !here) text('planContent','No walkable floor is available.');
  }
  function dispose() {
    if (currentRoomPresence===updatePresence) currentRoomPresence=null;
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

// Catalog silhouettes, material, symbol and label priority. High services are
// shown along their ground projection so the cutaway never gets a ceiling.
const roomCatalog = {
  door:['portal','iron','↦',2], entry_gate:['gate','steel','↦',3],
  passport_booth:['booth','alloy','✦',1], access_reader:['screen','iron','▣',5],
  reception_desk:['desk','steel','◆',0], service_desk:['desk','bronze','★',0],
  police_desk:['desk','steel','✦',0], counter:['desk','alloy','◆',1],
  work_desk:['desk','bronze','▰',5], console_table:['desk','alloy','▣',2],
  workbench:['desk','bronze','▥',4], meeting_table:['table','bronze','◈',4],
  speaker_dais:['table','bronze','◖',1], seat:['seat','leather','▫',9],
  assembly_seat:['seat','steel','▫',9], library_stack:['rack','bronze','▥',1],
  records_archive:['rack','bronze','▤',1], shelf:['rack','steel','▥',4],
  data_vault:['vault','iron','▣',1], pickup_locker:['vault','alloy','▥',2],
  server_rack:['rack','iron','▤',3], storage_rack:['rack','steel','▤',4],
  tool_cabinet:['vault','bronze','▣',4], cargo_crate:['vault','bronze','▤',6],
  control_console:['screen','iron','▣',2], kiosk:['screen','glass','▣',1],
  search_terminal:['screen','glass','⌕',1], vote_display:['screen','glass','▣',1],
  info_wall:['screen','glass','i',3], display_sheet:['sign','glass','▤',4],
  fan_housing:['drum','steel','✲',3], turbine_generator:['drum','steel','✲',2],
  life_support_unit:['plant','alloy','⊕',2], coolant_tank:['drum','glass','◉',3],
  compute_column:['drum','glass','◉',1], power_core:['drum','bronze','ϟ',1],
  suppression_unit:['plant','oxide','✦',5], test_rig:['plant','steel','◈',3],
  fabricator:['plant','bronze','▣',2], battery_bank:['plant','iron','ϟ',3],
  power_panel:['screen','oxide','ϟ',5], network_switch:['rack','iron','⇄',5],
  switchgear:['vault','steel','ϟ',4], heat_exchanger:['plant','steel','✦',3],
  valve_manifold:['plant','oxide','✣',4], air_monitor:['screen','glass','◉',6],
  charging_dock:['table','alloy','ϟ',2], robot_arm:['arm','bronze','⚙',2],
  conveyor:['rack','steel','⇄',4], gantry_crane:['gate','bronze','↔',2],
  partition:['wall','alloy','',9], guard_rail:['gate','iron','',9],
  wall_rib:['wall','iron','',9], truss_column:['wall','steel','',9],
  corridor_panel:['wall','alloy','',9], round_wall:['wall','alloy','',9],
  window:['wall','glass','',9], raised_deck:['platform','alloy','',9],
  column_platform:['drum','iron','',9], pipe_run:['line','iron','',9],
  cable_tray:['line','iron','',9], floor_marking:['mark','amber','',9],
  light:['lamp','amber','',9], light_ring:['ring','amber','',9]
};
function roomFixtures(items,finish) {
  const out=[];
  for (const item of items) {
    if (!item || typeof item.kind!=='string'||!Array.isArray(item.pos)||!Array.isArray(item.size)) continue;
    const {kind,pos:[x,y,z],size:[w,h,d],rotY=0}=item;
    if (![x,y,z,w,h,d,rotY].every(Number.isFinite) || Math.min(w,h,d)<=0 ||
      /tree|grass|garden|foliage|bush|shrub|planter/i.test(kind)) continue;
    const [shape,material,icon,rank]=Object.hasOwn(roomCatalog,kind)?roomCatalog[kind]:['wall','steel','◇',6];
    const color=finish(material);
    const type=kind.replaceAll('_',' ').replace(/^./,s=>s.toUpperCase());
    const detail=String(item.label||type).replace(/visitor passes/gi,'visits').replace(/show your DID/gi,'show passport').slice(0,150);
    const short=detail.split(/[:·]/)[0].trim();
    const name=short && short.length<41?short:type;
    out.push({item,kind,name,detail:name===detail?type:detail,shape,color,icon,rank,x,z,w,d,
      h:Math.min(3.5,h),base:Math.max(0,y-h/2),c:Math.cos(rotY),s:Math.sin(rotY)});
  }
  return out;
}

function roomScene({$,L,W,fixtures,finish,landmarks,listen,click,pressed,choose,redraw}) {
  const canvas=$('roomCanvas'), mini=$('floorMini'), layer=document.createElement('canvas');
  const avatarLayer=$('roomAvatars');
  const avatarColors=['#1264cf','#3153b7','#1c7259','#2f6893','#934d19','#7545a5','#8c3c6f','#1c6481'];
  let avatarNodes=[], avatarMarkers=[], arrival;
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
  const alloy=finish('alloy');
  const deck=finish('deck'), hull=finish('hull'), steel=finish('steel'), iron=finish('iron'), amber=finish('amber');
  function sheen(a,b,stops) {
    const g=art.createLinearGradient(...a,...b);
    for (let i=0;i<stops.length;i++) g.addColorStop(i/(stops.length-1),stops[i]);
    return g;
  }
  // Fixtures and light pools are baked into the floor layer, never into the walking overlay.
  function pool(x,z,radius,opacity) {
    const [a,b]=project(x,z);
    const r=scale*radius;
    art.save();
    art.translate(a,b); art.scale(1,iso?.55:1);
    const light=art.createRadialGradient(0,0,0,0,0,r);
    light.addColorStop(0,'#ffc075'); light.addColorStop(.48,'#f18a334e'); light.addColorStop(1,'#df6a1700');
    art.globalAlpha=opacity; art.fillStyle=light; art.fillRect(-r,-r,2*r,2*r);
    art.restore();
  }
  function strip(a,b,intensity=1) {
    art.save();
    art.lineCap='round';
    art.shadowColor='#ff821a'; art.shadowBlur=Math.min(18,scale*.38)*dpr;
    path(art,[a,b],null,'#ff922eee',intensity*2.4);
    path(art,[a,b],null,'#fff1c8',intensity);
    art.restore();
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
        // Directional shading also gives each face along a tank a different value.
        const normal=(top[j][1]-top[i][1])/Math.hypot(top[i][0]-top[j][0],top[j][1]-top[i][1]);
        path(art,face,'rgba(5,7,12,'+(.53-.32*normal)+')');
        if (base.length===4) {
          if ((high-low)*scale>10) path(art,face,sheen(top[i],bottom[i],['#ffffff0e','#10131b00','#07080e71']));
          path(art,[bottom[i],top[i]],null,'#0006',.8);
        }
      }
    }
    path(art,top,color);
    path(art,top,sheen(top[0],top[base.length/2],['#ffffff29','#ffffff04','#10121a46']),'#b7c1cf75',.65);
  }
  function drawObject(p) {
    const {x,z,w,d,shape,h,color}=p;
    const base=footprint(p),lift=Math.min(p.base,1.8);
    const box=(u,v,a,b,start,end,tone=color)=>block(footprint(p,u,v,a,b),lift+h*start,lift+h*end,tone);
    const all=(top,tone=color)=>box(0,0,1,1,0,top,tone);
    if (shape==='lamp') return pool(x,z,2.8,.24);
    if (shape==='ring') {
      art.beginPath(); art.ellipse(...project(x,z),scale*w/2,scale*d*(iso?.28:.5),0,0,2*Math.PI);
      art.strokeStyle=amber+'83'; art.lineWidth=1.4; art.stroke(); return;
    }
    if (shape==='mark'||shape==='line') {
      path(art,base.map(v=>project(...v)),color+(shape==='mark'?'47':'28')); return;
    }
    const detailed=Math.max(w,d)*scale>=15;
    const rail=(height,amount=.7)=>{
      const edge=base.map(v=>project(...v,lift+h*height));
      for (let i=0;i<4;i++) {
        const a=edge[i],b=edge[(i+1)%4];
        if (a[0]>b[0] && Math.hypot(a[0]-b[0],a[1]-b[1])>10) strip(a,b,amount);
      }
    };
    art.save();
    if (detailed) { art.shadowColor='#030408a6'; art.shadowBlur=Math.min(14,scale*.19)*dpr; }
    path(art,base.map(([a,b])=>project(a+.12,b+.09)),'#03050887');
    art.restore();
    switch (shape) {
      case 'portal': case 'sign':
        block(base,0,shape==='portal'?.16:.08,color);
        if (shape==='portal') rail(.16);
        break;
      case 'gate': case 'booth':
        if (shape==='booth') all(.44);
        for (const side of [-.44,.44]) box(side,0,.12,1,0,1,steel);
        box(0,0,1,1,.94,1,shape==='gate'?'#353e4933':'#394353e6');
        if (detailed) rail(.95,.72);
        break;
      case 'seat':
        all(.51); box(0,.42,1,.16,.51,1,iron); break;
      case 'table': case 'desk':
        box(0,0,.9,.87,0,.86,iron);
        box(0,0,1,1,.86,1);
        if (shape==='desk') {
          if (detailed) rail(.86);
          box(-.21,.18,.26,.24,1,1.14,'#202a35');
          if (detailed) box(-.21,.18,.2,.16,1.14,1.15,'#688caf');
        }
        break;
      case 'screen':
        all(.82); box(0,.12,.92,.7,.82,1,'#19212e'); box(0,.12,.73,.46,1,1.01,'#5c7da0'); break;
      case 'rack': case 'vault': case 'plant':
        all(1);
        if (detailed && shape==='rack' && iso) {
          for (let n=1;n<=4;n++) {
            const edge=base.map(v=>project(...v,lift+h*n/5));
            for (let i=0;i<4;i++) {
              const a=edge[i],b=edge[(i+1)%4];
              if (a[0]>b[0]) path(art,[a,b],null,n===4?'#ffbf77de':'#1b1715bd',1);
            }
          }
        }
        for (let j=-1;j<=1;j++) box(j*.3,0,.22,.82,1,1.01,'#1c202784');
        break;
      case 'drum': {
        const rim=(fraction)=>Array.from({length:24},(_,i)=>[x+w*fraction*Math.cos(i*Math.PI/12),z+d*fraction*Math.sin(i*Math.PI/12)]);
        block(rim(.5),lift,lift+h,color);
        if (detailed) {
          const core=p.kind==='power_core';
          block(rim(.4),lift+h,lift+h,'#20232a');
          block(rim(.29),lift+h,lift+h,core?'#b67539':steel);
          const ring=rim(.41).map(v=>project(...v,lift+h));
          art.save(); art.shadowColor='#ff882f'; art.shadowBlur=core?10*dpr:0;
          path(art,[...ring,ring[0]],null,core?'#ffe6ae':'#cf9f69',core?1.8:1); art.restore();
        }
        break;
      }
      case 'arm':
        box(0,0,.6,.6,0,.44,iron); box(0,0,.33,.33,.44,1); box(.18,0,.64,.24,.76,1);
        break;
      case 'wall':
        all(Math.min(1,1.25/h));
        if (detailed && iso) rail(.07,.65);
        break;
      default: all(1);
    }
  }
  const sorted=fixtures.slice().sort((a,b)=>(a.x+a.z)-(b.x+b.z));
  function render() {
    if (!width || !height) return;
    const compact=height<520;
    const reserve=compact?132:212;
    // Include the 38 cm fascia on both sides so Fit keeps the entire shell visible.
    const span=iso?cos*(L+W+1.52):L+.76, depth=iso?(L+W+1.52)/2:W+.76;
    scale=Math.max(1,Math.min((width-42)/span,Math.max(40,height-reserve)/depth))*zoom;
    ox=width/2+panX; oy=height/2+(compact?11:24)+panY;
    art.clearRect(0,0,width,height);
    const base=[[-L/2,-W/2],[L/2,-W/2],[L/2,W/2],[-L/2,W/2]];
    // A recessed deck and a segmented metal fascia surround the published footprint.
    const rim=(pad)=>base.map(([x,z])=>[x+Math.sign(x)*pad,z+Math.sign(z)*pad]);
    const outside=rim(.38);
    art.save(); art.shadowColor='#000c'; art.shadowBlur=28*dpr; art.shadowOffsetY=13*dpr;
    path(art,outside.map(v=>project(...v,-.72)),'#111217'); art.restore();
    block(outside,-.72,0,hull);
    block(rim(.18),-.03,0,iron);
    block(base,0,0,deck);
    art.save(); art.clip();
    const spacing=Math.max(1,Math.ceil(10/scale));
    function seam(a,b) {
      path(art,[a,b],null,'#0c0d1266',.85);
      path(art,[[a[0],a[1]+.8],[b[0],b[1]+.8]],null,'#ffffff12',.6);
    }
    for (let x=-L/2;x<L/2;x+=spacing) seam(project(x,-W/2),project(x,W/2));
    for (let z=-W/2;z<W/2;z+=spacing) seam(project(-L/2,z),project(L/2,z));
    for (const p of sorted) {
      if (p.rank<3 && p.shape!=='portal') {
        const pad=footprint(p,0,0,1+1.3/p.w,1+1.3/p.d);
        path(art,pad.map(v=>project(...v)),amber+'0c',amber+'32',.75);
        pool(p.x,p.z,1.4+Math.min(1.8,Math.max(p.w,p.d)*.6),.33);
      }
      if (['lamp','mark','ring','line','platform'].includes(p.shape)) drawObject(p);
    }
    art.restore();
    for (let i=0;i<4;i++) {
      const a=base[i],b=base[(i+1)%4],back=i===0||i===3;
      const at=(t,pad=0)=>[a[0]+(b[0]-a[0])*t+pad*(i===1?1:i===3?-1:0),
                           a[1]+(b[1]-a[1])*t+pad*(i===2?1:i===0?-1:0)];
      const count=Math.max(1,Math.min(32,Math.round((i%2?W:L)/4)));
      if (back && iso) block([a,at(0,.32),at(1,.32),b],0,.94,hull);
      for (let j=0;j<count;j++) {
        const t=j/count;
        const atHeight=(fraction,y)=>project(...at(t+fraction/count,back||!iso?0:.38),y);
        const top=back?.94:0, bottom=back?0:-.72;
        path(art,[atHeight(0,top),atHeight(0,bottom)],null,'#090a0fc9',1);
        strip(atHeight(.32,top-.28),atHeight(.68,top-.28),Math.min(1.25,scale*.055));
        if (back || !iso) pool(...at(t+.5/count,-.25),2.15,.42);
      }
    }
    for (const p of sorted) if (!['lamp','mark','ring','line','platform'].includes(p.shape)) drawObject(p);
    redraw();
  }
  function setPresence(markers, entry) {
    avatarMarkers=markers; arrival=entry;
    avatarNodes=entry ? markers.map(marker=>{
      const node=document.createElement('div');
      node.className='room-avatar-pin'+(marker.self?' is-local':'');
      node.style.setProperty('--portrait',marker.icon===-1?'#4d5b70':avatarColors[marker.icon]);
      node.textContent=marker.label;
      node.title=marker.self ? 'Your Nous' : 'Room presence near the entry';
      return node;
    }) : [];
    avatarLayer.replaceChildren(...avatarNodes);
    if (latest) draw(...latest);
  }
  function positionPresence(here) {
    if (!here || !arrival || !avatarNodes.length) return [];
    const points=floorPresencePoints(avatarMarkers,project(here.x,here.z),
      project(arrival.x,arrival.z),project(0,0));
    for (let i=0;i<points.length;i++) {
      const [x,y]=points[i];
      avatarNodes[i].style.left=x+'px';
      avatarNodes[i].style.top=y+'px';
    }
    return points;
  }
  function markers(here,end,dest,avatars) {
    const occupied=[], seen=new Set();
    const rect=(x,y,w,h)=>({x:x-w/2,y:y-h/2,w,h});
    const fits=b=>b.x>4 && b.y>40 && b.x+b.w<width-4 && b.y+b.h<height-42 &&
      !occupied.some(a=>b.x<a.x+a.w+4 && b.x+b.w>a.x-4 && b.y<a.y+a.h+4 && b.y+b.h>a.y-4);
    hit=[];
    if (avatars.length) {
      for (const [x,y] of avatars) occupied.push(rect(x,y-12,62,54));
    } else if (here) occupied.push(rect(...project(here.x,here.z),32,32));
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
      const tone=active?'#784111':'#11151bef', bottom=box.y+box.h;
      path(ctx,[[cx,bottom],[x,y-(active?34:0)]],null,active?'#ffbb64':'#c3c7cbb3',1.5);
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
      path(ctx,[[x-5,y-5],[x,y+2],[x+5,y-5]],'#14171c');
      disk(ctx,x,y-11,9,'#161a20','#c9c6c0');
      ctx.fillStyle='white'; ctx.fillText(p.icon,x,y-10);
    }
  }
  function overview(here,points) {
    const w=mini.clientWidth,h=mini.clientHeight;
    if (!w || !h) return;
    const k=Math.min((w-4)/L,(h-4)/W);
    const at=(x,z)=>[w/2+k*x,h/2+k*z];
    small.clearRect(0,0,w,h);
    small.fillStyle='#23252a'; small.fillRect(...at(-L/2,-W/2),L*k,W*k);
    small.lineJoin='round';
    for (const p of sorted) {
      if (!['lamp','mark','ring','line','sign'].includes(p.shape)) path(small,footprint(p).map(v=>at(...v)),alloy);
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
      path(ctx,route,null,'#100e0bde',8);
      path(ctx,route,null,'#d77417',5.5);
      path(ctx,route,null,amber,3.5);
      ctx.setLineDash([4,10]); ctx.lineDashOffset=-performance.now()/75;
      path(ctx,route,null,'#fff2cf',2); ctx.setLineDash([]);
    }
    markers(here,end,dest,positionPresence(here));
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
    if (here && !avatarMarkers.some(marker=>marker.self)) {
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
  return {fit,draw,setPresence,dispose() {
    observer.disconnect(); clearInterval(pulse);
    avatarLayer.replaceChildren();
    for (const c of [canvas,layer,mini]) c.width=c.height=0;
    latest=null; hit=[];
  }};
}
