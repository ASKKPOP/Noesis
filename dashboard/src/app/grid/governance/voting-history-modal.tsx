'use client';
import React from 'react';
/**
 * VotingHistoryModal — H5-only native <dialog> modal showing per-Nous voting history.
 *
 * Fetches GET /api/v1/governance/proposals/:id/ballots/history on open.
 * Renders voter_did (truncated to first 12 chars + "…"), committed_tick,
 * revealed_tick, choice (or "—" if not revealed).
 *
 * Defense in depth:
 *   - Page renders no trigger button for non-H5 callers (D-12-09)
 *   - Modal self-guards: 403 response renders "H5 required" message
 *
 * Native <dialog> (no Radix/Headless — project convention, D-08 / D-12-09):
 *   - showModal() called on open
 *   - Esc handled natively via dialog close event listener
 *   - Backdrop click via onClick checking event.target === dialogRef.current
 *   - Close button explicit trigger
 *
 * Wall-clock ban: no Date.now / Math.random. Tick numbers from server.
 *
 * Phase 12 Wave 4 — VOTE-07 / D-12-09 / T-09-16.
 */

import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface BallotHistoryEntry {
    voter_did: string;
    committed_at_tick: number;
    revealed_at_tick?: number;
    choice?: 'yes' | 'no' | 'abstain';
}

interface HistoryResponse {
    ballots: BallotHistoryEntry[];
}

interface BallotHistorySnapshot {
    ballots: BallotHistoryEntry[];
    isLoading: boolean;
    errorMsg: string | null;
}

const IDLE_HISTORY: BallotHistorySnapshot = { ballots: [], isLoading: false, errorMsg: null };

function createBallotHistoryStore(isOpen: boolean, proposalId: string) {
    let state: BallotHistorySnapshot = isOpen
        ? { ballots: [], isLoading: true, errorMsg: null }
        : IDLE_HISTORY;
    const listeners = new Set<() => void>();
    const emit = () => { for (const l of listeners) l(); };

    return {
        subscribe(l: () => void): () => void {
            listeners.add(l);
            if (!isOpen) {
                return () => { listeners.delete(l); };
            }
            const ac = new AbortController();
            fetch(`/api/v1/governance/proposals/${proposalId}/ballots/history`, { signal: ac.signal })
                .then((resp) => {
                    if (ac.signal.aborted) return null;
                    if (resp.status === 403) {
                        state = { ballots: [], isLoading: false, errorMsg: 'H5 required — only H5 operators may view voting history.' };
                        emit();
                        return null;
                    }
                    if (!resp.ok) {
                        state = { ballots: [], isLoading: false, errorMsg: `Failed to load ballot history (${resp.status}).` };
                        emit();
                        return null;
                    }
                    return resp.json() as Promise<HistoryResponse>;
                })
                .then((data) => {
                    if (ac.signal.aborted || !data) return;
                    state = { ballots: data.ballots ?? [], isLoading: false, errorMsg: null };
                    emit();
                })
                .catch(() => {
                    if (ac.signal.aborted) return;
                    state = { ballots: [], isLoading: false, errorMsg: 'Network error loading ballot history.' };
                    emit();
                });
            return () => {
                listeners.delete(l);
                ac.abort();
            };
        },
        getSnapshot: (): BallotHistorySnapshot => state,
    };
}

// ── Props ─────────────────────────────────────────────────────────────────────

interface VotingHistoryModalProps {
    isOpen: boolean;
    proposalId: string;
    onClose: () => void;
}

// ── Component ─────────────────────────────────────────────────────────────────

export function VotingHistoryModal({ isOpen, proposalId, onClose }: VotingHistoryModalProps) {
    const dialogRef = useRef<HTMLDialogElement | null>(null);
    const store = useMemo(
        () => createBallotHistoryStore(isOpen, proposalId),
        [isOpen, proposalId],
    );
    const { ballots, isLoading, errorMsg } = useSyncExternalStore(
        store.subscribe,
        store.getSnapshot,
        store.getSnapshot,
    );

    // ── Open / close dialog via ref callback ──────────────────────────────────
    const setDialogRef = useCallback((dialog: HTMLDialogElement | null) => {
        dialogRef.current = dialog;
        if (!dialog) return;
        if (isOpen) {
            if (!dialog.open) dialog.showModal();
        } else if (dialog.hasAttribute('open')) {
            dialog.close();
        }
    }, [isOpen]);

    // ── Backdrop click handler ────────────────────────────────────────────────
    const handleDialogClick = (ev: React.MouseEvent<HTMLDialogElement>) => {
        // Only fire onClose when clicking exactly on the <dialog> backdrop
        // (event.target === dialog means user clicked outside the inner content)
        if (ev.target === dialogRef.current) {
            onClose();
        }
    };

    // ── Render ────────────────────────────────────────────────────────────────
    return (
        <dialog
            ref={setDialogRef}
            onClose={onClose}
            onClick={handleDialogClick}
            className="bg-neutral-900 text-neutral-100 rounded p-6 max-w-2xl w-full backdrop:bg-black/60"
            aria-labelledby="modal-title"
        >
            <div className="flex justify-between items-center mb-4">
                <h2 id="modal-title" className="text-sm font-semibold">
                    Voting History
                </h2>
                <button
                    data-testid="modal-close-btn"
                    onClick={onClose}
                    className="text-neutral-400 hover:text-neutral-100 text-xs"
                    aria-label="Close voting history"
                >
                    Close
                </button>
            </div>

            {isLoading && (
                <p role="status" className="text-xs text-neutral-400">
                    Loading ballot history…
                </p>
            )}

            {errorMsg && (
                <p role="alert" className="text-xs text-rose-400">
                    {errorMsg}
                </p>
            )}

            {!isLoading && !errorMsg && ballots.length === 0 && (
                <p className="text-xs text-neutral-400">No revealed ballots yet.</p>
            )}

            {!isLoading && !errorMsg && ballots.length > 0 && (
                <table className="w-full text-xs border-collapse">
                    <thead>
                        <tr className="text-neutral-500 text-left">
                            <th className="pb-2 pr-4">Voter</th>
                            <th className="pb-2 pr-4">Committed Tick</th>
                            <th className="pb-2 pr-4">Revealed Tick</th>
                            <th className="pb-2">Choice</th>
                        </tr>
                    </thead>
                    <tbody>
                        {ballots.map((b, i) => (
                            <tr key={i} className="border-t border-neutral-800">
                                <td className="py-1 pr-4 font-mono">
                                    {b.voter_did.slice(0, 12)}…
                                </td>
                                <td className="py-1 pr-4">{b.committed_at_tick}</td>
                                <td className="py-1 pr-4">
                                    {b.revealed_at_tick !== undefined ? b.revealed_at_tick : '—'}
                                </td>
                                <td className="py-1">
                                    {b.choice ?? '—'}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </dialog>
    );
}
