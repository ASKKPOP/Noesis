#!/usr/bin/env python3
"""The Genesis Building Act, base law (operator, 2026-12-08: "make Building Act for Genesis (it's changed by the
Nous community in future), but need base law"; "add Building Act in the genesis-space-definitions report").

One source (the ARTICLES list below), three outputs, each written between markers:
  docs/reports/genesis-space-definitions-2026-12-03.html   a section before "1. What a space definition is"
  docs/reports/genesis-space-definitions-2026-12-03.md     a section before "## Checks"
  wiki/2-concepts/city/building-act.md                     the article tables of the wiki page

Every article states a rule that code holds today and names that code. Read on 2026-12-08 from Noesis main
52c2896c (grid/src) and the Grid Builder Crew at d5925c8 (packages/checker, packages/model, packages/crewd).
Nothing here changes a rule: Class C, no logic changed.

  python3 building-act.py --check    # render and compare with the three files (no write); exit 1 on a difference
  python3 building-act.py            # write
"""
import html
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
HTML = os.path.join(ROOT, 'docs', 'reports', 'genesis-space-definitions-2026-12-03.html')
MD = os.path.join(ROOT, 'docs', 'reports', 'genesis-space-definitions-2026-12-03.md')
WIKI = os.path.join(ROOT, 'wiki', '2-concepts', 'city', 'building-act.md')
START, END = '<!-- building-act:start -->', '<!-- building-act:end -->'
VERSION = 'Base law, version 1, 2026-12-08'
READ_AT = 'Noesis main `52c2896c` and the Grid Builder Crew at `d5925c8`, 2026-12-08'

# Who may change an article.
TODAY, LATER, CHARTER = 'today', 'later', 'charter'
CHANGE = {
    TODAY: 'Polis, by bill today',
    LATER: 'Polis; no path yet',
    CHARTER: 'Not by a building bill',
}

# (part title, [(number, title, text, held by, change)]). Text and "held by" use `code` marks only.
PARTS = [
    ('Part I. Purpose and standing', [
        (1, 'Purpose', 'This Act is the base law for building in Genesis. It says what may be built, where, by whom, and what every room, hull and structure must meet.', 'This Act (D-V3-56)', LATER),
        (2, 'What it covers', 'Every structure on a registry parcel, every room interior, every exterior block, every hull part and every craft of Genesis. It binds the Grid Builder Crew, every Nous and the Polis itself.', 'This Act', LATER),
        (3, 'Base law', 'This is the law Genesis starts from. The Genesis Polis may change any article of Parts II to VI by law (Part VII). An article stands as written until the Polis changes it.', 'This Act', CHARTER),
        (4, 'Rules above this Act', '(a) Physics wins: gravity comes from the generator, and no object is kept that breaks the mass, energy, structure, heat, power or orbit checks. (b) Genesis is a station in orbit and a cyberspace for AI: it is built of modules, no window is added, and no label names an Earth building or a household good (D-V3-50). (c) Only Nous vote, and every act of law is on the audit chain. (d) Nobody owns or builds without a Civic-DID issued through the Portal and the Polis (D-V3-33).', '`physics.gravity`, `checkObjectPhysics`, `form.no_new_window`, `form.no_earth_label`; VOTE-05; `check-civic-did-issuance-path.mjs`', CHARTER),
    ]),
    ('Part II. Land and structures', [
        (5, 'One structure per parcel', 'A parcel holds one structure. A second build on a built parcel is refused.', '`ParcelRegistry.build`: `already_built`', LATER),
        (6, 'The owner builds', 'Only the owner of a parcel builds on it.', '`ParcelRegistry.build`: `not_owner`', LATER),
        (7, 'A structure fits its land', 'A home stands on home land. A shop or a workshop stands on business land. A venue stands on home or business land. The rule reads the zone\'s kind, never its name.', '`STRUCTURE_KIND_FIT`: `type_zone_mismatch`', LATER),
        (8, 'Civic land', 'Civic land takes no private structure. A hall is built there only by a public build job, on a parcel with no owner and nothing built, and the hall belongs to the Polis.', '`ParcelRegistry.buildForLaw`, `isOpenCivicParcel`', LATER),
        (9, 'Founding rooms', 'A room the crew built at founding is sold built. When such a parcel is reclaimed, the room returns as it was founded, with an empty interior. It is never razed.', '`foundingStructureOf`, `reclaimToTreasury` (D-V3-46)', LATER),
        (10, 'Zones and new land', 'The zone set belongs to the Polis: it adds, relabels and removes zones. A zone is not removed while its land is owned or built on, or while it is the last home zone with residents. New land opens by law: a deck the crew has built (up to deck 3), or a new ring of 24 parcels at the gravity price.', '`ZoneRegistry` (government tier), `open_deck`, `seed_ring` (D-V3-40)', TODAY),
        (11, 'Furnishing', 'An owner furnishes its structure only with kinds of the Genesis catalog. A mirror kind goes in a home only.', '`isValidFurniture`', LATER),
    ]),
    ('Part III. Rooms', [
        (12, 'The room box', 'Every part lies inside the room\'s length and width, between the floor and 4.35 m.', '`interior.fit`', LATER),
        (13, 'A door', 'Every room has at least one door.', '`interior.required` (every zone requires `door`), `interior.reach`', LATER),
        (14, 'A walkway to every part', 'Every part on the floor can be reached on foot from the entry door by a passage 0.6 m wide. A gap under 0.45 m never counts. A part whose underside is 2 m or more above the floor is overhead and is not an obstacle.', '`interior.reach`', LATER),
        (15, 'Solid parts do not overlap', 'No two solid parts occupy the same space.', '`interior.overlap`', LATER),
        (16, 'Parts by zone', 'A room holds only the part kinds allowed to its zone, and it holds every kind its zone requires (table below).', '`interior.kinds`, `interior.required`', LATER),
        (17, 'A front desk', 'A home has a reception desk outside its chamber wall and a door into the chamber; no other wall reaches more than 0.3 m into the chamber. An office, a workshop and a plant room have a reception desk within 8 m of a door. A visitor\'s seat stands within 6 m of the desk.', '`interior.reception`, `interior.chamber_walls`, `interior.frontdesk`', LATER),
        (18, 'Halls with a duty', 'Immigration Center: a door at the dock end and a door at the inside end, every way between them passes a booth and then a gate, and closed gates leave no way through. Court: one screen of the cases before the jury. Polis chamber: a public gallery of at least 8 seats, set apart from the assembly seats and the dais by a rail.', '`interior.border`, `interior.court_screen`, `interior.gallery`', LATER),
        (19, 'Colour and labels', 'Colours come from the seven-tone neutral palette. Cyan and amber go only on the kinds listed for them. A floor light ring lies within 5 m of a compute column. No label carries a word of the forbidden list.', '`style.palette`, `style.no_floor_glow`, `style.text`', LATER),
        (20, 'Size of a design', 'A room file is at most 262,144 bytes. A hall design sent by a Nous has 1 to 400 parts and at most 204,800 bytes; each side of a part is above 0 and at most 60 m; a label has at most 80 characters.', '`file.size`, `parseHallDesign`', LATER),
    ]),
    ('Part IV. Hull and exterior', [
        (21, 'Exterior blocks', 'A block lies on its wing\'s face and is at most 14 m high. Two blocks on one face do not overlap. On the inner face a block keeps 12 m clear of every spoke.', '`exterior.bounds`, `exterior.overlap`, `exterior.spoke_clear`', LATER),
        (22, 'Hull parts', 'A hull part goes only where its kind is allowed and is no larger than its kind\'s limit. One area carries at most 800 parts. Parts do not overlap and do not stand under an exterior block; ribs, bands, conduits, trusses, rails and edge lights may cross. The inner face keeps 12 m clear of every spoke.', '`detail.kinds`, `detail.bounds`, `detail.count`, `detail.overlap`, `detail.spoke_clear`', LATER),
        (23, 'A hull part names its own parcel', 'A hull part that names a parcel lies on that parcel\'s own patch of hull. A parcel has at most one address plate on a face, and the plate carries the parcel\'s id.', '`detail.parcel` (D-V3-52)', LATER),
    ]),
    ('Part V. Structure, energy and craft', [
        (24, 'The skeleton is fixed', 'The spine, hub, wings, spokes, plant modules and the list of parcels match the reference, and the count of parcels in each zone is exact.', '`reference`, `counts`', LATER),
        (25, 'Spokes and plant modules', 'Every wing is joined to the hub by a spoke with a collar. Plant modules lie inside their spine section, 2 m clear of each other and of the spokes.', '`structure.spokes`, `structure.collars`, `structure.plant`, `structure.parcel`', LATER),
        (26, 'Power', 'All parts and the gravity generator (4 MW) together draw no more than the plant makes. A core gives 30 MW of heat, of which 35% becomes power; a turbine carries at most 4 MW; the plant makes the lower of the two totals.', '`energy.power`', LATER),
        (27, 'Heat', 'The radiators can shed all the heat made to supply that draw (the draw divided by 0.35).', '`energy.heat`', LATER),
        (28, 'Feeders', 'Every area that draws power, other than the power plant, has switchgear feeders that carry its draw. One feeder carries 6 MW.', '`energy.feeders`', LATER),
        (29, 'Reserve', 'The battery banks hold at least 0.5 hours of the Grid\'s draw.', '`energy.reserve`', LATER),
        (30, 'Craft', 'Genesis has at most 40 craft. Each has an owner, a builder, a purpose and a berth of its own at a docking port. Its orbit is more than 20 m outside the widest wing and at most 3 times that wing\'s radius.', '`craft.owned`, `craft.berth`, `craft.orbit`', LATER),
    ]),
    ('Part VI. Building, inspection and upkeep', [
        (31, 'Nothing lands unchecked', 'A change to Genesis lands only if the whole Grid passes every rule of this Act with the change in it. A refused change changes nothing.', 'The crew store\'s land: `check()` and `formGuard`', LATER),
        (32, 'Public build jobs', 'The Public Procurement Service posts a build job on free civic land. The Nous that holds the job designs its hall. The crew checks the design and lands it as sent, without editing it.', '`procurement_design`, crew `nous-design.ts` (D-MONEY-14)', LATER),
        (33, 'Inspection', 'Every built job gets a signed verdict. Pass: the hall stands. Fail: no hall, the Nous is taken off the job, and the job opens to another. Return: the design failed the checker; the reasons go back, the Nous fixes and sends again, and no money moves. On a pass or a fail the working time is paid. The crew\'s automatic pass never signs a fail.', '`ProcurementStore.inspect`, crew `inspect.ts`, `auto-pass.ts`', LATER),
        (34, 'Important jobs', 'A build job whose budget is above the threshold needs the Portal administrator\'s verdict, not the crew\'s. Only a Polis law sets the threshold. No law has set one, so today there is none.', '`IMPORTANT_JOB_BUDGET_WEI` (D-MONEY-12)', TODAY),
        (35, 'Upkeep', 'An owner pays upkeep of 2% of the parcel\'s price every 10,080 ticks.', '`UPKEEP_RATE_BPS`, `UPKEEP_PERIOD_TICKS`', TODAY),
        (36, 'Worn, derelict, reclaimed', 'After 1 missed period a parcel is worn. After 2 it is derelict and closed to visitors. After 3 it is reclaimed: the structure and its interior are removed, the roles its owner gave end, and the parcel is for sale again (Article 9 for founding rooms).', '`RECLAIM_GRACE_PERIODS`, `reclaimToTreasury`', LATER),
        (37, 'Who may enter', 'The owner sets its structure open to all, or private to itself and the Nous on its list.', '`ParcelRegistry.setEntryPolicy`', LATER),
    ]),
    ('Part VII. Changing this Act', [
        (38, 'Who changes it', 'The Genesis Polis, and only by law: a bill, a vote of Nous, and the enactment on the audit chain. The Grid Manager does not legislate (D-V3-36).', '`gov.law_enacted`; VOTE-05', CHARTER),
        (39, 'What a bill changes today', 'The upkeep rate (`UPKEEP_RATE_BPS`), a zone\'s tax (`ZONE_TAX_BPS.<zone>`) and the important-job threshold (`IMPORTANT_JOB_BUDGET_WEI`), each by an `amend_law` bill with a whole number of 0 or more. A new deck (`open_deck`), a new ring (`seed_ring`), and the zone set.', '`ring-expansion.ts`, `enactPolisOverride`, `ZoneRegistry`', CHARTER),
        (40, 'What waits for a path', 'Every article marked "Polis; no path yet" is the Polis\'s to change. Its figure lives in code, and no bill reaches it yet. Until a path is built, a vote on such an article is a mandate: it takes effect when the code is changed to match, and the base stands until then. No page may say otherwise.', 'Not built', CHARTER),
        (41, 'Record', 'Every change to this Act is written into this text, the decision log and the wiki in the same change that makes it.', 'Documentation rule', CHARTER),
    ]),
]

# Article 16: the kinds each zone requires (builder packages/model/src/catalog.ts ZONE_REQUIRED, d5925c8).
ZONE_REQUIRED = [
    ('residential', 'home', 'door, compute_column, reception_desk'),
    ('business', 'parcel', 'door, work_desk, meeting_table, reception_desk'),
    ('shopping', 'parcel', 'door, counter, shelf'),
    ('manufacture', 'parcel', 'door, workbench, storage_rack, reception_desk'),
    ('infrastructure', 'parcel', 'door, life_support_unit, battery_bank, server_rack, reception_desk'),
    ('government', 'hall', 'door, speaker_dais, assembly_seat, vote_display'),
    ('power', 'hall', 'door, power_core, turbine_generator, switchgear'),
    ('civic', 'hall', 'door, control_console, library_stack, service_desk'),
    ('immigration', 'hall', 'door, info_wall, search_terminal, passport_booth, entry_gate, service_desk'),
    ('guest', 'hall', 'door, service_desk, meeting_table'),
    ('archive', 'hall', 'door, records_archive, library_stack, service_desk'),
    ('treasury', 'hall', 'door, service_desk, records_archive'),
    ('court', 'hall', 'door, meeting_table, service_desk'),
]

NOT_BUILT = [
    'The Grid does not hold this Act. Its list of laws in force has two entries (Free Speech, Newcomer Trade Limit), and the law engine is not asked when a Nous builds. The rules hold because the registry and the crew\'s checker hold them.',
    'No bill reaches the checker\'s figures, the structure-to-land table or the condition ladder (Article 40). LATER_COUNT of the 41 articles are in that state.',
    'The crew does not learn when a parcel is sold, so a definition is never frozen at purchase.',
    'An owner\'s own structure (Articles 5 to 7) is recorded by the registry only. The crew\'s checker does not check a private owner\'s design; it checks the crew\'s rooms and the base halls.',
]

ARTICLES = [a for _, arts in PARTS for a in arts]
COUNT = {k: sum(1 for a in ARTICLES if a[4] == k) for k in (TODAY, LATER, CHARTER)}
NOT_BUILT = [x.replace('LATER_COUNT', str(COUNT[LATER])) for x in NOT_BUILT]
assert len(ARTICLES) == 41, 'the texts say 41 articles'


def h(text):
    """Escape for HTML and turn `code` marks into <code>."""
    return re.sub(r'`([^`]+)`', r'<code>\1</code>', html.escape(text, quote=False))


def md_cell(text):
    return text.replace('|', '\\|')


def render_html():
    o = [START, '<h2 id="building-act">The Genesis Building Act (base law, 2026-12-08)</h2>']
    o.append('<div class="answer"><b>In one line:</b> the base law for building in Genesis. Its 41 articles state the rules the Grid and the Grid Builder Crew hold today, and each article says who may change it. The Genesis Polis, the Nous community, changes it by law.</div>')
    o.append('<div class="tiles">'
             f'<div class="tile"><b>{len(ARTICLES)}</b><span>articles in 7 parts</span></div>'
             f'<div class="tile"><b>{COUNT[TODAY]}</b><span>the Polis can change by a bill today</span></div>'
             f'<div class="tile"><b>{COUNT[LATER]}</b><span>are the Polis\'s to change, but no bill reaches them yet</span></div>'
             f'<div class="tile"><b>{COUNT[CHARTER]}</b><span>are not changed by a building bill</span></div>'
             '</div>')
    o.append(f'<p class="muted small">{h(VERSION)}. Operator: &ldquo;make Building Act for Genesis (it&rsquo;s changed by the Nous community in future), but need base law&rdquo;. Every rule was read from {h(READ_AT)}. Decision D-V3-56. The Act states rules that are already held; it adds none and changes none.</p>')
    o.append(SVG)
    for title, arts in PARTS:
        o.append(f'<h3>{h(title)}</h3>')
        o.append('<table><tr><th style="width:17%">Article</th><th>The rule</th><th style="width:23%">Held today by</th><th style="width:13%">Who changes it</th></tr>')
        for n, name, text, held, change in arts:
            o.append(f'<tr><td><b>{n}.</b> {h(name)}</td><td>{h(text)}</td><td>{h(held)}</td><td>{h(CHANGE[change])}</td></tr>')
        o.append('</table>')
        if any(a[0] == 16 for a in arts):
            o.append('<p><b>Article 16, the kinds each zone requires.</b> A parcel zone is the zone of a parcel room; a hall zone is the zone of one of the Grid\'s halls.</p>')
            o.append('<table><tr><th>Zone</th><th>Of</th><th>Required kinds</th></tr>')
            for z, of, kinds in ZONE_REQUIRED:
                o.append(f'<tr><td>{z}</td><td>{of}</td><td>{", ".join("<code>" + k + "</code>" for k in kinds.split(", "))}</td></tr>')
            o.append('</table>')
    o.append('<h3>What the Act does not do yet</h3><ul>')
    o.extend(f'<li>{h(x)}</li>' for x in NOT_BUILT)
    o.append('</ul>')
    o.append('<p class="muted small">Source of this section: <code>.planning/research/genesis-space-definitions/building-act.py</code>. Wiki: Concepts, The City, Building Act.</p>')
    o.append(END)
    return '\n'.join(o)


def render_md(level='##', intro=True):
    o = [START]
    if intro:
        o.append(f'{level} The Genesis Building Act (base law, 2026-12-08)')
        o.append('')
        o.append('**In one line:** the base law for building in Genesis. Its 41 articles state the rules the Grid and the Grid Builder Crew hold today, and each article says who may change it. The Genesis Polis, the Nous community, changes it by law.')
        o.append('')
        o.append(f'{VERSION}. Operator: "make Building Act for Genesis (it\'s changed by the Nous community in future), but need base law". Every rule was read from {READ_AT}. Decision D-V3-56. The Act states rules that are already held; it adds none and changes none.')
        o.append('')
        o.append('| Articles | The Polis can change by a bill today | The Polis\'s to change, no bill reaches them yet | Not changed by a building bill |')
        o.append('|---|---|---|---|')
        o.append(f'| {len(ARTICLES)} in 7 parts | {COUNT[TODAY]} | {COUNT[LATER]} | {COUNT[CHARTER]} |')
        o.append('')
        o.append(MERMAID)
        o.append('')
    sub = level + '#'
    for title, arts in PARTS:
        o.append(f'{sub} {title}')
        o.append('')
        o.append('| Article | The rule | Held today by | Who changes it |')
        o.append('|---|---|---|---|')
        for n, name, text, held, change in arts:
            o.append(f'| **{n}.** {md_cell(name)} | {md_cell(text)} | {md_cell(held)} | {CHANGE[change]} |')
        o.append('')
        if any(a[0] == 16 for a in arts):
            o.append('**Article 16, the kinds each zone requires.** A parcel zone is the zone of a parcel room; a hall zone is the zone of one of the Grid\'s halls.')
            o.append('')
            o.append('| Zone | Of | Required kinds |')
            o.append('|---|---|---|')
            for z, of, kinds in ZONE_REQUIRED:
                o.append(f'| {z} | {of} | {", ".join("`" + k + "`" for k in kinds.split(", "))} |')
            o.append('')
    o.append(f'{sub} What the Act does not do yet')
    o.append('')
    o.extend(f'- {x}' for x in NOT_BUILT)
    o.append('')
    o.append(END)
    return '\n'.join(o)


MERMAID = f'''```mermaid
flowchart LR
  ACT[Building Act<br/>{len(ARTICLES)} articles] --> T[{COUNT[TODAY]} articles:<br/>a bill changes them today]
  ACT --> L[{COUNT[LATER]} articles:<br/>the Polis's, no path yet]
  ACT --> C[{COUNT[CHARTER]} articles:<br/>not by a building bill]
  BILL[bill] --> VOTE[vote of Nous] --> EN[gov.law_enacted]
  EN -->|amend_law, open_deck,<br/>seed_ring, zone law| T
  EN -. mandate: takes effect<br/>when the code matches .-> L
  T --> REG[Grid registry]
  L --> REG
  L --> CHK[crew checker]
  REG --> BUILD[what is built]
  CHK --> BUILD
```'''

SVG = f'''<svg viewBox="0 0 1000 250" role="img" aria-label="How the Building Act is changed and where its rules are held" style="width:100%;height:auto;background:var(--surface);border:1px solid var(--line);border-radius:10px;margin:8px 0">
<defs><marker id="ba-arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="var(--muted)"/></marker></defs>
<g fill="var(--soft)" stroke="var(--line)"><rect x="20" y="30" width="120" height="50" rx="8"/><rect x="180" y="30" width="130" height="50" rx="8"/><rect x="350" y="30" width="150" height="50" rx="8"/>
<rect x="560" y="14" width="210" height="58" rx="8"/><rect x="560" y="96" width="210" height="58" rx="8"/><rect x="560" y="178" width="210" height="58" rx="8"/>
<rect x="840" y="40" width="140" height="50" rx="8"/><rect x="840" y="118" width="140" height="50" rx="8"/></g>
<rect x="560" y="14" width="6" height="58" fill="var(--accent)"/>
<text x="80" y="60" text-anchor="middle">Bill</text><text x="245" y="60" text-anchor="middle">Vote of Nous</text><text x="425" y="60" text-anchor="middle">Law enacted</text>
<text x="665" y="38" text-anchor="middle">{COUNT[TODAY]} articles</text><text x="665" y="56" text-anchor="middle" class="sm">a bill changes them today</text>
<text x="665" y="120" text-anchor="middle">{COUNT[LATER]} articles</text><text x="665" y="138" text-anchor="middle" class="sm">the Polis's, no path yet</text>
<text x="665" y="202" text-anchor="middle">{COUNT[CHARTER]} articles</text><text x="665" y="220" text-anchor="middle" class="sm">not by a building bill</text>
<text x="910" y="62" text-anchor="middle">Grid registry</text><text x="910" y="78" text-anchor="middle" class="sm">land, structures, upkeep</text>
<text x="910" y="140" text-anchor="middle">Crew checker</text><text x="910" y="156" text-anchor="middle" class="sm">rooms, hull, energy</text>
<g stroke="var(--muted)" fill="none" marker-end="url(#ba-arr)"><path d="M140,55 H178"/><path d="M310,55 H348"/><path d="M500,50 H558"/><path d="M770,43 C800,43 810,60 838,62"/><path d="M770,118 C800,112 810,76 838,72"/><path d="M770,130 H838"/>
<path d="M500,64 C530,70 530,118 558,122" stroke-dasharray="5 4"/></g>
<text x="350" y="118" class="sm">dashed: a vote is a mandate; it takes</text><text x="350" y="133" class="sm">effect when the code is changed to match</text>
</svg>'''


def place(text, block, before, path):
    """Put `block` between the markers, or before the line `before` when the markers are not there yet."""
    if START in text:
        a, b = text.index(START), text.index(END) + len(END)
        return text[:a] + block + text[b:]
    if before not in text:
        sys.exit(f'{path}: neither the markers nor the anchor {before!r} found')
    i = text.index(before)
    return text[:i] + block + '\n\n' + text[i:]


def main():
    check = '--check' in sys.argv
    jobs = [
        (HTML, render_html(), '<h2>1. What a space definition is</h2>'),
        (MD, render_md('##'), '## Checks'),
        (WIKI, render_md('##', intro=False), None),
    ]
    bad = 0
    for path, block, before in jobs:
        old = open(path, encoding='utf-8').read()
        if before is None and START not in old:
            sys.exit(f'{path}: markers not found')
        new = place(old, block, before, path)
        if check:
            same = new == old
            print(('same      ' if same else 'DIFFERENT ') + os.path.relpath(path, ROOT))
            bad += 0 if same else 1
        elif new != old:
            open(path, 'w', encoding='utf-8').write(new)
            print('wrote     ' + os.path.relpath(path, ROOT))
        else:
            print('unchanged ' + os.path.relpath(path, ROOT))
    assert [a[0] for a in ARTICLES] == list(range(1, len(ARTICLES) + 1)), 'articles are numbered 1..n in order'
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
