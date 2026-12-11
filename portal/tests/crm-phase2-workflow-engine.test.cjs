const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createJiti } = require("jiti");

const jiti = createJiti(__filename, { interopDefault: true });
const bulkTypes = jiti(path.resolve(__dirname, "../lib/crm/bulk-messaging-types.ts"));
const bulkMod = jiti(path.resolve(__dirname, "../lib/crm/bulk-messaging.ts"));
const runnerMod = jiti(path.resolve(__dirname, "../lib/crm/workflow-runner.ts"));

const LOC_ID = "a1180001-0000-0000-0000-000000000001";
const TENANT_ID = "11111111-1111-1111-1111-111111111111";
const ACTOR_ID = "22222222-2222-2222-2222-222222222222";
const WF_OUTREACH = "33333333-3333-3333-3333-333333333333";
const WF_REPLY = "44444444-4444-4444-4444-444444444444";

test("1. workflow_enroll bulk drip with Mon-Fri allowed_days skips Sat/Sun, enrolls due contacts, and supports Pause/Resume/Cancel", async () => {
  // Friday 2026-12-11 at 10:00 America/Chicago (16:00Z). 3 waves of 2 contacts, 1440 min (1 day) interval, Mon-Fri [1,2,3,4,5].
  const fridayMorning = new Date("2026-12-11T16:00:00.000Z");
  const times = bulkTypes.computeScheduledTimestamps(6, "drip", {
    now: fridayMorning,
    scheduledAt: fridayMorning,
    dripBatchSize: 2,
    dripIntervalMinutes: 1440,
    allowedDays: [1, 2, 3, 4, 5],
    timeZone: "America/Chicago",
  });

  assert.equal(times.length, 6);
  const weekdayFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "short" });
  const days = times.map(iso => weekdayFmt.format(new Date(iso)));
  // Wave 0 -> Fri, Wave 1 -> Mon (skips Sat & Sun!), Wave 2 -> Tue
  assert.deepEqual(days, ["Fri", "Fri", "Mon", "Mon", "Tue", "Tue"]);

  // Verify bulkMessagingHandlers accepts workflow_enroll create + Pause/Resume/Cancel
  let createdArgs = null;
  const controlCalls = [];
  const handlers = bulkMod.bulkMessagingHandlers(
    async () => ({
      preview: false,
      userId: ACTOR_ID,
      role: "owner",
      tenantId: TENANT_ID,
      locations: [{ id: LOC_ID, name: "Plano" }],
    }),
    {
      loadContactsSnapshot: async () => ({
        contacts: [
          { id: "thread:55555555-5555-5555-5555-555555555551", name: "Alice Lead", phone: "+12145550101", email: "alice@example.com", sms_permission: "active", opportunities: [] },
          { id: "thread:55555555-5555-5555-5555-555555555552", name: "Bob DND", phone: "+12145550102", email: "bob@example.com", sms_permission: "STOP", opportunities: [] },
        ],
        smart_lists: [],
      }),
      loadDndLookup: async () => ({ threads: new Set(), phones: new Set(["+12145550102"]), emails: new Set() }),
      loadLocationMeta: async () => ({ name: "Plano", timezone: "America/Chicago" }),
      createBatch: async (_ctx, _loc, args) => {
        createdArgs = args;
        return {
          id: "66666666-6666-6666-6666-666666666666",
          tenant_id: TENANT_ID,
          location_id: LOC_ID,
          actor_id: ACTOR_ID,
          action_key: args.action_key,
          name: args.name,
          channel: args.channel,
          target_workflow_id: args.target_workflow_id,
          allowed_days: args.allowed_days,
          delivery_mode: args.delivery_mode,
          status: "queued",
        };
      },
      controlBatch: async (_ctx, _loc, batchId, action, reason) => {
        controlCalls.push({ batchId, action, reason });
        return { id: batchId, status: action === "pause" ? "paused" : action === "resume" ? "queued" : "cancelled" };
      },
    },
  );

  const createReq = new Request(`https://example.test/api/crm/bulk-messaging?location_id=${LOC_ID}`, {
    method: "POST",
    headers: { origin: "https://example.test", "content-type": "application/json" },
    body: JSON.stringify({
      action: "create",
      confirm_send: true,
      channel: "workflow_enroll",
      name: "Winter Outreach Drip",
      target_workflow_id: WF_OUTREACH,
      delivery_mode: "drip",
      drip_batch_size: 100,
      drip_interval_minutes: 1440,
      allowed_days: [1, 2, 3, 4, 5],
      selection_mode: "ids",
      contact_ids: [
        "thread:55555555-5555-5555-5555-555555555551",
        "thread:55555555-5555-5555-5555-555555555552",
      ],
    }),
  });
  const createRes = await handlers.POST(createReq);
  assert.equal(createRes.status, 201);
  assert.equal(createdArgs.channel, "workflow_enroll");
  assert.equal(createdArgs.target_workflow_id, WF_OUTREACH);
  assert.deepEqual(createdArgs.allowed_days, [1, 2, 3, 4, 5]);

  // Verify Pause, Resume, Cancel
  for (const action of ["pause", "resume", "cancel"]) {
    const ctrlReq = new Request(`https://example.test/api/crm/bulk-messaging?location_id=${LOC_ID}`, {
      method: "POST",
      headers: { origin: "https://example.test", "content-type": "application/json" },
      body: JSON.stringify({ action, batch_id: "66666666-6666-6666-6666-666666666666" }),
    });
    const ctrlRes = await handlers.POST(ctrlReq);
    assert.equal(ctrlRes.status, 200);
  }
  assert.deepEqual(controlCalls.map(c => c.action), ["pause", "resume", "cancel"]);

  // Verify dispatchDueBulkRecipients enrolls due workflow_enroll recipients and marks re-entry blocked ones as skipped
  const finished = [];
  const summary = await bulkMod.dispatchDueBulkRecipients(
    { locationId: LOC_ID, paceMs: 0 },
    {
      claimDue: async () => [
        {
          recipient_id: "77777777-7777-7777-7777-777777777771",
          batch_id: "66666666-6666-6666-6666-666666666666",
          tenant_id: TENANT_ID,
          location_id: LOC_ID,
          contact_id: "thread:55555555-5555-5555-5555-555555555551",
          family_id: null,
          thread_id: "55555555-5555-5555-5555-555555555551",
          contact_name: "Alice Lead",
          endpoint: "+12145550101",
          attempt_key: "88888888-8888-8888-8888-888888888881",
          channel: "workflow_enroll",
          actor_id: ACTOR_ID,
          subject_template: null,
          body_template: "Workflow enrollment",
          batch_name: "Winter Outreach Drip",
          target_workflow_id: WF_OUTREACH,
          allowed_days: [1, 2, 3, 4, 5],
        },
        {
          recipient_id: "77777777-7777-7777-7777-777777777772",
          batch_id: "66666666-6666-6666-6666-666666666666",
          tenant_id: TENANT_ID,
          location_id: LOC_ID,
          contact_id: "thread:55555555-5555-5555-5555-555555555553",
          family_id: null,
          thread_id: "55555555-5555-5555-5555-555555555553",
          contact_name: "Repeat Lead",
          endpoint: "+12145550103",
          attempt_key: "88888888-8888-8888-8888-888888888882",
          channel: "workflow_enroll",
          actor_id: ACTOR_ID,
          subject_template: null,
          body_template: "Workflow enrollment",
          batch_name: "Winter Outreach Drip",
          target_workflow_id: WF_OUTREACH,
          allowed_days: [1, 2, 3, 4, 5],
        },
      ],
      ensureThread: async item => ({
        thread_id: item.thread_id,
        thread_revision: 1,
        is_dnd: false,
        phone: item.endpoint,
        email: null,
      }),
      enrollWorkflow: async ({ threadId }) => {
        if (threadId.endsWith("5551")) {
          return { enrolled: true, skipped: false, run_id: "99999999-9999-9999-9999-999999999991" };
        }
        return { enrolled: false, skipped: true, reason: "Re-entry disabled for this workflow" };
      },
      finishRecipient: async args => {
        finished.push(args);
      },
    },
  );

  assert.equal(summary.sent, 1);
  assert.equal(summary.skipped, 1);
  assert.equal(finished[0].status, "sent");
  assert.equal(finished[0].workflowRunId, "99999999-9999-9999-9999-999999999991");
  assert.equal(finished[1].status, "skipped");
  assert.match(finished[1].reason, /Re-entry disabled/);
});

test("2. Safety guards (contact_tag Won/Member + find_opportunity Won) block Won/Member contact and allow non-Won lead; email step dispatches with attribution", async () => {
  const tagGuardStep = {
    id: "guard-tags",
    field: "contact_tag",
    operator: "includes_any",
    tags: ["Won", "Member", "Booked", "Showed"],
    yes: "step-exit",
    no: "guard-opp",
  };
  const oppGuardStep = {
    id: "guard-opp",
    field: "opportunity_found",
    equals: "true",
    yes: "step-exit",
    no: "step-tag-and-sms",
  };

  // Contact A: has "Member" tag -> blocked immediately at tagGuardStep
  const memberRes = runnerMod.evaluatePhase2BranchStep(tagGuardStep, {
    contactTagNames: ["Member", "spring-2026"],
    lastOpportunity: { found: false, status: null },
  });
  assert.equal(memberRes.branch, "yes");
  assert.equal(memberRes.target, "step-exit");

  // Contact B: no Won/Member tag, but find_opportunity(status=Won) found a Won opportunity -> blocked at oppGuardStep
  const wonLeadTagRes = runnerMod.evaluatePhase2BranchStep(tagGuardStep, {
    contactTagNames: ["facebook-lead"],
  });
  assert.equal(wonLeadTagRes.branch, "no");
  assert.equal(wonLeadTagRes.target, "guard-opp");
  const wonLeadOppRes = runnerMod.evaluatePhase2BranchStep(oppGuardStep, {
    contactTagNames: ["facebook-lead"],
    lastOpportunity: { found: true, status: "Won" },
  });
  assert.equal(wonLeadOppRes.branch, "yes");
  assert.equal(wonLeadOppRes.target, "step-exit");

  // Contact C: non-Won lead -> passes both guards and reaches step-tag-and-sms
  const openLeadTagRes = runnerMod.evaluatePhase2BranchStep(tagGuardStep, {
    contactTagNames: ["facebook-lead"],
  });
  assert.equal(openLeadTagRes.target, "guard-opp");
  const openLeadOppRes = runnerMod.evaluatePhase2BranchStep(oppGuardStep, {
    contactTagNames: ["facebook-lead"],
    lastOpportunity: { found: false, status: null },
  });
  assert.equal(openLeadOppRes.branch, "no");
  assert.equal(openLeadOppRes.target, "step-tag-and-sms");

  // Email step runner: dispatches Gmail email with workflow_id + workflow_run_id and fails closed on empty custom value
  const emailSends = [];
  const emailFinishes = [];
  const runSummary = await runnerMod.advanceWorkflowsAcrossLocations(
    { locationId: LOC_ID },
    {
      advanceAll: async () => ({ locations_processed: 1, pending_sms_count: 0 }),
      claimPendingSms: async () => [],
      claimPendingEmail: async () => [
        {
          run_id: "99999999-9999-9999-9999-999999999992",
          tenant_id: TENANT_ID,
          location_id: LOC_ID,
          workflow_id: WF_OUTREACH,
          workflow_name: "Outreach",
          thread_id: "55555555-5555-5555-5555-555555555551",
          cursor: 2,
          step_id: "step-email",
          subject: "Welcome {{contact.first_name}} to {{location.name}}",
          text: "Hi {{contact.first_name}}, reply YES to claim your session.",
          attempt_key: "88888888-8888-8888-8888-888888888889",
          actor_id: ACTOR_ID,
          contact_id: "thread:55555555-5555-5555-5555-555555555551",
          contact_name: "Alice Lead",
          thread_revision: 3,
          location_name: "Plano",
          location_timezone: "America/Chicago",
        },
      ],
      loadCustomData: async () => ({ definitions: [], values: [] }),
      sendLive: async (_ctx, _loc, channel, body) => {
        emailSends.push({ channel, body });
        return { status: "accepted", provider_id: "gmail_msg_1" };
      },
      finishEmail: async args => {
        emailFinishes.push(args);
      },
    },
  );
  assert.equal(runSummary.pending_email_claimed, 1);
  assert.equal(runSummary.sent, 1);
  assert.equal(emailSends[0].channel, "email");
  assert.equal(emailSends[0].body.subject, "Welcome Alice to Plano");
  assert.equal(emailSends[0].body.workflow_id, WF_OUTREACH);
  assert.equal(emailSends[0].body.workflow_run_id, "99999999-9999-9999-9999-999999999992");
  assert.equal(emailFinishes[0].ok, true);
});

test("3. customer_replied trigger fires when replying YES to outreach workflow and does NOT fire for unrelated threads", () => {
  const replyTriggerFilters = {
    replied_to_workflow_id: WF_OUTREACH,
    contains_phrases: ["yes", "start"],
    contact_has_tags: ["fitt-bot"],
  };

  // Matching thread: replied YES to WF_OUTREACH and has fitt-bot tag -> FIRES
  assert.equal(
    runnerMod.evaluateCustomerRepliedTrigger(replyTriggerFilters, {
      messageBody: "YES! Count me in",
      repliedToWorkflowId: WF_OUTREACH,
      contactTagNames: ["fitt-bot", "lead"],
    }),
    true,
  );

  // Contact actively enrolled in WF_OUTREACH replies YES even if last outbound SMS wasn't from WF_OUTREACH -> FIRES
  assert.equal(
    runnerMod.evaluateCustomerRepliedTrigger(replyTriggerFilters, {
      messageBody: "yes",
      repliedToWorkflowId: null,
      enrolledWorkflowIds: [WF_OUTREACH],
      contactTagNames: ["fitt-bot"],
    }),
    true,
  );

  // Thread that is neither enrolled in WF_OUTREACH nor received WF_OUTREACH -> DOES NOT FIRE
  assert.equal(
    runnerMod.evaluateCustomerRepliedTrigger(replyTriggerFilters, {
      messageBody: "YES",
      repliedToWorkflowId: null,
      enrolledWorkflowIds: [],
      contactTagNames: ["fitt-bot"],
    }),
    false,
  );
  assert.equal(
    runnerMod.evaluateCustomerRepliedTrigger(replyTriggerFilters, {
      messageBody: "YES",
      repliedToWorkflowId: WF_REPLY,
      contactTagNames: ["fitt-bot"],
    }),
    false,
  );

  // Wrong phrase -> DOES NOT FIRE
  assert.equal(
    runnerMod.evaluateCustomerRepliedTrigger(replyTriggerFilters, {
      messageBody: "No thanks",
      repliedToWorkflowId: WF_OUTREACH,
      contactTagNames: ["fitt-bot"],
    }),
    false,
  );

  // Missing required contact_has_tags -> DOES NOT FIRE
  assert.equal(
    runnerMod.evaluateCustomerRepliedTrigger(replyTriggerFilters, {
      messageBody: "yes",
      repliedToWorkflowId: WF_OUTREACH,
      contactTagNames: ["lead"],
    }),
    false,
  );
});

test("4. Phase 2 SQL migration and UI components expose workflow_enroll, Test Enroll, multi-trigger customer_replied, and new steps", () => {
  const sql = fs.readFileSync(
    path.resolve(__dirname, "../../supabase/migrations/20261217000000_crm_phase2_workflow_engine.sql"),
    "utf8",
  );
  assert.match(sql, /'workflow_enroll'/);
  assert.match(sql, /target_workflow_id uuid/);
  assert.match(sql, /allowed_days integer\[\]/);
  assert.match(sql, /workflow_run_id uuid/);
  assert.match(sql, /crm_bulk_enroll_workflow/);
  assert.match(sql, /crm_suite_trigger_matches/);
  assert.match(sql, /'customer_replied'/);
  assert.match(sql, /replied_to_workflow_id/);
  assert.match(sql, /enrolled_workflow_ids/);
  assert.match(sql, /contains_phrases/);
  assert.match(sql, /contact_has_tags/);
  assert.match(sql, /'remove_tag'/);
  assert.match(sql, /'find_opportunity'/);
  assert.match(sql, /crm_workflow_claim_pending_email/);
  assert.match(sql, /crm_workflow_finish_email/);

  const wfUi = fs.readFileSync(
    path.resolve(__dirname, "../components/crm/CRMWorkflowExperience.tsx"),
    "utf8",
  );
  assert.match(wfUi, /Test Enroll \(1 Contact\)/);
  assert.match(wfUi, /Add new trigger/);
  assert.match(wfUi, /Customer Replied/);
  assert.match(wfUi, /remove_tag/);
  assert.match(wfUi, /find_opportunity/);
  assert.match(wfUi, /contact_tag/);

  const bulkUi = fs.readFileSync(
    path.resolve(__dirname, "../components/crm/CRMBulkMessageModal.tsx"),
    "utf8",
  );
  assert.match(bulkUi, /Enroll in Workflow/);
  assert.match(bulkUi, /Target Published Workflow/);
  assert.match(bulkUi, /Allowed days/);
});
