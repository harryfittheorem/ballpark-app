// Independent expected records for the synthetic-only two-site QA tenant.
// No network calls. Never use directory responses to populate this manifest.
import { createHash } from 'node:crypto';
export const slug = 'qa-family-scope-8c39b5f2';
function id(label) {
  const h = createHash('sha256').update(`${slug}:${label}`).digest('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-8${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;
}
export const tenant = id('tenant');
export const sites = { Plano: id('Plano'), Frisco: id('Frisco') };
export const fixtures = Object.keys(sites).flatMap(site =>
  Array.from({length: site === 'Plano' ? 27 : 4}, (_, i) => {
    const label = `${site}${String(i+1).padStart(2,'0')}`;
    return {
      site, familyId: id(`family${label}`), kidId: id(`kid${label}`), planId: id(`plan${label}`),
      parent: `Parent${label}`, child: `Player${label}`, surname: `Synthetic${label}`,
      program: i % 2 ? 'QA Pitching' : 'QA Hitting', status: i % 3 ? 'active' : 'cancelled',
    };
  })
);
