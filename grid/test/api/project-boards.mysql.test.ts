import { expect, it } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { runDueReviews } from '../../src/project-schedule.js';
import { DatabaseConnection } from '../../src/db/connection.js';
import { MigrationRunner } from '../../src/db/migration-runner.js';
import { BrainTokenStore } from '../../src/db/stores/brain-token-store.js';
import { CivicDidStore } from '../../src/civic-registry/civic-did-store.js';
import { COOKIE_NAME, startSession } from '../../src/api/portal/auth.js';
import { buildServer } from '../../src/api/server.js';
import { WorldClock } from '../../src/clock/ticker.js';
import { SpatialMap } from '../../src/space/map.js';
import { LogosEngine } from '../../src/logos/engine.js';
import { AuditChain } from '../../src/audit/chain.js';

it.runIf(process.env.BOARD_MYSQL_TEST === '1')('private board lifecycle through Portal sessions and a signed Brain bearer', async () => {
    const db = DatabaseConnection.fromEnv();
    const gridName = 'genesis';
    const pool = db.getPool();
    const brainTokenStore = new BrainTokenStore({ gridName, pool });
    const app = buildServer({
        clock: new WorldClock({ tickRateMs: 100_000 }), space: new SpatialMap(), logos: new LogosEngine(),
        audit: new AuditChain(), gridName, pool, brainTokenStore, civicDidStore: new CivicDidStore(pool),
    });
    const owner = 'did:noesis:human:owner';
    const reader = 'did:noesis:human:reader';
    const nous = 'did:noesis:nous:board';
    const civic = 'did:civic:noesis:board';
    const portal = '/api/v1/portal/project-boards';
    const brain = '/api/v1/project-boards';
    const session = async (did: string, grid_name = gridName) => ({ [COOKIE_NAME]: await startSession({ did, grid_name }) });
    const mine = await session(owner);
    const theirs = await session(reader);
    const post = (cookies: Record<string, string>, payload: object, url = portal) =>
        app.inject({ method: 'POST', url, cookies, payload });
    const get = (cookies: Record<string, string>, path = '') => app.inject({ method: 'GET', url: portal + path, cookies });
    try {
        const migrations = new MigrationRunner(db);
        await migrations.run();
        expect(await migrations.run()).toBe(0);
        for (const did of [owner, reader]) {
            await db.execute('INSERT INTO human_users (grid_name, did, eth_address) VALUES (?, ?, ?)', [gridName, did, did]);
            await db.execute('INSERT INTO nous_sponsors VALUES (?, ?, ?, 0)', [gridName, did, nous]);
        }
        const input = { nousDid: nous, parentId: null, series: 'MW', values: Array(336).fill(1),
            startUtc: '2024-01-01T00:00:00Z', sourceUrl: 'https://example.org/power', isSimulation: true, nextQuestion: '한글' };
        expect((await get({})).statusCode).toBe(401);
        expect((await get(await session(owner, 'other'))).statusCode).toBe(401);
        expect((await post(mine, input)).statusCode).toBe(403);
        const solo = await post(mine, { ...input, nousDid: '' });
        expect(solo.statusCode, solo.body).toBe(200);
        const { privateKey, publicKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
        const jwk = await exportJWK(publicKey);
        await db.execute(`INSERT INTO nous_registrations
            (request_id, nous_type, registrant_did, nous_did, target_grid, status, filed_tick, brain_key_x)
            VALUES ('reg','A',?,?,?,'approved',0,?)`, [owner, nous, gridName, jwk.x]);
        await db.execute(`INSERT INTO civic_did_registry (grid_name, civic_did, existence_did, credential_json, issued_at_tick)
            VALUES (?, ?, ?, '{}', 0)`, [gridName, civic, nous]);
        await db.execute(`INSERT INTO brain_tokens (grid_name, brain_did, public_key_jwk, issued_at, expires_at, operator_did)
            VALUES (?, ?, ?, 1, 4000000000, ?)`, [gridName, nous, JSON.stringify(jwk), owner]);
        const jwt = await new SignJWT({ sub: civic }).setProtectedHeader({ alg: 'EdDSA' })
            .setIssuer(nous).setIssuedAt().setExpirationTime('1h').sign(privateKey);
        const readBrain = (path: string) => app.inject({ method: 'GET', url: brain + path, headers: { authorization: 'Bearer ' + jwt } });
        expect((await get(mine)).json().nous).toEqual([nous]);
        expect((await post(theirs, input)).statusCode).toBe(403);
        const created = await post(mine, input);
        expect(created.statusCode, created.body).toBe(200);
        const { id, revisionId } = created.json();
        const path = '/' + id;
        expect((await get(theirs, path)).statusCode).toBe(404);
        expect((await get(theirs)).json().boards).toEqual([]);
        expect((await readBrain('')).json().boards.map(b => b.id)).toEqual([id]);
        expect((await readBrain(path)).statusCode).toBe(200);
        expect((await readBrain('/' + solo.json().id)).statusCode).toBe(404);
        expect((await app.inject({ method: 'GET', url: brain + path, cookies: mine })).statusCode).toBe(401);
        const share = (grant: boolean) => post(mine, { did: reader, grant }, portal + path + '/readers');
        expect((await share(true)).statusCode).toBe(200);
        const shared = await get(theirs, path);
        expect(shared.headers['cache-control']).toContain('no-store');
        expect(shared.json().readers).toEqual([]);
        expect((await get(theirs)).json().boards[0].owner).toBe(false);
        expect((await post(theirs, { did: owner, grant: true }, portal + path + '/readers')).statusCode).toBe(404);
        const schedule = (enabled: boolean, head = revisionId, user = mine, mode?: string, endDate?: string,
            scheduleRevision?: string | null) =>
            post(user, { enabled, revisionId: head, mode, endDate, scheduleRevision }, portal + path + '/schedule');
        const details = async () => (await get(mine, path)).json().schedule;
        expect(shared.json().schedule).toEqual({
            enabled: false, mode: 'saved', nextRun: null, endDate: null, scheduleRevision: null, lastRun: null, result: null,
        });
        expect((await schedule(true, revisionId, theirs)).statusCode).toBe(404);
        expect((await post(mine, { enabled: 'yes', revisionId }, portal + path + '/schedule')).statusCode).toBe(400);
        expect((await schedule(true)).statusCode).toBe(200);
        const armedSaved = await details();
        expect(armedSaved.enabled).toBe(true);
        expect((await schedule(true)).statusCode).toBe(200);
        const first = await details();
        expect(first).toEqual({ ...armedSaved, scheduleRevision: expect.any(String) });
        expect(first.scheduleRevision).not.toBe(armedSaved.scheduleRevision);
        const due = Date.parse(first.nextRun);
        const week = 7 * 24 * 60 * 60 * 1000;
        expect(await runDueReviews(pool, 'other', due)).toBe(0);
        expect(await runDueReviews(pool, gridName, due - 1)).toBe(0);
        const race = await Promise.all([runDueReviews(pool, gridName, due), runDueReviews(pool, gridName, due)]);
        expect(race.sort()).toEqual([0, 1]);
        const completed = { enabled: true, mode: 'saved', endDate: null, lastRun: first.nextRun, nextRun: new Date(due + week).toISOString(),
            result: { revisionId, counts: [120, 120], peaks: [0, 168], isSimulation: true } };
        const completedHuman = { ...completed, scheduleRevision: first.scheduleRevision };
        expect(await details()).toEqual(completedHuman);
        expect((await readBrain(path)).json().schedule).toEqual(completed);
        expect((await get(theirs, path)).json().schedule).toEqual(completedHuman);
        const update = { ...input, id, parentId: revisionId, series: 'new' };
        expect((await post(theirs, update)).statusCode).toBe(404);
        expect((await share(false)).statusCode).toBe(200);
        expect((await get(theirs, path)).statusCode).toBe(404);
        const writes = await Promise.all([post(mine, update), post(mine, update)]);
        expect(writes.map(w => w.statusCode).sort()).toEqual([200, 409]);
        const { revisions } = (await get(mine, path)).json();
        expect(revisions).toHaveLength(2);
        expect(revisions[1]).toEqual(shared.json().revisions[0]);
        expect(revisions[0].parentId).toBe(revisionId);
        expect(revisions[1].nextQuestion).toBe('한글');
        const head = revisions[0].revisionId;
        expect((await schedule(false)).statusCode).toBe(409);
        expect(await details()).toEqual(completedHuman);
        await db.execute('UPDATE human_users SET frozen = 1 WHERE did = ?', [owner]);
        expect((await get(mine)).statusCode).toBe(403);
        expect((await readBrain(path)).statusCode).toBe(404);
        expect(await runDueReviews(pool, gridName, due + week)).toBe(0);
        expect((await schedule(false, head)).statusCode).toBe(403);
        await db.execute('UPDATE human_users SET frozen = 0 WHERE did = ?', [owner]);
        expect(await runDueReviews(pool, gridName, due + 3 * week + 1)).toBe(1);
        const latest = await details();
        expect(latest.nextRun).toBe(new Date(due + 4 * week).toISOString());
        expect(latest.result.revisionId).toBe(head);
        expect((await schedule(false, head)).statusCode).toBe(200);
        expect(await runDueReviews(pool, gridName, due + 5 * week)).toBe(0);
        expect(await details()).toEqual({ ...latest, enabled: false, nextRun: null, scheduleRevision: expect.any(String) });
        expect((await get(mine, path)).json().revisions).toEqual(revisions);
        const eia = {
            parentId: head, startUtc: '2024-03-04T00:00:00Z',
            sourceUrl: 'https://www.eia.gov/electricity/gridmonitor/sixMonthFiles/EIA930_BALANCE_2024_Jan_Jun.csv',
            values: Array(336).fill(9),
        };
        const eiaReq = (payload: object, target = path) => app.inject({
            method: 'POST', url: brain + target + '/eia', payload, headers: { authorization: 'Bearer ' + jwt },
        });
        const research = async () => (await readBrain('')).json().boards.find(b => b.id === id).schedule;
        const revealDue = async (slot = new Date(Date.now() - 1000).toISOString()) => {
            await db.execute('UPDATE project_board_schedules SET researchNextRun = ? WHERE grid_name = ? AND board_id = ?',
                [slot, gridName, id]);
            return slot;
        };
        expect((await post(mine, { enabled: true, revisionId: solo.json().revisionId, mode: 'nous_eia' },
            portal + '/' + solo.json().id + '/schedule')).statusCode).toBe(403);
        expect((await schedule(true, head, theirs, 'nous_eia')).statusCode).toBe(404);
        expect((await schedule(true, head, mine, 'nous_eia')).statusCode).toBe(200);
        const armed = await research();
        expect(armed).toEqual({ mode: 'nous_eia', endDate: null, nextRun: expect.any(String), grantId: expect.any(String) });
        expect((await schedule(true, head, mine, 'nous_eia')).statusCode).toBe(200);
        expect(await research()).toEqual(armed);
        expect(await runDueReviews(pool, gridName, Date.now() + week)).toBe(0);

        expect((await schedule(false, head)).statusCode).toBe(200);
        const submission = { ...eia, nextRun: armed.nextRun, grantId: armed.grantId };
        expect((await eiaReq(submission)).statusCode).toBe(409);
        expect((await schedule(true, head, mine, 'nous_eia')).statusCode).toBe(200);
        expect((await research()).grantId).not.toBe(armed.grantId);
        const start = await revealDue();
        const live = { ...submission, ...(await research()) };
        const active = { ...submission, nextRun: live.nextRun, grantId: live.grantId };
        expect((await eiaReq({ ...active, grantId: armed.grantId })).statusCode).toBe(409);
        expect((await eiaReq({ ...active, parentId: revisionId })).statusCode).toBe(409);
        expect((await eiaReq({ ...active, sourceUrl: eia.sourceUrl + '?extra=value' })).statusCode).toBe(400);
        expect((await eiaReq(active, '/' + solo.json().id)).statusCode).toBe(404);
        expect((await post(mine, active, brain + path + '/eia')).statusCode).toBe(401);
        await db.execute('DELETE FROM nous_sponsors WHERE human_did = ?', [owner]);
        expect((await eiaReq(active)).statusCode).toBe(404);
        await db.execute('INSERT INTO nous_sponsors VALUES (?, ?, ?, 0)', [gridName, owner, nous]);
        const attempts = await Promise.all([eiaReq(active), eiaReq(active)]);
        expect(attempts.map(result => result.statusCode).sort(), attempts.map(result => result.body).join(', ')).toEqual([200, 409]);
        const imported = attempts.find(result => result.statusCode === 200)?.json();
        expect(imported).toMatchObject({ id, revisionId: expect.any(String), changed: true });
        const withEia = (await get(mine, path)).json();
        expect(withEia.revisions).toHaveLength(3);
        expect(withEia.revisions[0]).toMatchObject({ revisionId: imported.revisionId, parentId: head, authorDid: nous,
            sourceUrl: eia.sourceUrl, values: eia.values, isSimulation: false, nextQuestion: revisions[0].nextQuestion });
        expect(withEia.revisions.slice(1)).toEqual(revisions);
        expect(withEia.schedule.result).toMatchObject({ revisionId: imported.revisionId, counts: [120, 120], isSimulation: false });
        expect(withEia.schedule.nextRun).toBe(new Date(Date.parse(start) + week).toISOString());

        const current = { ...active, parentId: imported.revisionId, nextRun: await revealDue() };
        expect((await eiaReq({ ...current, startUtc: '2024-03-03T00:00:00Z' })).statusCode).toBe(409);
        expect((await eiaReq(current)).json()).toEqual({ id, revisionId: imported.revisionId, changed: false });
        expect((await get(mine, path)).json().revisions).toEqual(withEia.revisions);

        const day = 86400000;
        const endDate = new Date(Date.now() + day).toISOString().slice(0, 10);
        const lastInstant = Date.parse(endDate + 'T23:59:59.999Z');
        const pastDate = new Date(Date.now() - day).toISOString().slice(0, 10);
        const soloPath = '/' + solo.json().id;
        const scheduleSolo = (endDate?: string, scheduleRevision?: string | null) => post(mine,
            { enabled: true, revisionId: solo.json().revisionId, endDate, scheduleRevision }, portal + soloPath + '/schedule');
        const soloDetails = async () => (await get(mine, soloPath)).json().schedule;
        const firstScheduleRevision = (await soloDetails()).scheduleRevision;
        expect(firstScheduleRevision).toBe(null);
        expect((await scheduleSolo(endDate)).statusCode).toBe(400);
        expect((await scheduleSolo(endDate, 'invalid-revision')).statusCode).toBe(400);
        expect((await scheduleSolo('2026-02-30', firstScheduleRevision)).statusCode).toBe(400);
        expect((await scheduleSolo(pastDate, firstScheduleRevision)).statusCode).toBe(400);
        const matchingStarts = await Promise.all([
            scheduleSolo(endDate, firstScheduleRevision), scheduleSolo(endDate, firstScheduleRevision),
        ]);
        expect(matchingStarts.map(response => response.statusCode).sort()).toEqual([200, 409]);
        const bounded = await soloDetails();
        expect(bounded).toMatchObject({ enabled: true, endDate, nextRun: expect.any(String), scheduleRevision: expect.any(String) });
        expect((await scheduleSolo()).statusCode).toBe(200);
        const preserved = await soloDetails();
        expect(preserved).toEqual({ ...bounded, scheduleRevision: expect.any(String) });
        expect(preserved.scheduleRevision).not.toBe(bounded.scheduleRevision);
        const stalePause = await post(mine, {
            enabled: false, revisionId: solo.json().revisionId, scheduleRevision: bounded.scheduleRevision,
        }, portal + soloPath + '/schedule');
        expect(stalePause.statusCode).toBe(409);
        expect(stalePause.json()).toEqual({ error: 'stale_schedule' });
        expect(await runDueReviews(pool, gridName, lastInstant + 1)).toBe(0);
        expect(await soloDetails()).toEqual(preserved);
        expect(await runDueReviews(pool, gridName, lastInstant)).toBe(1);
        const lastSavedRun = await soloDetails();
        expect(lastSavedRun).toMatchObject({ enabled: false, endDate, nextRun: null,
            lastRun: new Date(lastInstant).toISOString(), result: { revisionId: solo.json().revisionId },
            scheduleRevision: preserved.scheduleRevision });
        expect(await runDueReviews(pool, gridName, lastInstant)).toBe(0);
        const repeatStart = await scheduleSolo(endDate, firstScheduleRevision);
        expect(repeatStart.statusCode).toBe(409);
        expect(repeatStart.json()).toEqual({ error: 'stale_schedule' });
        expect(await soloDetails()).toEqual(lastSavedRun);
        expect((await scheduleSolo()).statusCode).toBe(200);
        expect(await soloDetails()).toEqual({ ...lastSavedRun, scheduleRevision: expect.any(String) });

        expect((await schedule(false, imported.revisionId)).statusCode).toBe(200);
        const previousResearchRevision = (await details()).scheduleRevision;
        expect((await schedule(true, imported.revisionId, mine, 'nous_eia', endDate, previousResearchRevision)).statusCode).toBe(200);
        const lastDue = await revealDue(pastDate + 'T12:00:00.000Z');
        const lastGrant = await research();
        expect(lastGrant).toMatchObject({ endDate, nextRun: lastDue, grantId: expect.any(String) });
        const lastEia = { ...current, nextRun: lastDue, grantId: lastGrant.grantId };
        const setEndDate = (date: string) => db.execute(
            'UPDATE project_board_schedules SET endDate = ? WHERE grid_name = ? AND board_id = ?', [date, gridName, id]);
        const beforeExpiry = await details();
        await setEndDate(pastDate);
        expect(await research()).toMatchObject({ endDate: pastDate, nextRun: null, grantId: null });
        expect((await eiaReq(lastEia)).statusCode).toBe(409);
        expect(await details()).toEqual({ ...beforeExpiry, enabled: false, nextRun: null, endDate: pastDate });
        await setEndDate(endDate);
        expect((await eiaReq(lastEia)).json()).toEqual({ id, revisionId: imported.revisionId, changed: false });
        const lastEiaRun = await details();
        expect(lastEiaRun).toMatchObject({ enabled: false, mode: 'nous_eia', endDate, nextRun: null,
            result: { revisionId: imported.revisionId }, scheduleRevision: beforeExpiry.scheduleRevision });
        expect((await eiaReq(lastEia)).statusCode).toBe(409);
        const repeatEiaStart = await schedule(true, imported.revisionId, mine, 'nous_eia', endDate, previousResearchRevision);
        expect(repeatEiaStart.statusCode).toBe(409);
        expect(repeatEiaStart.json()).toEqual({ error: 'stale_schedule' });
        expect(await details()).toEqual(lastEiaRun);
        expect((await schedule(true, imported.revisionId, mine, 'nous_eia')).statusCode).toBe(200);
        expect(await details()).toEqual({ ...lastEiaRun, scheduleRevision: expect.any(String) });

        // A malformed head must not block another due board, even if it sorts first.
        const soloId = solo.json().id;
        const damaged = [soloId, id].sort()[0];
        const healthy = damaged === id ? soloId : id;
        expect((await schedule(true, imported.revisionId)).statusCode).toBe(200);
        const activate = await scheduleSolo(new Date(due + week + day).toISOString().slice(0, 10), (await soloDetails()).scheduleRevision);
        expect(activate.statusCode).toBe(200);
        const previous = (await get(mine, '/' + damaged)).json().schedule;
        await db.execute("UPDATE project_board_revisions SET revision = '{}' WHERE board_id = ? ORDER BY seq DESC LIMIT 1",
            [damaged]);
        expect(await runDueReviews(pool, gridName, due + week)).toBe(1);
        expect((await get(mine, '/' + damaged)).json().schedule).toEqual(previous);
        expect((await get(mine, '/' + healthy)).json().schedule.lastRun).toBe(new Date(due + week).toISOString());
        await db.execute('DELETE FROM nous_sponsors WHERE human_did = ?', [owner]);
        expect((await readBrain(path)).statusCode).toBe(404);
        expect((await get(mine, path)).statusCode).toBe(200);
    } finally {
        await app.close();
        await db.close();
    }
}, 60000);
