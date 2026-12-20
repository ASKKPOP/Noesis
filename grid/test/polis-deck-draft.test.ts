import { expect,it } from 'vitest';
import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
import { AuditChain } from '../src/audit/chain.js';
import { buildGenesisCoreParcels } from '../src/civic/parcel-store.js';
import { deckParcels } from '../src/civic/founding-law.js';
import { InMemoryGovBillStore } from '../src/gov/gov-bill-store.js';
import { registerGovRoutes } from '../src/api/routes/gov.js';
import { registerPolisBillsRoute } from '../src/api/routes/polis-bills.js';
import type { GridServices } from '../src/api/server.js';
const DID='did:civic:noesis:drafter';
it('P-DECKDRAFT-01/02/03 uses only lawful missing rooms, immutable current source and own receipt',async()=>{
    const store=new InMemoryGovBillStore('genesis'),audit=new AuditChain(),app=Fastify();
    const parcels=new Map(buildGenesisCoreParcels('genesis').map(p=>[p.id,p]));
    const open: {body_text:string}[]=[];
    let exileGrid:string|null=null;
    const services={gridName:'genesis',govStore:store,audit,currentTick:()=>10,
        pool:{query:async()=>[exileGrid?[{grid_name:exileGrid,kind:'exile'}]:[],[]]},
        civicDidStore:{get:async(_g:string,did:string)=>({status:'active',frozen:false,existenceDid:did.endsWith('human')?'did:noesis:human:human':'did:noesis:nous:drafter'})},
        parcels:{registry:{list:()=>[...parcels.values()]}},governance:{store:{getOpenProposals:async()=>open}}} as unknown as GridServices;
    app.addHook('onRequest',async req=>{const did=req.headers['x-test-did'] as string??DID;req.didContext={did,tier:'civic_member',operatorDid:did.endsWith('human')?'did:noesis:human:human':'did:noesis:nous:drafter'}});
    await registerGovRoutes(app,services);registerPolisBillsRoute(app,services);await app.ready();
    const get=(did=DID,key?:string)=>app.inject({method:'GET',url:'/api/v1/polis/bills?draft_cas=1'+(key?`&receipt_operation_key=${key}`:''),headers:{'x-test-did':did}});
    const post=(payload:object,did=DID)=>app.inject({method:'POST',url:'/api/v1/gov/bill/draft',payload,headers:{'x-test-did':did}});
    try{
        const candidates=(await get()).json().candidates;
        expect(candidates).toHaveLength(2);expect(candidates[0].candidate.missing_rooms).toHaveLength(52);
        expect((await get('did:civic:noesis:human')).statusCode).toBe(403);
        const chosen=candidates[0],key=randomUUID();
        const body={draft_cas_version:1,operation_key:key,expected_candidate_sha256:chosen.candidate_sha256,title:chosen.candidate.title,body:chosen.candidate.body,category:chosen.candidate.category};
        expect((await post({...body,body:'arbitrary unlawful text'})).statusCode).toBe(409);
        expect((await post(body,'did:civic:noesis:human')).statusCode).toBe(403);
        exileGrid='GENESIS';expect((await get()).statusCode).toBe(403);expect((await post(body)).statusCode).toBe(403);
        exileGrid='another-grid';expect((await get()).statusCode).toBe(200);exileGrid=null;
        const results=await Promise.all([post(body),post(body)]);
        expect(results.map(r=>r.statusCode).sort()).toEqual([201,409]);
        expect((await store.listBills())).toHaveLength(1);
        const first=results.find(r=>r.statusCode===201)!.json().receipt;
        expect((await get(DID,key)).json().receipt).toEqual(first);
        expect((await get('did:civic:noesis:other',key)).statusCode).toBe(404);
        expect((await get()).json().candidates).toHaveLength(1);
        const second=(await get()).json().candidates[0];
        const secondBody={...body,expected_candidate_sha256:second.candidate_sha256,title:second.candidate.title,body:second.candidate.body,category:second.candidate.category};
        expect((await post(secondBody)).statusCode).toBe(409);
        expect(await store.listBills()).toHaveLength(1);
        open.push({body_text:second.candidate.body});
        expect((await get()).json().candidates).toEqual([]);
        open.length=0;
        for(const parcel of deckParcels('genesis',3,parcels))parcels.set(parcel.id,parcel);
        expect((await get()).json().candidates).toEqual([]);
    }finally{await app.close()}
});

import fc from 'fast-check';
import { equivalentDeck } from '../src/gov/polis-deck-draft.js';
it('P-DECKDRAFT-01 generated precise legal deck projection',()=>{
    const seed=Number(process.env.PBT_SEED??1729),numRuns=Number(process.env.PBT_CASES??1000);
    console.log(`[P-DECKDRAFT-01] seed=${seed} cases=${numRuns}`);
    fc.assert(fc.property(fc.integer({min:1,max:1000000}),fc.boolean(),fc.boolean(),(actual,same,wrong)=>{
        const requested=same?actual:actual+1;
        const body=JSON.stringify({action:wrong?'amend_law':'open_deck',deck:actual});
        expect(equivalentDeck(body,requested)).toBe(!wrong&&actual===requested);
    }),{seed,numRuns});
});
