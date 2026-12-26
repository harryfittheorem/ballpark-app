---
name: Team token role limits
description: Shared agent tokens run in the issuing superadmin's session, so database rules cannot tell the roles apart
---
A team token's role is lower than its issuer's, but the Supabase session underneath is still a superadmin's.

**Why:** the issuer's identity is kept for database authorization. RLS and RPCs that branch on the JWT role therefore give too much (cage assignment, instructor correction) or too little (promo codes, coach locations have no superadmin rule).

**How to apply:** any new handler or agent tool that treats superadmins differently, reads the raw JWT claim, or leaves role separation to the database must also use the token's role. Compare it with a real account of that role before release. Files also imported by browser components cannot import the request-scope helper (async_hooks).
