import LeadBookingClient from "../../../components/crm/LeadBookingClient";

export default async function LeadBookingPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <LeadBookingClient slug={slug} />;
}
