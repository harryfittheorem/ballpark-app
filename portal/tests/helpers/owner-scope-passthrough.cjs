/**
 * Stand-ins for the owner location wrappers, for tests that load a handler with
 * their own mocks and check something else. They behave as they do for a
 * tenant-wide owner. The real wrappers are covered by owner-scope.test.cjs.
 */
module.exports = {
  '@/lib/owner/scope': {
    ownerRoute: (handler) => handler,
    ownerPage: (page) => page,
    ownerAction: (_options, action) => action,
    requireOwnerPageScope: async () => null,
    requireInOwnerScope: async () => true,
    parentEmailRefs: () => [],
  },
  '@/lib/owner/scopeStore': {
    activeOwnerScope: () => null,
    outsideOwnerScope: (fn) => fn(),
    runInOwnerScope: (_scope, fn) => fn(),
    setRenderScope: () => {},
  },
  '@/lib/owner/sharedAccounts': {
    stripeAccountsSharedOutsideScope: async () => new Set(),
    adAccountSharedOutsideScope: async () => false,
  },
};
