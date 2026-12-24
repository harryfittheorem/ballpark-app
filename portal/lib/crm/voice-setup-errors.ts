/**
 * Voice setup failure handling (browser calling provisioning).
 * A definite Twilio refusal (4xx) created nothing, so setup may be retried;
 * a timeout or 5xx might have created something, so it stays "unknown".
 */
export type ProvisionTrack = { created: boolean; uncertain: boolean };

/** State recorded after a failed setup: "failed" only when nothing could exist in Twilio. */
export function setupFailureState(track: ProvisionTrack): "failed" | "unknown" {
  return track.created || track.uncertain ? "unknown" : "failed";
}

/** Plain message for a Twilio refusal. Uses only Twilio's public code and message. */
export function twilioRefusalMessage(status: number, body: unknown): string {
  const data = (body && typeof body === "object" ? body : {}) as { code?: unknown; message?: unknown };
  const code = typeof data.code === "number" || typeof data.code === "string" ? String(data.code) : "";
  const raw = typeof data.message === "string" ? data.message.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  const reason = raw || `HTTP ${status}`;
  return `Twilio refused the voice setup${code ? ` (error ${code})` : ""}: ${reason}. Nothing was created, so you can fix this in Twilio and try again.`;
}
