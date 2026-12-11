/**
 * /portal/nous/spawn — retired (audit B2, 2026-12-10).
 * The legacy USDT spawn wizard conflicted with D-MONEY-01 and the money hold.
 * Registration now goes through /portal/nous/register (D-V3-39).
 */
import { redirect } from 'next/navigation';

export default function SpawnNousPage() {
    redirect('/portal/nous/register');
}
