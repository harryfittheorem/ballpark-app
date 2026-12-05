export type CRMOperator = { id: string; name: string; role: string };
export type CRMNumber = {
  sid: string; phone: string; name: string; sms: boolean; voice: boolean;
  sms_url: string; voice_url: string; sms_method: string; voice_method: string;
  sms_application_sid: string; voice_application_sid: string; trunk_sid: string;
};
export type ConnectionInfo = {
  generation?: string; sms_sender?: string; sms_number_sid?: string; sms_callback_url?: string; sms_routing_pending?: boolean;
  provider: 'twilio'; revision: number; state: string; account_name?: string;
  account_type?: string; account_status?: string; account_hint?: string;
  numbers?: CRMNumber[]; number_sid?: string; sender?: string; callback_url?: string;
  checked_at?: string; routed_at?: string; error?: string; registration?: string;
  policy?: { start_hour: number; end_hour: number; daily_cap: number; approval: string };
};
export type CRMConnections = {
  readiness?: import('./channel-readiness').ChannelReadiness;
  setup_ready?: boolean;
  can_manage: boolean; operators: CRMOperator[]; connection: ConnectionInfo | null;
  actor_id: string; saved_operator_id: string | null;
  callback_url: string; storage_ready: boolean; staging: boolean;
  gmail: { state: string; message: string };
  meta: { state: string; message: string };
  model: { state: string; message: string };
};
