/**
 * "Inside the Grid" (D-V3-48): shown in place of a panel whose read was refused at the border
 * (lib/immigration-refusal.ts, P-IMMPAGES-01). Plain words and one way in: the map's arrival dock,
 * where the Immigration Center takes the person's DID. Works in server and client components.
 */
import Link from 'next/link';
import { COPY } from '@/lib/portal-copy';
import { BORDER_PAGE } from '@/lib/immigration-refusal';

export function InsideGridNotice({ compact = false }: { readonly compact?: boolean }): React.ReactElement {
    return (
        <section
            role="status"
            data-testid="inside-grid-notice"
            className={`bg-[#15151a] border border-[#2a2a34] border-l-4 border-l-[#ffb86c] rounded ${compact ? 'p-3' : 'p-6'}`}
        >
            <h2 className={`${compact ? 'text-sm' : 'text-base'} font-semibold text-[#e8e8ec] mb-1`}>{COPY.INSIDE_GRID_TITLE}</h2>
            <p className="text-sm text-[#9a9aa6] mb-3">{COPY.INSIDE_GRID_BODY}</p>
            <Link href={BORDER_PAGE} className="text-sm text-[#ffb86c] hover:underline">
                {COPY.INSIDE_GRID_CTA} →
            </Link>
        </section>
    );
}
