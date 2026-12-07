import type { StatusTone } from '@/components/system';
import type { NousItem } from '@/lib/grid-oversight';

export const NOUS_TONE: Record<NousItem['status'], StatusTone> = { active: 'good', suspended: 'warn', exiled: 'bad', deleted: 'neutral' };

/** The Nous's page on the admin site (a DID holds `:`; the segment is encoded). */
export const nousHref = (did: string) => `/system/grid/nous/${encodeURIComponent(did)}`;
