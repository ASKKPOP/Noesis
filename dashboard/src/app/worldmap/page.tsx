/**
 * /worldmap — redirects to the canonical Genesis Grid Station View (/worldmap/genesis;
 * ease-of-use audit §3 & §4, D-V3-50).
 */
import { redirect } from 'next/navigation';

export default function WorldmapPage() {
    redirect('/worldmap/genesis');
}
