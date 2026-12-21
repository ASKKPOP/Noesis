import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { beginConfiguredStandingTransaction } from '../portal-identity/configured-standing.js';

/** P-CIVICEVIDENCE-03: release only a still Police-owned freeze with no remaining sentence. */
export async function releaseConfiguredFreeze(conn:PoolConnection,grid:string,actor:string,sanction:string):Promise<boolean>{
    const [registry]=await conn.query<RowDataPacket[]>('SELECT configured_police_freeze_owned FROM civic_did_registry WHERE grid_name=BINARY ? AND civic_did=BINARY ? FOR UPDATE',[grid,actor]);
    await conn.query('UPDATE configured_freeze_sentences SET expired=1 WHERE grid_name=BINARY ? AND sanction_id=BINARY ? AND accused_civic_did=BINARY ?',[grid,sanction,actor]);
    if(Number(registry[0]?.configured_police_freeze_owned)!==1)return false;
    const [standing]=await conn.query<RowDataPacket[]>(`SELECT s.sanction_id FROM police_sanctions s
      LEFT JOIN configured_freeze_sentences f ON f.grid_name=s.grid_name AND f.sanction_id=s.sanction_id
      LEFT JOIN police_appeals a ON a.grid_name=s.grid_name AND a.sanction_id=s.sanction_id
      WHERE s.grid_name=BINARY ? AND s.accused_civic_did=BINARY ? AND s.sanction_type='freeze'
      AND (f.sanction_id IS NULL OR f.expired=0) AND (a.status IS NULL OR a.status<>'overturned') FOR UPDATE`,[grid,actor]);
    if(standing.length)return false;
    await conn.query('UPDATE civic_did_registry SET frozen=0,configured_police_freeze_owned=0 WHERE grid_name=BINARY ? AND civic_did=BINARY ?',[grid,actor]);
    return true;
}
/** A lifecycle sweep uses lifetime ticks, with the due row rechecked under lock. */
export async function expireConfiguredFreezes(pool:Pool,grid:string,now:number):Promise<void>{
    if(!Number.isSafeInteger(now)||now<0)return;
    const [rows]=await pool.query<RowDataPacket[]>('SELECT sanction_id,accused_civic_did FROM configured_freeze_sentences WHERE grid_name=BINARY ? AND expired=0 AND expires_lifetime_tick<=? ORDER BY expires_lifetime_tick,sanction_id LIMIT 100',[grid,now]);
    for(const row of rows){
        const conn=await pool.getConnection();
        try{
            await beginConfiguredStandingTransaction(conn);
            const [due]=await conn.query<RowDataPacket[]>('SELECT expires_lifetime_tick FROM configured_freeze_sentences WHERE grid_name=BINARY ? AND sanction_id=BINARY ? AND expired=0 FOR UPDATE',[grid,row.sanction_id]);
            if(due.length===1&&Number(due[0].expires_lifetime_tick)<=now)await releaseConfiguredFreeze(conn,grid,row.accused_civic_did,row.sanction_id);
            await conn.commit();
        }catch(err){await conn.rollback();throw err;}finally{conn.release();}
    }
}
