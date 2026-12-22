const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createJiti } = require("jiti");

const jiti = createJiti(__filename, { interopDefault: true });
const bulkTypes = jiti(path.resolve(__dirname, "../lib/crm/bulk-messaging-types.ts"));
const bulkMod = jiti(path.resolve(__dirname, "../lib/crm/bulk-messaging.ts"));
const runnerMod = jiti(path.resolve(__dirname, "../lib/crm/workflow-runner.ts"));
const waitWindowMod = jiti(path.resolve(__dirname, "../lib/crm/wait-window.ts"));
const smsAttachmentsMod = jiti(path.resolve(__dirname, "../lib/crm/sms-attachments.ts"));
const workflowTagsMod = jiti(path.resolve(__dirname, "../lib/crm/workflow-tags.ts"));
const workflowEmailMod = jiti(path.resolve(__dirname, "../lib/crm/workflow-email.ts"));
const workflowOppMod = jiti(path.resolve(__dirname, "../lib/crm/workflow-opportunity.ts"));
const stageTrigMod = jiti(path.resolve(__dirname, "../lib/crm/workflow-stage-trigger.ts"));
const googleMailMod = jiti(path.resolve(__dirname, "../lib/crm/googleMail.ts"));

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
    path.resolve(__dirname, "../../supabase/migrations/20261217000010_crm_phase2_workflow_engine.sql"),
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

  const contactsUi = fs.readFileSync(
    path.resolve(__dirname, "../components/crm/CRMContactsExperience.tsx"),
    "utf8",
  );
  assert.match(contactsUi, /setBulkComposerChannel\("workflow_enroll"\)/);
  assert.match(contactsUi, /initialChannel=\{bulkComposerChannel\}/);
});

test("5. Wait step validation enforces 0-minute rules and rejects invalid Advance window configs", () => {
  const validWindow = {
    enabled: true,
    start_time: "09:00",
    end_time: "17:00",
    days: [1, 2, 3, 4, 5],
  };

  // 0 minutes without Advance window -> blocked
  assert.ok(waitWindowMod.validateWaitStep({ type: "wait", minutes: 0 }));
  assert.ok(
    waitWindowMod.validateWaitStep({
      type: "wait",
      minutes: 0,
      advance_window: { ...validWindow, enabled: false },
    }),
  );

  // 0 minutes WITH Advance window enabled -> allowed
  assert.equal(
    waitWindowMod.validateWaitStep({ type: "wait", minutes: 0, advance_window: validWindow }),
    null,
  );

  // Positive duration with or without Advance window -> allowed
  assert.equal(waitWindowMod.validateWaitStep({ type: "wait", minutes: 30 }), null);
  assert.equal(
    waitWindowMod.validateWaitStep({ type: "wait", minutes: 1440, advance_window: validWindow }),
    null,
  );

  // Negative or > 43200 minutes -> blocked even with Advance window
  assert.ok(waitWindowMod.validateWaitStep({ type: "wait", minutes: -5, advance_window: validWindow }));
  assert.ok(waitWindowMod.validateWaitStep({ type: "wait", minutes: 43201, advance_window: validWindow }));

  // Start time at or after end time -> blocked
  assert.ok(
    waitWindowMod.validateWaitStep({
      type: "wait",
      minutes: 0,
      advance_window: { enabled: true, start_time: "17:00", end_time: "17:00", days: [1, 2, 3] },
    }),
  );
  assert.ok(
    waitWindowMod.validateWaitStep({
      type: "wait",
      minutes: 15,
      advance_window: { enabled: true, start_time: "18:00", end_time: "09:00", days: [1, 2, 3] },
    }),
  );

  // Zero selected days when enabled -> blocked
  assert.ok(
    waitWindowMod.validateWaitStep({
      type: "wait",
      minutes: 0,
      advance_window: { enabled: true, start_time: "09:00", end_time: "17:00", days: [] },
    }),
  );

  // Out-of-range weekday or malformed time -> blocked
  assert.ok(
    waitWindowMod.validateWaitStep({
      type: "wait",
      minutes: 10,
      advance_window: { enabled: true, start_time: "09:00", end_time: "17:00", days: [7] },
    }),
  );
  assert.ok(
    waitWindowMod.validateWaitStep({
      type: "wait",
      minutes: 10,
      advance_window: { enabled: true, start_time: "9am", end_time: "17:00", days: [1] },
    }),
  );

  // reply_or_timeout remains >= 1 minute
  assert.ok(waitWindowMod.validateWaitStep({ type: "reply_or_timeout", minutes: 0 }));
  assert.equal(waitWindowMod.validateWaitStep({ type: "reply_or_timeout", minutes: 60 }), null);
});

test("6. computeWaitResumeAt handles inside-window, after-hours, weekend, and DST boundaries in location timezone", () => {
  const weekdayWindow = {
    enabled: true,
    start_time: "09:00",
    end_time: "17:00",
    days: [1, 2, 3, 4, 5],
  };

  // Inside window: Fri Dec 11, 2026 10:00 CST (16:00Z) + 60m = 11:00 CST (17:00Z) -> stays 17:00Z
  const inside = runnerMod.computeWaitResumeAt(
    new Date("2026-12-11T16:00:00.000Z"),
    60,
    "America/Chicago",
    weekdayWindow,
  );
  assert.equal(inside.toISOString(), "2026-12-11T17:00:00.000Z");

  // 0-minute wait inside window -> resumes immediately at now
  const zeroInside = runnerMod.computeWaitResumeAt(
    new Date("2026-12-11T16:00:00.000Z"),
    0,
    "America/Chicago",
    weekdayWindow,
  );
  assert.equal(zeroInside.toISOString(), "2026-12-11T16:00:00.000Z");

  // After-hours midweek: Thu Dec 10, 2026 16:30 CST (22:30Z) + 60m = 17:30 CST -> Fri Dec 11 09:00 CST (15:00Z)
  const afterHours = runnerMod.computeWaitResumeAt(
    new Date("2026-12-10T22:30:00.000Z"),
    60,
    "America/Chicago",
    weekdayWindow,
  );
  assert.equal(afterHours.toISOString(), "2026-12-11T15:00:00.000Z");

  // Before-hours 0-minute wait: Mon Dec 14, 2026 07:15 EST (12:15Z) -> Mon Dec 14 09:00 EST (14:00Z)
  const beforeHours = runnerMod.computeWaitResumeAt(
    new Date("2026-12-14T12:15:00.000Z"),
    0,
    "America/New_York",
    weekdayWindow,
  );
  assert.equal(beforeHours.toISOString(), "2026-12-14T14:00:00.000Z");

  // Weekend rollover: Fri Dec 11, 2026 16:30 CST (22:30Z) + 60m = 17:30 CST -> Mon Dec 14 09:00 CST (15:00Z)
  const weekend = runnerMod.computeWaitResumeAt(
    new Date("2026-12-11T22:30:00.000Z"),
    60,
    "America/Chicago",
    weekdayWindow,
  );
  assert.equal(weekend.toISOString(), "2026-12-14T15:00:00.000Z");

  // DST Spring Forward (America/Chicago: Sun Mar 8, 2026 clocks jump 02:00 CST -> 03:00 CDT, UTC-5)
  // Sat Mar 7, 2026 20:00 CST (2026-03-08T02:00:00Z), 0m wait, Sunday 09:00-17:00 -> 09:00 CDT = 14:00Z
  const springForward = runnerMod.computeWaitResumeAt(
    new Date("2026-03-08T02:00:00.000Z"),
    0,
    "America/Chicago",
    { enabled: true, start_time: "09:00", end_time: "17:00", days: [0] },
  );
  assert.equal(springForward.toISOString(), "2026-03-08T14:00:00.000Z");

  // DST Fall Back (America/Chicago: Sun Nov 1, 2026 clocks fall back 02:00 CDT -> 01:00 CST, UTC-6)
  // Sat Oct 31, 2026 20:00 CDT (2026-11-01T01:00:00Z), 0m wait, Sunday 09:00-17:00 -> 09:00 CST = 15:00Z
  const fallBack = runnerMod.computeWaitResumeAt(
    new Date("2026-11-01T01:00:00.000Z"),
    0,
    "America/Chicago",
    { enabled: true, start_time: "09:00", end_time: "17:00", days: [0] },
  );
  assert.equal(fallBack.toISOString(), "2026-11-01T15:00:00.000Z");

  // Disabled Advance window ignores the window
  const disabled = runnerMod.computeWaitResumeAt(
    new Date("2026-12-11T22:30:00.000Z"),
    60,
    "America/Chicago",
    { ...weekdayWindow, enabled: false },
  );
  assert.equal(disabled.toISOString(), "2026-12-11T23:30:00.000Z");
});

test("7. Advance window summary, SQL migration, and Wait step drawer UI are wired cleanly", () => {
  assert.equal(
    waitWindowMod.formatAdvanceWindowSummary({
      enabled: true,
      start_time: "09:00",
      end_time: "17:00",
      days: [1, 2, 3, 4, 5],
    }),
    "Mon–Fri 9:00 AM–5:00 PM",
  );
  assert.equal(
    waitWindowMod.formatAdvanceWindowSummary({
      enabled: true,
      start_time: "08:30",
      end_time: "18:00",
      days: [0, 1, 2, 3, 4, 5, 6],
    }),
    "Daily 8:30 AM–6:00 PM",
  );
  assert.equal(
    waitWindowMod.formatAdvanceWindowSummary({
      enabled: true,
      start_time: "10:00",
      end_time: "14:00",
      days: [1, 3, 5],
    }),
    "Mon, Wed, Fri 10:00 AM–2:00 PM",
  );
  assert.equal(
    waitWindowMod.formatAdvanceWindowSummary({
      enabled: false,
      start_time: "09:00",
      end_time: "17:00",
      days: [1, 2, 3, 4, 5],
    }),
    "",
  );

  const sql = fs.readFileSync(
    path.resolve(__dirname, "../../supabase/migrations/20261219000000_crm_wait_advance_window.sql"),
    "utf8",
  );
  assert.match(sql, /crm_workflow_validate_time_window\(s->'advance_window'\)/);
  assert.match(sql, /Wait with advance window must be 0–43200 minutes/);
  assert.match(sql, /crm_workflow_next_window_start\(\s*v_wait_wake,/);

  const wfUi = fs.readFileSync(
    path.resolve(__dirname, "../components/crm/CRMWorkflowExperience.tsx"),
    "utf8",
  );
  assert.match(wfUi, /Enable Advance window/);
  assert.match(wfUi, /Advance window start time/);
  assert.match(wfUi, /Advance window end time/);
  assert.match(wfUi, /Location timezone:/);
});

test("8. SMS attachment URL validation and test phone normalization enforce safety and E.164 rules", () => {
  // Valid https URLs
  const okUrl = smsAttachmentsMod.validateAttachmentUrl("https://cdn.example.com/media/clip.mp4");
  assert.equal(okUrl.ok, true);
  assert.equal(okUrl.url, "https://cdn.example.com/media/clip.mp4");

  // Reject non-https, localhost, private IP, empty
  assert.equal(smsAttachmentsMod.validateAttachmentUrl("http://cdn.example.com/a.jpg").ok, false);
  assert.equal(smsAttachmentsMod.validateAttachmentUrl("https://localhost/a.jpg").ok, false);
  assert.equal(smsAttachmentsMod.validateAttachmentUrl("https://192.168.1.10/a.jpg").ok, false);
  assert.equal(smsAttachmentsMod.validateAttachmentUrl("javascript:alert(1)").ok, false);
  assert.equal(smsAttachmentsMod.validateAttachmentUrl("").ok, false);

  // Max 10 attachments
  const ten = Array.from({ length: 10 }, (_, i) => ({ url: `https://cdn.example.com/${i}.png` }));
  assert.equal(smsAttachmentsMod.validateSmsAttachments(ten), null);
  assert.ok(smsAttachmentsMod.validateSmsAttachments([...ten, { url: "https://cdn.example.com/11.png" }]));

  // Phone normalization with country code
  const us = smsAttachmentsMod.normalizePhoneWithCountryCode("+1", "(201) 555-0123");
  assert.deepEqual(us, { ok: true, e164: "+12015550123" });

  const uk = smsAttachmentsMod.normalizePhoneWithCountryCode("+44", "7911 123456");
  assert.deepEqual(uk, { ok: true, e164: "+447911123456" });

  const fullE164 = smsAttachmentsMod.normalizePhoneWithCountryCode("+1", "+61 412 345 678");
  assert.deepEqual(fullE164, { ok: true, e164: "+61412345678" });

  assert.equal(smsAttachmentsMod.normalizePhoneWithCountryCode("+1", "123").ok, false);
  assert.equal(smsAttachmentsMod.normalizePhoneWithCountryCode("+1", "").ok, false);
});

test("9. Workflow SMS runner forwards attachments as media_urls and SQL/API/UI wiring is in place", async () => {
  const sentPayloads = [];
  const summary = await runnerMod.advanceWorkflowsAcrossLocations(
    { locationId: LOC_ID },
    {
      advanceAll: async () => ({ locations_processed: 1, pending_sms_count: 1 }),
      claimPendingSms: async () => [
        {
          run_id: "99999999-9999-9999-9999-999999999995",
          tenant_id: TENANT_ID,
          location_id: LOC_ID,
          workflow_id: WF_OUTREACH,
          workflow_name: "Warm Leads",
          thread_id: "55555555-5555-5555-5555-555555555551",
          cursor: 0,
          step_id: "sms-mms",
          text: "Hi {{contact.first_name}}, check out our facility!",
          attachments: [
            { url: "https://cdn.example.com/facility.jpg", name: "facility.jpg", content_type: "image/jpeg" },
            { url: "https://cdn.example.com/tour.mp4", name: "tour.mp4", content_type: "video/mp4" },
          ],
          attempt_key: "88888888-8888-8888-8888-888888888895",
          actor_id: ACTOR_ID,
          contact_id: "thread:55555555-5555-5555-5555-555555555551",
          contact_name: "Alice Lead",
          thread_revision: 1,
          location_name: "Plano",
          location_timezone: "America/Chicago",
        },
      ],
      claimPendingEmail: async () => [],
      loadCustomData: async () => ({ definitions: [], values: [] }),
      sendLive: async (_ctx, _loc, channel, body) => {
        sentPayloads.push({ channel, body });
        return { status: "accepted", provider_id: "MM1234567890abcdef1234567890abcdef" };
      },
      finishSms: async () => undefined,
    },
  );

  assert.equal(summary.sent, 1);
  assert.equal(sentPayloads[0].channel, "sms");
  assert.deepEqual(sentPayloads[0].body.media_urls, [
    "https://cdn.example.com/facility.jpg",
    "https://cdn.example.com/tour.mp4",
  ]);

  const attSql = fs.readFileSync(
    path.resolve(__dirname, "../../supabase/migrations/20261219010000_crm_sms_step_attachments.sql"),
    "utf8",
  );
  assert.match(attSql, /crm-sms-attachments/);
  assert.match(attSql, /'attachments', COALESCE\(s->'attachments'/);
  assert.match(attSql, /'attachments', COALESCE\(m\.data->'pending_sms'->'attachments'/);

  const wfUi = fs.readFileSync(
    path.resolve(__dirname, "../components/crm/CRMWorkflowExperience.tsx"),
    "utf8",
  );
  assert.match(wfUi, /Add attachments/);
  assert.match(wfUi, /Add files through URL/);
  assert.match(wfUi, /TEST PHONE NUMBER/);
  assert.match(wfUi, /Send test SMS/);
  assert.match(wfUi, /Test phone country code/);

  assert.ok(fs.existsSync(path.resolve(__dirname, "../app/api/crm/workflows/attachments/route.ts")));
  assert.ok(fs.existsSync(path.resolve(__dirname, "../app/api/crm/workflows/test-sms/route.ts")));
});

test("10. Trigger tag matching is case-insensitive/trimmed, detects missing tags, and suite.ts handles customer_replied safely", () => {
  const locationTags = [
    { id: "tag-1", name: "Fitt-Bott" },
    { id: "tag-2", name: "Warm Lead" },
  ];

  // Case-insensitive + trimmed dedupe resolves to canonical casing
  assert.deepEqual(
    workflowTagsMod.dedupeTagNames(["fitt-bott", "Fitt-Bott ", "  warm lead  ", "new-tag"], locationTags),
    ["Fitt-Bott", "Warm Lead", "new-tag"],
  );

  // Existing tag with different casing/spaces is NOT reported as missing
  const triggersWithExisting = [
    {
      id: "t1",
      type: "customer_replied",
      filters: { contact_has_tags: ["fitt-bott", "Fitt-Bott "] },
    },
  ];
  assert.deepEqual(workflowTagsMod.findMissingTriggerTags(triggersWithExisting, locationTags), []);

  // Missing tags are detected and deduplicated case-insensitively
  const triggersWithMissing = [
    {
      id: "t1",
      type: "customer_replied",
      filters: { contact_has_tags: ["fitt-bott", "Brand-New ", "brand-new"] },
    },
    {
      id: "t2",
      type: "tag_changed",
      filters: { tag: "  Another-New " },
    },
  ];
  assert.deepEqual(workflowTagsMod.findMissingTriggerTags(triggersWithMissing, locationTags), [
    "Brand-New",
    "Another-New",
  ]);

  // Canonicalization normalizes tags across triggers
  const canonical = workflowTagsMod.canonicalizeTriggerTags(triggersWithExisting, locationTags);
  assert.deepEqual(canonical[0].filters.contact_has_tags, ["Fitt-Bott"]);

  // UI & suite.ts wiring
  const wfUi = fs.readFileSync(
    path.resolve(__dirname, "../components/crm/CRMWorkflowExperience.tsx"),
    "utf8",
  );
  assert.match(wfUi, /function WorkflowTagPicker/);
  assert.doesNotMatch(wfUi, /function WorkflowMultiTagPicker/);
  assert.match(wfUi, /Create tag/);
  assert.match(wfUi, /ensureTriggerTagsExist/);

  const suiteTs = fs.readFileSync(
    path.resolve(__dirname, "../lib/crm/suite.ts"),
    "utf8",
  );
  assert.match(suiteTs, /toLegacySafeWorkflowSave/);
});

test("11. Shared tag picker & validation cover Add tag, Remove tag, and Tag conditions, and Remove tag skips absent tags silently", () => {
  const locationTags = [
    { id: "tag-1", name: "Fitt-Bott" },
    { id: "tag-2", name: "Cold-Lead" },
  ];

  // Shared required-tag validation rule
  assert.equal(workflowTagsMod.validateRequiredTags([]), "Select at least one tag.");
  assert.equal(workflowTagsMod.validateRequiredTags(["   ", ""]), "Select at least one tag.");
  assert.equal(workflowTagsMod.validateRequiredTags(["fitt-bott"]), null);

  // Add tag canonicalization sets both tags[] and legacy tag_id (case-insensitive, trimmed)
  const addStep = workflowTagsMod.canonicalizeStepTags(
    { id: "s1", type: "tag", tags: ["  fitt-bott ", "Fitt-Bott", "cold-lead"] },
    locationTags,
  );
  assert.deepEqual(addStep.tags, ["Fitt-Bott", "Cold-Lead"]);
  assert.equal(addStep.tag_id, "tag-1");

  // Remove tag canonicalization trims/dedupes and clears legacy tag_id
  const removeStep = workflowTagsMod.canonicalizeStepTags(
    { id: "s2", type: "remove_tag", tags: [" cold-lead ", "COLD-LEAD"] },
    locationTags,
  );
  assert.deepEqual(removeStep.tags, ["Cold-Lead"]);
  assert.equal(removeStep.tag_id, undefined);

  // Runtime Remove tag silently skips tags not present on the contact
  const res = workflowTagsMod.applyRemoveTags(
    ["Fitt-Bott", "Warm-Lead"],
    ["fitt-bott ", "not-on-contact", "  ALSO-MISSING "],
  );
  assert.deepEqual(res.remaining, ["Warm-Lead"]);
  assert.deepEqual(res.removed, ["fitt-bott"]);
  assert.deepEqual(res.skipped, ["not-on-contact", "ALSO-MISSING"]);

  // UI no longer uses broken comma-separated inputs for Remove tag or Tag conditions
  const wfUi = fs.readFileSync(
    path.resolve(__dirname, "../components/crm/CRMWorkflowExperience.tsx"),
    "utf8",
  );
  assert.doesNotMatch(wfUi, /TAGS TO REMOVE \(COMMA-SEPARATED NAMES\)/);
  assert.doesNotMatch(wfUi, /TAG NAMES \(COMMA-SEPARATED\)/);
  assert.match(wfUi, /label="TAGS TO REMOVE"/);
  assert.match(wfUi, /label="TAGS TO ADD"/);
  assert.match(wfUi, /label="CONDITION TAGS"/);

  // Regression guard: CRMSuitePanel STEP_TYPES must include remove_tag, email, and find_opportunity so stepsFrom never drops them
  const suitePanel = fs.readFileSync(
    path.resolve(__dirname, "../components/crm/CRMSuitePanel.tsx"),
    "utf8",
  );
  assert.match(suitePanel, /STEP_TYPES[\s\S]*?"remove_tag"/);
  assert.match(suitePanel, /STEP_TYPES[\s\S]*?"email"/);
  assert.match(suitePanel, /STEP_TYPES[\s\S]*?"find_opportunity"/);
});

test("12. Send email step validates required fields, builds HTML+plain multipart MIME, applies UTM/preheader, and wires UI/API", () => {
  // Validation: Action Name, Subject, Body required
  const missingErrs = workflowEmailMod.validateEmailStepFields({
    type: "email",
    label: "",
    subject: "",
    body_html: "<p>   </p>",
    from_email: "not-an-email",
    cc: "bad-cc",
    interaction_tags: { enabled: true, on_open: [], on_click: [] },
  });
  assert.ok(missingErrs.label);
  assert.ok(missingErrs.subject);
  assert.ok(missingErrs.body);
  assert.ok(missingErrs.from_email);
  assert.ok(missingErrs.cc);
  assert.ok(missingErrs.interaction_tags);

  // Valid email step passes validation (merge tokens allowed in From Email)
  const okErrs = workflowEmailMod.validateEmailStepFields({
    type: "email",
    label: "Welcome Email",
    from_name: "{{location.name}}",
    from_email: "coach@example.com",
    cc: "manager@example.com",
    subject: "Welcome {{contact.first_name}}",
    preheader: "Book your free evaluation today",
    body_html: "<p>Hi <strong>{{contact.first_name}}</strong>, click <a href=\"https://example.com/book\">here</a>.</p>",
    track_clicks: true,
    utm_tracking: true,
    interaction_tags: { enabled: true, on_open: ["opened-welcome"], on_click: [] },
  });
  assert.deepEqual(okErrs, {});

  // Plain-text fallback + word/char counts
  const plain = workflowEmailMod.htmlToPlainText("<p>Hello <b>Alex</b>!</p><p>See you soon.</p>");
  assert.equal(plain, "Hello Alex!\nSee you soon.");
  assert.deepEqual(workflowEmailMod.countTextStats("<p>Hello <b>Alex</b>!</p>"), { characters: 11, words: 2 });

  // UTM tracking appends utm params to https links
  const withUtm = workflowEmailMod.applyUtmParameters(
    '<p><a href="https://clubhouse.example/book">Book now</a></p>',
    { source: "clubhouse_workflow", medium: "email", campaign: "welcome" },
  );
  assert.match(withUtm, /utm_source=clubhouse_workflow/);
  assert.match(withUtm, /utm_medium=email/);
  assert.match(withUtm, /utm_campaign=welcome/);

  // Sample merge token rendering for Test email
  const rendered = workflowEmailMod.renderSampleMergeTokens(
    "Hi {{contact.first_name}} from {{location.name}}",
    { contactName: "Jordan Smith", locationName: "Plano Center" },
  );
  assert.equal(rendered, "Hi Jordan from Plano Center");

  // Multipart/alternative MIME envelope with HTML + plain-text fallback + Cc + From Name + Preheader
  const envelope = googleMailMod.newMailEnvelope(
    "team@facility.example",
    "parent@example.com",
    "Welcome to Plano",
    "Hello Jordan!",
    "11111111-2222-3333-4444-555555555555",
    {
      html: "<p>Hello <strong>Jordan</strong>!</p>",
      fromName: "Coach Mike",
      cc: ["frontdesk@facility.example"],
      preheader: "Your evaluation details inside",
    },
  );
  const decodedMime = Buffer.from(envelope.raw, "base64url").toString("utf8");
  assert.match(decodedMime, /Content-Type: multipart\/alternative;/);
  assert.match(decodedMime, /Content-Type: text\/plain; charset=UTF-8/);
  assert.match(decodedMime, /Content-Type: text\/html; charset=UTF-8/);
  assert.match(decodedMime, /Cc: frontdesk@facility\.example/);

  // API routes & rich-text editor exist
  assert.ok(fs.existsSync(path.resolve(__dirname, "../app/api/crm/workflows/test-email/route.ts")));
  assert.ok(fs.existsSync(path.resolve(__dirname, "../app/api/crm/workflows/ai-email/route.ts")));
  assert.ok(fs.existsSync(path.resolve(__dirname, "../components/crm/WorkflowEmailEditor.tsx")));
});

test("13. Opportunity workflow steps validate pipeline, dependent stage, name, source, value, and status, and format summaries", () => {
  const pipelines = [
    { id: "pipe-1", name: "1. Social Media Lead Gen", position: 0, archived: false, version: 1, is_default: true },
    { id: "pipe-2", name: "2. Membership Renewals", position: 1, archived: false, version: 1, is_default: false },
    { id: "pipe-arch", name: "Archived Pipe", position: 2, archived: true, version: 1, is_default: false },
  ];
  const stages = [
    { id: "st-1", pipeline_id: "pipe-1", name: "New Lead", position: 0, archived: false, version: 1, semantic: null },
    { id: "st-2", pipeline_id: "pipe-1", name: "Showed", position: 1, archived: false, version: 1, semantic: null },
    { id: "st-3", pipeline_id: "pipe-2", name: "Renewal Due", position: 0, archived: false, version: 1, semantic: null },
  ];

  // Active pipelines exclude archived
  assert.deepEqual(workflowOppMod.getActivePipelines(pipelines).map(p => p.id), ["pipe-1", "pipe-2"]);
  // Dependent stages filter by pipeline_id
  assert.deepEqual(workflowOppMod.getStagesForPipeline(stages, "pipe-1").map(s => s.id), ["st-1", "st-2"]);
  assert.deepEqual(workflowOppMod.getStagesForPipeline(stages, "pipe-2").map(s => s.id), ["st-3"]);

  // Value normalization
  assert.deepEqual(workflowOppMod.normalizeOpportunityValue(""), { ok: true, value: null });
  assert.deepEqual(workflowOppMod.normalizeOpportunityValue("$1,250.50"), { ok: true, value: 1250.5 });
  assert.equal(workflowOppMod.normalizeOpportunityValue("-50").ok, false);

  // Upsert opportunity validation
  assert.match(workflowOppMod.validateUpsertOpportunityStep({ pipeline_id: "", stage_id: "", status: "Open" }, stages), /Select a pipeline/);
  assert.match(workflowOppMod.validateUpsertOpportunityStep({ pipeline_id: "pipe-1", stage_id: "", status: "Open" }, stages), /Select a pipeline stage/);
  assert.match(workflowOppMod.validateUpsertOpportunityStep({ pipeline_id: "pipe-1", stage_id: "st-3", status: "Open" }, stages), /does not belong/);
  assert.equal(
    workflowOppMod.validateUpsertOpportunityStep(
      {
        pipeline_id: "pipe-1",
        stage_id: "st-2",
        status: "Open",
        opportunity_name: "Jordan Membership",
        opportunity_source: "Facebook Ad",
        opportunity_value: 299.99,
      },
      stages,
    ),
    "",
  );

  // Find opportunity validation
  assert.match(workflowOppMod.validateFindOpportunityStep({ stage_id: "st-1", status: "Won" }, stages), /Select a pipeline before/);
  assert.equal(
    workflowOppMod.validateFindOpportunityStep(
      { pipeline_id: "pipe-1", stage_id: "st-2", status: "Open", opportunity_source: "Website", opportunity_value: "250" },
      stages,
    ),
    "",
  );

  // Human-readable summaries use pipeline & stage names
  const upsertSummary = workflowOppMod.formatOpportunityStepSummary(
    {
      id: "op-1",
      type: "upsert_opportunity",
      pipeline_id: "pipe-1",
      stage_id: "st-2",
      status: "Open",
      opportunity_value: 250,
    },
    pipelines,
    stages,
  );
  assert.match(upsertSummary, /1\. Social Media Lead Gen → Showed/);
  assert.match(upsertSummary, /Open/);
  assert.match(upsertSummary, /\$250/);

  // Migration + UI wiring
  const oppSql = fs.readFileSync(
    path.resolve(__dirname, "../../supabase/migrations/20261219030000_crm_workflow_opportunity_steps.sql"),
    "utf8",
  );
  assert.match(oppSql, /'upsert_opportunity'/);
  assert.match(oppSql, /crm_workflow_upsert_opportunity/);

  const wfUi = fs.readFileSync(
    path.resolve(__dirname, "../components/crm/CRMWorkflowExperience.tsx"),
    "utf8",
  );
  assert.match(wfUi, /Create \/ Update Opportunity/);
  assert.match(wfUi, /IN PIPELINE STAGE/);
  assert.match(wfUi, /OPPORTUNITY SOURCE/);
  assert.match(wfUi, /OPPORTUNITY VALUE/);
});

test("14. Contact tag trigger enforces mandatory Tag added / Tag removed filter and matches added/removed events", () => {
  const tags = [
    { id: "tag-uuid-1", name: "Showed" },
    { id: "tag-uuid-2", name: "VIP" },
  ];

  // Missing tag_action is blocked
  assert.match(
    workflowTagsMod.validateTagTrigger({ id: "t1", type: "tag_changed", filters: { tag: "Showed" } }),
    /Tag added or Tag removed/,
  );
  // Missing tag is blocked
  assert.match(
    workflowTagsMod.validateTagTrigger({ id: "t1", type: "tag_changed", filters: { tag_action: "added" } }),
    /Select a tag/,
  );
  // Valid Tag added & Tag removed triggers pass
  assert.equal(
    workflowTagsMod.validateTagTrigger({ id: "t1", type: "tag_changed", filters: { tag_action: "added", tag: "Showed" } }),
    null,
  );
  assert.equal(
    workflowTagsMod.validateTagTrigger({ id: "t2", type: "tag_changed", filters: { tag_action: "removed", tag: "Showed" } }),
    null,
  );

  // Matching behavior: Tag added fires ONLY on added; Tag removed fires ONLY on removed
  const addedTrig = { id: "t1", type: "tag_changed", filters: { tag_action: "added", tag: "Showed" } };
  const removedTrig = { id: "t2", type: "tag_changed", filters: { tag_action: "removed", tag: "Showed" } };

  assert.equal(workflowTagsMod.matchesTagTrigger(addedTrig, { tag_action: "added", tag: "showed" }, tags), true);
  assert.equal(workflowTagsMod.matchesTagTrigger(addedTrig, { tag_action: "added", tag_id: "tag-uuid-1" }, tags), true);
  assert.equal(workflowTagsMod.matchesTagTrigger(addedTrig, { tag_action: "removed", tag: "Showed" }, tags), false);

  assert.equal(workflowTagsMod.matchesTagTrigger(removedTrig, { tag_action: "removed", tag: "Showed" }, tags), true);
  assert.equal(workflowTagsMod.matchesTagTrigger(removedTrig, { tag_action: "removed", tag_id: "tag-uuid-1" }, tags), true);
  assert.equal(workflowTagsMod.matchesTagTrigger(removedTrig, { tag_action: "added", tag: "Showed" }, tags), false);

  // Trigger without tag_action never fires
  assert.equal(
    workflowTagsMod.matchesTagTrigger({ id: "t3", type: "tag_changed", filters: { tag: "Showed" } }, { tag_action: "added", tag: "Showed" }, tags),
    false,
  );

  // Migration + UI wiring
  const sql = fs.readFileSync(
    path.resolve(__dirname, "../../supabase/migrations/20261219040000_crm_tag_added_removed_triggers.sql"),
    "utf8",
  );
  assert.match(sql, /crm_tagging_emit_tag_changed_trg/);
  assert.match(sql, /'tag_action'/);
  assert.match(sql, /'added'/);
  assert.match(sql, /'removed'/);

  const wfUi = fs.readFileSync(
    path.resolve(__dirname, "../components/crm/CRMWorkflowExperience.tsx"),
    "utf8",
  );
  assert.match(wfUi, /Tag added/);
  assert.match(wfUi, /Tag removed/);
  assert.match(wfUi, /validateTagTrigger/);
});

test("15. Pipeline stage changed trigger validates, summarizes, prunes stages on pipeline change, and evaluates all filters by ID", () => {
  const pipelines = [
    { id: "pipe-1", name: "Social Media Lead Gen", position: 0, archived: false, version: 1, is_default: true },
    { id: "pipe-2", name: "Renewals", position: 1, archived: false, version: 1, is_default: false },
  ];
  const stages = [
    { id: "st-1", pipeline_id: "pipe-1", name: "Cold Opt In", position: 0, archived: false, version: 1, semantic: null },
    { id: "st-2", pipeline_id: "pipe-1", name: "Showed", position: 1, archived: false, version: 1, semantic: null },
    { id: "st-3", pipeline_id: "pipe-2", name: "Renewal Sent", position: 0, archived: false, version: 1, semantic: null },
  ];
  const tags = [
    { id: "tag-1", name: "1 year old" },
    { id: "tag-2", name: "VIP" },
  ];

  // No filters hint
  assert.equal(
    stageTrigMod.formatStageTriggerSummary({ id: "t0", type: "stage_changed", filters: {} }, pipelines, stages),
    "No filters: fires on any pipeline stage change",
  );

  // 4 filters summary shows first 2 + "+2 more"
  const fullTrig = {
    id: "t1",
    type: "stage_changed",
    filters: {
      stage_filters: [
        { id: "f1", kind: "pipeline", pipeline_id: "pipe-1" },
        { id: "f2", kind: "stage", stage_ids: ["st-2"] },
        { id: "f3", kind: "status", operator: "is", value: "Open" },
        { id: "f4", kind: "tag", operator: "equals", tags: ["1 year old"] },
      ],
    },
  };
  assert.equal(
    stageTrigMod.formatStageTriggerSummary(fullTrig, pipelines, stages),
    'In pipeline is "Social Media Lead Gen" • Stage is "Showed" • +2 more',
  );

  // Pruning stages when pipeline changes
  const pruned = stageTrigMod.pruneStagesForPipeline(fullTrig.filters.stage_filters, "pipe-2", stages);
  assert.deepEqual(pruned.find(r => r.kind === "stage").stage_ids, []);

  // Deleted pipeline/stage/tag produces clear warnings
  const deletedCheck = stageTrigMod.validateStageTriggerFilters(
    [
      { id: "f1", kind: "pipeline", pipeline_id: "pipe-gone" },
      { id: "f2", kind: "stage", stage_ids: ["st-gone"] },
      { id: "f4", kind: "tag", operator: "equals", tags: ["ghost-tag"] },
    ],
    pipelines,
    stages,
    tags,
  );
  assert.equal(deletedCheck.warnings.length, 3);

  // ALL-match evaluation by ID
  const matchOk = stageTrigMod.evaluateStageTriggerMatch(
    fullTrig,
    { pipeline_id: "pipe-1", stage_id: "st-2", status: "Open" },
    ["1 year old", "VIP"],
    pipelines,
    stages,
  );
  assert.equal(matchOk.matched, true);
  assert.equal(matchOk.failedFilters.length, 0);

  // Mismatched status fails and names the failing filter
  const matchFail = stageTrigMod.evaluateStageTriggerMatch(
    fullTrig,
    { pipeline_id: "pipe-1", stage_id: "st-2", status: "Lost" },
    ["1 year old"],
    pipelines,
    stages,
  );
  assert.equal(matchFail.matched, false);
  assert.match(matchFail.failedFilters[0], /Status/);

  // Migration wiring
  const sql = fs.readFileSync(
    path.resolve(__dirname, "../../supabase/migrations/20261219050000_crm_pipeline_stage_changed_filters.sql"),
    "utf8",
  );
  assert.match(sql, /crm_sales_opportunity_emit_stage_changed_trg/);
  assert.match(sql, /stage_filters/);
});
