import { isAnniversaryRecurring, type TemplateConfig } from "./collection-slots";
import {
  normalizeEmailLocale,
  type EmailLocale,
} from "./email-locale";

export interface SafeEntitlementSummary {
  display_title: string;
  product_label: string;
  purchase_month_year: string;
  progress_label: string;
}

function productLabelFromMechanism(
  collectionMechanism: string | null | undefined,
  templateConfig: TemplateConfig | null | undefined,
  locale: EmailLocale,
): string {
  const hr = locale === "hr";
  if (collectionMechanism === "SINGLE" || !collectionMechanism) {
    return hr ? "Jedno pismo" : "Single letter";
  }
  if (collectionMechanism === "FIXED_MILESTONES") {
    return hr ? "Kolekcija za rođendan" : "Birthday collection";
  }
  if (collectionMechanism === "RECURRING") {
    return isAnniversaryRecurring(templateConfig)
      ? hr
        ? "Kolekcija za godišnjicu"
        : "Anniversary collection"
      : hr
        ? "Ponavljajuća kolekcija za rođendan"
        : "Recurring birthday collection";
  }
  if (collectionMechanism === "FREE_COLLECTION") {
    return hr ? "5 pisama za budućnost" : "5 Letters for the Future";
  }
  return hr ? "Kupnja The Letter Vaulta" : "Letter Vault purchase";
}

export function formatPurchaseMonthYear(
  createdAt: string,
  locale: EmailLocale = "en",
): string {
  const date = new Date(createdAt);
  return date.toLocaleDateString(locale === "hr" ? "hr-HR" : "en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function buildSafeEntitlementSummary(
  row: {
    display_title: string | null;
    product_type: string;
    collection_mechanism: string | null;
    template_config: Record<string, unknown> | null;
    letters_used: number;
    letters_allowed: number;
    created_at: string;
  },
  locale?: EmailLocale | string | null,
): SafeEntitlementSummary {
  const lang = normalizeEmailLocale(locale);
  const productLabel = productLabelFromMechanism(
    row.collection_mechanism,
    (row.template_config as TemplateConfig | null) ?? undefined,
    lang,
  );
  const progress =
    lang === "hr"
      ? `${row.letters_used} od ${row.letters_allowed} pisama zapečaćeno`
      : `${row.letters_used} of ${row.letters_allowed} letters sealed`;
  return {
    display_title: row.display_title?.trim() || productLabel,
    product_label: productLabel,
    purchase_month_year: formatPurchaseMonthYear(row.created_at, lang),
    progress_label: progress,
  };
}
