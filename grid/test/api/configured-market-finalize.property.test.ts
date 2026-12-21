import type { Pool } from 'mysql2/promise';
import fc from 'fast-check';
import { expect,it } from 'vitest';
import { MarketDeclarationStore,type MarketAction } from '../../src/marketplace/configured-declarations.js';
import { TypeBFinalizationStore } from '../../src/typeb/configured-finalization.js';
import { AuditChain } from '../../src/audit/chain.js';
const GRID='genesis',ME='did:civic:noesis:genesis:nous:sponsor',OTHER='did:civic:noesis:genesis:nous:other';
const id='11111111-1111-4111-8111-111111111111',escrow='22222222-2222-4222-8222-222222222222',bid='33333333-3333-4333-8333-333333333333',key='44444444-4444-4444-8444-444444444444';
const ceremony='a'.repeat(32),typeB='did:noesis:nous:typeb:'+'b'.repeat(16),approval='55555555-5555-4555-8555-555555555555';
const seed=Number(process.env.PBT_SEED??1729),numRuns=Number(process.env.PBT_RUNS??1000);
console.log('[P-MKTCAS-01 / P-MKTCAS-02, P-TYPEBFINAL-01 / P-TYPEBFINAL-02] seed=%d cases=%d',seed,numRuns);
const now=20161;
type Input={active:boolean;exile:boolean;foreign:boolean;exact:boolean;expired:boolean;fail:number;otherConfirmed:boolean;dispute:boolean;amount:number;approved:boolean};
function rig(f:Input){
    const data={held:true,buyer:false,seller:f.otherConfirmed,paid:0n,treasury:0n,disputes:0,investigations:0,marketReceipt:null as string|null,issued:false,typeBReceipt:null as string|null};
    let saved={...data},writes=0;
    const write=()=>{if(++writes===f.fail)throw new Error('injected');};
    const conn={async beginTransaction(){saved={...data};writes=0;},async commit(){},async rollback(){Object.assign(data,saved);},release(){},async query(sql:string,params:unknown[]){
        if(sql.startsWith('SET TRANSACTION'))return [[],{}];
        if(sql.includes('FROM civic_did_registry'))return [f.active&&params[0]===GRID&&params[1]===ME?[{existence_did:'did:noesis:nous:sponsor',status:'active',frozen:0}]:[],{}];
        if(sql.includes('FROM portal_sanction_register'))return [f.exile?[{grid_name:GRID,kind:'exile'}]:[],{}];
        if(sql.includes('FROM grid_config'))return [[{config_key:'irs_fee_rate',config_value:'0.02'},{config_key:'market_settlement_timeout_ticks',config_value:'7'}],{}];
        if(sql.includes('FROM marketplace_escrow e'))return [data.held&&params[0]===GRID&&params[1]===ME&&params[2]===ME?[{listing_id:id,escrow_id:escrow,bid_id:bid,title:'Review exact sale',description:'Terms',buyer_civic_did:ME,seller_civic_did:OTHER,seller_business_did:'did:biz:noesis:other',amount_wei:String(f.amount),accepted_at_tick:now-(f.expired?8:1),buyer_confirmed:Number(data.buyer),seller_confirmed:Number(data.seller)}]:[],{}];
        if(sql.includes('FROM market_configured_receipts'))return [params[0]===GRID&&params[1]===ME&&params[2]===key&&data.marketReceipt?[{receipt_json:data.marketReceipt}]:[],{}];
        if(sql.includes('UPDATE marketplace_escrow SET buyer_confirmed=1')){write();data.buyer=true;return [{},{}];}
        if(sql.includes('UPDATE marketplace_escrow SET escrow_status=')){write();data.held=false;return [{},{}];}
        if(sql.includes('INSERT INTO nous_accounts')){write();data.paid+=BigInt(String(params[2]));return [{},{}];}
        if(sql.includes('INSERT INTO civic_treasury')){write();data.treasury+=BigInt(String(params[1]));return [{},{}];}
        if(sql.includes('UPDATE marketplace_listings')){write();return [{},{}];}
        if(sql.includes('FROM civic_treasury'))return [[{balance_wei:data.treasury.toString()}],{}];
        if(sql.includes('INSERT INTO marketplace_disputes')){write();data.disputes++;return [{},{}];}
        if(sql.includes('INSERT INTO police_investigations')){write();data.investigations++;return [{},{}];}
        if(sql.includes('INSERT INTO market_configured_receipts')){write();if(data.marketReceipt)throw Object.assign(new Error('duplicate'),{code:'ER_DUP_ENTRY'});data.marketReceipt=String(params[3]);return [{},{}];}
        if(sql.includes('FROM type_b_registry r JOIN nous_registrations'))return [!data.issued&&f.approved&&params[0]===GRID&&params[1]===ME?[{request_id:ceremony,type_b_did:typeB,sponsor_did:ME,portal_approval_id:approval,brain_key_x:'public-fixture-key',brain_pq_kid:null,filed_lifetime_tick:1,eligible_lifetime_tick:20161,approval_lifetime_tick:20161,bond_amount:1000}]:[],{}];
        if(sql.includes('FROM type_b_finalize_receipts'))return [params[0]===GRID&&params[1]===ME&&params[2]===key&&data.typeBReceipt?[{receipt_json:data.typeBReceipt}]:[],{}];
        if(sql.includes('UPDATE type_b_registry SET status=')){write();data.issued=true;return [{},{}];}
        if(sql.includes('INSERT INTO type_b_finalize_receipts')){write();if(data.typeBReceipt)throw Object.assign(new Error('duplicate'),{code:'ER_DUP_ENTRY'});data.typeBReceipt=String(params[3]);return [{},{}];}
        throw new Error('unhandled SQL '+sql);
    }};
    const pool={query:conn.query.bind(conn),getConnection:async()=>conn} as unknown as Pool;
    return{data,market:new MarketDeclarationStore(pool,()=>null),finalize:new TypeBFinalizationStore(pool,new AuditChain())};
}
const inputs=fc.record({active:fc.boolean(),exile:fc.boolean(),foreign:fc.boolean(),exact:fc.boolean(),expired:fc.boolean(),fail:fc.integer({min:0,max:6}),otherConfirmed:fc.boolean(),dispute:fc.boolean(),amount:fc.integer({min:50,max:1000000}),approved:fc.boolean()});
it('P-MKTCAS-01 / P-MKTCAS-02 exact current party plus atomic settlement/freeze and own receipt on real Store code',async()=>{
    await fc.assert(fc.asyncProperty(inputs,async f=>{
        const r=rig(f),actor=f.foreign?OTHER:ME,scope=await r.market.scope(GRID,ME,now,id),card=scope?.[0],action:MarketAction=f.dispute?'market_dispute':'market_confirm_settlement';
        const command={market_cas_version:1 as const,operation_key:key,expected_sale_sha256:f.exact&&card?card.sale_sha256:'0'.repeat(64),party:'buyer' as const,declaration:f.dispute?'sale_disputed' as const:'delivery_confirmed' as const};
        const writeCount=f.dispute?4:f.otherConfirmed?6:2;
        const allowed=f.active&&!f.exile&&!f.foreign&&f.exact&&!f.expired&&(f.fail===0||f.fail>writeCount);
        let result=null;try{result=await r.market.apply(GRID,actor,id,command,action,()=>now);}catch(e){expect(String(e)).toContain('injected');}
        expect(Boolean(result)).toBe(allowed);
        expect(Boolean(r.data.marketReceipt)).toBe(allowed);
        expect(r.data.buyer).toBe(allowed&&!f.dispute);
        expect(r.data.disputes).toBe(allowed&&f.dispute?1:0);expect(r.data.investigations).toBe(r.data.disputes);
        expect(r.data.paid+r.data.treasury).toBe(allowed&&!f.dispute&&f.otherConfirmed?BigInt(f.amount):0n);
        expect(r.data.held).toBe(!(allowed&&(f.dispute||f.otherConfirmed)));
        if(result){expect(await r.market.receipt(GRID,ME,key)).toEqual(result.receipt);expect(await r.market.receipt(GRID,OTHER,key)).toBeNull();expect(await r.market.apply(GRID,ME,id,command,action,()=>now)).toBeNull();}
    }),{seed,numRuns});
});
it('P-TYPEBFINAL-01 / P-TYPEBFINAL-02 exact own explicit mature Portal approval plus atomic receipt; stale or foreign held',async()=>{
    await fc.assert(fc.asyncProperty(inputs,async f=>{
        const r=rig(f),actor=f.foreign?OTHER:ME,t=f.expired?now-1:now,scope=await r.finalize.scope(GRID,ME,t,ceremony),card=scope?.[0];
        const cmd={finalization_cas_version:1 as const,operation_key:key,expected_approval_sha256:f.exact&&card?card.approval_sha256:'0'.repeat(64)};
        const allowed=f.active&&!f.exile&&!f.foreign&&f.approved&&!f.expired&&f.exact&&(f.fail===0||f.fail>2);
        let result=null;try{result=await r.finalize.finalize(GRID,actor,ceremony,cmd,()=>t);}catch(e){expect(String(e)).toContain('injected');}
        expect(Boolean(result)).toBe(allowed);expect(r.data.issued).toBe(allowed);expect(Boolean(r.data.typeBReceipt)).toBe(allowed);
        if(result){expect(await r.finalize.receipt(GRID,ME,key)).toEqual(result);expect(await r.finalize.receipt(GRID,OTHER,key)).toBeNull();expect(await r.finalize.finalize(GRID,ME,ceremony,cmd,()=>t)).toBeNull();}
    }),{seed,numRuns});
});

it('retains the exact-scope mutation counterexample for both transactions',async()=>{
    const f={active:true,exile:false,foreign:false,exact:false,expired:false,fail:0,otherConfirmed:true,dispute:false,amount:1000,approved:true};
    const r=rig(f);
    assertNever(await r.market.apply(GRID,ME,id,{market_cas_version:1,operation_key:key,expected_sale_sha256:'0'.repeat(64),party:'buyer',declaration:'delivery_confirmed'},'market_confirm_settlement',()=>now));
    assertNever(await r.finalize.finalize(GRID,ME,ceremony,{finalization_cas_version:1,operation_key:key,expected_approval_sha256:'0'.repeat(64)},()=>now));
    expect(r.data.marketReceipt).toBeNull();expect(r.data.typeBReceipt).toBeNull();
});
function assertNever(value:unknown){expect(value).toBeNull();}
