import { assertUUID } from "./local";

export interface EvaluationServiceClient {
  rpc(name: string, args: Record<string, unknown>): Promise<{
    data: unknown;
    error: { message: string; code?: string } | null;
  }>;
}

export async function setEvaluationService(client: EvaluationServiceClient, locationId: string, sessionTypeId: string) {
  const location = assertUUID(locationId);
  const sessionType = assertUUID(sessionTypeId);
  const { data, error } = await client.rpc("crm_calendar_set_evaluation_service", {
    p_location: location,
    p_session_type: sessionType,
  });
  if (error) {
    if (error.code === "PGRST202" || /schema cache|could not find the function/i.test(error.message)) {
      throw new Error("Appointment service setup is not available yet.");
    }
    throw new Error(error.message);
  }
  return data;
}
