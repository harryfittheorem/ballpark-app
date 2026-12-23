'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ComponentProps } from 'react';

export default function IntentLink({ href, onMouseEnter, onFocus, ...props }: ComponentProps<typeof Link> & {href:string}) {
  const router = useRouter();
  const warm = () => router.prefetch(href.split('#')[0]);
  return <Link {...props} href={href} prefetch={false}
    onMouseEnter={event => { onMouseEnter?.(event); warm(); }}
    onFocus={event => { onFocus?.(event); warm(); }} />;
}
