SELECT format('EXPLAIN (ANALYZE,BUFFERS) SELECT crm_%s_snapshot(%L)',name,:'loc')
FROM unnest(array['contacts','sales','suite']) name CROSS JOIN generate_series(1,5) i ORDER BY i,name \gexec
