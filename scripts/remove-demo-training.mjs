/**
 * Removes the fictional "Demo ·" Training Playbook content seeded by
 * seed-training-playbook.mjs (courses, revisions, enrollments, paths, rules,
 * files and staged source inventories) plus named QA fixture courses.
 * Imported Trainual courses are never touched.
 *
 * Preview: node scripts/remove-demo-training.mjs
 * Apply:   node scripts/remove-demo-training.mjs --apply
 * Extra course ids (e.g. test drafts) may be passed with --course=<uuid>.
 */
import { createRequire } from 'node:module';

const require = createRequire(new URL('../portal/package.json', import.meta.url));
const { createClient } = require('@supabase/supabase-js');
const WebSocket = require('ws');

const TENANT = '00000000-0000-0000-0000-000000000001';
const DEMO_SOURCE = 'demo-training-playbook-v1:';
const QA_FIXTURE_TITLES = ['QA Fixture Isolated Journey (auto-archive)'];
const BUCKET = 'training-private';
const apply = process.argv.includes('--apply');
const extra = process.argv.filter(a => a.startsWith('--course=')).map(a => a.slice(9));

const db = createClient(process.env.EXPO_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false }, realtime: { transport: WebSocket } });
const check = (error, what) => { if (error) throw new Error(`${what}: ${error.message}`); };

const { data: all, error: ce } = await db.from('training_courses').select('id,source_id,import_batch_id,draft->>title').eq('tenant_id', TENANT);
check(ce, 'courses');
const targets = all.filter(c => (c.source_id || '').startsWith(DEMO_SOURCE) || (!c.source_id && QA_FIXTURE_TITLES.includes(c.title)) || extra.includes(c.id));
if (targets.some(c => c.import_batch_id && !(c.source_id || '').startsWith(DEMO_SOURCE))) throw new Error('Refusing to delete imported source courses');
const ids = targets.map(c => c.id);
const keep = all.filter(c => !ids.includes(c.id));

const { data: paths, error: pe } = await db.from('training_paths').select('id,title,course_ids').eq('tenant_id', TENANT);
check(pe, 'paths');
const deadPaths = paths.filter(p => p.title.startsWith('Demo ·') || p.course_ids.every(id => ids.includes(id)));
const trimPaths = paths.filter(p => !deadPaths.includes(p) && p.course_ids.some(id => ids.includes(id)));
const { data: assets, error: ae } = await db.from('training_assets').select('id,path').eq('tenant_id', TENANT).like('path', `${TENANT}/demo-training-playbook/%`);
check(ae, 'assets');
const { data: batches, error: be } = await db.from('training_import_batches').select('id,source').eq('tenant_id', TENANT).like('source', 'Demo ·%').is('imported_at', null);
check(be, 'batches');

console.log(`Delete ${targets.length} courses:`); targets.forEach(c => console.log('  -', c.title));
console.log(`Delete ${deadPaths.length} paths, trim ${trimPaths.length}, ${assets.length} demo files, ${batches.length} staged demo batches`);
console.log(`Keep ${keep.length} courses:`); keep.forEach(c => console.log('  +', c.title));
if (!apply) { console.log('Preview only. Pass --apply to delete.'); process.exit(0); }

const deadPathIds = deadPaths.map(p => p.id);
let r;
r = await db.from('training_rules').delete().eq('tenant_id', TENANT).or(`course_id.in.(${ids.join(',') || '00000000-0000-0000-0000-000000000000'}),path_id.in.(${deadPathIds.join(',') || '00000000-0000-0000-0000-000000000000'})`); check(r.error, 'rules');
if (ids.length) { r = await db.from('training_assignments').delete().eq('tenant_id', TENANT).in('course_id', ids); check(r.error, 'assignments'); }
if (deadPathIds.length) { r = await db.from('training_assignments').update({ path_id: null }).eq('tenant_id', TENANT).in('path_id', deadPathIds); check(r.error, 'path links'); }
for (const p of trimPaths) { r = await db.from('training_paths').update({ course_ids: p.course_ids.filter(id => !ids.includes(id)) }).eq('id', p.id); check(r.error, 'trim path'); }
if (deadPathIds.length) { r = await db.from('training_paths').delete().in('id', deadPathIds); check(r.error, 'paths'); }
if (ids.length) {
  r = await db.from('training_revisions').delete().in('course_id', ids); check(r.error, 'revisions');
  r = await db.from('training_courses').delete().eq('tenant_id', TENANT).in('id', ids); check(r.error, 'courses');
}
if (assets.length) {
  const { error } = await db.storage.from(BUCKET).remove(assets.map(a => a.path));
  if (error) console.warn('Storage cleanup warning:', error.message);
  r = await db.from('training_assets').delete().in('id', assets.map(a => a.id)); check(r.error, 'assets');
}
if (batches.length) { r = await db.from('training_import_batches').delete().in('id', batches.map(b => b.id)); check(r.error, 'batches'); }

const { data: after } = await db.from('training_courses').select('id').eq('tenant_id', TENANT).in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']);
if (after?.length) throw new Error('Some courses were not deleted');
console.log('Done.');
