"""Read-only P-AWORK-01 audit. Supply a private Brain ledger and a JSON array of
raw receipts independently exported from the production Grid for the same Nous.
No action dispatch, model calls or writes. Exit 1 means incomplete, 2 invalid.
"""
import argparse
import hashlib
import json
import re
import sqlite3
import struct
from pathlib import Path

H, D = 'habitual', 'deliberate'
SPEC = ('mass_kg massIn_kg massOut_kg energyIn_J energyOut_J load_N yield_N '
        'dissipated_W radiated_W generation_W consumption_W altitude_km').split()
WEIGHTS = dict(goal_fit=35, evidence=25, urgency=20, method_success=10,
               queue_age=10, resource_cost=-10)


def require(valid, message):
    if not valid:
        raise ValueError(message)


def history(rows):
    """Reconcile recorded reliability against every receipt, including prior experience."""
    trace = [{H: 5000, D: 5000}]
    for r in rows:
        w = trace[-1].copy()
        key = H if r['method'] in ('act_move', 'parcel_join', 'parcel_leave') else D
        require(r['outcome'] in ('verified_success', 'verified_failure'), 'unknown outcome')
        w[key] = ((9*w[key] + 10009)//10 if r['outcome'] == 'verified_success'
                  else 9*w[key]//10)
        trace.append(w)
    return trace


def crossing(trace, start, boot, end, old, new):
    """Find the last strict reversal, rejecting ties, success-led changes and later recrossings."""
    if trace[end][old] >= trace[end][new]:
        return None
    for i in reversed(range(start, end)):
        prior, after = trace[i:i+2]
        if prior[old] >= prior[new]:
            if (i < boot and prior[old] > prior[new] == after[new] > after[old]):
                return i
            break
    return None


def verify_receipt(r, raw, plan, grant, kind):
    require(raw['civic_did'] == plan['civic'] and raw['grid_name'] == plan['grid']
            and plan['issued_tick'] <= r['tick'] and r['plan_id'] == r['receipt_id']
            and r['goal_id'] == grant['goal_id'] and r['goal_revision'] == grant['goal_revision'],
            'receipt scope mismatch')
    if kind == 'physics':
        spec = struct.pack('>12d', *(grant['spec'][k] or 0 for k in SPEC))
        ok = raw['ok']
        require(raw['comparison_cas_version'] == 1 and r['method'] == 'physics_check'
                and raw['checked_lifetime_tick'] == r['tick'] and raw['env'] == grant['env']
                and raw['spec_sha256'] == hashlib.sha256(spec).hexdigest()
                and raw['environment_sha256'] == grant['expected_environment_sha256']
                and isinstance(raw['violations'], list) and ok is (not raw['violations'])
                and len(set(raw['violations'])) == len(raw['violations'])
                and set(raw['violations']) <= {'dimensional', 'mass', 'energy', 'structural',
                                               'thermal', 'power', 'orbital'},
                'physics receipt mismatch')
    else:
        tick = raw['executed_lifetime_tick']
        by = grant['arrive_by_lifetime_tick']
        require(raw['movement_cas_version'] == 1 and raw['action'] == r['method'] == 'act_move'
                and raw['target'] == grant['target'] and raw['cost_wei'] == '0'
                and raw['projection_sha256'] == grant['expected_projection_sha256']
                and raw['travel_budget_ticks'] == plan['travel_ticks'] and tick == r['tick']
                and by >= plan['issued_tick'] + max(1, plan['travel_ticks']),
                'movement receipt mismatch')
        if raw['status'] == 'completed':
            require(re.fullmatch('[0-9a-f]{64}', raw['audit_event_hash']), 'missing movement audit')
            ok = tick <= by
        else:
            require(raw['status'] == 'failed' and raw['failure_reason'] == 'destination_full',
                    'unverified movement failure')
            ok = False
    require(r['outcome'] == ('verified_success' if ok else 'verified_failure'), 'outcome mismatch')


def validate_choice(x, weights, pair):
    sides = {a['strategy']: a for a in x['assessments'] if a['blocked'] is None}
    a, b = sides[H], sides[D]
    require(x['decision_basis'] == 'strategy_reliability' and not x['reserved_turn']
            and (a['method'], b['method']) == ('act_move', 'physics_check')
            and (a['id'], b['id']) == pair
            and {x['chosen'], x['strongest_alternative']} == set(pair)
            and all(a[k] == b[k] for k in ('goal_id', 'goal_revision', 'eligible_wait', 'raw_signals'))
            and len(a['raw_signals']) == 1 and a['raw_signals'][0]['precision'] > 0
            and all(a['components'][k] == b['components'][k]
                    for k in ('goal_fit', 'urgency', 'queue_age', 'resource_cost')),
            'unmatched choice')
    for side in (a, b):
        c = side['components']
        require(c['evidence_known'] and side['strategy_reliability'] == weights[side['strategy']]
                and side['score'] == sum(c[k]*v for k, v in WEIGHTS.items()), 'score mismatch')
    winner, loser = (a, b) if a['id'] == x['chosen'] else (b, a)
    require(winner['strategy_reliability'] > loser['strategy_reliability'], 'no reliability lead')
    return winner['strategy'], {H: a['score'], D: b['score']}


def audit(db, policy_id, receipts):
    raw = {r['operation_key']: r for r in receipts}
    require(len(raw) == len(receipts), 'duplicate Grid receipt')
    rounds = list(db.execute('SELECT * FROM workshop_rounds WHERE policy_id=? ORDER BY round_no',
                             (policy_id,)))
    require(len({r['did'] for r in rounds}) == 1, 'missing or ambiguous policy')
    did = rounds[0]['did']
    policy = db.execute('SELECT * FROM workshop_policy WHERE policy_id=? AND did=?',
                        (policy_id, did)).fetchone()
    require(policy and len(rounds) == policy['spent'] <= policy['cap']
            and policy['grid'] == 'genesis', 'unauthorized rounds')

    def ledger(table):
        return db.execute(f'SELECT * FROM {table} WHERE did=? ORDER BY rowid', (did,))

    rows = list(ledger('activity_comparison_receipts'))
    trace = history(rows)
    boots = {}
    for b in ledger('workshop_boots'):
        n = b['receipt_count']
        require(0 <= n <= len(rows) and json.loads(b['strategies_json']) == trace[n],
                'boot reliability mismatch')
        boots[b['boot_id']] = n

    positions = {r['receipt_id']: i for i, r in enumerate(rows)}
    pairs = {}
    for number, rnd in enumerate(rounds, 1):
        require(rnd['round_no'] == number, 'round sequence mismatch')
        pair = ('movement:'+rnd['movement_id'], 'physics:'+rnd['physics_id'])
        blueprint = json.loads(rnd['blueprint_json'])
        require(rnd['boot_id'] in boots and all(blueprint[k] for k in ('title', 'layout', 'purpose')),
                'missing autonomous source')
        for key in pair:
            kind, uid = key.split(':')
            p = db.execute(f'SELECT * FROM activity_{kind}_plans WHERE did=? AND plan_id=?',
                           (did, uid)).fetchone()
            g = json.loads(rnd[kind+'_json'])
            require(key not in pairs and p and g == json.loads(p['grant_json'])
                    and g['did'] == did and g['plan_id'] == uid
                    and p['endpoint'] == policy['endpoint'] and p['civic'] == policy['civic']
                    and g['policy_revision'] == policy['revision'] and p['grid'] == policy['grid']
                    and g['goal_id'] == policy['goal'] and g['goal_revision'] == policy['goal_revision']
                    and g['task_id'] == policy['task'], 'unlinked plan or missing Grid receipt')
            if kind == 'physics':
                require(blueprint['spec'] == g['spec'] and g['env'] == 'Earth-orbit'
                        and g['public_spec'] is True, 'design mismatch')
            else:
                require(blueprint['target'] == g['target'] in ('market', 'workshop')
                        and 1 <= blueprint['arrival_window_ticks'] <= 64 and g['visibility_consent'] is True
                        and blueprint['arrival_window_ticks'] + p['issued_tick'] == g['arrive_by_lifetime_tick'],
                        'movement mismatch')
            pairs[key] = pair
            if key in positions:
                require(uid in raw and positions[key] >= boots[rnd['boot_id']],
                        'missing Grid receipt or receipt predates plan')
                verify_receipt(rows[positions[key]], raw[uid], p, g, kind)

    choices = {}
    for c in ledger('workshop_choices'):
        x = json.loads(c['decision_json'])
        i = c['receipt_count']
        if x['chosen'] not in pairs or positions.get(x['chosen']) != i:
            continue
        require(boots[c['boot_id']] <= i and json.loads(c['strategies_json']) == trace[i],
                'choice history mismatch')
        choices[i] = (c, x)

    switches = []
    prior = None
    for i, row in enumerate(rows):
        if i not in choices:
            prior = None   # Unattributed or manual activity breaks the evidence chain.
            continue
        c, x = choices[i]
        if x['decision_basis'] != 'strategy_reliability':
            continue
        pair = pairs[x['chosen']]
        winner, scores = validate_choice(x, trace[i], pair)
        require(all(a['goal_id'] == policy['goal'] and a['goal_revision'] == policy['goal_revision']
                    for a in x['assessments'] if a['id'] in pair), 'choice scope mismatch')
        require(positions.get(x['strongest_alternative'], len(rows)) > i, 'execution order mismatch')
        boot = boots[c['boot_id']]
        if prior and prior[1] != winner:
            start, old, previous = prior
            failure = crossing(trace, start, boot, i, old, winner)
            if failure is not None and previous['boot_id'] != c['boot_id']:
                require(rows[failure]['tick'] < row['tick'], 'non-increasing execution time')
                switches.append(dict(previous_tick=previous['tick'], prior_strategy=old,
                    failed_grid_tick=rows[failure]['tick'], before=trace[failure], after=trace[failure+1],
                    restart_receipts=boot, restored=trace[boot], decision_tick=c['tick'],
                    reliability=trace[i], scores=scores, winner=winner,
                    opposing_score=scores[winner] < scores[old], executed_grid_tick=row['tick']))
        prior = (i, winner, c)
    return dict(verified_autonomous_receipts=len(positions.keys() & pairs.keys()),
                committed_executions=len(choices), switches=switches)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('ledger', type=Path)
    parser.add_argument('grid', type=Path)
    parser.add_argument('--policy-id', required=True)
    parser.add_argument('--require-overrides', action='store_true')
    args = parser.parse_args()
    try:
        with sqlite3.connect(args.ledger.resolve().as_uri() + '?mode=ro', uri=True) as db:
            db.row_factory = sqlite3.Row
            db.execute('BEGIN')
            result = audit(db, args.policy_id, json.loads(args.grid.read_text()))
        winners = {x['winner'] for x in result['switches']
                   if x['opposing_score'] or not args.require_overrides}
        result['verified'] = winners == {H, D}
        print(json.dumps(result, indent=2))
        return 0 if result['verified'] else 1
    except (sqlite3.Error, OSError, KeyError, TypeError, IndexError, ValueError, OverflowError, struct.error) as e:
        print(json.dumps(dict(verified=False, error=str(e) if type(e) == ValueError else type(e).__name__)))
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
