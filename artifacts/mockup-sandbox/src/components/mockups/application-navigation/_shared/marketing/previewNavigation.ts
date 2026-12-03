import { usePathname as usePreviewPath, useRouter as usePreviewRouter } from '../PreviewRouter';

// Local canvas router only: never changes the portal URL or opens a live screen.
export function usePathname() {
  return usePreviewPath().split('?')[0];
}
export function useNavigationSearch() {
  const path = usePreviewPath();
  return path.includes('?') ? path.slice(path.indexOf('?')) : '';
}
export function useSearchParams() {
  return new URLSearchParams(useNavigationSearch());
}
export function useRouter() {
  const router = usePreviewRouter();
  return { ...router, replace: (path: string, _options?: { scroll?: boolean }) => router.push(path) };
}
export function usePortalNavigate() {
  return useRouter().push;
}
