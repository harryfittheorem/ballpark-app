import { subscribe } from 'node:diagnostics_channel';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { traces, type Trace } from './performance';
const round = (n: number) => Math.round(n * 10) / 10;
const known = new Set('api owner hq admin coach login staff agents tokens mcp assistant members families dashboard schedule payments calendar crm contacts suite sales health training book auth logout'.split(' '));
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
  subscribe('http.server.request.start', (msg) => {
    const { request, response: res } = msg as {request: IncomingMessage; response: ServerResponse};
    const url = request.url ?? '/';
    if (url.startsWith('/_next/')) return;
    const start = performance.now();
    const t: Trace = {role:'unknown', memo:new Map(), auth:0,live:0,db:0,calls:0,verifies:0,lookups:0,busy:0,since:0,waiting:0};
    traces.enterWith(t);
    let headersMs: number | null = null;
    const metrics = () => {
      const now = performance.now();
      // Wall time outside observed database waits (overlaps counted once), not CPU time.
      const render = now-start-t.waiting-(t.busy ? now-t.since : 0);
      return {auth:round(t.auth),live:round(t.live),db:round(t.db),render:round(render),total:round(now-start)};
    };
    const original = res.writeHead;
    res.writeHead = function (...args: Parameters<typeof original>) {
      if (!res.headersSent) {
        const m = metrics(); headersMs = m.total;
        res.setHeader('Server-Timing', Object.entries(m).map(([k,v]) => `${k};dur=${v}`+(k==='db'?`;desc="${t.calls} queries"`:'')).join(', '));
      }
      return Reflect.apply(original,res,args);
    } as typeof original;
    res.once('close', () => {
      t.memo.clear();
      console.info(JSON.stringify({event:'portal_request',route:route(url),role:t.role,status:res.statusCode,finished:res.writableFinished,headersMs,...metrics(),queries:t.calls,verifies:t.verifies,lookups:t.lookups}));
    });
  });
  const pending = new WeakMap<object, () => void>();
  subscribe('undici:request:create', msg => {
    const t = traces.getStore(); if (!t) return;
    const {request:r} = msg as {request:{path:string}};
    const path = r.path.split('?')[0];
    const kind = path === '/auth/v1/user' ? 'auth' : path === '/rest/v1/rpc/agent_live_access' ? 'live' : path.startsWith('/rest/v1/') ? 'db' : null;
    if (!kind) return;
    if (kind === 'auth') t.verifies++; else if (kind === 'live') t.lookups++; else t.calls++;
    const start = performance.now(); if (!t.busy++) t.since=start;
    pending.set(r, () => {
      const end=performance.now(); t[kind]+=end-start;
      if (!--t.busy) t.waiting+=end-t.since;
      pending.delete(r);
    });
  });
  for (const event of ['headers','error']) subscribe('undici:request:'+event, msg => pending.get((msg as {request:object}).request)?.());
}
