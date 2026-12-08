/**
 * GET /portal/help/content.json — the Portal's help text (lib/help-content.ts) for the Nous Mac app,
 * which draws its Help screens from it (D-EMBED-02). Public: the same text the Help pages show.
 */
import { helpContent } from '@/lib/help-content';

export function GET(): Response {
    return Response.json(helpContent, { headers: { 'Cache-Control': 'public, max-age=300' } });
}
