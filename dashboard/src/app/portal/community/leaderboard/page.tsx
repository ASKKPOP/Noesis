/**
 * /portal/community/leaderboard — merged into the Leaderboard tab of /portal/community
 * (ease-of-use audit §3: one implementation of GET /api/v1/portal/community/leaderboard).
 */
import { redirect } from 'next/navigation';

export default function LeaderboardRedirectPage() {
    redirect('/portal/community?tab=leaderboard');
}
