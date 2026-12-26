SELECT jsonb_array_length(crm_contacts_snapshot(:'loc')->'contacts');
EXPLAIN (ANALYZE,BUFFERS) SELECT crm_contacts_snapshot(:'loc');
EXPLAIN (ANALYZE,BUFFERS) SELECT crm_sales_snapshot(:'loc');
EXPLAIN (ANALYZE,BUFFERS) SELECT crm_suite_snapshot(:'loc');
-- Scoped thread lookups join on location, not unscoped family or tenant alone.
EXPLAIN (ANALYZE,BUFFERS) SELECT t.id,f.id,k.id FROM crm_threads t LEFT JOIN families f ON f.id=t.family_id AND f.tenant_id=t.tenant_id AND f.primary_location_id=t.location_id LEFT JOIN kids k ON k.id=t.kid_id AND k.family_id=f.id WHERE t.location_id=:'loc';
