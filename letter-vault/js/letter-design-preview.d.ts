export interface LetterDesignRenderInput {
  design?: string;
  dear?: string;
  body?: string;
  deliveryAt?: string;
  dateLine?: string;
  myself?: boolean;
  senderName?: string | null;
  noticeUrl?: string | null;
  /** UI language from LvI18n / purchaser locale; defaults to English. */
  lang?: string | null;
  locale?: string | null;
  lead?: string;
  introBody?: string;
}

interface LetterDesignApi {
  renderPreview(input: LetterDesignRenderInput): string;
  normalizeLang(lang?: string | null): "en" | "hr";
}

declare const letterDesign: LetterDesignApi;
export default letterDesign;
