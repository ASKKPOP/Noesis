/** CI-only real InnoDB same-party, two-party, and Type B finalization transaction evidence. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseConnection } from '../src/db/connection.js';
import { MarketDeclarationStore,type MarketCommand } from '../src/marketplace/configured-declarations.js';
import { TypeBRegistryStore } from '../src/typeb/type-b-registry-store.js';
import { TypeBFinalizationStore } from '../src/typeb/configured-finalization.js';
import { NousRegistrationStore } from '../src/portal-workflows/nous-registration-store.js';
import { AuditChain } from '../src/audit/chain.js';
async function main(){
    const db=new DatabaseConnection({host:process.env.MYSQL_HOST??'127.0.0.1',port:Number(process.env.MYSQL_PORT??3306),user:process.env.MYSQL_USER??'root',password:process.env.MYSQL_PASSWORD??'root',database:process.env.MYSQL_DATABASE??'noesis_grid'});
    const grid='market_final_'+randomUUID().slice(0,8),buyer='did:civic:noesis:buyer',seller='did:civic:noesis:seller',other='did:civic:noesis:other',now=20161,audit=new AuditChain();
    try{
        for(const did of [buyer,seller,other])await db.execute(`INSERT INTO civic_did_registry(grid_name,civic_did,existence_did,credential_json,status,issued_at_tick) VALUES(?,?,?,?,'active',1)`,[grid,did,'did:noesis:nous:'+did.split(':').at(-1),'{}']);
        const store=new MarketDeclarationStore(db.getPool(),()=>({parcel_id:'fixture-shop',bps:300,wei:30n}));
        async function sale(){const id=randomUUID(),bid=randomUUID();await db.execute(`INSERT INTO marketplace_listings(listing_id,grid_name,seller_civic_did,seller_business_did,title,description,price_wei,category,status,created_at_tick,expires_at_tick) VALUES(?,?,?,?,'Fixture','Exact terms',1000,'work','accepted',1,?)`,[id,grid,seller,'did:biz:noesis:seller',now+100]);await db.execute(`INSERT INTO marketplace_bids(bid_id,listing_id,grid_name,bidder_civic_did,offer_price_wei,status,placed_at_tick) VALUES(?,?,?,?,1000,'accepted',1)`,[bid,id,grid,buyer]);await db.execute(`INSERT INTO marketplace_escrow(escrow_id,listing_id,bid_id,grid_name,buyer_civic_did,seller_civic_did,amount_wei,accepted_at_tick) VALUES(?,?,?,?,?,?,1000,?)`,[randomUUID(),id,bid,grid,buyer,seller,now-1]);return id;}
        const id=await sale();
        const command=async(actor:string,party:'buyer'|'seller',declaration:MarketCommand['declaration'])=>({market_cas_version:1 as const,operation_key:randomUUID(),party,declaration,expected_sale_sha256:(await store.scope(grid,actor,now,id))![0].sale_sha256});
        const b=await command(buyer,'buyer','delivery_confirmed'),s=await command(seller,'seller','delivery_confirmed');
        assert.equal(await store.apply(grid,other,id,b,'market_confirm_settlement',()=>now),null);
        const first=await Promise.all([store.apply(grid,buyer,id,b,'market_confirm_settlement',()=>now),store.apply(grid,buyer,id,b,'market_confirm_settlement',()=>now)]);
        assert.equal(first.filter(Boolean).length,1);assert.equal(first.find(Boolean)!.receipt.status,'confirmed');
        assert.equal(await store.apply(grid,seller,id,s,'market_confirm_settlement',()=>now),null);
        const updated=await command(seller,'seller','delivery_confirmed');
        const second=await Promise.all([store.apply(grid,seller,id,updated,'market_confirm_settlement',()=>now),store.apply(grid,seller,id,updated,'market_confirm_settlement',()=>now)]);
        assert.equal(second.filter(Boolean).length,1);assert.equal(second.find(Boolean)!.receipt.seller_payout_wei,'950');
        assert.deepEqual(await store.receipt(grid,seller,updated.operation_key),second.find(Boolean)!.receipt);assert.equal(await store.receipt(grid,buyer,updated.operation_key),null);
        const paid=await db.query<{balance_wei:string}>(`SELECT balance_wei FROM nous_accounts WHERE grid_name=? AND civic_did=?`,[grid,seller]);assert.equal(String(paid[0].balance_wei),'950');
        const id2=await sale(),scope=(await store.scope(grid,buyer,now,id2))![0];const d:MarketCommand={market_cas_version:1,operation_key:randomUUID(),party:'buyer',declaration:'sale_disputed',expected_sale_sha256:scope.sale_sha256};
        const disputed=await Promise.all([store.apply(grid,buyer,id2,d,'market_dispute',()=>now),store.apply(grid,buyer,id2,d,'market_dispute',()=>now)]);assert.equal(disputed.filter(Boolean).length,1);const r=disputed.find(Boolean)!.receipt;
        assert.equal(r.status,'disputed');assert.equal((await db.query(`SELECT status FROM police_investigations WHERE grid_name=? AND investigation_id=?`,[grid,r.investigation_id])).length,1);
        await db.execute(`INSERT INTO nous_accounts(grid_name,civic_did,balance_wei,session_cap_wei,session_expiry,created_at,updated_at) VALUES(?,?,5000,0,0,1,1)`,[grid,buyer]);
        const registry=new TypeBRegistryStore(db.getPool(),audit);
        const posting={gridName:grid,sponsorDid:buyer,purpose:'Fixture',bondAmount:1000,activeTypeBCount:0,tick:1,lifetimeTick:1};
        const posted=await registry.postSponsorBond(posting);assert(posted);
        const {requestId:request,typeBDid:typeB}=posted;
        await assert.rejects(registry.postSponsorBond(posting));
        const balance=await db.query<{balance_wei:string}>(`SELECT balance_wei FROM nous_accounts WHERE grid_name=? AND civic_did=?`,[grid,buyer]);assert.equal(String(balance[0].balance_wei),'4000');
        const treasury=await db.query<{balance_wei:string}>(`SELECT balance_wei FROM civic_treasury WHERE grid_name=?`,[grid]);assert.equal(String(treasury[0].balance_wei),'1050');
        const registrations=new NousRegistrationStore(db.getPool(),audit),finalize=new TypeBFinalizationStore(db.getPool(),audit);
        const filing={type:'B' as const,registrantDid:request,nousDid:typeB,targetGrid:grid,tick:1,brainKeyX:'z'.repeat(43),typeBSponsor:buyer};
        await assert.rejects(registrations.request({...filing,typeBSponsor:other}));
        const filed=await Promise.allSettled([registrations.request(filing),registrations.request({...filing,tick:2})]);
        const wins=filed.filter((r):r is PromiseFulfilledResult<{requestId:string}>=>r.status==='fulfilled');assert.equal(wins.length,1);
        const registration=wins[0].value.requestId;
        assert.equal((await registrations.preScreen({requestId:registration,targetGrid:grid,pass:true,tick:now})).ok,true);
        assert.deepEqual(await finalize.scope(grid,buyer,now),[]);assert.equal(await registrations.approvedBrainKeys(grid,typeB),undefined);
        assert.equal((await registrations.polisReview({requestId:registration,targetGrid:grid,decision:'approve',tick:now})).ok,false);
        assert.equal((await registrations.polisReview({requestId:registration,targetGrid:grid,decision:'approve',tick:now,typeBApproval:{sponsor:other,lifetime:()=>now}})).ok,false);
        // The real target approval transition follows the already-forwarded Portal fixture.
        const result=await registrations.polisReview({requestId:registration,targetGrid:grid,decision:'approve',tick:now,typeBApproval:{sponsor:buyer,lifetime:()=>now}});assert.equal(result.ok,true);
        assert.equal(await registrations.approvedBrainKeys(grid,typeB),undefined);
        const own=await finalize.scope(grid,buyer,now,request);assert.equal(own?.length,1);
        const cmd={finalization_cas_version:1 as const,operation_key:randomUUID(),expected_approval_sha256:own![0].approval_sha256};
        assert.equal(await finalize.finalize(grid,other,request,cmd,()=>now),null);
        const finalized=await Promise.all([finalize.finalize(grid,buyer,request,cmd,()=>now),finalize.finalize(grid,buyer,request,cmd,()=>now)]);assert.equal(finalized.filter(Boolean).length,1);
        assert.deepEqual(await finalize.receipt(grid,buyer,cmd.operation_key),finalized.find(Boolean));
        assert.equal(await finalize.receipt(grid,other,cmd.operation_key),null);assert.equal((await registrations.approvedBrainKeys(grid,typeB))?.x,'z'.repeat(43));
        assert.equal((await db.query(`SELECT civic_did FROM civic_did_registry WHERE grid_name=? AND existence_did=?`,[grid,typeB])).length,0);
        assert.equal(await registrations.approvedSponsor(grid,typeB),null);
        console.log('[check-configured-market-finalize-real-mysql] PASS exact same-party receipt, atomic two-party money, dispute investigation, Portal approval and one Type B finalization');
    }finally{await db.close();}
}
void main().catch(e=>{console.error(e);process.exitCode=1;});
