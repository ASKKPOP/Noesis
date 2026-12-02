'use client';

/**
 * /system/portal-manager/inspections — the Portal administrator inspects important build jobs
 * (D-MONEY-12). A Next.js page takes no props of its own, so it renders the view with the app's store.
 */
import InspectionsView from './InspectionsView';

export default function InspectionsPage() {
    return <InspectionsView />;
}
