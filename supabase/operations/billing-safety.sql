-- APPROVAL REQUIRED. Isolated rehearsal only; intentionally NOT a migration.
-- No scheduler, backfill, provider calls, or legacy merchant inference.
BEGIN;

-- Snapshot pre-activation identities. Missing local Stripe IDs are NOT proof
-- that an older enrollment never created provider objects.
CREATE TABLE public.billing_legacy_memberships (
  membership_id uuid PRIMARY KEY REFERENCES public.memberships(id)
);
INSERT INTO public.billing_legacy_memberships SELECT id FROM public.memberships;
CREATE TABLE public.billing_agreements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  membership_id uuid NOT NULL UNIQUE REFERENCES public.memberships(id),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  family_id uuid NOT NULL REFERENCES public.families(id),
  location_id uuid NOT NULL REFERENCES public.locations(id),
  stripe_account_id text NOT NULL CHECK (stripe_account_id LIKE 'acct_%'),
  stripe_customer_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.billing_obligations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id uuid NOT NULL REFERENCES public.billing_agreements(id),
  scheduled_charge_id uuid UNIQUE REFERENCES public.scheduled_charges(id),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  currency text NOT NULL DEFAULT 'usd' CHECK (currency = 'usd'),
  state text NOT NULL DEFAULT 'ready' CHECK (state IN
    ('ready','processing','unknown','requires_action','failed','paid','cancelled','blocked')),
  stripe_payment_intent_id text UNIQUE,
  started_at timestamptz,
  lease_until timestamptz,
  claim_token uuid,
  attempts integer NOT NULL DEFAULT 0,
  detail text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.billing_requests (
  id text PRIMARY KEY,
  agreement_id uuid NOT NULL REFERENCES public.billing_agreements(id),
  parameters jsonb NOT NULL,
  stripe_object_id text,
  started_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION public.billing_request(p_id text,p_agreement uuid,p_parameters jsonb) RETURNS billing_requests
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r billing_requests; BEGIN
  INSERT INTO billing_requests(id,agreement_id,parameters) VALUES(p_id,p_agreement,p_parameters) ON CONFLICT DO NOTHING;
  SELECT * INTO STRICT r FROM billing_requests WHERE id=p_id FOR UPDATE;
  IF r.agreement_id<>p_agreement OR r.parameters<>p_parameters THEN RAISE EXCEPTION 'Billing retry parameters changed'; END IF;
  RETURN r;
END $$;
CREATE TABLE public.billing_adjustments (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  payment_event_id uuid NOT NULL REFERENCES public.payment_events(id),
  stripe_account_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('refund','dispute','credit','void','write_off')),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 3 AND 500),
  actor_id uuid,
  stripe_object_id text,
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN
    ('reserved','unknown','pending','requires_action','succeeded','failed','canceled','needs_response','won','lost','under_review','warning_closed','warning_needs_response','warning_under_review')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (stripe_account_id, kind, stripe_object_id)
);
CREATE TABLE public.billing_reconciliation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  stripe_account_id text NOT NULL,
  object_id text NOT NULL,
  issue text NOT NULL,
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','resolved','blocked')),
  resolution text,
  actor_id uuid,
  observed_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  UNIQUE (stripe_account_id, object_id, issue)
);
CREATE FUNCTION public.billing_adjustment_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Adjustment audit cannot be deleted'; END IF;
  IF (NEW.id,NEW.tenant_id,NEW.payment_event_id,NEW.stripe_account_id,NEW.kind,NEW.amount_cents,NEW.reason,NEW.actor_id)
     IS DISTINCT FROM
     (OLD.id,OLD.tenant_id,OLD.payment_event_id,OLD.stripe_account_id,OLD.kind,OLD.amount_cents,OLD.reason,OLD.actor_id)
     OR (OLD.stripe_object_id IS NOT NULL AND NEW.stripe_object_id IS DISTINCT FROM OLD.stripe_object_id) THEN
    RAISE EXCEPTION 'Adjustment identity and authorization are immutable';
  END IF;
  IF OLD.kind='refund' AND OLD.state IN ('succeeded','failed','canceled') AND NEW.state<>OLD.state THEN
    NEW.state:=OLD.state; -- stale create response cannot regress a settled refund
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER billing_adjustment_guard BEFORE UPDATE OR DELETE ON billing_adjustments
  FOR EACH ROW EXECUTE FUNCTION billing_adjustment_guard();
CREATE TABLE public.billing_provider_inputs (
  stripe_account_id text NOT NULL,
  stripe_charge_id text NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  gross_cents integer NOT NULL,
  refunded_cents integer NOT NULL,
  fee_cents integer,
  net_cents integer,
  currency text NOT NULL,
  balance_transaction_id text,
  observed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(stripe_account_id,stripe_charge_id)
);
ALTER TABLE public.payment_events ADD COLUMN billing_agreement_id uuid REFERENCES public.billing_agreements(id);
ALTER TABLE public.payment_events ADD COLUMN stripe_account_id text;
ALTER TABLE public.payment_events ADD COLUMN billing_identity text;
CREATE UNIQUE INDEX payment_billing_identity ON public.payment_events(stripe_account_id,billing_identity)
  WHERE billing_identity IS NOT NULL;
CREATE UNIQUE INDEX payment_paid_intent_identity ON public.payment_events(stripe_account_id,stripe_payment_intent_id)
  WHERE status='paid' AND stripe_account_id IS NOT NULL AND stripe_payment_intent_id IS NOT NULL;
CREATE UNIQUE INDEX payment_paid_invoice_identity ON public.payment_events(stripe_account_id,stripe_invoice_id)
  WHERE status='paid' AND stripe_account_id IS NOT NULL AND stripe_invoice_id IS NOT NULL;
-- Financial writes go through verified server handlers, not broad legacy RLS.
REVOKE INSERT,UPDATE,DELETE ON public.payment_events, public.scheduled_charges FROM anon,authenticated;

-- Local ledger identity is merchant-scoped; original gross payment is immutable.
CREATE FUNCTION public.billing_payment_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE a billing_agreements; BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.billing_identity IS NOT NULL THEN RAISE EXCEPTION 'Audited payment cannot be deleted'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' AND OLD.billing_identity IS NOT NULL AND
    (NEW.tenant_id,NEW.family_id,NEW.membership_id,NEW.amount_cents,NEW.status,NEW.stripe_account_id,NEW.billing_identity,
     NEW.billing_agreement_id)
    IS DISTINCT FROM
    (OLD.tenant_id,OLD.family_id,OLD.membership_id,OLD.amount_cents,OLD.status,OLD.stripe_account_id,OLD.billing_identity,
     OLD.billing_agreement_id)
    THEN RAISE EXCEPTION 'Keep original payment; append an adjustment'; END IF;
  -- Verified reconciliation may enrich missing provider links, never replace
  -- an established link or change the original cash amount/status/identity.
  IF TG_OP='UPDATE' AND OLD.billing_identity IS NOT NULL AND
    ((OLD.stripe_payment_intent_id IS NOT NULL AND NEW.stripe_payment_intent_id IS DISTINCT FROM OLD.stripe_payment_intent_id)
      OR (OLD.stripe_invoice_id IS NOT NULL AND NEW.stripe_invoice_id IS DISTINCT FROM OLD.stripe_invoice_id)) THEN
    RAISE EXCEPTION 'Existing provider payment link is immutable';
  END IF;
  SELECT * INTO a FROM billing_agreements WHERE membership_id=NEW.membership_id;
  IF FOUND THEN
    IF NEW.tenant_id<>a.tenant_id OR NEW.family_id<>a.family_id OR
       (NEW.stripe_account_id IS NOT NULL AND NEW.stripe_account_id<>a.stripe_account_id) THEN
      RAISE EXCEPTION 'Payment tenant or merchant mismatch';
    END IF;
    NEW.billing_agreement_id:=a.id; NEW.stripe_account_id:=a.stripe_account_id;
    NEW.billing_identity:=coalesce(NEW.billing_identity,
      CASE WHEN NEW.stripe_invoice_id IS NOT NULL THEN 'invoice:'||NEW.stripe_invoice_id||':'||NEW.status||
        CASE WHEN NEW.status='failed' THEN ':'||coalesce(NEW.error_code,'unknown') ELSE '' END
      WHEN NEW.stripe_payment_intent_id IS NOT NULL THEN 'pi:'||NEW.stripe_payment_intent_id||':'||NEW.status END);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER billing_payment_guard BEFORE INSERT OR UPDATE OR DELETE ON public.payment_events
  FOR EACH ROW EXECUTE FUNCTION public.billing_payment_guard();

CREATE FUNCTION public.billing_bind(p_membership uuid,p_tenant uuid) RETURNS public.billing_agreements
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE m memberships; f families; l locations; a billing_agreements; BEGIN
  SELECT * INTO STRICT m FROM memberships WHERE id=p_membership AND tenant_id=p_tenant FOR UPDATE;
  SELECT * INTO a FROM billing_agreements WHERE membership_id=m.id;
  IF FOUND THEN RETURN a; END IF;
  -- Existing billing needs explicit provenance reconciliation, not a guessed location.
  IF EXISTS(SELECT 1 FROM billing_legacy_memberships WHERE membership_id=m.id)
     OR m.stripe_subscription_id IS NOT NULL OR EXISTS(SELECT 1 FROM payment_events WHERE membership_id=m.id)
     OR EXISTS(SELECT 1 FROM scheduled_charges WHERE membership_id=m.id) THEN
    RAISE EXCEPTION 'Legacy merchant ownership requires verified adoption before billing';
  END IF;
  SELECT * INTO STRICT f FROM families WHERE id=m.family_id AND tenant_id=p_tenant;
  SELECT * INTO STRICT l FROM locations WHERE id=f.primary_location_id AND tenant_id=p_tenant FOR UPDATE;
  IF l.stripe_account_id IS NULL OR l.stripe_onboarding_status<>'connected' THEN
    RAISE EXCEPTION 'Intended location merchant is unavailable; no platform fallback';
  END IF;
  INSERT INTO billing_agreements(membership_id,tenant_id,family_id,location_id,stripe_account_id)
    VALUES(m.id,p_tenant,m.family_id,l.id,l.stripe_account_id) RETURNING * INTO a;
  RETURN a;
END $$;
CREATE FUNCTION public.billing_new_membership() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NEW.amount_cents>0 THEN PERFORM billing_bind(NEW.id,NEW.tenant_id); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER billing_new_membership AFTER INSERT ON memberships
  FOR EACH ROW EXECUTE FUNCTION billing_new_membership();

CREATE FUNCTION public.billing_agreement_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Merchant ownership cannot be deleted'; END IF;
  IF (NEW.membership_id,NEW.tenant_id,NEW.family_id,NEW.location_id,NEW.stripe_account_id)
    IS DISTINCT FROM (OLD.membership_id,OLD.tenant_id,OLD.family_id,OLD.location_id,OLD.stripe_account_id)
    OR (OLD.stripe_customer_id IS NOT NULL AND NEW.stripe_customer_id IS DISTINCT FROM OLD.stripe_customer_id) THEN
    RAISE EXCEPTION 'Merchant ownership is immutable; migration requires separate approval';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER billing_agreement_guard BEFORE UPDATE OR DELETE ON billing_agreements
  FOR EACH ROW EXECUTE FUNCTION billing_agreement_guard();

CREATE FUNCTION public.billing_schedule_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE a billing_agreements; BEGIN
  IF TG_OP='UPDATE' AND EXISTS(SELECT 1 FROM billing_obligations WHERE scheduled_charge_id=OLD.id) AND
    (NEW.membership_id,NEW.tenant_id,NEW.family_id,NEW.amount_cents) IS DISTINCT FROM
    (OLD.membership_id,OLD.tenant_id,OLD.family_id,OLD.amount_cents) THEN
    RAISE EXCEPTION 'Collectible obligation cannot be changed'; END IF;
  SELECT * INTO STRICT a FROM billing_agreements WHERE membership_id=NEW.membership_id;
  IF (a.tenant_id,a.family_id) IS DISTINCT FROM (NEW.tenant_id,NEW.family_id) THEN
    RAISE EXCEPTION 'Scheduled charge scope mismatch'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER billing_schedule_guard BEFORE INSERT OR UPDATE ON scheduled_charges
  FOR EACH ROW EXECUTE FUNCTION billing_schedule_guard();
CREATE UNIQUE INDEX billing_schedule_membership ON scheduled_charges(membership_id)
  WHERE status IN ('pending','paid','failed');
-- Each current enrollment has one balance/deferred obligation. Existing duplicates
-- deliberately fail activation and must be reconciled, never deleted automatically.

CREATE OR REPLACE FUNCTION public.activate_membership_with_scheduled_charge(
  p_membership_id uuid,p_tenant_id uuid,p_family_id uuid,p_amount_cents integer,p_charge_date date
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s scheduled_charges; BEGIN
  PERFORM 1 FROM memberships WHERE id=p_membership_id AND tenant_id=p_tenant_id AND family_id=p_family_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Membership scope mismatch'; END IF;
  SELECT * INTO s FROM scheduled_charges WHERE membership_id=p_membership_id;
  IF FOUND THEN
    IF (s.tenant_id,s.family_id,s.amount_cents,s.charge_date) IS DISTINCT FROM
      (p_tenant_id,p_family_id,p_amount_cents,p_charge_date) THEN RAISE EXCEPTION 'Existing scheduled obligation differs'; END IF;
    RETURN;
  END IF;
  INSERT INTO scheduled_charges(tenant_id,family_id,membership_id,amount_cents,charge_date)
    VALUES(p_tenant_id,p_family_id,p_membership_id,p_amount_cents,p_charge_date);
  UPDATE memberships SET status='active',updated_at=now() WHERE id=p_membership_id AND status NOT IN ('cancelled','paused');
END $$;
REVOKE ALL ON FUNCTION public.activate_membership_with_scheduled_charge(uuid,uuid,uuid,integer,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.activate_membership_with_scheduled_charge(uuid,uuid,uuid,integer,date) TO service_role;

CREATE FUNCTION public.billing_claim(p_limit integer DEFAULT 25) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE o billing_obligations; a billing_agreements; BEGIN
  INSERT INTO billing_reconciliation(tenant_id,stripe_account_id,object_id,issue)
    SELECT ba.tenant_id,ba.stripe_account_id,b.id::text,'worker_exhausted'
    FROM billing_obligations b JOIN billing_agreements ba ON ba.id=b.agreement_id
    WHERE b.state IN ('unknown','processing') AND b.attempts>=8 AND coalesce(b.lease_until,'epoch')<now()
    ON CONFLICT(stripe_account_id,object_id,issue) DO NOTHING;
  INSERT INTO billing_reconciliation(tenant_id,stripe_account_id,object_id,issue,state,resolution)
    SELECT s.tenant_id,'unverified',s.id::text,'legacy_merchant_unverified','blocked','Verified merchant adoption required; no collection attempted'
    FROM scheduled_charges s WHERE s.status='pending' AND s.charge_date<=current_date
      AND NOT EXISTS(SELECT 1 FROM billing_agreements ba WHERE ba.membership_id=s.membership_id)
    ON CONFLICT(stripe_account_id,object_id,issue) DO NOTHING;
  INSERT INTO billing_obligations(agreement_id,scheduled_charge_id,amount_cents)
    SELECT ba.id,s.id,s.amount_cents FROM scheduled_charges s
    JOIN billing_agreements ba ON ba.membership_id=s.membership_id AND ba.tenant_id=s.tenant_id AND ba.family_id=s.family_id
    WHERE s.status='pending' AND s.charge_date<=current_date
    ON CONFLICT(scheduled_charge_id) DO NOTHING;
  FOR o IN SELECT b.* FROM billing_obligations b
    WHERE b.state IN ('ready','processing','unknown') AND coalesce(b.lease_until,'epoch')<now() AND b.attempts<8
    ORDER BY b.updated_at FOR UPDATE SKIP LOCKED LIMIT least(greatest(p_limit,1),100)
  LOOP
    UPDATE billing_obligations SET claim_token=gen_random_uuid(),lease_until=now()+interval '5 minutes',
      started_at=coalesce(started_at,now()),attempts=attempts+1,state='processing',updated_at=now()
      WHERE id=o.id RETURNING * INTO o;
    SELECT * INTO STRICT a FROM billing_agreements WHERE id=o.agreement_id;
    RETURN NEXT to_jsonb(o)||jsonb_build_object('merchant',to_jsonb(a));
  END LOOP;
END $$;

-- Every local transition and successful ledger write commits in ONE transaction.
CREATE FUNCTION public.billing_observe(p_id uuid,p_token uuid,p_intent text,p_state text,p_detail text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE o billing_obligations; a billing_agreements; BEGIN
  SELECT * INTO STRICT o FROM billing_obligations WHERE id=p_id FOR UPDATE;
  IF o.claim_token IS DISTINCT FROM p_token OR o.lease_until<now() THEN RAISE EXCEPTION 'Stale worker'; END IF;
  IF o.stripe_payment_intent_id IS NOT NULL AND o.stripe_payment_intent_id IS DISTINCT FROM p_intent THEN
    RAISE EXCEPTION 'Cannot replace obligation payment'; END IF;
  IF p_state NOT IN ('processing','unknown','requires_action','failed','paid','cancelled','blocked') THEN
    RAISE EXCEPTION 'Unsupported observation'; END IF;
  IF o.state='paid' AND p_state<>'paid' THEN RETURN; END IF;
  SELECT * INTO STRICT a FROM billing_agreements WHERE id=o.agreement_id;
  IF p_state='paid' THEN
    IF p_intent IS NULL THEN RAISE EXCEPTION 'Confirmed payment required'; END IF;
    INSERT INTO payment_events(tenant_id,family_id,membership_id,amount_cents,status,payment_method,
      stripe_payment_intent_id,stripe_account_id,billing_identity)
    VALUES(a.tenant_id,a.family_id,a.membership_id,o.amount_cents,'paid','card',p_intent,a.stripe_account_id,'pi:'||p_intent||':paid')
    ON CONFLICT(stripe_account_id,billing_identity) WHERE billing_identity IS NOT NULL DO NOTHING;
    UPDATE scheduled_charges SET status='paid',stripe_payment_intent_id=p_intent,updated_at=now() WHERE id=o.scheduled_charge_id;
  ELSIF p_state IN ('failed','requires_action') THEN
    UPDATE scheduled_charges SET status='failed',stripe_payment_intent_id=p_intent,failure_reason=p_detail,updated_at=now()
      WHERE id=o.scheduled_charge_id AND status<>'paid';
    IF p_intent IS NOT NULL THEN
      INSERT INTO payment_events(tenant_id,family_id,membership_id,amount_cents,status,payment_method,
        stripe_payment_intent_id,stripe_account_id,billing_identity,error_code)
      VALUES(a.tenant_id,a.family_id,a.membership_id,o.amount_cents,'failed','card',p_intent,a.stripe_account_id,
        'pi:'||p_intent||':failed',left(p_detail,100))
      ON CONFLICT(stripe_account_id,billing_identity) WHERE billing_identity IS NOT NULL DO NOTHING;
    END IF;
  END IF;
  UPDATE billing_obligations SET state=p_state,stripe_payment_intent_id=p_intent,detail=left(p_detail,500),
    lease_until=CASE WHEN p_state='processing' THEN lease_until ELSE NULL END,updated_at=now() WHERE id=o.id;
  IF p_state IN ('unknown','blocked') THEN
    INSERT INTO billing_reconciliation(tenant_id,stripe_account_id,object_id,issue)
    VALUES(a.tenant_id,a.stripe_account_id,o.id::text,'scheduled_'||p_state)
    ON CONFLICT(stripe_account_id,object_id,issue) DO UPDATE SET state='open',resolved_at=NULL,resolution=NULL,observed_at=now();
  END IF;
END $$;

CREATE FUNCTION public.billing_settle_obligation(p_id uuid,p_intent text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE o billing_obligations; a billing_agreements; BEGIN
  SELECT * INTO STRICT o FROM billing_obligations WHERE id=p_id FOR UPDATE;
  SELECT * INTO STRICT a FROM billing_agreements WHERE id=o.agreement_id;
  IF o.stripe_payment_intent_id IS NOT NULL AND o.stripe_payment_intent_id<>p_intent THEN
    RAISE EXCEPTION 'Obligation identity mismatch'; END IF;
  IF NOT EXISTS(SELECT 1 FROM payment_events WHERE stripe_account_id=a.stripe_account_id
    AND stripe_payment_intent_id=p_intent AND status='paid' AND amount_cents=o.amount_cents) THEN
    RAISE EXCEPTION 'Verified cash ledger entry required before settlement'; END IF;
  UPDATE billing_obligations SET stripe_payment_intent_id=p_intent,state='paid',lease_until=NULL,
    claim_token=NULL,updated_at=now() WHERE id=o.id;
  UPDATE scheduled_charges SET status='paid',stripe_payment_intent_id=p_intent,updated_at=now() WHERE id=o.scheduled_charge_id;
  UPDATE billing_reconciliation SET state='resolved',resolution='Recovered original payment and ledger without collecting again',
    resolved_at=now() WHERE stripe_account_id=a.stripe_account_id AND object_id=o.id::text AND state<>'resolved';
END $$;

CREATE FUNCTION public.billing_reserve_refund(p_id uuid,p_payment uuid,p_tenant uuid,p_actor uuid,p_amount integer,p_reason text)
RETURNS billing_adjustments LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p payment_events; r billing_adjustments; used bigint; BEGIN
  SELECT * INTO STRICT p FROM payment_events WHERE id=p_payment AND tenant_id=p_tenant FOR UPDATE;
  SELECT * INTO r FROM billing_adjustments WHERE id=p_id;
  IF FOUND THEN
    IF (r.payment_event_id,r.tenant_id,r.amount_cents,r.reason,r.actor_id) IS DISTINCT FROM
      (p_payment,p_tenant,p_amount,p_reason,p_actor) OR r.kind<>'refund' THEN
      RAISE EXCEPTION 'Retry identity reused with different refund details'; END IF;
    RETURN r;
  END IF;
  IF p.status<>'paid' OR p.stripe_account_id IS NULL OR p.stripe_payment_intent_id IS NULL THEN
    RAISE EXCEPTION 'Refund requires verified merchant-owned paid payment'; END IF;
  IF EXISTS(SELECT 1 FROM billing_adjustments WHERE payment_event_id=p.id AND kind='dispute'
    AND state NOT IN ('won','warning_closed')) THEN RAISE EXCEPTION 'Disputed payment needs finance review'; END IF;
  SELECT coalesce(sum(amount_cents),0) INTO used FROM billing_adjustments
    WHERE payment_event_id=p.id AND kind='refund' AND state NOT IN ('failed','canceled');
  IF p_amount IS NULL OR p_amount<=0 OR p_amount>p.amount_cents-used THEN
    RAISE EXCEPTION 'Amount exceeds remaining refundable collection'; END IF;
  INSERT INTO billing_adjustments(id,tenant_id,payment_event_id,stripe_account_id,kind,amount_cents,reason,actor_id)
    VALUES(p_id,p_tenant,p.id,p.stripe_account_id,'refund',p_amount,p_reason,p_actor) RETURNING * INTO r;
  RETURN r;
END $$;

CREATE FUNCTION public.billing_record_payment(p_agreement uuid,p_intent text,p_invoice text,p_amount integer,p_at timestamptz,p_actor uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE a billing_agreements; p payment_events; result uuid; BEGIN
  SELECT * INTO STRICT a FROM billing_agreements WHERE id=p_agreement FOR UPDATE;
  IF p_intent IS NULL OR p_amount IS NULL OR p_amount<=0 THEN RAISE EXCEPTION 'Verified positive cash collection required'; END IF;
  SELECT * INTO p FROM payment_events WHERE membership_id=a.membership_id AND status='paid'
    AND (stripe_payment_intent_id=p_intent OR (p_invoice IS NOT NULL AND stripe_invoice_id=p_invoice)) FOR UPDATE;
  IF FOUND THEN
    IF (p.tenant_id,p.family_id,p.amount_cents) IS DISTINCT FROM (a.tenant_id,a.family_id,p_amount)
      OR (p.stripe_account_id IS NOT NULL AND p.stripe_account_id<>a.stripe_account_id)
      OR (p.stripe_payment_intent_id IS NOT NULL AND p.stripe_payment_intent_id<>p_intent)
      OR (p.stripe_invoice_id IS NOT NULL AND p_invoice IS NOT NULL AND p.stripe_invoice_id<>p_invoice) THEN
      RAISE EXCEPTION 'Existing ledger differs; finance review required'; END IF;
    -- Bind legacy receipts and enrich already-audited PI-first receipts alike.
    -- Keep existing cash identity and all original economic facts unchanged.
    UPDATE payment_events SET stripe_account_id=a.stripe_account_id,billing_agreement_id=a.id,
      billing_identity=coalesce(billing_identity,'pi:'||p_intent||':paid'),
      stripe_payment_intent_id=coalesce(stripe_payment_intent_id,p_intent),
      stripe_invoice_id=coalesce(stripe_invoice_id,p_invoice) WHERE id=p.id;
    result:=p.id;
  ELSE
    INSERT INTO payment_events(tenant_id,family_id,membership_id,amount_cents,status,payment_method,
      stripe_payment_intent_id,stripe_invoice_id,stripe_account_id,billing_identity,created_at)
    VALUES(a.tenant_id,a.family_id,a.membership_id,p_amount,'paid','card',p_intent,p_invoice,
      a.stripe_account_id,'pi:'||p_intent||':paid',p_at) RETURNING id INTO result;
  END IF;
  INSERT INTO billing_reconciliation(tenant_id,stripe_account_id,object_id,issue,state,resolution,actor_id,resolved_at)
    VALUES(a.tenant_id,a.stripe_account_id,p_intent,'ledger_collection','resolved',
      'Verified Stripe cash collection linked to immutable ledger entry',p_actor,now())
    ON CONFLICT(stripe_account_id,object_id,issue) DO UPDATE SET state='resolved',resolution=excluded.resolution,
      actor_id=coalesce(excluded.actor_id,billing_reconciliation.actor_id),resolved_at=now();
  UPDATE billing_reconciliation SET state='resolved',resolution='Verified original cash collection and repaired ledger',
    actor_id=coalesce(p_actor,actor_id),resolved_at=now()
    WHERE stripe_account_id=a.stripe_account_id AND object_id=p_intent AND issue='collection_mismatch';
  RETURN result;
END $$;

-- Serializes against agreement creation and blocks ALL history, unresolved legacy
-- membership ownership, adjustments, and incomplete enrollment dependencies.
CREATE FUNCTION public.billing_disconnect(p_location uuid,p_tenant uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE l locations; BEGIN
  SELECT * INTO STRICT l FROM locations WHERE id=p_location AND tenant_id=p_tenant FOR UPDATE;
  IF EXISTS(SELECT 1 FROM billing_agreements WHERE stripe_account_id=l.stripe_account_id)
    OR EXISTS(SELECT 1 FROM memberships m JOIN families f ON f.id=m.family_id
      WHERE f.primary_location_id=l.id AND (m.stripe_subscription_id IS NOT NULL OR m.status<>'cancelled'))
    OR EXISTS(SELECT 1 FROM billing_reconciliation WHERE stripe_account_id=l.stripe_account_id AND state<>'resolved')
    OR EXISTS(SELECT 1 FROM payment_events WHERE stripe_account_id=l.stripe_account_id) THEN
    RAISE EXCEPTION 'Disconnect blocked: billing agreements, history, or unresolved obligations need an approved merchant transition. No subscriptions were cancelled.';
  END IF;
  UPDATE locations SET stripe_account_id=NULL,stripe_onboarding_status='not_connected',updated_at=now() WHERE id=l.id;
END $$;
CREATE FUNCTION public.billing_location_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF NEW.stripe_account_id IS DISTINCT FROM OLD.stripe_account_id AND OLD.stripe_account_id IS NOT NULL AND
    (EXISTS(SELECT 1 FROM billing_agreements WHERE stripe_account_id=OLD.stripe_account_id) OR
     EXISTS(SELECT 1 FROM families f JOIN memberships m ON m.family_id=f.id WHERE f.primary_location_id=OLD.id)) THEN
    RAISE EXCEPTION 'Merchant change blocked: billing dependencies require an approved transition'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER billing_location_guard BEFORE UPDATE ON locations FOR EACH ROW EXECUTE FUNCTION billing_location_guard();
CREATE FUNCTION public.billing_family_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF (NEW.tenant_id,NEW.primary_location_id) IS DISTINCT FROM (OLD.tenant_id,OLD.primary_location_id)
    AND EXISTS(SELECT 1 FROM billing_agreements WHERE family_id=OLD.id) THEN
    RAISE EXCEPTION 'Family location change needs an approved merchant review; existing billing will not be rerouted';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER billing_family_guard BEFORE UPDATE ON families FOR EACH ROW EXECUTE FUNCTION billing_family_guard();
CREATE FUNCTION public.billing_membership_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM billing_agreements WHERE membership_id=OLD.id) AND
    ((NEW.tenant_id,NEW.family_id) IS DISTINCT FROM (OLD.tenant_id,OLD.family_id)
     OR (OLD.stripe_subscription_id IS NOT NULL AND NEW.stripe_subscription_id IS DISTINCT FROM OLD.stripe_subscription_id)) THEN
    RAISE EXCEPTION 'Existing billing identity cannot be reassigned';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER billing_membership_guard BEFORE UPDATE ON memberships FOR EACH ROW EXECUTE FUNCTION billing_membership_guard();

DO $$ DECLARE t text; f regprocedure; BEGIN
  FOREACH t IN ARRAY ARRAY['billing_legacy_memberships','billing_agreements','billing_obligations','billing_requests','billing_adjustments','billing_reconciliation','billing_provider_inputs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated',t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role',t);
  END LOOP;
  FOR f IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname LIKE 'billing_%' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated',f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f);
  END LOOP;
END $$;
COMMIT;
