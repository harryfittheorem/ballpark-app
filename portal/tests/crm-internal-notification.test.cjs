const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

function loadTsModule(relPath) {
  const fullPath = path.join(__dirname, "..", relPath);
  const src = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  const mod = { exports: {} };
  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, require, mod);
  return mod.exports;
}

const notif = loadTsModule("lib/crm/workflow-internal-notification.ts");

test("Internal Notification SMS validates custom number and formats summary", () => {
  const badPhone = {
    id: "n1",
    type: "internal_notification",
    notification_channel: "sms",
    notify_user_type: "custom_number",
    notify_custom_number: "123",
    text: "test 1, 2, 3",
  };
  assert.match(notif.validateInternalNotificationStep(badPhone) || "", /valid custom SMS number/i);

  const goodSms = {
    ...badPhone,
    notify_custom_number: "+12015550123",
  };
  assert.equal(notif.validateInternalNotificationStep(goodSms), null);
  assert.equal(notif.formatInternalNotificationSummary(goodSms), "SMS → +12015550123 · test 1, 2, 3");
});

test("Internal Notification Email validates custom email, subject, and body", () => {
  const missingSubj = {
    id: "n2",
    type: "internal_notification",
    notification_channel: "email",
    notify_user_type: "custom_email",
    notify_custom_email: "gm@infinitehitting.com",
    subject: "",
    text: "Lead showed but did not close.",
  };
  assert.match(notif.validateInternalNotificationStep(missingSubj) || "", /subject/i);

  const badEmail = {
    ...missingSubj,
    subject: "Follow up needed",
    notify_custom_email: "not-an-email",
  };
  assert.match(notif.validateInternalNotificationStep(badEmail) || "", /valid custom email/i);

  const goodEmail = {
    ...missingSubj,
    subject: "Follow up needed",
    notify_custom_email: "gm@infinitehitting.com, owner@infinitehitting.com",
  };
  assert.equal(notif.validateInternalNotificationStep(goodEmail), null);
  assert.match(notif.formatInternalNotificationSummary(goodEmail), /Email → gm@infinitehitting\.com/);
});

test("Internal Notification in-app requires title and message and supports redirect page", () => {
  const missingTitle = {
    id: "n3",
    type: "internal_notification",
    notification_channel: "in_app",
    notify_user_type: "all_users",
    notification_title: "",
    text: "Check this lead",
    notification_redirect: "contact",
  };
  assert.match(notif.validateInternalNotificationStep(missingTitle) || "", /title/i);

  const goodInApp = {
    ...missingTitle,
    notification_title: "Showed but didn't close",
  };
  assert.equal(notif.validateInternalNotificationStep(goodInApp), null);
  assert.equal(
    notif.formatInternalNotificationSummary(goodInApp),
    "In-app → All Users · Showed but didn't close",
  );
});

test("SQL migration allows internal_notification in kind check, validate, and advance", () => {
  const sqlPath = path.join(
    __dirname,
    "..",
    "..",
    "supabase",
    "migrations",
    "20261219110000_crm_internal_notification_action.sql",
  );
  const sql = fs.readFileSync(sqlPath, "utf8");
  assert.match(sql, /'internal_notification'/);
  assert.match(sql, /notification_channel/);
  assert.match(sql, /crm_suite_records_kind_check/);
});
