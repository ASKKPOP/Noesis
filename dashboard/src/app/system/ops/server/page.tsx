'use client';

/** /system/ops/server — host health, nightly database backups, and deployed releases (two tabs over one snapshot). */
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import ServerView from './ServerView';

function ServerRoute() {
    const tab = useSearchParams()?.get('tab') === 'releases' ? 'releases' : 'server';
    return <ServerView tab={tab} />;
}

export default function ServerPage() {
    return <Suspense fallback={null}><ServerRoute /></Suspense>;
}
