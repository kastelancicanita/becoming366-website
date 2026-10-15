import { isAnniversaryRecurring, type TemplateConfig } from "./collection-slots";

export interface SafeEntitlementSummary {
  display_title: string;
  product_label: string;
  purchase_month_year: string;
  progress_label: string;
}

function productLabelFromMechanism(
  collectionMechanism: string | null | undefined,
  templateConfig: TemplateConfig | null | undefined,
): string {
  if (collectionMechanism === "SINGLE" || !collectionMechanism) {
    return "Single letter";
  }
  if (collectionMechanism === "FIXED_MILESTONES") {
    return "Birthday collection";
  }
  if (collectionMechanism === "RECURRING") {
    return isAnniversaryRecurring(templateConfig)
      ? "Anniversary collection"
      : "Recurring birthday collection";
  }
  if (collectionMechanism === "FREE_COLLECTION") {
    return "5 Letters for the Future";
  }
  return "Letter Vault purchase";
}

export function formatPurchaseMonthYear(createdAt: string): string {
  const date = new Date(createdAt);
  return date.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function buildSafeEntitlementSummary(row: {
  display_title: string | null;
  product_type: string;
  collection_mechanism: string | null;
  template_config: Record<string, unknown> | null;
  letters_used: number;
  letters_allowed: number;
  created_at: string;
}): SafeEntitlementSummary {
  const productLabel = productLabelFromMechanism(
    row.collection_mechanism,
    (row.template_config as TemplateConfig | null) ?? undefined,
  );
  return {
    display_title: row.display_title?.trim() || productLabel,
    product_label: productLabel,
    purchase_month_year: formatPurchaseMonthYear(row.created_at),
    progress_label: `${row.letters_used} of ${row.letters_allowed} letters sealed`,
  };
}
