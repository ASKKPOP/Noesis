// The map is unrolled. Use model distances for spokes, links and floor changes,
// never the gaps between rows in the drawing. Door approaches are estimates.
function stationNetwork(model, layout) {
  const nodes = new Map(), edges = [];
  const list = value => Array.isArray(value) ? value.filter(Boolean) : [];
  const byId = items => new Map(list(items).map(item => [item.id, item]));
  const parcels = byId(model.parcels), halls = byId(model.halls), spokes = byId(model.spokes);
  const wings = byId(model.wings), plant = model.plant;
  const reserved = new Set(layout.rooms.map(r => r.id));
  let serial = 0;

  function edge(a, b, metres, kind, label) {
    edges.push({ a: a.id, b: b.id, metres, kind, label });
  }

  // One junction per position. A room always hangs off the corridor as a leaf.
  function corridor(y, kind, label, wing = null, deck = null) {
    const points = new Map();
    function at(x, type = kind, name = label) {
      if (!points.has(x)) {
        let id;
        do { id = '@' + serial++; } while (reserved.has(id));
        const node = { id, x, y, kind: type, label: name, wing, deck };
        points.set(x, node);
        nodes.set(id, node);
      }
      return points.get(x);
    }
    function door(room, metres) {
      const x = room.x + room.w / 2;
      const label = room.home ? room.id + ' door' : room.name;
      const node = { id: room.id, x, y: room.y + room.h / 2, label, kind: 'room', wing, deck };
      nodes.set(room.id, node);
      edge(at(x), node, metres, 'door', label);
    }
    function join() {
      const sorted = [...points.values()].sort((a, b) => a.x - b.x);
      for (let i = 1; i < sorted.length; i++) {
        edge(sorted[i - 1], sorted[i], sorted[i].x - sorted[i - 1].x, kind, label);
      }
    }
    return { at, door, join };
  }

  // Keep only the continuous stretch containing the hub. A gap has no walkway.
  const spans = [];
  for (const { x0, x1 } of [...layout.spine.sections].sort((a, b) => a.x0 - b.x0)) {
    const prev = spans.at(-1);
    if (prev && x0 <= prev.x1) prev.x1 = Math.max(prev.x1, x1);
    else spans.push({ x0, x1 });
  }
  const hub = halls.get('hub')?.frame?.origin?.[0] ?? 0;
  const span = spans.find(s => s.x0 <= hub && hub <= s.x1);
  const onSpine = x => Number.isFinite(x) && span && x >= span.x0 && x <= span.x1;
  const spine = corridor(0, 'spine', 'Central spine');
  for (const room of layout.rooms) {
    const hall = halls.get(room.id), origin = hall?.frame?.origin;
    if (room.kind !== 'hall' || !onSpine(origin?.[0]) || hall.zone === null || room.zone === 'closed' || hall.state === 'closed') continue;
    spine.door(room, Math.hypot(origin[1], origin[2]) || room.h / 2);
  }

  for (const wing of layout.wings) {
    if (wing.other) continue;
    const spec = wing.plant ? plant : wings.get(wing.id);
    if (!Number.isFinite(spec?.deckHeight) || spec.deckHeight <= 0) continue;
    const floors = wing.deckRows.filter(row => Number.isInteger(row.deck) && row.deck >= 1 &&
      row.deck <= Math.min(wing.decks, wing.decksOpen)).sort((a, b) => b.deck - a.deck);
    if (!floors.length) continue;

    // Each plant module has its own links and vertical stops. Adjacent boxes
    // in the flat guide are separate modules around the axis in the station.
    for (const module of wing.plant ? list(plant.modules) : [null]) {
      const section = module?.section;
      const title = module ? 'Plant ' + section : 'Wing ' + wing.id;
      const shafts = [];
      if (module) {
        if (!Number.isInteger(section) || section < 1 || section > wing.sections || !Array.isArray(plant.links)) continue;
        const centre = wing.x + (section - 0.5) * plant.length;
        const length = plant.floorRadius - plant.decks * plant.deckHeight - Math.max(1.5, (model.hub?.radius || 0) * 0.34);
        for (const offset of new Set(plant.links)) {
          const from = plant.xc + offset;
          if (Number.isFinite(offset) && Math.abs(offset) <= plant.length / 2 && onSpine(from) && Number.isFinite(length) && length > 0) {
            shafts.push({ from, x: centre + offset, length, label: title + ' link' });
          }
        }
      } else {
        for (const stop of wing.spokes) {
          const spoke = spokes.get(stop.id);
          if (!stop.elevator || !onSpine(spoke?.from?.x) || !Number.isFinite(spoke.length) || spoke.length <= 0) continue;
          shafts.push({ from: spoke.from.x, x: stop.x, length: spoke.length, label: 'Spoke ' + stop.id });
        }
      }
      if (!shafts.length) continue;
      for (const row of floors) {
        const y = wing.side === 'top' ? row.y + row.h : row.y;
        const level = title + ' · Floor ' + row.deck;
        const gallery = corridor(y, 'gallery', level, wing.id, row.deck);
        for (const shaft of shafts) {
          const stop = gallery.at(shaft.x, module ? 'link' : 'lift', level + ' lift');
          if (shaft.prev) edge(shaft.prev, stop, spec.deckHeight, 'lift', title + ' lift');
          else edge(spine.at(shaft.from), stop, shaft.length + (wing.decks - row.deck) * spec.deckHeight,
            module ? 'link' : 'spoke', shaft.label);
          shaft.prev = stop;
        }
        const sections = wing.deckPlan.find(p => p.deck === row.deck)?.sections ?? wing.sections;
        for (const room of layout.rooms) {
          if (room.wing !== wing.id || room.deck !== row.deck || room.zone === 'closed' || room.state === 'closed') continue;
          const addr = parcels.get(room.id)?.address;
          if (addr?.wing !== wing.id || addr.deck !== row.deck || !Number.isInteger(addr.section)) continue;
          if (module ? addr.section !== section : addr.section < 1 || addr.section > sections) continue;
          gallery.door(room, row.h / 2);
        }
        gallery.join();
      }
    }
  }
  spine.join();
  return { nodes, edges };
}

// path[0] is the current position, including a junction during a trip.
function stationNavigate(network, state, action) {
  const { path, running } = state;
  switch (action.type) {
    case 'play': return { path, running: path.length > 1 };
    case 'pause': return { path, running: false };
    case 'tick': return running ? { path: path.slice(1), running: path.length > 2 } : state;
    case 'start':
    case 'select': break;
    default: return state;
  }
  const target = action.id;
  if (network.nodes.get(target)?.kind !== 'room') return state;
  if (action.type === 'start' && !path.length) return { path: [target], running: false };

  // Dijkstra on the undirected walkways. Positive lengths let us finish when
  // the target has the lowest tentative distance.
  const adjacent = new Map([...network.nodes.keys()].map(id => [id, []]));
  for (const { a, b, metres } of network.edges) {
    adjacent.get(a).push([b, metres]);
    adjacent.get(b).push([a, metres]);
  }
  const distance = new Map([[path[0], 0]]), previous = new Map(), pending = new Set([path[0]]);
  while (pending.size) {
    let here;
    for (const id of pending) if (here === undefined || distance.get(id) < distance.get(here)) here = id;
    if (here === target) {
      if (action.type === 'start') return { path: [target], running: false };
      const route = [here];
      while (previous.has(here)) { here = previous.get(here); route.push(here); }
      return { path: route.reverse(), running: false };
    }
    pending.delete(here);
    for (const [next, metres] of adjacent.get(here) || []) {
      const total = distance.get(here) + metres;
      if (total >= (distance.get(next) ?? Infinity)) continue;
      distance.set(next, total);
      previous.set(next, here);
      pending.add(next);
    }
  }
  return state;
}
