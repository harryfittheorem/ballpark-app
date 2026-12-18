"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Save } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Input, TextArea } from "@/components/ui/Input";
import { Loader } from "@/components/ui/Loader";
import { Tabs, tabPanelProps } from "@/components/ui/Tabs";
import { canonicalJson, SETTING_LABELS } from "@/lib/crm/ai-bots/diff";
import { NEEDS_CALENDAR, NEEDS_SPEND_LIMIT, realTextsProblem, watchedCalendars } from "@/lib/crm/ai-bots/go-live";
import { botSettingsSchema, type BotSettings } from "@/lib/crm/ai-bots/settings";
import { api, botsPath, errorText, formatWhen, STATUS_LABEL, STATUS_TONE, type BotDetail, type BotStatus } from "./api";
import { ActionsPanel, BrainPanel, GuardrailsPanel, KnowledgePanel, PersonaPanel, type UpdateSettings } from "./AiBotSettingsPanels";
import { AiBotTestChat } from "./AiBotTestChat";
import { AiBotUsage } from "./AiBotUsage";
import { AiBotVersions } from "./AiBotVersions";

/**
 * One bot: settings tabs over a single editable draft, plus Test, Versions
 * and Usage. Published versions never change; edits always go to the draft.
 */

type TabId = "overview" | "brain" | "persona" | "knowledge" | "actions" | "guardrails" | "test" | "versions" | "usage";

const TABS: { value: TabId; label: string }[] = [
  { value: "overview", label: "Overview" },
  { value: "brain", label: "Brain" },
  { value: "persona", label: "Persona & rules" },
  { value: "knowledge", label: "Knowledge" },
  { value: "actions", label: "Actions" },
  { value: "guardrails", label: "Guardrails & hand-off" },
  { value: "test", label: "Test" },
  { value: "versions", label: "Versions" },
  { value: "usage", label: "Usage" },
];
const SETTINGS_TABS = new Set<TabId>(["brain", "persona", "knowledge", "actions", "guardrails"]);
const ID_BASE = "aib-editor";

/** Plain label for a validation issue's path, e.g. ["quiet_hours","start"]. */
function issueLabel(path: (string | number)[]): string {
  const keys = path.filter((p): p is string => typeof p === "string");
  for (let n = keys.length; n > 0; n -= 1) {
    const label = SETTING_LABELS[keys.slice(0, n).join(".")];
    if (label) return label;
  }
  return "A setting";
}

export function validateSettings(settings: BotSettings): string | null {
  const result = botSettingsSchema.safeParse(settings);
  if (result.success) return null;
  const issue = result.error.issues[0];
  return issue ? `${issueLabel(issue.path as (string | number)[])}: ${issue.message}` : "Some settings are not valid.";
}

export function AiBotEditor({ botId, onBack }: { botId: string; onBack: () => void }) {
  const [detail, setDetail] = useState<BotDetail | null>(null);
  const [loadError, setLoadError] = useState("");
  const [tab, setTab] = useState<TabId>("overview");
  const [settings, setSettings] = useState<BotSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [notice, setNotice] = useState("");
  const [leaving, setLeaving] = useState(false);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const data = await api<BotDetail>(botsPath(botId));
      setDetail(data);
      setSettings(structuredClone(data.draft?.settings ?? data.live?.settings ?? null));
      return data;
    } catch (e) {
      setLoadError(errorText(e, "This bot could not be loaded."));
      return null;
    }
  }, [botId]);

  useEffect(() => { void load(); }, [load]);

  const baseline = detail?.draft?.settings ?? detail?.live?.settings ?? null;
  const dirty = useMemo(() => !!settings && !!baseline && canonicalJson(settings) !== canonicalJson(baseline), [settings, baseline]);
  const readOnly = !detail?.can_edit || !detail?.draft;

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const update: UpdateSettings = useCallback((change) => {
    setNotice("");
    setSettings((current) => (current ? change(current) : current));
  }, []);

  const validation = settings && dirty ? validateSettings(settings) : null;

  async function save(): Promise<boolean> {
    if (!detail?.draft || !settings) return false;
    const problem = validateSettings(settings);
    if (problem) { setSaveError(problem); return false; }
    setSaving(true);
    setSaveError("");
    try {
      await api(botsPath(botId, "/draft"), { method: "PUT", body: { settings, expected_updated_at: detail.draft.updated_at } });
      await load();
      setNotice("Draft saved. Run the check in Versions before publishing.");
      return true;
    } catch (e) {
      setSaveError(errorText(e, "The draft was not saved."));
      return false;
    } finally {
      setSaving(false);
    }
  }

  function discard() {
    setSettings(structuredClone(baseline));
    setSaveError("");
  }

  async function startDraft(fromVersionId?: string) {
    setSaveError("");
    try {
      await api(botsPath(botId, "/draft"), { method: "POST", body: fromVersionId ? { from_version_id: fromVersionId } : {} });
      await load();
      setNotice("A new draft is ready. Changes you make now do not affect the live version until you publish.");
    } catch (e) {
      setSaveError(errorText(e, "The draft could not be started."));
    }
  }

  if (loadError && !detail) {
    return (
      <div className="aib-stack">
        <Button variant="ghost" size="sm" type="button" icon={<ArrowLeft size={14} aria-hidden="true" />} onClick={onBack}>All bots</Button>
        <div className="aib-warning" role="alert">{loadError} <Button variant="ghost" size="sm" type="button" onClick={() => void load()}>Try again</Button></div>
      </div>
    );
  }
  if (!detail || !settings) return <Loader label="Loading bot" />;

  const back = () => (dirty ? setLeaving(true) : onBack());
  const showingVersion = detail.draft ? `Draft (version ${detail.draft.version})` : detail.live ? `Live version ${detail.live.version}` : "";

  return (
    <div className="aib-stack">
      <div className="aib-head">
        <div>
          <Button variant="ghost" size="sm" type="button" className="aib-back" icon={<ArrowLeft size={14} aria-hidden="true" />} onClick={back}>All bots</Button>
          <h2>{detail.bot.name} <Badge tone={STATUS_TONE[detail.bot.status]}>{STATUS_LABEL[detail.bot.status]}</Badge></h2>
          <p>{detail.bot.description || "No description."} · {detail.location.name}</p>
        </div>
      </div>

      <Tabs items={TABS} value={tab} onChange={setTab} label="Bot sections" idBase={ID_BASE} className="aib-tabs" />

      <div {...tabPanelProps(ID_BASE, tab)} className="aib-stack">
        {SETTINGS_TABS.has(tab) ? (
          <>
            {!detail.can_edit ? <p className="aib-notice">Owners and location admins can make changes. You are seeing {showingVersion.toLowerCase()}.</p> : null}
            {detail.can_edit && !detail.draft ? (
              <div className="aib-notice aib-inline">
                <span>You are seeing the live version, which cannot be changed. Start a new draft to make changes.</span>
                <Button size="sm" type="button" onClick={() => void startDraft()}>Start new draft</Button>
              </div>
            ) : null}
          </>
        ) : null}

        {tab === "overview" ? <Overview detail={detail} onChanged={load} onTab={setTab} /> : null}
        {tab === "brain" ? <BrainPanel settings={settings} update={update} readOnly={readOnly} models={detail.models} /> : null}
        {tab === "persona" ? <PersonaPanel settings={settings} update={update} readOnly={readOnly} /> : null}
        {tab === "knowledge" ? <KnowledgePanel settings={settings} update={update} readOnly={readOnly} botId={botId} /> : null}
        {tab === "actions" ? <ActionsPanel settings={settings} update={update} readOnly={readOnly} botId={botId} /> : null}
        {tab === "guardrails" ? <GuardrailsPanel settings={settings} update={update} readOnly={readOnly} locationTimezone={detail.location.timezone} /> : null}
        {tab === "test" ? <AiBotTestChat key={`${detail.draft?.id ?? ""}:${detail.live?.id ?? ""}`} detail={detail} dirty={dirty} /> : null}
        {tab === "versions" ? <AiBotVersions detail={detail} dirty={dirty} onChanged={load} onStartDraft={startDraft} /> : null}
        {tab === "usage" ? <AiBotUsage botId={botId} /> : null}
      </div>

      {notice && !dirty ? <p className="aib-success" role="status">{notice}</p> : null}

      {dirty || saveError ? (
        <div className="aib-savebar" role="region" aria-label="Unsaved changes">
          <p>{saveError ? <span className="ui-error" role="alert">{saveError}</span> : validation ? <span className="ui-error">{validation}</span> : "You have unsaved changes to the draft."}</p>
          <div className="aib-inline">
            <Button variant="ghost" size="sm" type="button" onClick={discard} disabled={saving || !dirty}>Discard</Button>
            <Button size="sm" type="button" icon={<Save size={14} aria-hidden="true" />} loading={saving} disabled={!dirty || !!validation} onClick={() => void save()}>Save draft</Button>
          </div>
        </div>
      ) : null}

      <ConfirmDialog open={leaving} onClose={() => setLeaving(false)} onConfirm={() => { setLeaving(false); onBack(); }}
        title="Leave without saving?" description="Your unsaved changes to the draft will be lost." confirmLabel="Leave" tone="danger" />
    </div>
  );
}

function Overview({ detail, onChanged, onTab }: { detail: BotDetail; onChanged: () => Promise<unknown>; onTab: (tab: TabId) => void }) {
  const [name, setName] = useState(detail.bot.name);
  const [description, setDescription] = useState(detail.bot.description ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [archiveOpen, setArchiveOpen] = useState(false);
  const status = detail.bot.status;
  const live = detail.versions.find((v) => v.live);
  const openConversations = detail.versions.reduce((sum, v) => sum + v.open_conversations, 0);
  const changed = name.trim() !== detail.bot.name || description.trim() !== (detail.bot.description ?? "");

  async function patch(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      await api(botsPath(detail.bot.id), { method: "PATCH", body });
      await onChanged();
      return true;
    } catch (e) {
      setError(errorText(e, "The change was not saved."));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const setStatus = (next: BotStatus) => patch({ status: next });
  const needsCalendar = !!live && watchedCalendars(detail.live?.settings).length === 0;
  const needsLimit = !detail.go_live.has_spend_limit;
  const realOn = detail.bot.real_texts;
  const realProblem = realTextsProblem({ status, hasSpendLimit: detail.go_live.has_spend_limit, smsLive: detail.go_live.sms_live });

  return (
    <div className="aib-stack">
      <dl className="aib-facts">
        <div><dt>Status</dt><dd>{STATUS_LABEL[status]}</dd></div>
        <div><dt>Live version</dt><dd>{live ? `Version ${live.version}` : "Not published"}</dd></div>
        <div><dt>Draft</dt><dd>{detail.draft ? `Version ${detail.draft.version}, saved ${formatWhen(detail.draft.updated_at)}` : "None"}</dd></div>
        <div><dt>Open conversations</dt><dd>{openConversations}</dd></div>
      </dl>

      <p className="aib-notice">
        {status === "active" && realOn
          ? "This bot replies to real texts from enabled contacts at this location, through the location's own number. It never texts first."
          : "This bot does not reply to real texts until it is On and \"Reply to real texts\" is turned on below. Use the Test tab to try it."}
        {!live ? " Publish version 1 from the Versions tab before turning it on." : ""}
      </p>

      {detail.can_edit ? (
        <section className="aib-section" aria-labelledby="aib-ov-details">
          <header><h3 id="aib-ov-details">Name and description</h3><p>Staff see these. Parents do not.</p></header>
          <div className="aib-fields">
            <Input label="Name" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
            <TextArea label="What is it for?" optional value={description} maxLength={500} rows={2} onChange={(event) => setDescription(event.target.value)} />
            <div className="aib-inline">
              <Button size="sm" type="button" loading={busy} disabled={!changed || !name.trim()} onClick={() => void patch({ name: name.trim(), description: description.trim() || null })}>Save details</Button>
            </div>
          </div>
        </section>
      ) : null}

      {detail.can_edit ? (
        <section className="aib-section" aria-labelledby="aib-ov-status">
          <header>
            <h3 id="aib-ov-status">On or off</h3>
            <p>When a bot is paused, it stops replying and staff handle messages as usual. Archived bots are hidden from use. Only one bot can be on at a location.</p>
          </header>
          <div className="aib-inline">
            {status !== "active" && status !== "archived" ? (
              <Button size="sm" type="button" disabled={busy || !live || needsCalendar || needsLimit} onClick={() => void setStatus("active")}>Turn on</Button>
            ) : null}
            {status === "active" ? <Button size="sm" variant="secondary" type="button" disabled={busy} onClick={() => void setStatus("paused")}>Pause</Button> : null}
            {status !== "archived" ? <Button size="sm" variant="ghost" type="button" disabled={busy} onClick={() => setArchiveOpen(true)}>Archive</Button> : null}
            {status === "archived" ? <Button size="sm" variant="secondary" type="button" disabled={busy} onClick={() => void setStatus(live ? "paused" : "draft")}>Restore</Button> : null}
            {!live && status !== "archived" ? <span className="aib-muted">Publish a version first. <button type="button" className="aib-row-button" onClick={() => onTab("versions")}>Go to Versions</button></span> : null}
            {needsCalendar && status !== "active" && status !== "archived" ? <span className="aib-muted">{NEEDS_CALENDAR} <button type="button" className="aib-row-button" onClick={() => onTab("actions")}>Go to Actions</button></span> : null}
            {needsLimit && status !== "active" && status !== "archived" ? <span className="aib-muted">{NEEDS_SPEND_LIMIT} <button type="button" className="aib-row-button" onClick={() => onTab("usage")}>Go to Usage</button></span> : null}
          </div>
        </section>
      ) : null}

      {detail.can_edit && status !== "archived" ? (
        <section className="aib-section" aria-labelledby="aib-ov-real">
          <header>
            <h3 id="aib-ov-real">Reply to real texts</h3>
            <p>
              When this is on, the bot answers texts from contacts your team has enabled, through this location&apos;s own number.
              It never texts first, only replies within 24 hours of a parent&apos;s text, and steps back when a team member replies.
              On real texts it cannot look up open times or book: it hands booking requests to your team. Pausing the bot turns this off.
            </p>
          </header>
          <div className="aib-inline">
            {realOn
              ? <Button size="sm" variant="secondary" type="button" disabled={busy} onClick={() => void patch({ real_texts: false })}>Stop replying to real texts</Button>
              : <Button size="sm" type="button" disabled={busy || !!realProblem} onClick={() => void patch({ real_texts: true })}>Reply to real texts</Button>}
            <span className="aib-muted">{realOn ? "On" : realProblem ?? "Off"}</span>
            {!realOn && realProblem === NEEDS_SPEND_LIMIT ? <button type="button" className="aib-row-button" onClick={() => onTab("usage")}>Go to Usage</button> : null}
          </div>
        </section>
      ) : null}

      {error ? <p className="ui-error" role="alert">{error}</p> : null}

      <ConfirmDialog open={archiveOpen} onClose={() => setArchiveOpen(false)} loading={busy} tone="danger" confirmLabel="Archive"
        title="Archive this bot?" description="It stops replying and is hidden from use. You can restore it later; its versions are kept."
        onConfirm={async () => { if (await setStatus("archived")) setArchiveOpen(false); }} />
    </div>
  );
}
