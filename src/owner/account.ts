import type { RawAppRole } from '@/hooks/useAuth';

export function formatOwnerRole(
  role: RawAppRole | null | undefined,
  preview = false,
): string {
  switch (role) {
    case 'owner':
      return 'Owner';
    case 'super_admin':
      return 'HQ Admin';
    case 'admin':
      return 'Admin / GM';
    case 'coach':
      return 'Coach';
    case 'parent':
      return 'Member';
    default:
      return preview ? 'Preview mode' : 'Staff';
  }
}

export function formatOwnerAccountEmail(
  email: string | null | undefined,
  preview = false,
): string {
  const trimmed = email?.trim();
  if (trimmed) return trimmed;
  return preview ? 'Preview session (not signed in)' : 'Not signed in';
}
