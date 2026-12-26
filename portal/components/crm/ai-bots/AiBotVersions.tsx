"use client";

import { visiblePoll } from '@/lib/visiblePoll';
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { GitCompare, Play, Rocket, Undo2 } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { TextArea } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { Table, Td, Th, Tr } from "@/components/ui/Table";
import { diffSettings } from "@/lib/crm/ai-bots/diff";
import type { BotSettings } from "@/lib/crm/ai-bots/settings";
import { api, botsPath, errorText, formatWhen, usd, type BotDetail, type EvalEstimate, type EvalRun, type ScenarioResult, type VersionSummary } from "./api";

/**
 * Versions: the publish steps for the draft (save, run the check, publish),
 * the check results side by side, and the version history with compare and
 * "make live" (rollback). Publishing needs a passing check of exactly the
 * saved settings, or a logged reason for skipping it.
 */

interface Props {
  detail: BotDetail;
  dirty: boolean;
  onChanged: () => Promise<unknown>;
  onStartDraft: (fromVersionId?: string) => Promise<void>;
}

const RUN_LABEL: Record<EvalRun["status"], string> = {
  queued: "Starting", running: "Running", passed: "Passed", failed: "Did not pass", stopped: "Stopped at the cost limit", error: "Could not finish",
};
const RUN_TONE: Record<EvalRun["status"], "neutral" | "info" | "success" | "danger" | "warning"> = {
  queued: "info", running: "info", passed: "success", failed: "danger", stopped: "warning", error: "warning",
};
const RESULT_LABEL: Record<ScenarioResult["status"], string> = { passed: "Passed", failed: "Failed", skipped: "Skipped", not_run: "Not run", error: "Error" };
const RESULT_TONE: Record<ScenarioResult["status"], "success" | "danger" | "neutral" | "warning"> = { passed: "success", failed: "danger", skipped: "neutral", not_run: "warning", error: "warning" };
const EFFORT_LABEL: Record<string, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Maximum" };
const POLL_MS = 3000;

export function AiBotVersions({ detail, dirty, onChanged, onStartDraft }: Props) {
  const draft = detail.draft;
  const [runs, setRuns] = useState<EvalRun[] | null>(null);
  const [runsError, setRunsError] = useState("");
  const [compareOn, setCompareOn] = useState(false);
  const [compareModel, setCompareModel] = useState("");
  const [compareEffort, setCompareEffort] = useState("low");
  const [compareThinking, setCompareThinking] = useState<"adaptive" | "off">("adaptive");
  const [estimate, setEstimate] = useState<EvalEstimate | null>(null);
  const [busy, setBusy] = useState<"" | "estimate" | "run" | "publish" | "live" | "move">("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  const [liveTarget, setLiveTarget] = useState<VersionSummary | null>(null);
  const [liveReason, setLiveReason] = useState("");
  const [compareIds, setCompareIds] = useState<[string, string] | null>(null);

  const loadRuns = useCallback(async () => {
    if (!draft) { setRuns([]); return []; }
    try {
      const data = await api<{ runs: EvalRun[] }>(`${botsPath(detail.bot.id, "/evals")}?version_id=${draft.id}`);
      setRuns(data.runs);
      setRunsError("");
      return data.runs;
    } catch (e) {
      setRunsError(errorText(e, "Checks could not be loaded."));
      return [];
    }
  }, [detail.bot.id, draft]);

  const latest = runs?.[0] ?? null;
  const active = latest?.status === "queued" || latest?.status === "running";

  useEffect(() => { void loadRuns(); }, [loadRuns]);
  useEffect(() => {
    if (!active) return;
    const timer = visiblePoll(() => { void loadRuns(); }, POLL_MS);
    return () => timer();
  }, [active, loadRuns]);

  // Default comparison model: the first active model that differs from the main one.
  const mainModel = draft?.settings.default_model ?? "";
  useEffect(() => {
    if (compareModel) return;
    const other = detail.models.find((m) => m.model_id !== mainModel) ?? detail.models[0];
    if (other) {
      setCompareModel(other.model_id);
      setCompareEffort(other.efforts.includes("low") ? "low" : other.efforts[0] ?? "low");
    }
  }, [compareModel, detail.models, mainModel]);

  const compareOption = detail.models.find((m) => m.model_id === compareModel);
  const thinkingOffAllowed = !!compareOption && compareOption.thinking_off_efforts.includes(compareEffort);
  const compare = compareOn && compareOption
    ? { model: compareModel, effort: compareEffort, thinking: thinkingOffAllowed ? compareThinking : "adaptive" as const }
    : null;
  useEffect(() => { setEstimate(null); }, [compareOn, compareModel, compareEffort, compareThinking, draft?.content_hash]);

  const hashMatches = !!latest && !!draft && latest.content_hash === draft.content_hash;
  const passedRun = latest && latest.status === "passed" && latest.gate_passed && hashMatches ? latest : null;
  const modelName = (id: string) => detail.models.find((m) => m.model_id === id)?.display_name ?? id;

  async function getEstimate() {
    if (!draft) return null;
    setBusy("estimate");
    setError("");
    try {
      const data = await api<{ estimate: EvalEstimate }>(botsPath(detail.bot.id, "/evals"), {
        method: "POST", body: { version_id: draft.id, request_key: crypto.randomUUID(), compare, estimate_only: true },
      });
      setEstimate(data.estimate);
      return data.estimate;
    } catch (e) {
      setError(errorText(e, "The cost could not be estimated."));
      return null;
    } finally {
      setBusy("");
    }
  }

  async function runCheck() {
    if (!draft) return;
    setBusy("run");
    setError("");
    setNotice("");
    try {
      await api(botsPath(detail.bot.id, "/evals"), { method: "POST", body: { version_id: draft.id, request_key: crypto.randomUUID(), compare } });
      await loadRuns();
    } catch (e) {
      setError(errorText(e, "The check could not start."));
    } finally {
      setBusy("");
    }
  }

  async function publish(body: Record<string, unknown>) {
    if (!draft) return;
    setBusy("publish");
    setError("");
    try {
      await api(botsPath(detail.bot.id, "/publish"), { method: "POST", body: { version_id: draft.id, ...body } });
      setOverrideOpen(false);
      setOverrideReason("");
      setNotice(`Version ${draft.version} is published and live. Conversations already open stay on the version they started with, unless you move them below.`);
      await onChanged();
    } catch (e) {
      setError(errorText(e, "The version was not published."));
    } finally {
      setBusy("");
    }
  }

  async function makeLive() {
    if (!liveTarget) return;
    setBusy("live");
    setError("");
    try {
      await api(botsPath(detail.bot.id, "/live"), { method: "POST", body: { action: "set_live", version_id: liveTarget.id, reason: liveReason.trim() } });
      setNotice(`Version ${liveTarget.version} is live again. New conversations use it now.`);
      setLiveTarget(null);
      setLiveReason("");
      await onChanged();
    } catch (e) {
      setError(errorText(e, "The live version was not changed."));
    } finally {
      setBusy("");
    }
  }

  async function moveOpen() {
    setBusy("move");
    setError("");
    try {
      const data = await api<{ moved: number }>(botsPath(detail.bot.id, "/live"), { method: "POST", body: { action: "move_open_conversations" } });
      setNotice(data.moved === 1 ? "1 open conversation now uses the live version." : `${data.moved} open conversations now use the live version.`);
      await onChanged();
    } catch (e) {
      setError(errorText(e, "Open conversations were not moved."));
    } finally {
      setBusy("");
    }
  }

  const liveVersion = detail.versions.find((v) => v.live);
  const openOnOld = detail.versions.filter((v) => !v.live && v.status === "published").reduce((sum, v) => sum + v.open_conversations, 0);

  return (
    <div className="aib-stack">
      {draft ? (
        <section className="aib-section" aria-labelledby="aib-publish-title">
          <header>
            <h3 id="aib-publish-title">Publish draft version {draft.version}</h3>
            <p>Before a version goes live, it must pass the check: {detail.checks.length} practice conversations with clear pass or fail rules. Nothing is sent to families.</p>
          </header>
          <ol className="aib-steps">
            <li className={!dirty ? "is-done" : ""}><strong>Save your changes</strong>{dirty ? "You have unsaved changes." : `Saved ${formatWhen(draft.updated_at)}.`}</li>
            <li className={passedRun ? "is-done" : ""}><strong>Run the check</strong>{passedRun ? "Passed for these exact settings." : latest && !hashMatches ? "The settings changed since the last check." : "Not passed yet."}</li>
            <li><strong>Publish</strong>It becomes the live version for new conversations.</li>
          </ol>

          <details>
            <summary className="aib-muted">What the check covers</summary>
            <ul>{detail.checks.map((c) => <li key={c.key}><strong>{c.title}:</strong> {c.expectation}</li>)}</ul>
          </details>

          {detail.can_edit ? (
            <div className="aib-fields">
              <label className="aib-radio"><input type="checkbox" checked={compareOn} onChange={(event) => setCompareOn(event.target.checked)} /> Also compare with another model, side by side</label>
              {compareOn ? (
                <div className="aib-grid">
                  <label className="ui-field"><span className="ui-label">Model to compare</span>
                    <select className="ui-input" value={compareModel} onChange={(event) => {
                      const next = detail.models.find((m) => m.model_id === event.target.value);
                      setCompareModel(event.target.value);
                      if (next && !next.efforts.includes(compareEffort)) setCompareEffort(next.efforts[0] ?? "low");
                    }}>
                      {detail.models.map((m) => <option key={m.model_id} value={m.model_id}>{m.display_name}</option>)}
                    </select>
                  </label>
                  <label className="ui-field"><span className="ui-label">Effort</span>
                    <select className="ui-input" value={compareEffort} onChange={(event) => setCompareEffort(event.target.value)}>
                      {(compareOption?.efforts ?? []).map((e) => <option key={e} value={e}>{EFFORT_LABEL[e] ?? e}</option>)}
                    </select>
                  </label>
                  <label className="ui-field"><span className="ui-label">Thinking</span>
                    <select className="ui-input" value={thinkingOffAllowed ? compareThinking : "adaptive"} disabled={!thinkingOffAllowed}
                      onChange={(event) => setCompareThinking(event.target.value as "adaptive" | "off")}>
                      <option value="adaptive">On (the model decides how much)</option>
                      <option value="off">Off</option>
                    </select>
                  </label>
                </div>
              ) : null}
              <p className="aib-muted">
                The check uses the draft&apos;s own model ({modelName(mainModel)}) to decide whether it can be published. A comparison only shows how another model would do. Each run is limited to {usd(detail.eval_cap_usd)}; it stops if that is reached.
              </p>
              {estimate ? (
                <p className={estimate.overCap ? "aib-warning" : "aib-notice"} role="status">
                  Estimated cost: {usd(estimate.totalUsd)} ({estimate.perArm.map((a) => `${a.label}: ${usd(a.usd)}`).join("; ")}).
                  {estimate.overCap ? ` That is above the ${usd(estimate.capUsd)} limit, so it cannot run. Remove the comparison, or ask the account owner.` : ""}
                </p>
              ) : null}
              <div className="aib-inline">
                <Button variant="secondary" size="sm" type="button" loading={busy === "estimate"} disabled={!!busy || active} onClick={() => void getEstimate()}>Estimate cost</Button>
                <Button size="sm" type="button" icon={<Play size={14} aria-hidden="true" />} loading={busy === "run"}
                  disabled={!!busy || active || dirty || estimate?.overCap === true} onClick={() => void runCheck()}>
                  {active ? "Check running…" : "Run the check"}
                </Button>
                {dirty ? <span className="aib-muted">Save your changes first.</span> : null}
              </div>
            </div>
          ) : null}

          {runsError ? <p className="ui-error" role="alert">{runsError}</p> : null}
          {latest ? <RunResults run={latest} stale={!hashMatches} modelName={modelName} /> : runs ? <p className="aib-muted">No check has run for this draft yet.</p> : null}

          {detail.can_edit ? (
            <div className="aib-inline">
              <Button type="button" icon={<Rocket size={14} aria-hidden="true" />} loading={busy === "publish" && !overrideOpen}
                disabled={!passedRun || dirty || !!busy} onClick={() => passedRun && void publish({ eval_run_id: passedRun.id })}>
                Publish version {draft.version}
              </Button>
              <Button variant="ghost" size="sm" type="button" disabled={dirty || !!busy || active} onClick={() => setOverrideOpen(true)}>Publish without a passing check…</Button>
            </div>
          ) : null}
        </section>
      ) : detail.can_edit ? (
        <section className="aib-section">
          <header><h3>No draft</h3><p>The live version cannot be changed. Start a new draft from it to make changes.</p></header>
          <div><Button size="sm" type="button" onClick={() => void onStartDraft()}>Start new draft</Button></div>
        </section>
      ) : null}

      {notice ? <p className="aib-success" role="status">{notice}</p> : null}
      {error ? <p className="ui-error" role="alert">{error}</p> : null}

      <section className="aib-section" aria-labelledby="aib-history-title">
        <header>
          <h3 id="aib-history-title">Version history</h3>
          <p>Published versions never change. To go back, make an earlier version live again: new conversations use it at once.</p>
        </header>
        <Table caption="Versions of this bot">
          <thead><tr><Th>Version</Th><Th>Status</Th><Th>Published</Th><Th>How it was approved</Th><Th align="right">Open conversations</Th><Th>Actions</Th></tr></thead>
          <tbody>
            {detail.versions.map((v) => (
              <Tr key={v.id}>
                <Td>Version {v.version}</Td>
                <Td>{v.live ? <Badge tone="success">Live</Badge> : v.status === "draft" ? <Badge tone="neutral">Draft</Badge> : <Badge tone="info">Published</Badge>}</Td>
                <Td>{v.published_at ? formatWhen(v.published_at) : "—"}</Td>
                <Td>{v.status === "draft" ? "—" : v.eval_run_id ? "Passed the check" : v.override_reason ? <span title={v.override_reason}>Skipped the check: “{v.override_reason}”</span> : "—"}</Td>
                <Td align="right">{v.open_conversations}</Td>
                <Td>
                  <div className="aib-inline">
                    {liveVersion && v.id !== liveVersion.id ? (
                      <Button variant="ghost" size="sm" type="button" icon={<GitCompare size={14} aria-hidden="true" />} onClick={() => setCompareIds([liveVersion.id, v.id])}>Compare with live</Button>
                    ) : null}
                    {detail.can_edit && v.status === "published" && !v.live ? (
                      <Button variant="secondary" size="sm" type="button" icon={<Undo2 size={14} aria-hidden="true" />} disabled={!!busy} onClick={() => setLiveTarget(v)}>Make live</Button>
                    ) : null}
                    {detail.can_edit && !draft && v.status === "published" ? (
                      <Button variant="ghost" size="sm" type="button" onClick={() => void onStartDraft(v.id)}>Start draft from this</Button>
                    ) : null}
                  </div>
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
        {detail.can_edit && liveVersion && openOnOld > 0 ? (
          <div className="aib-inline">
            <span className="aib-muted">{openOnOld} open conversation{openOnOld === 1 ? " is" : "s are"} still on an older version.</span>
            <Button variant="secondary" size="sm" type="button" loading={busy === "move"} disabled={!!busy} onClick={() => void moveOpen()}>Move them to version {liveVersion.version}</Button>
          </div>
        ) : null}
      </section>

      <Modal open={overrideOpen} onClose={() => busy !== "publish" && setOverrideOpen(false)} dismissible={busy !== "publish"}
        title={`Publish version ${draft?.version ?? ""} without a passing check?`}
        description="This is recorded with your name and reason. Use it only when you are sure, for example if the check cannot run right now."
        footer={<>
          <Button variant="ghost" type="button" onClick={() => setOverrideOpen(false)} disabled={busy === "publish"}>Cancel</Button>
          <Button variant="danger" type="button" loading={busy === "publish"} disabled={overrideReason.trim().length < 10}
            onClick={() => void publish({ override_reason: overrideReason.trim() })}>Publish anyway</Button>
        </>}>
        <TextArea label="Reason" helper="At least 10 characters." value={overrideReason} maxLength={500} rows={3} onChange={(event) => setOverrideReason(event.target.value)} />
      </Modal>

      <Modal open={!!liveTarget} onClose={() => busy !== "live" && setLiveTarget(null)} dismissible={busy !== "live"}
        title={`Make version ${liveTarget?.version ?? ""} live?`}
        description="New conversations will use it straight away. Conversations already open stay on their version unless you move them."
        footer={<>
          <Button variant="ghost" type="button" onClick={() => setLiveTarget(null)} disabled={busy === "live"}>Cancel</Button>
          <Button type="button" loading={busy === "live"} disabled={liveReason.trim().length < 3} onClick={() => void makeLive()}>Make live</Button>
        </>}>
        <TextArea label="Why?" helper="Recorded in the history. For example “Version 3 was booking the wrong sessions”." value={liveReason} maxLength={500} rows={3}
          onChange={(event) => setLiveReason(event.target.value)} />
      </Modal>

      <CompareModal detail={detail} ids={compareIds} onClose={() => setCompareIds(null)} />
    </div>
  );
}

function RunResults({ run, stale, modelName }: { run: EvalRun; stale: boolean; modelName: (id: string) => string }) {
  const scenarios = useMemo(() => {
    const order: string[] = [];
    const rows = new Map<string, ScenarioResult[]>();
    for (const r of run.results ?? []) {
      if (!rows.has(r.scenario)) { order.push(r.scenario); rows.set(r.scenario, []); }
      rows.get(r.scenario)![r.arm] = r;
    }
    return order.map((key) => ({ key, results: rows.get(key)! }));
  }, [run.results]);
  const totals = run.arms.map((_, arm) => (run.results ?? []).filter((r) => r.arm === arm).reduce(
    (t, r) => ({ cost: t.cost + r.costUsd, input: t.input + r.inputTokens, output: t.output + r.outputTokens, latency: t.latency + r.latencyMs, passed: t.passed + (r.status === "passed" ? 1 : 0), failed: t.failed + (r.status === "failed" ? 1 : 0) }),
    { cost: 0, input: 0, output: 0, latency: 0, passed: 0, failed: 0 },
  ));

  return (
    <div className="aib-stack">
      <div className="aib-inline">
        <Badge tone={RUN_TONE[run.status]}>{RUN_LABEL[run.status]}</Badge>
        <span className="aib-muted">Started {formatWhen(run.created_at)} · spent {usd(Number(run.spent_usd))} of {usd(Number(run.cap_usd))}</span>
      </div>
      {stale ? <p className="aib-warning">The draft changed after this check ran. Run it again before publishing.</p> : null}
      {run.error ? <p className="aib-warning">{run.error}</p> : null}
      {run.status === "stopped" ? <p className="aib-warning">The {usd(Number(run.cap_usd))} limit for this check was reached, so some conversations did not run. Remove the comparison or choose a cheaper setting.</p> : null}
      {scenarios.length ? (
        <Table caption="Check results, side by side" wrapClassName="aib-results">
          <thead>
            <tr>
              <Th>Conversation</Th>
              {run.arms.map((arm, i) => <Th key={i}>{arm.label}{arm.gate ? " (decides publishing)" : ""}<span className="aib-row-sub">{modelName(arm.model)} · {EFFORT_LABEL[arm.effort] ?? arm.effort} effort{arm.thinking === "off" ? " · thinking off" : ""}</span></Th>)}
            </tr>
          </thead>
          <tbody>
            {scenarios.map(({ key, results }) => (
              <Tr key={key}>
                <Td>{results.find(Boolean)?.title ?? key}</Td>
                {run.arms.map((_, i) => {
                  const r = results[i];
                  if (!r) return <Td key={i}><span className="aib-muted">Waiting</span></Td>;
                  const failed = r.checks.filter((c) => !c.ok);
                  return (
                    <Td key={i}>
                      <Badge tone={RESULT_TONE[r.status]}>{RESULT_LABEL[r.status]}</Badge>
                      {r.note ? <span className="aib-row-sub">{r.note}</span> : null}
                      {failed.length ? <ul>{failed.map((c, j) => <li key={j}>{c.label}{c.detail ? `: ${c.detail}` : ""}</li>)}</ul> : null}
                      <span className="aib-row-sub">{usd(r.costUsd)} · {r.calls} call{r.calls === 1 ? "" : "s"} · {(r.latencyMs / 1000).toFixed(1)}s</span>
                      {r.transcript.length ? (
                        <details>
                          <summary>Conversation</summary>
                          <div className="aib-transcript">
                            {r.transcript.map((line, j) => <Fragment key={j}><span><b>{line.author === "contact" ? "Parent" : "Bot"}:</b> {line.text}</span></Fragment>)}
                          </div>
                        </details>
                      ) : null}
                    </Td>
                  );
                })}
              </Tr>
            ))}
            <Tr>
              <Td><strong>Total</strong></Td>
              {totals.map((t, i) => (
                <Td key={i}>
                  <strong>{t.passed} passed, {t.failed} failed</strong>
                  <span className="aib-row-sub">{usd(t.cost)} · {t.input.toLocaleString()} in / {t.output.toLocaleString()} out tokens · {(t.latency / 1000).toFixed(1)}s</span>
                </Td>
              ))}
            </Tr>
          </tbody>
        </Table>
      ) : null}
    </div>
  );
}

function CompareModal({ detail, ids, onClose }: { detail: BotDetail; ids: [string, string] | null; onClose: () => void }) {
  const [settings, setSettings] = useState<Record<string, BotSettings>>({});
  const [error, setError] = useState("");

  useEffect(() => {
    if (!ids) return;
    setError("");
    const known: Record<string, BotSettings> = {};
    if (detail.draft) known[detail.draft.id] = detail.draft.settings;
    if (detail.live) known[detail.live.id] = detail.live.settings;
    const missing = ids.filter((id) => !known[id]);
    setSettings(known);
    let cancelled = false;
    void Promise.all(missing.map((id) => api<{ version: { id: string; settings: BotSettings } }>(botsPath(detail.bot.id, `/versions/${id}`))))
      .then((rows) => { if (!cancelled) setSettings((current) => ({ ...current, ...Object.fromEntries(rows.map((r) => [r.version.id, r.version.settings])) })); })
      .catch((e) => { if (!cancelled) setError(errorText(e, "The versions could not be loaded.")); });
    return () => { cancelled = true; };
  }, [detail, ids]);

  const [beforeId, afterId] = ids ?? ["", ""];
  const before = settings[beforeId];
  const after = settings[afterId];
  const changes = before && after ? diffSettings(before, after) : null;
  const label = (id: string) => {
    const v = detail.versions.find((x) => x.id === id);
    return v ? `version ${v.version}${v.live ? " (live)" : v.status === "draft" ? " (draft)" : ""}` : "version";
  };

  return (
    <Modal open={!!ids} onClose={onClose} size="lg" title={`Changes from ${label(beforeId)} to ${label(afterId)}`}
      footer={<Button variant="ghost" type="button" onClick={onClose}>Close</Button>}>
      {error ? <p className="ui-error" role="alert">{error}</p> : null}
      {!changes && !error ? <p className="aib-muted">Loading…</p> : null}
      {changes && changes.length === 0 ? <p className="aib-muted">These versions have the same settings.</p> : null}
      {changes && changes.length > 0 ? (
        <ul className="aib-diff">
          {changes.map((c, i) => (
            <li key={`${c.path}:${i}`}>
              <strong>{c.label}</strong>
              <span>Before: <del>{c.before}</del></span>
              <span>After: <ins>{c.after}</ins></span>
            </li>
          ))}
        </ul>
      ) : null}
    </Modal>
  );
}
