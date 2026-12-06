// This adapter keeps the same audited protocol in the portal and Edge runtime.
export { agreement, checked, provider, ready, refund, rpc, durableCreate, ensureCustomer } from '../../../supabase/functions/_shared/billing-safety';
export { reconcileAgreement, recordCollection } from '../../../supabase/functions/_shared/billing-reconciliation';
export const billingSafetyEnabled = () => process.env.BILLING_SAFETY_ENABLED === 'true';
