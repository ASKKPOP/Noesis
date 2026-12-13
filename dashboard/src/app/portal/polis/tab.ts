export type PolisTab = 'bills' | 'laws' | 'proposals';

export function resolvePolisTab(raw?: string): PolisTab {
    return raw === 'laws' || raw === 'proposals' ? raw : 'bills';
}
