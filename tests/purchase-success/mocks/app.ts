/** Signed-in session, family data and database reads, all in memory. */
const claims = btoa(JSON.stringify({ app_role: 'owner', tenant_id: 't1', app_metadata: { app_role: 'owner', tenant_id: 't1' } }));
const session = { access_token: `x.${claims}.y`, user: { id: 'u1', email: 'owner@ballpark.test' } };

const location = { stripe_account_id: 'acct_test', stripe_onboarding_status: 'connected' };
const query: any = new Proxy(function () {}, {
  get: (_target, key) => (key === 'then'
    ? (resolve: (value: unknown) => unknown) => resolve({ data: location, error: null })
    : () => query),
});
export const supabase = { auth: { getSession: async () => ({ data: { session } }) }, from: () => query, rpc: () => query };

const auth = { user: session.user, session, loading: false, rawAppRole: 'owner', tenantId: 't1' };
export const useAuth = () => auth;
export const useOptionalAuth = () => auth;

const kid = { id: 'kid-1', first_name: 'Maya', points_balance: 900 };
export const useFamily = () => ({ family: { id: 'fam-1', primary_location_id: 'loc-1' }, kids: [kid] });
export const useProducts = () => ({
  isPending: false,
  data: [{ id: 'bat', name: 'Team bat', description: 'Pickup item', dollar_price_cents: 4500, points_cost: 500, inventory_count: 5 }],
});
export const useOrders = () => ({ data: [{ id: 'old-order', redemption_code: 'OLD123' }] });
export const useRedeemReward = () => ({
  isPending: false,
  error: (window as any).__redeemError ?? null,
  mutateAsync: async () => {
    if ((window as any).__redeemFails) throw new Error('Not enough points.');
    return { redemptionCode: 'PTS789', newBalance: 400 };
  },
});

export const addEventListener = () => ({ remove: () => {} });
export const getInitialURL = async () => null;
export const setStringAsync = async () => true;
export const captureRef = async () => '';
export const signOut = async () => {};
