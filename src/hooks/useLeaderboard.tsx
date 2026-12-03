import { useQuery } from '@tanstack/react-query';

import {
  getHitTraxLeaderboard,
  getLessonCountLeaderboard,
  type AgeGroupFilter,
  type HitTraxLeaderboardEntry,
  type HitTraxMetric,
  type LessonCountLeaderboardEntry,
  type LeaderboardScope,
  type SportFilter,
} from '@/api/leaderboard';
import { listLeaderboard, type LeaderboardEntry } from '@/api/earn';

// ---------------------------------------------------------------------------
// Points leaderboard (existing)
// ---------------------------------------------------------------------------

export function usePointsLeaderboard(sportType?: SportFilter) {
  return useQuery<LeaderboardEntry[]>({
    queryKey: ['leaderboard', 'points', sportType ?? null],
    queryFn: () => listLeaderboard(sportType),
    staleTime: 60 * 1000,
  });
}

/**
 * @deprecated Use usePointsLeaderboard() instead.
 * Kept for backward-compat with any callers that still import useLeaderboard.
 */
export function useLeaderboard() {
  return usePointsLeaderboard();
}

// ---------------------------------------------------------------------------
// HitTrax leaderboard
// ---------------------------------------------------------------------------

export function useHitTraxLeaderboard(opts: {
  metric: HitTraxMetric;
  scope: LeaderboardScope;
  locationId: string | null;
  ageGroup: AgeGroupFilter;
  sportType?: SportFilter;
}) {
  return useQuery<HitTraxLeaderboardEntry[]>({
    queryKey: ['leaderboard', 'hittrax', opts.metric, opts.scope, opts.locationId, opts.ageGroup, opts.sportType ?? null],
    queryFn: () =>
      getHitTraxLeaderboard({
        metric:     opts.metric,
        scope:      opts.scope,
        locationId: opts.locationId,
        ageGroup:   opts.ageGroup,
        sportType:  opts.sportType,
      }),
    staleTime: 60 * 1000,
  });
}

// ---------------------------------------------------------------------------
// Lesson-count leaderboard
// ---------------------------------------------------------------------------

export function useLessonCountLeaderboard(opts: {
  locationId: string | null;
}) {
  return useQuery<LessonCountLeaderboardEntry[]>({
    queryKey: ['leaderboard', 'lessons', opts.locationId],
    queryFn: () => getLessonCountLeaderboard({ locationId: opts.locationId }),
    staleTime: 60 * 1000,
  });
}
