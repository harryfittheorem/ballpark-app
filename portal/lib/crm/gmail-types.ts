export type GmailLink = { email: string; thread_id: string };
export type GmailMessage = {
  id: string; thread_id: string; thread_label: string; from: string;
  subject: string; text: string; status: string; direction: string; received_at: number;
};
export type GmailAttempt = { id: string; status: string; message_id: string; created_at: string };
export type GmailStatus = {
  readiness?: import('./channel-readiness').ChannelReadiness;
  setup_ready?: boolean;
  revocation_confirmed?: boolean;
  checked_at?: string;
  can_manage: boolean; platform_ready: boolean; callback_url: string; revision: number;
  state: string; mailbox: string | null; links: GmailLink[]; error?: string;
  policy?: {start_hour:number;end_hour:number;daily_cap:number;approval:string};
  threads: { id: string; label: string }[]; messages: GmailMessage[]; attempts: GmailAttempt[];
};
