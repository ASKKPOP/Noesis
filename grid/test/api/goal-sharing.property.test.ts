import {randomUUID} from 'node:crypto';
import Fastify from 'fastify';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { registerGoalSharingRoute } from '../../src/api/routes/goal-sharing.js';
import type { GridServices } from '../../src/api/server.js';
import { ParcelRegistry } from '../../src/civic/parcel-registry.js';
import { foundingStructureOf } from '../../src/civic/founding-law.js';
import { canReadBrief, emptyMeeting, emptyWorkspace, encounterAllows, GRID_DAY_TICKS, meetingChange,
    parseSharingCommand, workChange, type Meeting, type Member, type Workspace, type WorkCommand } from '../../src/goal-sharing/logic.js';

const iris = 'did:civic:noesis:iris';
const peer = 'did:civic:noesis:peer';
const stranger = 'did:civic:noesis:stranger';
const work = 'a0000000-0000-0000-0000-000000000001';
const share = 'a0000000-0000-0000-0000-000000000002';
const meeting = 'a0000000-0000-0000-0000-000000000003';
const seed = Number(process.env.FC_SEED ?? '1729');
const options = { seed, numRuns: 10000 };
const base = { work_id: work, card_version: 1 };
const brief = { share_ref: share, goal_revision: 1, milestone: 'review exact route', constraints: ['stay on route'], allowed_evidence: ['arrival receipt'] };

function fixture() {
    const parcels = new ParcelRegistry('genesis');
    const [parcel] = parcels.seedZone({ zoneId: 'business', count: 1, priceWei: 900, ring: 2 });
    parcels.upsert({ ...parcel!, structure: foundingStructureOf(parcel!.id) });
    const leases = new Map([iris, peer].map(civic_did => [civic_did, {
        civic_did, receipt_id: civic_did + '-private-visit', lease_epoch: 1, expires_at_ms: Date.now() + 60_000,
        sharing_active: 1, avatar: 2,
    }]));
    const frozen = new Set<string>();
    const encounters = new Map<string, Meeting>();
    const rosters = new Map<string, Workspace>();
    const receipts = new Map<string,{command_hash:string;result_json:string}>();
    const card = { owner_civic_did: iris, version: 1, stage: 'plan' };
    let waiting = Promise.resolve();
    let tick = 10;
    const sqlTrace: { query: string; args: unknown[] }[] = [];
    const sql = async (query: string, args: unknown[]) => {
        sqlTrace.push({ query, args });
        if (query.includes('FROM civic_did_registry')) {
            const did = String(args[1]);
            return [[{ civic_did: did, status: 'active', frozen: frozen.has(did) ? 1 : 0, existence_did: 'did:noesis:nous:fixture' }]];
        }
        if (query.includes('FROM pilot_room_visits')) {
            const lease = leases.get(String(args[1]));
            return [lease ? [{ ...lease }] : []];
        }
        if (query.includes('FROM works')) return [[...(args[0] === 'genesis' && args[1] === work ? [{...card}] : [])]];
        if (query.includes('FROM goal_sharing_receipts') || query.startsWith('INSERT INTO goal_sharing_receipts')) {
            const key=JSON.stringify(args.slice(0,3));
            if(query.startsWith('INSERT')){receipts.set(key,{command_hash:String(args[3]),result_json:String(args[4])});return [{affectedRows:1}];}
            return [receipts.has(key)?[receipts.get(key)]:[]];
        }
        if (query.includes('FROM goal_encounters') || query.startsWith('INSERT INTO goal_encounters')) {
            const key = JSON.stringify(args.slice(0, 3));
            if (query.startsWith('INSERT')) { encounters.set(key, JSON.parse(String(args[3]))); return [{affectedRows: 1}]; }
            const row = encounters.get(key);
            return [row ? [{state_json: JSON.stringify(row)}] : []];
        }
        if (query.includes('FROM goal_work_sharing') || query.startsWith('INSERT INTO goal_work_sharing')) {
            const key = JSON.stringify(args.slice(0, 2));
            if (query.startsWith('INSERT')) { rosters.set(key, JSON.parse(String(args[2]))); return [{affectedRows: 1}]; }
            const row = rosters.get(key);
            return [row ? [{state_json: JSON.stringify(row)}] : []];
        }
        throw new Error('unexpected query');
    };
    const services = {
        gridName: 'genesis', parcels: { registry: parcels }, lifetimeTick: () => tick, goalSharingEnabled: true,
        pool: { getConnection: async () => {
            const prior = waiting;
            let unlock = () => {};
            waiting = new Promise<void>(resolve => {unlock = resolve;});
            await prior;
            return { execute: sql, beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: unlock };
        } },
    } as unknown as GridServices;
    const app = Fastify();
    app.addHook('onRequest', async req => {
        const did = req.headers['x-test-caller'];
        if (typeof did === 'string') req.didContext = { tier: 'civic_member', did };
    });
    registerGoalSharingRoute(app, services);
    return { app, services, card, leases, frozen, encounters, rosters, sqlTrace,
        advance: (next: number) => { tick = next; },
        post: (caller: string, payload: object) => app.inject({ method: 'POST', url: '/api/v1/civic/goal-sharing',
            headers: caller ? {'x-test-caller': caller} : {}, payload }) };
}

describe('Class A/B Stage 3 Goal sharing', () => {
    it('P-GOALSHARE-01: generated exact receipt and expiry sequences', () => {
        console.log('P-GOALSHARE-01 seed=%d cases=%d', seed, options.numRuns);
        fc.assert(fc.property(fc.array(fc.record({
            action: fc.constantFrom('meeting_offer','meeting_confirm','meeting_withdraw','meeting_block','meeting_unblock'),
            fromPeer: fc.boolean(), stale: fc.boolean(), bothActive: fc.boolean(), hasVisit: fc.boolean(),
            visit: fc.nat(4), exactId: fc.boolean(), tick: fc.nat(4000),
        }), { minLength: 1, maxLength: 80 }), commands => {
            let row = emptyMeeting();
            for (const cmd of commands) {
                const actor = cmd.fromPeer ? peer : iris;
                const other = cmd.fromPeer ? iris : peer;
                const visit = cmd.hasVisit ? ['left-' + cmd.visit, 'right-' + cmd.visit] as const : null;
                const prior = row;
                const next = meetingChange(row, cmd.action, actor, other, cmd.stale ? row.version + 1 : row.version,
                    cmd.tick, cmd.bothActive, visit, cmd.exactId ? row.id : 'wrong', meeting);
                if (cmd.stale) expect(next).toBeNull();
                if (next) {
                    expect(next.version).toBe(prior.version+1);
                    if (cmd.action === 'meeting_confirm') {
                        expect(prior.state).toBe('offered');
                        expect(prior.offeredBy).toBe(other);
                        expect(prior.visit).toEqual(visit);
                        expect(cmd.bothActive && cmd.exactId).toBe(true);
                        expect(encounterAllows(next, cmd.tick, true)).toBe(true);
                        expect(encounterAllows(next, cmd.tick + GRID_DAY_TICKS, true)).toBe(false);
                    }
                    row = next;
                }
                if (row.blockedBy.length || row.state !== 'confirmed' || !cmd.bothActive) expect(encounterAllows(row, cmd.tick, cmd.bothActive)).toBe(false);
            }
        }), options);
    });

    it('P-GOALSHARE-02: generated current role, version, block, closure and identity access matrix', () => {
        console.log('P-GOALSHARE-02 seed=%d cases=%d', seed, options.numRuns);
        // Regression from the negative mutation (seed 1729, 285th generated case):
        // a stranger omitted from the roster must fail even with every other guard true.
        expect(canReadBrief({ ...emptyWorkspace(), version: 5, members: { [peer]: 'invited' },
            brief: { ...brief, card_version: 1 } }, stranger, {card_version:1,version:5},
            {owner:iris,cardVersion:1,open:true,actorActive:true,peerActive:true,blocked:false})).toBe(false);

        fc.assert(fc.property(fc.record({ role: fc.constantFrom<Member>('invited','accepted','active','left'),
            viewer: fc.constantFrom(iris,peer,stranger), active: fc.boolean(), otherActive: fc.boolean(), open: fc.boolean(),
            blocked: fc.boolean(), cardCurrent: fc.boolean(), grantCurrent: fc.boolean(), linked: fc.boolean(), linkCurrent: fc.boolean() }), x => {
            const row = { ...emptyWorkspace(), version: 5, members: { [peer]: x.role },
                brief: x.linked ? { ...brief, card_version: x.linkCurrent ? 1 : 2 } : null };
            const access = { owner: iris, cardVersion: 1, open: x.open, actorActive: x.active, peerActive: x.otherActive, blocked: x.blocked };
            const result = canReadBrief(row, x.viewer, {card_version:x.cardCurrent ? 1 : 2,version:x.grantCurrent ? 5 : 6}, access);
            const expected = x.active && x.open && x.linked && x.cardCurrent && x.grantCurrent && x.linkCurrent &&
                (x.viewer === iris || (x.viewer === peer && x.role === 'active' && x.otherActive && !x.blocked));
            expect(result).toBe(expected);
        }), options);
    });

    it('P-GOALSHARE-03: generated invitation, acceptance, activation, departure and linkage sequences', () => {
        console.log('P-GOALSHARE-03 seed=%d cases=%d', seed, options.numRuns);
        fc.assert(fc.property(fc.array(fc.record({
            action: fc.constantFrom('work_invite','work_accept','work_activate','work_remove','work_leave','work_link','work_unlink'),
            caller: fc.constantFrom(iris,peer,stranger), stale: fc.boolean(), open: fc.boolean(), active: fc.boolean(),
        }), { minLength: 1, maxLength: 70 }), commands => {
            let row = emptyWorkspace();
            for (const cmd of commands) {
                const version = row.version + (cmd.stale ? 1 : 0);
                const parsed = parseSharingCommand({ ...base, action: cmd.action, version,
                    ...(['work_invite','work_activate','work_remove'].includes(cmd.action) ? { peer } : {}),
                    ...(cmd.action === 'work_link' ? { brief } : {}) }) as WorkCommand;
                expect(parsed).not.toBeNull();
                const prior = structuredClone(row);
                const next = workChange(row, cmd.caller, parsed, {owner:iris, cardVersion:1, open:cmd.open,
                    actorActive:cmd.active, peerActive:true, blocked:false});
                if (cmd.stale || !cmd.active || cmd.caller === stranger) expect(next).toBeNull();
                expect(row).toEqual(prior);
                if (next) {
                    expect(next.version).toBe(row.version+1);
                    if (cmd.action === 'work_activate') expect(row.members[peer]).toBe('accepted');
                    if (cmd.action === 'work_accept') {expect(cmd.caller).toBe(peer); expect(row.members[peer]).toBe('invited');}
                    if (cmd.action === 'work_link' || cmd.action === 'work_unlink') expect(cmd.caller).toBe(iris);
                    row = next;
                }
            }
        }), options);
        fc.assert(fc.property(fc.string(), val => {
            expect(parseSharingCommand({...base,action:'work_link',version:0,brief:{...brief,raw_memory:val}})).toBeNull();
        }), options);
    });

    it('P-GOALSHARERUNTIME-03 prospective operation receipts are atomic, scoped and immutable in the real handler',async()=>{
        const f=fixture();
        const key='a0000000-0000-0000-0000-000000000009';
        const command={action:'meeting_offer',peer,version:0};
        const envelope={sharing_version:1,operation_key:key,command};
        try{
            expect((await f.post(iris,command)).statusCode).toBe(400);
            const first=await f.post(iris,envelope);
            expect(first.statusCode,first.body).toBe(200);
            const receiptLookup = f.sqlTrace.findIndex(({query}) => query.includes('FROM goal_sharing_receipts'));
            expect(f.sqlTrace.slice(0,receiptLookup).filter(({query}) => query.includes('FROM civic_did_registry')).map(({args}) => args[1])).toEqual([iris,peer]);
            expect((await f.post(iris,envelope)).json()).toEqual(first.json());
            expect((await f.post(iris,{...envelope,command:{...command,version:1}})).statusCode).toBe(409);
            expect((await f.post(iris,{action:'operation_status',operation_key:key})).json()).toEqual(first.json());
            expect((await f.post(stranger,{action:'operation_status',operation_key:key})).statusCode).toBe(404);
            expect((await f.post(iris,{action:'meeting_status',peer})).json().version).toBe(1);
        }finally{await f.app.close();}
    });
    it('P-GOALSHARE-01/02/03: actual HTTP handlers use verified pilot visits, private storage and current card revision', async () => {
        const f = fixture();
        const send = (who: string, cmd: {action:string;[key:string]:unknown}) => f.post(who, ['meeting_status','work_status','work_read','operation_status'].includes(cmd.action)?cmd:{sharing_version:1,operation_key:randomUUID(),command:cmd});
        const workSend = (who: string, action: string, version?: number, extra: object = {}) =>
            send(who, {...base, card_version:f.card.version, action, ...(version !== undefined ? {version} : {}), ...extra});
        try {
            f.services.goalSharingEnabled = false;
            expect((await send(iris,{action:'meeting_status',peer})).statusCode).toBe(503);
            f.services.goalSharingEnabled = true;
            expect((await send('',{action:'meeting_status',peer})).statusCode).toBe(401);
            expect((await send(iris,{action:'meeting_offer',peer:stranger,version:0})).statusCode).toBe(409);
            const offered = await send(iris,{action:'meeting_offer',peer,version:0});
            expect(offered.statusCode,offered.body).toBe(200);
            const id = offered.json().receipt.result.id;
            expect(offered.body).not.toContain('private-visit');
            expect((await send(iris,{action:'meeting_confirm',peer,version:1,id})).statusCode).toBe(409);
            f.leases.get(peer)!.sharing_active=0;
            expect((await send(peer,{action:'meeting_confirm',peer:iris,version:1,id})).statusCode).toBe(409);
            f.leases.get(peer)!.sharing_active=1;
            expect((await send(peer,{action:'meeting_confirm',peer:iris,version:1,id})).json().receipt.result.state).toBe('confirmed');
            f.advance(10+GRID_DAY_TICKS);
            expect((await send(iris,{action:'meeting_status',peer})).json().state).toBe('expired');
            expect((await send(iris,{action:'meeting_offer',peer,version:2})).statusCode).toBe(409);
            f.leases.get(peer)!.receipt_id='new-arrival';
            expect((await send(iris,{action:'meeting_offer',peer,version:2})).statusCode).toBe(200);
            expect((await workSend(stranger,'work_status')).statusCode).toBe(403);
            expect((await workSend(iris,'work_link',0,{brief})).statusCode).toBe(200);
            expect((await workSend(iris,'work_unlink_exact',1,{share_ref:meeting,goal_revision:1})).statusCode).toBe(409);
            expect((await workSend(peer,'work_read',1)).statusCode).toBe(403);
            expect((await workSend(iris,'work_invite',1,{peer})).statusCode).toBe(200);
            expect((await workSend(peer,'work_read',2)).statusCode).toBe(403);
            expect((await workSend(peer,'work_accept',2)).statusCode).toBe(200);
            expect((await workSend(peer,'work_read',3)).statusCode).toBe(403);
            expect((await workSend(iris,'work_activate',3,{peer})).statusCode).toBe(200);
            const read = await workSend(peer,'work_read',4);
            expect(read.statusCode,read.body).toBe(200);
            expect(read.headers['cache-control']).toBe('no-store');
            expect(read.json().brief).toEqual({milestone:brief.milestone,constraints:brief.constraints,allowed_evidence:brief.allowed_evidence});
            expect(read.body).not.toContain(share);
            expect(read.json().members).toBeUndefined();
            f.services.gridName='other-grid';
            expect((await workSend(peer,'work_read',4)).statusCode).toBe(404);
            f.services.gridName='genesis';
            expect((await workSend(iris,'work_remove',4,{peer})).statusCode).toBe(200);
            expect((await workSend(peer,'work_read',5)).statusCode).toBe(403);
            expect((await workSend(peer,'work_read',4)).statusCode).toBe(403);
            expect((await workSend(iris,'work_invite',5,{peer})).statusCode).toBe(200);
            expect((await workSend(peer,'work_accept',6)).statusCode).toBe(200);
            expect((await workSend(iris,'work_activate',7,{peer})).statusCode).toBe(200);
            expect((await send(peer,{action:'meeting_block',peer:iris,version:3})).statusCode).toBe(200);
            expect((await workSend(peer,'work_read',8)).statusCode).toBe(403);
            expect((await send(iris,{action:'meeting_unblock',peer,version:4})).statusCode).toBe(409);
            expect((await send(peer,{action:'meeting_unblock',peer:iris,version:4})).statusCode).toBe(200);
            expect((await workSend(peer,'work_read',8)).statusCode).toBe(200);
            f.frozen.add(iris);
            expect((await workSend(peer,'work_read',8)).statusCode).toBe(403);
            f.frozen.clear();
            f.card.version=2;
            expect((await workSend(peer,'work_read',8)).statusCode).toBe(403);
            expect((await workSend(iris,'work_link',8,{brief})).statusCode).toBe(200);
            f.card.stage='done';
            expect((await workSend(peer,'work_read',9)).statusCode).toBe(403);
            expect((await workSend(iris,'work_unlink_exact',9,{share_ref:share,goal_revision:1})).statusCode).toBe(200);
            expect([...f.rosters.values()][0]?.brief).toBeNull();
            expect(f.card).toEqual({owner_civic_did:iris,version:2,stage:'done'});
        } finally { await f.app.close(); }
    });
});
