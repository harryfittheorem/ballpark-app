'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { GraduationCap, MessageCircleQuestion, ThumbsDown, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input, TextArea } from '@/components/ui/Input';
import { EmptyState } from '@/components/ui/EmptyState';
import { Notice, StaffSection } from '@/components/staff/StaffUI';
import type { KnowledgeEntry, ReviewItem } from '@/lib/assistant/knowledge';

const when = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

async function post(body: Record<string, unknown>) {
  const response = await fetch('/api/assistant/learning', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Could not save.');
}

function TeachForm({ initialQuestion = '', interactionId, onDone, submitLabel }: { initialQuestion?: string; interactionId?: string; onDone: () => void; submitLabel: string }) {
  const [question, setQuestion] = useState(initialQuestion);
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  return (
    <form className="mt-3 grid gap-3" onSubmit={event => event.preventDefault()}>
      <Input label="Question" value={question} maxLength={500} onChange={event => setQuestion(event.target.value)} />
      <TextArea label="Approved answer" helper="The assistant will use this answer from now on. Keep it factual; it can include steps and page names." value={answer} maxLength={4000} rows={4} onChange={event => setAnswer(event.target.value)} />
      {error && <Notice tone="danger">{error}</Notice>}
      <div><Button size="sm" icon={<GraduationCap size={14} />} disabled={!question.trim() || !answer.trim()} onClick={async () => {
        setError('');
        try { await post({ action: 'teach', question, answer, interactionId }); setAnswer(''); onDone(); } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); }
      }}>{submitLabel}</Button></div>
    </form>
  );
}

export function AssistantLearning({ scope, queue, frequent, knowledge }: {
  scope: 'location' | 'network';
  queue: ReviewItem[];
  frequent: { question: string; count: number }[];
  knowledge: KnowledgeEntry[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const refresh = () => { setOpen(null); router.refresh(); };
  const audience = scope === 'network' ? 'every location' : 'everyone at your location';

  return (
    <div className="grid gap-6">
      <Notice tone="info">
        The assistant improves only from answers you approve here. It never changes its own rules or permissions. Approved answers apply to {audience}.
      </Notice>

      <StaffSection title="Needs an answer" count={queue.length}>
        <Card padding="none">
          {queue.length ? (
            <ul className="st-list">
              {queue.map(item => (
                <li key={item.id} className="st-row" style={{ display: 'block' }}>
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 text-[var(--ui-text-3)]">{item.rating === -1 ? <ThumbsDown size={15} aria-label="Marked not helpful" /> : <MessageCircleQuestion size={15} aria-label="Assistant was unsure" />}</span>
                    <div className="st-row-main">
                      <p className="st-row-title">{item.question}</p>
                      <p className="st-row-meta">
                        Asked by {item.role}{item.location ? ` · ${item.location}` : ''} · {when(item.createdAt)} · {item.rating === -1 ? 'marked not helpful' : item.outcome === 'error' ? 'assistant failed' : 'assistant was unsure'}
                      </p>
                      {item.answer && <p className="st-row-meta" style={{ whiteSpace: 'pre-wrap' }}>Assistant said: {item.answer.slice(0, 400)}{item.answer.length > 400 ? '…' : ''}</p>}
                      {open === item.id
                        ? <TeachForm initialQuestion={item.question} interactionId={item.id} onDone={refresh} submitLabel="Approve answer" />
                        : (
                          <div className="mt-3 flex flex-wrap gap-2">
                            <Button size="sm" variant="secondary" onClick={() => setOpen(item.id)}>Teach an answer</Button>
                            <Button size="sm" variant="ghost" onClick={async () => { await post({ action: 'dismiss', interactionId: item.id }).catch(() => {}); refresh(); }}>Dismiss</Button>
                          </div>
                        )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          ) : <EmptyState icon={<GraduationCap size={20} />} title="Nothing to review.">Questions the assistant is unsure about, or that people mark as not helpful, appear here.</EmptyState>}
        </Card>
      </StaffSection>

      {frequent.length > 0 && (
        <StaffSection title="Most asked (30 days)" count={frequent.length}>
          <Card padding="none">
            <ul className="st-list">
              {frequent.map(item => (
                <li key={item.question} className="st-row"><div className="st-row-main"><p className="st-row-title">{item.question}</p></div><div className="st-row-aside">{item.count}×</div></li>
              ))}
            </ul>
          </Card>
        </StaffSection>
      )}

      <StaffSection title="Approved answers" count={knowledge.length} action={open !== 'new' ? <Button size="sm" variant="secondary" onClick={() => setOpen('new')}>Add answer</Button> : undefined}>
        <Card padding={open === 'new' ? 'md' : 'none'}>
          {open === 'new' && <TeachForm onDone={refresh} submitLabel="Save answer" />}
          {knowledge.length ? (
            <ul className="st-list">
              {knowledge.map(item => (
                <li key={item.id} className="st-row">
                  <div className="st-row-main">
                    <p className="st-row-title">{item.question}</p>
                    <p className="st-row-meta" style={{ whiteSpace: 'pre-wrap' }}>{item.answer}</p>
                  </div>
                  <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} aria-label={`Remove answer: ${item.question}`} onClick={async () => { await post({ action: 'retire', knowledgeId: item.id }).catch(() => {}); refresh(); }}>Remove</Button>
                </li>
              ))}
            </ul>
          ) : open !== 'new' && <EmptyState icon={<GraduationCap size={20} />} title="No approved answers yet.">Add answers to questions your team asks often, such as policies, prices or how-tos.</EmptyState>}
        </Card>
      </StaffSection>
    </div>
  );
}
