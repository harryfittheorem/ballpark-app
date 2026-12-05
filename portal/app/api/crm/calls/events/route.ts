import { voiceIngress } from "@/lib/crm/voice-ingress";
export const dynamic="force-dynamic";
export const runtime="nodejs";
export const POST=(request:Request)=>voiceIngress(request,"events");
