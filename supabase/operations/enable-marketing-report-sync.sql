-- Run ONLY during an approved release, after installing the reporting migration.
-- Requires pg_cron, pg_net, and these existing server-side database settings:
-- app.settings.portal_url: verified public portal origin, HTTPS, no trailing slash
-- app.settings.service_role_key: existing server credential (never print it).
-- Do not paste credentials into this file or into the cron command.
do $$
declare origin text := current_setting('app.settings.portal_url',true);
begin
  if origin is null or origin !~ '^https://[a-zA-Z0-9.-]+$' then
    raise exception 'Set app.settings.portal_url to the verified HTTPS portal origin before enabling reporting sync';
  end if;
  if nullif(current_setting('app.settings.service_role_key',true),'') is null then
    raise exception 'The database service credential is not configured';
  end if;
  if not exists(select 1 from pg_extension where extname='pg_cron')
    or not exists(select 1 from pg_extension where extname='pg_net') then
    raise exception 'Reporting sync requires pg_cron and pg_net';
  end if;
  if exists(select 1 from cron.job where jobname='marketing-report-sync') then
    perform cron.unschedule('marketing-report-sync');
  end if;
  perform cron.schedule('marketing-report-sync','* * * * *',$job$
    select net.http_post(
      url:=current_setting('app.settings.portal_url')||'/api/marketing/sync',
      headers:=jsonb_build_object('Content-Type','application/json',
        'Authorization','Bearer '||current_setting('app.settings.service_role_key')),
      body:='{}'::jsonb,
      timeout_milliseconds:=300000
    );
  $job$);
end $$;
