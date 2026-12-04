import LeadBookingClient from "../../../components/crm/LeadBookingClient";
import { PublicThemeScope } from "@/components/glass/PublicThemeScope";

export default async function LeadBookingPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <PublicThemeScope><LeadBookingClient slug={slug} /></PublicThemeScope>;
}
