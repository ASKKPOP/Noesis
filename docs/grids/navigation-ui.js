// The proxy admits the document. Revalidate on return, before playback and
// during a visit. A pending answer cannot reopen a hidden or superseded map.
function guardStation(grid, load, pause) {
  let access = { version: 0, phase: 'closed' };
  let interval, loading;
  const root = document.documentElement;
  const open = () => access.phase === 'open' && !document.hidden;
  function leave() {
    access = stationAccess(access, {type:'leave'});
    root.classList.remove('cleared');
    clearInterval(interval);
    pause();
  }
  function refuse() {
    leave();
    location.replace('/grids/immigration?grid=' + encodeURIComponent(grid));
  }
  async function check() {
    if (document.hidden) return false;
    root.toggleAttribute('inert', true);
    access = stationAccess(access, {type:'check'});
    const version = access.version;
    let status = 0;
    try {
      const response = await fetch('/grids/pass-check?grid=' + encodeURIComponent(grid), {
        credentials:'same-origin', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(10000)
      });
      status = response.status;
    } catch { /* An unavailable border never opens the map. */ }
    if (version !== access.version) return false;
    root.removeAttribute('inert');
    access = stationAccess(access, {type:'answer', version, status});
    if (!open()) {
      refuse();
      return false;
    }
    return true;
  }
  async function resume() {
    if (!await check()) return;
    try {
      loading ??= load();
      await loading;
      if (!open()) return;
      root.classList.add('cleared');
      clearInterval(interval);
      interval = setInterval(check, 30000);
    } catch {
      leave();
      document.getElementById('checkMessage').textContent = 'The station plan could not load. Reload to try again.';
    }
  }
  document.addEventListener('visibilitychange', () => document.hidden ? leave() : resume());
  window.addEventListener('pagehide', leave);
  window.addEventListener('pageshow', e => { if (e.persisted) resume(); });
  resume();
  return {check, open, refuse, snapshot:()=>access};
}

// Rendering owns only the progress on the current segment. The navigator
// owns the last waypoint reached, the remaining route, and the play state.
function stationJourney({network, layout, world, $, sv, el, fit, select, guard, grid, scale}) {
  const {nodes, edges} = network;
  const stops = layout.rooms.filter(r => nodes.has(r.id));
  const start = stops.find(r => r.id === 'immigration');
  if (!start) throw Error('Immigration Center unavailable');
  const origin = $('origin');
  const pairs = new Map([...nodes.keys()].map(id => [id,new Map()]));
  for (const e of edges) {
    pairs.get(e.a).set(e.b,e);
    pairs.get(e.b).set(e.a,e);
  }
  const point = id => nodes.get(id);
  const display = r => r.home ? r.id+' · Door' : r.kind === 'hall' ? r.name : r.id;
  const focus = () => { $('rail').classList.add('open'); $('q').focus(); };
  $('mobile').onclick = focus;
  $('closeRail').onclick = () => $('rail').classList.remove('open');
  function places(group, heading, list) {
    const section = el('details'), title = el('summary', heading);
    title.append(el('small',list.length));
    section.append(title);
    const options = el('optgroup');
    options.label = heading;
    for (const room of list) {
      const item = el('button',null,'res');
      item.append(el('span',display(room),'n'),el('span',room.home ? 'Private address' :
        room.wing ? 'Floor '+room.deck+' · '+room.zone : room.id,'s'));
      item.onclick = () => select(room);
      section.append(item);
      if (nodes.has(room.id)) options.append(new Option(display(room),room.id));
    }
    group.append(section);
    origin.append(options);
  }
  const directory = $('places');
  directory.append(el('h3','Destinations'));
  if (grid === 'genesis') {
    for (const [id, title, subtitle] of [['civic-center','City Hall','Civic Center'],['hub','Government Core','Genesis Polis'],['commons-market','Market Floor','Marketplace']]) {
      const room = stops.find(r => r.id === id);
      if (!room) continue;
      const item = el('button',null,'res feature'), words = el('span');
      words.append(el('span',title,'n'),el('span',subtitle,'s'));
      item.append($('image-'+id).content.cloneNode(true),words);
      item.onclick = () => select(room);
      directory.append(item);
    }
  }
  places(directory,'Spine halls',layout.rooms.filter(r => r.kind === 'hall'));
  for (const wing of [...layout.wings].sort((a,b) => a.id.localeCompare(b.id))) {
    const heading = wing.plant ? 'Power modules' : wing.other ? 'Other rooms' : 'Wing '+wing.id+' · '+wing.zone;
    places(directory,heading,layout.rooms.filter(r => r.kind === 'parcel' && (r.wing||'')===wing.id));
  }
  const segment = (a,b) => pairs.get(a).get(b);
  const coords = p => p.x+','+p.y;
  const mini = $('miniMap'), box = layout.bounds;
  mini.setAttribute('viewBox',[box.x-55,box.y-55,box.w+110,box.h+110].join(' '));
  for (const strip of [layout.spine,...layout.wings]) {
    sv('rect',{x:strip.x,y:strip.y,width:strip.w,height:strip.h,rx:15,fill:'#4b607e',stroke:'#b6c9e3','stroke-width':10},mini);
  }
  const layer = sv('g',{'pointer-events':'none'},world);
  const trail = sv('polyline',{fill:'none',stroke:'#ffb54f','stroke-width':4,'stroke-linejoin':'round','stroke-linecap':'round',
    'vector-effect':'non-scaling-stroke',style:'filter:drop-shadow(0 0 3px #ff8c27)'},layer);
  const track = sv('polyline',{fill:'none',stroke:'#ffbe64','stroke-width':33},mini);
  const finish = sv('g',{},layer);
  sv('path',{d:'M0 0 Q-13 -15 -13 -23 A13 13 0 1 1 13 -23 Q13 -15 0 0Z',fill:'#ffbc58',stroke:'#fff2d6','stroke-width':1.6},finish);
  sv('circle',{cy:-23,r:5,fill:'#71431d'},finish);
  const arrow = sv('g',{},layer);
  sv('circle',{r:18,fill:'#418aff54',stroke:'#79aaff'},arrow);
  sv('circle',{r:11,fill:'#357aff',stroke:'#fff','stroke-width':2},arrow);
  sv('path',{d:'M0 -8 6 6 0 3 -6 6Z',fill:'white'},arrow);
  const here = sv('circle',{r:51,fill:'#488afa',stroke:'white','stroke-width':16},mini);
  const there = sv('circle',{r:48,fill:'#ffc579'},mini);
  let state = {path:[start.id],running:false}, room = null;
  let fraction = 0, frame = 0, previous = 0, started = false;
  const move = action => { state=stationNavigate(network,state,action); };
  // Halls at different angles can share the same position along the spine.
  // Draw the turn beside the intervening hall, never through its room label.
  function drawnLeg(a,b) {
    const roomNode=a.kind==='room' ? a : b;
    if (roomNode.kind!=='room' || roomNode.wing) return [a,b];
    const other=stops.filter(r=>r.kind==='hall' && r.id!==roomNode.id &&
      r.x<=roomNode.x && r.x+r.w>=roomNode.x && r.y<Math.max(a.y,b.y) && r.y+r.h>Math.min(a.y,b.y));
    if (!other.length) return [a,b];
    const x=Math.max(...other.map(r=>r.x+r.w))+4;
    return [a,{x,y:a.y},{x,y:b.y},b];
  }
  function markerLabel(color) {
    const g=sv('g',{},layer);
    const back=sv('rect',{y:-13,height:26,rx:7,fill:'#0c192b',stroke:color,'stroke-width':1},g);
    const label=sv('text',{fill:color,'font-size':12,'font-weight':620,'text-anchor':'middle',y:4},g);
    return (p,dy)=>{
      g.style.display=p?'':'none';
      if (!p) return;
      const text=p.id==='civic-center'?'City Hall':p.label;
      if (label.textContent!==text) {
        label.textContent=text.length>23?text.slice(0,22)+'…':text;
        const width=Math.ceil(label.getComputedTextLength())+22;
        back.setAttribute('width',width);
        back.setAttribute('x',-width/2);
      }
      g.setAttribute('transform','translate('+coords(p)+') scale('+1/scale()+') translate(0 '+dy+')');
    };
  }
  const originTag=markerLabel('#b9d7ff'), arrivalTag=markerLabel('#ffce84');
  function paint() {
    const points=state.path.map(point), a=points[0], z=points.at(-1);
    const first=points[1] ? drawnLeg(a,points[1]) : [a,a];
    const segmentLengths=first.slice(1).map((p,i)=>Math.hypot(p.x-first[i].x,p.y-first[i].y));
    let travelled=fraction*segmentLengths.reduce((sum,d)=>sum+d,0), i=0;
    while (i<segmentLengths.length-1 && travelled>segmentLengths[i]) travelled-=segmentLengths[i++];
    const p=first[i], b=first[i+1], t=travelled/(segmentLengths[i]||1);
    const x=p.x+(b.x-p.x)*t, y=p.y+(b.y-p.y)*t;
    const rest=points.slice(2).flatMap((dest,j)=>drawnLeg(points[j+1],dest).slice(1));
    const route=[x+','+y,...first.slice(i+1).map(coords),...rest.map(coords)].join(' ');
    const angle=b===p ? -30 : Math.atan2(b.y-p.y,b.x-p.x)*180/Math.PI+90;
    originTag(!fraction && a.kind==='room' ? a : null,points.length>1 && z.y<a.y ? 39 : -39);
    const close=Math.abs(a.x-z.x)*scale()<176 && Math.abs(a.y-z.y)*scale()<85;
    arrivalTag(points.length>1 ? z : null,close && z.y>=a.y ? 34 : -56);
    arrow.setAttribute('transform','translate('+x+' '+y+') scale('+1/scale()+') rotate('+angle+')');
    finish.setAttribute('transform','translate('+coords(z)+') scale('+1/scale()+')');
    finish.style.display = there.style.display = points.length>1 ? '' : 'none';
    here.setAttribute('cx',x); here.setAttribute('cy',y);
    there.setAttribute('cx',z.x); there.setAttribute('cy',z.y);
    trail.setAttribute('points',route);
    track.setAttribute('points',route);
  }
  function fitRoute() {
    if (state.path.length<2 && !room) return fit(layout.bounds,38);
    const points=state.path.map(point);
    const xs=points.map(p=>p.x),ys=points.map(p=>p.y);
    fit({x:Math.min(...xs)-52,y:Math.min(...ys)-52,w:Math.max(...xs)-Math.min(...xs)+104,h:Math.max(...ys)-Math.min(...ys)+104},24);
  }
  function directions() {
    const legs=[];
    for (let i=1;i<state.path.length;i++) {
      const a=state.path[i-1], b=state.path[i], edge=segment(a,b), dest=point(b);
      let instruction = edge.label;
      switch (edge.kind) {
        case 'door': instruction = (i===1 && dest.kind!=='room' ? 'Leave ' : 'Reach ')+edge.label; break;
        case 'spoke': instruction = 'Take '+edge.label+' to '+(dest.wing?'Wing '+dest.wing:'the spine'); break;
        case 'link': instruction = 'Follow '+edge.label+' to '+(dest.wing?'the module':'the spine'); break;
        case 'lift': instruction = 'Take the lift to floor '+dest.deck; break;
        case 'gallery': case 'spine': instruction = edge.label+' · '+(dest.x>point(a).x?'right':'left'); break;
      }
      const last=legs.at(-1);
      if (last && (last.title===instruction || last.kind==='lift' && edge.kind==='lift')) {
        last.title=instruction; last.metres+=edge.metres;
      } else legs.push({kind:edge.kind,title:instruction,metres:edge.metres});
    }
    return legs;
  }
  function describe() {
    const legs=directions(), current=point(state.path[0]);
    const metres=legs.reduce((n,l)=>n+l.metres,0);
    const unavailable=room && state.path.at(-1)!==room.id;
    if (origin.options[0].disabled) origin.options[0].remove();
    origin.value=current.id;
    if (current.kind==='room') origin.title='Start at '+current.label;
    else {
      const opt = new Option(current.label,current.id,true,true); opt.disabled=true; origin.prepend(opt); origin.value=current.id;
      origin.title=current.label;
    }
    $('target').textContent=room?.id==='civic-center' ? 'City Hall' : room ? display(room) : 'Choose a destination';
    $('distance').textContent=unavailable ? 'No connected route' : legs.length ?
      'Est. '+Math.ceil(metres)+' m · '+Math.max(1,Math.round(metres/78))+' min' :
      room ? (started?'Arrived':'At starting point') : 'From '+current.label;
    $('cue').textContent=unavailable ? 'This address is unavailable.' : legs.length ?
      legs[0].title : room?.home ? 'Private home · Door only' : room ? 'Ready for your next route.' : 'Select a room on the map or in the directory.';
    $('steps').replaceChildren(...legs.map(l=>el('li',l.title+' · ~'+Math.ceil(l.metres)+' m')));
    if (room?.home) $('steps').append(el('li','Stop at the private door.'));
    $('steps').append(el('li','Schematic route. Playback does not move a Nous or grant room access.'));
    $('routeDetails').hidden = !legs.length;
    if (!legs.length) expand(false);
    $('walk').textContent=!legs.length ? 'Find a room' : state.running ? 'Pause' : started ? 'Resume' : 'Start navigation';
    $('clear').disabled=!room;
    paint();
  }
  function pause() {
    cancelAnimationFrame(frame);
    previous=0;
    move({type:'pause'});
    describe();
  }
  function animate(time) {
    if (!state.running) return;
    if (!guard.open()) { previous=0; frame=requestAnimationFrame(animate); return; }
    const e=segment(state.path[0],state.path[1]);
    const duration=Math.max(350,Math.min(2900,e.metres*22));
    fraction+=previous ? Math.min(100,time-previous)/duration : 0;
    previous=time;
    if (fraction>=1) {
      move({type:'tick'}); fraction=0; describe();
      if (!state.running) { previous=0; return; }
    } else if (!matchMedia('(prefers-reduced-motion: reduce)').matches) paint();
    frame=requestAnimationFrame(animate);
  }
  function preview(r,zoom) {
    pause();
    room=r;
    fraction=0; started=false;
    state={path:[state.path[0]],running:false};
    if (r && nodes.has(r.id)) move({type:'select',id:r.id});
    if (r) $('rail').classList.remove('open');
    describe();
    if (zoom!==false) fitRoute();
  }
  function setOrigin(id) {
    if (point(id)?.kind!=='room') return;
    pause(); move({type:'start',id});
    select(room?.id===id ? null : room);
  }
  function expand(on) {
    $('steps').hidden=!on;
    $('routeDetails').setAttribute('aria-expanded',String(on));
    $('routeDetails').textContent=on?'Steps ▴':'Steps ▾';
  }
  $('routeDetails').onclick=()=>{ expand($('steps').hidden); fitRoute(); };
  $('mini').onclick=fitRoute;
  $('clear').onclick=()=>select(null);
  $('walk').onclick=async () => {
    if (state.running) return pause();
    if (state.path.length<2) { select(null); focus(); return; }
    const plan=state.path;
    $('walk').disabled=true;
    const admitted=await guard.check();
    $('walk').disabled=false;
    if (!admitted || state.path!==plan) return;
    move({type:'play'}); started=true; describe(); fitRoute();
    frame=requestAnimationFrame(animate);
  };
  origin.onchange=()=>setOrigin(origin.value);
  const from=new URLSearchParams(location.search).get('from');
  if (from) move({type:'start',id:from});
  describe();
  return {preview, paint, pause, setOrigin, fitRoute, position:()=>state.path[0]};
}

// Read a floor plan only after a click and a fresh border check. The document
// contains many rooms. Keep only this room's rendered geometry, never the file.
function stationPlans({$, sv, el, publication, guard, pause}) {
  const dialog=$('plan'), content=$('planContent');
  let request;
  function clear() {
    request?.abort();
    request=null;
    content.replaceChildren();
    $('planName').textContent='';
  }
  function close() {
    clear();
    dialog.close();
  }
  $('closePlan').onclick=close;
  dialog.oncancel=clear;

  function render(room, items) {
    const {length:w, width:h}=room.size;
    if (!items || !(w>0 && h>0)) {
      content.textContent='No matching plan is available for this edition of the map.';
      return;
    }
    const legend=el('div',null,'planTools');
    const filter=el('select');
    filter.setAttribute('aria-label','Highlight equipment');
    filter.append(new Option('All fixtures',''));
    const canvas=sv('svg',{viewBox:[-w/2-1,-h/2-1,w+2,h+2].join(' '),role:'img','aria-label':room.name+' floor plan'});
    sv('rect',{x:-w/2,y:-h/2,width:w,height:h,fill:'#1a2a3e',stroke:'#8496ae','stroke-width':.17,rx:.4},canvas);
    const placements=new Map();
    for (const item of items) {
      const {kind, pos, size, rotY=0}=item||{};
      if (typeof kind!=='string' || /^(?:light|ceiling|tree|grass|planting|shrub)(?:_|$)/.test(kind)) continue;
      if (!Array.isArray(pos) || !Array.isArray(size) || ![pos[0],pos[2],size[0],size[2],rotY].every(Number.isFinite)) continue;
      const [x,,z]=pos, [length,,width]=size;
      if (length<=0 || width<=0 || Math.abs(x)>w/2+.1 || Math.abs(z)>h/2+.1) continue;
      const color=/door|gate/.test(kind)?'#ffb84c':/desk|counter|booth|kiosk/.test(kind)?'#94c1ff':
        /wall|partition/.test(kind)?'#d5ddea':kind==='floor_marking'?'#536887':'#8197b4';
      const shape=sv('rect',{transform:'translate('+x+' '+z+') rotate('+(-rotY*180/Math.PI)+')',
        x:-length/2,y:-width/2,width:length,height:width,rx:.06,fill:color,stroke:'#101e31','stroke-width':.034},canvas);
      sv('title',{},shape).textContent=kind.replaceAll('_',' ');
      if (!placements.has(kind)) placements.set(kind,[]);
      placements.get(kind).push(shape);
    }
    for (const [kind,items] of placements) filter.append(new Option(kind.replaceAll('_',' ')+' · '+items.length,kind));
    filter.onchange=()=>{
      for (const [kind,items] of placements) for (const item of items) {
        item.style.opacity=!filter.value || kind===filter.value ? 1 : .16;
      }
    };
    legend.append(el('span',w+' × '+h+' m'),filter);
    content.replaceChildren(legend,canvas,el('p',placements.size ?
      'Doors and gates in amber · Service points in blue · Select a fixture to highlight it.' :
      'No fixtures are published for this room.','note'));
  }

  async function show(room) {
    if (room.home || room.closed || room.zone==='closed') return;
    pause();
    clear();
    const controller=new AbortController();
    request=controller;
    const active=()=>request===controller && dialog.open && !document.hidden;
    $('planName').textContent=room.name;
    content.textContent='Checking your digital passport…';
    dialog.showModal();
    if (!await guard.check() || !active()) {
      if (active()) content.textContent='The passport check changed. Reopen the plan to retry.';
      return;
    }
    const version=guard.snapshot().version;
    content.textContent='Loading room plan…';
    try {
      let inside;
      if (room.id!=='immigration') {
        const response=await fetch('/grids/data/'+publication.grid+'.inside.json',{
          cache:'no-store',credentials:'same-origin',redirect:'error',signal:controller.signal
        });
        if (!active()) return;
        if (response.status===401 || response.status===403) return guard.refuse();
        if (response.status!==200) throw Error();
        inside=await response.json();
      }
      if (active()) render(room,stationRoom(guard.snapshot(),version,room,publication,inside));
    } catch {
      if (active()) content.textContent='Unable to load this room. Close the plan and try again.';
    }
  }
  return {show,close};
}
