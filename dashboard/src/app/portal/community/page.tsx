/**
 * Community — tabbed hub: Board | Users | Leaderboard
 * Phase 29 COM-01/COM-02/COM-03.
 * Client component (needs state for tab switching + data fetching).
 */
'use client';

import { Suspense, useState, useSyncExternalStore } from 'react';
import { useSearchParams } from 'next/navigation';
import { UserDirectoryRow } from '../../../components/portal/UserDirectoryRow';
import { LeaderboardRow } from '../../../components/portal/LeaderboardRow';
import { PostCard } from '../../../components/portal/PostCard';
import { PostComposer } from '../../../components/portal/PostComposer';
import { FollowButton } from '../../../components/portal/FollowButton';
import { InsideGridNotice } from '@/components/immigration/InsideGridNotice';
import { isImmigrationRequiredError, throwIfRefused } from '@/lib/immigration-refusal';

const GRID_ORIGIN = process.env.NEXT_PUBLIC_GRID_ORIGIN ?? 'http://localhost:8080';

/** The body of a Grid answer; the border's refusal is thrown as ImmigrationRequiredError (D-V3-48). */
async function readJson(r: Response) {
    await throwIfRefused(r);
    return r.json();
}

type Tab = 'board' | 'users' | 'leaderboard';

interface UserEntry {
    did: string;
    eth_address: string | null;
    balance_wei?: string | number | null;
    created_at: string;
    nous_name: string | null;
}

interface LeaderboardEntry {
    did: string;
    eth_address: string | null;
    balance_wei?: string | number | null;
    created_at: string;
    nous_name: string | null;
    nous_did: string | null;
    nous_score: number;
}

interface Post {
    id: number;
    author_did: string;
    content: string;
    created_at: string;
    reply_count: number;
}

interface CommunitySnapshot {
    activeTab: Tab;
    users: UserEntry[];
    leaderboard: LeaderboardEntry[];
    posts: Post[];
    postsLoading: boolean;
    loading: boolean;
    error: string | null;
    followingSet: Set<string>;
    myDid: string | null;
    /** D-V3-48: an inside read was refused at the border (immigration_required). */
    refused: boolean;
}

function createCommunityStore(initialTab: Tab) {
    let state: CommunitySnapshot = {
        activeTab: initialTab,
        users: [],
        leaderboard: [],
        posts: [],
        postsLoading: false,
        loading: false,
        error: null,
        followingSet: new Set(),
        myDid: null,
        refused: false,
    };
    let started = false;
    const listeners = new Set<() => void>();
    const set = (next: Partial<CommunitySnapshot>) => {
        state = { ...state, ...next };
        for (const l of listeners) l();
    };
    const noteRefusal = (e: unknown): boolean => {
        if (!isImmigrationRequiredError(e)) return false;
        set({ refused: true });
        return true;
    };

    function loadPosts(): void {
        set({ postsLoading: true });
        fetch(`${GRID_ORIGIN}/api/v1/portal/community/posts`, { credentials: 'include' })
            .then(readJson)
            .then((d: { posts?: Post[] }) => { set({ posts: d.posts ?? [], postsLoading: false }); })
            .catch((e) => { noteRefusal(e); set({ postsLoading: false }); });
    }

    function ensureTabLoaded(tab: Tab): void {
        if (tab === 'board' && state.posts.length === 0) {
            loadPosts();
        }
        if (tab === 'users' && state.users.length === 0) {
            set({ loading: true });
            fetch(`${GRID_ORIGIN}/api/v1/portal/community/users`, { credentials: 'include' })
                .then(readJson)
                .then(d => { set({ users: d.users ?? [], loading: false }); })
                .catch((e) => {
                    if (!noteRefusal(e)) set({ error: 'Failed to load users', loading: false });
                    else set({ loading: false });
                });
        }
        if (tab === 'users' && !state.myDid) {
            fetch(`${GRID_ORIGIN}/api/v1/portal/auth/me`, { credentials: 'include' })
                .then(readJson)
                .then((d: { did?: string }) => { if (d.did) set({ myDid: d.did }); })
                .catch(() => {});
        }
        if (tab === 'users' && state.followingSet.size === 0) {
            fetch(`${GRID_ORIGIN}/api/v1/portal/community/following`, { credentials: 'include' })
                .then(readJson)
                .then((d: { following?: string[] }) => {
                    set({ followingSet: new Set(d.following ?? []) });
                })
                .catch(() => {});
        }
        if (tab === 'leaderboard' && state.leaderboard.length === 0) {
            set({ loading: true });
            fetch(`${GRID_ORIGIN}/api/v1/portal/community/leaderboard`, { credentials: 'include' })
                .then(readJson)
                .then(d => { set({ leaderboard: d.entries ?? [], loading: false }); })
                .catch((e) => {
                    if (!noteRefusal(e)) set({ error: 'Failed to load leaderboard', loading: false });
                    else set({ loading: false });
                });
        }
    }

    return {
        subscribe(l: () => void): () => void {
            listeners.add(l);
            if (!started) {
                started = true;
                ensureTabLoaded(state.activeTab);
            }
            return () => { listeners.delete(l); };
        },
        getSnapshot: (): CommunitySnapshot => state,
        selectTab(tab: Tab): void {
            set({ activeTab: tab, error: null });
            ensureTabLoaded(tab);
        },
        loadPosts,
        setFollowing(did: string, isNowFollowing: boolean): void {
            const next = new Set(state.followingSet);
            if (isNowFollowing) next.add(did);
            else next.delete(did);
            set({ followingSet: next });
        },
    };
}

function CommunityView({ initialTab = 'board' }: { initialTab?: Tab }) {
    const [store] = useState(() => createCommunityStore(initialTab));
    const {
        activeTab, users, leaderboard, posts, postsLoading,
        loading, error, followingSet, myDid, refused,
    } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

    const tabs: { id: Tab; label: string }[] = [
        { id: 'board', label: 'Board' },
        { id: 'users', label: 'Users' },
        { id: 'leaderboard', label: 'Leaderboard' },
    ];

    return (
        <div style={{ padding: '36px 40px', maxWidth: 680 }}>
            {/* Header */}
            <div style={{ marginBottom: 24 }}>
                <h1 style={{
                    fontFamily: 'var(--serif)',
                    fontSize: 30,
                    fontWeight: 600,
                    color: 'var(--ink)',
                    letterSpacing: '0.01em',
                    lineHeight: 1.15,
                    marginBottom: 6,
                }}>
                    Community
                </h1>
                <p style={{
                    fontFamily: 'var(--sans-portal)',
                    fontSize: 13,
                    color: 'var(--muted)',
                    lineHeight: 1.5,
                }}>
                    Community board, user directory, and leaderboard.
                </p>
            </div>

            {/* Tab bar */}
            <div style={{
                display: 'flex',
                gap: 0,
                borderBottom: '1px solid var(--rule)',
                marginBottom: 24,
            }}>
                {tabs.map(tab => (
                    <button
                        key={tab.id}
                        onClick={() => store.selectTab(tab.id)}
                        style={{
                            fontFamily: 'var(--sans-portal)',
                            fontSize: 13,
                            fontWeight: activeTab === tab.id ? 600 : 400,
                            color: activeTab === tab.id ? 'var(--ink)' : 'var(--muted)',
                            background: 'none',
                            border: 'none',
                            borderBottom: activeTab === tab.id ? '2px solid var(--bronze)' : '2px solid transparent',
                            padding: '8px 20px',
                            cursor: 'pointer',
                            marginBottom: -1,
                        }}
                    >
                        {tab.label}
                    </button>
                ))}
            </div>

            {refused && <InsideGridNotice />}

            {/* Error state */}
            {!refused && error && (
                <p style={{ fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--muted)', textAlign: 'center', padding: 40 }}>
                    {error}
                </p>
            )}

            {/* Board tab — PostComposer + PostCard list */}
            {!error && !refused && activeTab === 'board' && (
                <div>
                    <PostComposer onPosted={store.loadPosts} />
                    {postsLoading && (
                        <p style={{ fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--muted)' }}>Loading…</p>
                    )}
                    {!postsLoading && posts.length === 0 && (
                        <p style={{ fontFamily: 'var(--sans-portal)', fontSize: 13, color: 'var(--muted)', textAlign: 'center', padding: 40 }}>
                            No posts yet. Be the first to share something.
                        </p>
                    )}
                    {posts.map(post => (
                        <PostCard key={post.id} {...post} />
                    ))}
                </div>
            )}

            {/* Users tab */}
            {!error && !refused && activeTab === 'users' && (
                <div>
                    <div style={{ fontFamily: 'var(--sans-portal)', fontSize: 12, color: 'var(--muted)', marginBottom: 12 }}>
                        {loading ? 'Loading…' : `${users.length} members`}
                    </div>
                    <div style={{
                        border: '1px solid var(--rule)',
                        borderRadius: 6,
                        overflow: 'hidden',
                        background: 'var(--parchment)',
                    }}>
                        {!loading && users.length === 0 && (
                            <p style={{ padding: 32, textAlign: 'center', color: 'var(--muted)', fontFamily: 'var(--sans-portal)', fontSize: 13 }}>
                                No users yet.
                            </p>
                        )}
                        {users.map(u => (
                            <div key={u.did} style={{ display: 'flex', alignItems: 'center' }}>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <UserDirectoryRow {...u} />
                                </div>
                                {myDid && u.did !== myDid && (
                                    <div style={{ padding: '0 16px', flexShrink: 0 }}>
                                        <FollowButton
                                            targetDid={u.did}
                                            initialFollowing={followingSet.has(u.did)}
                                            onFollowChange={isNowFollowing => {
                                                store.setFollowing(u.did, isNowFollowing);
                                            }}
                                        />
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Leaderboard tab */}
            {!error && !refused && activeTab === 'leaderboard' && (
                <div>
                    <div style={{ fontFamily: 'var(--sans-portal)', fontSize: 12, color: 'var(--muted)', marginBottom: 12 }}>
                        {loading ? 'Loading…' : 'Ranked by wei balance and Nous contributions'}
                    </div>
                    <div style={{
                        border: '1px solid var(--rule)',
                        borderRadius: 6,
                        overflow: 'hidden',
                        background: 'var(--parchment)',
                    }}>
                        {!loading && leaderboard.length === 0 && (
                            <p style={{ padding: 32, textAlign: 'center', color: 'var(--muted)', fontFamily: 'var(--sans-portal)', fontSize: 13 }}>
                                No entries yet.
                            </p>
                        )}
                        {leaderboard.map((entry, i) => (
                            <LeaderboardRow key={entry.did} rank={i + 1} {...entry} />
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

function CommunityRoute() {
    const raw = useSearchParams()?.get('tab');
    const tab: Tab = raw === 'leaderboard' || raw === 'users' ? raw : 'board';
    return <CommunityView key={tab} initialTab={tab} />;
}

export default function CommunityPage() {
    return <Suspense fallback={null}><CommunityRoute /></Suspense>;
}
