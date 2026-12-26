// Only plain reference rows. Never put users, role, permissions or a client in here.
type Entry = {until:number; rows:unknown};
const root = globalThis as typeof globalThis & {scheduleReferences?:Map<string,Entry>};
const cache = root.scheduleReferences ??= new Map<string,Entry>();
export function invalidateScheduleReferences(){ cache.clear(); }
export async function referenceRows<T>(tenant:string, variant:string, location:string, load:()=>PromiseLike<{data:T|null;error:unknown}>) {
  const key=JSON.stringify([tenant,location,variant]);
  const hit=cache.get(key);
  if(hit && hit.until>Date.now()) return structuredClone(hit.rows as T);
  // Never share an unresolved authorization-dependent result. Invalidation
  // while a read is outstanding must also discard that read.
  const entry={until:0,rows:undefined as unknown};
  if(cache.size>=512) cache.delete(cache.keys().next().value!);
  cache.set(key,entry);
  const {data,error}=await load();
  if(error || !data) throw error ?? Error('Schedule settings unavailable. Please retry.');
  entry.rows=structuredClone(data);
  entry.until=Date.now()+5000;
  return data;
}
