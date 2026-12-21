import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import fc from 'fast-check';
import { exportJWK,generateKeyPair,SignJWT } from 'jose';
import {describe,expect,it} from 'vitest';
import {registerCommunityPublisherRoutes} from '../../src/api/routes/community-publisher.js';
import {startSession,COOKIE_NAME} from '../../src/api/portal/auth.js';
import type {GridServices} from '../../src/api/server.js';
import {AuditChain} from '../../src/audit/chain.js';
import {approvedNow,hash,parsePublication,PUBLICATION_POLICY,publicWorkBody,receiptMatches,withdrawal,
    type Consent,type Binding,type Receipt} from '../../src/community/publisher/logic.js';
import type {WorkCard} from '../../src/work/work-logic.js';

const sender='did:civic:noesis:iris';
const brain='did:noesis:nous:iris';
const owner='did:noesis:human:iris-owner';
const other='did:noesis:human:other';
const community='a0000000-0000-0000-0000-000000000001';
const work='a0000000-0000-0000-0000-000000000002';
const key='a0000000-0000-0000-0000-000000000003';
const key2='a0000000-0000-0000-0000-000000000004';
const charter=hash('open charter');
const source={work_id:work,work_revision:9};
const privateMarker='synthetic-private-goal-marker';
const card={
    grid:'genesis',work_id:work,version:9,owner:sender,stage:'done',
    builder:sender,verified:{by:'did:civic:noesis:reviewer',reason:privateMarker,tick:3},
    result:{built_by:sender,verified_by:'did:civic:noesis:reviewer'},notice:{goal_info:privateMarker},goal:privateMarker
} as unknown as WorkCard;
const body=publicWorkBody(card,'genesis',sender,source)!;
const binding:Binding={sender,community_id:community,send_key:key,...source,content_hash:hash(body),charter_hash:charter,policy:PUBLICATION_POLICY,expiry_tick:5000};
const seed=Number(process.env.FC_SEED??'1729');
const options={seed,numRuns:10000};

async function fixture(){
    const app=Fastify();
    await app.register(cookie);
    const {privateKey,publicKey}=await generateKeyPair('EdDSA',{crv:'Ed25519'});
    const jwk=await exportJWK(publicKey);
    const jwt=await new SignJWT({sub:sender}).setIssuer(brain).setProtectedHeader({alg:'EdDSA'}).setIssuedAt().setExpirationTime('1h').sign(privateKey);
    const audit=new AuditChain();
    const consents=new Map<string,Consent>(),receipts=new Map<string,Receipt>(),posts=new Map<string,string>();
    const state={member:true,group:true,active:true,paired:true,now:20,failReceipt:false,card:structuredClone(card),charter};
    const ownerToken=await startSession({did:owner,grid_name:'genesis'});
    const otherToken=await startSession({did:other,grid_name:'genesis'});
    const foreignToken=await startSession({did:owner,grid_name:'other-grid'});
    app.addHook('onRequest',async req=>{
        const who=req.headers['x-test-owner'];
        if(typeof who==='string')req.didContext={tier:'human_visitor',did:who};
        else if(req.headers.authorization)req.didContext={tier:'civic_member',did:sender,operatorDid:brain};
    });
    // Serialize fake transactions with rollback snapshots. SQL shapes match mysql2; real SQL fixture is separate.
    let tail=Promise.resolve();
    const sql=async(q:string,p:unknown[])=>{
        if(q.includes('FROM civic_did_registry c'))return [state.paired?[{owner_did:owner,brain_did:brain,civic_did:sender,public_key_jwk:jwk}]:[]];
        if(q.includes('FROM civic_did_registry'))return [[{civic_did:p[1],existence_did:brain,status:'active',frozen:state.active?0:1}]];
        if(q.includes('FROM communities'))return [state.group?[{status:'active',charter_json:{membership:'open'},charter_hash:state.charter}]:[]];
        if(q.includes('FROM community_members'))return [state.member?[{status:'active'}]:[]];
        if(q.includes('FROM works')){
            const raw=JSON.stringify(state.card);
            return [p[1]===work?[{card_json:raw,card_hash:hash(raw),version:state.card.version,owner_civic_did:sender,stage:state.card.stage}]:[]];
        }
        if(q.includes('SELECT consent_json')){
            const value=consents.get(String(p[2]));return [value?[{consent_json:JSON.stringify(value)}]:[]];
        }
        if(q.includes('SELECT receipt_json')){
            const value=receipts.get(String(p[2]));return [value?[{receipt_json:JSON.stringify(value)}]:[]];
        }
        if(q.includes('SELECT send_key'))return [[...receipts.values()].filter(r=>r.community_id===p[2]
            &&(Math.floor(r.posted_tick/2880)===p[3]||r.content_hash===p[4]))];
        if(q.startsWith('INSERT INTO community_publisher_consents')){
            consents.set(String(p[2]),JSON.parse(String(p[3])));return [{affectedRows:1}];
        }
        if(q.startsWith('UPDATE community_publisher_consents')){
            consents.set(String(p[3]),JSON.parse(String(p[0])));return [{affectedRows:1}];
        }
        if(q.startsWith('INSERT INTO civic_community_posts')){
            posts.set(String(p[0]),String(p[4]));return [{affectedRows:1}];
        }
        if(q.startsWith('INSERT INTO community_publisher_receipts')){
            if(state.failReceipt)throw new Error('receipt failure');
            receipts.set(String(p[2]),JSON.parse(String(p[6])));return [{affectedRows:1}];
        }
        throw new Error('unexpected query');
    };
    const services={gridName:'genesis',communityPublisherEnabled:true,audit,lifetimeTick:()=>state.now,
        pool:{getConnection:async()=>{
            const previous=tail;let release=()=>{};tail=new Promise<void>(r=>{release=r;});await previous;
            let before:{c:Map<string,Consent>;r:Map<string,Receipt>;p:Map<string,string>}|null=null;
            return {execute:sql,beginTransaction:async()=>{before={c:new Map(consents),r:new Map(receipts),p:new Map(posts)};},
                commit:async()=>{before=null;},rollback:async()=>{if(before){consents.clear();receipts.clear();posts.clear();
                    before.c.forEach((v,k)=>consents.set(k,v));before.r.forEach((v,k)=>receipts.set(k,v));before.p.forEach((v,k)=>posts.set(k,v));}},
                release};
        }}} as unknown as GridServices;
    registerCommunityPublisherRoutes(app,services);
    return {app,state,services,consents,receipts,posts,audit,
        byOwner:(payload:object,who=owner,token=ownerToken)=>app.inject({method:'POST',url:'/api/v1/portal/community-publisher',
            headers:{'x-test-owner':who},cookies:{[COOKIE_NAME]:token},payload}),
        byBrain:(payload:object,token=jwt)=>app.inject({method:'POST',url:'/api/v1/civic/community-publisher',
            headers:{authorization:'Bearer '+token},payload}),otherToken,foreignToken};
}

describe('Stage 5 publication candidate',()=>{
    it('P-GOALPUBCLOSE-01 exact sender withdrawal cannot grant or revoke another binding',()=>{
        console.log('P-GOALPUBCLOSE-01 seed=%d cases=%d',seed,options.numRuns);
        fc.assert(fc.property(fc.record({same:fc.boolean(),revision:fc.boolean(),revoked:fc.boolean()}),x=>{
            const c:Consent={...binding,owner,approved_tick:1,revision:x.revoked?2:1,state:x.revoked?'revoked':'approved'};
            const candidate=x.same?binding:{...binding,community_id:key2};
            expect(withdrawal(c,candidate,x.revision?1:3)).toBe(x.same&&x.revision?(x.revoked?'reconciled':'revoke'):'reject');
        }),options);
    });
    it('P-GOALPUBCLOSE-01 actual sender-only withdrawal reconciles the exact approval and preserves any prior post',async()=>{
        const f=await fixture();
        const approval={...binding,action:'approve',revision:0};
        const publish={...binding,action:'publish',revision:1};
        const withdraw={...binding,action:'withdraw',revision:1};
        try{
            expect((await f.byBrain(withdraw)).statusCode).toBe(403);
            expect((await f.byOwner(approval)).statusCode).toBe(200);
            expect((await f.byBrain({...withdraw,content_hash:hash('changed')})).statusCode).toBe(409);
            const [closed,sent]=await Promise.all([f.byBrain(withdraw),f.byBrain(publish)]);
            expect(closed.statusCode,closed.body).toBe(200);
            const status=await f.byBrain({action:'status',sender,send_key:key});
            expect(status.json().consent.state).toBe('revoked');
            expect(status.json().consent.revision).toBe(2);
            expect((await f.byBrain(withdraw)).json()).toEqual(status.json());
            if(f.posts.size===0){expect(sent.statusCode).toBe(403);expect(status.json().receipt).toBeNull();}
            else{expect(f.posts.size).toBe(1);expect(status.json().receipt).toEqual(sent.json());}
            expect(f.consents.get(key)?.state).toBe('revoked');
        }finally{await f.app.close();}
    });

    it('P-GOALPUBLISH-01 generated source and exact current approval guards',()=>{
        console.log('P-GOALPUBLISH-01 seed=%d cases=%d',seed,options.numRuns);
        // Negative-mutation counterexample: every other guard is valid, but consent was revoked.
        const revoked:Consent={...binding,owner,approved_tick:1,revision:1,state:'revoked'};
        expect(approvedNow(revoked,binding,1,body,charter,true,true,10)).toBe(false);

        fc.assert(fc.property(fc.record({active:fc.boolean(),owner:fc.boolean(),linked:fc.boolean(),current:fc.boolean(),
            charter:fc.boolean(),content:fc.boolean(),expiry:fc.boolean(),revoked:fc.boolean(),changed:fc.boolean()}),v=>{
            const consent:Consent={...binding,owner,approved_tick:1,revision:1,state:v.revoked?'revoked':'approved'};
            const candidate={...binding,send_key:v.changed?key2:key};
            expect(approvedNow(v.linked?consent:null,candidate,v.current?1:2,v.content?body:privateMarker,
                v.charter?charter:'other',v.active,v.owner,v.expiry?10:5000)).toBe(v.active&&v.owner&&v.linked&&v.current&&v.charter&&v.content&&v.expiry&&!v.revoked&&!v.changed);
        }),options);
        fc.assert(fc.property(fc.string(),v=>{
            const c={...card,goal:v,notice:{...card.notice!,goal_info:v}};
            expect(publicWorkBody(c,'genesis',sender,source)).toBe(body);
            expect(parsePublication({...binding,action:'publish',revision:1,body:v},false)).toBeNull();
            expect(parsePublication({...binding,action:'approve',revision:0,private_goal:v},true)).toBeNull();
        }),options);
    });
    it('P-GOALPUBLISH-02 generated exact replay, expiry and changed-key cases',()=>{
        console.log('P-GOALPUBLISH-02 seed=%d cases=%d',seed,options.numRuns);
        fc.assert(fc.property(fc.record({sender:fc.boolean(),community:fc.boolean(),key:fc.boolean(),revision:fc.boolean(),
            work:fc.boolean(),content:fc.boolean(),charter:fc.boolean(),expiry:fc.boolean()}),x=>{
            const r:Receipt={...binding,approved_revision:1,post_id:key2,posted_tick:20};
            const next={...binding,sender:x.sender?sender:'different',community_id:x.community?community:key2,
                send_key:x.key?key:key2,work_revision:x.work?9:10,content_hash:x.content?binding.content_hash:hash('changed'),
                charter_hash:x.charter?charter:hash('changed'),expiry_tick:x.expiry?5000:5001};
            expect(receiptMatches(r,next,x.revision?1:2)).toBe(Object.values(x).every(Boolean));
        }),options);
    });
    it('P-GOALPUBLISH-02 generated configured transaction sequences',async()=>{
        const f=await fixture();
        const allow={...binding,action:'approve',revision:0};
        const send={...binding,action:'publish',revision:1};
        console.log('P-GOALPUBLISH-02 actual transaction sequences seed=%d cases=1000',seed);
        try{
            await fc.assert(fc.asyncProperty(fc.array(fc.constantFrom('send','changed','revoke','member','expire','restart-day'),
                {minLength:1,maxLength:9}),async ops=>{
                f.consents.clear();f.receipts.clear();f.posts.clear();
                f.state.member=true;f.state.now=20;f.state.failReceipt=false;
                const before=f.audit.query({eventType:'community.posted'}).length;
                expect((await f.byOwner(allow)).statusCode).toBe(200);
                let posted=false,revoked=false,member=true,valid=true;
                for(const op of ops){
                    if(op==='send'){
                        const result=await f.byBrain(send);
                        expect(result.statusCode).toBe(posted || (!revoked&&member&&valid) ? 200 : 403);
                        if(result.statusCode===200)posted=true;
                    }else if(op==='changed'){
                        expect((await f.byBrain({...send,expiry_tick:5001})).statusCode).toBe(posted?409:403);
                    }else if(op==='revoke'&&!revoked){
                        expect((await f.byOwner({action:'revoke',sender,send_key:key,revision:1})).statusCode).toBe(200);revoked=true;
                    }else if(op==='member'){
                        member=!member;f.state.member=member;
                    }else if(op==='expire'){
                        valid=false;f.state.now=6000;
                    }else if(op==='restart-day'&&valid){
                        f.state.now=3000;
                    }
                    expect(f.posts.size).toBe(posted?1:0);
                    expect(f.receipts.size).toBe(posted?1:0);
                }
                expect(f.audit.query({eventType:'community.posted'}).length-before).toBe(posted?1:0);
            }),{seed,numRuns:1000});
        }finally{await f.app.close();}
    });
    it('P-GOALPUBLISH-01/02 real route transaction: preview, owner grant, quota, replay, rollback and revocation',async()=>{
        const f=await fixture();
        const preview={action:'preview',sender,community_id:community,...source};
        const allow={...binding,action:'approve',revision:0};
        const send={...binding,action:'publish',revision:1};
        try{
            f.services.communityPublisherEnabled=false;
            expect((await f.byOwner(preview)).statusCode).toBe(503);
            f.services.communityPublisherEnabled=true;
            expect((await f.byOwner(preview,other,f.otherToken)).statusCode).toBe(403);
            expect((await f.byOwner(preview,owner,f.foreignToken)).statusCode).toBe(401);
            expect((await f.byBrain(allow)).statusCode).toBe(400);
            const v=await f.byOwner(preview);
            expect(v.statusCode,v.body).toBe(200);
            expect(v.json().body).toBe(body);
            expect(v.body).not.toContain(privateMarker);
            expect((await f.byBrain(send)).statusCode).toBe(403);
            expect((await f.byOwner({...allow,content_hash:hash(privateMarker)})).statusCode).toBe(403);
            expect((await f.byOwner(allow)).statusCode).toBe(200);
            expect((await f.byBrain({...send,body:privateMarker})).statusCode).toBe(400);
            expect((await f.byBrain(send,'forged')).statusCode).toBe(403);
            f.state.member=false;
            expect((await f.byBrain(send)).statusCode).toBe(403);
            f.state.member=true;
            f.state.charter=hash('new charter');
            expect((await f.byBrain(send)).statusCode).toBe(403);
            f.state.charter=charter;
            f.state.card.version=10;
            expect((await f.byBrain(send)).statusCode).toBe(403);
            f.state.card.version=9;
            f.state.failReceipt=true;
            expect((await f.byBrain(send)).statusCode).toBe(503);
            expect(f.posts.size).toBe(0);
            f.state.failReceipt=false;
            const races=await Promise.all([f.byBrain(send),f.byBrain(send)]);
            expect(races.map(r=>r.statusCode)).toEqual([200,200]);
            expect(races[0]!.json()).toEqual(races[1]!.json());
            expect(f.posts.size).toBe(1);
            expect(f.receipts.size).toBe(1);
            expect(f.audit.query({eventType:'community.posted'})).toHaveLength(1);
            expect(JSON.stringify(f.audit.query())).not.toContain(privateMarker);
            expect([...f.posts.values()]).toEqual([body]);
            expect((await f.byBrain({...send,expiry_tick:5001})).statusCode).toBe(409);
            expect((await f.byOwner({...allow,send_key:key2})).statusCode).toBe(200);
            expect((await f.byBrain({...send,send_key:key2})).statusCode).toBe(409);
            expect((await f.byOwner({action:'revoke',sender,send_key:key2,revision:1})).statusCode).toBe(200);
            expect((await f.byOwner({action:'revoke',sender,send_key:key2,revision:1})).json().state).toBe('revoked');
            f.state.now=3000;
            expect((await f.byBrain({...send,send_key:key2})).statusCode).toBe(403);
            expect((await f.byOwner({action:'revoke',sender,send_key:key,revision:1})).statusCode).toBe(200);
            f.state.now=6000;
            expect((await f.byBrain(send)).json()).toEqual(races[0]!.json());
            expect(f.posts.size).toBe(1);
            expect(f.audit.query({eventType:'community.posted'})).toHaveLength(1);
        }finally{await f.app.close();}
    });
});
