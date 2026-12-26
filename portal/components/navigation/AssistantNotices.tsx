'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, ArrowUpRight, Check, Clock, Info, OctagonAlert, ShieldQuestion, X } from 'lucide-react';
import { repeats, type UserMessage } from '@/lib/assistant/userMessages';
import type { ConfirmationCard } from './AssistantThread';

/** A real link: opens in the portal on a normal click, and in a new tab the usual ways. */
export function AskLink({ href, label, onNavigate }: { href: string; label: string; onNavigate: (href: string) => void }) {
  return (
    <a href={href} className="gx-answer-link" onClick={event => {
      if (href === '/login' || event.metaKey || event.ctrlKey || event.shiftKey || event.button) return;
      event.preventDefault(); onNavigate(href);
    }}>{label}<ArrowUpRight size={12} aria-hidden="true" /></a>
  );
}

export function AskNotice({ message, onNavigate, onReply, action }: {
  message: UserMessage; onNavigate: (href: string) => void; onReply?: (text: string) => void; action?: { label: string; run: () => void };
}) {
  const Icon = message.severity === 'error' ? OctagonAlert : message.severity === 'warning' ? AlertTriangle : Info;
  return (
    <div className={`gx-ai-notice is-${message.severity}`} role={message.severity === 'info' ? 'status' : 'alert'}>
      <p className="gx-ai-notice-title"><Icon size={14} aria-hidden="true" />{message.title}</p>
      <p>{message.message}</p>
      {!repeats(message) && <p className="gx-ai-notice-changed">{message.changedText}</p>}
      {message.nextStep && <p>{message.nextStep}</p>}
      {(!!message.links.length || !!message.choices?.length || action) && (
        <div className="gx-answer-links">
          {message.choices?.map(choice => <button key={choice.reply + choice.label} type="button" className="gx-answer-link" disabled={!onReply} onClick={() => onReply?.(choice.reply)}>{choice.label}</button>)}
          {action && <button type="button" className="gx-answer-link" onClick={action.run}>{action.label}</button>}
          {message.links.map(link => <AskLink key={link.href + link.label} {...link} onNavigate={onNavigate} />)}
        </div>
      )}
      {message.reference && <small className="gx-ai-notice-ref">{message.reference}</small>}
    </div>
  );
}

const SETTLED: Record<Exclude<ConfirmationCard['status'], 'pending'>, string> = {
  confirmed: 'Done', declined: 'Not run', expired: 'Expired', replaced: 'Details changed', rejected: 'Not run',
};
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** One critical action, its exact details and one tap. Typing "yes" never runs it. */
export function ConfirmCard({ card, busy, onDecide, onReply, onNavigate }: {
  card: ConfirmationCard; busy: boolean; onDecide: (id: string, decision: 'confirm' | 'decline') => void; onReply?: (text: string) => void; onNavigate: (href: string) => void;
}) {
  const [lapsed, setLapsed] = useState(false);
  useEffect(() => {
    if (card.status !== 'pending') return;
    const timer = setTimeout(() => setLapsed(true), Math.max(0, Date.parse(card.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [card.status, card.expiresAt]);
  const status = card.status === 'pending' && lapsed ? 'expired' : card.status;
  const details = [['For', card.person], ['Location', card.location], ['Amount', card.amount]].filter((row): row is [string, string] => !!row[1]);
  const unknown = card.message?.changed === 'unknown';
  const waiting = card.message?.changed === 'partly';
  const failed = status === 'confirmed' && card.message?.changed === 'nothing';
  const Icon = status === 'pending' ? ShieldQuestion : status === 'confirmed' ? unknown || waiting ? Clock : failed ? X : Check : status === 'expired' ? Clock : X;
  return (
    <section className={`gx-ai-card${status === 'pending' ? '' : ' is-settled'}`} aria-label={`Confirm: ${card.action}`}>
      <p className="gx-ai-notice-title"><Icon size={14} aria-hidden="true" />{card.action}{status !== 'pending' && <span className="gx-ai-card-state">{unknown ? 'Not confirmed' : waiting ? 'Waiting' : failed ? 'Not run' : SETTLED[status]}</span>}</p>
      {!!details.length && <dl>{details.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
      <p>{card.consequence}</p>
      {status === 'pending' && (
        <div className="gx-ai-needs-actions">
          <button type="button" className="gx-ai-confirm" aria-disabled={busy || undefined} aria-label={`${card.confirmLabel}: ${[card.person, card.location].filter(Boolean).join(', ')}`} onClick={() => onDecide(card.id, 'confirm')}>{busy ? 'Working…' : card.confirmLabel}</button>
          <button type="button" className="gx-answer-link" aria-disabled={busy || undefined} onClick={() => onDecide(card.id, 'decline')}>Don’t do it</button>
        </div>
      )}
      {card.message ? <AskNotice message={card.message} onNavigate={onNavigate} onReply={onReply} /> : status === 'expired' && <p role="status">This confirmation expired. Nothing was changed.</p>}
      {status === 'expired' && onReply && (
        <div className="gx-answer-links"><button type="button" className="gx-answer-link" onClick={() => onReply(`Please prepare only this again: ${lower(card.action)}${card.person ? ` for ${card.person}` : ''}${card.amount ? `, ${card.amount}` : ''}${card.location ? `, ${card.location}` : ''}.`)}>Ask again</button></div>
      )}
    </section>
  );
}
