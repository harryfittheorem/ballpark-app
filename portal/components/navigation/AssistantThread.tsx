'use client';

import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { ArrowUpRight, Check, CornerDownLeft, ListChecks, ShieldCheck, Sparkles, ThumbsDown, ThumbsUp, X } from 'lucide-react';
import { Spinner } from '@/components/ui/Loader';
import { isConfirmable } from '@/lib/assistant/confirmable';

export interface ActionProposal {
  id: string;
  type: string;
  title: string;
  details: { label: string; value: string }[];
  confirmLabel: string;
  endpoint: string;
  method?: 'POST' | 'PATCH';
  body: Record<string, unknown>;
  reviewHref?: string;
}
export interface AskNeed { key: string; label: string; kind: 'text' | 'choice' | 'date' | 'time'; options?: string[]; optional?: boolean }
export interface AskAnswer {
  interactionId: string | null;
  answer: string;
  links: { label: string; href: string }[];
  proposals: ActionProposal[];
  confident: boolean;
  needs?: AskNeed[];
  continueWith?: string | null;
}
export interface AskTurnState { question: string; status: 'loading' | 'done' | 'error'; result?: AskAnswer; error?: string }


/** Minimal, safe formatting: paragraphs, "- " bullets and **bold**. No HTML is injected. */
function Formatted({ text }: { text: string }) {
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

type CardOutcome = 'done' | 'dismissed' | 'error';

function ProposalCard({ proposal, onNavigate, onSettled, onAskFix }: {
  proposal: ActionProposal; onNavigate: (href: string) => void;
  onSettled?: (outcome: CardOutcome) => void; onAskFix?: (text: string) => void;
}) {
  const [state, setState] = useState<'pending' | 'running' | 'done' | 'dismissed' | 'error'>('pending');
  const [message, setMessage] = useState('');
  const confirm = async () => {
    const method = proposal.method ?? 'POST';
    if (!isConfirmable(method, proposal.endpoint)) { setState('error'); setMessage('This action is not supported.'); return; }
    setState('running');
    try {
      const response = await fetch(proposal.endpoint, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(proposal.body) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.ok === false) {
        const reason = typeof data.error === 'string' ? data.error : typeof data.error?.message === 'string' ? data.error.message : `Request failed (${response.status})`;
        throw new Error(reason);
      }
      if (data.skipped) { setState('error'); setMessage('Email delivery is not configured, so nothing was sent.'); onSettled?.('error'); return; }
      setState('done'); setMessage('Done.'); onSettled?.('done');
    } catch (error) {
      setState('error'); setMessage(error instanceof Error ? error.message : 'The action failed.'); onSettled?.('error');
    }
  };
  return (
    <div className={`gx-ai-proposal is-${state}`} role="group" aria-label={`Proposed action: ${proposal.title}`}>
      <p className="gx-eyebrow"><ShieldCheck size={10} aria-hidden="true" /> Needs your confirmation</p>
      <h3>{proposal.title}</h3>
      <dl>{proposal.details.map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>
      {state === 'pending' || state === 'running' ? (
        <div className="gx-ai-proposal-actions">
          <button type="button" className="gx-ai-confirm" disabled={state === 'running'} onClick={confirm}>
            {state === 'running' ? <Spinner size={12} label="Working" /> : <Check size={13} aria-hidden="true" />}{proposal.confirmLabel}
          </button>
          <button type="button" className="gx-answer-link" disabled={state === 'running'} onClick={() => { setState('dismissed'); onSettled?.('dismissed'); }}><X size={12} aria-hidden="true" />Not now</button>
          {proposal.reviewHref && <button type="button" className="gx-answer-link" onClick={() => onNavigate(proposal.reviewHref!)}>Review first<ArrowUpRight size={12} aria-hidden="true" /></button>}
        </div>
      ) : (
        <>
          <p className="gx-ai-proposal-status" role="status">{state === 'dismissed' ? 'Dismissed. Nothing was changed.' : message}</p>
          {state === 'error' && onAskFix && (
            <div className="gx-ai-proposal-actions">
              <button type="button" className="gx-answer-link" onClick={() => onAskFix(`Confirming "${proposal.title}" failed: ${message} Help me fix this and finish the task.`)}>
                <Sparkles size={12} aria-hidden="true" />Ask the assistant to fix this
              </button>
            </div>
          )}
        </>
      )}
    </div>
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
          <label htmlFor={`need-${need.key}`}>{need.label}{need.optional && <small> optional</small>}</label>
          {need.kind === 'choice' && need.options?.length ? (
            <div className="gx-ai-need-options" role="radiogroup" aria-label={need.label}>
              {need.options.map(option => (
                <button key={option} type="button" role="radio" aria-checked={values[need.key] === option} disabled={locked}
                  className={values[need.key] === option ? 'is-selected' : undefined} onClick={() => set(need.key, option)}>{option}</button>
              ))}
              <input id={`need-${need.key}`} type="text" disabled={locked} placeholder="Or type…" maxLength={200}
                value={need.options.includes(values[need.key] ?? '') ? '' : values[need.key] ?? ''} onChange={event => set(need.key, event.target.value)} />
            </div>
          ) : (
            <input id={`need-${need.key}`} type={need.kind === 'date' ? 'date' : need.kind === 'time' ? 'time' : 'text'} disabled={locked} maxLength={300}
              value={values[need.key] ?? ''} onChange={event => set(need.key, event.target.value)} />
          )}
        </div>
      ))}
      {!locked && (
        <div className="gx-ai-proposal-actions">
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

/** Cards for one answer. Once every card is settled and at least one was confirmed, the original task carries on. */
function TurnProposals({ proposals, continueWith, latest, busy, onNavigate, onReply }: {
  proposals: ActionProposal[]; continueWith?: string | null; latest: boolean; busy: boolean;
  onNavigate: (href: string) => void; onReply: (text: string) => void;
}) {
  const [outcomes, setOutcomes] = useState<Record<string, CardOutcome>>({});
  const [continued, setContinued] = useState(false);
  const settled = proposals.every(p => outcomes[p.id]);
  const confirmed = proposals.some(p => outcomes[p.id] === 'done');
  const failed = proposals.some(p => outcomes[p.id] === 'error');
  const ready = !!continueWith && settled && confirmed && !failed && !continued;
  const carryOn = () => {
    setContinued(true);
    onReply(`Done: ${proposals.filter(p => outcomes[p.id] === 'done').map(p => p.title).join('; ')}. Now continue: ${continueWith}`);
  };
  useEffect(() => {
    if (ready && latest && !busy) carryOn();
  }, [ready, latest, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  return <>
    {proposals.map(proposal => (
      <ProposalCard key={proposal.id} proposal={proposal} onNavigate={onNavigate} onAskFix={latest ? onReply : undefined}
        onSettled={outcome => setOutcomes(current => ({ ...current, [proposal.id]: outcome }))} />
    ))}
    {continueWith && !settled && <p className="gx-ai-needs-hint gx-ai-next">After you confirm, I’ll carry on with your request.</p>}
    {continued && <p className="gx-ai-needs-hint gx-ai-next">Continuing with your request…</p>}
    {ready && !latest && (
      <div className="gx-ai-proposal-actions">
        <button type="button" className="gx-ai-confirm" disabled={busy} onClick={carryOn}><CornerDownLeft size={13} aria-hidden="true" />Continue with my request</button>
      </div>
    )}
    {continueWith && settled && !confirmed && !failed && <p className="gx-ai-needs-hint gx-ai-next">Stopped here. Ask again when you are ready.</p>}
  </>;
}

export function AssistantThread({ turns, onNavigate, onReply }: { turns: AskTurnState[]; onNavigate: (href: string) => void; onReply: (text: string) => void }) {
  const busy = turns.some(turn => turn.status === 'loading');
  return (
    <div className="gx-command-results gx-ai-thread" aria-live="polite">
      {turns.map((turn, index) => (
        <article key={index} className="gx-answer gx-ai-turn">
          <p className="gx-ai-question">{turn.question}</p>
          {turn.status === 'loading' && <p className="gx-ai-loading"><Spinner size={13} label="Thinking" /> Checking your data…</p>}
          {turn.status === 'error' && <p className="gx-ai-error" role="alert">{turn.error}</p>}
          {turn.result && <>
            <p className="gx-eyebrow"><Sparkles size={10} aria-hidden="true" /> {turn.result.needs?.length ? 'A few details needed' : turn.result.confident ? 'Answer' : 'Best answer — not fully sure'}</p>
            <Formatted text={turn.result.answer} />
            {!!turn.result.needs?.length && <NeedsForm needs={turn.result.needs} active={index === turns.length - 1 && !busy} onReply={onReply} />}
            <TurnProposals proposals={turn.result.proposals} continueWith={turn.result.continueWith} latest={index === turns.length - 1} busy={busy} onNavigate={onNavigate} onReply={onReply} />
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
