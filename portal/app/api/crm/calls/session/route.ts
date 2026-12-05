import { voiceSessionHandler } from "@/lib/crm/voice-http";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const GET=(request:Request)=>voiceSessionHandler(request);
export const POST=(request:Request)=>voiceSessionHandler(request);
