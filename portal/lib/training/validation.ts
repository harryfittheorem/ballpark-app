import type { CourseContent, Lesson, MigrationManifest, Question } from './types';
import { TRAINING_MIMES } from './formats';

export class TrainingError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
export function requireValue(condition: unknown, message: string, status = 400): asserts condition {
  if (!condition) throw new TrainingError(message, status);
}
export function uuid(value: unknown): string {
  requireValue(typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value), 'The link or item id is not valid. Reload the page and try again.');
  return value;
}
export function text(value: unknown, max = 500, required = false, label = 'This field'): string {
  if (value === undefined || value === null) value = '';
  requireValue(typeof value === 'string', `${label} must be text.`);
  requireValue(!required || value.trim().length > 0, `${label} can't be empty.`);
  requireValue(value.length <= max, `${label} is too long (${value.length.toLocaleString('en-US')} characters). Shorten it to ${max.toLocaleString('en-US')} characters or fewer.`);
  return value.trim();
}
export function safeExternalUrl(value: unknown, label = 'The link'): string {
  const s = text(value, 2000, false, label);
  if (!s) return '';
  let url: URL;
  try { url = new URL(s); } catch { throw new TrainingError(`${label} "${s.slice(0, 80)}" isn't a valid web address. Paste the full link, starting with https://`); }
  requireValue(url.protocol === 'https:', `${label} must start with https:// (secure link). "${s.slice(0, 80)}" isn't allowed.`);
  requireValue(!url.username && !url.password, `${label} contains a username or password. Remove them from the link.`);
  return url.toString();
}
const quote = (s: unknown, fallback: string) => typeof s === 'string' && s.trim() ? `"${s.trim().slice(0, 60)}"` : fallback;
export function validateCourse(value: unknown, publishing = false): CourseContent {
  requireValue(value && typeof value === 'object', 'The subject content is missing. Reload the page and try again.');
  const d = value as CourseContent;
  const title = text(d.title, 180, true, 'Subject title (Settings)');
  const description = text(d.description, 3000, false, 'Subject description (Settings)');
  const category = text(d.category, 100, true, 'Subject category (Settings)');
  requireValue(Array.isArray(d.lessons), 'The subject outline is missing. Reload the page and try again.');
  requireValue(d.lessons.length <= 200, `This subject has ${d.lessons.length} steps. A subject can have at most 200 — split it into two subjects.`);
  requireValue(!publishing || d.lessons.length > 0, 'Add at least one step before publishing.');
  const ids = new Set<string>();
  const lessons = d.lessons.map((l, i) => {
    const where = `Step ${i + 1} ${quote(l.title, '(untitled)')}${l.section?.trim() ? ` in topic "${l.section.trim().slice(0, 60)}"` : ''}`;
    const id = text(l.id, 100, true, `${where}: internal id`);
    requireValue(!ids.has(id), `${where} is duplicated in the outline. Delete the copy and save again.`); ids.add(id);
    requireValue(['text','video','file','checklist'].includes(l.kind), `${where} has an unknown step type "${String(l.kind)}".`);
    requireValue(!l.checklist || Array.isArray(l.checklist), `${where}: checklist is invalid.`);
    const checklist = (l.checklist ?? []).map((c, n) => text(c, 500, true, `${where}: checklist item ${n + 1}`));
    requireValue(checklist.length <= 100, `${where} has ${checklist.length} checklist items; the limit is 100.`);
    const externalUrl = l.externalUrl ? safeExternalUrl(l.externalUrl, `${where}: video link`) : '';
    const body = text(l.body, 100000, false, `${where}: step content`);
    requireValue(!l.references || Array.isArray(l.references) && l.references.length <= 100, `${where} has too many linked videos or resources (limit 100).`);
    const references = l.references?.map((r, n) => {
      requireValue(['video','resource'].includes(r.kind) && ['linked','unavailable'].includes(r.status), `${where}: linked item ${n + 1} has an unknown type.`);
      return {url:safeExternalUrl(text(r.url,2000,true,`${where}: linked item ${n + 1} address`),`${where}: linked item ${n + 1}`),kind:r.kind,label:text(r.label,500,true,`${where}: linked item ${n + 1} name`),status:r.status};
    });
    requireValue(!l.attachments || Array.isArray(l.attachments), `${where}: uploads list is invalid.`);
    requireValue(!l.attachments || l.attachments.length <= 20, `${where} has ${l.attachments?.length} uploads. A step can hold at most 20 — move some into another step.`);
    const attachments = l.attachments?.map(a => {
      const name = quote(a?.filename, 'an uploaded file');
      requireValue(a && typeof a === 'object' && Object.values(TRAINING_MIMES).includes(a.mime), `${where}: ${name} is a file type training can't show. Remove it and upload a video, PDF, Office document or image.`);
      requireValue(typeof a.assetId === 'string' && /^[0-9a-f-]{36}$/i.test(a.assetId), `${where}: ${name} didn't finish uploading. Remove it and upload it again.`);
      return {assetId:a.assetId,filename:text(a.filename,240,true,`${where}: file name`),mime:a.mime,...(Number.isInteger(a.size) ? {size:a.size} : {})};
    });
    requireValue(!l.sourceWarnings || Array.isArray(l.sourceWarnings) && l.sourceWarnings.length <= 100, `${where}: import notes are invalid.`);
    const hasMedia = !!(attachments?.length || references?.length || l.assetId || externalUrl);
    const stepTitle = text(l.title, 180, publishing, `${where}: step title`);
    const section = text(l.section ?? '', 180, false, `${where}: topic name`);
    requireValue(!publishing || l.kind !== 'text' || body.length > 0 || hasMedia, `${where} is empty. Add text, a video or a document before publishing.`);
    requireValue(!publishing || !['video','file'].includes(l.kind) || hasMedia, `${where} needs an uploaded file or a video link before publishing.`);
    requireValue(!publishing || l.kind !== 'checklist' || checklist.length > 0, `${where} is a checklist with no items. Add at least one item before publishing.`);
    return {id,title:stepTitle,section,kind:l.kind,body,
      ...(l.assetId ? {assetId:uuid(l.assetId)} : {}),externalUrl,transcript:text(l.transcript ?? '',100000,false,`${where}: transcript`),
      checklist,managerSignoff:l.managerSignoff === true,
      ...(references ? {references} : {}),
      ...(attachments?.length ? {attachments} : {}),
      ...(l.sourceUrl ? {sourceUrl:safeExternalUrl(l.sourceUrl,`${where}: source link`)} : {}),
      ...(l.sectionId ? {sectionId:text(l.sectionId,100,true,`${where}: topic id`)} : {}),
      ...(l.sourceNumber !== undefined ? {sourceNumber:l.sourceNumber} : {}),
      ...(l.sourceWarnings ? {sourceWarnings:l.sourceWarnings.map(w=>text(w,3000,false,`${where}: import note`))} : {})};
  });
  requireValue(Array.isArray(d.questions), 'The test questions are missing. Reload the page and try again.');
  requireValue(d.questions.length <= 100, `The test has ${d.questions.length} questions; the limit is 100.`);
  ids.clear();
  const questions = d.questions.map((q, i) => {
    const where = `Test question ${i + 1}${q.prompt?.trim() ? ` "${q.prompt.trim().slice(0, 60)}"` : ''}`;
    const id = text(q.id,100,true,`${where}: internal id`);
    requireValue(!ids.has(id), `${where} is duplicated. Delete the copy and save again.`); ids.add(id);
    requireValue(Array.isArray(q.options) && q.options.length >= 2, `${where} needs at least 2 answer options.`);
    requireValue(q.options.length <= 10, `${where} has ${q.options.length} answer options; the limit is 10.`);
    const options = q.options.map((o, n) => text(o,1000,true,`${where}: answer ${n + 1}`));
    requireValue(Array.isArray(q.correct) && q.correct.length > 0, `${where}: mark at least one answer as correct.`);
    requireValue(q.correct.every(n => Number.isInteger(n) && n >= 0 && n < options.length) && new Set(q.correct).size === q.correct.length, `${where}: the correct answer points to an option that no longer exists. Re-select the correct answer.`);
    return {id,prompt:text(q.prompt,3000,true,`${where}: question text`),options,correct:[...q.correct].sort((a,b)=>a-b)};
  });
  requireValue(Number.isInteger(d.passingScore) && d.passingScore >= 1 && d.passingScore <= 100, `Passing score (Settings → Test) must be a whole number from 1 to 100${d.passingScore !== undefined ? `; it is "${d.passingScore}"` : ''}.`);
  requireValue(Number.isInteger(d.maxAttempts) && d.maxAttempts >= 1 && d.maxAttempts <= 100, `Attempts allowed (Settings → Test) must be a whole number from 1 to 100${d.maxAttempts !== undefined ? `; it is "${d.maxAttempts}"` : ''}.`);
  requireValue(Array.isArray(d.audience) && d.audience.length > 0, 'Choose at least one role under "Who can see this subject" in Settings.');
  requireValue(d.audience.every(r => ['owner','admin','coach','staff'].includes(r)), 'Audience can only include owners, admins, coaches and staff. Re-select the roles in Settings.');
  requireValue(!d.reviewDate || /^\d{4}-\d{2}-\d{2}$/.test(d.reviewDate) && Number.isFinite(Date.parse(d.reviewDate)), `Review date (Settings) "${d.reviewDate}" isn't a valid date. Pick it again or clear it.`);
  let sourceReview: CourseContent['sourceReview'];
  if(d.sourceReview) {
    const r=d.sourceReview;
    requireValue(Array.isArray(r.warnings) && r.warnings.length<=100 && Array.isArray(r.tests) && r.tests.length<=20,'The Trainual import notes on this subject are invalid. Reload the page and try again.');
    sourceReview={updated:text(r.updated,200,false,'Import note date'),notes:text(r.notes,50000,false,'Import notes'),warnings:r.warnings.map(w=>text(w,3000,false,'Import warning')),
      tests:r.tests.map((t,n)=>({title:text(t.title,500,true,`Imported test ${n + 1} title`),body:text(t.body,100000,true,`Imported test ${n + 1} text`)}))};
  }
  return {title,description,category,lessons,questions,passingScore:d.passingScore,maxAttempts:d.maxAttempts,
    ...(sourceReview ? {sourceReview} : {}),
    audience:[...new Set(d.audience)],acknowledgment:text(d.acknowledgment,10000,false,'Acknowledgment text (Settings)'),reviewDate:d.reviewDate || null};
}
export function gradeQuiz(questions: Question[], input: unknown) {
  requireValue(questions.length > 0, 'This course has no quiz');
  requireValue(input && typeof input === 'object' && !Array.isArray(input), 'Quiz answers are required');
  const answers = input as Record<string, number[]>;
  requireValue(Object.keys(answers).every(key => questions.some(q => q.id === key)), 'Unknown quiz question');
  let correct = 0;
  for (const q of questions) {
    const chosen = answers[q.id];
    requireValue(Array.isArray(chosen) && chosen.length > 0 && chosen.every(i => Number.isInteger(i) && i >= 0 && i < q.options.length) &&
      new Set(chosen).size === chosen.length, 'Answer every question with valid choices');
    if (JSON.stringify([...chosen].sort((a,b)=>a-b)) === JSON.stringify([...q.correct].sort((a,b)=>a-b))) correct++;
  }
  return Math.round(correct / questions.length * 100);
}
export function validateManifest(value: unknown): MigrationManifest {
  requireValue(value && typeof value === 'object', 'Upload a normalized migration manifest');
  const m = value as MigrationManifest;
  requireValue(m.format === 'ballpark-training-v1', 'This importer accepts ballpark-training-v1 JSON, not raw Trainual exports or PDFs. Normalize the source first.');
  text(m.source,100,true);
  requireValue(Array.isArray(m.items) && m.items.length > 0 && m.items.length <= 500, 'A batch must contain 1–500 inventory items');
  const ids = new Set<string>();
  if(m.sourceArchives) {
    requireValue(Array.isArray(m.sourceArchives) && m.sourceArchives.length<=10,'Invalid source archive');
    for(const archive of m.sourceArchives) {
      text(archive.filename,240,true);text(archive.content,2000000,true);
      requireValue(typeof archive.sha256==='string' && /^[a-f0-9]{64}$/.test(archive.sha256),'Invalid archive checksum');
    }
  }
  for (const i of m.items) {
    text(i.sourceId,180,true); text(i.title,180,true); text(i.kind,100,true);
    requireValue(!ids.has(i.sourceId),'Duplicate source identifier'); ids.add(i.sourceId);
    requireValue(['ready','blocked','archived'].includes(i.status),'Unknown migration item status');
    if (i.status === 'ready') validateCourse(i.course, true);
    else text(i.reason,2000,true);
  }
  requireValue(!m.historicalRecords || Array.isArray(m.historicalRecords) && m.historicalRecords.length <= 10000, 'At most 10,000 historical records per batch');
  ids.clear();
  for (const h of m.historicalRecords ?? []) {
    text(h.sourceId,180,true);
    requireValue(!ids.has(h.sourceId),'Duplicate historical source identifier'); ids.add(h.sourceId);
    requireValue(typeof h.email === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(h.email),'Historical record needs a valid email');
    requireValue(typeof h.completedAt === 'string' && Number.isFinite(Date.parse(h.completedAt)), 'Historical record needs a completion date');
    requireValue(m.items.some(i => i.sourceId === h.courseSourceId), 'Historical record references missing source content');
    requireValue(h.score === undefined || Number.isFinite(h.score) && h.score >= 0 && h.score <= 100, 'Invalid historical score');
    if (h.evidence) text(h.evidence,20000);
  }
  return m;
}
/** Every private upload a lesson references. */
export function lessonAssetIds(lesson: Lesson): string[] {
  return [...(lesson.assetId ? [lesson.assetId] : []), ...(lesson.attachments ?? []).map(a => a.assetId)];
}
export function learnerContent(content: CourseContent): CourseContent {
  return {...content,questions:content.questions.map(({correct: _correct,...q}) => q as Question)};
}
export function csvCell(value: unknown): string {
  let s = String(value ?? '');
  if (/^[\s]*[=+\-@]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g,'""') + '"';
}
