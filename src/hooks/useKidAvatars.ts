import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import {
  resolveKidAvatarUrls,
  uploadKidAvatar,
  type UploadKidAvatarInput,
} from '@/api/avatars';
import type { Tables } from '@/types/database';

import { useAuth } from './useAuth';

type Kid = Tables<'kids'>;
type Family = Tables<'families'>;
type FamilyData = {
  family: Family | null;
  kids: Kid[];
};

const AVATAR_STALE_MS = 45 * 60 * 1000; // 45 min (under the 60 min signed URL TTL)

export function useKidAvatarUrls(kids: ReadonlyArray<Kid>) {
  const { user } = useAuth();
  const signature = useMemo(
    () => kids.map((k) => `${k.id}:${k.avatar_url ?? ''}`).join('|'),
    [kids],
  );
  const hasAnyAvatar = useMemo(
    () => kids.some((k) => Boolean(k.avatar_url?.trim())),
    [kids],
  );

  return useQuery({
    queryKey: ['kid-avatars', user?.id ?? 'anonymous', signature],
    queryFn: () => resolveKidAvatarUrls(kids),
    enabled: Boolean(user?.id) && hasAnyAvatar,
    staleTime: AVATAR_STALE_MS,
  });
}

export function useUploadKidAvatar() {
  const { user } = useAuth();
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (input: UploadKidAvatarInput) => uploadKidAvatar(input),
    onSuccess: (result) => {
      if (!user) return;

      qc.setQueryData<FamilyData>(['family', user.id], (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          kids: prev.kids.map((k) =>
            k.id === result.kidId
              ? { ...k, avatar_url: result.storagePath }
              : k,
          ),
        };
      });

      void qc.invalidateQueries({ queryKey: ['family', user.id] });
      void qc.invalidateQueries({ queryKey: ['kid-avatars', user.id] });
    },
  });
}
