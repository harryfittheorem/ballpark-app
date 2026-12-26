import { ownerRoute } from '@/lib/owner/scope';
import { crmContext } from "@/lib/crm/context";
import { applicationOrigin } from "@/lib/crm/connections";
import { callingHandlers } from "@/lib/crm/calling";
import { callCommand, callTarget, hangupContactCall, readCalling, startContactCall } from "@/lib/crm/callingStore";
import { checkRateLimit } from "@/lib/rateLimit";
import { readVoiceCalling, startVoiceCalling, hangupVoiceCalling } from "@/lib/crm/voice-calling";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const handlers = callingHandlers({
  context: crmContext, read: readVoiceCalling, start: startContactCall, startVoice:startVoiceCalling,hangupVoice:hangupVoiceCalling,execute: callCommand,
  target: callTarget, hangup: hangupContactCall, origin: applicationOrigin,
  limit: actor => checkRateLimit(`crm-call-control:${actor}`, 30, 60000).allowed,
});
export const GET = ownerRoute(handlers.GET, { crm: true });
export const POST = ownerRoute(handlers.POST, { crm: true });
