'use client';

import { useState } from 'react';
import { Button, Table, Td, Th, Tr } from '@/components/ui';

type Hour = {hour:string; area:string; region:string; metric:string; n:number; p50:number; p95:number; maximum:number};
const labels:Record<string,string> = {
  database:'DB time per document', origin:'Origin to headers', TTFB:'Browser TTFB',
  LCP:'Largest contentful paint', INP:'Interaction to next paint', CLS:'Layout shift',
  batch404:'Agent batch 404', snapshot:'CRM snapshot', jobFailure:'Job failure',
  jobDuration:'Job duration', cold:'First process response',
};
const deliveryLabels:Record<string,string> = {
  'missing-recipient':'Alerts are off. Configure PORTAL_ALERT_EMAIL for the HQ operations inbox.',
  'delivery-failed':'Alert delivery failed. Check the email service and recipient settings.',
  'provider-accepted':'The email provider accepted an alert. Inbox delivery is not confirmed.',
};
const storageLabels:Record<string,string> = {
  'storage-unavailable':'Recent metrics could not be saved. Check the monitoring database connection.',
  'queue-full':'Monitoring capacity was exceeded. Some samples are missing.',
  recovered:'Metrics are saving again after an earlier interruption. Some samples from that time may be missing.',
};
const size=24;
export default function PerformanceHistory(){
  const [report,setReport]=useState<{hours:Hour[];storage:string;delivery:string}>();
  const [loading,setLoading]=useState(false);
  const [failed,setFailed]=useState(false);
  const [metric,setMetric]=useState('database');
  const [page,setPage]=useState(0);
  const rows=report?.hours.filter(row=>row.metric===metric)??[];
  async function refresh(){
    setLoading(true);setFailed(false);setReport(undefined);setPage(0);
    try{
      const res=await fetch('/api/hq/timings?hourly=1',{cache:'no-store',redirect:'error'});
      if(!res.ok)throw Error();
      const body=await res.json();
      if(!Array.isArray(body.hours))throw Error();
      setReport(body);
    }catch{setFailed(true);}finally{setLoading(false);}
  }
  return <div id="portal-performance" className="space-y-3 text-sm">
    <div className="flex items-center justify-between gap-3 flex-wrap">
      <p>Hourly measurements · Last 30 days · UTC</p>
      <Button variant="secondary" size="sm" loading={loading} onClick={refresh}>{report?'Refresh':'Load history'}</Button>
    </div>
    {failed && <p role="alert">Performance history could not load. Nothing changed. Retry with an active HQ account.</p>}
    {report && <>
      {storageLabels[report.storage] && <p role="status">{storageLabels[report.storage]}</p>}
      <p role="status">{deliveryLabels[report.delivery]??'Email delivery has not been verified on this instance.'}</p>
      <label>Measurement <select className="ui-input" value={metric} onChange={e=>{setPage(0);setMetric(e.target.value);}}>
        {Object.entries(labels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select></label>
      {metric==='database' && <p>Database time sums overlapping queries. “Unobserved” means the server’s region was unavailable, not that the database moved.</p>}
      {!rows.length ? <p>No samples for this measurement yet.</p> : <>
        <div className="overflow-x-auto"><Table>
          <thead><Tr><Th>Hour (UTC)</Th><Th>Area</Th>{metric==='database' && <Th>Serving region</Th>}<Th>Samples</Th>
            {!['jobFailure','batch404'].includes(metric) && <><Th>Median{metric==='CLS'?'':' (ms)'}</Th><Th>p95</Th><Th>Max</Th></>}
          </Tr></thead>
          <tbody>{rows.slice(page*size,(page+1)*size).map(row=><Tr key={row.hour+row.area+row.region}>
            <Td>{new Date(row.hour).toISOString().slice(0,13).replace('T',' ')}:00</Td><Td>{row.area}</Td>
            {metric==='database' && <Td>{row.region}</Td>}<Td>{row.n}</Td>
            {!['jobFailure','batch404'].includes(metric) && <><Td>{row.p50}</Td><Td>{row.p95}</Td><Td>{row.maximum}</Td></>}
          </Tr>)}</tbody>
        </Table></div>
        {rows.length>size && <div className="flex justify-between items-center">
          <Button size="sm" variant="secondary" disabled={!page} onClick={()=>setPage(page-1)}>Newer</Button>
          <span>{page+1} / {Math.ceil(rows.length/size)}</span>
          <Button size="sm" variant="secondary" disabled={(page+1)*size>=rows.length} onClick={()=>setPage(page+1)}>Older</Button>
        </div>}
      </>}
    </>}
  </div>;
}
