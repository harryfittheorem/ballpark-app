const portals = ['hq','owner','admin','staff','coach'];
const pages = ['calendar','crm','members','payments','agents','dashboard'];
export const browserAreas = [...portals,...pages];
export function areaFor(path:string) {
  const [,root,section] = path.split('?')[0].split('/');
  if(root==='api') return section==='mcp' ? 'mcp' : 'api';
  if(!portals.includes(root)) return 'other';
  return pages.includes(section) ? section : root;
}
export const vitals = ['LCP','INP','CLS','TTFB'] as const;
export type Vital = typeof vitals[number];
export function validVitals(body:unknown):body is {area:string;values:Partial<Record<Vital,number>>} {
  if(!body || typeof body!=='object' || Array.isArray(body)) return false;
  const record=body as Record<string,unknown>;
  if(Object.keys(record).length!==2 || typeof record.area!=='string' || !browserAreas.includes(record.area) || !record.values || typeof record.values!=='object' || Array.isArray(record.values)) return false;
  const entries=Object.entries(record.values);
  return entries.length>0 && entries.every(([name,value])=>vitals.includes(name as Vital) && typeof value==='number' && Number.isFinite(value) && value>=0 && value<=(name==='CLS'?100:3600000));
}
