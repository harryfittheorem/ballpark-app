#!/usr/bin/env python3
# Local cold-start timing against a DISPOSABLE production build of the portal.
# Usage: measure-portal-cold-start.py <portal copy> <runs> <warm|evicted> [cpus]
# Build the copy first with loopback placeholder settings (see
# docs/performance/clubhouse-cold-start.md). Starts on port 5193 with no real
# credentials; only unauthenticated requests, so no backend is needed.
# 'evicted' drops the copy's files from the disk cache (no effect on tmpfs).
import os,sys,time,subprocess,statistics,urllib.request,json,pathlib,signal
portal,runs,cache=os.path.abspath(sys.argv[1]),int(sys.argv[2]),sys.argv[3]
cpus=sys.argv[4] if len(sys.argv)>4 else None
env={'PATH':os.environ['PATH'],'HOME':os.environ['HOME'],'NEXT_TELEMETRY_DISABLED':'1','NEXT_PUBLIC_SUPABASE_URL':'http://127.0.0.1:5198','NEXT_PUBLIC_SUPABASE_ANON_KEY':'fixture','SUPABASE_SERVICE_ROLE_KEY':'fixture'}
def evict():
    os.sync()
    for d,_,fs in os.walk(portal):
        for f in fs:
            p=os.path.join(d,f)
            if os.path.islink(p): continue
            fd=os.open(p,os.O_RDONLY); os.posix_fadvise(fd,0,0,os.POSIX_FADV_DONTNEED); os.close(fd)
class N(urllib.request.HTTPRedirectHandler):
    def redirect_request(*a): return None
op=urllib.request.build_opener(N)
def get(path):
    s=time.perf_counter()
    try: r=op.open('http://127.0.0.1:5193'+path,timeout=30); code=r.status; r.read()
    except urllib.error.HTTPError as e: code=e.code; e.read()
    return code,(time.perf_counter()-s)*1000
rows=[]
for i in range(runs):
    assert cache in ('warm','evicted')
    if cache=='evicted': evict()
    cmd=['node','scripts/start.cjs','-p','5193']
    if cpus: cmd=['taskset','-c',cpus]+cmd
    s=time.perf_counter()
    p=subprocess.Popen(cmd,cwd=portal,env=env,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True)
    try:
        for line in p.stdout:
            if line.startswith('Portal ready'): break
        else: raise SystemExit('server failed')
        row={'boot':(time.perf_counter()-s)*1000}
        row['status'],row['first']=get('/')            # what the publish health probe requests
        row['login_status'],row['login_first']=get('/login')
        row['warm']=[get(x)[1] for _ in range(10) for x in ('/','/login')]
        rows.append(row)
    finally:
        p.send_signal(signal.SIGKILL); p.wait()
def s(v): return f"median {statistics.median(v):.0f} min {min(v):.0f} max {max(v):.0f}"
print(f'{portal} cache={cache} cpus={cpus or "all"} n={runs}')
print('  boot          ',s([r['boot'] for r in rows]))
print('  first /       ',s([r['first'] for r in rows]),'status',sorted({r['status'] for r in rows}))
print('  first /login  ',s([r['login_first'] for r in rows]),'status',sorted({r['login_status'] for r in rows}))
w=[x for r in rows for x in r['warm']]
print(f'  warm n={len(w)}    ',s(w))
tot=[r['boot']+r['first'] for r in rows]
print('  boot+first    ',s(tot),f'over 3000ms: {sum(t>3000 for t in tot)}/{runs}')
