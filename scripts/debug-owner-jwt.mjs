#!/usr/bin/env node
// Debug: sign in as owner and print JWT claims.

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
const password = process.argv[2] || '123456';

if (!url || !key) {
  console.error('Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_ANON_KEY');
  process.exit(2);
}

const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', apikey: key },
  body: JSON.stringify({ email: 'owner@infinitehitting.com', password }),
});
const body = await res.json();

if (res.status >= 400 || !body.access_token) {
  console.error('Sign-in failed:', JSON.stringify(body));
  process.exit(1);
}

const segment = body.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
const claims = JSON.parse(Buffer.from(segment, 'base64').toString('utf8'));

console.log('\n=== JWT Claims ===');
console.log('app_role :', claims.app_role ?? '(missing!)');
console.log('tenant_id:', claims.tenant_id ?? '(missing!)');
console.log('role     :', claims.role ?? '(missing)');
console.log('\nFull payload:', JSON.stringify(claims, null, 2));
