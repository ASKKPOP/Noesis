/** Leave for the sign-in page, set to come back to the page the browser is on (lib/system-gate.ts). */
import { signInHref } from './system-gate';

export function goSignIn(): void {
    window.location.assign(signInHref(window.location.pathname, window.location.search));
}
