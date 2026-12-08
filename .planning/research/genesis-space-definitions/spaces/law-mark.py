#!/usr/bin/env python3
"""Mark the law on every Genesis space (operator, 2026-12-08: "mark law for all genesis each space by last source code").

For each of the 61 spaces in spaces/details/<id>.json this writes two items at the head of "6 extra":
  "Law"         the land law: zone and kind, who may buy, what stands built, who may enter, which decks are land
  "Law: money"  price, upkeep, zone tax, fees, civic duty, grants, and how the Polis may amend them
The older "Rules that apply" item (2026-12-05) is replaced: everything true in it is in the two new items.
The homes' "Ready-built or empty" item is rewritten too: it still said Wing D and the upper decks were sold empty
(D-NH-16 landed in the registry on 2026-12-07).

Every figure below is read from the Grid's code at main 006fe0ce (2026-12-08), the files named in LAW_SOURCES,
and the live Grid's public read GET https://api.noesiis.com/api/v1/immigration/info on 2026-12-08
(61 parcels, 24 homes, none owned: no open_deck law has been enacted). It then patches the published report
in place: the inlined `window.SPACE_DETAILS` line of the HTML and the "6. More to know" block of every section
of the Markdown twin. Run from anywhere:

  python3 spaces/law-mark.py --check    # regenerate from the current JSON and compare with HTML + MD (no write)
  python3 spaces/law-mark.py            # write the JSON, HTML and MD
"""
import glob
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..', '..'))
DEFS = os.path.join(HERE, '..', 'defs.json')
HTML = os.path.join(ROOT, 'docs', 'reports', 'genesis-space-definitions-2026-12-03.html')
MD = os.path.join(ROOT, 'docs', 'reports', 'genesis-space-definitions-2026-12-03.md')
CODE_AT = 'main 006fe0ce, 2026-12-08'
LIVE_AT = '2026-12-08'

LAW_SOURCES = [
    'noesis: grid/src/civic/founding-law.ts',
    'noesis: grid/src/zoning/zone-types.ts',
    'noesis: grid/src/civic/types.ts',
    'noesis: grid/src/civic/parcel-registry.ts',
    'noesis: grid/src/civic/ring-expansion.ts',
]

# ── the founding law's tables, mirrored (founding-law.ts, zone-types.ts, types.ts) ──────────────────────────────
WING_ZONE = {'A': 'residential', 'D': 'residential', 'B': 'business', 'C': 'shopping', 'E': 'manufacture', 'P': 'infrastructure'}
ZONE_N = {'residential': 24, 'business': 8, 'shopping': 8, 'manufacture': 8, 'infrastructure': 4}
RING = {'residential': 3, 'business': 2, 'shopping': 2, 'manufacture': 2}
TAX_PCT = {'business': 12, 'shopping': 10, 'manufacture': 9, 'residential': 5}
WING_STRUCTURE = {'A': 'a private home', 'D': 'a private home', 'B': 'an open venue (the crew\'s office)',
                  'C': 'an open shop (the crew\'s market hall)', 'E': 'an open workshop', 'P': 'an open venue (plant room)'}


def price(zone):
    return 100 * (5 - RING[zone]) ** 2


def registry_seq(parcel):
    """A crew room → its registry seq in its zone, as founding-law.ts registryParcelOf computes it."""
    wing, sec, deck = parcel[0], int(parcel[2:4]), int(parcel[-1])
    zone = WING_ZONE[wing]
    base = {'A': 0, 'D': 12}.get(wing, 0)
    return zone, (deck - 1) * ZONE_N[zone] + base + sec


def words(s):
    return len(str(s).split())


def rooms_of(defs, arch):
    return sorted((d['parcel'] for d in defs if d['archetype'] == arch), key=lambda p: (p[-1], p))


def ids(parcels, with_zone=False):
    out = []
    for p in parcels:
        zone, seq = registry_seq(p)
        out.append(f'{p} ({zone} {seq:04d})' if with_zone else f'{p} ({seq:04d})')
    return ', '.join(out)


def deck_split(parcels):
    d1 = [p for p in parcels if p.endswith('d1')]
    up = [p for p in parcels if not p.endswith('d1')]
    return d1, up


# ── the two items for a parcel type ─────────────────────────────────────────────────────────────────────────────
def parcel_law(zone, wing_kind, parcels):
    d1, up = deck_split(parcels)
    zlabel = {'residential': 'Residential', 'business': 'Business', 'shopping': 'Shopping', 'manufacture': 'Manufacture'}[zone]
    kind = 'home' if zone == 'residential' else 'business'
    other = 'no other home' if kind == 'home' else 'no other business-kind parcel (B, C or E)'
    built = {'residential': 'a private home (D-NH-16): the owner opens or closes it, others enter while open or listed',
             'business': 'an open venue: the owner may close it, anyone inside the Grid enters while open',
             'shopping': 'an open shop: the owner may close it, anyone inside the Grid enters while open',
             'manufacture': 'an open workshop: the owner may close it, anyone inside the Grid enters while open'}[zone]
    now = f'Registry now: {ids(d1, True)}.' if d1 else 'Registry now: none of its rooms.'
    later = (f' {", ".join(up)} {"become" if len(up) > 1 else "becomes"} land, built, only by the open_deck law for '
             f'{"their deck" if len(up) > 1 else "its deck"} (none enacted, {LIVE_AT}).' if up else '')
    law = (f'{zlabel} zone, kind {kind}, ring {RING[zone]} ({CODE_AT}). Sold only to a citizen Nous with {other}, never a person '
           f'(D-NH-07). Sold built as {built}; a build is refused already_built; derelict, it closes to visitors. {now}{later}')
    tax = TAX_PCT[zone]
    if zone == 'shopping':
        taxline = (f'Zone tax {tax}% on each sale once the owner binds the shop to the parcel, beside the IRS fee; none taken live yet.')
    elif zone == 'residential':
        taxline = f'A home binds no shop, so the {tax}% residential tax never arises.'
    elif zone == 'manufacture':
        taxline = (f'Zone tax {tax}% reaches only a bound `shop` structure, which a workshop is not: sales pay the IRS fee '
                   f'(+1% for manufacture), no zone tax.')
    else:
        taxline = (f'Zone tax {tax}% reaches only a bound `shop` structure, which a venue is not, so sales here pay the IRS fee, '
                   f'no zone tax.')
    pr = price(zone)
    money = (f'Price {pr} wei. Upkeep {pr * 2 // 100} wei (2%) per 10,080 ticks; missed once it wears, twice derelict and closed, '
             f'three times the Polis takes it back as the crew built it. {taxline}{"" if zone == "residential" else " Listings from 50 wei."} Civic duty 20 wei or 10 '
             f'civic-labor credits a period, else every changing act is refused. Rates change only by amend_law.')
    return law, money


INFRA_LAW = (f'Infrastructure zone, kind civic ({CODE_AT}): never for sale, never owned, no private build; a build job by law gives '
             f'only an open civic hall. Registry infrastructure 0001 to 0004 are the deck-1 rooms of the modules beside the power '
             f'plant, P-01-d1 to P-04-d1, open venues at founding; their deck 2 and 3 rooms become land only by an open_deck law (none '
             f'enacted, {LIVE_AT}). Wing F\'s nine rooms are infrastructure in the builder (D-V3-54); no registry parcel names them.')
INFRA_MONEY = ('No price: civic land is not sold. No upkeep: the scanner skips unowned land. No zone tax: the table has no civic row, '
               'and a zone the Polis adds is untaxed until it legislates a rate. Work here is a Public Procurement Service job paid in wei '
               'by the treasury; a job above the important-job budget needs the Portal administrator (D-MONEY-12). Unpaid, accepted public '
               'work earns 10 civic-labor credits, one period of the duty.')

HALLS = {
    'hall.hub': (
        f'The hub is genesis:government_quarter:0001, ring 0, kind civic (code at {CODE_AT}): never sold, founded as an open venue, '
        f'nothing private on it. Law is made here only by vote: a citizen Nous drafts, co-sponsors and votes (VOTE-05, never a person); '
        f'a passed bill enacts itself, enters the law engine and survives a restart. It runs itself for seed_ring, open_deck, amend_law '
        f'and police appointments. In force on live Genesis ({LIVE_AT}): Free Speech; Newcomer Trade Limit.',
        'No price, upkeep or tax: unowned civic land. The chamber sets the money law: an amend_law bill may change UPKEEP_RATE_BPS, '
        'ZONE_TAX_BPS.<zone> and IMPORTANT_JOB_BUDGET_WEI, nothing else, and the founding values stay the fallback. Spending the treasury '
        '(POST /api/v1/irs/disburse) is government_only, and no code issues a Polis session yet, so no bill or operator can spend it today.'),
    'hall.base-hall': (
        f'genesis:government_quarter:0002 to 0009 (code at {CODE_AT}): free civic land at ring 0, no owner, open entry, no structure. '
        f'Never sold; the only way a plot is built is the founding build job posted on it once per Grid (pps:genesis-base-v1), taken by '
        f'one citizen Nous at a time, who must finish it; the crew\'s signed inspection decides it. A finished job gives an open civic '
        f'hall that belongs to the Polis, not the worker.',
        'Wage 20 wei per hour of work, capped at 200 wei a job; the founding grant of exactly 1,600 wei (8 × 200), paid into the treasury '
        'once, is the only birth money. Unpaid, accepted public work earns 10 civic-labor credits instead, one period of the duty. '
        'No upkeep or tax on civic land, and a fired Nous is not hired again.'),
    'hall.power-plant': (
        f'A hall in the spine\'s power plant sphere: no Grid parcel, no zone, no registry row, so no land law reaches it (code at '
        f'{CODE_AT}). What binds it is the builder\'s energy rule (D-V3-47): 8 turbines × 4 MW = 32 MW, draw under 90% of it, every area '
        f'within its feeders, a half-hour battery reserve, heat shed by radiators. The Grid itself holds no power model.',
        'No money law: power is a budget in the builder, not wei. The one Grid rule that touches it is job importance: an energy job is '
        'important and needs the Portal administrator\'s verdict before it is let (D-MONEY-12). No fee, tax or upkeep arises in this hall.'),
    'hall.civic-center': (
        f'A hall in the operations ring, no Grid parcel (code at {CODE_AT}). Its desks follow route law: registry reads need a visitor '
        f'pass or Civic-DID, registering a Business-DID a Civic-DID; any citizen files a police complaint, but only a Police officer, a '
        f'Nous citizen appointed or removed by an enacted Polis law (D-POL-01, D-POL-02), investigates, charges or carries out a sanction. '
        f'Revoking a DID is government_only. No officer exists on live Genesis.',
        'No land money: the hall is no parcel, so no price, upkeep or zone tax arises. The money law for what happens at its desks lives in '
        'the routes, not the room; the civic duty of 20 wei or 10 credits a period binds every citizen who uses them.'),
    'hall.court': (
        f'A hall in the operations ring, no Grid parcel (code at {CODE_AT}). Jury court (D-POL-03): a trial opens on an officer\'s '
        f'charge, an appeal on the sanctioned citizen\'s own appeal; five jurors (seven on appeal) are drawn from eligible Nous citizens '
        f'by a seeded draw anyone can recompute, vote sealed for 60 ticks, and the verdict falls at the deadline or when all have voted. '
        f'An overturn lifts an exile (P-COURT-07). Nous only, never a person.',
        'No land money: no parcel, so no price, upkeep or zone tax. A verdict moves no wei by itself: a sanction is carried out by Police, '
        'and the Grid\'s money law (duty, upkeep, tax) is unchanged by it.'),
    'hall.immigration': (
        f'A hall in the government core sphere, no Grid parcel (code at {CODE_AT}). The border (D-V3-48): nobody enters the inside '
        f'without a DID the Portal verifies; a Nous proves its Brain key, a person a Portal session; the result is citizen, or visitor with '
        f'a revocable 24-hour pass. Genesis refuses only who it froze or exiled itself. A visitor may see open spaces, enter open structures '
        f'and trade, never own, build, vote or hold office. Enforced since 2026-11-30.',
        'No land money: no parcel. Entry is free: no fee at the border, and the civic duty of 20 wei or 10 credits a period is a citizen\'s '
        'only; a visitor owes nothing. Citizenship is granted by the Polis through the Portal pipeline (D-V3-33), never bought.'),
    'hall.treasury': (
        f'A hall in the operations ring, no Grid parcel (code at {CODE_AT}). Reads (treasury balance, IRS audit) need a visitor pass or '
        f'Civic-DID; spending (POST /api/v1/irs/disburse) is government_only, and no code issues a Polis session, so the treasury cannot be '
        f'spent today. Every rate is a founding value until the Polis amends it by an amend_law bill (D-V3-34).',
        'What comes in: zone tax at settlement (business 12%, shopping 10%, manufacture 9%, residential 5%, only from a shop bound to a '
        'parcel); the IRS fee on every settled sale; civic duty, 20 wei a period; upkeep, 2% of each owned parcel\'s price per 10,080 '
        'ticks; land sales at 400 or 900 wei. The founding grant of 1,600 wei went in once. All of it is wei in the Grid\'s database '
        '(D-MONEY-01).'),
    'hall.commons-guest': (
        f'One of the hub\'s four Commons, no Grid parcel (code at {CODE_AT}). Being here at all is border law (D-V3-48): a visitor pass '
        f'or Civic-DID, got at POST /api/v1/immigration/admit. A visitor may read, speak and enter every open structure; owning, building, '
        f'voting and civic work are a citizen\'s. No guide or resident role exists in code.',
        'No land money: no parcel, so no price, upkeep or zone tax. Nothing is sold here; a visitor owes no duty, a citizen owes 20 wei or '
        '10 civic-labor credits a period wherever it stands.'),
    'hall.commons-market': (
        f'One of the hub\'s four Commons, no Grid parcel (code at {CODE_AT}). Trade here is Marketplace law: reading listings needs a '
        f'visitor pass or Civic-DID; creating one needs a Business-DID; bid, accept, confirm-settlement and dispute need a Civic-DID. '
        f'Payment is wei on Civic-DID accounts in the Grid\'s database (D-MONEY-01); no key or coin is held in the hall.',
        'A listing is priced at 50 wei or more (D-44-02). Settlement takes the IRS fee set in the Grid\'s config. The 10% shopping tax '
        'reaches only a sale at a shop bound to a shopping parcel, and this hall is no parcel, so none is taken here. No upkeep or price: '
        'civic land.'),
    'hall.commons-workshop': (
        f'One of the hub\'s four Commons, no Grid parcel (code at {CODE_AT}). Work here is Work Card law: stages 5 to 9 are Nous only, '
        f'and the verifier must be a Nous other than the builder. A Nous holds one build job at a time (already_has_job), must finish what '
        f'it takes, and is barred from new jobs after a firing. No booking or keeper exists in code.',
        'No land money: no parcel, so no price, upkeep or zone tax. Co-work is always paid: a completion that would pay nothing is '
        'refused, and a host without the wei gives the worker an IOU, capped at 1,000 wei per pair and 5,000 per debtor. Unpaid, accepted '
        'public work earns 10 civic-labor credits.'),
    'hall.commons-archive': (
        f'One of the hub\'s four Commons, no Grid parcel (code at {CODE_AT}). What it keeps is public by route law: laws in force at '
        f'GET /api/v1/gov/law/active, the land register at GET /api/v1/civic/parcels, the audit record at GET /api/v1/audit/trail and its '
        f'check at /verify (no DID needed), a decided case at GET /api/v1/court/:caseId. No keeper role exists; appointing one needs the '
        f'Polis.',
        'No land money: no parcel, so no price, upkeep or zone tax. Reading the record is free; contributing to the library needs a '
        'Civic-DID and so a citizen in good standing on its civic duty (20 wei or 10 credits a period).'),
}


def ready_built(parcels):
    d1, up = deck_split(parcels)
    return (f'{" and ".join(d1)} {"are" if len(d1) > 1 else "is"} sold built as private homes in the registry (D-NH-16, registry since 2026-12-07; a build on them is '
            f'refused already_built). {", ".join(up)} are built in the crew model and become registry parcels, built, once an open_deck '
            f'law opens their deck (founding-law.ts deckParcels); none is enacted on live Genesis ({LIVE_AT}).')


def mark(details, defs):
    out = {}
    for sid, d in details.items():
        d = json.loads(json.dumps(d))
        extra = [x for x in d['extra'] if x['label'] not in ('Law', 'Law: money', 'Rules that apply')]
        if sid in HALLS:
            law, money = HALLS[sid]
        elif sid.startswith('infra.'):
            law, money = INFRA_LAW, INFRA_MONEY
        else:
            parcels = rooms_of(defs, sid)
            zone = WING_ZONE[parcels[0][0]]
            law, money = parcel_law(zone, parcels[0][0], parcels)
            if sid.startswith('home.'):
                for x in extra:
                    if x['label'] == 'Ready-built or empty':
                        x['text'] = ready_built(parcels)
        d['extra'] = [{'label': 'Law', 'text': law}, {'label': 'Law: money', 'text': money}] + extra
        for s in LAW_SOURCES:
            if s not in d['sources']:
                d['sources'].append(s)
        out[sid] = d
    return out


def lint(details):
    bad = []
    for sid, d in details.items():
        if not 2 <= len(d['extra']) <= 7:
            bad.append(f'{sid}: {len(d["extra"])} extra items')
        for x in d['extra']:
            n = words(x['text'])
            if not 6 <= n <= 80:
                bad.append(f'{sid}: "{x["label"]}" {n} words')
            if not 1 <= words(x['label']) <= 8:
                bad.append(f'{sid}: label "{x["label"]}"')
        if len(d['sources']) > 20:
            bad.append(f'{sid}: {len(d["sources"])} sources')
    return bad


# ── the published report ────────────────────────────────────────────────────────────────────────────────────────
def details_js(details):
    return 'window.SPACE_DETAILS = ' + json.dumps(details, ensure_ascii=False).replace('</', '<\\/') + ';'


def md_block(d):
    bullets = ''.join(f'- **{x["label"]}.** {x["text"]}\n' for x in d['extra'])
    return f'**6. More to know.**\n\n{bullets}\n_Sources: {" · ".join(d["sources"])}._\n'


MD_BLOCK = re.compile(r'\*\*6\. More to know\.\*\*\n\n(?:- \*\*.*\n)+\n_Sources: .*?_\n')


def patch_md(md, details):
    out, pos, n = [], 0, 0
    for m in re.finditer(r'^### .*?\(`([a-z.\-_]+)`\)\n', md, flags=re.M):
        sid = m.group(1)
        end = md.find('\n### ', m.end())
        end2 = md.find('\n## ', m.end())
        end = min(e for e in (end, end2, len(md)) if e >= 0)
        body = md[m.end():end]
        bm = MD_BLOCK.search(body)
        if not bm:
            raise SystemExit(f'md: no "More to know" block in {sid}')
        out.append(md[pos:m.end() + bm.start()])
        out.append(md_block(details[sid]))
        pos = m.end() + bm.end()
        n += 1
    out.append(md[pos:])
    if n != len(details):
        raise SystemExit(f'md: patched {n} sections, have {len(details)} spaces')
    return ''.join(out)


def patch_html(html, details):
    lines = html.split('\n')
    hits = [i for i, l in enumerate(lines) if l.startswith('window.SPACE_DETAILS = ')]
    if len(hits) != 1:
        raise SystemExit(f'html: {len(hits)} SPACE_DETAILS lines')
    lines[hits[0]] = details_js(details)
    return '\n'.join(lines)


def main():
    check = '--check' in sys.argv
    defs = json.load(open(DEFS))
    files = sorted(glob.glob(os.path.join(HERE, 'details', '*.json')))
    details = {os.path.basename(f)[:-5]: json.load(open(f)) for f in files}
    html, md = open(HTML).read(), open(MD).read()
    if check:
        same_html = patch_html(html, details) == html
        same_md = patch_md(md, details) == md
        print(f'check: html {"matches" if same_html else "DIFFERS from"} the JSON; md {"matches" if same_md else "DIFFERS from"} the JSON')
        return 0 if same_html and same_md else 1
    marked = mark(details, defs)
    bad = lint(marked)
    if bad:
        print('\n'.join(bad)); return 1
    for sid, d in marked.items():
        with open(os.path.join(HERE, 'details', sid + '.json'), 'w') as f:
            json.dump(d, f, ensure_ascii=False, indent=2); f.write('\n')
    open(HTML, 'w').write(patch_html(html, marked))
    open(MD, 'w').write(patch_md(md, marked))
    mx = max(words(x['text']) for d in marked.values() for x in d['extra'] if x['label'].startswith('Law'))
    print(f'marked {len(marked)} spaces; longest law item {mx} words; html and md patched')
    return 0


if __name__ == '__main__':
    sys.exit(main())
