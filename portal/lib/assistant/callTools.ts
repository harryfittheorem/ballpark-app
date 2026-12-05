import { obj, id, str, type JsonSchema } from "./toolKit";
import { proposeAction } from "./actions";

/** A bound call is a different authority context, never a fabricated owner. */
export type CallAssistantContext = {
  kind: "supervised_call"; callId: string; epoch: number; locationId: string; isolated: boolean;
  run: (name: string, input: Record<string, unknown>) => Promise<unknown>;
};
export type CallAssistantTool = {name:string;title:string;description:string;kind:"read"|"action";inputSchema:JsonSchema};
export const CALL_TOOLS:CallAssistantTool[]=[
  {name:"get_call_booking_options",title:"Call appointment types",kind:"read",
    description:"Read supported lead appointment types and exact bound contact/athlete identity. No other contacts or member records.",
    inputSchema:obj({})},
  {name:"get_call_availability",title:"Call availability",kind:"read",
    description:"Read authoritative slots for a supported calendar and an explicit YYYY-MM-DD in its timezone. Clarify ambiguous dates first.",
    inputSchema:obj({calendar_id:{type:"string"},date:{type:"string"}},["calendar_id","date"])},
  {name:"propose_call_booking",title:"Prepare a call booking",kind:"action",
    description:"Prepare ONE immutable exact-contact appointment review card. This NEVER books. Staff must explicitly confirm the card; customer speech is not confirmation.",
    inputSchema:obj({calendar_id:{type:"string"},starts_at:{type:"string",description:"Exact ISO8601 timestamp WITH timezone offset from authoritative slots."}},["calendar_id","starts_at"])},
];
export async function callScopedTool(ctx:CallAssistantContext,name:string,args:unknown) {
  const tool=CALL_TOOLS.find(t=>t.name===name);
  if(!tool)return {ok:false as const,error:"This tool is not available in a supervised call."};
  const input=args&&typeof args==="object"&&!Array.isArray(args)?args as Record<string,unknown>:{};
  if(Object.keys(input).some(key=>!(key in tool.inputSchema.properties)))return {ok:false as const,error:"Unexpected call tool fields."};
  try {
    if(name!=="get_call_booking_options")id(input,"calendar_id");
    if(name==="get_call_availability") {
      const date=str(input,"date",{required:true,max:10});
      if(!/^\d{4}-\d{2}-\d{2}$/.test(date!))return {ok:false as const,error:"Resolve the exact appointment date and timezone first."};
    }
    if(name==="propose_call_booking")str(input,"starts_at",{required:true,max:40});
    if(name==="propose_call_booking") {
      const proposal=await proposeAction(ctx,{type:"call_booking",calendarId:String(input.calendar_id),startsAt:String(input.starts_at)});
      return {ok:true as const,data:{prepared:proposal.title,details:proposal.details,status:"Shown to staff for confirmation. Not booked."},proposal};
    }
    return {ok:true as const,data:await ctx.run(name,input)};
  } catch{return {ok:false as const,error:"The call tool could not confirm the current data. Clarify the contact/type/time or use the normal calendar."};}
}
