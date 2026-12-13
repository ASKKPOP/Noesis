import { latestDemand } from '@/lib/eia-import';

export const runtime = 'nodejs';

export async function GET(): Promise<Response> {
    try {
        return Response.json(await latestDemand());
    } catch {
        return Response.json({ error: 'eia_unavailable' }, { status: 502 });
    }
}
