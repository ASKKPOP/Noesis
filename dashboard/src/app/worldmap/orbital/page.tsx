/**
 * /worldmap/orbital — redirects to the canonical Genesis Grid Station View (/worldmap/genesis).
 */
import { redirect } from 'next/navigation';

export default function OrbitalWorldmapRedirectPage() {
    redirect('/worldmap/genesis');
}
