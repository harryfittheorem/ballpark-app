"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { FieldWrapper } from "@/components/ui/Input";
import { Loader } from "@/components/ui/Loader";
import { Table, Td, Th, Tr } from "@/components/ui/Table";
import { api, botsPath, errorText, formatWhen, usd } from "./api";
import { NumberField, SelectField } from "./AiBotFields";

/**
 * Daily and monthly spending limits for this bot and for the whole account.
 * Limits are checked on the server before every AI call; this panel only
 * shows and changes them.
 */

type Scope = "bot" | "account";
type Period = "day" | "month";
type OnLimit = "pause_handoff" | "alert_only";

interface Limit { scope: Scope; period: Period; limit_usd: number; on_limit: OnLimit; warn_percent: number; timezone: string; period_start: string; spent_usd: number; in_flight_usd: number }
interface Alert { kind: "warning" | "over_cap" | "blocked"; scope: Scope; period: Period; period_start: string; limit_usd: number; spent_usd: number; created_at: string }
interface LimitsResponse extends Record<string, unknown> {
  can_edit_bot: boolean;
  can_edit_account: boolean;
  timezone: string;
  limits: Limit[];
  alerts: Alert[];
}

const SLOTS: { scope: Scope; period: Period; label: string }[] = [
  { scope: "bot", period: "day", label: "This bot, per day" },
  { scope: "bot", period: "month", label: "This bot, per month" },
  { scope: "account", period: "day", label: "Whole account, per day" },
  { scope: "account", period: "month", label: "Whole account, per month" },
];

/** Suggestions only: they fill in the form and are never saved without a click on Save. */
const SUGGESTED: Record<Period, number> = { day: 5, month: 50 };

const ON_LIMIT_LABEL: Record<OnLimit, string> = {
  pause_handoff: "Stop AI replies and hand chats to a person",
  alert_only: "Keep replying, just alert",
};

const ALERT_LABEL: Record<Alert["kind"], string> = {
  warning: "Nearly at the limit",
  over_cap: "Over the limit (alert only)",
  blocked: "Limit reached: AI replies stopped",
};

const periodName = (period: Period) => (period === "day" ? "today" : "this month");

function slotLabel(scope: Scope, period: Period) {
  return SLOTS.find((s) => s.scope === scope && s.period === period)?.label ?? `${scope} ${period}`;
}

interface Draft { scope: Scope; period: Period; text: string; on_limit: OnLimit; warn_percent: number }

export function AiBotSpendLimits({ botId }: { botId: string }) {
  const [data, setData] = useState<LimitsResponse | null>(null);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const inputId = useId();

  const load = useCallback(async () => {
    setError("");
    try {
      setData(await api<LimitsResponse>(botsPath(botId, "/spend-limits")));
    } catch (e) {
      setError(errorText(e, "Spending limits could not be loaded."));
    }
  }, [botId]);

  useEffect(() => { void load(); }, [load]);

  const find = (scope: Scope, period: Period) => data?.limits.find((l) => l.scope === scope && l.period === period);
  const canEdit = (scope: Scope) => (scope === "bot" ? !!data?.can_edit_bot : !!data?.can_edit_account);

  const save = async (body: { scope: Scope; period: Period; limit_usd: number | null; on_limit: OnLimit; warn_percent: number }[]) => {
    setSaving(true);
    setSaveError("");
    try {
      for (const item of body) await api(botsPath(botId, "/spend-limits"), { method: "PUT", body: item });
      setDraft(null);
      await load();
    } catch (e) {
      setSaveError(errorText(e, "The limit was not saved."));
    } finally {
      setSaving(false);
    }
  };

  const draftAmount = draft ? Number(draft.text) : NaN;
  const draftValid = !!draft && draft.text.trim() !== "" && Number.isFinite(draftAmount) && draftAmount > 0 && draftAmount <= 100_000
    && Math.abs(Math.round(draftAmount * 100) - draftAmount * 100) < 1e-6;

  if (!data) {
    return (
      <section className="aib-section" aria-label="Spending limits">
        {error ? <p className="aib-warning" role="alert">{error} <Button variant="ghost" size="sm" type="button" onClick={() => void load()}>Try again</Button></p> : <Loader label="Loading spending limits" />}
      </section>
    );
  }

  const noLimit = data.limits.length === 0;
  const startEdit = (scope: Scope, period: Period, suggested?: number) => {
    const current = find(scope, period);
    setSaveError("");
    const amount = suggested ?? current?.limit_usd;
    setDraft({ scope, period, text: amount !== undefined ? String(amount) : "", on_limit: current?.on_limit ?? "pause_handoff", warn_percent: current?.warn_percent ?? 80 });
  };

  return (
    <section className="aib-section" aria-label="Spending limits">
      <header>
        <h3>Spending limits</h3>
        <p>Checked before every AI call. Bot limits count replies and test chats but not checks, so a check can never stop replies to parents; account limits count everything. A warning is recorded at the percentage you choose. Days and months follow the time zone shown.</p>
      </header>
      {noLimit ? (
        <div className="aib-warning" role="status">
          No spending limit applies to this bot, so its AI costs are not capped.
          {data.can_edit_bot ? (
            <span className="aib-inline">
              <span>Suggested:</span>
              {(["day", "month"] as const).map((period) => (
                <Button key={period} size="sm" variant="secondary" type="button" disabled={saving}
                  onClick={() => startEdit("bot", period, SUGGESTED[period])}>
                  Fill in ${SUGGESTED[period]} a {period}
                </Button>
              ))}
            </span>
          ) : null}
        </div>
      ) : null}
      <Table caption="Limits">
        <thead><tr><Th>Limit</Th><Th align="right">Spent</Th><Th align="right">Limit</Th><Th>When reached</Th><Th align="right"><span className="aib-sr-only">Actions</span></Th></tr></thead>
        <tbody>
          {SLOTS.map((slot) => {
            const limit = find(slot.scope, slot.period);
            const used = limit ? limit.spent_usd + limit.in_flight_usd : 0;
            const ratio = limit && limit.limit_usd > 0 ? used / limit.limit_usd : 0;
            const tone = !limit ? null : ratio >= 1 ? "danger" : ratio * 100 >= limit.warn_percent ? "warning" : "success";
            return (
              <Tr key={`${slot.scope}-${slot.period}`}>
                <Td>
                  {slot.label}
                  {limit ? <span className="aib-row-sub">{periodName(slot.period)} in {limit.timezone}; warns at {limit.warn_percent}%</span> : null}
                </Td>
                <Td align="right">
                  {limit ? (
                    <>
                      {usd(limit.spent_usd)}{" "}
                      {tone ? <Badge tone={tone}>{Math.min(999, Math.round(ratio * 100))}%</Badge> : null}
                      {limit.in_flight_usd > 0 ? <span className="aib-row-sub">plus {usd(limit.in_flight_usd)} held for calls in progress</span> : null}
                    </>
                  ) : "—"}
                </Td>
                <Td align="right">{limit ? usd(limit.limit_usd) : <span className="aib-muted">No limit</span>}</Td>
                <Td>{limit ? ON_LIMIT_LABEL[limit.on_limit] : ""}</Td>
                <Td align="right">
                  {canEdit(slot.scope) ? (
                    <Button size="sm" variant="ghost" type="button" onClick={() => startEdit(slot.scope, slot.period)} aria-label={`${limit ? "Change" : "Set"} ${slot.label.toLowerCase()}`}>
                      {limit ? "Change" : "Set"}
                    </Button>
                  ) : slot.scope === "account" ? <span className="aib-muted">Owner only</span> : null}
                </Td>
              </Tr>
            );
          })}
        </tbody>
      </Table>
      {draft ? (
        <div className="aib-knowledge" role="group" aria-label={`Edit ${slotLabel(draft.scope, draft.period).toLowerCase()}`}>
          <strong>{slotLabel(draft.scope, draft.period)}</strong>
          {draft.scope === "account" ? <p className="aib-muted">Covers every bot at every location.</p> : null}
          <div className="aib-grid">
            <FieldWrapper id={inputId} label="Limit in dollars" error={draft.text.trim() !== "" && !draftValid ? "Enter dollars and cents above $0, up to $100,000." : undefined}>
              <input id={inputId} className="ui-input" type="number" inputMode="decimal" min={0.01} max={100000} step={0.01} value={draft.text}
                onChange={(event) => setDraft({ ...draft, text: event.target.value })} />
            </FieldWrapper>
            <SelectField label="When the limit is reached" value={draft.on_limit}
              helper={draft.on_limit === "pause_handoff" ? "The bot stops calling the AI and each new message goes to your team. Those chats go back to the bot when the next day or month begins, unless someone on your team has replied." : "Calls carry on past the limit. Use this only if someone watches the alerts."}
              onChange={(value) => setDraft({ ...draft, on_limit: value as OnLimit })}>
              <option value="pause_handoff">{ON_LIMIT_LABEL.pause_handoff}</option>
              <option value="alert_only">{ON_LIMIT_LABEL.alert_only}</option>
            </SelectField>
            <NumberField label="Warn at" suffix="% of the limit" min={50} max={95} value={draft.warn_percent}
              onChange={(n) => setDraft({ ...draft, warn_percent: n })} />
          </div>
          {saveError ? <p className="aib-warning" role="alert">{saveError}</p> : null}
          <div className="aib-inline">
            <Button size="sm" type="button" disabled={!draftValid || saving}
              onClick={() => void save([{ scope: draft.scope, period: draft.period, limit_usd: Math.round(draftAmount * 100) / 100, on_limit: draft.on_limit, warn_percent: draft.warn_percent }])}>
              {saving ? "Saving…" : "Save limit"}
            </Button>
            {find(draft.scope, draft.period) ? (
              <Button size="sm" variant="ghost" type="button" disabled={saving}
                onClick={() => void save([{ scope: draft.scope, period: draft.period, limit_usd: null, on_limit: draft.on_limit, warn_percent: draft.warn_percent }])}>
                Remove limit
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" type="button" disabled={saving} onClick={() => setDraft(null)}>Cancel</Button>
          </div>
        </div>
      ) : null}
      {!draft && saveError ? <p className="aib-warning" role="alert">{saveError}</p> : null}
      {data.alerts.length ? (
        <Table caption="Recent alerts (last 31 days)">
          <thead><tr><Th>When</Th><Th>Alert</Th><Th>Limit</Th><Th align="right">Spent at the time</Th></tr></thead>
          <tbody>
            {data.alerts.map((a, i) => (
              <Tr key={`${a.created_at}-${a.kind}-${i}`}>
                <Td>{formatWhen(a.created_at, data.timezone)}</Td>
                <Td><Badge tone={a.kind === "warning" ? "warning" : "danger"}>{ALERT_LABEL[a.kind]}</Badge></Td>
                <Td>{slotLabel(a.scope, a.period)} ({usd(a.limit_usd)})</Td>
                <Td align="right">{usd(a.spent_usd)}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      ) : <p className="aib-muted">No spending alerts in the last 31 days.</p>}
    </section>
  );
}
