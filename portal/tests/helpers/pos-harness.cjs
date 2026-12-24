/**
 * The real POS route handlers against a throwaway local PostgreSQL carrying the
 * real POS migrations. Only the transport is stood in: a small query builder
 * that speaks SQL, and (by default) an in-memory Stripe.
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('typescript');

const portal = path.resolve(__dirname, '../..');
const migrations = path.resolve(portal, '../supabase/migrations');

const SCHEMA = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE TABLE tenants (id uuid PRIMARY KEY, name text);
CREATE TABLE locations (id uuid PRIMARY KEY, tenant_id uuid REFERENCES tenants, name text, email text,
  stripe_account_id text, stripe_onboarding_status text);
CREATE TABLE families (id uuid PRIMARY KEY, tenant_id uuid, parent_first_name text, parent_last_name text,
  parent_email text, stripe_customer_id text, stripe_connected_customer_id text);
CREATE TABLE kids (id uuid PRIMARY KEY, family_id uuid REFERENCES families, first_name text, last_name text);
CREATE TABLE session_types (id uuid PRIMARY KEY, tenant_id uuid, name text);
CREATE TABLE products (id uuid PRIMARY KEY, tenant_id uuid, name text, description text, category text,
  dollar_price_cents integer, is_purchasable boolean DEFAULT true, is_active boolean DEFAULT true,
  inventory_count integer, updated_at timestamptz);
CREATE TABLE promo_codes (id uuid PRIMARY KEY, tenant_id uuid, code text, discount_type text, discount_value integer,
  max_redemptions integer, redemptions_used integer DEFAULT 0, expires_at timestamptz, is_active boolean DEFAULT true);
CREATE TABLE memberships (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, family_id uuid NOT NULL,
  kid_id uuid NOT NULL, plan_name text NOT NULL, plan_type text NOT NULL CHECK (plan_type IN ('eft','otc')),
  status text, amount_cents integer NOT NULL CHECK (amount_cents >= 0), sessions_total integer CHECK (sessions_total > 0),
  sessions_remaining integer, expires_at timestamptz, started_at timestamptz);
CREATE TABLE payment_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
  family_id uuid NOT NULL, membership_id uuid, amount_cents integer NOT NULL CHECK (amount_cents >= 0),
  status text NOT NULL, payment_method text NOT NULL CHECK (payment_method IN ('eft','card','cash')),
  stripe_payment_intent_id text, created_at timestamptz DEFAULT now());
`;

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const IDS = {
  tenant: id(1), location: id(2), noStripe: id(3), family: id(4), kid: id(5), sibling: id(6), sessionType: id(7),
  gloves: id(8), bat: id(9), pack: id(10), badPack: id(11), dropIn: id(12), promo: id(13), usedPromo: id(14),
};

function seed({ account = 'acct_fixture', customer = 'cus_fixture', email = 'fixture@example.test' } = {}) {
  return `
INSERT INTO tenants VALUES ('${IDS.tenant}', 'Fixture');
INSERT INTO locations (id, tenant_id, name, email, stripe_account_id, stripe_onboarding_status)
  VALUES ('${IDS.location}', '${IDS.tenant}', 'Frisco', 'desk@example.test', '${account}', 'connected'),
         ('${IDS.noStripe}', '${IDS.tenant}', 'Plano', 'desk@example.test', NULL, 'not_connected');
INSERT INTO families VALUES ('${IDS.family}', '${IDS.tenant}', 'Sam', 'Parent', '${email}', '${customer}', NULL);
INSERT INTO kids VALUES ('${IDS.kid}', '${IDS.family}', 'Maya', 'Parent'), ('${IDS.sibling}', '${IDS.family}', 'Liam', 'Parent');
INSERT INTO session_types VALUES ('${IDS.sessionType}', '${IDS.tenant}', 'Private lesson');
INSERT INTO products (id, tenant_id, name, category, dollar_price_cents, inventory_count, pack_session_type_id, pack_sessions) VALUES
  ('${IDS.gloves}', '${IDS.tenant}', 'Gloves', 'gear', 2500, 10, NULL, NULL),
  ('${IDS.bat}', '${IDS.tenant}', 'Bat', 'equipment', 9000, 1, NULL, NULL),
  ('${IDS.pack}', '${IDS.tenant}', '4-Lesson Pack', 'sessions', 14900, NULL, '${IDS.sessionType}', 4),
  ('${IDS.badPack}', '${IDS.tenant}', 'Old Pack', 'sessions', 5000, NULL, NULL, NULL),
  ('${IDS.dropIn}', '${IDS.tenant}', 'Drop-in', 'drop_in', 2000, NULL, NULL, NULL);
INSERT INTO promo_codes (id, tenant_id, code, discount_type, discount_value, max_redemptions, redemptions_used)
  VALUES ('${IDS.promo}', '${IDS.tenant}', 'TEN', 'percent', 10, NULL, 0),
         ('${IDS.usedPromo}', '${IDS.tenant}', 'GONE', 'percent', 10, 1, 1);
`;
}

function startPostgres(seedOptions) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-pg-'));
  const bin = path.dirname(execFileSync('which', ['psql'], { encoding: 'utf8' }).trim());
  const args = ['-h', dir, '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-X', '-Atq'];
  const sql = (input) => execFileSync(path.join(bin, 'psql'), args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  execFileSync(path.join(bin, 'initdb'), ['-D', path.join(dir, 'data'), '-U', 'postgres', '-A', 'trust', '--no-locale', '-E', 'UTF8'], { stdio: 'pipe' });
  execFileSync(path.join(bin, 'pg_ctl'), ['-D', path.join(dir, 'data'), '-l', path.join(dir, 'log'), '-o', `-k ${dir} -c listen_addresses=''`, '-w', 'start'], { stdio: 'pipe' });
  sql(SCHEMA);
  sql(fs.readFileSync(path.join(migrations, '20261217000000_pos_retail_sales.sql'), 'utf8'));
  // Applied twice: the migration must be safe to re-run.
  const next = fs.readFileSync(path.join(migrations, '20270116120000_pos_checkout_completion.sql'), 'utf8');
  sql(next);
  sql(next);
  sql(seed(seedOptions));
  return {
    sql,
    stop: () => {
      execFileSync(path.join(bin, 'pg_ctl'), ['-D', path.join(dir, 'data'), '-m', 'immediate', 'stop'], { stdio: 'pipe' });
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

const lit = (value) => {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return `'${String(value).replace(/'/g, "''")}'`;
};

/** Enough of the Supabase query builder for the POS handlers. */
function supabaseOn(sql) {
  const run = (statement) => {
    try {
      const out = sql(`WITH r AS (${statement}) SELECT coalesce(json_agg(r), '[]') FROM r;`);
      return { data: JSON.parse(out), error: null };
    } catch (error) {
      const text = String(error.stderr || error.message);
      return { data: null, error: { message: text.split('\n')[0], code: /duplicate key/.test(text) ? '23505' : undefined } };
    }
  };
  const from = (table) => {
    const state = { op: 'select', columns: '*', where: [], order: [], limit: null, values: null, single: null };
    const condition = (column, op, value) => {
      if (column.includes('.')) return 'TRUE';
      if (op === 'is') return `${column} IS ${value === null || value === 'null' ? 'NULL' : value}`;
      return `${column} ${op} ${lit(value)}`;
    };
    const api = {
      select(columns = '*') {
        // Embedded relations are dropped, however deeply they nest.
        let flat = columns;
        while (/\w+(!\w+)?\([^()]*\)/.test(flat)) flat = flat.replace(/\w+(!\w+)?\([^()]*\)/g, '');
        state.columns = flat.split(',').map((c) => c.trim()).filter(Boolean).join(', ') || '*';
        if (/!inner\(/.test(columns)) {
          const [, child] = columns.match(/(\w+)!inner\(/);
          state.where.push(`EXISTS (SELECT 1 FROM ${child} WHERE ${child}.pos_order_id = ${table}.id)`);
        }
        return api;
      },
      insert(values) { state.op = 'insert'; state.values = [values].flat(); return api; },
      update(values) { state.op = 'update'; state.values = values; return api; },
      delete() { state.op = 'delete'; return api; },
      eq(c, v) { state.where.push(condition(c, '=', v)); return api; },
      neq(c, v) { state.where.push(condition(c, '<>', v)); return api; },
      gte(c, v) { state.where.push(condition(c, '>=', v)); return api; },
      ilike(c, v) { state.where.push(`${c} ILIKE ${lit(v)}`); return api; },
      is(c, v) { state.where.push(condition(c, 'is', v)); return api; },
      not(c, op, v) { state.where.push(`NOT (${condition(c, op, v)})`); return api; },
      in(c, v) { state.where.push(v.length ? `${c} IN (${v.map(lit).join(',')})` : 'FALSE'); return api; },
      or(expression) {
        state.where.push(`(${expression.split(',').map((part) => {
          const [column, op, ...rest] = part.split('.');
          return condition(column, { is: 'is', lt: '<', eq: '=' }[op], rest.join('.'));
        }).join(' OR ')})`);
        return api;
      },
      order(c, o) { state.order.push(`${c} ${o?.ascending === false ? 'DESC' : 'ASC'}`); return api; },
      limit(n) { state.limit = n; return api; },
      single() { state.single = 'single'; return api; },
      maybeSingle() { state.single = 'maybe'; return api; },
      then(resolve, reject) {
        const where = state.where.length ? ` WHERE ${state.where.join(' AND ')}` : '';
        let statement;
        if (state.op === 'insert') {
          const keys = Object.keys(state.values[0]).filter((k) => state.values[0][k] !== undefined);
          statement = `INSERT INTO ${table} (${keys.join(',')}) VALUES ${state.values.map((row) => `(${keys.map((k) => lit(row[k])).join(',')})`).join(',')} RETURNING *`;
        } else if (state.op === 'update') {
          statement = `UPDATE ${table} SET ${Object.entries(state.values).map(([k, v]) => `${k} = ${lit(v)}`).join(', ')}${where} RETURNING *`;
        } else if (state.op === 'delete') {
          statement = `DELETE FROM ${table}${where} RETURNING *`;
        } else {
          statement = `SELECT ${state.columns} FROM ${table}${where}${state.order.length ? ` ORDER BY ${state.order.join(',')}` : ''}${state.limit ? ` LIMIT ${state.limit}` : ''}`;
        }
        const result = run(statement);
        if (state.single && result.data) {
          if (result.data.length === 0 && state.single === 'single') result.error = { message: 'no rows' };
          result.data = result.data[0] ?? null;
        }
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    return api;
  };
  return {
    from,
    rpc: async (name, args = {}) => {
      const call = Object.entries(args).map(([k, v]) => `${k} => ${lit(v)}`).join(', ');
      const result = run(`SELECT public.${name}(${call}) AS value`);
      return { data: result.data?.[0]?.value ?? null, error: result.error };
    },
  };
}

/** Stripe as far as the POS uses it, including idempotency keys. */
function fakeStripe() {
  const intents = new Map();
  const sessions = new Map();
  const keys = new Map();
  const stripe = {
    intents, sessions,
    /** 'ok' | 'decline' | 'requires_action' for the next saved-card confirm. */
    nextConfirm: 'ok',
    /** Throw on the next request whose path matches, after it has taken effect. */
    loseReply: null,
    succeeded: () => [...intents.values()].filter((i) => i.status === 'succeeded'),
    /** The customer pays in the card sheet or on the Checkout page. */
    payIntent(intentId) { Object.assign(intents.get(intentId), { status: 'succeeded' }); },
    paySession(sessionId) {
      const session = sessions.get(sessionId);
      const intent = { id: `pi_link_${intents.size + 1}`, status: 'succeeded', amount: session.amount, metadata: session.intentMetadata };
      intents.set(intent.id, intent);
      Object.assign(session, { status: 'complete', payment_status: 'paid', payment_intent: intent.id });
    },
    async fetch(url, options = {}) {
      const { pathname } = new URL(url);
      const route = pathname.replace('/v1/', '');
      const params = new URLSearchParams(options.body ?? '');
      const key = options.headers?.['Idempotency-Key'];
      const reply = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });
      const lose = () => {
        if (!stripe.loseReply?.test(route)) return false;
        stripe.loseReply = null;
        return true;
      };
      const meta = (prefix) => Object.fromEntries([...params].filter(([k]) => k.startsWith(`${prefix}[`)).map(([k, v]) => [k.slice(prefix.length + 1, -1), v]));
      let match;
      let response;
      if (key && keys.has(key)) return reply(keys.get(key));
      if (route.startsWith('customers/')) return reply({ invoice_settings: { default_payment_method: 'pm_fixture' } });
      if (route === 'payment_intents') {
        if (params.has('receipt_email')) return reply({ error: { message: 'Stripe must not send receipts' } }, 400);
        const intent = { id: `pi_${intents.size + 1}`, status: 'requires_payment_method', amount: Number(params.get('amount')), metadata: meta('metadata') };
        intent.client_secret = `${intent.id}_secret`;
        intents.set(intent.id, intent);
        response = intent;
      } else if ((match = route.match(/^payment_intents\/([^/]+)\/confirm$/))) {
        const intent = intents.get(match[1]);
        if (stripe.nextConfirm === 'decline') { stripe.nextConfirm = 'ok'; return reply({ error: { message: 'Your card was declined.', code: 'card_declined' } }, 402); }
        intent.status = stripe.nextConfirm === 'requires_action' ? 'requires_action' : 'succeeded';
        intent.latest_charge = { payment_method_details: { card: { brand: 'visa', last4: '4242' } } };
        stripe.nextConfirm = 'ok';
        response = intent;
      } else if ((match = route.match(/^payment_intents\/([^/]+)\/cancel$/))) {
        const intent = intents.get(match[1]);
        if (intent.status === 'succeeded') return reply({ error: { message: 'cannot cancel' } }, 400);
        intent.status = 'canceled';
        response = intent;
      } else if ((match = route.match(/^payment_intents\/([^/]+)$/))) {
        const intent = intents.get(match[1]);
        return intent ? reply(intent) : reply({ error: {} }, 404);
      } else if (route === 'checkout/sessions') {
        const session = {
          id: `cs_${sessions.size + 1}`, status: 'open', payment_status: 'unpaid',
          amount: Number(params.get('line_items[0][price_data][unit_amount]')), intentMetadata: meta('payment_intent_data[metadata]'),
        };
        session.url = `https://checkout.stripe.test/${session.id}`;
        sessions.set(session.id, session);
        response = session;
      } else if ((match = route.match(/^checkout\/sessions\/([^/]+)\/expire$/))) {
        const session = sessions.get(match[1]);
        if (session.status !== 'open') return reply({ error: {} }, 400);
        session.status = 'expired';
        response = session;
      } else if ((match = route.match(/^checkout\/sessions\/([^/]+)$/))) {
        return reply(sessions.get(match[1]));
      } else {
        return reply({ error: { message: `unexpected ${route}` } }, 400);
      }
      if (key) keys.set(key, response);
      if (lose()) throw new Error('connection reset');
      return reply(response);
    },
  };
  return stripe;
}

/** Loads the real handlers with `@/` resolved inside the portal. */
function loadRoutes({ db, fetch, mail }) {
  const cache = new Map();
  const mocks = {
    'next/server': {
      NextResponse: { json: (body, init) => new Response(JSON.stringify(body), { status: init?.status ?? 200 }) },
      NextRequest: Request,
    },
    '@/lib/owner/scope': { ownerRoute: (handler) => handler },
    '@/lib/supabase/serviceClient': { createServiceClient: () => db },
    '@/lib/pos/staffAuth': { requireStaffPosAuth: async () => ({ ok: true, tenantId: IDS.tenant, userId: IDS.kid, role: 'owner' }) },
    '@/lib/mobileStaffAuth': { requireOwnerAdmin: async () => ({ ok: true, tenantId: IDS.tenant }) },
    '@/lib/agent/ceiling': { AGENT_CEILING_HEADER: 'x-agent-ceiling', ceilingDenial: () => null },
    '@/lib/stripe/processingFees': {
      buildStatementDescriptorSuffix: () => null,
      calculateOneOffApplicationFeeCents: () => 0,
      loadTenantProcessingFeeConfig: async () => ({}),
    },
    '@/lib/email': {
      buildEmailSender: () => ({ from: 'shop@example.test' }),
      sendResendEmail: async (message) => mail.send(message),
      resolveEmailBranding: async () => ({ theme: null, businessName: 'Fixture', logoUrl: null, locationName: null, replyToEmail: null }),
      renderEmailLayout: () => '<html></html>',
    },
    '@/lib/supabase/server': { createClient: async () => ({ auth: { getSession: async () => ({ data: { session: { user: { id: IDS.kid } } } }) } }) },
    '@/lib/auth': { readAppRole: () => 'owner', readTenantId: () => IDS.tenant },
    '@/lib/agent/requestScope': { agentTarget: () => null },
  };
  const load = (file) => {
    if (cache.has(file)) return cache.get(file).exports;
    const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    const module = { exports: {} };
    cache.set(file, module);
    const require_ = (spec) => {
      if (mocks[spec]) return mocks[spec];
      if (spec.startsWith('@/')) return load(path.join(portal, `${spec.slice(2)}.ts`));
      if (spec.startsWith('.')) return load(`${path.resolve(path.dirname(file), spec)}.ts`);
      return require(spec);
    };
    // eslint-disable-next-line no-new-func
    new Function('require', 'module', 'exports', 'fetch', 'process', source)(require_, module, module.exports, fetch, process);
    return module.exports;
  };
  const route = (name) => load(path.join(portal, 'app/api', name, 'route.ts'));
  const call = async (handler, body, { method = 'POST', query = '', headers = {} } = {}) => {
    const response = await handler(new Request(`http://portal.test/api${query}`, {
      method, headers, body: method === 'POST' ? JSON.stringify(body) : undefined,
    }));
    return { status: response.status, body: await response.json() };
  };
  return { route, call };
}

module.exports = { IDS, startPostgres, supabaseOn, fakeStripe, loadRoutes };
