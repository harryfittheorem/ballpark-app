export interface OwnerMember {
  id: string; kidId: string; name: string; age: string; parent: string; parentEmail: string;
  parentPhone: string | null; program: string; planType: 'eft' | 'otc'; status: string;
  engagementScore: number; churnRisk: 'low' | 'medium' | 'high'; lastSession: string;
  nextCharge: string; mrr: number; lifetime: number; joinedDate: string;
  cardLast4: string | null; cardBrand: string | null; cardExpMonth: number | null; cardExpYear: number | null;
  riskReason?: string; cancelRequestedAt?: string | null; competitionLevel?: string;
  pauseEnd?: string | null; sessionsRemaining?: number | null;
}
