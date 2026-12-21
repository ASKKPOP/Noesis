import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { bondSponsorNous } from '../typeb/type-b-registry-store.js';
import { beginConfiguredStandingTransaction } from '../portal-identity/configured-standing.js';
import { creditAccountOnConn, creditTreasuryWeiOnConn } from '../economy/wei-ops.js';
import { normalizeGridConfigNumber, parseGridConfigNumber } from '../util/grid-config-value.js';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const marketId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
export type MarketAction = 'market_confirm_settlement' | 'market_dispute';
export type MarketCommand = {market_cas_version: 1; operation_key: string; expected_sale_sha256: string; party: 'buyer'|'seller'; declaration: 'delivery_confirmed'|'sale_disputed'};
export function marketCommand(value: unknown, action: MarketAction): MarketCommand | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const v = value as Record<string, unknown>;
    if (Object.keys(v).sort().join(',') !== 'declaration,expected_sale_sha256,market_cas_version,operation_key,party' ||
        v.market_cas_version !== 1 || !marketId(v.operation_key) || typeof v.expected_sale_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(v.expected_sale_sha256) ||
        (v.party !== 'buyer' && v.party !== 'seller') || v.declaration !== (action === 'market_confirm_settlement' ? 'delivery_confirmed' : 'sale_disputed')) return null;
    return v as MarketCommand;
}
export type ZoneCharge = {parcel_id: string; bps: number; wei: bigint};
type Zone = (seller: string, amount: number) => ZoneCharge | null;
const SELECT = `SELECT e.*,l.seller_business_did,l.title,l.description FROM marketplace_escrow e JOIN marketplace_listings l
  ON e.grid_name=l.grid_name AND e.listing_id=l.listing_id WHERE e.grid_name=BINARY ? AND e.escrow_status='held' AND l.status='accepted'
  AND (e.buyer_civic_did=BINARY ? OR e.seller_civic_did=BINARY ?)`;
async function fee(db: Pool|PoolConnection, grid: string, locked: boolean): Promise<{bps:number;timeout:number} | null> {
    const [rows] = await db.query<RowDataPacket[]>(`SELECT config_key,config_value FROM grid_config WHERE grid_name=BINARY ? AND config_key IN ('irs_fee_rate','market_settlement_timeout_ticks') ORDER BY config_key${locked?' FOR UPDATE':''}`, [grid]);
    const raw = rows.find(r=>r.config_key==='irs_fee_rate');
    const n = raw ? parseGridConfigNumber(raw.config_value) : 0.02;
    const timeout=normalizeGridConfigNumber(rows.find(r=>r.config_key==='market_settlement_timeout_ticks')?.config_value,7,{integer:true,min:1});
    return n !== null && Number.isFinite(n) && n >= .01 && n <= .03 ? {bps:Math.round(n*10000),timeout} : null;
}
function projection(r: RowDataPacket, did: string, config: {bps:number;timeout:number}, zone: Zone, now: number) {
    const amount = Number(r.amount_wei);
    const accepted = Number(r.accepted_at_tick);
    if (!marketId(r.listing_id)||!marketId(r.escrow_id)||!marketId(r.bid_id)||!Number.isSafeInteger(amount)||amount<=0||!Number.isSafeInteger(accepted)||accepted<0||accepted>now||now-accepted>config.timeout||r.buyer_civic_did===r.seller_civic_did||![0,1].includes(Number(r.buyer_confirmed))||![0,1].includes(Number(r.seller_confirmed))) return null;
    const charge=zone(r.seller_civic_did,amount);
    if(charge && (charge.wei<0n||charge.wei>BigInt(amount)||!Number.isSafeInteger(charge.bps)||charge.bps<0)) return null;
    const sale={listing_id:String(r.listing_id),escrow_id:String(r.escrow_id),bid_id:String(r.bid_id),title:String(r.title),description:String(r.description),buyer_civic_did:String(r.buyer_civic_did),seller_civic_did:String(r.seller_civic_did),seller_business_did:String(r.seller_business_did),party:did===r.buyer_civic_did?'buyer' as const:'seller' as const,amount_wei:String(amount),accepted_at_tick:accepted,buyer_confirmed:Boolean(Number(r.buyer_confirmed)),seller_confirmed:Boolean(Number(r.seller_confirmed)),irs_fee_bps:config.bps,settlement_timeout_ticks:config.timeout,zone_parcel_id:charge?.parcel_id??null,zone_tax_bps:charge?.bps??0,zone_tax_wei:charge?.wei.toString()??'0'};
    return {sale,sale_sha256:hash(JSON.stringify(sale))};
}
export type MarketReceipt = {market_cas_version:1; grid_name:string; civic_did:string; operation_key:string; action:MarketAction; listing_id:string; sale_sha256:string; party:'buyer'|'seller'; declaration:MarketCommand['declaration']; applied_lifetime_tick:number; status:'confirmed'|'settled'|'disputed'; seller_payout_wei:string; irs_fee_wei:string; zone_tax_wei:string; dispute_id:string|null; investigation_id:string|null};
export type MarketEffect = {receipt:MarketReceipt; buyer:string; sellerBusiness:string; amount:number; treasuryAfter:bigint; zone:ZoneCharge|null};
/** P-MKTCAS-01/02: exact scoped party projection, atomic effect and immutable receipt. */
export class MarketDeclarationStore {
    constructor(private pool:Pool,private zone:Zone) {}
    async scope(grid:string,did:string,now:number,target?:string) {
        if (!Number.isSafeInteger(now)||now<0||!await bondSponsorNous(this.pool,grid,did)) return null;
        const bps=await fee(this.pool,grid,false);if(bps===null)return null;
        const [rows]=await this.pool.query<RowDataPacket[]>(SELECT+(target?' AND e.listing_id=BINARY ?':'')+' ORDER BY e.listing_id LIMIT 100',[grid,did,did,...(target?[target]:[])]);
        return rows.map(row=>projection(row,did,bps,this.zone,now)).filter(row=>row!==null);
    }
    async receipt(grid:string,did:string,key:string):Promise<MarketReceipt|null> {
        if(!marketId(key)||!await bondSponsorNous(this.pool,grid,did))return null;
        const [rows]=await this.pool.query<RowDataPacket[]>(`SELECT receipt_json FROM market_configured_receipts WHERE grid_name=BINARY ? AND civic_did=BINARY ? AND operation_key=BINARY ?`,[grid,did,key]);
        return rows[0]?JSON.parse(rows[0].receipt_json):null;
    }
    async apply(grid:string,did:string,id:string,command:MarketCommand,action:MarketAction,lifetime:()=>number):Promise<MarketEffect|null> {
        if(!marketId(id)||!marketCommand(command,action))return null;
        const conn=await this.pool.getConnection();
        try{
            await beginConfiguredStandingTransaction(conn);
            if(!await bondSponsorNous(conn,grid,did,true)){await conn.rollback();return null;}
            const bps=await fee(conn,grid,true);
            const [rows]=await conn.query<RowDataPacket[]>(SELECT+' AND e.listing_id=BINARY ? FOR UPDATE',[grid,did,did,id]);
            const now=lifetime(), current=rows.length===1&&bps!==null&&Number.isSafeInteger(now)&&now>=0?projection(rows[0],did,bps,this.zone,now):null;
            if(!current||current.sale_sha256!==command.expected_sale_sha256||current.sale.party!==command.party){await conn.rollback();return null;}
            const sale=current.sale;
            if(action==='market_confirm_settlement'&&(command.party==='buyer'?sale.buyer_confirmed:sale.seller_confirmed)){await conn.rollback();return null;}
            const amount=BigInt(sale.amount_wei);
            let status:MarketReceipt['status']='confirmed', payout=0n, irs=0n, zoneTax=0n, treasuryAfter=0n, zone:ZoneCharge|null=null, disputeId:string|null=null, investigationId:string|null=null;
            if(action==='market_dispute') {
                status='disputed';disputeId=randomUUID();investigationId=randomUUID();
                await conn.query(`UPDATE marketplace_escrow SET escrow_status='frozen' WHERE escrow_id=BINARY ?`,[sale.escrow_id]);
                await conn.query(`INSERT INTO marketplace_disputes (dispute_id,listing_id,grid_name,complainant_civic_did_hash,dispute_status,created_at_tick) VALUES (?,?,?,?,'pending_police',?)`,[disputeId,id,grid,hash(did),now]);
                await conn.query(`INSERT INTO police_investigations (investigation_id,grid_name,source_type,source_ref,status,opened_at_tick) VALUES (?,?,'marketplace_dispute',?,'pending',?)`,[investigationId,grid,disputeId,now]);
            } else {
                const column=command.party==='buyer'?'buyer_confirmed':'seller_confirmed';
                await conn.query(`UPDATE marketplace_escrow SET ${column}=1 WHERE escrow_id=BINARY ?`,[sale.escrow_id]);
                if(command.party==='buyer'?sale.seller_confirmed:sale.buyer_confirmed) {
                    status='settled';irs=amount*BigInt(sale.irs_fee_bps)/10000n;zoneTax=BigInt(sale.zone_tax_wei);payout=amount-irs-zoneTax;
                    if(payout<=0n){await conn.rollback();return null;}
                    if(sale.zone_parcel_id&&zoneTax>0n)zone={parcel_id:sale.zone_parcel_id,bps:sale.zone_tax_bps,wei:zoneTax};
                    await creditAccountOnConn(conn,{gridName:grid,civicDid:sale.seller_civic_did,amountWei:payout,currentTick:now});
                    if(irs+zoneTax>0n)await creditTreasuryWeiOnConn(conn,{gridName:grid,amountWei:irs+zoneTax,currentTick:now});
                    await conn.query(`UPDATE marketplace_escrow SET escrow_status='settled',settled_at_tick=? WHERE escrow_id=BINARY ?`,[now,sale.escrow_id]);
                    await conn.query(`UPDATE marketplace_listings SET status='settled' WHERE grid_name=BINARY ? AND listing_id=BINARY ?`,[grid,id]);
                    const [treasury]=await conn.query<RowDataPacket[]>(`SELECT balance_wei FROM civic_treasury WHERE grid_name=BINARY ?`,[grid]);
                    treasuryAfter=BigInt(treasury[0]?.balance_wei??0)-zoneTax;
                }
            }
            const receipt:MarketReceipt={market_cas_version:1,grid_name:grid,civic_did:did,operation_key:command.operation_key,action,listing_id:id,sale_sha256:current.sale_sha256,party:command.party,declaration:command.declaration,applied_lifetime_tick:now,status,seller_payout_wei:payout.toString(),irs_fee_wei:irs.toString(),zone_tax_wei:zoneTax.toString(),dispute_id:disputeId,investigation_id:investigationId};
            await conn.query(`INSERT INTO market_configured_receipts (grid_name,civic_did,operation_key,receipt_json) VALUES (?,?,?,?)`,[grid,did,command.operation_key,JSON.stringify(receipt)]);
            if(lifetime()!==now||!bps||projection(rows[0],did,bps,this.zone,now)?.sale_sha256!==current.sale_sha256){await conn.rollback();return null;}
            await conn.commit();return {receipt,buyer:sale.buyer_civic_did,sellerBusiness:sale.seller_business_did,amount:Number(amount),treasuryAfter,zone};
        }catch(error){try{await conn.rollback();}catch{/* preserve original */}if((error as {code?:string}).code==='ER_DUP_ENTRY')return null;throw error;}finally{conn.release();}
    }
}
