-- Minimal isolated schema with the billing columns from current migrations.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE TABLE tenants(id uuid PRIMARY KEY);
CREATE TABLE locations(id uuid PRIMARY KEY, tenant_id uuid REFERENCES tenants(id), stripe_account_id text,
  stripe_onboarding_status text, updated_at timestamptz);
CREATE TABLE families(id uuid PRIMARY KEY,tenant_id uuid REFERENCES tenants(id),primary_location_id uuid REFERENCES locations(id));
CREATE TABLE memberships(id uuid PRIMARY KEY,tenant_id uuid REFERENCES tenants(id),family_id uuid REFERENCES families(id),
  stripe_subscription_id text,status text,updated_at timestamptz,amount_cents integer DEFAULT 10000);
CREATE TABLE payment_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid REFERENCES tenants(id),
  family_id uuid REFERENCES families(id),membership_id uuid REFERENCES memberships(id), amount_cents integer CHECK(amount_cents>=0),
  status text CHECK(status IN ('paid','failed','refunded','waived')),payment_method text,
  stripe_payment_intent_id text,stripe_invoice_id text,error_code text,created_at timestamptz DEFAULT now());
CREATE TABLE scheduled_charges(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid REFERENCES tenants(id),
  family_id uuid REFERENCES families(id),membership_id uuid REFERENCES memberships(id),amount_cents integer CHECK(amount_cents>0),
  charge_date date,status text DEFAULT 'pending' CHECK(status IN ('pending','paid','failed')),
  stripe_payment_intent_id text,failure_reason text,updated_at timestamptz);
INSERT INTO tenants VALUES('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002');
INSERT INTO locations VALUES
('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','acct_one','connected',now()),
('10000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','acct_two','connected',now()),
('10000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000002','acct_other','connected',now());
INSERT INTO families VALUES
('20000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001'),
('20000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000003');
INSERT INTO memberships VALUES
('30000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000002',NULL,'active',now(),10000);
