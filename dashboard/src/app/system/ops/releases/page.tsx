/**
 * /system/ops/releases — merged into the Releases tab of /system/ops/server (ease-of-use audit §3).
 */
import { redirect } from 'next/navigation';

export default function ReleasesPage() {
    redirect('/system/ops/server?tab=releases');
}
