'use client';

import { useState } from 'react';
import { ArrowDown, ArrowUp, Check, GripVertical } from 'lucide-react';
import type { CourseCard } from '@/lib/training/types';
import { Button } from '@/components/ui/Button';
import { request } from './api';
import { Feedback, Spinner } from './ui';
import styles from './training.module.css';

/**
 * Trainual's "Set training order": owners drag subjects (or pick a number)
 * and every change saves automatically. The order applies to everyone.
 */
export function TrainingOrder({ courses, archivedIds, onSaved, onClose }: { courses: CourseCard[]; archivedIds: string[]; onSaved: () => Promise<void>; onClose: () => void }) {
  const [order, setOrder] = useState(courses);
  const [dragging, setDragging] = useState<number | null>(null);
  const [state, setState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [error, setError] = useState('');

  async function commit(next: CourseCard[]) {
    const previous = order;
    setOrder(next); setState('saving'); setError('');
    try {
      await request('/api/training/order', 'PATCH', { courseIds: [...next.map(c => c.id), ...archivedIds] });
      await onSaved();
      setState('saved');
    } catch (e) {
      setOrder(previous); setState('error');
      setError(e instanceof Error ? e.message : 'The new order could not be saved.');
    }
  }
  function moveTo(from: number, to: number) {
    if (from === to || to < 0 || to >= order.length) return;
    const next = [...order];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    void commit(next);
  }

  return <div className={`${styles.panel} ${styles.stack}`}>
    <div className={styles.spread}>
      <div><h2>Set training order</h2><p className={styles.muted}>Arrange subjects in the order your team should complete them. Drag a subject or choose its number. Changes save automatically and apply to everyone.</p></div>
      <div className={styles.row}>
        <span className={`${styles.muted} ${styles.row} !text-xs`} role="status">{state === 'saving' ? <><Spinner size={12}/>Saving…</> : state === 'saved' ? <><Check size={13} className="text-gold"/>Order saved</> : 'Not saved'}</span>
        <Button size="sm" onClick={onClose} disabled={state === 'saving'}>Done</Button>
      </div>
    </div>
    <Feedback error={error}/>
    <ol className={styles.stack} aria-label="Training order">
      {order.map((c, i) => <li key={c.id} draggable={state !== 'saving'}
        className={`${styles.fileCard} ${styles.orderRow}`} data-dragging={dragging === i}
        onDragStart={e => { setDragging(i); e.dataTransfer.effectAllowed = 'move'; }}
        onDragEnd={() => setDragging(null)}
        onDragOver={e => e.preventDefault()}
        onDrop={e => { e.preventDefault(); if (dragging !== null) moveTo(dragging, i); setDragging(null); }}>
        <GripVertical size={16} className="shrink-0 cursor-grab text-text-light" aria-hidden="true"/>
        <label className="shrink-0"><span className="sr-only">Position of {c.draft.title}</span>
          <select className="!min-h-0 !w-16 !py-1" value={i + 1} disabled={state === 'saving'} onChange={e => moveTo(i, Number(e.target.value) - 1)}>
            {order.map((_, n) => <option key={n} value={n + 1}>{n + 1}</option>)}
          </select>
        </label>
        <div className="min-w-0 flex-1"><p className="truncate text-sm text-cream-light">{c.draft.title}</p><p className={`${styles.muted} !text-xs`}>{c.draft.category} · {c.draft.topics} topics · {c.draft.steps} steps{c.published_version ? '' : ' · Draft'}</p></div>
        <button type="button" className={styles.iconButton} aria-label={`Move ${c.draft.title} up`} disabled={!i || state === 'saving'} onClick={() => moveTo(i, i - 1)}><ArrowUp size={14}/></button>
        <button type="button" className={styles.iconButton} aria-label={`Move ${c.draft.title} down`} disabled={i === order.length - 1 || state === 'saving'} onClick={() => moveTo(i, i + 1)}><ArrowDown size={14}/></button>
      </li>)}
    </ol>
  </div>;
}
