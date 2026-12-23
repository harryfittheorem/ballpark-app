-- Internal only. Both scope arguments come from verified request context,
-- never the HTTP options. NULL = tenant-wide; an empty array grants nothing.
CREATE FUNCTION public.owner_member_window(p_tenant uuid,p_locations uuid[],p_options jsonb,p_now timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp SET timezone='UTC' AS $$
WITH options AS (
 SELECT lower(trim(coalesce(p_options->>'searchQuery',''))) q,
 regexp_replace(coalesce(p_options->>'searchQuery',''),'[^0-9]','','g') digits,
 coalesce(p_options->>'programFilter','all') program,coalesce(p_options->>'statusFilter','all') status,
 coalesce(p_options->>'sortKey','name') sort_key,coalesce(p_options->>'sortDir','asc')='desc' backwards,
 CASE p_options->>'pageSize' WHEN '50' THEN 50 WHEN '20' THEN 20 ELSE 10 END size,
 greatest(1,(p_options->>'page')::int) page, p_options->'exportAll'='true'::jsonb export_all,
 lower(trim(p_options#>>'{candidate,kidName}')) dup_name, lower(trim(p_options#>>'{candidate,parentEmail}')) dup_email,
 regexp_replace(p_options#>>'{candidate,parentPhone}','[^0-9]','','g') dup_phone
), scoped AS MATERIALIZED (
 SELECT m.id,m.kid_id,m.started_at,m.plan_name,m.plan_type,m.status,m.billing_anchor_day,
 CASE WHEN m.plan_type='otc' OR m.status IN ('cancelled','paused','pending_enrollment') THEN 0 ELSE greatest(m.amount_cents,0) END cents,
 concat_ws(' ',nullif(k.first_name,''),nullif(k.last_name,'')) athlete,
 concat_ws(' ',nullif(f.parent_first_name,''),nullif(f.parent_last_name,'')) parent,f.parent_last_name,
 lower(trim(coalesce(f.parent_email,''))) email,coalesce(f.parent_phone,'') phone,
 regexp_replace(coalesce(f.parent_phone,''),'[^0-9]','','g') phone_digits,
 concat(f.card_brand,f.card_last4) card,f.last_active_at,
 CASE WHEN f.card_exp_year BETWEEN 100 AND 9999 AND f.card_exp_month BETWEEN 1 AND 12
 THEN make_date(f.card_exp_year,f.card_exp_month,1)+interval '1 month' - interval '1 millisecond' END expiry
 FROM public.memberships m JOIN public.families f ON f.id=m.family_id AND f.tenant_id=p_tenant
 JOIN public.kids k ON k.id=m.kid_id AND k.family_id=f.id
 WHERE m.tenant_id=p_tenant AND (p_locations IS NULL OR f.primary_location_id=ANY(p_locations))
), sessions AS (
 SELECT kid_id,max(scheduled_start) latest,bool_or(scheduled_start>p_now-interval '22 days' AND scheduled_start<=p_now) recent
 FROM public.bookings WHERE tenant_id=p_tenant AND status='completed' AND kid_id IN (SELECT kid_id FROM scoped)
 AND (p_locations IS NULL OR location_id=ANY(p_locations)) GROUP BY kid_id
), measurements AS (
 SELECT kid_id,max(recorded_on) reeval FROM public.coaching_measurements WHERE tenant_id=p_tenant
 AND kid_id IN (SELECT kid_id FROM scoped) AND (p_locations IS NULL OR location_id=ANY(p_locations)) GROUP BY kid_id
), failures AS (
 SELECT DISTINCT e.membership_id FROM public.payment_events e JOIN scoped s ON s.id=e.membership_id
 WHERE e.tenant_id=p_tenant AND e.status='failed' AND e.created_at>=p_now-interval '30 days'
 AND (p_locations IS NULL OR e.family_id IS NULL OR EXISTS(SELECT FROM public.families f WHERE f.id=e.family_id AND f.primary_location_id=ANY(p_locations)))
), evidence AS (
 SELECT s.*,CASE WHEN s.status='pending_enrollment' THEN 'pending' WHEN s.status IN ('cancelled','paused') THEN s.status
 WHEN s.status='active' AND (failures.membership_id IS NOT NULL OR (NOT coalesce(recent,false) AND (started_at IS NULL OR started_at<=p_now-interval '21 days'))) THEN 'at_risk' ELSE 'active' END derived,
 coalesce(floor(extract(epoch from p_now-latest)/86400),99999) elapsed,
 floor(extract(epoch from p_now-last_active_at)/86400) app_days,
 floor(extract(epoch from p_now-reeval::timestamptz)/86400) reeval_days,
 coalesce(expiry>=p_now AND expiry<p_now+interval '61 days',false) expiring,
 CASE WHEN s.status='active' AND billing_anchor_day<>0 THEN to_char(p_now+CASE WHEN extract(day from p_now)>=billing_anchor_day THEN interval '1 month' ELSE interval '0' END,'Mon')||' '||billing_anchor_day END charge
 FROM scoped s LEFT JOIN sessions USING(kid_id) LEFT JOIN measurements USING(kid_id) LEFT JOIN failures ON membership_id=s.id
), plans AS MATERIALIZED (
 SELECT e.*,array_position(array['at_risk','active','pending','paused','cancelled'],derived) priority,
 CASE WHEN derived='pending' THEN 0 ELSE round(least(100,greatest(0,40-greatest(0,elapsed)*2.5)
 +CASE WHEN elapsed<7 THEN 30 WHEN elapsed<14 THEN 20 WHEN elapsed<30 THEN 10 ELSE 0 END
 +CASE WHEN app_days IS NULL THEN 10 WHEN app_days<7 THEN 20 WHEN app_days<14 THEN 15 WHEN app_days<30 THEN 5 ELSE 0 END
 +CASE WHEN reeval_days<=30 THEN 10 WHEN reeval_days<=60 THEN 5 ELSE 0 END)) END engagement,
 derived NOT IN ('cancelled','pending') AND expiring card_expiring,
 derived IN ('active','at_risk') active,
 strpos(lower(concat_ws(' ',athlete,parent,coalesce(parent_last_name,regexp_replace(parent,'^\S+\s*','')),regexp_replace(athlete,'^\S+\s*',''),email,phone)),o.q)>0
 OR (length(o.digits)>=3 AND strpos(phone_digits,o.digits)>0) matched
 FROM evidence e CROSS JOIN options o
), ranked AS (
 SELECT p.*,row_number() OVER(PARTITION BY kid_id ORDER BY priority,plan_type='otc',cents DESC,started_at DESC,id) pos FROM plans p
), athletes AS MATERIALIZED (
 SELECT kid_id,array_agg(id ORDER BY pos) ids,min(athlete) athlete,(array_agg(plan_name ORDER BY pos))[1] program,
 (array_agg(derived ORDER BY pos))[1] status,sum(cents) cents,
 (array_agg(card ORDER BY (plan_type<>'otc' AND active) DESC,(plan_type<>'otc') DESC,pos))[1] card,
 (array_agg(engagement ORDER BY derived='pending',pos))[1] engagement,
 (array_agg(CASE WHEN elapsed<0 THEN 99999 ELSE elapsed END ORDER BY derived='pending',pos))[1] last_session,
 coalesce((array_agg(charge ORDER BY pos) FILTER(WHERE charge IS NOT NULL))[1],'Not scheduled') charge,
 bool_or(active) active,bool_or(derived='at_risk') risk,bool_or(derived='paused') paused,bool_or(derived='pending') pending,
 bool_or(derived='cancelled') cancelled,bool_or(card_expiring) expiring,
 bool_or(matched) AND bool_or((o.program='all' OR plan_name=o.program) AND
 CASE o.status WHEN 'all' THEN true WHEN 'active' THEN active WHEN 'card_expiring' THEN card_expiring ELSE derived=o.status END) keep
 FROM ranked r CROSS JOIN options o GROUP BY kid_id
), keys AS (
 SELECT a.*,o.backwards,CASE o.sort_key WHEN 'program' THEN a.program WHEN 'payment' THEN card WHEN 'nextCharge' THEN charge WHEN 'name' THEN athlete END txt,
 CASE o.sort_key WHEN 'engagement' THEN engagement WHEN 'lastSession' THEN last_session WHEN 'mrr' THEN cents
 WHEN 'status' THEN array_position(array['active','at_risk','paused','cancelled','pending'],a.status) END num
 FROM athletes a CROSS JOIN options o WHERE keep
), ordered AS (
 SELECT ids,row_number() OVER(ORDER BY CASE WHEN backwards THEN txt END COLLATE "en-US-x-icu" DESC,
 CASE WHEN NOT backwards THEN txt END COLLATE "en-US-x-icu",CASE WHEN backwards THEN -num ELSE num END,kid_id) n FROM keys
), bounds AS (
 SELECT size,export_all,total,least(page,greatest(1,(total+size-1)/size)) current_page FROM options CROSS JOIN (SELECT count(*) total FROM keys) t
)
SELECT jsonb_build_object('page',current_page,'total',total,
 'ids',coalesce((SELECT jsonb_agg(ids ORDER BY n) FROM ordered WHERE export_all OR n BETWEEN (current_page-1)*size+1 AND current_page*size),'[]'),
 'programs',coalesce((SELECT jsonb_agg(name ORDER BY name COLLATE "C") FROM (SELECT DISTINCT plan_name name FROM scoped WHERE plan_name<>'') x),'[]'),
 'counts',(SELECT jsonb_build_object('all',count(*),'active',count(*) FILTER(WHERE active),'at_risk',count(*) FILTER(WHERE risk),
 'paused',count(*) FILTER(WHERE paused),'pending',count(*) FILTER(WHERE pending),'cancelled',count(*) FILTER(WHERE cancelled),
 'card_expiring',count(*) FILTER(WHERE expiring),'totalActiveMrr',coalesce(sum(cents),0)/100.0) FROM athletes),
 'duplicates',coalesce((SELECT jsonb_agg(id ORDER BY started_at DESC,id) FROM (SELECT id,started_at FROM scoped CROSS JOIN options
 WHERE (dup_email<>'' AND email=dup_email) OR (length(dup_name)>=2 AND lower(trim(athlete))=dup_name) OR (length(dup_phone)>=7 AND phone_digits=dup_phone)
 ORDER BY started_at DESC,id LIMIT 3) d),'[]')) FROM bounds;
$$;
REVOKE ALL ON FUNCTION public.owner_member_window(uuid,uuid[],jsonb,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.owner_member_window(uuid,uuid[],jsonb,timestamptz) TO service_role;
