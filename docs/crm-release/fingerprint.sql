-- SELECT ONLY. Broad public/auth catalog fingerprint; review and store its
-- underlying inspection output, not just this digest. No secret row values.
SELECT md5(COALESCE(string_agg(kind||':'||identity||':'||definition,E'\n'
 ORDER BY kind,identity,definition),'')) AS schema_fingerprint
FROM (
 SELECT 'function' AS kind,n.nspname||'.'||p.oid::regprocedure::text AS identity,
  pg_get_functiondef(p.oid)||COALESCE(p.proacl::text,'')||p.proowner::text AS definition
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname IN ('public','auth') AND p.prokind='f'
 UNION ALL
 SELECT 'column',n.nspname||'.'||c.relname||'.'||a.attname,
  format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull||':'||
  COALESCE(pg_get_expr(d.adbin,d.adrelid),'')
 FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
 JOIN pg_namespace n ON n.oid=c.relnamespace
 LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
 WHERE n.nspname IN ('public','auth') AND a.attnum>0 AND NOT a.attisdropped
 UNION ALL
 SELECT 'relation',n.nspname||'.'||c.relname,
  c.relkind::text||':'||c.relrowsecurity||':'||c.relforcerowsecurity||':'||
  c.relowner||':'||COALESCE(c.relacl::text,'')
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname IN ('public','auth')
 UNION ALL
 SELECT 'trigger',t.tgrelid::regclass::text||'.'||t.tgname,
  pg_get_triggerdef(t.oid)||':'||t.tgenabled
 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
 JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname IN ('public','auth') AND NOT t.tgisinternal
 UNION ALL
 SELECT 'constraint',conrelid::regclass::text||'.'||conname,pg_get_constraintdef(oid)
 FROM pg_constraint WHERE connamespace IN (
  SELECT oid FROM pg_namespace WHERE nspname IN ('public','auth'))
 UNION ALL
 SELECT 'policy',schemaname||'.'||tablename||'.'||policyname,
  ROW(permissive,roles,cmd,qual,with_check)::text FROM pg_policies
 WHERE schemaname IN ('public','auth')
 UNION ALL
 SELECT 'index',schemaname||'.'||indexname,indexdef FROM pg_indexes
 WHERE schemaname IN ('public','auth')
 UNION ALL
 SELECT 'defaults',defaclrole::text||':'||defaclnamespace||':'||defaclobjtype,defaclacl::text
 FROM pg_default_acl
 UNION ALL
 SELECT 'namespace',nspname,nspowner::text||':'||COALESCE(nspacl::text,'')
 FROM pg_namespace WHERE nspname IN ('public','auth')
 UNION ALL
 SELECT 'role',rolname,ROW(oid,rolsuper,rolinherit,rolbypassrls,rolcanlogin)::text FROM pg_roles
 UNION ALL
 SELECT 'membership',roleid||':'||member,to_jsonb(m)::text FROM pg_auth_members m
 UNION ALL
 SELECT 'extension',extname,ROW(extversion,extnamespace,extowner)::text FROM pg_extension
 UNION ALL
 SELECT 'type',n.nspname||'.'||t.typname,
  ROW(t.typtype,t.typbasetype,t.typtypmod,t.typnotnull,t.typdefault)::text
 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname IN ('public','auth')
 UNION ALL
 SELECT 'enum',e.enumtypid::regtype::text||':'||e.enumsortorder,e.enumlabel
 FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid
 JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname IN ('public','auth')
) catalog;
