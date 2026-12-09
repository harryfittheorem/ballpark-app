import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { defaultPublicFormStore } from "@/lib/crm/forms-http";
import type { LeadFormSurface } from "@/lib/crm/forms-types";
import PublicLeadFormClient from "@/components/crm/PublicLeadFormClient";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ preview?: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const { preview } = await searchParams;
  try {
    const form = await defaultPublicFormStore.getBySlug(slug, preview === "1");
    if (!form) return { title: "Lead Form" };
    return {
      title: `${form.name} — ${form.tenant_name}`,
      description: form.subheadline || `Submit an inquiry to ${form.location_name}.`,
    };
  } catch {
    return { title: "Lead Form" };
  }
}

export default async function PublicLeadFormPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ preview?: string; embed?: string; surface?: string }>;
}) {
  const { slug } = await params;
  const { preview, embed, surface } = await searchParams;

  let form;
  try {
    form = await defaultPublicFormStore.getBySlug(slug, preview === "1");
  } catch {
    notFound();
  }
  if (!form) notFound();

  const surfaceOverride =
    surface === "gold-glass" || surface === "light-site" || surface === "dark-site"
      ? (surface as LeadFormSurface)
      : undefined;

  const safeForm = {
    id: form.id,
    name: form.name,
    slug: form.slug,
    headline: form.headline,
    subheadline: form.subheadline,
    submit_label: form.submit_label,
    fields: form.fields,
    styling: form.styling,
    post_submit: form.post_submit,
    location_name: form.location_name,
    tenant_name: form.tenant_name,
    tenant_slug: form.tenant_slug,
    custom_definitions: form.custom_definitions,
  };

  return (
    <PublicLeadFormClient
      form={safeForm}
      preview={preview === "1"}
      embedded={embed === "1"}
      surfaceOverride={surfaceOverride}
    />
  );
}
