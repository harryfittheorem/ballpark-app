import { ownerRoute } from '@/lib/owner/scope';
import { voiceRecordingHandler } from "@/lib/crm/voice-http";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const GET = ownerRoute(voiceRecordingHandler, { crm: true });
