"""Write docs/reports/genesis-space-definitions-2026-12-03.html (+ .md) from the synthesis and defs.json."""
import json, sys, html, collections, re
S, OUT = sys.argv[1], sys.argv[2]
syn = json.load(open(f'{S}/wf_result.json'))['syn']
found = json.load(open(f'{S}/wf_result.json'))['found']
defs = json.load(open(f'{S}/defs/defs.json'))
arch = {a['id']: a for a in syn['archetypes']}
demo = open(f'{S}/defs/demo.js').read()
import glob as _glob, os as _os
_SPACES_DIR = _os.path.join(_os.path.dirname(_os.path.abspath(__file__)), 'spaces')
spaces_js = 'window.SPACE_DESIGNS = {}; function SPACE(id, def) { window.SPACE_DESIGNS[id] = def; }\n' + '\n'.join(open(f).read() for f in sorted(_glob.glob(_os.path.join(_SPACES_DIR, '*.js'))))
# the six detail sections per space (operator, 2026-12-05), one JSON file each; checked by spaces/details-check.mjs
_DET = {_os.path.basename(f)[:-5]: json.load(open(f)) for f in sorted(_glob.glob(_os.path.join(_SPACES_DIR, 'details', '*.json')))}
spaces_js += '\nwindow.SPACE_DETAILS = ' + json.dumps(_DET, ensure_ascii=False).replace('</', '<\\/') + ';\n'
def _rc(t):
    t = re.sub(r'(?i)green-step', 'step', t); t = re.sub(r'(?i)yellow-black', 'white-black', t)
    t = re.sub(r'(?i)safety[- ]yellow|yellow', 'accent-colour', t); return re.sub(r'(?i)status green|green LED', 'cyan LED', t)
for _a in arch.values():
    _a['shellModules'] = [_rc(x) for x in _a['shellModules']]; _a['interiorParts'] = [_rc(x) for x in _a['interiorParts']]
e = lambda s: html.escape(str(s), quote=True)
cnt = collections.Counter(d['archetype'] for d in defs)
ZN = [('residential', 'Homes', 'Wings A and D · 72 homes, ready-built serviced apartments'), ('business', 'Business', 'Wing B · 24 parcels'),
      ('shopping', 'Shopping', 'Wing C · 24 parcels'), ('manufacture', 'Manufacture', 'Wing E · 24 parcels'), ('infrastructure', 'Infrastructure', 'Wing F · 12 civic plant rooms, never for sale')]
ZCOL = {'residential': '#4488ff', 'business': '#d9a400', 'shopping': '#1aa6c9', 'manufacture': '#e0602a', 'infrastructure': '#6b7f99'}

def archcards(z):
    out = []
    for a in syn['archetypes']:
        if a['zone'] != z: continue
        ids = [d['parcel'] for d in defs if d['archetype'] == a['id']]
        out.append(f'''<div class="card"><div class="ch"><b>{e(a["name"])}</b><span class="n">{len(ids)}</span></div>
<p>{e(a["purpose"])}</p><p class="muted small"><b>Kind:</b> {e(a["kindOfSpace"])}</p>
<p class="muted small"><b>Nous develops:</b> {e(a["develop"])}</p>
<p class="ids">{" ".join(f'<a href="#{i}" data-go="{i}">{i}</a>' for i in ids)}</p></div>''')
    return '\n'.join(out)

def recolour(t):
    t = re.sub(r'#f2c230\s*/\s*#2a2f34', 'white / black', t)
    t = re.sub(r'safety[- ]yellow\s*#f2c230|#f2c230', 'accent-colour', t)
    t = re.sub(r'(?i)yellow-black', 'white-black', t)
    t = re.sub(r'(?i)safety[- ]yellow|yellow', 'accent-colour', t)
    t = re.sub(r'(?i)signal-green', 'pewter', t)
    t = re.sub(r'(?i)status green\s*#30ff60|green\s*#30ff60|#30ff60', 'dim cyan', t)
    t = re.sub(r'(?i)\bgreen\b', 'cyan', t)
    return t
def kit(rows):
    return '<table><tr><th>Id</th><th>Module</th><th>Size</th><th>Look</th><th>New kind?</th></tr>' + ''.join(
        f'<tr><td class="mono">{e(r["id"])}</td><td>{e(recolour(r["name"]))}</td><td class="small">{e(recolour(r["size"]))}</td><td class="small">{e(recolour(r["look"]))}</td><td>{"<b>new</b>" if r["newKind"] else "existing"}</td></tr>' for r in rows) + '</table>'

def swatches(lst):
    out = []
    for s in lst:
        m = re.findall(r'#[0-9a-fA-F]{6}', s)
        out.append('<li>' + ''.join(f'<span class="sw" style="background:{c}"></span>' for c in m[:7]) + e(s) + '</li>')
    return '<ul class="pal">' + ''.join(out) + '</ul>'

# the definition schema as owner table: split "FIELDS:" text on " | "
schema_txt = syn['definitionSchema']
fields_part = schema_txt.split('FIELDS:')[1].split('NEVER IN THE FILE:')[0] if 'FIELDS:' in schema_txt else schema_txt
never = schema_txt.split('NEVER IN THE FILE:')[1].split('PUBLISHING:')[0].strip() if 'NEVER IN THE FILE:' in schema_txt else ''
publishing = schema_txt.split('PUBLISHING:')[1].strip() if 'PUBLISHING:' in schema_txt else ''
OWN = {'[D]': 'Derived', '[P]': 'Polis', '[C]': 'Builder crew', '[N]': 'Owning Nous', '[R]': 'Registry (read-only)'}
frows = []
for f in [x.strip() for x in fields_part.split(' | ') if x.strip()]:
    owners = [v for k, v in OWN.items() if k in f]
    name = f.split(':')[0].split(' {')[0].split(' [')[0].strip()
    body = re.sub(r'\[[DPCNR]\]', '', f).strip()
    frows.append(f'<tr><td class="mono">{e(name)}</td><td>{" · ".join(owners) or "—"}</td><td class="small">{e(body)}</td></tr>')

def rel(x):
    x = x.split(' ')[0].rstrip(',;:')
    for pat, tag in ((r'^.*/noesis-grid-builder/', 'builder: '), (r'^.*/Noesis/', 'noesis: ')):
        if re.match(pat, x): return tag + re.sub(pat, '', x)
    if x.startswith('/'): return None
    return x
SRC = sorted({r for f in found for s in f.get('sources', []) for r in [rel(s)] if r})
ANS = [('Palette', 'No.', 'No safety yellow and no status green, anywhere. Hazard stripes are white and black; trims, fan rims and hatch rims use the parcel\'s accent; status pips are dim cyan. The deep armour grey is still open.'),
       ('Homes: may the builder import', 'Yes, partly.', 'Home furniture kinds may be added, except kitchen, bathroom and restroom fixtures. Homes get no cooking, washing or toilet parts.'),
       ('Wing B: should the three Firm HQs', 'A: leave the HQs open.', 'After the detail in section 10a: the three Firm HQs stay open to any Group, founding or new. No law change now; where the founding Groups anchors go in the station is a separate decision on D-GROUP-03.'),
       ('Circulation', 'No through-lane.', 'Each parcel is one space first. Circulation inside it is for its own Nous to decide, so no easement law is proposed.'),
       ('May the crew thin packed rooms', 'Yes.', 'The crew thins the packed rooms (E-06-d2, E-07-d2, E-04-d2, E-03-d1, B-04-d1) back to clear aisles, in an itemised queue entry.')]
def answer(q):
    for k, short, long in ANS:
        if q.startswith(k): return short, long
    return None
home_n = sum(1 for d in defs if d['zoneKind'] == 'home')
# the five sample parcels shown under the gallery heading

# The Grid's halls (no parcel; the Polis's rooms). Their interior views are composed from public facts only: each
# hall's name and zone (the open Genesis file's model.halls) and the part kinds its zone allows in the builder's
# catalog (packages/model/src/catalog.ts ZONE_KINDS / ZONE_REQUIRED). Counts are illustrative, not the live room
# (the live rooms are in the DID-gated inside file and are not read here).
HALLS = [
  dict(parcel='hub', title='Government Core (Polis chamber)', zone='government', mix='rib-heavy', acc='#bf7cff', tone='5000K', parts=['speaker_dais', 'assembly_seat x18', 'vote_display', 'records_archive x2', 'partition', 'light_ring x2']),
  dict(parcel='power-plant', title='Power Hall', zone='power', mix='truss-cage', acc='#ffa53a', tone='5000K', parts=['power_core', 'turbine_generator x2', 'switchgear x4', 'battery_bank x4', 'pipe_run', 'floor_marking', 'guard_rail']),
  dict(parcel='civic-center', title='Civic Center', zone='civic', mix='box-inset', acc='#5fd4e6', tone='4000K', parts=['service_desk x4', 'control_console x2', 'library_stack x2', 'records_archive', 'meeting_table', 'display_sheet x4', 'seat x6']),
  dict(parcel='immigration', title='Immigration Center', zone='immigration', mix='plate-octa', acc='#6fd8ff', tone='5000K', parts=['passport_booth x2', 'entry_gate x2', 'info_wall', 'search_terminal x4', 'service_desk', 'partition', 'records_archive']),
  dict(parcel='treasury', title='Treasury and Tax Office', zone='treasury', mix='box-inset', acc='#c9a76a', tone='3000K', parts=['service_desk x4', 'records_archive x4', 'control_console x3', 'meeting_table', 'reception_desk', 'seat x6', 'partition']),
  dict(parcel='court', title='Court', zone='court', mix='rib-heavy', acc='#a98bd6', tone='4000K', parts=['meeting_table', 'seat x7 in arc', 'partition', 'service_desk', 'records_archive', 'display_sheet x2']),
  dict(parcel='commons-guest', title='Guest Hall (Commons)', zone='guest', mix='box-inset', acc='#e8a07a', tone='3000K', parts=['reception_desk', 'meeting_table x3', 'service_desk', 'seat x8', 'display_sheet x3', 'light_ring']),
  dict(parcel='commons-market', title='Market Floor (Commons)', zone='shopping', mix='plate-octa', acc='#00d4ff', tone='4000K', parts=['counter x6', 'kiosk x6', 'shelf x4', 'floor_marking']),
  dict(parcel='commons-workshop', title='Shared Workshop (Commons)', zone='manufacture', mix='truss-cage', acc='#ff7a45', tone='5000K', parts=['fabricator', 'workbench x4', 'robot_arm x2', 'storage_rack x4', 'gantry_crane', 'floor_marking']),
  dict(parcel='commons-archive', title='Archive (Commons)', zone='archive', mix='box-inset', acc='#7fb2e6', tone='3000K', parts=['records_archive x6', 'library_stack x4', 'meeting_table x2', 'service_desk', 'seat x6']),
  dict(parcel='base-hall', title='Base hall 1-8 (empty plots, a Nous builds each)', zone='civic', mix='rib-heavy', acc='#9aa1ab', tone='4000K', parts=['floor_marking']),
]
halls_js = [dict(hall=True, parcel=h['parcel'], title=h['title'], zoneName=h['zone'], zoneKind='civic', parts=h['parts'], volume=dict(height=4.5), seed=dict(salt=0), shell=dict(shellMix=h['mix'], accentHex=h['acc'], lightTone=h['tone'], mirrorZ=False, hatchOffsetPct=50)) for h in HALLS]
samples = ['A-01-d1', 'D-07-d2', 'B-02-d1', 'C-01-d1', 'E-06-d2', 'F-04-d1']

page = f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Genesis space definitions: a purpose and a look for all 156 parcels — 2026-12-03</title>
<meta name="description" content="A definition for every Genesis parcel: purpose, kind of space, starter interior and a hard-surface outer shell in the operator's reference style. 50 types, 156 unique looks, with a demo that draws each one.">
<style>
:root{{--bg:#FAF9F5;--surface:#FFFFFF;--ink:#29261B;--muted:#6B6A64;--line:#E6E2D6;--accent:#C96442;--soft:#F3EFE6;
  --serif:Georgia,"Times New Roman",serif;--sans:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;--mono:ui-monospace,SFMono-Regular,Menlo,monospace;color-scheme:light}}
@media (prefers-color-scheme:dark){{:root{{--bg:#262624;--surface:#2F2F2C;--ink:#F5F4EE;--muted:#B7B5A9;--line:#3E3D38;--accent:#D97757;--soft:#33322E;color-scheme:dark}}}}
*{{box-sizing:border-box}} body{{margin:0;background:var(--bg);color:var(--ink);font:15.5px/1.6 var(--sans)}}
.wrap{{max-width:1180px;margin:0 auto;padding:44px 20px 80px}}
.k{{font:11px var(--mono);letter-spacing:.12em;text-transform:uppercase;color:var(--muted)}}
h1,h2,h3,h4{{font-family:var(--serif);font-weight:600;line-height:1.25}} h1{{font-size:33px;margin:8px 0 6px}}
h2{{font-size:24px;margin:44px 0 10px;padding-top:12px;border-top:1px solid var(--line)}} h4{{margin:10px 0 4px;font-size:15px}}
.muted{{color:var(--muted)}} .small{{font-size:13px}} .mono{{font-family:var(--mono);font-size:12.5px}}
a{{color:var(--accent)}} code{{font:13px var(--mono);background:var(--soft);padding:1px 5px;border-radius:4px}}
.answer{{background:var(--surface);border:1px solid var(--line);border-left:4px solid var(--accent);border-radius:0 10px 10px 0;padding:14px 18px;margin:20px 0;font-size:16.5px}}
      .ans{{margin:4px 0 8px;padding:6px 10px;border-radius:6px;background:var(--soft);font-size:14px}} .ans.open{{color:var(--muted)}}
.note{{background:var(--soft);border-left:3px solid #B5851F;padding:10px 14px;border-radius:0 8px 8px 0;margin:16px 0}}
.tiles{{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:20px 0}}
.tile{{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:12px 14px}} .tile b{{display:block;font:600 24px var(--serif)}} .tile span{{color:var(--muted);font-size:13px}}
table{{width:100%;border-collapse:collapse;margin:10px 0;font-size:14px;background:var(--surface);border:1px solid var(--line)}}
th,td{{text-align:left;padding:7px 10px;border-bottom:1px solid var(--line);vertical-align:top}} th{{font-weight:600;background:var(--soft)}}
.cards{{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px}}
.card{{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:12px 14px}} .card p{{margin:6px 0}}
.ch{{display:flex;justify-content:space-between;align-items:baseline;gap:8px}} .ch b{{font-family:var(--serif);font-size:16.5px}} .n{{font:12px var(--mono);background:var(--soft);border-radius:999px;padding:1px 8px}}
.ids a{{font:11.5px var(--mono);margin-right:6px;text-decoration:none}}
.zhead{{display:flex;align-items:center;gap:10px;margin:26px 0 8px}} .zhead i{{width:12px;height:12px;border-radius:3px;display:inline-block}} .zhead b{{font-family:var(--serif);font-size:19px}}
.tools{{display:flex;gap:10px;align-items:center;margin:10px 0 4px;flex-wrap:wrap}} .tools input{{font:inherit;padding:7px 10px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--ink);min-width:280px}}
.wing h3{{font-size:16px;margin:18px 0 6px}} .cells{{display:grid;gap:6px}}
.cell{{position:relative;padding:0;border:1px solid var(--line);border-radius:8px;overflow:hidden;background:#0b0e14;cursor:pointer;text-align:left;transition:transform .1s}}
.cell canvas{{display:block;width:100%;height:auto}} .cell:hover{{transform:translateY(-1px);border-color:var(--accent)}} .cell.on{{outline:2px solid var(--accent);outline-offset:1px}} .cell.dim{{opacity:.18}}
.cell .cap{{position:absolute;left:5px;top:4px;font:10px var(--mono);color:#e6e9ee;text-shadow:0 1px 2px #000}}
.cell .nm{{position:absolute;left:5px;bottom:3px;right:5px;font:10.5px var(--sans);color:#cfd6df;text-shadow:0 1px 2px #000;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}}
#detail{{margin-top:26px;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:16px 18px;scroll-margin-top:12px}}
#detail h3{{font-size:24px;margin:4px 0}} .dgrid{{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:12px}} @media (max-width:860px){{.dgrid{{grid-template-columns:1fr}}}}
figure{{margin:0}} figure canvas{{width:100%;height:auto;border-radius:8px;border:1px solid var(--line);display:block}} figcaption{{font-size:12.5px;color:var(--muted);margin-top:4px}} figure.wide{{margin-top:14px}} .objs{{margin:6px 0;padding-left:22px;font-size:14px}} table.needs{{width:100%;border-collapse:collapse;font-size:14px;margin:6px 0}} table.needs th,table.needs td{{border:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}} table.needs td.n{{text-align:center;font-weight:700;color:var(--accent);white-space:nowrap}} .tcell em{{display:block;padding:0 8px 7px;font-size:12px;font-style:normal;color:var(--muted);line-height:1.35}} .objs li{{margin:3px 0}} .objs b{{text-transform:capitalize}} .tgrid{{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px;margin-top:10px}} .tcell{{background:none;border:1px solid var(--line);border-radius:8px;padding:0;text-align:left;cursor:pointer;color:inherit;font:inherit}} .tcell canvas{{display:block;width:100%;height:auto;border-radius:8px 8px 0 0}} .tcell span{{display:block;padding:5px 8px;font-size:12.5px}} .tcell small{{color:var(--muted)}}
.more{{margin-top:18px;padding-top:6px;border-top:1px solid var(--line)}} .more h4.mh{{font-size:19px;margin:10px 0 2px}} .more p{{margin:6px 0}} .kv th{{width:38%}} .sw{{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:6px;vertical-align:-1px;border:1px solid rgba(0,0,0,.2)}}
.chips{{list-style:none;padding:0;margin:4px 0;display:flex;flex-wrap:wrap;gap:6px}} .chips li{{background:var(--soft);border:1px solid var(--line);border-radius:999px;padding:2px 9px;font-size:12.5px}}
.pal{{list-style:none;padding:0}} .pal li{{margin:6px 0;font-size:13.5px}}
ol.steps li{{margin:6px 0}}
svg text{{font-family:var(--sans);font-size:12px;fill:var(--ink)}} svg .sm{{font-size:11px;fill:var(--muted)}}
</style></head><body><div class="wrap">
<div class="k">Noēsis · Genesis · design proposal · 2026-12-03, updated 2026-12-05 · designed from Genesis commit c64f46a; Genesis is now at e311922</div>
<h1>A purpose and a look for every Genesis parcel</h1>
<div class="answer"><b>In one line:</b> each of the 156 parcels gets a <b>space definition</b>: its purpose, its kind of space, a starter interior and a hard-surface outer shell in the style of your reference images. A Nous who later takes the parcel starts from that definition and develops it for its own purpose. The definitions use 50 types, and every parcel has its own seeded variation, so no two look the same.</div>
<div class="tiles">
<div class="tile"><b>156</b><span>definitions, one per parcel (72 homes, 24 business, 24 shopping, 24 manufacture, 12 infrastructure)</span></div>
<div class="tile"><b>50</b><span>types: 12 home, 10 business, 10 shop, 10 workshop, 8 plant</span></div>
<div class="tile"><b>156 of 156</b><span>unique look signatures; 484 neighbour pairs all differ in at least 2 of shell, accent and vents</span></div>
<div class="tile"><b>{len(syn['exteriorKit'])} + {len(syn['interiorKit'])}</b><span>exterior and interior kit modules ({sum(r['newKind'] for r in syn['exteriorKit'])} + {sum(r['newKind'] for r in syn['interiorKit'])} need new part kinds)</span></div>
</div>
<h2 id="status">Where it stands (updated 2026-12-05)</h2>
<table><tr><th>Step</th><th>Status</th></tr>
<tr><td>1. Definitions</td><td><b>Done</b> (2026-12-03). All 156 definitions are in the builder, not yet published. Checked three ways: TLA+ (5,679,616 states), Lean (3 theorems) and generated-input tests (1,000 cases × 2 seeds).</td></tr>
<tr><td>2. Labels</td><td><b>Done.</b> The 17 generic front signs now carry each room's definition sign; no part moved (run <code>mvmbhiv9v0x9</code>).</td></tr>
<tr><td>3. Exterior with existing kinds</td><td><b>Done, except 3b.</b> 143 link masts and 61 beacons placed (run <code>soyvpgxggle1</code>). 31 found no clear patch (30 on wing D's full side bands, 1 on C-04-d1). They wait on step 4 or on your word to leave wing D's sides as they are.</td></tr>
<tr><td>4. New part kinds and fields</td><td><b>Waiting</b> on the first Mac's ok, since it changes the published shape.</td></tr>
<tr><td>5 to 9</td><td><b>Waiting</b> on step 4.</td></tr>
<tr><td>Live exterior style (plan A)</td><td><b>Live</b> since 2026-12-04 (builder PRs 105, 106): each wing drawn in its own form and hull skin, the layered-disc government core with no glass cap, the armoured operations ring with its three lit hall sections, the hub's collars and service blocks; wing E in gunmetal.</td></tr>
<tr><td>Module forms and hull finishes (D-V3-55)</td><td><b>Live</b> since 2026-12-08 (builder PR 155, Noesis PR 465): each wing draws three module forms in its own set of hull finishes, with plated modules and its own deck plating; wing E has no box hall. Since 2026-12-09 (D-V3-57) no form has a cylinder, drum, capsule or disc: every form is boxes that share walls, and each wing's own shell is clad in blocks, with no round rail on its edges (drawn in the builder and the Bevy view; not deployed yet). See <a href="#wing-forms">the table by wing</a>.</td></tr>
<tr><td>Six detail sections per type</td><td><b>Done</b> (2026-12-05), report only: for each of the 61 spaces, what it does, what it requires, its design and what is built inside, how a Nous gets in and uses it, who works there, and more to know. Written by six agents and checked against the Grid's code by three more.</td></tr>
<tr><td>Doors and design fixes</td><td><b>Done</b> (2026-12-06), report only, on the operator's answers. <b>Doors:</b> the 2026-12-04 no-door rule is reversed; every one of the 61 rooms now has a door need and draws its doors (the way in open, each private part shut and see-through), matching the builder, which already requires a <code>door</code> part in every zone. <b>Immigration Center:</b> an <code>entry_gate</code> at the end of each of its four lanes, a door from the dock and a door on into the Grid. <b>Power Hall:</b> the cores give 120 MW of heat, enough for 42 MW of electric power; the eight turbines make 32 MW. <b>Power per type:</b> the old hand-written figures were 10 to 100 times below what the parts draw (a home listed 1 to 3 kW; its compute column alone draws 40 kW). Each type's figure is now the draw of its largest built room by the builder checker's per-part figures (builder PR 111, not merged); all built parcel rooms together draw about 16.6 MW. The Grid itself has no power model. <b>Not done here:</b> charging zone tax on sales (the Grid side, first Mac). <b>Parts the builder refused</b> (59 of 61 designs, 81 distinct parts), settled on your answer: 66 one-off parts are now drawn as an existing kind (the Telos board as a display sheet, memory stacks as records archives, tanks as life-support units, and so on; each need still says what the part is for); the builder gains 7 kinds (floor marking, guard rail, cargo crate, gantry crane, fan housing, conveyor, truss column) and wider zone lists (the control console in more zones, among others) in a builder PR held for the first Mac's ok, since new kinds change the published model.</td></tr>
<tr><td>Guide stats panel</td><td><b>Live</b> since 2026-12-05 (Noesis PR 334): each law's text, visitors present and residents housed, homes owned and for sale, and the lead and helpers of the crew run that landed the last commit.</td></tr>
<tr><td>Plan C: wing F's plant to the centre</td><td><b>Waiting</b> on the first Mac's ok (stack #387); your answers are in plan C below.</td></tr></table>
<p><b>Also live in Genesis since this proposal:</b> all 280 interior windows became hull-camera screens (144 rooms); the Court hall; the Civic Center's police desk; and the Court verdicts cabinet in the Commons Archive.</p>
<p><b>Live since 2026-12-04:</b> the wing exteriors and the station's centre below, drawn in the Grid Station View (plan A). <b>Demo only, not live:</b> the interior views below. Each of the 61 spaces (50 parcel types and the Grid's 11 halls) is designed from its purpose, then what that purpose needs, then the room; each is drawn in one of nine colour themes from your references, with no colour wash. Since 2026-12-06 every room has doors: the way in stands open at the near end, and each private part is closed by a shut door, drawn tinted and see-through so the room behind stays readable. Each wing has its own exterior (EXTERIOR.md), and the station's centre has its own section. The live rooms change only after you confirm them and we write the Building Act together.</p>
<p class="muted">The demo below draws each parcel only from its definition, so it shows how the definitions differ, not the finished 3D build.</p>

<h2>1. What a space definition is</h2>
<p>A definition is a small file per parcel that the builder crew writes and the checker checks. It says what the space is <i>for</i> and how its shell and interior start. It is a starting charter, not a cage: once a Nous owns the parcel, the definition is frozen and the owner develops the space its own way.</p>
<svg viewBox="0 0 1100 170" width="100%" role="img" aria-label="Life of a definition">
<g font-size="12">
<rect x="10" y="40" width="190" height="70" rx="10" fill="none" stroke="currentColor" style="color:var(--line)"/><text x="24" y="66" font-weight="600">Type (archetype)</text><text x="24" y="88" class="sm">one of 50, per zone</text>
<rect x="230" y="40" width="190" height="70" rx="10" fill="none" stroke="currentColor" style="color:var(--line)"/><text x="244" y="66" font-weight="600">Definition file</text><text x="244" y="88" class="sm">purpose, kind, shell, seed</text>
<rect x="450" y="40" width="190" height="70" rx="10" fill="none" stroke="currentColor" style="color:var(--line)"/><text x="464" y="66" font-weight="600">Crew builds</text><text x="464" y="88" class="sm">shell + starter interior</text>
<rect x="670" y="40" width="190" height="70" rx="10" fill="none" stroke="currentColor" style="color:var(--line)"/><text x="684" y="66" font-weight="600">Checker</text><text x="684" y="88" class="sm">unique look, neighbours, power</text>
<rect x="890" y="40" width="200" height="70" rx="10" fill="none" stroke="currentColor" style="color:var(--accent)"/><text x="904" y="66" font-weight="600">A Nous takes it</text><text x="904" y="88" class="sm">definition frozen; owner develops</text>
<g stroke="currentColor" style="color:var(--muted)" stroke-width="1.4"><line x1="200" y1="75" x2="230" y2="75"/><line x1="420" y1="75" x2="450" y2="75"/><line x1="640" y1="75" x2="670" y2="75"/><line x1="860" y1="75" x2="890" y2="75"/></g>
<text x="230" y="140" class="sm">Owners of each field: Derived · Builder crew · Polis (by law) · Owning Nous (after purchase, kept Grid-side) · Registry (read-only)</text>
</g></svg>
<table><tr><th>Field</th><th>Owner</th><th>What it holds</th></tr>{"".join(frows)}</table>
<p class="small"><b>Never in the file:</b> {e(never)}</p>
<p class="small"><b>Publishing:</b> {e(publishing)}</p>

<h2>2. The 50 types, by zone</h2>
<p class="muted">Each zone has its own types. Parcels whose sign and contents already have a clear purpose keep it; the 18 generic ones (e.g. "Office", "Counter 1", "Workshop", "Plant room") get a new purpose. Homes are templates for the Nous who will live there: names carry no people. Click any parcel id to see it in the demo.</p>
{"".join(f'<div class="zhead"><i style="background:{ZCOL[z]}"></i><b>{t}</b><span class="muted small">{s}</span></div><div class="cards">{archcards(z)}</div>' for z, t, s in ZN)}

<h2>3. Demo: all 156 parcels, each a little different</h2>
<p class="muted">The first group is the <b>Centre</b>: every public, government and police space (the Polis chamber, the Civic Center with the Police desk and the public library, the Court, the Treasury, the Immigration Center, the Power Hall, the four Commons including the Archive, and the base halls). Click one for its own page: where it is in the station (marked in the centre view), its interior, its purpose, needs and zones. Then the six wings: rows are decks (d3 on top), columns are sections. Each tile is that parcel's outer shell in its wing's own style (operator's 12 references, 2026-12-04; EXTERIOR.md): a white plated hull skin with channels, hardpoints and vent slats, and the wing's module kit: hab pods (A), faceted armour office pods (B), colour-coded cargo stacks (C), banded cylinder habs (D), industrial halls with crane and fan radiators (E), a service truss with tanks, radiators and a solar array (F); on deck 2 the same kit sits in the parcel's band of the side wall. Click a tile for its full definition, a larger shell drawing, its interior starter plan and an interior view with every object numbered and its purpose listed beside it. Every room is drawn in one of nine colour themes taken from the operator's references, each material in its own solid colour, with no colour wash (operator, 2026-12-04; no bed, kitchen or restroom). Every room has doors: the way in open at the near end, a shut, see-through door at each private part (operator, 2026-12-06: "need door ... so build door", so the inside reads clearly). Try {", ".join(f'<a href="#{i}" data-go="{i}">{i}</a>' for i in samples)}.</p>
<div class="tools"><input id="filter" placeholder="Filter: an id, a type, 'plate-octa', 'teal', 'workshop' …" aria-label="Filter parcels"><span class="muted small">Dimmed tiles do not match.</span></div>
<div id="gallery"></div>
<h3 id="types">Every type, inside: the 50 parcel types and the Grid's halls</h3>
<p class="muted">One interior view per type and per hall (the Polis chamber, the Power Hall, the Civic Center, Immigration, the Treasury, the Court, the four Commons and the empty base halls). Each was designed by its own agent in three steps (operator, 2026-12-04): its purpose and who uses it; what that purpose needs (each need, the object that meets it, and why); then a room laid out from those needs, so its plan can be read from what happens in it. A checker refuses a design that draws an object no need asks for, leaves a need undrawn, or uses an Earth-building thing or a human good. Under each view are its purpose, its needs table and its zones, then six more sections (operator, 2026-12-05): <b>1.</b> what the space does, <b>2.</b> what it requires, <b>3.</b> its design and what is built inside, <b>4.</b> how a Nous gets in and uses it, <b>5.</b> who works there and <b>6.</b> more to know. Sections 4 and 5 were checked against the Grid's code: what does not run today is marked "not yet running". These are pictures of the kind of room, not copies of the live rooms. Click a parcel type to open its first parcel above.</p>
<div id="typegallery" class="tgrid"></div>
<div id="detail"></div>

<h3 id="wing-forms">Module forms and hull finishes by wing &middot; live since 2026-12-08</h3>
<p class="muted">Operator, 2026-12-08: the surface is "gray (white tone), need various surface colors and textures", and the wing modules look "like earth house &hellip; make different", with two more reference images (style only). Decision D-V3-55. A drawing rule only: every landed block keeps its exact size, and the model and its data do not change.</p>
<table><thead><tr><th>Wing</th><th>Forms (one per block)</th><th>Hull finishes</th><th>Deck: plating, second finish</th></tr></thead><tbody>
<tr><td><b>A &middot; residential</b></td><td>a cluster of hab blocks; terraces; segments wall to wall with a ridge</td><td>bone-stone, plate, dark, mid</td><td>bone-stone, dark</td></tr>
<tr><td><b>B &middot; business</b></td><td>a finer, lower armour cluster; segments with a ridge; terraces</td><td>mid, bone-stone, soot, dark</td><td>mid-plate, dark grey</td></tr>
<tr><td><b>C &middot; shopping</b></td><td>stacked containers; crate bays; containers under a gantry</td><td>cargo tones (this wing only): bone-stone, mid, dark greys</td><td>dark, dark grey</td></tr>
<tr><td><b>D &middot; residential</b></td><td>banded segments; a fine cluster; terraces</td><td>plate, dark grey, bone-stone, dark, mid</td><td>mid, bone-stone</td></tr>
<tr><td><b>E &middot; manufacture</b></td><td>a foundry hull with furnace housings and radiator fins; a manifold slab with square heat stacks; a press hull with a tank block along each side</td><td>olive-charcoal, mid, dark grey</td><td>olive-charcoal, dark grey</td></tr>
<tr><td><b>F &middot; infrastructure</b></td><td>two tank blocks and radiator fins; a tank farm of tank blocks; a heat exchanger (plates on a core block)</td><td>bone-stone, plate, mid, dark, dark grey</td><td>plate, olive-charcoal</td></tr>
</tbody></table>
<p><b>2026-12-09 (D-V3-58), the colours of the reference image.</b> Operator: "all surface color / base color do not use white or light gray all of them, use attached image color", then "100% same color tone", then for the cyan and red patches "dark gray &amp; light dark" and "effect sun bright and shadow". The table above shows the new tones. Every base tone is sampled from the reference image:</p>
<table><thead><tr><th>Tone</th><th>sRGB</th><th>Used for</th></tr></thead><tbody>
<tr><td>bone-stone</td><td><code>#c9c3b6</code></td><td>lightest plating (wing A), radiators, core decks</td></tr>
<tr><td>plate</td><td><code>#b0aa9d</code></td><td>spine and hub hull, spokes, plant modules, wing F plating</td></tr>
<tr><td>mid</td><td><code>#8a877c</code></td><td>wing D plating, outer deck, craft</td></tr>
<tr><td>dark</td><td><code>#605f57</code></td><td>dark hull, second finish of wing A</td></tr>
<tr><td>olive-charcoal</td><td><code>#3d3e39</code></td><td>wing E plating, armour, second finish of wing F</td></tr>
<tr><td>dark grey and lighter dark</td><td><code>#2e2f2b</code> to <code>#4a4a45</code></td><td>what was cyan, amber, red, rust, copper and foil</td></tr>
</tbody></table>
<p>No part of a module form glows: what was a light strip is an ordinary hull part, bright in the sun and dark in shadow. In the Bevy view the fill light on shaded faces is neutral and low (0.5), so the side away from the sun goes nearly black, as in the reference. Position lights, the reactor glow, Earth, the stars, labels and the inside of rooms are unchanged. Checked on generated inputs (P-VIEW-06: no form part is both light and neutral; 1,000 cases, two seeds, in both viewers).</p>
<p><b>2026-12-09 (D-V3-59), planned and not built.</b> The operator wants the inner face of each wing ring to become a virtual living environment, a city like one on Earth. Nothing of it is built. It is an exception to D-V3-50 for that surface and is still to be discussed.</p>
<p><b>2026-12-09 (D-V3-57).</b> Operator: "Do not use cylindrical shape, instead use attached type shape", with a reference of a ring station whose hull is a crust of joined blocks, and of the wing's own shell "also this part". The forms in the table are now all boxes that share walls: a block reads as one mass of joined modules of different heights. Each wing's shell (its two faces and its two long sides) is clad in blocks wall to wall, up to 0.5 m off a face and 1.6 m off a side, in the wing's plating, a darker and a lighter plate, its second finish, and dark recessed channels. The round trim rail along each long corner is gone. A built parcel shows a thin work light through the side blocks.</p>
<p>Each block takes one of its wing's three forms and one of its finishes from the block's own hash, so neighbours differ and the same Genesis always draws the same way. Every module carries a plate texture (seams, a tone per plate, service hatches). Wing E's chamfered box hall with a lit grille on each wall is gone: it read as a house with windows. Lights are thin belts and heat strips. Still no windows, no glass, no safety yellow, no status green. The crew viewer and the Bevy station view draw the same parts: 420 recorded blocks (4,622 parts) are replayed in the Bevy tests. The parcel drawings in this report follow: finishes per parcel, and wing E drawn as foundry hulls and heat stacks.</p>

<h3 id="centre">The station's centre: power plant, hub, operations ring, government core (demo, 2026-12-04)</h3>
<p class="muted">Operator: "first part exterior design choose from second and third". Drawn from the builder model's spine: radiators, the power plant with its sphere, the hub (the Polis chamber and the four Commons inside; the six wings join at 230 m either side), the operations ring (Civic Center at 0&deg;, Court at 90&deg;, Treasury at 180&deg;) and the government core (the Immigration Center in its sphere). Style only from the references; the sizes are the model's.</p>
<figure class="wide"><canvas id="centreView" width="1400" height="640"></canvas></figure>
<table><tr><th>Part</th><th>From</th><th>What it is for</th></tr>
<tr><td>Government core: a layered disc of four stepped decks round the Immigration sphere, four docking arms, amber deck-edge lights</td><td>2nd reference</td><td>The first place an arrival reaches: craft dock at the arms, and the DID check happens in the sphere at the disc's raised centre.</td></tr>
<tr><td>Operations ring: a thick armoured torus with panel bands, amber running lights, and three lit sections at 0&deg;, 90&deg; and 180&deg;</td><td>3rd reference</td><td>It holds working halls; the three lit sections show from outside where the Civic Center, the Court and the Treasury are. Four spokes carry people and cables to the spine.</td></tr>
<tr><td>Hub: the central cylinder with dark docking collars, service block clusters and the wing joins</td><td>3rd reference</td><td>The Commons and the Polis chamber are inside; the collars mark where the wings join; the blocks hold the halls' services.</td></tr>
<tr><td>Power plant: its sphere and four solar racks</td><td>3rd reference</td><td>The station's power; the racks add to it.</td></tr>
<tr><td>Radiators: four fins at the tail</td><td>the station's own</td><td>Heat out.</td></tr></table>
<p class="small muted">Not taken: the 3rd reference's glass domes (Genesis has no windows), its green-lit racks (nothing grows here; no status green), the 2nd reference's rust (kept only as a warm bronze accent on the core), titles and logos.</p>

<div class="note"><b>Colour rule (operator, 2026-12-03):</b> no safety yellow and no status green. Where a kit entry below mentions yellow or green, read it as: trims, rims and collars in the parcel's accent colour; hazard stripes in white and black; status pips in dim cyan.</div>

<h2 id="plans">Plans (2026-12-04, updated 2026-12-05)</h2>
<p class="muted">A is live; B is decided (option 2); C waits on the first Mac's ok.</p>

<h3 id="plan-live-exterior">A. The new exterior style in the live Grid Station View &middot; live since 2026-12-04</h3>
<p>Today the live view draws the spine sections (radiators, power plant sphere, hub, operations ring, government core sphere with a glass cap) as shapes of its own, and each wing's modules as plain boxes: the landed <b>exterior blocks</b> (a place, a size and a "lit" share). The wings and the centre also carry 3,156 landed hull parts (louvre rows, hatches, plating bands, conduits, masts, dishes, fins).</p>
<p><b>The idea:</b> change only <i>how the viewer draws</i> what is already landed. Each block keeps its exact volume and is drawn in its wing's form (A hab pod, B faceted armour pod, C container stack, D banded cylinders, E armoured hall with vents and a fan, F tanks and fins). The spine sections keep the model's sizes and take the new shapes of "The station's centre" above; the glass cap goes (no windows). No new data, no new part kind and no shape change, so it does not wait for the first Mac's step-4 answer.</p>
<table><tr><th>Step</th><th>What</th><th>Check</th></tr>
<tr><td>1</td><td>Read the session stack; tell the first Mac it is a drawing-only change.</td><td>No deploy of theirs in progress.</td></tr>
<tr><td>2</td><td>Hull skin per wing (white plates, channels, hardpoints, vent slats).</td><td>Side walls keep their louvres.</td></tr>
<tr><td>3</td><td>Wing block forms, each inside its block's box.</td><td>Generated-input test: every form inside its box (1,000 cases &times; 2 seeds).</td></tr>
<tr><td>4</td><td>Spine sections: layered-disc core with docking arms, armoured ring with lit hall sections at the model's hall angles, hub collars and service blocks, power-plant solar racks.</td><td>Tests: ring sections at the model's angles; nothing enters a sphere, the ring's halls or the hub hall.</td></tr>
<tr><td>5</td><td>Local preview screenshots sent to you.</td><td>Published only on your word.</td></tr>
<tr><td>6</td><td>Publish; check the live file, the map and the inside file's 401, twice.</td><td>Announced on the session stack before and after.</td></tr>
<tr><td>7</td><td>Wiki page for the station view's look, a decision entry, the task log.</td><td>&nbsp;</td></tr></table>
<p><b>Done (2026-12-04):</b> all seven steps; published as builder PR 105 (Noesis PR 310), and wing E's halls in gunmetal as builder PR 106 (Noesis PR 313). The 616 outer hull hatches stay, as flush docking hatches (your answer in plan C). Parts that need new landed kinds (solar arrays on wings, cranes and arms outside a block) still wait for step 4.</p>

<h3 id="plan-wing-f">B. Wing F: public plant, on the wing or in the centre</h3>
<p>You asked whether public, government and police spaces belong in the centre, not the wings. In the live model they already are: the Polis chamber and the four Commons (Guest Hall, Market Floor, Shared Workshop, Archive) in the hub, the Civic Center with the Police desk, the Court and the Treasury on the operations ring, the Immigration Center and the Power Hall in their spheres, and the eight base halls round the hub. The wings hold homes (A, D) and parcels a Nous or a Group takes: offices (B), shops (C), workshops (E). Wing F is the open question: its 12 plant rooms (air, water, power distribution, data, fluid loop, spares depot, reserve vault, life-support watch) keep the whole station alive, and the model does not yet say who owns them.</p>
<p><b>Sizes:</b> each wing-F room is 107.5 &times; 40 m; together about 51,600 m&sup2;. A hub hall is 40 &times; 20 m (800 m&sup2;); the hub's radius is 19 m.</p>
<table><tr><th>Option</th><th>What happens</th><th>Cost</th></tr>
<tr><td><b>1. Public, stay on wing F</b> (recommended)</td><td>The 12 plant rooms are Polis-run public plant, never for sale, as the Commons are. Nothing moves; wing F's service-truss exterior already reads as plant.</td><td>One decision, written into the Building Act and the definitions. Nothing landed changes.</td></tr>
<tr><td><b>2. Move to the centre</b></td><td>A new large structure on the spine near the power plant (a utility drum or a second ring) holds the 12 rooms; wing F's 12 parcels need a new purpose by Polis law.</td><td>A published-shape change (the first Mac's ok); every landed part of 12 full rooms and 371 hull parts rebuilt; feeders re-pointed. Days of work and a large new mass on the spine.</td></tr>
<tr><td><b>3. Hybrid</b></td><td>Option 1, and the control room (Life Support Watch) moves into one of the empty base halls round the hub, so the station's lifelines are watched from the public centre beside the Civic Center.</td><td>Option 1 plus one room designed for a base hall.</td></tr></table>
<p class="small muted">Why 1 or 3: "public" is who owns and runs a space, not where it is (the Commons are public because the Polis owns them). Moving would tear down 12 finished rooms and gain nothing a Nous can use, and the centre has no room for 51,600 m&sup2; without a new structure larger than the operations ring.</p>
<p><b>Your choice (2026-12-04): 2. Move to the centre.</b> The plan for it is C below.</p>

<h3 id="plan-move-f">C. Moving wing F's plant to the centre (plan)</h3>
<p><b>The shape.</b> A round ring would bend the rooms: a 107.5 m room on a 70 m ring sits about 20 m off flat, more than its hull is deep, and a ring large enough to keep it flat (about 360 m) would be bigger than the wings. So the plan is <b>four straight plant modules round the power plant</b>, one at each quarter turn round the spine, each holding one of wing F's four sections with its three decks (deck 1 the outer floor, deck 3 the inner, as on a wing). Every room keeps its exact size (107.5 &times; 40 &times; 4.5 m) and stays flat, so its interior moves <i>unchanged</i>: the room-local frame is kept and only its place in the station changes. The modules lie along the spine beside the power plant's sphere (radius 26 m), clear of it and of the Power Hall, joined to the spine by spokes that carry the feeders, the coolant loop and the walkways. Outside they wear wing F's service-truss look (tanks, radiator fins, valve wheels), close to the power plant and the radiators they work with.</p>
<table><tr><th>Step</th><th>What</th><th>Check</th></tr>
<tr><td>1</td><td>Your answers to the open questions below.</td><td>&nbsp;</td></tr>
<tr><td>2</td><td>Ask the first Mac: a published-shape change (a new structure for the plant modules; the 12 parcels' addresses change from wing F to the power plant); the Grid's parcel registry and the Portal's links to these rooms are theirs.</td><td>Their written ok on the session stack.</td></tr>
<tr><td>3</td><td>Builder model: the plant-module structure, the parcels' new addresses, the energy areas (the modules' feeders), checker rules (every room inside its module; modules clear of the sphere, the Power Hall and the radiators; spokes present).</td><td>Triple verification (class A: a move that must lose nothing): TLA+ (no parcel or landed part lost or duplicated in the move), Lean (every room inside its module, modules clear of the sphere), generated-input tests (10 seeds, correctness-critical: zone law).</td></tr>
<tr><td>4</td><td>Crew round: move the 12 rooms as they are; rebuild their hull parts on the modules; wing F's 371 hull parts handled as you decide below.</td><td>Part count of every room the same before and after; checker 0 failed; verify twice.</td></tr>
<tr><td>5</td><td>Viewer: draw the modules and spokes.</td><td>Preview screenshots to you before publishing.</td></tr>
<tr><td>6</td><td>Grid side (first Mac): parcel registry and links follow the new addresses.</td><td>Publish order agreed on the stack.</td></tr>
<tr><td>7</td><td>Publish; live checks twice; wiki (architecture, a decision entry), report, task log.</td><td>&nbsp;</td></tr></table>
<p><b>Your answers (2026-12-04):</b></p>
<ol class="steps">
<li><b>Wing F stays</b>; once its plant has moved, its 12 parcels stay empty shells with no offer and no zone until the Polis zones them (a space's purpose is the Polis's, never assigned: D-V3-40).</li>
<li><b>New ids for the plant</b>: P-01-d1 &hellip; P-04-d3, with an old-to-new table (F-0s-dk &rarr; P-0s-dk) so the definitions and the Grid's links keep working; wing F keeps the F ids for its own parcels.</li>
<li><b>The Life Support Watch stays with the plant</b>, in its module (the move already puts it in the centre).</li>
<li><b>The outer hull hatches stay</b>, drawn as flush, low-key docking hatches in the hull skin (the "no doors" rule is for rooms).</li>
</ol>
<p class="muted">Next: the first Mac's ok on the published-shape change (a new plant-module structure; 12 parcels with new ids and addresses; wing F's parcels unzoned), then steps 3 to 7.</p>


<h2>4. The kit: outer shell</h2>
<p class="muted">From the reference images: octagonal armour plates with lit hex vents (image 1), chamfered boxes with trims, fans and status lights (image 2; trims in the parcel's accent colour, since yellow is not used), and painted bay plates (image 4). New part kinds need a model change, which waits for the first Mac's ok.</p>
{kit(syn['exteriorKit'])}
<h2>5. The kit: interior</h2>
<p class="muted">From image 3 (truss columns, beams with corner caps, guard rails, hazard markings, crates) and image 4 (bay lettering). Homes also get a marked development bay of at least 40% of the floor, left empty for the owner.</p>
{kit(syn['interiorKit'])}
<h2>6. Palette</h2>
<div class="cards"><div class="card"><h4>Base</h4>{swatches(syn['palette']['base'])}</div><div class="card"><h4>Accents</h4>{swatches([a for a in syn['palette']['accents'] if '#f2c230' not in a and '#30ff60' not in a])}<p class="small muted">Operator, 2026-12-03: no safety yellow and no status green. Removed from the palette.</p></div><div class="card"><h4>Lights</h4>{swatches([a for a in syn['palette']['lights'] if '#30ff60' not in a])}</div></div>

<h2>7. How the 156 are made different</h2>
<p>{e(recolour(syn['variation']))}</p>
<div class="note"><b>Checked in this proposal:</b> the generator ran twice with the same result (same file hash). All 156 look signatures are unique. All 484 neighbour pairs (same deck next section, same section next deck) differ in at least 2 of shell mix, accent and vent pattern; 35 parcels needed a raised salt (at most 3) to get there. Signs are unique among the 84 non-homes.</div>

<h2>8. Where definitions live</h2>
<p>{e(syn['storage'])}</p>

<h2>9. Build plan</h2>
<p class="muted">Steps 1 to 3 are done (step 3b open); step 4 onward waits on the first Mac's ok. See <a href="#status">Where it stands</a>.</p>
<ol class="steps">{"".join(f"<li>{e(recolour(s))}</li>" for s in syn['buildPlan'])}</ol>
<div class="note"><b>Correction to step 8 and to the power question below:</b> the researchers budgeted against 24 MW because older build-queue lines say "of 24 MW". Those lines predate the fourth power core. The plant now makes <b>32 MW</b> (energy.ts, landed 2026-12-03). Without radiators, heat caps usable draw near <b>28.4 MW</b>, so the headroom over today's 20.32 MW is about 8 MW, not 1.3 MW.</div>

<h2>10. Questions for you, and your answers (2026-12-03)</h2>
<ol class="steps">{"".join(f"<li>{e(q)}" + (f"<div class='ans'><b>Your answer: {e(answer(q)[0])}</b> {e(answer(q)[1])}</div>" if answer(q) else "<div class='ans open'>Still open.</div>") + "</li>" for q in syn['openQuestions'])}</ol>
<h3 id="firm-hq">10a. The Firm HQ question in more detail</h3>
<p><b>The three Firm HQs</b> are wing-B parcels whose current build is already a firm's headquarters: <b>B-01-d1</b> (Firm Board Hall: desk field, founders' table, Work-stage wall), <b>B-06-d1</b> (Pod Hall: desk pods and a pod status wall) and <b>B-06-d3</b> (Team Floor Hall: team tables and boards). Each is 53.8 × 40 m.</p>
<p><b>The five founding Groups</b> (D-GROUP-04) are for-profit Businesses: Aegis (defense), Helix (biotech), Dynamo (energy), Soma (physical AI) and Qubit (quantum). They exist today as seed rows in the Grid (<code>grid/src/economy/genesis-groups.ts</code>). Each has a name, a domain, a crest and a one-line charter, and is placed at a sector angle on "ring 2".</p>
<p><b>The conflict.</b> Canon says a Group is embodied as an orbital anchor structure built in space, seeded, <i>not a purchased parcel</i> (D-GROUP-03). That was written for the old ring layout. Genesis is now a hub with six wings, and there is no ring 2, so the anchors have no real place in the station today. There are also five Groups but only three HQ parcels.</p>
<table><tr><th>Option</th><th>What happens</th><th>Changes needed</th></tr>
<tr><td><b>A. Leave the HQs open</b></td><td>The three HQ parcels are starter offices that any Group, founding or new, can take. The founding Groups keep their own anchor structures in space.</td><td>None. The anchors still need a real place in the station layout later (a decision on D-GROUP-03).</td></tr>
<tr><td><b>B. Offer them first to founding Groups</b></td><td>Three of the five founding Groups get a wing-B HQ first. The other two get two more wing-B offices made HQs, or keep space anchors.</td><td>A new decision amending D-GROUP-03 (a Group may hold a parcel), and a rule for which three come first. The Grid-side code belongs to the first Mac.</td></tr>
<tr><td><b>C. Make wing B the founding Groups' home</b></td><td>All five founding Groups get a wing-B HQ (B-01-d1, B-06-d1, B-06-d3 plus two more), replacing the space anchors.</td><td>As B, plus retiring the ring-2 anchors in the Grid and the dashboard (the first Mac's code), and two more parcels changed to the Firm HQ type.</td></tr></table>
<p class="muted">Your choice (2026-12-03): A. The HQs stay open to any Group. It needs no law change now and keeps "identity is never assigned". Where the founding Groups anchors go in the station is a separate decision.</p>

<h2>11. Where the researchers disagreed, and what was chosen</h2>
<ul>{"".join(f"<li class='small'>{e(x)}</li>" for x in syn.get('disagreements', []))}</ul>

<h2>12. Method</h2>
<p class="muted small">Ten research agents each took one angle: what is in Genesis now; Noēsis canon and land law; exterior style; interior style; homes; business; shopping; manufacture; infrastructure and circulation; variation and storage. A lead designer merged their reports into this design. Sources they read: the Genesis model at <code>c64f46a</code>, the builder repo (schemas, energy.ts, checker rules, scene.js, build queue) and the Noēsis wiki and planning notes. I then generated the 156 definitions from the designer's assignment with a seeded hash and checked them twice. Researcher sources (repo-relative): {e(", ".join(SRC))}.</p>
</div>
<script>window.SPACE_DATA = {json.dumps({"defs": defs, "archetypes": arch, "halls": halls_js}, separators=(",", ":"))};</script>
<script>{spaces_js}</script>
<script>{demo}</script>
<script>document.querySelectorAll('[data-go]').forEach(a => a.addEventListener('click', ev => {{ ev.preventDefault(); const b = document.querySelector('.cell[data-id="' + a.dataset.go + '"]'); if (b) b.click(); }}));</script>
</body></html>'''
open(OUT, 'w').write(page)
print('wrote', OUT, len(page))
