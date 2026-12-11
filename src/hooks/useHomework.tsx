import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  applySelfCheckHomework,
  getLatestHomeworkCheckin,
  listHomeworkPromptOptions,
  syncSessionHomeworkForKid,
  type HomeworkPromptOption,
  type KidHomeworkCheckin,
  type SelfCheckHomeworkResult,
  type SessionHomeworkSyncResult,
} from '@/api/homework';

export const homeworkKeys = {
  promptOptions: ['homework', 'promptOptions'] as const,
  latestCheckin: (kidId: string) => ['homework', 'latestCheckin', kidId] as const,
  sessionSync: (kidId: string) => ['homework', 'sessionSync', kidId] as const,
};

export function useHomeworkPromptOptions() {
  return useQuery<HomeworkPromptOption[], Error>({
    queryKey: homeworkKeys.promptOptions,
    queryFn: listHomeworkPromptOptions,
    staleTime: 60_000,
  });
}

export function useLatestHomeworkCheckin(kidId: string | null | undefined) {
  return useQuery<KidHomeworkCheckin | null, Error>({
    queryKey: kidId ? homeworkKeys.latestCheckin(kidId) : ['homework', 'latestCheckin', 'none'],
    queryFn: () => getLatestHomeworkCheckin(kidId as string),
    enabled: !!kidId,
  });
}

export function useSyncSessionHomework(kidId: string | null | undefined) {
  const qc = useQueryClient();
  const query = useQuery<SessionHomeworkSyncResult, Error>({
    queryKey: kidId ? homeworkKeys.sessionSync(kidId) : ['homework', 'sessionSync', 'none'],
    queryFn: () => syncSessionHomeworkForKid(kidId as string),
    enabled: !!kidId,
    staleTime: 30_000,
  });

  useEffect(() => {
    if (kidId && query.data && query.data.newlyAssignedCount > 0) {
      void qc.invalidateQueries({ queryKey: ['assignments', kidId] });
    }
  }, [kidId, query.data, qc]);

  return query;
}

export function useApplySelfCheckHomework(kidId: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation<
    SelfCheckHomeworkResult,
    Error,
    { workedOnOptionId: string | null; strugglingWithOptionId: string | null }
  >({
    mutationFn: ({ workedOnOptionId, strugglingWithOptionId }) =>
      applySelfCheckHomework({
        kidId: kidId as string,
        workedOnOptionId,
        strugglingWithOptionId,
      }),
    onSuccess: () => {
      if (kidId) {
        void qc.invalidateQueries({ queryKey: ['assignments', kidId] });
        void qc.invalidateQueries({ queryKey: homeworkKeys.latestCheckin(kidId) });
      }
    },
  });
}
