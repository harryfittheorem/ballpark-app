// These shims are bundled only into the isolated acceptance server, never Next.
import { useEffect, useState } from "react";
export function usePathname() { return window.location.pathname; }
export function useSearchParams() {
  const [search, setSearch] = useState(window.location.search);
  useEffect(() => {
    const sync = () => setSearch(window.location.search);
    window.addEventListener("portal-navigation", sync); window.addEventListener("popstate", sync);
    return () => { window.removeEventListener("portal-navigation", sync); window.removeEventListener("popstate", sync); };
  }, []);
  return new URLSearchParams(search);
}
export function useRouter() { return { push: (href: string) => { window.location.href = href; } }; }
export default function Link(props: React.AnchorHTMLAttributes<HTMLAnchorElement>) { return <a {...props}/>; }
