import {buildEmailSender,sendResendEmail} from '../email';
const reasons={ttfb:'Signed-in browser TTFB p95 exceeded budget for 15 consecutive minutes',snapshot:'CRM snapshot p95 exceeded 2 seconds',batch404:'Agent batch access returned HTTP 404',cold:'A cold response exceeded 3 seconds',jobFailure:'A CRM job failed'};
export type Alert = {reason:keyof typeof reasons;area:string};
export function recipientReady(recipient=process.env.PORTAL_ALERT_EMAIL){
  return !!recipient && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(recipient);
}
// The same reason, area and window produce identical requests across replicas.
export async function sendAlert(alert:Alert,now=Date.now(),test=false){
  const to=test?'delivered+clubhouse-monitor@resend.dev':process.env.PORTAL_ALERT_EMAIL;
  if(!to || !recipientReady(to) || !Object.hasOwn(reasons,alert.reason) || !/^[a-z]+$/.test(alert.area)) return false;
  const subject=test?'Clubhouse · Synthetic monitoring test':`Clubhouse · ${alert.area} performance alert`;
  const url='https://ih.fittcoaching.ai/hq/settings#portal-performance';
  const text=(test?'Test only. No live incident. ':'')+reasons[alert.reason]+` (${alert.area}). Review hourly performance in HQ Settings and check the portal logs.`;
  const bucket=Math.floor(now/900000);
  const result=await sendResendEmail({...buildEmailSender({businessName:'Clubhouse HQ'}),to,subject,text:`${text} ${url}`,html:`<p>${text}</p><p><a href="${url}">Open HQ performance history</a></p>`},
    {idempotencyKey:`clubhouse-${test?'test':'live'}-${bucket}-${alert.reason}-${alert.area}`,signal:AbortSignal.timeout(8000),privateLog:true});
  return result.ok;
}
