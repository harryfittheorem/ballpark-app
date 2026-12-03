'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Eye, FileUp, Link2, ListChecks, Plus, Settings2, Trash2, Upload, Video } from 'lucide-react';
import type { Course, CourseContent, Lesson, TrainingOverview, TrainingRole } from '@/lib/training/types';
import { TRAINING_ACCEPT } from '@/lib/training/formats';
import { Button } from '@/components/ui/Button';
import { request, useAction } from './api';
import { Feedback, Spinner } from './ui';
import { TextEditor } from './TextEditor';
import { LessonMedia } from './LessonMedia';
import { AttachmentChip, UploadProgress, isVideo, useUploads } from './Attachments';
import { stepUploads, topicsOf } from './outline';
import styles from './training.module.css';

const roles: (TrainingRole | 'staff')[] = ['owner', 'admin', 'coach', 'staff'];
const roleLabel: Record<string, string> = { owner: 'Owners', admin: 'Admins', coach: 'Coaches', staff: 'Front desk / staff' };
const VIDEO_ACCEPT = '.mp4,.mov,.m4v,.webm';
const DOC_ACCEPT = TRAINING_ACCEPT.split(',').filter(ext => !VIDEO_ACCEPT.split(',').includes(ext)).join(',');
const SETTINGS = 'settings';

const newStep = (section: string, sectionId?: string): Lesson => ({ id: crypto.randomUUID(), title: 'Untitled step', section, ...(sectionId ? { sectionId } : {}), kind: 'text', body: '' });

/**
 * Trainual-style subject builder: topics and steps on the left, the selected
 * step (or subject settings) on the right. Drafts autosave; publishing makes a
 * new immutable version for learners.
 */
export function CourseBuilder({ course, overview, onSaved, onClose }: { course: Course; overview: TrainingOverview; onSaved: () => Promise<void>; onClose: () => void }) {
  const [draft, setDraft] = useState<CourseContent>(() => structuredClone(course.draft));
  const [selected, setSelected] = useState<string>(() => course.draft.lessons[0]?.id ?? SETTINGS);
  const [editors, setEditors] = useState(course.editors);
  const [status, setStatus] = useState<'saved' | 'dirty' | 'saving' | 'error'>('saved');
  const [preview, setPreview] = useState(false);
  const [saveError, setSaveError] = useState('');
  const action = useAction();
  const uploads = useUploads();
  const manager = overview.viewer.canManage;
  // Refs keep autosave free of stale closures and serialise saves.
  const savedAt = useRef(course.updated_at);
  const latest = useRef(draft);
  const edits = useRef(0);
  const saving = useRef<Promise<string | null> | null>(null);
  latest.current = draft;

  const topics = useMemo(() => topicsOf(draft.lessons), [draft.lessons]);
  const stepIndex = draft.lessons.findIndex(l => l.id === selected);
  const step = stepIndex >= 0 ? draft.lessons[stepIndex] : null;

  function update(next: (d: CourseContent) => CourseContent) {
    setDraft(d => next(d)); edits.current++; setStatus('dirty');
  }
  const setLessons = (fn: (ls: Lesson[]) => Lesson[]) => update(d => ({ ...d, lessons: fn(d.lessons) }));
  const patchStep = (id: string, patch: Partial<Lesson> | ((l: Lesson) => Partial<Lesson>)) => setLessons(ls => ls.map(l => l.id === id ? { ...l, ...(typeof patch === 'function' ? patch(l) : patch) } : l));

  /** Saves the draft. Resolves to null on success, or the reason it failed. */
  const save = useCallback(async (): Promise<string | null> => {
    if (saving.current) await saving.current;
    const run = (async () => {
      const at = edits.current;
      setStatus('saving'); setSaveError('');
      try {
        await request(`/api/training/courses/${course.id}`, 'PATCH', { draft: latest.current, updated_at: savedAt.current });
        const fresh = await request<{ course: Course }>(`/api/training/courses/${course.id}`);
        savedAt.current = fresh.course.updated_at;
        setStatus(edits.current === at ? 'saved' : 'dirty');
        return null;
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e);
        setStatus('error');
        setSaveError(reason);
        return reason;
      }
    })();
    saving.current = run;
    const ok = await run;
    saving.current = null;
    return ok;
  }, [course.id]);

  // Autosave two seconds after the last change.
  useEffect(() => {
    if (status !== 'dirty' || uploads.busy) return;
    const t = setTimeout(() => void save(), 2000);
    return () => clearTimeout(t);
  }, [draft, status, save, uploads.busy]);
  // Warn before leaving with unsaved work.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (status === 'dirty' || status === 'saving' || uploads.busy) e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [status, uploads.busy]);

  async function publish() {
    if (!window.confirm('Publish this subject? Learners get the new version; existing enrollments keep the version they started.')) return;
    await action.run(async () => {
      if (uploads.busy) throw new Error('A file is still uploading. Wait for it to finish, then publish.');
      if (status !== 'saved') { const reason = await save(); if (reason) throw new Error(`Couldn't publish because the draft didn't save: ${reason}`); }
      await request(`/api/training/courses/${course.id}`, 'PATCH', { action: 'publish' });
      const fresh = await request<{ course: Course }>(`/api/training/courses/${course.id}`);
      savedAt.current = fresh.course.updated_at;
      await onSaved();
      return true;
    }, 'Published. Learners now see the latest version.');
  }

  async function close() {
    if (uploads.busy && !window.confirm('Uploads are still running. Leave anyway?')) return;
    if (status !== 'saved') { const reason = await save(); if (reason && !window.confirm(`Your latest changes were not saved:\n\n${reason}\n\nLeave anyway and lose them?`)) return; }
    await onSaved();
    onClose();
  }

  async function addFiles(stepId: string, files: FileList | File[]) {
    for (const file of Array.from(files)) {
      const attachment = await uploads.upload(file);
      if (attachment) patchStep(stepId, l => ({ attachments: [...(l.attachments ?? []), attachment] }));
    }
  }

  // ── Outline operations ────────────────────────────────────────────────
  function addTopic() {
    const s = newStep(`Topic ${topics.length + 1}`, crypto.randomUUID());
    setLessons(ls => [...ls, s]); setSelected(s.id);
  }
  function addStep(topicIndex: number) {
    const topic = topics[topicIndex];
    const first = topic.steps[0].lesson;
    const s = newStep(first.section, first.sectionId);
    const after = topic.steps.at(-1)!.index;
    setLessons(ls => [...ls.slice(0, after + 1), s, ...ls.slice(after + 1)]); setSelected(s.id);
  }
  function renameTopic(topicIndex: number, title: string) {
    const ids = new Set(topics[topicIndex].steps.map(s => s.lesson.id));
    setLessons(ls => ls.map(l => ids.has(l.id) ? { ...l, section: title } : l));
  }
  function moveTopic(topicIndex: number, dir: number) {
    const order = [...topics]; const target = topicIndex + dir;
    if (target < 0 || target >= order.length) return;
    [order[topicIndex], order[target]] = [order[target], order[topicIndex]];
    setLessons(() => order.flatMap(t => t.steps.map(s => s.lesson)));
  }
  function deleteTopic(topicIndex: number) {
    const topic = topics[topicIndex];
    if (!window.confirm(`Delete topic "${topic.title}" and its ${topic.steps.length} step${topic.steps.length === 1 ? '' : 's'}?`)) return;
    const ids = new Set(topic.steps.map(s => s.lesson.id));
    setLessons(ls => ls.filter(l => !ids.has(l.id)));
    if (ids.has(selected)) setSelected(draft.lessons.find(l => !ids.has(l.id))?.id ?? SETTINGS);
  }
  function moveStep(index: number, dir: number) {
    const target = index + dir;
    if (target < 0 || target >= draft.lessons.length) return;
    setLessons(ls => {
      const next = [...ls]; const neighbour = next[target];
      // Crossing into another topic adopts that topic, like dragging in Trainual.
      const moved = { ...next[index], section: neighbour.section, sectionId: neighbour.sectionId };
      if (!moved.sectionId) delete moved.sectionId;
      next[index] = neighbour; next[target] = moved;
      return next;
    });
  }
  function deleteStep(id: string) {
    const l = draft.lessons.find(x => x.id === id);
    if (!l || !window.confirm(`Delete step "${l.title}"?`)) return;
    const i = draft.lessons.indexOf(l);
    setLessons(ls => ls.filter(x => x.id !== id));
    setSelected(draft.lessons[i + 1]?.id ?? draft.lessons[i - 1]?.id ?? SETTINGS);
  }

  const statusText = { saved: 'All changes saved', dirty: 'Unsaved changes', saving: 'Saving…', error: 'Not saved' }[status];
  return <section className={styles.stack}>
    <div className={styles.builderBar}>
      <div className="min-w-0">
        <p className={`${styles.eyebrow} !mb-1`}>Editing subject{course.published_version ? ` · live v${course.published_version}` : ' · not published yet'}</p>
        <p className="truncate font-display text-lg text-cream-light">{draft.title || 'Untitled subject'}</p>
      </div>
      <div className={styles.row}>
        <span className={`${styles.muted} ${styles.row} !text-xs`} role="status">{status === 'saving' ? <Spinner size={12}/> : status === 'saved' ? <Check size={13} className="text-gold"/> : null}{statusText}</span>
        <Button variant="ghost" size="sm" onClick={() => setPreview(p => !p)}><Eye size={14}/>{preview ? 'Edit' : 'Preview step'}</Button>
        {status !== 'saved' && <Button variant="secondary" size="sm" disabled={status === 'saving'} onClick={() => void save()}>Save</Button>}
        {manager && <Button size="sm" disabled={action.pending || uploads.busy || course.archived} onClick={() => void publish()}>{action.pending ? <Spinner/> : null}Publish</Button>}
        <Button variant="ghost" size="sm" onClick={() => void close()}>Done</Button>
      </div>
    </div>
    <Feedback error={action.error || saveError} message={action.message}/>
    <div className={styles.builder}>
      <aside className={`${styles.panel} ${styles.outline} ${styles.outlineSticky} !p-3`} aria-label="Subject outline editor">
        <button type="button" className={styles.builderStep} aria-current={selected === SETTINGS} onClick={() => setSelected(SETTINGS)}><Settings2 size={14}/>Subject settings</button>
        {topics.map((topic, ti) => <div key={`${topic.key}-${ti}`} className={`${styles.outlineTopic} py-2`}>
          <div className="flex items-center gap-1 px-1">
            <span className={`${styles.eyebrow} !mb-0 shrink-0`}>{ti + 1}</span>
            <input aria-label={`Topic ${ti + 1} title`} className="!min-h-0 flex-1 !border-transparent !bg-transparent !px-1 !py-1 text-sm font-semibold text-cream-light focus:!border-border-gold" value={topic.title === 'General' && !topic.steps[0].lesson.section ? '' : topic.title} placeholder="Topic title" onChange={e => renameTopic(ti, e.target.value)}/>
            <button type="button" className={styles.iconButton} aria-label="Move topic up" disabled={!ti} onClick={() => moveTopic(ti, -1)}><ArrowUp size={13}/></button>
            <button type="button" className={styles.iconButton} aria-label="Move topic down" disabled={ti === topics.length - 1} onClick={() => moveTopic(ti, 1)}><ArrowDown size={13}/></button>
            <button type="button" className={styles.iconButton} aria-label={`Delete topic ${topic.title}`} onClick={() => deleteTopic(ti)}><Trash2 size={13}/></button>
          </div>
          <ol>{topic.steps.map(({ lesson, index }) => <li key={lesson.id}>
            <button type="button" className={styles.builderStep} aria-current={selected === lesson.id} onClick={() => setSelected(lesson.id)}>
              {stepUploads(lesson).some(a => isVideo(a.mime)) || lesson.references?.some(r => r.kind === 'video') ? <Video size={13} className="shrink-0"/> : lesson.kind === 'checklist' ? <ListChecks size={13} className="shrink-0"/> : <span className="w-[13px] shrink-0 text-center text-[10px]">{index + 1}</span>}
              <span className="min-w-0 flex-1 truncate">{lesson.title || 'Untitled step'}</span>
            </button>
          </li>)}</ol>
          <button type="button" className={styles.addLink} onClick={() => addStep(ti)}><Plus size={12}/>Add step</button>
        </div>)}
        <div className="border-t border-border-gold pt-2"><button type="button" className={styles.addLink} onClick={addTopic}><Plus size={12}/>Add topic</button></div>
      </aside>

      {selected === SETTINGS || !step ? <SettingsPanel draft={draft} update={update} manager={manager} overview={overview} editors={editors} setEditors={setEditors} courseId={course.id} onSaved={async () => { const fresh = await request<{ course: Course }>(`/api/training/courses/${course.id}`); savedAt.current = fresh.course.updated_at; await onSaved(); }}/>
      : preview ? <article className={`${styles.panel} ${styles.stepCard}`}>
        <p className={styles.eyebrow}>Preview · {step.section || 'General'}</p><h2 className="!text-[1.75rem]">{step.title}</h2>
        <LessonMedia lesson={step}/>
        {stepUploads(step).map(a => <AttachmentChip key={a.assetId} attachment={a}/>)}
        <p className={styles.muted}>Uploaded videos and documents play inline for learners once published.</p>
      </article>
      : <StepEditor key={step.id} step={step} index={stepIndex} total={draft.lessons.length} patch={p => patchStep(step.id, p)} move={dir => moveStep(stepIndex, dir)} remove={() => deleteStep(step.id)} addFiles={files => void addFiles(step.id, files)} uploads={uploads}/>}
    </div>
  </section>;
}

function StepEditor({ step, index, total, patch, move, remove, addFiles, uploads }: { step: Lesson; index: number; total: number; patch: (p: Partial<Lesson> | ((l: Lesson) => Partial<Lesson>)) => void; move: (dir: number) => void; remove: () => void; addFiles: (files: FileList) => void; uploads: ReturnType<typeof useUploads> }) {
  const videoInput = useRef<HTMLInputElement>(null);
  const docInput = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [linking, setLinking] = useState(false);
  const [link, setLink] = useState('');
  const [linkError, setLinkError] = useState('');
  function addLink() {
    const value = link.trim();
    if (!value) return setLinkError('Paste a video link first, e.g. https://www.youtube.com/watch?v=…');
    let url: URL;
    try { url = new URL(/^[a-z]+:\/\//i.test(value) ? value : `https://${value}`); } catch { return setLinkError(`"${value.slice(0, 80)}" isn't a valid web address. Paste the full link from YouTube, Loom or Vimeo.`); }
    if (url.protocol !== 'https:') return setLinkError(`Only secure links are allowed. Change "${url.protocol}//" to "https://" and try again.`);
    if (!url.hostname.includes('.')) return setLinkError(`"${value.slice(0, 80)}" isn't a complete web address. Paste the full link from YouTube, Loom or Vimeo.`);
    if (url.username || url.password) return setLinkError('Remove the username or password from the link, then try again.');
    patch(l => ({ references: [...(l.references ?? []), { url: url.toString(), label: 'Video', kind: 'video', status: 'linked' }] }));
    setLink(''); setLinkError(''); setLinking(false);
  }
  const attachments = step.attachments ?? [];
  return <article className={`${styles.panel} ${styles.stack} ${styles.fadeIn}`}>
    <div className={styles.spread}>
      <p className={`${styles.eyebrow} !mb-0`}>{step.section || 'General'} · Step {index + 1} of {total}</p>
      <div className={styles.row}>
        <button type="button" className={styles.iconButton} aria-label="Move step up" disabled={!index} onClick={() => move(-1)}><ArrowUp size={14}/></button>
        <button type="button" className={styles.iconButton} aria-label="Move step down" disabled={index === total - 1} onClick={() => move(1)}><ArrowDown size={14}/></button>
        <button type="button" className={styles.iconButton} aria-label="Delete step" onClick={remove}><Trash2 size={14}/></button>
      </div>
    </div>
    <label>Step title<input className="!text-lg" value={step.title} onChange={e => patch({ title: e.target.value })} placeholder="e.g. Opening the facility"/>
      {!step.title.trim() && <span className={`${styles.muted} !text-xs`}>Drafts save without a title, but every step needs one before you publish.</span>}</label>

    <div className={styles.stack}>
      <p className="text-sm text-cream-light">Media & documents</p>
      <div className={styles.dropZone} data-over={over} onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); }}>
        <Upload size={20} className="text-gold"/>
        <p className="text-sm text-cream-light">Drag files here, or</p>
        <div className={`${styles.row} justify-center`}>
          <Button type="button" size="sm" variant="secondary" onClick={() => videoInput.current?.click()}><Video size={14}/>Upload video</Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => docInput.current?.click()}><FileUp size={14}/>Upload document</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setLinking(v => !v)}><Link2 size={14}/>Embed video link</Button>
        </div>
        <p className={`${styles.muted} !text-xs`}>Videos: MP4, MOV or WebM up to 5 GB · Documents: PDF, Word, Excel, PowerPoint, images, MP3, text or ZIP up to 50 MB</p>
        <input ref={videoInput} type="file" hidden multiple accept={VIDEO_ACCEPT} aria-label="Upload video" onChange={e => { if (e.target.files?.length) addFiles(e.target.files); e.target.value = ''; }}/>
        <input ref={docInput} type="file" hidden multiple accept={DOC_ACCEPT} aria-label="Upload document" onChange={e => { if (e.target.files?.length) addFiles(e.target.files); e.target.value = ''; }}/>
      </div>
      {linking && <form noValidate className={styles.stack} onSubmit={e => { e.preventDefault(); addLink(); }}>
        <div className={styles.row}>
          <label className="min-w-0 flex-1"><span className="sr-only">Video link</span><input type="text" inputMode="url" aria-invalid={!!linkError} aria-describedby={linkError ? 'link-error' : undefined} placeholder="https://www.youtube.com/watch?v=… or Loom / Vimeo link" value={link} onChange={e => { setLink(e.target.value); setLinkError(''); }} autoFocus/></label>
          <Button type="submit" size="sm">Add link</Button>
        </div>
        {linkError && <p id="link-error" role="alert" className="text-sm text-red-400">{linkError}</p>}
      </form>}
      <UploadProgress jobs={uploads.jobs} dismiss={uploads.dismiss}/>
      {step.assetId && !attachments.some(a => a.assetId === step.assetId) && <AttachmentChip attachment={stepUploads(step)[0]} onRemove={() => patch({ assetId: undefined })}/>}
      {attachments.map(a => <AttachmentChip key={a.assetId} attachment={a} onRemove={() => patch(l => ({ attachments: (l.attachments ?? []).filter(x => x.assetId !== a.assetId) }))}/>)}
      {(step.references ?? []).map((r, ri) => <div key={ri} className={styles.fileCard}>
        <span className={styles.fileGlyph}><Link2 size={16}/></span>
        <div className="min-w-0 flex-1"><input aria-label="Link label" className="!min-h-0 !py-1 text-sm" value={r.label} onChange={e => patch(l => ({ references: l.references!.map((x, i) => i === ri ? { ...x, label: e.target.value } : x) }))}/><p className={`${styles.muted} mt-1 truncate !text-xs`}>{r.url}{r.status === 'unavailable' ? ' · unavailable' : ''}</p></div>
        <button type="button" className={styles.iconButton} aria-label="Remove link" onClick={() => patch(l => ({ references: l.references!.filter((_, i) => i !== ri) }))}><Trash2 size={14}/></button>
      </div>)}
    </div>

    <TextEditor value={step.body} onChange={body => patch({ body })}/>

    <details className={styles.rule}>
      <summary className="cursor-pointer text-sm text-gold">More step options</summary>
      <div className={`${styles.stack} mt-4`}>
        <label className={styles.check}><input type="checkbox" checked={step.kind === 'checklist'} onChange={e => patch({ kind: e.target.checked ? 'checklist' : 'text', checklist: e.target.checked ? step.checklist?.length ? step.checklist : [''] : step.checklist })}/>Learner must tick off a checklist</label>
        {step.kind === 'checklist' && <label>Checklist items (one per line)<textarea value={(step.checklist || []).join('\n')} onChange={e => patch({ checklist: e.target.value.split('\n') })}/></label>}
        <label className={styles.check}><input type="checkbox" checked={!!step.managerSignoff} onChange={e => patch({ managerSignoff: e.target.checked })}/>Require manager sign-off (practical skill)</label>
        <label>Transcript or text alternative<textarea value={step.transcript || ''} onChange={e => patch({ transcript: e.target.value })}/></label>
      </div>
    </details>
  </article>;
}

function SettingsPanel({ draft, update, manager, overview, editors, setEditors, courseId, onSaved }: { draft: CourseContent; update: (fn: (d: CourseContent) => CourseContent) => void; manager: boolean; overview: TrainingOverview; editors: string[]; setEditors: (e: string[]) => void; courseId: string; onSaved: () => Promise<void> }) {
  const set = (patch: Partial<CourseContent>) => update(d => ({ ...d, ...patch }));
  const editorAction = useAction();
  return <div className={`${styles.stack} ${styles.fadeIn}`}>
    <div className={`${styles.panel} ${styles.stack}`}>
      <h2>Subject settings</h2>
      <label>Subject title<input required value={draft.title} onChange={e => set({ title: e.target.value })}/></label>
      <label>Description<textarea value={draft.description} onChange={e => set({ description: e.target.value })} placeholder="What will the learner be able to do after this subject?"/></label>
      <div className={styles.grid}>
        <label>Category<input required list="training-categories" value={draft.category} onChange={e => set({ category: e.target.value })}/><datalist id="training-categories">{Array.from(new Set(overview.courses.map(c => c.draft.category))).map(c => <option key={c} value={c}/>)}</datalist></label>
        <label>Review date<input type="date" value={draft.reviewDate?.slice(0, 10) || ''} onChange={e => set({ reviewDate: e.target.value || null })}/></label>
      </div>
      <fieldset><legend className="mb-2 text-sm text-cream-light">Who can find this subject in the library</legend><div className={styles.row}>{roles.map(role => <label key={role} className={styles.check}><input type="checkbox" checked={draft.audience.includes(role)} onChange={e => set({ audience: e.target.checked ? [...draft.audience, role] : draft.audience.filter(r => r !== role) })}/>{roleLabel[role]}</label>)}</div></fieldset>
      <p className={styles.muted}>Anyone you assign the subject to can also take it.</p>
    </div>
    <div className={`${styles.panel} ${styles.stack}`}>
      <div className={styles.spread}><h2>Test</h2><Button type="button" size="sm" variant="secondary" onClick={() => set({ questions: [...draft.questions, { id: crypto.randomUUID(), prompt: '', options: ['', ''], correct: [] }] })}><Plus size={14}/>Add question</Button></div>
      <p className={styles.muted}>Optional. Learners take the test after the last step.</p>
      {draft.questions.length > 0 && <div className={styles.grid}><label>Passing score (%)<input type="number" min="0" max="100" value={draft.passingScore} onChange={e => set({ passingScore: Number(e.target.value) })}/></label><label>Attempts allowed<input type="number" min="1" value={draft.maxAttempts} onChange={e => set({ maxAttempts: Number(e.target.value) })}/></label></div>}
      {draft.questions.map((q, qi) => {
        const setQ = (patch: Partial<typeof q>) => set({ questions: draft.questions.map((x, i) => i === qi ? { ...x, ...patch } : x) });
        return <div key={q.id} className={`${styles.stack} ${styles.rule}`}>
          <div className={styles.spread}><span className={styles.eyebrow}>Question {qi + 1}</span><button type="button" className={styles.iconButton} aria-label="Delete question" onClick={() => set({ questions: draft.questions.filter((_, i) => i !== qi) })}><Trash2 size={14}/></button></div>
          <label><span className="sr-only">Question</span><input value={q.prompt} placeholder="Ask a question" onChange={e => setQ({ prompt: e.target.value })}/></label>
          {q.options.map((o, oi) => <div key={oi} className={styles.row}>
            <label className={styles.check} title="Correct answer"><input type="checkbox" aria-label={`Answer ${oi + 1} is correct`} checked={(q.correct || []).includes(oi)} onChange={e => setQ({ correct: e.target.checked ? [...(q.correct || []), oi] : (q.correct || []).filter(n => n !== oi) })}/></label>
            <label className="min-w-0 flex-1"><span className="sr-only">Answer {oi + 1}</span><input value={o} placeholder={`Answer ${oi + 1}`} onChange={e => setQ({ options: q.options.map((x, j) => j === oi ? e.target.value : x) })}/></label>
            <button type="button" className={styles.iconButton} aria-label="Remove answer" disabled={q.options.length <= 2} onClick={() => setQ({ options: q.options.filter((_, j) => j !== oi), correct: (q.correct || []).filter(n => n !== oi).map(n => n > oi ? n - 1 : n) })}><Trash2 size={13}/></button>
          </div>)}
          <button type="button" className={styles.addLink} onClick={() => setQ({ options: [...q.options, ''] })}><Plus size={12}/>Add answer</button>
          <p className={`${styles.muted} !text-xs`}>Tick every correct answer.</p>
        </div>;
      })}
    </div>
    <div className={`${styles.panel} ${styles.stack}`}>
      <h2>Acknowledgment</h2>
      <label>Statement learners sign when they finish (optional)<textarea value={draft.acknowledgment} onChange={e => set({ acknowledgment: e.target.value })} placeholder="I have read and understand this policy."/></label>
    </div>
    {manager && <div className={`${styles.panel} ${styles.stack}`}>
      <h2>Content editors</h2><p className={styles.muted}>Team members who can edit this subject without being an admin.</p>
      <Feedback error={editorAction.error} message={editorAction.message}/>
      <fieldset disabled={editorAction.pending} className={styles.stack}>{overview.people.map(p => <label key={p.id} className={styles.check}><input type="checkbox" checked={editors.includes(p.id)} onChange={e => setEditors(e.target.checked ? [...editors, p.id] : editors.filter(id => id !== p.id))}/>{p.name || p.email} · {p.role}</label>)}
        <Button type="button" size="sm" variant="secondary" onClick={() => void editorAction.run(async () => { await request(`/api/training/courses/${courseId}`, 'PATCH', { action: 'editors', editors }); await onSaved(); return true; }, 'Editor access updated.')}>Save editors</Button></fieldset>
    </div>}
  </div>;
}
