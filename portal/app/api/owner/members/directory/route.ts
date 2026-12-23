import {ownerRoute} from '@/lib/owner/scope';
import {requireOwnerContext} from '@/lib/ownerAccess';
import {memberPage} from '@/lib/owner/memberPage';

export const POST = ownerRoute(async (request:Request) => {
  const {tenantId} = await requireOwnerContext();
  try {
    return Response.json(await memberPage(tenantId,await request.json()),{headers:{'Cache-Control':'no-store'}});
  } catch {
    return Response.json({error:'Members could not be loaded. Nothing changed. Please retry.'},{status:503});
  }
});
