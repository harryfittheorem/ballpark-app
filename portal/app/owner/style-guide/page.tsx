import { StyleGuide } from './StyleGuide';

export const metadata = { title: 'Style guide — Clubhouse portal' };

/**
 * Internal, staff-only reference for the shared design system. Lives under the
 * owner layout (staff authentication) and is intentionally not in navigation.
 */
export default function StyleGuidePage() {
  return <StyleGuide />;
}
