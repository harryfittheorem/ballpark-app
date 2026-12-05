import type { CallAgentMode, CallMethod, CallReadiness } from "./calling-types";

export type VoiceCapabilities = Record<"browser" | "listen" | "speak" | "recording" | "transcription", CallReadiness>;
export type VoiceConsent = {
  listening: boolean; speaking: boolean; recording: boolean; post_transcript: boolean;
  evidence: string; policy_version: string; at: string;
};
export type VoiceMessage = {
  id: string; kind: "staff" | "suggestion" | "public_candidate" | "recap" | "followup" | "error";
  text: string; at: string; epoch: number;
};
export type VoiceUtterance = {
  id: string; speaker: "staff" | "customer" | "agent"; text: string;
  at: string; final: boolean; offset_ms: number | null;
};
export type VoiceProposal = {
  id: string; payload_hash: string; review_version: number; status: "proposed" | "confirmed" | "conflict" | "cancelled" | "unknown";
  details: { calendar: string; timezone: string; duration: number; starts_at: string; contact: string; athlete: string; location: string };
  booking_id?: string; error?: string;
};
export type VoiceRecording = { id: string; speaker: "staff" | "customer"; status: string; duration_seconds: number | null };
export type VoiceSession = {
  id: string; actor_id: string; location_id: string; thread_id: string;
  method: CallMethod; requested_mode: CallAgentMode; mode: CallAgentMode; epoch: number;
  phase: "waiting" | "ringing" | "connected" | "ended" | "unknown";
  listening: boolean; speech_silenced: boolean; paused: boolean; simulated: boolean;
  consent: VoiceConsent | null; policy_version: string; disclosure: string;
  created_at: string; expires_at: string; ended_at: string | null;
  deleted_at: string | null; deletion_pending: boolean; agent_ready?: boolean;
  requested_recording?: boolean; requested_transcript?: boolean;
  messages: VoiceMessage[]; transcript: VoiceUtterance[]; proposals: VoiceProposal[];
  recordings: VoiceRecording[]; pending_jobs: number; transcript_version: number;
  notice: string | null; cleanup_error?:string|null;
};
export type VoiceSetup = {
  configured: boolean; enabled: boolean; manager: boolean; state: string;
  policy_version: string; disclosure: string; retention_days: number;
  speech_approved: boolean; recording_approved: boolean; real_context_approved: boolean;
  reason: string | null;
};
export type BrowserCallCredential = { token: string; permit: string; call_id: string; expires_at: string };
export type VoiceAction =
  | { action: "consent"; listening: boolean; speaking: boolean; recording: boolean; post_transcript: boolean; evidence: string; policy_version: string }
  | { action: "mode"; mode: CallAgentMode }
  | { action: "pause" | "resume" | "remove" | "recap" | "delete" }
  | { action: "silence"; silenced: boolean }
  | { action: "ask"; text: string }
  | { action: "speak"; message_id: string; expected_text: string }
  | { action: "availability"; calendar_id: string; date: string }
  | { action: "prepare_booking"; calendar_id: string; starts_at: string }
  | { action: "confirm"; proposal_id: string; payload_hash: string; review_version: number };
