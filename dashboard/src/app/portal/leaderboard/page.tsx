/**
 * /portal/leaderboard — redirects straight to the Leaderboard tab of /portal/community.
 */
import { redirect } from 'next/navigation';

export default function OldLeaderboardPage() {
    redirect('/portal/community?tab=leaderboard');
}
