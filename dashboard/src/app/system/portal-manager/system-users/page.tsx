'use client';

/**
 * /system/portal-manager/system-users — a super user adds or removes the people who may run the
 * administration site, each with a permission tier. A Next.js page takes no props of its own, so it
 * renders the view.
 */
import SystemUsersView from './SystemUsersView';

export default function SystemUsersPage() {
    return <SystemUsersView />;
}
