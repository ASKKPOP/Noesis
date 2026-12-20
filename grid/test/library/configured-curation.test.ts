import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import type { Pool } from 'mysql2/promise';
import { AuditChain } from '../../src/audit/chain.js';
import { applyCuration, curationGrant, curationTerm, curationReceipt, entryHash, type CurationEntry, type CurationGrant, type CurationReceipt } from '../../src/library/configured-curation.js';

const ME='did:civic:noesis:genesis:nous:curator';
const ID='11111111-1111-4111-8111-111111111111', RELATED='22222222-2222-4222-8222-222222222222', TERM='33333333-3333-4333-8333-333333333333', KEY='44444444-4444-4444-8444-444444444444';
function entry(id=ID):CurationEntry{
    return {entry_id:id,content_hash:createHash('sha256').update('Public title\nPublic body').digest('hex'),title:'Public title',body:'Public body',category:'observation',status:'published',pinned:false};
}
function grant(action:CurationGrant['action']='flag'):CurationGrant{
    return {curation_cas_version:1,operation_key:KEY,term_key:TERM,expected_entry_sha256:entryHash(entry()),action,
        category:action==='categorize'?'synthesis':null,related_entry_id:action==='link'?RELATED:null,expected_related_sha256:action==='link'?entryHash(entry(RELATED)):null};
}
function fixture(opts:{legacy?:boolean;frozen?:boolean;exiled?:boolean;wrongTerm?:boolean;duplicate?:boolean;entryChanged?:boolean}={}){
    const state={entry:entry(),links:0,receipt:null as string|null,committed:false,rolledback:false};
    const original=structuredClone(state);
    if(opts.entryChanged)state.entry.pinned=true;
    const term={term_key:opts.legacy?null:opts.wrongTerm?RELATED:TERM,term_start_lifetime_tick:10,term_end_lifetime_tick:20,status:'active'};
    let isolated=false;
    const conn={
        beginTransaction:vi.fn(async()=>{expect(isolated).toBe(true);}),
        query:vi.fn(async(sql:string,args:unknown[])=>{
            if(sql==='SET TRANSACTION ISOLATION LEVEL REPEATABLE READ'){isolated=true;return [[],{}];}
            if(sql.includes('civic_did_registry'))return [[{existence_did:'did:noesis:nous:curator',status:'active',frozen:opts.frozen?1:0}],{}];
            if(sql.includes('portal_sanction_register'))return [[{grid_name:opts.exiled?'GENESIS':'foreign',kind:'exile'}],{}];
            if(sql.includes('library_curators'))return [[term],{}];
            if(sql.includes('library_entries')){const e=args[1]===ID?state.entry:entry(RELATED);return [[{...e,pinned:Number(e.pinned)}],{}];}
            if(sql.includes('library_curation_receipts'))return [state.receipt?[{receipt_json:state.receipt}]:[],{}];
            throw new Error(sql);
        }),
        execute:vi.fn(async(sql:string,args:unknown[])=>{
            if(sql.includes('SET pinned'))state.entry.pinned=true;
            else if(sql.includes("SET status='flagged'"))state.entry.status='flagged';
            else if(sql.includes('SET category'))state.entry.category=String(args[0]);
            else if(sql.includes('library_entry_links'))state.links++;
            else if(sql.includes('library_curation_receipts')){
                if(opts.duplicate)throw Object.assign(new Error('duplicate'),{code:'ER_DUP_ENTRY'});
                state.receipt=String(args[3]);
            }else throw new Error(sql);
            return [{affectedRows:1},{}];
        }),
        rollback:vi.fn(async()=>{Object.assign(state,structuredClone(original));state.rolledback=true;}),
        commit:vi.fn(async()=>{state.committed=true;}),
        release:vi.fn(),
    };
    const pool={getConnection:async()=>conn,query:conn.query}as unknown as Pool;
    return {state,conn,pool};
}
describe('versioned curator transaction (P-CURDUTY-01, P-CURDUTY-02, P-CURDUTY-03)',()=>{
    for(const action of ['pin','flag','categorize','link'] as const)it(`applies ${action} with exact immutable receipt`,async()=>{
        const f=fixture();const audit=new AuditChain();const g=grant(action);
        const r=await applyCuration(f.pool,audit,'genesis',ME,ID,g,()=>15);
        expect(r).toMatchObject({...g,civic_did:ME,entry_id:ID,applied_lifetime_tick:15});
        expect(r.result_entry_sha256).toBe(entryHash(f.state.entry));
        expect(f.state.committed).toBe(true);
        expect(await curationReceipt(f.pool,'genesis',ME,KEY)).toEqual(r);
        expect(f.conn.query.mock.calls.some(([sql])=>sql.includes('library_curators')&&sql.includes('FOR UPDATE'))).toBe(true);
        expect(audit.query({eventType:'library.entry_curated'})).toHaveLength(1);
    });
    for(const opts of [{legacy:true},{frozen:true},{exiled:true},{wrongTerm:true},{duplicate:true},{entryChanged:true}])it(`refuses ${Object.keys(opts)[0]} without effect receipt`,async()=>{
        const f=fixture(opts);const audit=new AuditChain();
        await expect(applyCuration(f.pool,audit,'genesis',ME,ID,grant(),()=>15)).rejects.toThrow();
        expect(f.state.committed).toBe(false);expect(f.state.receipt).toBeNull();expect(audit.query({eventType:'library.entry_curated'})).toHaveLength(0);
    });
    it('rejects expired term and rolls back if term elapsed before commit',async()=>{
        const f=fixture();const audit=new AuditChain();let reads=0;
        await expect(applyCuration(f.pool,audit,'genesis',ME,ID,grant(),()=>++reads===1?19:20)).rejects.toThrow('curation_term_changed');
        expect(f.state.rolledback).toBe(true);expect(f.state.entry.status).toBe('published');expect(f.state.receipt).toBeNull();
        expect(await curationTerm(f.pool,'genesis',ME,20)).toBeNull();
    });
    it('rejects ignored fields and ambiguous editorial input',()=>{
        expect(curationGrant({...grant(),private_payload:'private'})).toBeNull();
        expect(curationGrant({...grant('link'),expected_related_sha256:null})).toBeNull();
        expect(curationGrant(grant())).toEqual(grant());
    });
});

it('P-CASSTANDING-01 / P-CURDUTY-01/02 generated current-term and exact projection transition',async()=>{
    const seed=Number(process.env.PBT_SEED??1729),numRuns=Number(process.env.PBT_RUNS??1000);
    await fc.assert(fc.asyncProperty(fc.integer({min:0,max:40}),fc.boolean(),fc.boolean(),fc.boolean(),fc.constantFrom('pin','flag','categorize','link'),async(now,role,exact,exiled,action)=>{
        const f=fixture({frozen:!role,exiled});const g=grant(action as CurationGrant['action']);
        if(!exact)g.expected_entry_sha256='0'.repeat(64);
        const valid=role&&!exiled&&exact&&now>=10&&now<20;
        let r:CurationReceipt|undefined;
        try{r=await applyCuration(f.pool,new AuditChain(),'genesis',ME,ID,g,()=>now);}catch{ /* invalid typed projection */ }
        expect(!!r).toBe(valid);
        expect(f.state.committed).toBe(valid);
        if(role) expect(f.conn.query.mock.calls.some(([sql])=>sql.includes('portal_sanction_register')&&sql.includes('FOR UPDATE'))).toBe(true);
        if(valid)expect(r?.result_entry_sha256).toBe(entryHash(f.state.entry));
    }),{seed,numRuns});
});
