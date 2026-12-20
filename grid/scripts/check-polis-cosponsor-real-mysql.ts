/** Independent cosponsor role, bill CAS and immutable receipt against real MySQL. */
import { duringPendingExile } from './check-configured-exile-fixture.js';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseConnection } from '../src/db/connection.js';
import { MySqlGovBillStore } from '../src/gov/gov-bill-store.js';
import { cosponsorHash } from '../src/gov/polis-cosponsor.js';

const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
const tag='[check-polis-cosponsor-real-mysql]';
async function main() {
    const db=new DatabaseConnection({host:process.env.MYSQL_HOST??'127.0.0.1',port:Number(process.env.MYSQL_PORT??3306),
        user:process.env.MYSQL_USER??'root',password:process.env.MYSQL_PASSWORD??'root',database:process.env.MYSQL_DATABASE??'noesis_grid'});
    const grid='polis_fixture_'+randomUUID().slice(0,8), author='did:civic:noesis:author', supporter='did:civic:noesis:supporter';
    const store=new MySqlGovBillStore(db.getPool(),grid);
    try {
        // Synthetic registry records in the disposable CI database only.
        await db.execute(`INSERT INTO civic_did_registry(grid_name,civic_did,existence_did,credential_json,status,issued_at_tick)
            VALUES(?,?,?,?,'active',1)`,[grid,supporter,'did:noesis:nous:supporter','{}']);
        const makeBill=async()=>{
            const bill_id=randomUUID(),title='Public synthetic motion',body_text='Exact public proposal';
            await store.insertBill({bill_id,author_civic_did:author,title,title_hash:sha(title),body_text,body_hash:sha(body_text),category:'infrastructure',created_at_tick:2});
            return (await store.getBill(bill_id))!;
        };
        const first=await makeBill(),second=await makeBill(),key=randomUUID();
        const request={bill_id:first.bill_id,civic_did:supporter,operation_key:key,expected_bill_sha256:cosponsorHash(first),tick:3,threshold:2};
        await assert.rejects(store.exactCosponsor({...request,expected_bill_sha256:'f'.repeat(64)}),/bill_projection_mismatch/);
        const attempts=await Promise.allSettled([store.exactCosponsor(request),store.exactCosponsor(request)]);
        const accepted=attempts.filter((r):r is PromiseFulfilledResult<Awaited<ReturnType<typeof store.exactCosponsor>> >=>r.status==='fulfilled');
        assert.equal(accepted.length,1);assert.equal((await store.getBill(first.bill_id))!.cosponsor_count,1);
        assert.deepEqual(await store.ownCosponsorReceipt(supporter,key),accepted[0].value);
        assert.equal(await store.ownCosponsorReceipt(author,key),null);
        await assert.rejects(store.exactCosponsor({...request,bill_id:second.bill_id,expected_bill_sha256:cosponsorHash(second)}),/polis_operation_conflict/);
        assert.equal((await store.getBill(second.bill_id))!.cosponsor_count,0);
        const exileKey=randomUUID();
        await duringPendingExile(db.getPool(),grid,'did:noesis:nous:supporter',async()=>{
            await assert.rejects(store.exactCosponsor({...request,bill_id:second.bill_id,operation_key:exileKey,expected_bill_sha256:cosponsorHash(second)}),/polis_role_changed/);
            assert.equal(await store.ownCosponsorReceipt(supporter,exileKey),null);
            assert.equal((await store.getBill(second.bill_id))!.cosponsor_count,0);
        });
        await db.execute('UPDATE civic_did_registry SET frozen=1 WHERE grid_name=? AND civic_did=?',[grid,supporter]);
        await assert.rejects(store.exactCosponsor({...request,bill_id:second.bill_id,operation_key:randomUUID(),expected_bill_sha256:cosponsorHash(second)}),/polis_role_changed/);
        assert.equal((await store.getBill(second.bill_id))!.cosponsor_count,0);
        console.log(tag,'PASS exact scoped role under lock, same-key duplicate rollback, receipt ownership');
    }finally{await db.close();}
}
void main().catch(error=>{console.error(tag,error);process.exitCode=1;});
