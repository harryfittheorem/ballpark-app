import { ownerRoute } from '@/lib/owner/scope';
import { voiceSessionHandler } from "@/lib/crm/voice-http";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const POST = ownerRoute((request:Request)=>voiceSessionHandler(request,true), { crm: true });
