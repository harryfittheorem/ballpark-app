import type {
  InternalNotificationChannel,
  InternalNotificationRedirect,
  InternalNotificationUserType,
  WorkflowStep,
} from "./suite-types";

export const INTERNAL_NOTIFICATION_CHANNELS: Array<{
  value: InternalNotificationChannel;
  label: string;
}> = [
  { value: "sms", label: "SMS" },
  { value: "email", label: "Email" },
  { value: "in_app", label: "Notification" },
];

export const INTERNAL_NOTIFICATION_REDIRECTS: Array<{
  value: InternalNotificationRedirect;
  label: string;
}> = [
  { value: "contact", label: "Contact" },
  { value: "conversation", label: "Conversation" },
  { value: "opportunity", label: "Opportunity" },
];

export function getUserTypeOptionsForChannel(
  channel: InternalNotificationChannel,
): Array<{ value: InternalNotificationUserType; label: string }> {
  const base: Array<{ value: InternalNotificationUserType; label: string }> = [
    { value: "all_users", label: "All Users" },
    { value: "assigned_user", label: "Assigned User" },
    { value: "particular_user", label: "Particular User" },
  ];
  if (channel === "sms") {
    return [...base, { value: "custom_number", label: "Custom Number" }];
  }
  if (channel === "email") {
    return [...base, { value: "custom_email", label: "Custom Email" }];
  }
  return base;
}

export function getDefaultUserTypeForChannel(
  channel: InternalNotificationChannel,
): InternalNotificationUserType {
  if (channel === "sms") return "custom_number";
  if (channel === "email") return "custom_email";
  return "all_users";
}

const E164_RE = /^\+[1-9][0-9]{7,14}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeCustomPhone(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("+")) {
    return "+" + trimmed.slice(1).replace(/\D/g, "");
  }
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return digits ? `+${digits}` : "";
}

export function validateInternalNotificationStep(step: WorkflowStep): string | null {
  if (step.type !== "internal_notification") return null;
  const channel: InternalNotificationChannel = step.notification_channel || "sms";
  if (!["sms", "email", "in_app"].includes(channel)) {
    return "Choose SMS, Email, or Notification.";
  }

  const userType = step.notify_user_type || getDefaultUserTypeForChannel(channel);
  const allowedTypes = getUserTypeOptionsForChannel(channel).map(o => o.value);
  if (!allowedTypes.includes(userType)) {
    return `Selected recipient type is not valid for ${channel.toUpperCase()} notifications.`;
  }

  if (userType === "particular_user" && !String(step.notify_user_id || "").trim()) {
    return "Select a staff member to notify.";
  }

  if (channel === "sms") {
    if (userType === "custom_number") {
      const normalized = normalizeCustomPhone(String(step.notify_custom_number || ""));
      if (!E164_RE.test(normalized)) {
        return "Enter a valid custom SMS number (e.g. +12015550123).";
      }
    }
    if (!String(step.text || "").trim()) {
      return "Enter a notification message before saving this action.";
    }
    return null;
  }

  if (channel === "email") {
    if (userType === "custom_email") {
      const emails = String(step.notify_custom_email || "")
        .split(",")
        .map(s => s.trim())
        .filter(Boolean);
      if (emails.length === 0 || emails.some(e => !EMAIL_RE.test(e))) {
        return "Enter at least one valid custom email address.";
      }
    }
    const subj = String(step.subject || "").trim();
    if (!subj || subj.length > 240 || /[\r\n]/.test(subj)) {
      return "Enter a single-line email subject (1–240 characters).";
    }
    if (!String(step.text || "").trim()) {
      return "Enter an email message before saving this action.";
    }
    return null;
  }

  // in_app Notification
  if (!String(step.notification_title || "").trim()) {
    return "Enter a notification title before saving this action.";
  }
  if (!String(step.text || "").trim()) {
    return "Enter a notification message before saving this action.";
  }
  return null;
}

export function formatInternalNotificationSummary(step: WorkflowStep): string {
  const channel: InternalNotificationChannel = step.notification_channel || "sms";
  const channelLabel = channel === "sms" ? "SMS" : channel === "email" ? "Email" : "In-app";
  const userType = step.notify_user_type || getDefaultUserTypeForChannel(channel);
  let targetLabel = "All Users";
  if (userType === "assigned_user") targetLabel = "Assigned User";
  else if (userType === "particular_user") targetLabel = step.notify_user_id || "Particular User";
  else if (userType === "custom_number") targetLabel = step.notify_custom_number?.trim() || "Custom Number";
  else if (userType === "custom_email") targetLabel = step.notify_custom_email?.trim() || "Custom Email";

  const previewSource =
    channel === "email"
      ? step.subject?.trim() || step.text?.trim() || ""
      : channel === "in_app"
        ? step.notification_title?.trim() || step.text?.trim() || ""
        : step.text?.trim() || "";
  const shortPreview = previewSource.length > 48 ? `${previewSource.slice(0, 48)}…` : previewSource;
  return shortPreview ? `${channelLabel} → ${targetLabel} · ${shortPreview}` : `${channelLabel} → ${targetLabel}`;
}
