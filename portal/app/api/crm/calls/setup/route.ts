import { ownerRoute } from '@/lib/owner/scope';
import { voiceSetupHandler } from "@/lib/crm/voice-setup";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const GET = ownerRoute(voiceSetupHandler, { crm: true });
export const POST = ownerRoute(voiceSetupHandler, { crm: true });
