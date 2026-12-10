/** Types for check-portal-transfers.mjs, used by its property tests. */
export const TRANSFER_WORDS: string[];
export const ALLOWED: Map<string, string>;
export function transferWords(src: string): string[];
export function violations(
    files: Iterable<[string, string]>,
    allowed?: Map<string, string>,
): { path: string; words: string[] }[];
