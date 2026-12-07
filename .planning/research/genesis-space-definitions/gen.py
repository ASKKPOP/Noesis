"""Deterministic space definitions for the 156 Genesis parcels, from the 10-agent synthesis.
Seed: FNV-1a 32 over 'genesis:<id>:<param>:<salt>'. Checks: full signature unique; each neighbour
(same deck +-1 section, same section +-1 deck) differs in >= 2 of shellMix, accent, ventPattern."""
import json, sys, os, collections, re
S = sys.argv[1]
syn = json.load(open(f'{S}/wf_result.json'))['syn']
parcels = {p['id']: p for p in json.load(open(f'{S}/parcels156.json'))}
arch = {a['id']: a for a in syn['archetypes']}

def fnv(s):
    h = 0x811c9dc5
    for c in s.encode():
        h = ((h ^ c) * 0x01000193) & 0xffffffff
    return h
def pick(pid, param, salt, opts):
    return opts[fnv(f'genesis:{pid}:{param}:{salt}') % len(opts)]
def frac(pid, param, salt):
    return fnv(f'genesis:{pid}:{param}:{salt}') / 0xffffffff

ACCENT = {
    'A': [['cyan', '#5fd4e6'], ['ice-blue', '#9fd8ff'], ['teal', '#3fb8a8']],
    'D': [['white', '#eceae4'], ['graphite', '#7c838d'], ['pewter', '#a7adb6']],
    'B': [['blue', '#7aa7ff'], ['steel-blue', '#5f86c9'], ['sky', '#a9c8ff']],
    'C': [['rose', '#ff7aa8'], ['coral', '#ff8f7a'], ['plum', '#c98ad8']],
    'E': [['bronze', '#b98a4a'], ['copper', '#c07a4a'], ['rust', '#a8603f']],
    'F': [['ice', '#bff4fb'], ['mint', '#8fe6c8'], ['aqua', '#6fd8ff']],
}
MIX = {'A': ['plate-octa', 'plate-octa', 'box-inset', 'rib-heavy'], 'D': ['box-inset', 'box-inset', 'plate-octa', 'rib-heavy'],
       'B': ['plate-octa', 'box-inset', 'rib-heavy'], 'C': ['plate-octa', 'box-inset', 'rib-heavy'],
       'E': ['box-inset', 'truss-cage', 'rib-heavy'], 'F': ['box-inset', 'truss-cage', 'rib-heavy']}
ANT = {'A': [0, 1], 'D': [0, 1], 'B': [1, 2], 'C': [0, 1, 2], 'E': [1, 2, 3], 'F': [2, 3]}
SPOKE_SECT = {'A': (3, 10), 'D': (3, 10), 'B': (2, 7), 'C': (2, 7), 'E': (2, 7), 'F': (1, 4)}

def resolve(pid, salt):
    w = pid[0]; p = parcels[pid]; d = p['deck']
    mix = pick(pid, 'shellMix', salt, MIX[w])
    if mix == 'truss-cage' and d != 1: mix = 'box-inset'
    acc = pick(pid, 'accent', salt, ACCENT[w])
    return dict(shellMix=mix, accent=acc[0], accentHex=acc[1], lightTone=pick(pid, 'lightTone', salt, ['3000K', '4000K', '5000K']),
                ventPattern=fnv(f'genesis:{pid}:vent:{salt}') % 6, antennas=pick(pid, 'antennas', salt, ANT[w]),
                beacon=1 if p['section'] in SPOKE_SECT[w] else pick(pid, 'beacon', salt, [0, 0, 1]),
                hatchOffsetPct=20 + int(frac(pid, 'hatch', salt) * 60), windowPitch=pick(pid, 'windowPitch', salt, [1.6, 2.0, 2.4, 3.2]),
                windowSplit=pick(pid, 'windowSplit', salt, [1, 2, 3]), edgeLight={1: 'continuous', 2: 'dashed', 3: 'double'}[d],
                layoutVariant=fnv(f'genesis:{pid}:layout:{salt}') % 3, mirrorZ=bool(fnv(f'genesis:{pid}:mirror:{salt}') % 2),
                density=round(0.85 + 0.30 * frac(pid, 'density', salt), 2))

def sig(v): return (v['shellMix'], v['accent'], v['lightTone'], v['antennas'], v['ventPattern'], v['layoutVariant'], v['mirrorZ'])
def nb(pid):
    p = parcels[pid]; out = []
    for ds, dd in ((-1, 0), (1, 0), (0, -1), (0, 1)):
        q = f"{p['wing']}-{p['section'] + ds:02d}-d{p['deck'] + dd}"
        if q in parcels: out.append(q)
    return out
def differ(a, b): return sum(a[k] != b[k] for k in ('shellMix', 'accent', 'ventPattern'))

res, salts, seen = {}, {}, set()
for pid in sorted(parcels):
    for salt in range(64):
        v = resolve(pid, salt)
        if sig(v) in seen: continue
        if any(q in res and differ(v, res[q]) < 2 for q in nb(pid)): continue
        res[pid] = v; salts[pid] = salt; seen.add(sig(v)); break
    else: raise SystemExit('no salt for ' + pid)

asg = {a['id']: a for a in syn['parcelAssignments']}
CUR = collections.Counter(p.get('sign') for p in parcels.values() if p['zone'] != 'residential' and p.get('sign'))
defs = []
for pid in sorted(parcels):
    p = parcels[pid]; a = asg[pid]; ar = arch[a['archetype']]; w = pid[0]
    home = p['zone'] == 'residential'
    sect = p['section']; spoke = sect in SPOKE_SECT[w]
    defs.append(dict(schemaVersion=1, parcel=pid, wing=w, section=sect, deck=p['deck'], zoneName=p['zone'],
        zoneKind='home' if home else ('civic' if w == 'F' else 'business'),
        landStatus='civic_not_for_sale' if w == 'F' else ('open' if p['deck'] == 1 else 'awaiting_open_deck_law'),
        offer=p['offer'], volume=p['volume'], archetype=a['archetype'], archetypeName=ar['name'],
        charter=dict(title=a['name'], purpose=re.sub(r',?\s*accent [a-z-]+', '', a['purpose']), kindOfSpace=ar['kindOfSpace'], sign=None if home else (p['sign'] if p.get('sign') and CUR[p['sign']] == 1 else a['name'])),
        develop=ar['develop'], interiorZones=ar['interiorZones'], interiorParts=ar['interiorParts'], shellModules=[re.sub(r'(?i)green-step', 'step', x) for x in ar['shellModules']],
        powerKW=ar.get('powerKW'), spokeFoot=spoke, shell=res[pid], seed=dict(hash='fnv1a32', key=f'genesis:{pid}', salt=salts[pid]),
        today=dict(parts=p['parts'], floorUsedPct=p['floorUsedPct'])))

# checks, run twice for determinism
sigs = [sig(d['shell']) for d in defs]
assert len(set(sigs)) == 156, 'signature clash'
bad = [(d['parcel'], q) for d in defs for q in nb(d['parcel']) if differ(d['shell'], res[q]) < 2]
assert not bad, bad
assert len(set(d['charter']['title'] for d in defs)) == 156
signs = [d['charter']['sign'] for d in defs if d['charter']['sign']]
dup = [s for s, n in collections.Counter(signs).items() if n > 1]
json.dump(defs, open(f'{S}/defs/defs.json', 'w'))
print('defs', len(defs), 'unique signatures', len(set(sigs)), 'neighbour pairs ok', sum(len(nb(d['parcel'])) for d in defs),
      'salts>0', sum(1 for s in salts.values() if s), 'max salt', max(salts.values()), 'non-home signs', len(signs), 'dup signs', dup[:8])
print(collections.Counter(d['shell']['shellMix'] for d in defs))
