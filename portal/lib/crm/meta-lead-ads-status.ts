// Kept free of server-only imports so browser components can use it.
import type { MetaFieldMapping, MetaFormMappingSummary, MetaFormQuestion } from "./meta-lead-ads-types";

export function computeMetaFormMappingStatus(
  questions: MetaFormQuestion[] = [],
  mappings: MetaFieldMapping[] = []
): MetaFormMappingSummary {
  const totalQuestions = Math.max(questions.length, mappings.length);
  const mappedCount = mappings.filter((m) => m.target_kind !== "ignore").length;
  const reviewCount = mappings.filter((m) => m.confidence === "review").length;
  const hasContactIdentifier = mappings.some(
    (m) =>
      m.target_kind === "standard" &&
      (m.target_key === "phone" || m.target_key === "email" || m.target_key === "adult_name")
  );

  let status: MetaFormMappingSummary["status"] = "mapped";
  if (mappedCount === 0 || !hasContactIdentifier) {
    status = "unmapped";
  } else if (reviewCount > 0) {
    status = "needs_review";
  }

  return {
    status,
    total_questions: totalQuestions,
    mapped_count: mappedCount,
    review_count: reviewCount,
    has_contact_identifier: hasContactIdentifier,
  };
}
