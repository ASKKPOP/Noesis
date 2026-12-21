/**
 * Phase 49 Communities v3 — found, join, post, dissolve.
 *
 * P-COMM-04 & P-COMM-05: `found` (when `chargeLedger` is enabled) and `join` execute their
 * `nous_accounts` → `civic_treasury` wei movements AND community/membership persistence inside
 * one serialized MySQL transaction (`FOR UPDATE` + `debitAccountOnConn` + `creditTreasuryWeiOnConn`
 * + `INSERT` + `commit()`), emitting `community.founded` / `community.joined` strictly AFTER commit.
 * Raw DIDs/charter live in the tables; the audit chain carries only hashes.
 */
import { randomUUID, createHash } from 'node:crypto';
import type { Pool, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { AuditChain } from '../audit/chain.js';
import { appendCommunityFounded } from '../audit/append-community-founded.js';
import { appendCommunityJoined } from '../audit/append-community-joined.js';
import { appendCommunityPosted } from '../audit/append-community-posted.js';
import { appendCommunityDissolved } from '../audit/append-community-dissolved.js';
import { creditTreasuryWeiOnConn, debitAccountOnConn } from '../economy/wei-ops.js';
import type { Charter, MembershipCriteria } from './types.js';
import { NOUS_EXISTENCE_DID_RE } from '../util/id-patterns.js';

const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');

export interface CommunityRow {
    community_id: string;
    founder_civic_did: string;
    name: string;
    charter_json: string;
    charter_hash: string;
    status: string;
    founded_tick: number;
}

export type CommunityJoinResult =
    | { readonly ok: true; readonly status: 'joined'; readonly community_id: string }
    | { readonly ok: true; readonly status: 'pending'; readonly clause: 'approval_required' }
    | { readonly ok: false; readonly code: 404; readonly error: 'unknown_community' }
    | { readonly ok: false; readonly code: 409; readonly error: 'community_dissolved' | 'already_member' | 'community_not_open' }
    | { readonly ok: false; readonly code: 402; readonly error: 'insufficient_wei'; readonly clause: 'bios_fee'; readonly required: number }
    | { readonly ok: false; readonly code: 400; readonly error: string };

/**
 * Per-Pool async mutex so concurrent in-process `found` / `join` / `dissolve` calls never
 * interleave transactions on single-connection fake test pools (`makeAccountsPool`) or race
 * in-process before acquiring MySQL row locks.
 */
const communityPoolLocks = new WeakMap<object, Promise<void>>();

async function withCommunityPoolLock<T>(pool: Pool, fn: () => Promise<T>): Promise<T> {
    const prev = communityPoolLocks.get(pool) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const tail = prev.then(() => gate);
    communityPoolLocks.set(pool, tail);
    await prev;
    try {
        return await fn();
    } finally {
        release();
        if (communityPoolLocks.get(pool) === tail) {
            communityPoolLocks.delete(pool);
        }
    }
}

export class CommunityStore {
    constructor(private readonly pool: Pool, private readonly audit: AuditChain) {}

    /**
     * COMM-01 & P-COMM-04 — found a community + seat the founder + emit `community.founded`.
     * When `chargeLedger: true` and `weiPaid > 0`, the founder account debit (`FOR UPDATE`) and
     * civic treasury credit execute inside the SAME transaction as the `communities` and
     * `community_members` inserts, so a failed debit or mid-tx DB error rolls back completely
     * with zero unpaid `'active'` visibility and zero premature `community.founded` / `community.dissolved` events.
     */
    async found(p: {
        gridName: string;
        founderDid: string;
        name: string;
        purpose: string;
        charter: Charter;
        weiPaid: number;
        tick: number;
        chargeLedger?: boolean;
    }): Promise<string> {
        return withCommunityPoolLock(this.pool, async () => {
            const communityId = randomUUID();
            const charterJson = JSON.stringify(p.charter);
            const charterHash = sha256Hex(charterJson);
            const conn = await this.pool.getConnection();
            try {
                await conn.beginTransaction();
                if (p.chargeLedger && p.weiPaid > 0) {
                    const amountWei = BigInt(p.weiPaid);
                    await debitAccountOnConn(conn, {
                        gridName: p.gridName,
                        civicDid: p.founderDid,
                        amountWei,
                        currentTick: p.tick,
                    });
                    await creditTreasuryWeiOnConn(conn, {
                        gridName: p.gridName,
                        amountWei,
                        currentTick: p.tick,
                    });
                }
                await conn.query(
                    `INSERT INTO communities
                       (community_id, grid_name, founder_civic_did, name, purpose, charter_json, charter_hash, wei_paid, status, founded_tick)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
                    [communityId, p.gridName, p.founderDid, p.name.slice(0, 255), p.purpose, charterJson, charterHash, p.weiPaid, p.tick],
                );
                await conn.query(
                    `INSERT INTO community_members (grid_name, community_id, member_civic_did, role, status, joined_tick)
                     VALUES (?, ?, ?, 'founder', 'active', ?)`,
                    [p.gridName, communityId, p.founderDid, p.tick],
                );
                await conn.commit();
            } catch (err) {
                try { await conn.rollback(); } catch { /* preserve original error */ }
                throw err;
            } finally {
                conn.release();
            }
            appendCommunityFounded(this.audit, {
                wei_paid: p.weiPaid,
                charter_hash: charterHash,
                community_id: communityId,
                founder_did_hash: sha256Hex(p.founderDid),
                name_hash: sha256Hex(p.name),
                tick: p.tick,
            });
            return communityId;
        });
    }

    /**
     * COMM-03 & P-COMM-05 — atomically evaluate charter membership, lock community & membership rows,
     * charge any `bios_fee` on the unified ledger, insert membership, commit, and emit `community.joined`
     * strictly post-commit (at most once per active join; never on dissolved communities or re-joins).
     */
    async join(p: {
        openOnly?: boolean;
        gridName: string;
        communityId: string;
        memberDid: string;
        tick: number;
    }): Promise<CommunityJoinResult> {
        return withCommunityPoolLock(this.pool, async () => {
            const conn = await this.pool.getConnection();
            let pendingOnly = false;
            let feeAmount = 0;
            try {
                await conn.beginTransaction();
                const [cRows] = await conn.query<(CommunityRow & RowDataPacket)[]>(
                    `SELECT community_id, founder_civic_did, name, charter_json, charter_hash, status, founded_tick
                       FROM communities WHERE grid_name = ? AND community_id = ? LIMIT 1 FOR UPDATE`,
                    [p.gridName, p.communityId],
                );
                const c = cRows[0] ?? null;
                if (!c) {
                    await conn.rollback();
                    return { ok: false, code: 404, error: 'unknown_community' };
                }
                if (c.status !== 'active') {
                    await conn.rollback();
                    return { ok: false, code: 409, error: 'community_dissolved' };
                }
                const [mRows] = await conn.query<RowDataPacket[]>(
                    `SELECT 1 FROM community_members
                      WHERE grid_name = ? AND community_id = ? AND member_civic_did = ? AND status = 'active'
                      LIMIT 1 FOR UPDATE`,
                    [p.gridName, p.communityId, p.memberDid],
                );
                if (mRows.length > 0) {
                    await conn.rollback();
                    return { ok: false, code: 409, error: 'already_member' };
                }

                const membership = (JSON.parse(c.charter_json) as { membership: MembershipCriteria }).membership;
                // P-PULSE-03. Discovery may be stale. Check the locked charter before any write.
                if (p.openOnly && membership !== 'open') {
                    await conn.rollback();
                    return { ok: false, code: 409, error: 'community_not_open' };
                }
                if (membership === 'approval_required') {
                    pendingOnly = true;
                    await conn.query(
                        `INSERT INTO community_members (grid_name, community_id, member_civic_did, role, status, joined_tick)
                         VALUES (?, ?, ?, 'member', ?, ?)
                         ON DUPLICATE KEY UPDATE status = CASE WHEN status = 'active' THEN 'active' ELSE VALUES(status) END`,
                        [p.gridName, p.communityId, p.memberDid, 'pending', p.tick],
                    );
                    await conn.commit();
                    return { ok: true, status: 'pending', clause: 'approval_required' };
                }

                if (typeof membership === 'object' && typeof membership.bios_fee === 'number' && membership.bios_fee > 0) {
                    feeAmount = membership.bios_fee;
                    const amountWei = BigInt(feeAmount);
                    await debitAccountOnConn(conn, {
                        gridName: p.gridName,
                        civicDid: p.memberDid,
                        amountWei,
                        currentTick: p.tick,
                    });
                    await creditTreasuryWeiOnConn(conn, {
                        gridName: p.gridName,
                        amountWei,
                        currentTick: p.tick,
                    });
                }

                await conn.query(
                    `INSERT INTO community_members (grid_name, community_id, member_civic_did, role, status, joined_tick)
                     VALUES (?, ?, ?, 'member', ?, ?)
                     ON DUPLICATE KEY UPDATE status = CASE WHEN status = 'active' THEN 'active' ELSE VALUES(status) END`,
                    [p.gridName, p.communityId, p.memberDid, 'active', p.tick],
                );
                await conn.commit();
            } catch (err) {
                try { await conn.rollback(); } catch { /* preserve original error */ }
                const msg = err instanceof Error ? err.message : 'charge_failed';
                if (msg === 'insufficient_balance') {
                    return { ok: false, code: 402, error: 'insufficient_wei', clause: 'bios_fee', required: feeAmount };
                }
                if (pendingOnly) throw err;
                return { ok: false, code: 400, error: msg };
            } finally {
                conn.release();
            }

            appendCommunityJoined(this.audit, {
                community_id: p.communityId,
                member_did_hash: sha256Hex(p.memberDid),
                tick: p.tick,
            });
            return { ok: true, status: 'joined', community_id: p.communityId };
        });
    }

    /** Genesis civic days use 2,880 lifetime ticks (30 seconds each).
     * An automatic join has an exact charter and one atomic receipt per day.
     */
    async joinOpenWithReceipt(p: {gridName:string; communityId:string; memberDid:string; operationKey:string; charterHash:string; gridDay:number; lifetimeTick:()=>number}) {
        return withCommunityPoolLock(this.pool, async () => {
            const conn=await this.pool.getConnection();
            try {
                await conn.beginTransaction();
                const [actors]=await conn.query<RowDataPacket[]>(
                    `SELECT existence_did,status,frozen FROM civic_did_registry
                    WHERE grid_name=BINARY ? AND civic_did=BINARY ? FOR UPDATE`,[p.gridName,p.memberDid]);
                const actor=actors[0];
                if(!actor||actor.status!=='active'||Number(actor.frozen)!==0||!NOUS_EXISTENCE_DID_RE.test(String(actor.existence_did))){
                    await conn.rollback();
                    return null;
                }
                const [communities]=await conn.query<(CommunityRow & RowDataPacket)[]>(
                    `SELECT community_id,founder_civic_did,name,charter_json,charter_hash,status,founded_tick
                    FROM communities WHERE grid_name=BINARY ? AND community_id=BINARY ? FOR UPDATE`,
                    [p.gridName,p.communityId]);
                const community=communities[0];
                if (!community || community.status!=='active' || community.charter_hash!==p.charterHash ||
                    (JSON.parse(community.charter_json) as Charter).membership!=='open') {
                    await conn.rollback();
                    return null;
                }
                const [membership]=await conn.query<RowDataPacket[]>(
                    `SELECT status FROM community_members WHERE grid_name=BINARY ? AND community_id=BINARY ? AND member_civic_did=BINARY ? FOR UPDATE`,
                    [p.gridName,p.communityId,p.memberDid]);
                if(membership.length){await conn.rollback();return null;}
                const tick=p.lifetimeTick();
                if(!Number.isSafeInteger(tick)||tick<0){await conn.rollback();return null;}
                const day=Math.floor(tick/2880);
                if(!Number.isSafeInteger(p.gridDay)||p.gridDay!==day){await conn.rollback();return null;}
                await conn.query(`INSERT INTO community_open_join_receipts
                    (grid_name,member_civic_did,grid_day,community_id,operation_key,charter_hash,joined_tick)
                    VALUES(?,?,?,?,?,?,?)`,[p.gridName,p.memberDid,day,p.communityId,p.operationKey,p.charterHash,tick]);
                await conn.query(`INSERT INTO community_members
                    (grid_name,community_id,member_civic_did,role,status,joined_tick)
                    VALUES(?,?,?,'member','active',?)`,[p.gridName,p.communityId,p.memberDid,tick]);
                await conn.commit();
                appendCommunityJoined(this.audit,{community_id:p.communityId,member_did_hash:sha256Hex(p.memberDid),tick});
                return {community_id:p.communityId,civic_did:p.memberDid,operation_key:p.operationKey,
                    charter_hash:p.charterHash,joined_tick:tick,grid_day:day,status:'joined',fee_wei:'0'};
            } catch(err) {
                try { await conn.rollback(); } catch { /* preserve original error */ }
                if ((err as {code?:string}).code==='ER_DUP_ENTRY') return null;
                throw err;
            } finally { conn.release(); }
        });
    }

    /** This scoped immutable receipt carries no other membership, posts or charter text. */
    async openJoinReceipt(gridName:string,memberDid:string,communityId:string,key:string) {
        const [rows]=await this.pool.query<RowDataPacket[]>(`SELECT community_id,operation_key,charter_hash,joined_tick,grid_day
            FROM community_open_join_receipts WHERE grid_name=BINARY ? AND member_civic_did=BINARY ? AND community_id=BINARY ? AND operation_key=BINARY ?`,
            [gridName,memberDid,communityId,key]);
        if(!rows[0]) return null;
        const row=rows[0];
        return {community_id:String(row.community_id),civic_did:memberDid,operation_key:String(row.operation_key),
            charter_hash:String(row.charter_hash),joined_tick:Number(row.joined_tick),grid_day:Number(row.grid_day),status:'joined',fee_wei:'0'};
    }

    async directory(gridName: string) {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT c.community_id, c.name, c.purpose, c.charter_json,
                    (SELECT COUNT(*) FROM community_members m
                      WHERE m.grid_name = c.grid_name AND m.community_id = c.community_id
                        AND m.status = 'active') AS member_count
               FROM communities c WHERE c.grid_name = ? AND c.status = 'active'
              ORDER BY c.name, c.community_id`,
            [gridName],
        );
        return rows.map(row => ({
            community_id: row.community_id, name: row.name, purpose: row.purpose,
            member_count: Number(row.member_count), charter: JSON.parse(row.charter_json) as Charter,
        }));
    }

    async getCommunity(gridName: string, communityId: string): Promise<CommunityRow | null> {
        const [rows] = await this.pool.query<(CommunityRow & RowDataPacket)[]>(
            `SELECT community_id, founder_civic_did, name, charter_json, charter_hash, status, founded_tick
               FROM communities WHERE grid_name = ? AND community_id = ? LIMIT 1`,
            [gridName, communityId],
        );
        return rows[0] ?? null;
    }

    /** COMM-03 — add a member. `active` emits community.joined; `pending` (approval flow)
     *  is queued silently (the event fires only on actual membership).
     *  P-COMM-01: an already-active member is NEVER downgraded to `pending` on duplicate key. */
    async addMember(p: { gridName: string; communityId: string; memberDid: string; status: 'active' | 'pending'; tick: number }): Promise<void> {
        await this.pool.query(
            `INSERT INTO community_members (grid_name, community_id, member_civic_did, role, status, joined_tick)
             VALUES (?, ?, ?, 'member', ?, ?)
             ON DUPLICATE KEY UPDATE status = CASE WHEN status = 'active' THEN 'active' ELSE VALUES(status) END`,
            [p.gridName, p.communityId, p.memberDid, p.status, p.tick],
        );
        if (p.status === 'active') {
            appendCommunityJoined(this.audit, { community_id: p.communityId, member_did_hash: sha256Hex(p.memberDid), tick: p.tick });
        }
    }

    /** Is this Civic-DID an active member of the community? */
    async isMember(gridName: string, communityId: string, memberDid: string): Promise<boolean> {
        const [rows] = await this.pool.query<RowDataPacket[]>(
            `SELECT 1 FROM community_members WHERE grid_name = ? AND community_id = ? AND member_civic_did = ? AND status = 'active' LIMIT 1`,
            [gridName, communityId, memberDid],
        );
        return rows.length > 0;
    }

    /** COMM-04 — a member posts in the separate civic feed. Membership and active charter are locked until commit. */
    async post(p: { gridName: string; communityId: string; posterDid: string; body: string; tick: number }): Promise<string> {
        return withCommunityPoolLock(this.pool, async () => {
            const postId = randomUUID();
            const conn = await this.pool.getConnection();
            try {
                await conn.beginTransaction();
                const [communities] = await conn.query<RowDataPacket[]>(`SELECT status FROM communities WHERE grid_name=BINARY ? AND community_id=BINARY ? FOR UPDATE`, [p.gridName,p.communityId]);
                if (!communities[0]) throw new Error('unknown_community');
                if (communities[0].status !== 'active') throw new Error('community_dissolved');
                const [members] = await conn.query<RowDataPacket[]>(`SELECT status FROM community_members WHERE grid_name=BINARY ? AND community_id=BINARY ? AND member_civic_did=BINARY ? FOR UPDATE`, [p.gridName,p.communityId,p.posterDid]);
                if (members[0]?.status !== 'active') throw new Error('not_a_member');
                await conn.query(`INSERT INTO civic_community_posts (post_id, grid_name, community_id, poster_civic_did, body, posted_tick)
                    VALUES (?, ?, ?, ?, ?, ?)`, [postId,p.gridName,p.communityId,p.posterDid,p.body.slice(0,8000),p.tick]);
                await conn.commit();
            } catch (err) {
                try { await conn.rollback(); } catch { /* first error retained */ }
                throw err;
            } finally { conn.release(); }
            appendCommunityPosted(this.audit, { community_id: p.communityId, post_id: postId, poster_did_hash: sha256Hex(p.posterDid), tick: p.tick });
            return postId;
        });
    }

    /** Feed access is scoped by active membership before any post body is selected. */
    async readPosts(p: { gridName:string; communityId:string; memberDid:string; limit:number; beforeTick?:number; beforeId?:string }) {
        const conn=await this.pool.getConnection();
        try {
            await conn.beginTransaction();
            const [communities]=await conn.query<RowDataPacket[]>(`SELECT status FROM communities WHERE grid_name=BINARY ? AND community_id=BINARY ? FOR UPDATE`,[p.gridName,p.communityId]);
            if(communities[0]?.status!=='active'){await conn.rollback();return null;}
            const [members]=await conn.query<RowDataPacket[]>(`SELECT status FROM community_members WHERE grid_name=BINARY ? AND community_id=BINARY ? AND member_civic_did=BINARY ? FOR UPDATE`,[p.gridName,p.communityId,p.memberDid]);
            if(members[0]?.status!=='active'){await conn.rollback();return null;}
            const cursor=p.beforeTick!==undefined&&p.beforeId!==undefined;
            const [rows]=await conn.query<RowDataPacket[]>(`SELECT post_id,community_id,poster_civic_did,body,posted_tick FROM civic_community_posts
                WHERE grid_name=BINARY ? AND community_id=BINARY ?${cursor?' AND (posted_tick < ? OR (posted_tick = ? AND post_id < ?))':''}
                ORDER BY posted_tick DESC, post_id DESC LIMIT ?`,[p.gridName,p.communityId,...(cursor?[p.beforeTick,p.beforeTick,p.beforeId]:[]),p.limit]);
            await conn.commit();
            return rows.map(r=>({post_id:String(r.post_id),community_id:String(r.community_id),poster_civic_did:String(r.poster_civic_did),body:String(r.body),posted_tick:Number(r.posted_tick)}));
        } catch(err) {
            try { await conn.rollback(); } catch { /* first error retained */ }
            throw err;
        } finally { conn.release(); }
    }

    /** COMM-05 — dissolve a community (founding Bios stays in the treasury, D-V3-09).
     *  P-COMM-03: returns true and emits community.dissolved ONLY when affectedRows === 1
     *  (atomic active → dissolved transition), preventing concurrent double-dissolve audit emission. */
    async dissolve(p: { gridName: string; communityId: string; byDid: string; tick: number }): Promise<boolean> {
        return withCommunityPoolLock(this.pool, async () => {
            const [res] = await this.pool.query<ResultSetHeader>(
                `UPDATE communities SET status = 'dissolved' WHERE grid_name = ? AND community_id = ? AND status = 'active'`,
                [p.gridName, p.communityId],
            );
            if (res.affectedRows !== 1) return false;
            appendCommunityDissolved(this.audit, { community_id: p.communityId, dissolved_by_did_hash: sha256Hex(p.byDid), tick: p.tick });
            return true;
        });
    }

    async memberCount(gridName: string, communityId: string): Promise<number> {
        const [rows] = await this.pool.query<({ n: number } & RowDataPacket)[]>(
            `SELECT COUNT(*) AS n FROM community_members WHERE grid_name = ? AND community_id = ? AND status = 'active'`,
            [gridName, communityId],
        );
        return Number(rows[0]?.n ?? 0);
    }
}
