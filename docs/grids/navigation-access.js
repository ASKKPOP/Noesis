// Each check or departure invalidates all earlier Immigration responses.
function stationAccess(state, event) {
  if (event.type === 'check') return { version: state.version + 1, phase: 'checking' };
  if (event.type === 'leave') return { version: state.version + 1, phase: 'closed' };
  if (event.type === 'answer' && state.phase === 'checking' && event.version === state.version) {
    return { version: state.version, phase: event.status === 204 ? 'open' : 'closed' };
  }
  return state;
}

// Check the captured pass again after the fetch, before exposing any items.
function stationRoom(access, version, room, open, inside) {
  if (access?.phase !== 'open' || !Number.isSafeInteger(version) || version < 0 || access.version !== version) return null;
  const restricted = r => r.home || r.closed || r.state === 'closed' || r.zoneKind === 'home' ||
    r.zone === null || ['home', 'residential', 'closed'].includes(r.zone);
  if (typeof room?.id !== 'string' || restricted(room) || open?.version !== 1 ||
      typeof open.grid !== 'string' || !open.grid || typeof open.commit !== 'string' || !open.commit) return null;

  const halls = open.model?.halls ?? [], parcels = open.model?.parcels ?? [], definitions = open.definitions ?? [];
  if (![halls, parcels, definitions].every(Array.isArray)) return null;
  const matches = [...halls, ...parcels].filter(r => r?.id === room.id);
  if (matches.length !== 1 || restricted(matches[0]) ||
      definitions.some(d => d?.parcel === room.id && d.zoneKind === 'home')) return null;

  const source = room.id === 'immigration' ? open : inside;
  if (source?.version !== 1 || source.grid !== open.grid || source.commit !== open.commit) return null;
  const plans = source.model?.interiors;
  if (!Array.isArray(plans) || plans.length > 5000) return null;
  const seen = new Set();
  let items = null;
  for (const plan of plans) {
    if (typeof plan?.parcel !== 'string' || !/^[A-Za-z0-9._-]{1,40}$/.test(plan.parcel) ||
        !Array.isArray(plan.items) || seen.has(plan.parcel)) return null;
    seen.add(plan.parcel);
    if (plan.parcel === room.id) items = plan.items;
  }
  return items;
}
