import { useState } from "react";
import "./_group.css";

// Extracted from portal/components/crm/CRMWorkspace.tsx: conversation rendering,
// composer and context. Network, authentication and writes are replaced by local
// fixture state. The original source and working application are not changed.
export function Current() {
  const [smsDraft, setSmsDraft] = useState("hi");
  const [contextOpen, setContextOpen] = useState(false);
  const [composer, setComposer] = useState<"sms" | "note">("sms");
  const thread = { parent: "Guardian verification required", phone: "+1 555-010-0142", athlete: "Athlete not yet verified", age: "", stage: "New inquiry", consent: false };
  return <main className="clubhouse-crm crm-extracted-current">
    <div className="crm-shell">
      <p className="crm-extract-caption">CURRENT · EXTRACTED FROM THE WORKING CRM · LOCAL FIXTURE ONLY</p>
      <div className="crm-heading"><div><span className="crm-eyebrow">Frisco Academy</span><h1>Conversations</h1><p>One accountable adult conversation, with the next action always visible.</p></div></div>
      <section className={`crm-card crm-inbox ${contextOpen ? "context-open" : ""}`} aria-label="Conversation inbox">
        <aside className="crm-queue" aria-label="Conversation queue">
          <input aria-label="Search conversations" className="crm-field crm-search" placeholder="Find a parent or athlete…" />
          <div className="crm-list">{["Avery Morgan", "Jordan Diaz", thread.parent].map((name, i) => <button key={name} className={`crm-thread-item ${i === 2 ? "active" : ""}`} onClick={() => setContextOpen(false)}>
            <div className="crm-thread-top"><strong>{name}</strong><span className="crm-pill soft">New inquiry</span></div>
            <p>{i === 2 ? "Staff-only CRM test. Please confirm receipt." : "Workflow paused"}</p>
            <div className="crm-thread-meta"><span>{i === 2 ? "Athlete not yet verified" : "Synthetic family"}</span><span>5:17 PM</span></div>
          </button>)}</div>
        </aside>
        <section className="crm-conversation" aria-label="Selected conversation">
          <div className="crm-convo-head"><div><h2>{thread.parent}</h2><span className="crm-thread-meta">{thread.phone} · {thread.athlete}, age {thread.age}</span></div><button className="crm-btn crm-context-toggle" onClick={() => setContextOpen(!contextOpen)}>Context</button><span className="crm-pill">{thread.stage}</span></div>
          <div className="crm-convo-body" aria-live="polite">
            <article className="crm-event"><div className="crm-bubble">Staff-only CRM test. Please confirm receipt.</div><div className="crm-event-info"><span>parent SMS</span><span>parent</span><span>received</span><span>Nov 28, 5:17 PM</span></div></article>
          </div>
          <div className="crm-compose">
            <div className="crm-compose-tabs" role="tablist" aria-label="Compose type"><button role="tab" aria-selected={composer === "sms"} className={composer === "sms" ? "selected" : ""} onClick={() => setComposer("sms")}>Parent SMS</button><button role="tab" aria-selected={composer === "note"} className={composer === "note" ? "selected" : ""} onClick={() => setComposer("note")}>Private staff note</button></div>
            <textarea aria-label={composer === "sms" ? "Parent SMS draft" : "Private note draft"} rows={3} className="crm-field" placeholder="Write a clear, helpful reply…" value={smsDraft} onChange={e => setSmsDraft(e.target.value)} />
            <div className="crm-compose-bottom"><span className="crm-label">{smsDraft.length} characters · retained in this browser tab</span><div className="crm-actions"><button className="crm-btn" onClick={() => {}}>Save draft</button><button className="crm-btn gold" disabled title="Consent required">Queue SMS</button></div></div>
            <p className="crm-label" style={{ color: "#e8ba75", marginBottom: 0 }}>Sending blocked: consent is not recorded.</p>
          </div>
        </section>
        <aside className="crm-context" aria-label="Conversation context">
          <button className="crm-btn crm-context-back" onClick={() => setContextOpen(false)}>Back to conversation</button>
          <div className="crm-context-block"><span className="crm-label">Accountability</span><strong>Unassigned</strong><p>No active hold · revision 1</p><div className="crm-actions" style={{ marginTop: 9 }}><button className="crm-btn">Take over</button><button className="crm-btn">Call</button></div></div>
          <div className="crm-context-block"><span className="crm-label">Family & athlete</span><strong>{thread.parent}</strong><p>{thread.athlete}<br />Guardian needs verification<br />Recipient timezone: Unresolved</p>
            <div style={{ display: "grid", gap: 7, marginTop: 9 }}>{["Verified parent name", "Athlete name", "Athlete age", "How was guardian identity verified?", "Recipient timezone"].map(p => <input className="crm-field" key={p} aria-label={p} placeholder={p} />)}<button className="crm-btn" disabled>Confirm verified guardian</button></div>
          </div>
          <div className="crm-context-block"><span className="crm-label">Channel permissions · inquiry only</span><strong>SMS: Missing · Voice: Missing</strong></div>
        </aside>
      </section>
    </div>
  </main>;
}
