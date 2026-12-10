const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");
const ts = require("typescript");

const sandbox = createRequire(path.resolve(__dirname, "../../artifacts/mockup-sandbox/package.json"));
const React = sandbox("react");
const { act, create } = sandbox("react-test-renderer");

require.extensions[".tsx"] = require.extensions[".ts"] = (m, file) => {
  const original = m.require.bind(m);
  m.require = (id) => {
    if (id === "react" || id.startsWith("react/") || id === "lucide-react") return sandbox(id);
    if (id.startsWith("@/")) return original(path.resolve(__dirname, "..", id.slice(2)));
    return original(id);
  };
  m._compile(
    ts.transpileModule(fs.readFileSync(file, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText,
    file,
  );
};
require.extensions[".css"] = (m) => {
  m.exports = {};
};

const {
  isHighSignalMilestone,
  extractConversationMilestones,
  mergeMessagesAndMilestones,
} = require("../components/crm/conversation-milestones.ts");
const { buildMemberTimeline } = require("../lib/owner/member-timeline.ts");
const CRMNormalConversation = require("../components/crm/CRMNormalConversation.tsx").default;
const CRMContactWorkspace = require("../components/crm/CRMContactWorkspace.tsx").default;

function extractText(node) {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(extractText).join(" ");
  if (!node || typeof node !== "object") return "";
  return (node.children || []).map(extractText).join(" ");
}

async function perform(fn) {
  await act(async () => {
    await fn();
    await new Promise(setImmediate);
  });
}

// ─── 1. Inline Conversation Milestones Logic ─────────────────────────────────

test("isHighSignalMilestone includes high-signal milestones and filters out low-level noise", () => {
  const highSignal = [
    { id: "b1", type: "booking", at: "2026-12-01T15:00:00Z", actor: null, source: "Native booking snapshot", outcome: "confirmed", summary: "Booking · 2026-12-03T18:00:00Z" },
    { id: "o1", type: "opportunity", at: "2026-12-01T16:00:00Z", actor: "staff", source: "CRM action", outcome: "done", summary: "Moved to Evaluation Booked" },
    { id: "c1", type: "call", at: "2026-12-01T17:00:00Z", actor: "staff", source: "CRM calling", outcome: "missed", summary: "Missed call (no-answer)" },
    { id: "w1", type: "workflow", at: "2026-12-01T18:00:00Z", actor: null, source: "CRM workflow", outcome: "enrolled", summary: "Enrolled in workflow: New Lead Follow-up" },
    { id: "w2", type: "workflow", at: "2026-12-02T18:00:00Z", actor: null, source: "CRM workflow", outcome: "exited", summary: "Exited workflow: New Lead Follow-up · Authoritative booking goal" },
    { id: "m1", type: "membership", at: "2026-12-03T12:00:00Z", actor: null, source: "Membership", outcome: "active", summary: "Membership enrolled: Unlimited Monthly" },
    { id: "m2", type: "membership", at: "2026-12-04T12:00:00Z", actor: null, source: "Membership", outcome: "paused", summary: "Membership paused: Unlimited Monthly" },
    { id: "p1", type: "payment", at: "2026-12-05T12:00:00Z", actor: null, source: "Billing", outcome: "failed", summary: "Payment failed · $280.00 · EFT" },
  ];

  const lowSignal = [
    { id: "t1", type: "tag", at: "2026-12-01T15:05:00Z", actor: "staff", source: "CRM tagging", outcome: "recorded", summary: "Added tag Hot Lead" },
    { id: "pr1", type: "profile", at: "2026-12-01T15:10:00Z", actor: "staff", source: "CRM profile", outcome: "saved", summary: "Profile updated" },
    { id: "n1", type: "note", at: "2026-12-01T15:15:00Z", actor: "staff", source: "CRM action", outcome: "saved", summary: "Left voicemail note" },
    { id: "tk1", type: "task", at: "2026-12-01T15:20:00Z", actor: "staff", source: "CRM action", outcome: "due", summary: "Callback due" },
    { id: "sms1", type: "communication", at: "2026-12-01T15:25:00Z", actor: "staff", source: "SMS queue", outcome: "delivered", summary: "Hey there, see you Tuesday!" },
    { id: "p2", type: "payment", at: "2026-12-05T13:00:00Z", actor: null, source: "Billing", outcome: "paid", summary: "Payment received · $280.00 · EFT" },
  ];

  for (const item of highSignal) {
    assert.equal(isHighSignalMilestone(item), true, `Expected ${item.id} (${item.type}) to be high-signal`);
  }
  for (const item of lowSignal) {
    assert.equal(isHighSignalMilestone(item), false, `Expected ${item.id} (${item.type}) to be excluded from inline pills`);
  }
});

test("mergeMessagesAndMilestones interleaves chronologically and respects showActivity toggle", () => {
  const messages = [
    { id: "msg-1", body: "Hi, interested in hitting lessons", status: "received", created_at: "2026-12-01T14:00:00Z", direction: "inbound" },
    { id: "msg-2", body: "Great! We booked your evaluation.", status: "delivered", created_at: "2026-12-01T16:00:00Z", direction: "outbound" },
    { id: "msg-3", body: "Thanks, see you then!", status: "received", created_at: "2026-12-01T18:00:00Z", direction: "inbound" },
  ];
  const activityItems = [
    { id: "wf-1", type: "workflow", at: "2026-12-01T14:05:00Z", actor: null, source: "CRM workflow", outcome: "enrolled", summary: "Enrolled in workflow: Speed to Lead" },
    { id: "tag-1", type: "tag", at: "2026-12-01T14:10:00Z", actor: "staff", source: "CRM tagging", outcome: "recorded", summary: "Tag applied" },
    { id: "bk-1", type: "booking", at: "2026-12-01T15:30:00Z", actor: null, source: "Native booking snapshot", outcome: "confirmed", summary: "Booking · 2026-12-03T18:00:00Z" },
    { id: "pmt-1", type: "payment", at: "2026-12-01T17:00:00Z", actor: null, source: "Billing", outcome: "failed", summary: "Payment failed · $280.00 · EFT" },
  ];

  const milestones = extractConversationMilestones(activityItems);
  assert.equal(milestones.length, 3);
  assert.deepEqual(milestones.map((m) => m.category), ["workflow", "appointment", "payment"]);

  const mergedVisible = mergeMessagesAndMilestones(messages, milestones, true);
  assert.deepEqual(
    mergedVisible.map((e) => `${e.kind}:${e.item.id}`),
    [
      "message:msg-1",
      "milestone:wf-1",
      "milestone:bk-1",
      "message:msg-2",
      "milestone:pmt-1",
      "message:msg-3",
    ],
  );

  const mergedHidden = mergeMessagesAndMilestones(messages, milestones, false);
  assert.deepEqual(
    mergedHidden.map((e) => `${e.kind}:${e.item.id}`),
    ["message:msg-1", "message:msg-2", "message:msg-3"],
  );
});

// ─── 2. UI Rendering: CRMNormalConversation & CRMContactWorkspace ────────────

test("CRMNormalConversation renders inline milestone pills when showActivity is true and hides them when false", async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  global.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const payload = {
    mode: "test",
    connection_current: true,
    sender: "+15005550006",
    conversation: { id: "t-1", revision: 1, email_consent: true, identity_reviewed: true },
    messages: [
      { id: "m-1", body: "Welcome to Infinite Hitting!", status: "delivered", created_at: "2026-12-01T14:00:00Z", direction: "outbound" },
    ],
  };
  global.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify(payload),
    json: async () => payload,
  });

  const milestones = extractConversationMilestones([
    {
      id: "wf-exit-1",
      type: "workflow",
      at: "2026-12-01T15:00:00Z",
      actor: null,
      source: "CRM workflow",
      outcome: "exited",
      summary: "Exited workflow: Intro Follow-up · Authoritative booking goal",
    },
  ]);

  let r;
  await perform(() => {
    r = create(
      React.createElement(CRMNormalConversation, {
        locationId: "20000000-0000-0000-0000-000000000001",
        threadId: "70000000-0000-0000-0000-000000000001",
        channel: "sms",
        milestones,
        showActivity: true,
        onChanged: () => {},
        onSettings: () => {},
      }),
    );
  });

  try {
    const visibleText = extractText(r.toJSON());
    assert.match(visibleText, /Welcome to Infinite Hitting!/);
    assert.match(visibleText, /Exited workflow: Intro Follow-up/);

    // Expand milestone detail
    const expandBtn = r.root.findByProps({ "aria-label": "Show milestone details" });
    await perform(() => expandBtn.props.onClick());
    assert.match(extractText(r.toJSON()), /Authoritative booking goal/);

    // Hide activity pills
    await perform(() => {
      r.update(
        React.createElement(CRMNormalConversation, {
          locationId: "20000000-0000-0000-0000-000000000001",
          threadId: "70000000-0000-0000-0000-000000000001",
          channel: "sms",
          milestones,
          showActivity: false,
          onChanged: () => {},
          onSettings: () => {},
        }),
      );
    });
    const hiddenText = extractText(r.toJSON());
    assert.match(hiddenText, /Welcome to Infinite Hitting!/);
    assert.doesNotMatch(hiddenText, /Exited workflow: Intro Follow-up/);
  } finally {
    await perform(() => r.unmount());
  }
});

test("CRMContactWorkspace Activity filter exposes workflow, call, membership, and payment types", async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  global.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const payload = {
    workspace: {
      contact: {
        id: "family:30000000-0000-0000-0000-000000000001",
        name: "Carlos Martinez",
        email: "carlos@example.test",
        phone: "+15005550101",
        timezone: "America/Chicago",
        note: "",
        source: "",
        owner: "",
        version: 1,
        family_id: "30000000-0000-0000-0000-000000000001",
        athletes: [],
        opportunities: [],
      },
      threads: [],
      activity: {
        items: [
          {
            id: "workflow_enter:1",
            type: "workflow",
            at: "2026-12-02T10:00:00Z",
            actor: null,
            source: "CRM workflow",
            outcome: "enrolled",
            summary: "Enrolled in workflow: Welcome Sequence",
          },
          {
            id: "membership_start:1",
            type: "membership",
            at: "2026-12-03T10:00:00Z",
            actor: null,
            source: "Membership",
            outcome: "active",
            summary: "Membership enrolled: Unlimited Monthly",
          },
        ],
        next_cursor: null,
      },
      version: 1,
    },
  };
  global.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify(payload),
    json: async () => payload,
  });

  let r;
  await perform(() => {
    r = create(
      React.createElement(CRMContactWorkspace, {
        locationId: "20000000-0000-0000-0000-000000000001",
        contactId: "family:30000000-0000-0000-0000-000000000001",
        preview: false,
        sections: "activity",
        hideHeader: true,
      }),
    );
  });

  try {
    const select = r.root.findByProps({ "aria-label": "Filter activity type" });
    const optionValues = select.findAllByType("option").map((o) => o.props.value);
    for (const requiredType of ["workflow", "call", "membership", "payment", "booking", "opportunity"]) {
      assert.ok(optionValues.includes(requiredType), `Missing filter option: ${requiredType}`);
    }
    const rendered = extractText(r.toJSON());
    assert.match(rendered, /Enrolled in workflow: Welcome Sequence/);
    assert.match(rendered, /Membership enrolled: Unlimited Monthly/);
  } finally {
    await perform(() => r.unmount());
  }
});

// ─── 3. SQL Migration & Tenant/Location Isolation Checks ─────────────────────

test("20261218000000_crm_unified_activity.sql enforces tenant/location isolation and includes workflow & membership events", () => {
  const migrationPath = path.resolve(__dirname, "../../supabase/migrations/20261218000000_crm_unified_activity.sql");
  const sql = fs.readFileSync(migrationPath, "utf8");

  // Strict authorization via crm_workspace_profile + tenant/location checks
  assert.match(sql, /crm_workspace_profile\(p_location,\s*p_contact\)/);
  assert.match(sql, /SELECT tenant_id INTO l_tenant FROM crm_locations WHERE location_id = p_location/);
  assert.match(sql, /WHERE m\.tenant_id = l_tenant/);
  assert.match(sql, /WHERE pe\.tenant_id = l_tenant/);
  assert.match(sql, /WHERE ae\.tenant_id = l_tenant/);
  assert.match(sql, /WHERE c\.tenant_id = l_tenant AND c\.location_id = p_location/);
  assert.match(sql, /WHERE r\.location_id = p_location AND r\.kind = 'run'/);

  // Required new event categories
  assert.match(sql, /'workflow_enter:'\|\|r\.id/);
  assert.match(sql, /'workflow_exit:'\|\|r\.id/);
  assert.match(sql, /'membership_start:'\|\|m\.id/);
  assert.match(sql, /'membership_pause:'\|\|m\.id/);
  assert.match(sql, /'membership_cancel:'\|\|m\.id/);
  assert.match(sql, /'membership_admin:'\|\|ae\.id/);
  assert.match(sql, /'payment:'\|\|pe\.id/);

  // Privilege hardening
  assert.match(sql, /REVOKE ALL ON FUNCTION crm_workspace_activity\(uuid, text, jsonb\) FROM PUBLIC, anon/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION crm_workspace_activity\(uuid, text, jsonb\) TO authenticated/);
});

// ─── 4. Unified Member Detail Timeline Assembly ──────────────────────────────

test("buildMemberTimeline unifies lifecycle, bookings, payments, and linked CRM events without 8-item truncation", () => {
  const bookings = Array.from({ length: 12 }, (_, i) => ({
    id: `bk-${i + 1}`,
    scheduledStart: `2026-11-${String(i + 1).padStart(2, "0")}T16:00:00Z`,
    status: i % 3 === 0 ? "completed" : "confirmed",
    sessionTypeName: "Private Hitting",
    coachName: "Mike Smith",
  }));

  const payments = [
    { id: "pmt-1", amountCents: 28000, paymentMethod: "eft", status: "paid", createdAt: "2026-11-15T12:00:00Z" },
    { id: "pmt-2", amountCents: 28000, paymentMethod: "eft", status: "failed", createdAt: "2026-12-01T12:00:00Z" },
    { id: "pmt-3", amountCents: 5000, paymentMethod: "card", status: "refunded", createdAt: "2026-12-02T12:00:00Z" },
  ];

  const timeline = buildMemberTimeline({
    membership: {
      id: "mem-1",
      planName: "Unlimited Monthly",
      status: "paused",
      startedAt: "2026-10-01T12:00:00Z",
      pausedAt: "2026-11-20T12:00:00Z",
      pauseEnd: "2026-12-20T12:00:00Z",
      cancelRequestedAt: "2026-12-03T12:00:00Z",
      cancelEffectiveAt: "2026-12-31T12:00:00Z",
    },
    adminEvents: [
      // Pause admin event within 15 minutes of pausedAt should suppress synthetic duplicate
      { id: "ae-1", eventType: "pause", note: "Holiday travel", createdBy: "Owner", createdAt: "2026-11-20T12:01:00Z" },
      { id: "ae-2", eventType: "resume", note: "Back early", createdBy: "Owner", createdAt: "2026-11-28T12:00:00Z" },
    ],
    bookings,
    payments,
    crmThreads: [
      {
        id: "thr-1",
        stage: "Enrolled",
        events: [
          { id: "ev-1", kind: "sms", author: "parent", body: "Can we move Tuesday to 5pm?", status: "received", at: "2026-12-04T15:00:00Z" },
          { id: "ev-2", kind: "stage", author: "staff", body: "Moved to Evaluation Booked", status: "recorded", at: "2026-09-25T15:00:00Z" },
          { id: "ev-3", kind: "call", author: "staff", body: "Missed call", status: "missed", at: "2026-12-05T15:00:00Z" },
          { id: "ev-noise", kind: "sms", author: "provider", body: "Provider status", status: "delivered", at: "2026-12-04T15:01:00Z" },
        ],
      },
    ],
    crmWorkflowRuns: [
      {
        id: "wf-run-1",
        workflowName: "New Member Onboarding",
        status: "exited",
        reason: "Goal/exit step",
        enteredAt: "2026-10-01T12:05:00Z",
        createdAt: "2026-10-01T12:05:00Z",
        updatedAt: "2026-10-05T12:00:00Z",
      },
    ],
  });

  // Not truncated at 8 items (12 bookings + 3 payments + 4 membership + 5 CRM = 24)
  assert.ok(timeline.length >= 22, `Expected unified timeline not to be capped at 8 (got ${timeline.length})`);

  // Sorted descending (newest first)
  for (let i = 1; i < timeline.length; i++) {
    assert.ok(
      Date.parse(timeline[i - 1].dateIso) >= Date.parse(timeline[i].dateIso),
      `Timeline not sorted descending at index ${i}`,
    );
  }

  // Deduplicated pause event (only 1 pause event, from adminEvents with note)
  const pauseEvents = timeline.filter((e) => e.title === "Membership paused");
  assert.equal(pauseEvents.length, 1);
  assert.match(pauseEvents[0].subtitle, /Holiday travel/);

  // Includes all major categories
  const categories = new Set(timeline.map((e) => e.category));
  for (const cat of ["booking", "payment", "membership", "communication", "call", "stage", "workflow"]) {
    assert.ok(categories.has(cat), `Expected unified member timeline to include category: ${cat}`);
  }

  // Excludes noisy Provider status events
  assert.ok(!timeline.some((e) => e.subtitle === "Provider status"));
});
