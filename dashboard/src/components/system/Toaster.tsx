'use client';

/** Toasts, top right (sonner). Call `toast('Saved')`, `toast.success(…)` or `toast.error(…)` from any admin page. */
import { Toaster } from 'sonner';

export { toast } from 'sonner';

export function SystemToaster() {
    return <Toaster position="top-right" closeButton toastOptions={{ style: { fontFamily: 'var(--sys-sans)', fontSize: 14 } }} />;
}
