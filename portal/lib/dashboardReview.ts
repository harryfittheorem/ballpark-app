import { createHmac, timingSafeEqual } from 'node:crypto';

const lifetime = 7 * 24 * 60 * 60 * 1000;

function signature(expiry: number, key: string) {
  return createHmac('sha256', key).update(`clubhouse:dashboard-review:v1:${expiry}`).digest('base64url');
}

export function issueReview(now = Date.now()) {
  const key = process.env.SESSION_SECRET;
  if (!key) throw new Error('Review signing unavailable');
  const expiry = now + lifetime;
  const token = `${expiry}.${signature(expiry, key)}`;
  return { path: `/dashboard-review?token=${token}`, expires: new Date(expiry).toISOString() };
}

export function reviewExpiry(token: string | string[] | undefined, now = Date.now()) {
  const key = process.env.SESSION_SECRET;
  if (!key || typeof token !== 'string' || !/^\d{13}\.[\w-]{43}$/.test(token)) return null;
  const [stamp, mac] = token.split('.');
  const expiry = Number(stamp);
  if (expiry <= now || expiry > now + lifetime) return null;
  return timingSafeEqual(Buffer.from(mac), Buffer.from(signature(expiry, key))) ? expiry : null;
}
