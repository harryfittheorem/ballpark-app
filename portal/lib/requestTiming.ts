import {areaFor} from './monitoring/areas';
import {record,startMonitoring} from './monitoring/queue';
import { subscribe } from 'node:diagnostics_channel';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { traces, rememberTiming, type Trace } from './performance';
const round = (n: number) => Math.round(n * 10) / 10;
const known = new Set('api owner hq admin coach login staff agents tokens mcp assistant members families dashboard schedule payments calendar crm contacts suite sales health training book auth logout custom-data calls calendars ai-bots directory timings'.split(' '));
function route(url: string) {
  const out = [];
  for (const part of url.split('?')[0].split('/').filter(Boolean)) {
    if (!known.has(part)) { out.push(':path'); break; }
    out.push(part);
  }
  return '/' + out.join('/');
}
export function install() {
  const root = globalThis as typeof globalThis & { timingInstalled?: boolean };
  if (root.timingInstalled) return;
  root.timingInstalled = true;
  startMonitoring();
  let first=true;
  subscribe('http.server.request.start', (msg) => {
    const { request, response: res } = msg as {request: IncomingMessage; response: ServerResponse};
    const url = request.url ?? '/';
    if (url.startsWith('/_next/')) return;
    const kind = url.startsWith('/api/') ? 'api' : request.headers['next-action'] ? 'action'
      : request.headers.rsc ? 'rsc' : request.headers.accept?.includes('text/html') ? 'document' : 'other';
    const start = performance.now();
    const cold=first;first=false;
    const t: Trace = {role:'unknown', memo:new Map(), auth:0,live:0,db:0,calls:0,verifies:0,lookups:0,busy:0,since:0,waiting:0};
    traces.enterWith(t);
    let headersMs: number | null = null;
    const metrics = () => {
      const now = performance.now();
      // Wall time outside observed database waits (overlaps counted once), not CPU time.
      const render = now-start-t.waiting-(t.busy ? now-t.since : 0);
      return {auth:round(t.auth),live:round(t.live),db:round(t.db),render:round(render),total:round(now-start)};
    };
    let serverTiming: string | null = null;
    // Next pipes streams through write, ends bodyless replies directly and
    // can flush headers explicitly. Preserve overloads, callbacks and backpressure.
    for (const method of ['writeHead','flushHeaders','write','end'] as const) {
      const original = res[method];
      Object.defineProperty(res, method, { configurable:true, writable:true, value(...args: unknown[]) {
        if (!res.headersSent && (headersMs === null || method === 'writeHead')) {
          const m = metrics(); headersMs = m.total;
          serverTiming = Object.entries(m).map(([k,v]) => `${k};dur=${v}`+(k==='db'?`;desc="${t.calls} queries"`:'')).join(', ');
          res.setHeader('Server-Timing', serverTiming);
        }
        return Reflect.apply(original,res,args);
      }});
    }
    res.once('close', () => {
      t.memo.clear();
      const sample = {route:route(url),kind,role:t.role,status:res.statusCode,finished:res.writableFinished,headersMs,...metrics(),queries:t.calls,verifies:t.verifies,lookups:t.lookups};
      const area=areaFor(sample.route);
      if(cold)record('cold',area,sample.total+((globalThis as typeof globalThis & {portalBootMs?:number}).portalBootMs??0));
      if(kind==='document' && sample.finished && sample.status===200 && t.role!=='unknown' && headersMs!==null)record('origin',area,headersMs);
      if(t.calls && kind==='document')record('database',area,sample.db);
      rememberTiming({...sample, at:Date.now(), serverTiming});
      console.info(JSON.stringify({event:'portal_request',...sample}));
    });
  });
  const pending = new WeakMap<object, (status?:number) => void>();
  subscribe('undici:request:create', msg => {
    const t = traces.getStore(); if (!t) return;
    const {request:r} = msg as {request:{path:string}};
    const path = r.path.split('?')[0];
    if(path.startsWith('/rest/v1/rpc/portal_record_metrics'))return;
    const kind = path === '/auth/v1/user' ? 'auth' : path === '/rest/v1/rpc/agent_live_access' ? 'live' : path.startsWith('/rest/v1/') ? 'db' : null;
    if (!kind) return;
    if (kind === 'auth') t.verifies++; else if (kind === 'live') t.lookups++; else t.calls++;
    const start = performance.now();
    if (!t.busy++) t.since=start;
    pending.set(r, status => {
      const end=performance.now(); t[kind]+=end-start;
      if (!--t.busy) t.waiting+=end-t.since;
      pending.delete(r);
      if(path==='/rest/v1/rpc/agent_live_access_batch' && status===404)record('batch404','agents',1);
      const snapshot=path.match(/^\/rest\/v1\/rpc\/crm_(contacts|sales|suite)_snapshot(?:_json)?$/);
      if(snapshot && status && status>=200 && status<300)record('snapshot',snapshot[1],end-start);
    });
  });
  for (const event of ['headers','error']) subscribe('undici:request:'+event, msg => {
    const {request,response}=msg as {request:object;response?:{statusCode:number}};
    pending.get(request)?.(response?.statusCode);
  });
}
