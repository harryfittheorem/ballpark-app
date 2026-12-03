'use client';

import { useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, ChevronDown, Flag, Lock } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { CourseDetail } from './api';
import { request, useAction } from './api';
import { date, Empty, Feedback, Spinner } from './ui';
import styles from './training.module.css';
import { FormattedText } from './FormattedText';
import { LessonMedia } from './LessonMedia';
import { AttachmentView } from './Attachments';
import { stepUploads, topicsOf } from './outline';

const FINISH = -1;

export function CourseLearner({ detail, onSaved }: { detail: CourseDetail; onSaved: () => Promise<void> }) {
  const { assignment, content, progress, attempts } = detail;
  const lessons = content.lessons;
  const topics = useMemo(() => topicsOf(lessons), [lessons]);
  // Optimistic completions so "Mark complete" moves on instantly.
  const [optimistic, setOptimistic] = useState<string[]>([]);
  const done = (id: string) => optimistic.includes(id) || progress.some(p => p.lesson_id === id);
  const firstIncomplete = lessons.findIndex(l => !progress.some(p => p.lesson_id === l.id));
  const [active, setActive] = useState(firstIncomplete === -1 ? (lessons.length ? FINISH : 0) : firstIncomplete);
  const [open, setOpen] = useState<string[]>(() => topics.map(t => t.key));
  const [checkedByLesson, setCheckedByLesson] = useState<Record<string, number[]>>({});
  const [answers, setAnswers] = useState<Record<string, number[]>>({});
  const [name, setName] = useState('');
  const [quizResult, setQuizResult] = useState('');
  const action = useAction();
  const [saveError, setSaveError] = useState('');
  const [celebrate, setCelebrate] = useState('');
  // Completions are queued so learners can move ahead while earlier steps save.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  if (!assignment) return <Empty title="No enrollment selected">Choose an enrollment to begin.</Empty>;

  const isComplete = !!assignment.completed_at;
  const completedCount = lessons.filter(l => done(l.id)).length;
  const percent = lessons.length ? Math.round(completedCount / lessons.length * 100) : 0;
  const allLessons = completedCount === lessons.length;
  const passed = attempts.some(a => a.passed);
  const allSignoffs = lessons.filter(l => l.managerSignoff).every(l => progress.some(p => p.lesson_id === l.id && p.signed_off_by));
  const needsFinishStep = content.questions.length > 0 || !!content.acknowledgment || lessons.some(l => l.managerSignoff);
  const lesson = active === FINISH ? null : lessons[active];
  const topicIndex = lesson ? topics.findIndex(t => t.steps.some(s => s.index === active)) : -1;

  function go(index: number) {
    setActive(index);
    const topic = topics.find(t => t.steps.some(s => s.index === index));
    if (topic && !open.includes(topic.key)) setOpen(o => [...o, topic.key]);
    document.getElementById('portal-main')?.scrollTo({ top: 0, behavior: 'smooth' });
  }
  const next = () => go(active + 1 < lessons.length ? active + 1 : FINISH);

  async function complete(id: string, checked?: number[]) {
    if (!assignment) return;
    const assignmentId = assignment.id;
    setOptimistic(o => [...o, id]);
    const last = lessons.every(l => l.id === id || done(l.id));
    setSaveError('');
    const job = queue.current.then(async () => {
      await request('/api/training/progress', 'POST', { assignmentId, lessonId: id, ...(checked ? { checked } : {}) });
      // Like Trainual, a subject with no test or acknowledgment completes with its last step.
      if (last && !needsFinishStep && !isComplete) { await request('/api/training/complete', 'POST', { assignmentId }); setCelebrate('Subject complete. Nice work!'); }
      await onSaved();
    }).catch(e => {
      setOptimistic(o => o.filter(x => x !== id));
      setSaveError(`Progress for a step was not saved: ${e instanceof Error ? e.message : 'please retry.'}`);
    });
    queue.current = job;
    await job;
  }

  const lessonLocked = lesson ? isComplete || done(lesson.id) : true;
  const checklistReady = !lesson || lesson.kind !== 'checklist' || (lesson.checklist || []).every((_, i) => (checkedByLesson[lesson.id] || []).includes(i));

  return <div className={styles.consume}>
    <div className={styles.consumeProgress}>
      <div className={styles.spread}>
        <span className="text-sm text-cream-light">{isComplete ? <><Check size={14} className="mr-1 inline text-gold"/>Completed {date(assignment.completed_at)}</> : `${completedCount} of ${lessons.length} steps complete`}</span>
        <span className="font-display text-lg text-gold">{isComplete ? 100 : percent}%</span>
      </div>
      <div className={styles.meter} role="progressbar" aria-label="Subject progress" aria-valuenow={isComplete ? 100 : percent} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${isComplete ? 100 : percent}%` }}/></div>
      {assignment.due_at && !isComplete && <p className={`${styles.muted} mt-2 !text-xs`}>Due {date(assignment.due_at)}</p>}
    </div>
    <Feedback error={action.error || saveError} message={action.message || celebrate}/>
    <div className={styles.detail}>
      <aside className={`${styles.panel} ${styles.outline} ${styles.outlineSticky} !p-3`} aria-label="Subject outline">
        {topics.map((topic, ti) => {
          const finished = topic.steps.filter(s => done(s.lesson.id)).length;
          const expanded = open.includes(topic.key);
          return <div key={`${topic.key}-${ti}`} className={styles.outlineTopic}>
            <button type="button" className={styles.topicToggle} aria-expanded={expanded} onClick={() => setOpen(o => expanded ? o.filter(k => k !== topic.key) : [...o, topic.key])}>
              <span className="min-w-0 flex-1 text-left"><span className={`${styles.eyebrow} !mb-1 block`}>Topic {ti + 1}</span><span className="block text-sm text-cream-light">{topic.title}</span></span>
              <span className={`${styles.muted} !text-xs`}>{finished}/{topic.steps.length}</span>
              <ChevronDown size={15} className={`text-gold transition-transform ${expanded ? 'rotate-180' : ''}`}/>
            </button>
            {expanded && <ol>{topic.steps.map(({ lesson: l, index }) => <li key={l.id}>
              <button type="button" className={styles.stepNav} aria-current={active === index ? 'step' : undefined} onClick={() => go(index)}>
                <span className={styles.stepDot} data-done={done(l.id)}>{done(l.id) && <Check size={11} strokeWidth={3}/>}</span>
                <span className="min-w-0 flex-1">{l.title}</span>
              </button>
            </li>)}</ol>}
          </div>;
        })}
        {needsFinishStep && <button type="button" className={`${styles.stepNav} mt-2 border-t border-border-gold pt-3`} aria-current={active === FINISH ? 'step' : undefined} onClick={() => go(FINISH)}>
          <span className={styles.stepDot} data-done={isComplete}>{isComplete ? <Check size={11} strokeWidth={3}/> : <Flag size={10}/>}</span><span className="flex-1">{content.questions.length ? 'Test & finish' : 'Finish subject'}</span>
        </button>}
      </aside>

      {lesson ? <article className={`${styles.panel} ${styles.stepCard} ${styles.fadeIn}`} key={lesson.id}>
        <header>
          <p className={styles.eyebrow}>Topic {topicIndex + 1} · {topics[topicIndex]?.title} · Step {active + 1} of {lessons.length}</p>
          <h2 className="!text-[1.75rem] leading-tight">{lesson.title}</h2>
        </header>
        <LessonMedia lesson={lesson}/>
        {stepUploads(lesson).map(a => <AttachmentView key={a.assetId} attachment={a}/>)}
        {lesson.body.trim() && <FormattedText text={lesson.body}/>}
        {lesson.transcript && <details><summary className="cursor-pointer text-sm text-gold">Transcript</summary><div className={`${styles.pre} mt-4`}>{lesson.transcript}</div></details>}
        {lesson.kind === 'checklist' && <fieldset className={styles.stack} disabled={action.pending || lessonLocked}><legend className="mb-3 text-sm text-cream-light">Complete each item</legend>{(lesson.checklist || []).map((item, i) => <label className={styles.check} key={i}><input type="checkbox" checked={done(lesson.id) || (checkedByLesson[lesson.id] || []).includes(i)} onChange={e => setCheckedByLesson({ ...checkedByLesson, [lesson.id]: e.target.checked ? [...(checkedByLesson[lesson.id] || []), i] : (checkedByLesson[lesson.id] || []).filter(n => n !== i) })}/>{item}</label>)}</fieldset>}
        {lesson.managerSignoff && <p className={styles.notice}><Lock size={13} className="mr-2 inline text-gold"/>{progress.some(p => p.lesson_id === lesson.id && p.signed_off_by) ? 'Manager sign-off recorded.' : 'A manager must observe this practical and sign it off.'}</p>}
        <footer className={styles.stepFooter}>
          <Button variant="ghost" disabled={active === 0} onClick={() => go(active - 1)}><ArrowLeft size={15}/>Previous</Button>
          {done(lesson.id) || isComplete || lesson.managerSignoff
            ? <Button variant={done(lesson.id) ? 'secondary' : 'primary'} onClick={next}>{active + 1 < lessons.length ? 'Next step' : needsFinishStep ? 'Continue to finish' : 'Finish'}<ArrowRight size={15}/></Button>
            : <Button disabled={!checklistReady} onClick={() => { void complete(lesson.id, lesson.kind === 'checklist' ? checkedByLesson[lesson.id] || [] : undefined); next(); }}><Check size={15}/>{active + 1 < lessons.length ? 'Mark complete & continue' : 'Mark complete'}</Button>}
        </footer>
      </article>
      : active === FINISH ? <div className={`${styles.stack} ${styles.fadeIn}`}>
        {allLessons && !needsFinishStep && <div className={`${styles.panel} ${styles.celebrate}`}><span className={styles.celebrateBadge}><Check size={28} strokeWidth={2.5}/></span><h2>Subject complete</h2><p className={styles.muted}>You finished every step in {content.title}.</p></div>}
        {content.questions.length > 0 && <form className={`${styles.panel} ${styles.stack}`} onSubmit={e => { e.preventDefault(); setQuizResult(''); void action.run(async () => { const result = await request<{ score: number; passed: boolean }>('/api/training/attempts', 'POST', { assignmentId: assignment.id, answers }); await onSaved(); return result; }).then(result => { if (result) setQuizResult(`You scored ${result.score}%. ${result.passed ? 'Passed!' : 'Not passed yet. Review the steps and try again.'}`); }); }}>
          <div><p className={styles.eyebrow}>Test</p><h2>Check your knowledge</h2><p className={styles.muted}>Pass with {content.passingScore}% · {attempts.length} of {content.maxAttempts} attempts used · select every correct answer.</p></div>
          {quizResult && <p className={styles.notice} role="status">{quizResult}</p>}
          <fieldset disabled={action.pending || isComplete || passed || attempts.length >= content.maxAttempts} className={styles.stack}>{content.questions.map((q, i) => <fieldset className={`${styles.stack} ${styles.rule}`} key={q.id}><legend className="mb-3 text-sm text-cream-light">{i + 1}. {q.prompt}</legend>{q.options.map((option, oi) => <label key={oi} className={styles.check}><input type="checkbox" checked={(answers[q.id] || []).includes(oi)} onChange={e => setAnswers({ ...answers, [q.id]: e.target.checked ? [...(answers[q.id] || []), oi] : (answers[q.id] || []).filter(n => n !== oi) })}/>{option}</label>)}</fieldset>)}
            <Button type="submit" disabled={!allLessons || content.questions.some(q => !(answers[q.id] || []).length)}>{action.pending ? <><Spinner/>Grading…</> : 'Submit test'}</Button></fieldset>
          {!allLessons && <p className={styles.muted}>Complete every step before taking the test.</p>}
          {attempts.length > 0 && <ul className="space-y-1 text-sm">{attempts.map(a => <li key={a.id} className={styles.muted}>{date(a.created_at)} · {a.score}% · {a.passed ? 'Passed' : 'Not passed'}</li>)}</ul>}
          {!passed && attempts.length >= content.maxAttempts && <p className={styles.notice}>No attempts remaining. Ask your manager for next steps.</p>}
        </form>}
        {needsFinishStep && <form className={`${styles.panel} ${styles.stack}`} onSubmit={e => { e.preventDefault(); void action.run(async () => { await request('/api/training/complete', 'POST', { assignmentId: assignment.id, ...(content.acknowledgment ? { acknowledgedName: name } : {}) }); await onSaved(); return true; }, 'Subject complete. Nice work!'); }}>
          <h2>{isComplete ? 'Subject complete' : 'Finish subject'}</h2>
          {content.acknowledgment && <div className={styles.pre}>{content.acknowledgment}</div>}
          <fieldset disabled={action.pending || isComplete} className={styles.stack}>{content.acknowledgment && <label>Type your full name to sign<input required autoComplete="name" value={isComplete ? assignment.acknowledged_name || '' : name} onChange={e => setName(e.target.value)}/></label>}<Button type="submit" disabled={!allLessons || !allSignoffs || (!!content.questions.length && !passed) || (!!content.acknowledgment && !name.trim())}>{isComplete ? 'Completed' : content.acknowledgment ? 'Sign & complete' : 'Complete subject'}</Button></fieldset>
          {!isComplete && (!allLessons || !allSignoffs || (!!content.questions.length && !passed)) && <p className={styles.muted}>Still needed: {[!allLessons && 'every step complete', content.questions.length && !passed && 'a passing test score', !allSignoffs && 'manager sign-offs'].filter(Boolean).join(', ')}.</p>}
          {assignment.acknowledged_at && <p className={styles.muted}>Signed by {assignment.acknowledged_name} on {date(assignment.acknowledged_at)}.</p>}
        </form>}
        {!needsFinishStep && !allLessons && <Empty title="Almost there">Complete the remaining steps to finish this subject.</Empty>}
      </div>
      : <Empty title="No steps yet">This subject has no content yet.</Empty>}
    </div>
  </div>;
}
