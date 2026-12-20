import fc from 'fast-check';
import { expect, it } from 'vitest';
import Fastify from 'fastify';
import { registerCommunityRoutes } from '../../src/api/routes/community.js';
import type { GridServices } from '../../src/api/server.js';
import '../../src/api/preHandlers/types.js';
import type { Pool } from 'mysql2/promise';
import { AuditChain } from '../../src/audit/chain.js';
import { CommunityStore } from '../../src/community/community-store.js';

const grid = 'genesis';
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const KEY1 = '33333333-3333-4333-8333-333333333333';
const KEY2 = '44444444-4444-4444-8444-444444444444';
const member = 'did:civic:noesis:member';
const other = 'did:civic:noesis:other';
const hash = 'a'.repeat(64);
const seed = Number(process.env.PBT_SEED ?? 1729);
const numRuns = Number(process.env.PBT_RUNS ?? 1000);
console.log('[P-COMMFEED-01/P-COMMJOIN-01] seed=%d cases=%d', seed, numRuns);

type Membership = 'open' | 'approval_required' | {bios_fee:number};
type Community = {status:string;membership:Membership};
type Receipt = {grid_name:string;member_civic_did:string;grid_day:number;community_id:string;operation_key:string;charter_hash:string;joined_tick:number};
type Post = {grid_name:string;community_id:string;poster_civic_did:string;post_id:string;body:string;posted_tick:number};
function rig(groups:Record<string,Community>, initial:Record<string,string>, eligible=true) {
    const memberships = new Map(Object.entries(initial));
    const receipts:Receipt[]=[];
    const posts:Post[]=[];
    let snapshot:{members:Map<string,string>;receipts:number;posts:number}|null=null;
    const conn={
        async beginTransaction(){snapshot={members:new Map(memberships),receipts:receipts.length,posts:posts.length};},
        async commit(){snapshot=null;},
        async rollback(){if(snapshot){memberships.clear();for(const [k,v] of snapshot.members) memberships.set(k,v); receipts.length=snapshot.receipts;posts.length=snapshot.posts; snapshot=null;}},
        release(){},
        async query(sql:string,params:unknown[]){
            if(sql.includes('FROM civic_did_registry')){
                return [eligible?[{existence_did:'did:noesis:nous:member',status:'active',frozen:0}]:[{existence_did:'did:noesis:human:member',status:'active',frozen:1}],{}];
            }
            if(sql.includes('FROM community_open_join_receipts')){
                const [g,d,c,k]=params;
                return [receipts.filter(r=>r.grid_name===g&&r.member_civic_did===d&&r.community_id===c&&r.operation_key===k),{}];
            }
            if(sql.includes('INSERT INTO community_open_join_receipts')){
                const [g,d,day,c,k,h,tick]=params as [string,string,number,string,string,string,number];
                if(receipts.some(r=>r.grid_name===g&&r.member_civic_did===d&&(r.grid_day===day||r.operation_key===k))) throw Object.assign(new Error('duplicate'),{code:'ER_DUP_ENTRY'});
                receipts.push({grid_name:g,member_civic_did:d,grid_day:day,community_id:c,operation_key:k,charter_hash:h,joined_tick:tick});return [{},{}];
            }
            if(sql.includes('FROM communities')){
                const [g,c]=params as [string,string];
                const row=g===grid?groups[c]:undefined;
                return [row?[{status:row.status,charter_hash:hash,charter_json:JSON.stringify({membership:row.membership})}]:[],{}];
            }
            if(sql.includes('FROM community_members')){
                const [g,c,d]=params;
                const status=memberships.get(`${g}:${c}:${d}`);
                return [status?[{status}]:[],{}];
            }
            if(sql.includes('INSERT INTO community_members')){
                const [g,c,d]=params;
                memberships.set(`${g}:${c}:${d}`,'active');return [{},{}];
            }
            if(sql.includes('INSERT INTO civic_community_posts')){
                const [id,g,c,d,body,tick]=params as [string,string,string,string,string,number];
                posts.push({post_id:id,grid_name:g,community_id:c,poster_civic_did:d,body,posted_tick:tick});return [{},{}];
            }
            if(sql.includes('FROM civic_community_posts')){
                const [g,c]=params;
                if(!sql.includes('grid_name=BINARY ? AND community_id=BINARY ?')) throw new Error('unscoped feed query');
                return [posts.filter(p=>p.grid_name===g&&p.community_id===c),{}];
            }
            throw new Error('unexpected SQL: '+sql);
        }
    };
    const audit=new AuditChain();
    const pool={getConnection:async()=>conn,query:conn.query.bind(conn)} as unknown as Pool;
    return {pool,store:new CommunityStore(pool,audit),posts,receipts,memberships,audit};
}
it('P-COMMFEED-01 only active same-community members can send and read its separated rows',async()=>{
    await fc.assert(fc.asyncProperty(fc.boolean(),fc.boolean(),fc.boolean(),fc.string({minLength:1,maxLength:80}),async(active,joined,foreign,body)=>{
        const r=rig({[A]:{status:active?'active':'dissolved',membership:'open'},[B]:{status:'active',membership:'open'}},
            {[`${grid}:${A}:${member}`]:joined?'active':'pending',[`${grid}:${B}:${other}`]:'active'});
        await r.store.post({gridName:grid,communityId:B,posterDid:other,body:'foreign private body',tick:12});
        const p={gridName:grid,communityId:A,posterDid:member,body,tick:10};
        if(active&&joined) await r.store.post(p);else await expect(r.store.post(p)).rejects.toThrow();
        const rows=await r.store.readPosts({gridName:grid,communityId:A,memberDid:foreign?other:member,limit:20});
        if(active&&joined&&!foreign) expect(rows?.map(p=>p.body)).toEqual([body]);else expect(rows).toBeNull();
        expect(r.audit.query({eventType:'community.posted'})).toHaveLength(active&&joined?2:1);
    }),{seed,numRuns});
});
it('P-COMMJOIN-01 exact active free charter, one new group per lifetime day, atomic same-key receipt',async()=>{
    await fc.assert(fc.asyncProperty(fc.boolean(),fc.boolean(),fc.boolean(),fc.boolean(),fc.boolean(),fc.boolean(),fc.boolean(),async(active,open,exact,existing,nextDay,eligible,staleDay)=>{
        const r=rig({[A]:{status:active?'active':'dissolved',membership:open?'open':{bios_fee:1}},[B]:{status:'active',membership:'open'}},
            existing?{[`${grid}:${A}:${member}`]:'active'}:{},eligible);
        const joining={gridName:grid,communityId:A,memberDid:member,operationKey:KEY1,charterHash:exact?hash:'b'.repeat(64),gridDay:staleDay?1:0,lifetimeTick:()=>2879};
        const first=await r.store.joinOpenWithReceipt(joining);
        const allowed=eligible&&active&&open&&exact&&!existing&&!staleDay;
        expect(!!first).toBe(allowed);
        expect(await r.store.openJoinReceipt(grid,other,A,KEY1)).toBeNull();
        expect(await r.store.openJoinReceipt(grid,member,A,KEY1)).toEqual(first);
        const second=await r.store.joinOpenWithReceipt({...joining,communityId:B,operationKey:KEY2,charterHash:hash,gridDay:nextDay?1:0,lifetimeTick:()=>nextDay?2880:2879});
        expect(!!second).toBe(eligible&&(!allowed||nextDay));
        expect(r.receipts.length).toBe(Number(allowed)+Number(eligible&&(!allowed||nextDay)));
        expect(r.audit.query({eventType:'community.joined'})).toHaveLength(r.receipts.length);
    }),{seed,numRuns});
});


it('versioned join quote and POST require exact current day, and expose only the own receipt',async()=>{
    const r=rig({[A]:{status:'active',membership:'open'}},{});
    const app=Fastify({logger:false});let tick=2879;
    app.addHook('onRequest',async req=>{const did=req.headers['x-test-did'];if(typeof did==='string')req.didContext={did,tier:'civic_member'};});
    registerCommunityRoutes(app,{gridName:grid,pool:r.pool,audit:r.audit,lifetimeTick:()=>tick} as unknown as GridServices);
    const path=`/api/v1/community/${A}/join-open`;
    const call=(method:'GET'|'POST',url:string,did:string,payload?:object)=>app.inject({method,url,headers:{'x-test-did':did},...(payload?{payload}:{})});
    try{
        const quote=await call('GET',path,member);
        expect(quote.json()).toMatchObject({join_version:1,grid_day:0,fee_wei:'0',charter_hash:hash});
        const command={join_version:1,operation_key:KEY1,charter_hash:hash,grid_day:0};
        tick=2880;
        expect((await call('POST',path,member,command)).statusCode).toBe(409);
        expect(r.receipts).toEqual([]);
        const admitted=await call('POST',path,member,{...command,grid_day:1});
        expect(admitted.statusCode).toBe(201);
        expect((await call('GET',path+'?operation_key='+KEY1,member)).json()).toEqual(admitted.json());
        expect((await call('GET',path+'?operation_key='+KEY1,other)).statusCode).toBe(404);
    }finally{await app.close();}
});
