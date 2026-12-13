export type ConversationMessage = {
  id:string; body:string; subject?:string; status:string; created_at:string;
  direction:string; historical?:boolean; attemptId?:string;
  workflow_id?:string|null; workflow_run_id?:string|null; bulk_batch_id?:string|null;
  workflow_name?:string|null; bulk_batch_name?:string|null;
};

/** Read-only old history never becomes queued work in the new transport. */
export function mergeConversationHistory(history:ConversationMessage[],current:ConversationMessage[]) {
  const currentIds=new Set(current.map(message=>message.id));
  const messages=new Map<string,ConversationMessage>();
  for(const message of history) {
    if(message.attemptId && currentIds.has(message.attemptId))continue;
    messages.set(`history:${message.id}`,{...message,historical:true});
  }
  for(const message of current)messages.set(`current:${message.id}`,message);
  return [...messages.values()].sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at) || a.id.localeCompare(b.id));
}
