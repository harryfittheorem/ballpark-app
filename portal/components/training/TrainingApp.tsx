'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { navigateTraining, TrainingLink as Link } from './nav';
import { usePathname, useSearchParams } from 'next/navigation';
import { ClipboardCheck, Search, ArrowRight, ListOrdered, Plus, PencilLine, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { emptyCourse, type Assignment, type CourseCard, type TrainingOverview, type TrainingSearchIndex } from '@/lib/training/types';
import { prefetch, request, useAction, useResource, type CourseDetail } from './api';
import { date, Empty, Feedback, LoadError, Loading, Raw, Spinner, TopProgress } from './ui';
import { CourseLearner } from './CourseLearner';
import { CoursePreview } from './CoursePreview';
import styles from './training.module.css';

// Manager and editing panels load only when opened, so learners never
// download the builder, import, reporting or ordering code.
const panelLoading = () => <Loading variant="panel"/>;
const Assignments = dynamic(() => import('./Assignments').then(m => m.Assignments), { ssr: false, loading: panelLoading });
const CourseBuilder = dynamic(() => import('./CourseBuilder').then(m => m.CourseBuilder), { ssr: false, loading: panelLoading });
const Paths = dynamic(() => import('./Paths').then(m => m.Paths), { ssr: false, loading: panelLoading });
const Reports = dynamic(() => import('./Reports').then(m => m.Reports), { ssr: false, loading: panelLoading });
const Migration = dynamic(() => import('./Migration').then(m => m.Migration), { ssr: false, loading: panelLoading });
const Rules = dynamic(() => import('./Rules').then(m => m.Rules), { ssr: false, loading: panelLoading });
const TrainingOrder = dynamic(() => import('./TrainingOrder').then(m => m.TrainingOrder), { ssr: false, loading: panelLoading });

export const detailPath = (courseId: string, assignmentId?: string | null) => `/api/training/courses/${courseId}${assignmentId ? `?assignmentId=${encodeURIComponent(assignmentId)}` : ''}`;

export function TrainingApp() {
  // The route is read from the URL so in-module navigation needs no server render.
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const courseId = /^\/training\/courses\/([^/]+)/.exec(pathname ?? '')?.[1];
  const assignmentId = searchParams?.get('assignmentId') ?? undefined;
  const editing = searchParams?.get('edit') === '1';
  // Start the course request alongside the overview instead of after it.
  if (courseId && typeof window !== 'undefined') prefetch(detailPath(courseId, assignmentId));
  const overview = useResource<TrainingOverview>('/api/training');
  return <div className={styles.app}>
    <TopProgress/>
    <header className={styles.header}><div><p className={styles.eyebrow}>Team training / Operations</p><h1>Training Playbook</h1><p className={`${styles.muted} mt-3`}>The playbook for how we coach, serve families and run the facility.</p></div><span className={`${styles.badge} mt-1`}>Clubhouse Training</span></header>
    {!overview.data ? overview.error ? <LoadError error={overview.error} retry={() => void overview.reload()}/> : <Loading variant={courseId ? 'course' : 'overview'}/> : <div className={styles.fadeIn}><Feedback error={overview.error}/>{courseId ? <CourseScreen courseId={courseId} startEditing={editing} initialAssignment={assignmentId || ''} overview={overview.data} refreshOverview={overview.reload}/> : <Overview overview={overview.data} onSaved={overview.reload}/>}</div>}
  </div>;
}

type SortKey = 'updated-desc' | 'updated-asc' | 'order' | 'title';
const byTitle = (a: CourseCard, b: CourseCard) => a.draft.title.localeCompare(b.draft.title);
// Default: the owner-set training order (imported Trainual subjects start in their Trainual order).
const byOrder = (a: CourseCard, b: CourseCard) => (a.position ?? 1e9) - (b.position ?? 1e9) || byTitle(a, b);
const sorters: Record<SortKey, (a: CourseCard, b: CourseCard) => number> = {
  'updated-desc': (a, b) => b.draft.updatedOn.localeCompare(a.draft.updatedOn) || byOrder(a, b),
  'updated-asc': (a, b) => a.draft.updatedOn.localeCompare(b.draft.updatedOn) || byOrder(a, b),
  order: byOrder,
  title: byTitle,
};
const updatedLabel = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** Trainual-style subject tile with the viewer's own progress. */
function SubjectCard({ course, assignment, done, manager, pathTitle }: { course?: CourseCard; assignment?: Assignment; done: number; manager?: boolean; pathTitle?: string }) {
  const steps = course?.draft.steps ?? 0;
  const complete = !!assignment?.completed_at;
  const percent = complete ? 100 : steps ? Math.min(100, Math.round(done / steps * 100)) : 0;
  const href = course ? `/training/courses/${course.id}${assignment ? `?assignmentId=${encodeURIComponent(assignment.id)}` : ''}` : '/training';
  const cta = complete ? 'Review' : assignment ? (done ? 'Continue' : 'Start') : course?.published_version ? 'Start subject' : 'Open draft';
  const warm = () => course && prefetch(detailPath(course.id, assignment?.id));
  return <article className={styles.subjectCard}>
    <div className={styles.spread}><span className={styles.badge}>{course?.draft.category || 'Training'}</span>{manager && course && <span className={`${styles.muted} !text-xs`}>{course.archived ? 'Archived' : course.published_version ? `Published v${course.published_version}` : 'Draft'}</span>}</div>
    <h3><Link href={href} className={`${styles.cardLink} hover:text-gold`} onMouseEnter={warm} onFocus={warm}>{course?.draft.title || 'Assigned subject'}</Link></h3>
    {course?.draft.description && <p className={`${styles.muted} line-clamp-2`}>{course.draft.description}</p>}
    <p className={`${styles.muted} !text-xs`}>{course ? `${course.draft.topics} topic${course.draft.topics === 1 ? '' : 's'} · ${course.draft.steps} step${course.draft.steps === 1 ? '' : 's'} · Updated ${updatedLabel(course.draft.updatedOn)}` : ''}{pathTitle ? ` · ${pathTitle}` : ''}</p>
    <div className="mt-auto">
      {assignment && <><div className={styles.meter}><span style={{ width: `${percent}%` }}/></div><p className={`${styles.muted} mt-2 !text-xs`}>{complete ? `Completed ${date(assignment.completed_at)}` : `${percent}% complete${assignment.due_at ? ` · Due ${date(assignment.due_at)}` : ''}`}</p></>}
      <span className="mt-3 inline-flex items-center gap-2 text-sm text-gold">{cta}<ArrowRight size={14}/></span>
    </div>
  </article>;
}

function Overview({ overview, onSaved }: { overview: TrainingOverview; onSaved: () => Promise<void> }) {
  const [tab, setTab] = useState('My Training');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('active');
  const [sort, setSort] = useState<SortKey>('order');
  const [wantIndex, setWantIndex] = useState(false);
  const search = useResource<TrainingSearchIndex>(wantIndex ? '/api/training/search' : null);
  const [creating, setCreating] = useState(false);
  const [ordering, setOrdering] = useState(false);
  const [newSubject, setNewSubject] = useState({ title: '', category: '', description: '' });
  const action = useAction();
  const manager = overview.viewer.canManage;
  const mine = overview.assignments.filter(a => a.user_id === overview.viewer.id);
  const incomplete = mine.filter(a => !a.completed_at);
  const tabs = ['My Training', 'Library', 'Learning Paths', ...(manager ? ['Assignments', 'Onboarding Rules', 'Reports', 'Migration'] : [])];
  const needle = query.trim().toLowerCase();
  const fullText = new Map(search.data?.index.map(i => [i.id, i.text]) ?? []);
  const searchingText = !!needle && !search.data;
  const courses = overview.courses.filter(c => {
    // Titles match instantly; lesson text and transcripts match once the index arrives.
    const searchable = fullText.get(c.id) ?? [c.draft.title, c.draft.description, c.draft.category].join(' ').toLowerCase();
    return searchable.includes(needle) && (!category || c.draft.category === category) && (status === 'all' || (status === 'archived' ? c.archived : !c.archived));
  }).sort(sorters[sort]);
  const ranked = [...overview.courses].sort(byOrder).map(c => c.id);
  const courseRank = (id: string) => { const i = ranked.indexOf(id); return i < 0 ? 1e9 : i; };
  const latestMine = (courseId: string) => mine.filter(a => a.course_id === courseId).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  return <div className={styles.stack}>
    <nav className={styles.tabs} aria-label="Training sections" role="tablist">{tabs.map(t => <button className={styles.tab} id={`training-tab-${t.replaceAll(' ', '-')}`} key={t} type="button" role="tab" aria-selected={tab === t} aria-controls="training-tab-panel" onClick={() => setTab(t)}>{t}</button>)}</nav>
    <Feedback {...action}/>
    <section className={styles.stack} role="tabpanel" id="training-tab-panel" aria-labelledby={`training-tab-${tab.replaceAll(' ', '-')}`}>
      {tab === 'My Training' && <>
        <div className={styles.spread}><div><h2>Your next reps</h2><p className={styles.muted}>{incomplete.length} active enrollment{incomplete.length === 1 ? '' : 's'} · {mine.filter(a => a.completed_at).length} completed</p></div><ClipboardCheck size={27} className="text-gold"/></div>
        {!mine.length && <Empty title="You’re ready for your first course"><p>Assigned training will appear here with your due dates and progress.</p><Button className="mt-4" variant="secondary" onClick={() => setTab('Library')}>Explore the library</Button></Empty>}
        {incomplete.length > 0 && <div className={styles.cardGrid}>{[...incomplete].sort((a, b) => courseRank(a.course_id) - courseRank(b.course_id)).map(a => <SubjectCard key={a.id} course={overview.courses.find(c => c.id === a.course_id)} assignment={a} done={overview.completedSteps[a.id] ?? 0} pathTitle={a.path_id ? overview.paths.find(p => p.id === a.path_id)?.title : undefined}/>)}</div>}
        {mine.some(a => a.completed_at) && <><h3 className="mt-4">Completed</h3><div className={styles.cardGrid}>{mine.filter(a => a.completed_at).map(a => <SubjectCard key={a.id} course={overview.courses.find(c => c.id === a.course_id)} assignment={a} done={overview.completedSteps[a.id] ?? 0}/>)}</div></>}
      </>}
      {tab === 'Library' && <>
        <div className={styles.spread}><div><h2>Team playbook</h2><p className={styles.muted}>Subjects in your team’s training order. Search covers step text and transcripts.</p></div>{manager && <div className={styles.row}><Button variant="secondary" disabled={action.pending || ordering} onClick={() => { setOrdering(true); setSort('order'); }}><ListOrdered size={15}/>Set training order</Button><Button disabled={action.pending} onClick={() => setCreating(true)}><Plus size={15}/>Create subject</Button></div>}</div>
        {ordering && manager && <TrainingOrder courses={overview.courses.filter(c => !c.archived).sort(byOrder)} archivedIds={overview.courses.filter(c => c.archived).sort(byOrder).map(c => c.id)} onSaved={onSaved} onClose={() => setOrdering(false)}/>}
        {creating && <div className={styles.modalBackdrop} onMouseDown={e => { if (e.target === e.currentTarget && !action.pending) setCreating(false); }}>
          <form role="dialog" aria-modal="true" aria-labelledby="new-subject-title" className={`${styles.panel} ${styles.modal} ${styles.stack}`} onSubmit={e => { e.preventDefault(); void action.run(async () => {
            const sectionId = crypto.randomUUID();
            const draft = { ...emptyCourse(), audience: ['owner', 'admin', 'coach', 'staff'] as CourseCard['draft']['audience'], title: newSubject.title.trim(), category: newSubject.category.trim() || 'Onboarding', description: newSubject.description.trim(), lessons: [{ id: crypto.randomUUID(), title: 'Welcome', section: 'Introduction', sectionId, kind: 'text' as const, body: '' }] };
            const created = await request<{ id: string }>('/api/training/courses', 'POST', { draft });
            await onSaved(); navigateTraining(`/training/courses/${created.id}?edit=1`); return created;
          }); }}>
            <div className={styles.spread}><h2 id="new-subject-title">Create a subject</h2><button type="button" className={styles.iconButton} aria-label="Close" onClick={() => setCreating(false)}><X size={16}/></button></div>
            <p className={styles.muted}>A subject is a course made of topics and steps. Add videos, documents and text in the builder next.</p>
            <Feedback error={action.error}/>
            <fieldset disabled={action.pending} className={styles.stack}>
              <label>Subject title<input required maxLength={180} value={newSubject.title} onChange={e => setNewSubject({ ...newSubject, title: e.target.value })} placeholder="e.g. Front desk opening procedures" autoFocus/></label>
              <label>Category<input list="new-subject-categories" maxLength={100} value={newSubject.category} onChange={e => setNewSubject({ ...newSubject, category: e.target.value })} placeholder="Onboarding"/><datalist id="new-subject-categories">{Array.from(new Set(overview.courses.map(c => c.draft.category))).map(c => <option key={c} value={c}/>)}</datalist></label>
              <label>Description (optional)<textarea maxLength={3000} value={newSubject.description} onChange={e => setNewSubject({ ...newSubject, description: e.target.value })}/></label>
              <div className={`${styles.row} justify-end`}><Button type="button" variant="ghost" onClick={() => setCreating(false)}>Cancel</Button><Button type="submit">{action.pending ? <><Spinner/>Creating…</> : 'Create & start building'}</Button></div>
            </fieldset>
          </form>
        </div>}
        <div className={`${styles.panel} ${styles.toolbar}`}><label><span className={styles.row}><Search size={14}/>Search the playbook</span><input type="search" placeholder="Find a procedure, topic or phrase" value={query} onFocus={() => setWantIndex(true)} onChange={e => { setWantIndex(true); setQuery(e.target.value); }}/></label><label>Sort by<select value={sort} onChange={e => setSort(e.target.value as SortKey)}><option value="order">Training order</option><option value="updated-desc">Last updated (newest)</option><option value="updated-asc">Last updated (oldest)</option><option value="title">Title A–Z</option></select></label><label>Category<select value={category} onChange={e => setCategory(e.target.value)}><option value="">All categories</option>{Array.from(new Set(overview.courses.map(c => c.draft.category))).sort().map(c => <option key={c}>{c}</option>)}</select></label><label>Status<select value={status} onChange={e => setStatus(e.target.value)}><option value="active">Active</option>{manager && <><option value="archived">Archived</option><option value="all">All content</option></>}</select></label></div>
        <p className={`${styles.muted} ${styles.row}`}>{courses.length} subject{courses.length === 1 ? '' : 's'}{searchingText && <span className={styles.row}><Spinner size={12}/>Searching lesson text…</span>}</p>
        {!courses.length && <Empty title={query || category ? 'No matching procedures' : 'The library is waiting for its first playbook'}>{query || category ? 'Try another phrase or choose all categories.' : manager ? 'Create a draft, add practical lessons and publish when it is ready.' : 'Published training will appear here when it is available to your role.'}</Empty>}
        <div className={styles.cardGrid}>{courses.map(c => { const a = latestMine(c.id); return <SubjectCard key={c.id} course={c} assignment={a} done={a ? overview.completedSteps[a.id] ?? 0 : 0} manager={manager}/>; })}</div>
      </>}
      {tab === 'Learning Paths' && <Paths overview={overview} onSaved={onSaved}/>}
      {tab === 'Assignments' && manager && <Assignments overview={overview} onSaved={onSaved}/>}
      {tab === 'Onboarding Rules' && manager && <Rules overview={overview} onSaved={onSaved}/>}
      {tab === 'Reports' && manager && <Reports/>}
      {tab === 'Migration' && manager && <Migration overview={overview} onSaved={onSaved}/>}
    </section>
  </div>;
}

function CourseScreen({ courseId, startEditing, initialAssignment, overview, refreshOverview }: { courseId: string; startEditing: boolean; initialAssignment: string; overview: TrainingOverview; refreshOverview: () => Promise<void> }) {
  const [enrollment, setEnrollment] = useState(initialAssignment);
  const [tab, setTab] = useState(startEditing ? 'Edit draft' : 'Learn');
  const [freshKey, setFreshKey] = useState(0);
  const action = useAction();
  const [shownCourse, setShownCourse] = useState(courseId);
  if (shownCourse !== courseId) { setShownCourse(courseId); setEnrollment(initialAssignment); setTab('Learn'); }
  const detail = useResource<CourseDetail>(detailPath(courseId, enrollment));
  async function reload() { await Promise.all([detail.reload(), refreshOverview()]); }
  if (!detail.data) return detail.error ? <LoadError error={detail.error} retry={() => void detail.reload()}/> : <Loading variant="course"/>;
  const { course, content, assignment, revisions } = detail.data;
  const canEdit = overview.viewer.canManage || course.editors.includes(overview.viewer.id);
  const mine = overview.assignments.filter(a => a.user_id === overview.viewer.id && a.course_id === courseId);
  const courseTabs = ['Learn', ...(canEdit ? ['Draft preview', 'Revision history'] : []), ...(overview.viewer.canManage ? ['Assign'] : [])];
  if (tab === 'Edit draft' && canEdit) return <CourseBuilder key={course.id} course={course} overview={overview} onSaved={reload} onClose={() => { setTab('Learn'); if (startEditing) navigateTraining(`/training/courses/${courseId}`, true); }}/>;
  async function courseAction(kind: string) {
    if (!overview.viewer.canManage) return;
    const prompts: Record<string, string> = { publish: 'Publish the saved draft as a new immutable version? Existing enrollments retain their assigned version.', archive: 'Archive this course? It will no longer be available for new assignments.', restore: 'Restore this course to the active library?', duplicate: 'Create a separate draft copy of this course?' };
    if (!window.confirm(prompts[kind])) return;
    await action.run(async () => { const result = await request<{ id: string }>(`/api/training/courses/${courseId}`, 'PATCH', { action: kind }); await reload(); return result; }, kind === 'duplicate' ? 'Draft copy created. Find it in the library.' : 'Course updated.');
  }
  return <div className={styles.stack}>
    <Link href="/training" className={`${styles.link} text-sm`}>← All training</Link>
    <Feedback error={detail.error}/><Feedback {...action}/>
    <div className={`${styles.panel} ${styles.stack}`}><div className={styles.header}><div><p className={styles.eyebrow}>{content.category} · {course.archived ? 'Archived' : course.published_version ? `Published v${course.published_version}` : 'Unpublished draft'}</p><h2 className="!text-3xl">{content.title || course.draft.title}</h2><p className={`${styles.muted} mt-3`}>{content.description}</p></div>{content.reviewDate && <span className={styles.badge}>Review {date(content.reviewDate)}</span>}</div>
      {canEdit && <div className={styles.row}><Button disabled={action.pending || detail.loading} onClick={() => setTab('Edit draft')}><PencilLine size={15}/>Edit subject</Button>{overview.viewer.canManage && <><Button variant="secondary" disabled={action.pending || detail.loading || course.archived} onClick={() => void courseAction('publish')}>Publish saved draft</Button><Button variant="secondary" disabled={action.pending || detail.loading} onClick={() => void courseAction('duplicate')}>Duplicate</Button><Button variant={course.archived ? 'secondary' : 'danger'} disabled={action.pending || detail.loading} onClick={() => void courseAction(course.archived ? 'restore' : 'archive')}>{course.archived ? 'Restore course' : 'Archive course'}</Button></>}</div>}
    </div>
    <nav className={styles.tabs} role="tablist" aria-label="Course views">{courseTabs.map(t => <button type="button" role="tab" aria-controls="course-tab-panel" aria-selected={tab === t} key={t} className={styles.tab} disabled={action.pending} onClick={() => setTab(t)}>{t}</button>)}</nav>
    <div id="course-tab-panel" role="tabpanel" aria-label={tab} className={styles.stack}>
      {tab === 'Learn' && <>
        {mine.length > 0 && <label>My enrollment<select disabled={action.pending || detail.loading} value={enrollment || assignment?.id || ''} onChange={e => { setEnrollment(e.target.value); setFreshKey(k => k + 1); navigateTraining(`/training/courses/${courseId}?assignmentId=${encodeURIComponent(e.target.value)}`, true); }}><option value="">Select enrollment…</option>{mine.map(a => <option key={a.id} value={a.id}>Version {a.version} · {a.completed_at ? 'Completed' : a.due_at ? `Due ${date(a.due_at)}` : 'In progress'} · {date(a.created_at)}</option>)}</select></label>}
        {assignment ? <CourseLearner key={`${assignment.id}-${freshKey}`} detail={detail.data} onSaved={detail.reload}/> : <div className={`${styles.panel} ${styles.stack}`}><h2>{course.published_version ? 'Ready to start this subject?' : 'Draft preview'}</h2><p className={styles.muted}>{course.published_version ? 'Start to work through each step at your own pace. Your progress saves as you go.' : 'This course has not been published. Learner completion is unavailable until a version is published and assigned.'}</p>
          {course.published_version && !course.archived && <Button disabled={action.pending || detail.loading} onClick={() => void action.run(async () => { await request('/api/training/assignments', 'POST', { courseId, userIds: [overview.viewer.id] }); await reload(); return true; }, 'Enrollment ready.')}>{action.pending ? <><Spinner/>Starting…</> : 'Start subject'}</Button>}
          {canEdit && <CoursePreview key={course.id} content={course.published_version ? content : course.draft}/>}
        </div>}
      </>}
      {tab === 'Draft preview' && canEdit && <><div className={styles.notice}>Saved draft preview · not learner progress. Published enrollments remain on their assigned version.</div><CoursePreview key={`${course.id}-${course.updated_at}`} content={course.draft}/></>}
      {tab === 'Revision history' && canEdit && <div className={styles.stack}><h2>Published revisions</h2><p className={styles.muted}>Published revisions are immutable. Learner enrollments remain pinned to their assigned version.</p>{!revisions.length && <Empty title="Not published yet">The first published revision will be recorded here.</Empty>}{[...revisions].sort((a, b) => b.version - a.version).map(revision => <article key={revision.version} className={`${styles.panel} ${styles.stack}`}><div className={styles.spread}><h3>Version {revision.version}: {revision.content.title}</h3><span className={styles.badge}>{revision.content.lessons.length} lessons</span></div><p className={styles.muted}>Published {date(revision.published_at)} by {overview.people.find(p => p.id === revision.published_by)?.name || revision.published_by}</p><p className={styles.muted}>{revision.content.description}</p><Raw label="Inspect complete revision evidence" value={revision}/></article>)}</div>}
      {tab === 'Assign' && overview.viewer.canManage && <Assignments overview={overview} initialCourseId={courseId} onSaved={reload}/>}
    </div>
  </div>;
}

export default TrainingApp;
