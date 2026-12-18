/**
 * A text is how the guardian finishes on their own phone. It is not a
 * signature, so it must not create a family_waivers row or a membership.
 */
export const TEXT_WAIVER_NOT_A_SIGNATURE =
  'A text is not a signature. Have them sign on this phone. Nothing was enrolled.';

export type EnrollWaiverDecision =
  | { ok: true; waiverSigned: true }
  | { ok: false; status: 422; enrolled: false; waiverSigned: false; error: string };

export function assessEnrollWaiver(body: {
  signature_image_data?: string;
  waiver_delivery?: string;
}): EnrollWaiverDecision {
  const signature = body.signature_image_data;
  if (body.waiver_delivery === 'text' && !signature) {
    return {
      ok: false,
      status: 422,
      enrolled: false,
      waiverSigned: false,
      error: TEXT_WAIVER_NOT_A_SIGNATURE,
    };
  }
  if (
    typeof signature !== 'string' ||
    signature.length > 1_500_000 ||
    !signature.startsWith('data:image/png;base64,')
  ) {
    return {
      ok: false,
      status: 422,
      enrolled: false,
      waiverSigned: false,
      error: 'A PNG signature is required (maximum 1 MB)',
    };
  }
  return { ok: true, waiverSigned: true };
}
