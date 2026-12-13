export const runtime = 'nodejs';

export async function GET(): Promise<Response> {
    const origin = process.env.GRID_SERVICE_ORIGIN ?? process.env.NEXT_PUBLIC_GRID_ORIGIN ?? 'http://localhost:8080';
    try {
        const response = await fetch(new URL('/api/v1/research/eia', origin), {
            cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30_000),
        });
        if (response.ok && response.body) {
            return new Response(response.body, { headers: { 'Content-Type': 'application/json' } });
        }
        await response.body?.cancel();
    } catch {
        return Response.json({ error: 'eia_unavailable' }, { status: 502 });
    }
    return Response.json({ error: 'eia_unavailable' }, { status: 502 });
}
