/** One dynamic membership agreement, with separate documents only for the named plan types. */

export type AgreementKind = 'membership' | 'cage-rental' | 'burn-team-special';

export function agreementKindForPlan(planName: string): AgreementKind {
  if (/cage\s*rental/i.test(planName)) return 'cage-rental';
  if (/burn\s*team/i.test(planName)) return 'burn-team-special';
  return 'membership';
}

export function fillAgreement(input: {
  parentName: string;
  athleteName: string;
  planName: string;
  priceLabel: string;
  locationName: string;
}): { kind: AgreementKind; title: string; body: string } {
  const kind = agreementKindForPlan(input.planName);
  const who = `${input.parentName} for ${input.athleteName}`.trim();
  const where = input.locationName ? ` at ${input.locationName}` : '';
  if (kind === 'cage-rental') {
    return {
      kind,
      title: 'Cage rental agreement',
      body: `${who} agrees to the cage rental${where}. Plan: ${input.planName}. Price: ${input.priceLabel}.`,
    };
  }
  if (kind === 'burn-team-special') {
    return {
      kind,
      title: 'Burn Team Special agreement',
      body: `${who} agrees to the Burn Team Special${where}. Plan: ${input.planName}. Price: ${input.priceLabel}.`,
    };
  }
  return {
    kind,
    title: 'Membership agreement',
    body: `${who} agrees to ${input.planName}${where}. Price: ${input.priceLabel}. This agreement is filled from the membership.`,
  };
}
