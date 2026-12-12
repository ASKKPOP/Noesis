/**
 * /worldmap — redirects to the canonical orbital Grid Station View (/worldmap/orbital;
 * ease-of-use audit §3 & §4, D-V3-50).
 */
import { redirect } from 'next/navigation';

export default function WorldmapPage() {
    redirect('/worldmap/orbital');
}
