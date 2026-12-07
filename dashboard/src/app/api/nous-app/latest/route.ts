/**
 * GET /api/nous-app/latest — the newest Nous for Mac release (see lib/nous-app-latest.ts), or
 * `{ release: null }` when there is none or GitHub does not answer. Nothing else is passed through.
 */
import { latestAppRelease } from '@/lib/nous-app-latest';

export const revalidate = 300;

export async function GET(): Promise<Response> {
    return Response.json(await latestAppRelease());
}
