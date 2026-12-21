import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { argumentOpen, eligibleCosponsors, hearingHash, hearingProjection, mayClose, validArgument } from '../src/gov/polis-automatic-hearing.js';
import { cosponsorHash } from '../src/gov/polis-cosponsor.js';
import type { BillRow } from '../src/gov/gov-bill-store.js';
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
const id='11111111-1111-4111-8111-111111111111',session='22222222-2222-4222-8222-222222222222';
const bill=(body:string):BillRow=>({grid_name:'genesis',bill_id:id,author_civic_did:'did:civic:noesis:author',category:'zoning',title:'Title',title_hash:sha('Title'),body_text:body,body_hash:sha(body),status:'in_session',cosponsor_count:2,proposal_id:null,created_at_tick:0});
const seed=Number(process.env.PBT_SEED??1729),numRuns=Number(process.env.PBT_RUNS??1000);
describe('automatic legislative hearing laws',()=>{
    it('P-POLISAUTO-01 distinct active Nous only',()=>{
        console.log(`[P-POLISAUTO-01] seed=${seed} cases=${numRuns}`);
        const actor=fc.option(fc.constantFrom('a','b','c','d','e'),{nil:null});
        fc.assert(fc.property(actor,fc.array(actor),fc.integer({min:0,max:8}), (author,sponsors,threshold)=>{
            const unique=sponsors.filter((x,i)=>x!==null&&x!==author&&sponsors.indexOf(x)===i).length;
            expect(eligibleCosponsors(author,sponsors,threshold)).toBe(author!==null&&threshold>=2&&unique>=threshold);
        }),{seed,numRuns});
    });
    it('P-POLISAUTO-02 inclusive deadline, monotonic closure and no closed argument',()=>{
        console.log(`[P-POLISAUTO-02] seed=${seed} cases=${numRuns}`);
        // Regression: deliberate >= mutation shrank to opened=5, window=5, now=10.
        expect(mayClose(10,10)).toBe(false);
        fc.assert(fc.property(fc.nat(2000),fc.integer({min:1,max:100}),fc.nat(2200),fc.boolean(),(opened,window,now,closed)=>{
            const deadline=opened+window,b=bill('{}'),h={session_id:session,bill_id:id,bill_sha256:cosponsorHash(b),opened_tick:opened,deadline_tick:deadline,closed_tick:closed?deadline+1:null};
            const view=hearingProjection(h,b)!;expect(view).not.toBeNull();
            expect(argumentOpen(view,now)).toBe(!closed&&opened<=now&&now<=deadline);
            expect(mayClose(deadline,now)).toBe(now>deadline);
        }),{seed,numRuns});
    });
    it('P-POLISAUTO-03 P-POLISAUTO-04 exact immutable hearing and no extra model text',()=>{
        console.log(`[P-POLISAUTO-03/04] seed=${seed} cases=${numRuns}`);
        fc.assert(fc.property(fc.string({minLength:1,maxLength:20}),fc.boolean(),fc.boolean(),fc.boolean(),fc.string(),(text,changed,linked,closed,argument)=>{
            const b=bill(text),h={session_id:session,bill_id:id,bill_sha256:cosponsorHash(b),opened_tick:10,deadline_tick:20,closed_tick:closed?21:null};
            const before=hearingProjection(h,b);expect(before).not.toBeNull();
            const actual={...b,body_text:changed?text+'!':text,proposal_id:linked?id:null};
            const after=hearingProjection(h,actual);
            expect(after!==null).toBe(!changed&&!linked);
            if(after)expect(hearingHash(after)).toBe(hearingHash(before!));
            expect(validArgument(argument)).toBe(argument==='I support this exact bill as written.'||argument==='I oppose this exact bill as written.');
        }),{seed,numRuns});
    });
});
