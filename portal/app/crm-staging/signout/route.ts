import { stagingLogout } from '@/lib/crm/staging';
export async function POST(request:Request) {
  const logout=await stagingLogout(request);
  return new Response(null,{status:303,headers:{Location:'/crm-staging/login','Set-Cookie':logout.headers.get('Set-Cookie')||'', 'Cache-Control':'no-store'}});
}
