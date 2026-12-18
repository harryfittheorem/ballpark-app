'use client';

import { Fragment, useEffect, useRef, useId, useState, type ReactNode } from 'react';
import { AlertTriangle, ArrowUpRight, Check, Clock, CornerDownLeft, ListChecks, Sparkles, ThumbsDown, ThumbsUp, X } from 'lucide-react';
import { Spinner } from '@/components/ui/Loader';

/** A change the assistant ran through the MCP engine, with its real ledger status. */
export type ActionStatus = 'succeeded' | 'failed' | 'blocked' | 'queued' | 'needs_reconciliation' | 'cancelled' | 'running' | 'refused';
export interface ExecutedAction { tool: string; title: string; operationId: string | null; status: ActionStatus; error: string | null }
export interface AskNeed { key: string; label: string; kind: 'text' | 'choice' | 'date' | 'time'; options?: string[]; optional?: boolean }
export interface AskAnswer {
  interactionId: string | null;
  answer: string;
  links: { label: string; href: string }[];
  actions?: ExecutedAction[];
  confident: boolean;
  needs?: AskNeed[];
}
export interface AskTurnState { question: string; status: 'loading' | 'done' | 'error'; result?: AskAnswer; error?: string }


/** Minimal, safe formatting: paragraphs, "- " bullets and **bold**. No HTML is injected. */
function Formatted({ text }: { text: string }) {
  text = text.replace(/```(?:json)?\s*[\[{][\s\S]*?```/gi, '').trim();
  if (!text || /^[{[]\s*(?:["{\]]|$)/.test(text)) text = 'No plain-language answer was returned. Check the action status before retrying.';
  const inline = (line: string): ReactNode[] => line.split(/(\*\*[^*]+\*\*)/g).map((part, index) =>
    part.startsWith('**') && part.endsWith('**') ? <strong key={index}>{part.slice(2, -2)}</strong> : <Fragment key={index}>{part}</Fragment>);
  const blocks: ReactNode[] = [];
  let bullets: string[] = [];
  const flush = () => { if (bullets.length) { blocks.push(<ul key={`u${blocks.length}`}>{bullets.map((item, i) => <li key={i}>{inline(item)}</li>)}</ul>); bullets = []; } };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const bullet = line.match(/^[-*•]\s+(.*)$/);
    if (bullet) { bullets.push(bullet[1]); continue; }
    flush();
    if (line) blocks.push(<p key={`p${blocks.length}`}>{inline(line.replace(/^#+\s*/, ''))}</p>);
  }
  flush();
  return <div className="gx-ai-text">{blocks}</div>;
}

const STATUS_LABEL: Record<ActionStatus, string> = {
  succeeded: 'Done', failed: 'Failed', blocked: 'Blocked', queued: 'Waiting', needs_reconciliation: 'Uncertain — check the record',
  cancelled: 'Cancelled', running: 'Still running', refused: 'Not run',
};
const statusTone = (status: ActionStatus) => status === 'succeeded' ? 'ok' : status === 'queued' || status === 'running' ? 'wait' : 'bad';

/** Changes the assistant ran this turn, each with the status recorded in the operation ledger. */
function ExecutedActions({ actions }: { actions: ExecutedAction[] }) {
  return (
    <ul className="gx-ai-actions" aria-label="Changes made">
      {actions.map((action, index) => {
        const tone = statusTone(action.status);
        const Icon = tone === 'ok' ? Check : tone === 'wait' ? Clock : action.status === 'refused' ? X : AlertTriangle;
        return (
          <li key={`${action.operationId ?? action.tool}-${index}`} className={`gx-ai-action is-${tone}`}>
            <span className="gx-ai-action-status"><Icon size={12} aria-hidden="true" />{STATUS_LABEL[action.status] ?? action.status}</span>
            <span className="gx-ai-action-title">{action.title}</span>
            {action.error && action.status !== 'succeeded' && <span className="gx-ai-action-error">{action.error}</span>}
          </li>
        );
      })}
    </ul>
  );
}

const formatDate = (value: string) => {
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? value : `${date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })} (${value})`;
};
const formatTime = (value: string) => {
  const [h, m] = value.split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'} (${value})` : value;
};

/** Lets the person answer the assistant's questions in one go; the answers become the next message. */
function NeedsForm({ needs, active, onReply }: { needs: AskNeed[]; active: boolean; onReply: (text: string) => void }) {
  const prefix = useId();
  const [values, setValues] = useState<Record<string, string>>({});
  const [sent, setSent] = useState(false);
  const set = (key: string, value: string) => setValues(current => ({ ...current, [key]: value }));
  const missing = needs.filter(need => !need.optional && !values[need.key]?.trim());
  const locked = sent || !active;
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (locked || missing.length) return;
    const lines = needs.filter(need => values[need.key]?.trim()).map(need => {
      const value = values[need.key].trim();
      return `${need.label.replace(/[?:]\s*$/, '')}: ${need.kind === 'date' ? formatDate(value) : need.kind === 'time' ? formatTime(value) : value}`;
    });
    setSent(true);
    onReply(lines.join('\n'));
  };
  return (
    <form className={`gx-ai-needs${locked ? ' is-locked' : ''}`} onSubmit={submit} aria-label="Details the assistant needs">
      <p className="gx-eyebrow"><ListChecks size={10} aria-hidden="true" /> {sent ? 'Answers sent' : active ? 'Fill in to continue' : 'Earlier questions'}</p>
      {needs.map(need => (
        <div key={need.key} className="gx-ai-need">
          <label htmlFor={`${prefix}-${need.key}`}>{need.label}{need.optional && <small> optional</small>}</label>
          {need.kind === 'choice' && need.options?.length ? (
            <div className="gx-ai-need-options" role="radiogroup" aria-label={need.label}>
              {need.options.map(option => (
                <button key={option} type="button" role="radio" aria-checked={values[need.key] === option} disabled={locked}
                  className={values[need.key] === option ? 'is-selected' : undefined} onClick={() => set(need.key, option)}>{option}</button>
              ))}
              <input id={`${prefix}-${need.key}`} type="text" disabled={locked} placeholder="Or type…" maxLength={200}
                value={need.options.includes(values[need.key] ?? '') ? '' : values[need.key] ?? ''} onChange={event => set(need.key, event.target.value)} />
            </div>
          ) : (
            <input id={`${prefix}-${need.key}`} type={need.kind === 'date' ? 'date' : need.kind === 'time' ? 'time' : 'text'} disabled={locked} maxLength={300}
              value={values[need.key] ?? ''} onChange={event => set(need.key, event.target.value)} />
          )}
        </div>
      ))}
      {!locked && (
        <div className="gx-ai-needs-actions">
          <button type="submit" className="gx-ai-confirm" disabled={missing.length > 0}><CornerDownLeft size={13} aria-hidden="true" />Continue</button>
          {missing.length > 0 && <span className="gx-ai-needs-hint">{missing.length} left to fill</span>}
        </div>
      )}
    </form>
  );
}

function Feedback({ interactionId }: { interactionId: string }) {
  const [rating, setRating] = useState<1 | -1 | null>(null);
  const send = (value: 1 | -1) => {
    setRating(value);
    fetch('/api/assistant/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ interactionId, rating: value }) }).catch(() => {});
  };
  return (
    <div className="gx-ai-feedback">
      {rating === null ? <>
        <span>Helpful?</span>
        <button type="button" aria-label="Helpful" onClick={() => send(1)}><ThumbsUp size={12} /></button>
        <button type="button" aria-label="Not helpful" onClick={() => send(-1)}><ThumbsDown size={12} /></button>
      </> : <span role="status">{rating === 1 ? 'Thanks.' : 'Thanks — your team can teach a better answer.'}</span>}
    </div>
  );
}

export function AssistantThread({ turns, onNavigate, onReply, readOnly }: { readOnly?: boolean; turns: AskTurnState[]; onNavigate: (href: string) => void; onReply: (text: string) => void }) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = container.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [turns]);
  const busy = readOnly || turns.some(turn => turn.status === 'loading');
  return (
    <div ref={container} id="gx-jump-results" className="gx-command-results gx-ai-thread" aria-live="polite">
      {turns.map((turn, index) => (
        <article key={index} className="gx-answer gx-ai-turn">
          <p className="gx-ai-question">{turn.question}</p>
          {turn.status === 'loading' && <p className="gx-ai-loading"><Spinner size={13} label="Thinking" /> Working on your request…</p>}
          {turn.status === 'error' && <p className="gx-ai-error" role="alert">{turn.error}</p>}
          {turn.result && <>
            <p className="gx-eyebrow"><Sparkles size={10} aria-hidden="true" /> {turn.result.needs?.length ? 'A few details needed' : turn.result.confident ? 'Answer' : 'Best answer — not fully sure'}</p>
            <Formatted text={turn.result.answer} />
            {!!turn.result.needs?.length && <NeedsForm needs={turn.result.needs} active={index === turns.length - 1 && !busy} onReply={onReply} />}
            {!!turn.result.actions?.length && <ExecutedActions actions={turn.result.actions} />}
            {!!turn.result.links.length && (
              <div className="gx-answer-links">
                {turn.result.links.map(link => <button key={link.href + link.label} type="button" className="gx-answer-link" onClick={() => onNavigate(link.href)}>{link.label}<ArrowUpRight size={12} aria-hidden="true" /></button>)}
              </div>
            )}
            {turn.result.interactionId && <Feedback interactionId={turn.result.interactionId} />}
          </>}
        </article>
      ))}
    </div>
  );
}
