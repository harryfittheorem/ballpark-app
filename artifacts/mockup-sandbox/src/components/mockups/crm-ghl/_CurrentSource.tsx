import { useState, type ReactNode, type HTMLAttributes } from "react";
import "./_current.css";

// Source extraction: CRMWorkspace.tsx pipeline/workflows branches and
// Card.tsx wrapper. Authentication, RPCs and fixtures are local stubs only.
// No application imports or live endpoints are used by these comparisons.
const STAGES = ["New inquiry", "In follow-up", "Evaluation booked"];
const PADDING = { none: "", sm: "p-4", md: "p-6", lg: "p-8" } as const;
function Card({ children, className = "", padding = "md", ...rest }: HTMLAttributes<HTMLDivElement> & { children: ReactNode; padding?: keyof typeof PADDING }) {
  return <div {...rest} className={["relative rounded-3xl border border-border-gold bg-darker shadow-card", PADDING[padding], className].filter(Boolean).join(" ")}>{children}</div>;
}
const fixtures = [
  { id: "avery", parent: "Avery Morgan", athlete: "Eli", age: 10, stage: "New inquiry", owner: null, booking: null, callback: null, nurture: { status: "paused" } },
  { id: "jordan", parent: "Jordan Diaz", athlete: "Sam", age: 10, stage: "New inquiry", owner: null, booking: null, callback: null, nurture: { status: "paused" } },
  { id: "test", parent: "Staff SMS test", athlete: "Athlete not yet verified", age: 0, stage: "In follow-up", owner: null, booking: null, callback: null, nurture: { status: "paused" } },
];
export function CurrentSource({ view }: { view: "pipeline" | "workflows" }) {
  const [workflowText, setWorkflowText] = useState("Thanks for reaching out. Would you like help finding an evaluation time?");
  const [delay, setDelay] = useState("15");
  const [authority, setAuthority] = useState("draft");
  const [workflowEnabled, setWorkflowEnabled] = useState(false);
  const [workflowPreview, setWorkflowPreview] = useState(false);
  const [notice, setNotice] = useState("");
  const heading = (title: string, subtitle: string) => <div className="crm-heading"><div><span className="crm-eyebrow">Frisco Academy · synthetic staging</span><h1>{title}</h1><p>{subtitle}</p></div></div>;
  return <main className="crm-ghl-current"><div className="crm-shell">
    <p className="source-caption">CURRENT · EXTRACTED SOURCE · SAMPLE RECORDS · NO LIVE ACTIONS</p>
    {notice && <p className="source-notice" role="status">{notice}</p>}
    {view === "pipeline" && <>
      {heading("Evaluation pipeline", "Move the work forward by opening the conversation. Stage labels reflect persisted thread state.")}
      <div className="crm-pipeline">{STAGES.map((stage) => {
        const items = fixtures.filter((item) => item.stage === stage);
        return <section className="crm-card crm-stage" key={stage}><div className="crm-stage-title"><h2>{stage}</h2><span className="crm-pill soft">{items.length}</span></div>
          {items.length ? items.map((item) => <Card key={item.id} className="crm-deal" padding="sm"><strong>{item.athlete}</strong><p>{item.parent} · age {item.age}</p><div className="crm-thread-meta"><span>{item.owner || "Unassigned"}</span><span>{item.nurture.status}</span></div><button className="crm-btn" style={{ width: "100%", marginTop: 10 }} onClick={() => setNotice(`Preview only: would open ${item.parent}'s conversation.`)}>Open conversation</button></Card>) : <div className="crm-empty">No conversations in this stage.</div>}
        </section>;
      })}</div>
    </>}
    {view === "workflows" && <>
      {heading("Inquiry follow-up", "A versioned, explainable journey. Draft authority never sends or books on its own.")}
      <div className="crm-workflow-grid">
        <Card className="crm-workflow-body">
          <div className="crm-section-head"><div><span className="crm-eyebrow">Location workflow · v1</span><h2 style={{ margin: "4px 0 0", font: "500 24px var(--font-display),Oswald,sans-serif" }}>New inquiry → evaluation</h2></div><span className={`crm-pill ${workflowEnabled ? "" : "soft"}`}>{workflowEnabled ? "Enabled" : "Paused"}</span></div>
          <div className="crm-flowline"><span className="crm-flow-icon">01</span><div><strong>New inquiry arrives</strong><p>Starts the staff follow-up journey for this location and family conversation.</p></div></div>
          <div className="crm-flowline"><span className="crm-flow-icon">02</span><div><strong>Wait {delay} minutes</strong><p>Uses location time zone: America/Chicago. Eligibility is checked again at action time.</p></div></div>
          <div className="crm-flowline"><span className="crm-flow-icon">03</span><div><strong>Prepare a parent response</strong><p>{workflowText || "No wording configured."}</p></div></div>
          <div className="crm-flowline"><span className="crm-flow-icon">04</span><div><strong>Stop on reply, hold or confirmed booking</strong><p>Consent, active holds, booking and available connection are checked before any outward action.</p></div></div>
          <div className="crm-actions"><button className={`crm-btn ${workflowEnabled ? "warn" : "gold"}`} onClick={() => { setWorkflowEnabled(!workflowEnabled); setNotice("Preview-only workflow state changed. No live automation changed."); }}>{workflowEnabled ? "Pause workflow" : "Enable workflow"}</button><button className="crm-btn" onClick={() => setNotice("Source action stubbed: no due checks or provider calls executed.")}>Run due checks</button><button className="crm-btn" onClick={() => setWorkflowPreview(!workflowPreview)}>{workflowPreview ? "Hide eligibility preview" : "Preview eligibility"}</button></div>
          {workflowPreview && <div className="crm-history"><span className="crm-label">Eligibility preview · read only</span>{fixtures.map(item => <div className="crm-history-item" key={item.id}><span>{item.parent} · {item.athlete}</span><span>Workflow paused · sample eligibility only</span></div>)}</div>}
        </Card>
        <Card className="crm-workflow-body">
          <div className="crm-section-head"><div><span className="crm-eyebrow">Working copy</span><h2 style={{ margin: "4px 0 0", font: "500 24px var(--font-display),Oswald,sans-serif" }}>Wording & authority</h2></div></div>
          <div style={{ display: "grid", gap: 14 }}>
            <label className="source-field">Parent-facing wording<textarea aria-label="Workflow parent-facing wording" rows={5} value={workflowText} onChange={e => setWorkflowText(e.target.value)} /></label>
            <label className="source-field">Delay before follow-up (minutes)<input aria-label="Delay in minutes" type="number" min={0} value={delay} onChange={e => setDelay(e.target.value)} /></label>
            <label className="source-field">Action authority<select aria-label="Workflow authority" value={authority} onChange={e => setAuthority(e.target.value)}><option value="draft">Draft · staff reviews each action</option><option value="delegated">Delegated · within approved policy</option></select></label>
            <p className="crm-label">Workflow edits are persisted as a new version. Delegated authority does not override consent, human holds, booking state, recipient verification or location connection.</p>
            <button className="crm-btn gold" disabled={!workflowText.trim() || !Number.isFinite(Number(delay))} onClick={() => setNotice("Saved in this preview only. The working CRM was not changed.")}>Save new version</button>
          </div>
        </Card>
        <Card className="crm-workflow-body" style={{ gridColumn: "1 / -1" }}>
          <div className="crm-section-head"><div><span className="crm-eyebrow">Staff only · no parent outreach</span><h2>Internal reevaluations</h2></div><button className="crm-btn" onClick={() => setNotice("Source action stubbed: no visit, payment or task records accessed.")}>Check visit and payment dates</button></div>
          <p className="crm-label">Upcoming visit plus next payment within ten days. Repeat internally until completed; never sends or charges.</p>
          <div className="crm-empty">No qualifying internal tasks.</div>
        </Card>
      </div>
    </>}
  </div></main>;
}
