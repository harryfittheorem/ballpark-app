"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, Mail, MessageCircle, Send, Star, X } from "lucide-react";
import {
  DEFAULT_REVIEW_REQUEST_SETTINGS,
  renderReviewRequestTemplate,
  type ReviewRequestChannel,
  type ReviewRequestsResponse,
} from "@/lib/crm/reviews-types";
import { readJsonResponse } from "@/lib/crm/safe-json";
import "./reviews.css";

export type ReviewRequestTarget = {
  threadId: string;
  contactName: string;
  phone?: string;
  email?: string;
  hold?: string | null;
};

type Props = {
  locationId: string;
  locationName?: string;
  preview: boolean;
  target?: ReviewRequestTarget | null;
  initialData?: ReviewRequestsResponse | null;
  onClose: () => void;
  onSent?: (payload: ReviewRequestsResponse) => void;
};

type ContactOption = ReviewRequestTarget & { subtitle?: string };

const formatShortDate = (value?: string) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
};

export default function CRMReviewRequestModal({
  locationId,
  locationName = "our facility",
  preview,
  target = null,
  initialData = null,
  onClose,
  onSent,
}: Props) {
  const endpoint = useMemo(
    () => `/api/crm/reviews/requests?location_id=${encodeURIComponent(locationId)}${preview ? "&preview=1" : ""}`,
    [locationId, preview],
  );
  const [data, setData] = useState<ReviewRequestsResponse | null>(initialData);
  const [loading, setLoading] = useState(!initialData);
  const [contacts, setContacts] = useState<ContactOption[]>([]);
  const [contactsLoading, setContactsLoading] = useState(!target);
  const [contactSearch, setContactSearch] = useState("");
  const [selectedThreadId, setSelectedThreadId] = useState(target?.threadId || "");
  const [channel, setChannel] = useState<ReviewRequestChannel>(
    target?.phone || !target?.email ? "sms" : "email",
  );
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [manualEdit, setManualEdit] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [sentNotice, setSentNotice] = useState("");
  const sendKey = useRef(crypto.randomUUID());

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(endpoint, {
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const parsed = await readJsonResponse<ReviewRequestsResponse>(response, "Could not load review request settings");
      if (!parsed.ok) throw new Error(parsed.error);
      setData(parsed.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load review request settings.");
    } finally {
      setLoading(false);
    }
  }, [endpoint]);

  useEffect(() => {
    if (!initialData) void loadConfig();
  }, [initialData, loadConfig]);

  useEffect(() => {
    if (target) {
      setSelectedThreadId(target.threadId);
      setContactsLoading(false);
      return;
    }
    let active = true;
    setContactsLoading(true);
    const query = `location_id=${encodeURIComponent(locationId)}${preview ? "&preview=1" : ""}`;
    void (async () => {
      try {
        const response = await fetch(`/api/crm?${query}`, {
          credentials: "include",
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
        const parsed = await readJsonResponse<{
          state?: {
            threads?: { id: string; parent: string; phone?: string; athlete?: string; hold?: string | null }[];
          };
        }>(response, "Could not load contacts");
        if (!active) return;
        const threadOptions: ContactOption[] = (parsed.ok ? parsed.data.state?.threads || [] : []).map(t => ({
          threadId: t.id,
          contactName: t.parent || t.phone || "Contact",
          phone: t.phone || "",
          hold: t.hold || null,
          subtitle: [t.phone, t.athlete].filter(Boolean).join(" · "),
        }));

        // Enrich with emails from contacts endpoint when available
        const contactsResp = await fetch(`/api/crm/contacts?${query}`, {
          credentials: "include",
          cache: "no-store",
          headers: { Accept: "application/json" },
        }).catch(() => null);
        if (contactsResp) {
          const contactsParsed = await readJsonResponse<{
            data?: {
              contacts?: {
                name: string;
                phone?: string;
                email?: string;
                opportunities?: { thread_id?: string }[];
              }[];
            };
          }>(contactsResp, "Could not load contacts");
          if (active && contactsParsed.ok) {
            const byThread = new Map<string, { name: string; phone?: string; email?: string }>();
            for (const c of contactsParsed.data.data?.contacts || []) {
              for (const opp of c.opportunities || []) {
                if (opp.thread_id) byThread.set(opp.thread_id, { name: c.name, phone: c.phone, email: c.email });
              }
            }
            for (const option of threadOptions) {
              const match = byThread.get(option.threadId);
              if (match) {
                if (!option.email && match.email) option.email = match.email;
                if (!option.phone && match.phone) option.phone = match.phone;
                if (match.name) option.contactName = match.name;
                option.subtitle = [option.phone, option.email].filter(Boolean).join(" · ");
              }
            }
            for (const [threadId, match] of byThread.entries()) {
              if (!threadOptions.some(o => o.threadId === threadId)) {
                threadOptions.push({
                  threadId,
                  contactName: match.name || match.phone || match.email || "Contact",
                  phone: match.phone || "",
                  email: match.email || "",
                  subtitle: [match.phone, match.email].filter(Boolean).join(" · "),
                });
              }
            }
          }
        }

        if (active) {
          setContacts(threadOptions);
          if (threadOptions.length && !selectedThreadId) {
            setSelectedThreadId(threadOptions[0].threadId);
          }
        }
      } finally {
        if (active) setContactsLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [target, locationId, preview]);

  const filteredContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(c =>
      `${c.contactName} ${c.phone || ""} ${c.email || ""}`.toLowerCase().includes(q),
    );
  }, [contacts, contactSearch]);

  useEffect(() => {
    if (target) return;
    if (filteredContacts.some(c => c.threadId === selectedThreadId)) return;
    setSelectedThreadId(filteredContacts[0]?.threadId || "");
    setManualEdit(false);
  }, [target, filteredContacts, selectedThreadId]);

  const activeTarget: ReviewRequestTarget | null = useMemo(() => {
    if (target) return target;
    return filteredContacts.find(c => c.threadId === selectedThreadId) || null;
  }, [target, filteredContacts, selectedThreadId]);

  const settings = data?.settings || DEFAULT_REVIEW_REQUEST_SETTINGS;

  useEffect(() => {
    if (manualEdit) return;
    const values = {
      contactName: activeTarget?.contactName || "",
      locationName,
      reviewLink: settings.review_url,
    };
    setSubject(renderReviewRequestTemplate(settings.email_subject, values));
    setMessage(
      renderReviewRequestTemplate(
        channel === "sms" ? settings.sms_template : settings.email_template,
        values,
      ),
    );
  }, [manualEdit, activeTarget?.contactName, locationName, settings.review_url, settings.sms_template, settings.email_subject, settings.email_template, channel]);

  const priorRequest = useMemo(() => {
    if (!activeTarget?.threadId || !data?.requests?.length) return null;
    return data.requests.find(r => r.thread_id === activeTarget.threadId) || null;
  }, [activeTarget?.threadId, data?.requests]);

  const isDnd = activeTarget?.hold === "STOP";
  const destination = channel === "sms" ? activeTarget?.phone || "" : activeTarget?.email || "";
  const channelInfo = data?.channels?.[channel];
  const canSend =
    !sending &&
    !loading &&
    !!activeTarget?.threadId &&
    !isDnd &&
    !!message.trim() &&
    (channel === "sms" ? true : !!subject.trim());

  const handleSend = async () => {
    if (!canSend || !activeTarget) return;
    setSending(true);
    setError("");
    setSentNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          action: "send_request",
          confirm_send: true,
          key: sendKey.current,
          channel,
          thread_id: activeTarget.threadId,
          contact_name: activeTarget.contactName,
          destination,
          text: message.trim(),
          ...(channel === "email" ? { subject: subject.trim() } : {}),
          review_url: settings.review_url,
        }),
      });
      const parsed = await readJsonResponse<ReviewRequestsResponse>(response, "Review request could not be sent");
      if (!parsed.ok) throw new Error(parsed.error);
      setData(parsed.data);
      sendKey.current = crypto.randomUUID();
      setSentNotice(
        `Review request sent to ${activeTarget.contactName} via ${channel.toUpperCase()} (${parsed.data.record?.status || "sent"}).`,
      );
      onSent?.(parsed.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Review request could not be sent.");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="crv-modal-backdrop" role="presentation" onClick={e => { if (e.target === e.currentTarget && !sending) onClose(); }}>
      <div className="crv-modal" role="dialog" aria-modal="true" aria-labelledby="crv-request-modal-title">
        <div className="crv-editor-head">
          <div>
            <span className="crv-eyebrow">GET MORE REVIEWS</span>
            <h3 id="crv-request-modal-title">Send Google review request</h3>
            <p>Send a direct SMS or Email with your facility&apos;s Google review link using your connected channel.</p>
          </div>
          <button type="button" className="crv-icon-button" aria-label="Close review request dialog" disabled={sending} onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {error && (
          <div className="crv-alert" role="alert">
            <AlertTriangle size={16} />
            <span>{error}</span>
          </div>
        )}
        {sentNotice && (
          <div className="crv-notice" role="status">
            <Check size={16} />
            <span>{sentNotice}</span>
          </div>
        )}

        {!target && (
          <div className="crv-field-group">
            <label className="crv-reply-label">
              Select contact
              <input
                type="search"
                className="crv-input"
                placeholder="Filter by name, phone, or email…"
                value={contactSearch}
                onChange={e => setContactSearch(e.target.value)}
              />
            </label>
            {contactsLoading ? (
              <p className="crv-muted">Loading contacts…</p>
            ) : filteredContacts.length ? (
              <select
                aria-label="Choose contact for review request"
                className="crv-select"
                value={selectedThreadId}
                onChange={e => {
                  setSelectedThreadId(e.target.value);
                  setManualEdit(false);
                  setSentNotice("");
                  setError("");
                }}
              >
                {filteredContacts.map(c => (
                  <option key={c.threadId} value={c.threadId}>
                    {c.contactName}{c.subtitle ? ` — ${c.subtitle}` : ""}{c.hold === "STOP" ? " (DND)" : ""}
                  </option>
                ))}
              </select>
            ) : (
              <p className="crv-muted">No contacts with an active conversation were found for this location.</p>
            )}
          </div>
        )}

        {target && (
          <div className="crv-target-summary">
            <Star size={15} />
            <div>
              <strong>{target.contactName}</strong>
              <small>{[target.phone, target.email].filter(Boolean).join(" · ") || "Linked conversation"}</small>
            </div>
          </div>
        )}

        {isDnd && (
          <div className="crv-alert" role="alert">
            <AlertTriangle size={16} />
            <span>This contact is on DND (replied STOP). Review requests cannot be sent.</span>
          </div>
        )}

        {priorRequest && (
          <div className="crv-preview-note" role="status">
            <AlertTriangle size={15} />
            <span>
              <strong>Already requested:</strong> {priorRequest.contact_name} was sent a {priorRequest.channel.toUpperCase()} review request on {formatShortDate(priorRequest.sent_at)} ({priorRequest.status}).
            </span>
          </div>
        )}

        {!loading && !settings.review_url && (
          <div className="crv-preview-note">
            <AlertTriangle size={15} />
            <span>No Google review link is saved for this facility yet. Add your link in Google Reviews settings or paste it into the message below.</span>
          </div>
        )}

        <div className="crv-channel-switch" role="radiogroup" aria-label="Review request channel">
          <button
            type="button"
            className={`crv-channel-option ${channel === "sms" ? "active" : ""}`}
            aria-pressed={channel === "sms"}
            onClick={() => { setChannel("sms"); setManualEdit(false); setError(""); setSentNotice(""); }}
          >
            <MessageCircle size={15} />
            <span>
              <strong>SMS (Twilio)</strong>
              <small>{activeTarget?.phone || "Phone from thread"}</small>
            </span>
          </button>
          <button
            type="button"
            className={`crv-channel-option ${channel === "email" ? "active" : ""}`}
            aria-pressed={channel === "email"}
            onClick={() => { setChannel("email"); setManualEdit(false); setError(""); setSentNotice(""); }}
          >
            <Mail size={15} />
            <span>
              <strong>Email (Gmail)</strong>
              <small>{activeTarget?.email || "Email from contact"}</small>
            </span>
          </button>
        </div>

        {channelInfo && !channelInfo.ready && channelInfo.reason && (
          <p className="crv-muted">{channelInfo.reason}</p>
        )}

        {channel === "email" && (
          <label className="crv-reply-label">
            Email subject
            <input
              type="text"
              className="crv-input"
              maxLength={200}
              value={subject}
              onChange={e => { setSubject(e.target.value); setManualEdit(true); }}
              placeholder="How was your experience?"
            />
          </label>
        )}

        <label className="crv-reply-label">
          Message ({channel.toUpperCase()})
          <textarea
            value={message}
            maxLength={channel === "sms" ? 1600 : 4000}
            onChange={e => { setMessage(e.target.value); setManualEdit(true); }}
            placeholder="Write your review request…"
          />
        </label>

        <div className="crv-editor-actions">
          <button
            type="button"
            className="crv-button primary"
            disabled={!canSend}
            onClick={() => void handleSend()}
          >
            <Send size={14} />
            {sending ? "Sending…" : channel === "sms" ? "Send SMS review request" : "Send Email review request"}
          </button>
          <button type="button" className="crv-button quiet" disabled={sending} onClick={onClose}>
            {sentNotice ? "Done" : "Cancel"}
          </button>
        </div>
      </div>
    </div>
  );
}
