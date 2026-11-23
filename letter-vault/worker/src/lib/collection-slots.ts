/**
 * Collection slot generation — milestone, recurring, free collection.
 *
 * FIXED_MILESTONES product behavior:
 * 1. Customer enters date of birth, then manually chooses exactly letters_allowed
 *    future birthday ages (any positive whole numbers — no preset list).
 * 2. Delivery dates are calculated as DOB + age years.
 * 3. All ages must be distinct and produce future delivery dates.
 */

export type CollectionMechanism =
  | "SINGLE"
  | "FIXED_MILESTONES"
  | "RECURRING"
  | "FREE_COLLECTION";

export interface RecipientContext {
  relationship?: string;
  custom_label?: string;
  /** FREE_COLLECTION: distinguishes e.g. five daughters (Emma · My daughter). */
  recipient_name?: string;
}

/** Safe display label for dashboards and confirmation emails — never letter body. */
export function formatRecipientDisplayLabel(
  ctx: RecipientContext | null | undefined,
): string | undefined {
  if (!ctx?.relationship?.trim()) return undefined;
  const name = ctx.recipient_name?.trim();
  if (name) return `${name} · ${ctx.relationship.trim()}`;
  return ctx.relationship.trim();
}

export interface SlotDraft {
  slot_index: number;
  moment_label: string;
  delivery_at: string | null;
  recipient_context?: RecipientContext;
}

export interface TemplateConfig {
  milestones?: number[];
  milestone_label_prefix?: string;
  recurring_type?: "birthday" | "anniversary";
  recurring_count?: number;
}

/** Default supported ages for staging daughter milestone product. */
export const DEFAULT_SUPPORTED_MILESTONES = [16, 18, 21, 25, 30, 40, 50];

export interface MilestoneOption {
  age: number;
  moment_label: string;
  delivery_at: string;
  delivery_written: string;
}

export type MilestoneValidationError =
  | "milestone_count_mismatch"
  | "duplicate_milestones"
  | "invalid_milestone_age"
  | "milestone_in_past";

export interface MilestoneValidationResult {
  ok: boolean;
  code?: MilestoneValidationError;
  message?: string;
  future_valid_count?: number;
  required_count?: number;
}

function addYears(base: Date, years: number): Date {
  const d = new Date(base);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return d;
}

function toUtcNoonIso(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}T12:00:00.000Z`;
}

export function isFutureDelivery(iso: string, now = new Date()): boolean {
  return new Date(iso).getTime() > now.getTime();
}

export function formatWrittenDate(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** English ordinal suffix for birthday ages (1st, 2nd, 11th, 112th, …). */
export function ordinalSuffix(age: number): string {
  const mod100 = age % 100;
  if (mod100 >= 11 && mod100 <= 13) return "th";
  switch (age % 10) {
    case 1:
      return "st";
    case 2:
      return "nd";
    case 3:
      return "rd";
    default:
      return "th";
  }
}

export function isValidMilestoneAge(age: number): boolean {
  return Number.isInteger(age) && age >= 1;
}

export function supportedMilestoneAges(config?: TemplateConfig): number[] {
  return config?.milestones?.length
    ? [...config.milestones]
    : [...DEFAULT_SUPPORTED_MILESTONES];
}

/** Pronoun prefix for milestone slot labels — driven by collection recipient, not product title. */
export function milestoneLabelPrefixFromRelationship(
  relationship: string | null | undefined,
  config?: TemplateConfig,
): string {
  const rel = relationship?.trim();
  if (rel === "My daughter") return "Her";
  if (rel === "My son") return "His";
  if (rel === "Myself") return "Your";
  if (rel) return "Their";
  return config?.milestone_label_prefix ?? "Their";
}

export function formatMilestoneLabel(
  age: number,
  config?: TemplateConfig,
  recipient?: RecipientContext,
): string {
  const prefix = recipient?.relationship
    ? milestoneLabelPrefixFromRelationship(recipient.relationship, config)
    : milestoneLabelPrefixFromRelationship(null, config);
  return `${prefix} ${age}${ordinalSuffix(age)} Birthday`;
}

export function listFutureValidMilestoneOptions(
  dobIso: string,
  config?: TemplateConfig,
  now = new Date(),
  recipient?: RecipientContext,
): MilestoneOption[] {
  const base = new Date(`${dobIso.slice(0, 10)}T12:00:00.000Z`);
  const options: MilestoneOption[] = [];

  for (const age of supportedMilestoneAges(config)) {
    const iso = toUtcNoonIso(addYears(base, age));
    if (!isFutureDelivery(iso, now)) continue;
    options.push({
      age,
      moment_label: formatMilestoneLabel(age, config, recipient),
      delivery_at: iso,
      delivery_written: formatWrittenDate(iso),
    });
  }

  return options;
}

export function validateMilestoneSelection(
  dobIso: string,
  selectedAges: number[],
  requiredCount: number,
  _config?: TemplateConfig,
  now = new Date(),
): MilestoneValidationResult {
  if (selectedAges.length !== requiredCount) {
    return {
      ok: false,
      code: "milestone_count_mismatch",
      message: `Enter exactly ${requiredCount} birthday ages.`,
      required_count: requiredCount,
    };
  }

  if (new Set(selectedAges).size !== selectedAges.length) {
    return {
      ok: false,
      code: "duplicate_milestones",
      message: "Each birthday age can only be used once.",
    };
  }

  for (const age of selectedAges) {
    if (!isValidMilestoneAge(age)) {
      return {
        ok: false,
        code: "invalid_milestone_age",
        message: "Each birthday age must be a positive whole number.",
      };
    }
    if (!milestoneDeliveryFromDob(dobIso, age, now)) {
      return {
        ok: false,
        code: "milestone_in_past",
        message: `The ${age}${ordinalSuffix(age)} birthday has already passed. Choose future birthdays only.`,
      };
    }
  }

  return { ok: true };
}

/** Preview one customer-chosen birthday age from DOB. */
export function previewCustomerMilestoneBirthday(
  dobIso: string,
  age: number,
  config?: TemplateConfig,
  recipient?: RecipientContext,
  now = new Date(),
): MilestoneOption | null {
  if (!isValidMilestoneAge(age)) return null;
  const iso = milestoneDeliveryFromDob(dobIso, age, now);
  if (!iso) return null;
  return {
    age,
    moment_label: formatMilestoneLabel(age, config, recipient),
    delivery_at: iso,
    delivery_written: formatWrittenDate(iso),
  };
}

export function generateFixedMilestoneSlotsFromSelection(
  dobIso: string,
  selectedAges: number[],
  sharedRecipient: RecipientContext | undefined,
  config?: TemplateConfig,
  now = new Date(),
): SlotDraft[] {
  const validation = validateMilestoneSelection(
    dobIso,
    selectedAges,
    selectedAges.length,
    config,
    now,
  );
  if (!validation.ok) {
    throw new Error(validation.code ?? "milestone_selection_invalid");
  }

  const base = new Date(`${dobIso.slice(0, 10)}T12:00:00.000Z`);

  return selectedAges.map((age, index) => {
    const iso = toUtcNoonIso(addYears(base, age));
    return {
      slot_index: index + 1,
      moment_label: formatMilestoneLabel(age, config, sharedRecipient),
      delivery_at: iso,
      recipient_context: sharedRecipient,
    };
  });
}

export function isAnniversaryRecurring(config?: TemplateConfig): boolean {
  return config?.recurring_type === "anniversary";
}

export function formatAnniversaryLabel(anniversaryNumber: number): string {
  return `${anniversaryNumber}${ordinalSuffix(anniversaryNumber)} Anniversary`;
}

export type AnniversaryValidationError =
  | "anniversary_count_mismatch"
  | "duplicate_anniversaries"
  | "invalid_anniversary_number"
  | "anniversary_in_past";

export interface AnniversaryValidationResult {
  ok: boolean;
  code?: AnniversaryValidationError;
  message?: string;
  required_count?: number;
}

export function anniversaryDeliveryFromBaseDate(
  baseDateIso: string,
  anniversaryNumber: number,
  now = new Date(),
): string | null {
  return milestoneDeliveryFromDob(baseDateIso, anniversaryNumber, now);
}

export function validateAnniversarySelection(
  baseDateIso: string,
  selectedNumbers: number[],
  requiredCount: number,
  now = new Date(),
): AnniversaryValidationResult {
  if (selectedNumbers.length !== requiredCount) {
    return {
      ok: false,
      code: "anniversary_count_mismatch",
      message: `Enter exactly ${requiredCount} anniversary numbers.`,
      required_count: requiredCount,
    };
  }

  if (new Set(selectedNumbers).size !== selectedNumbers.length) {
    return {
      ok: false,
      code: "duplicate_anniversaries",
      message: "Each anniversary number can only be used once.",
    };
  }

  for (const number of selectedNumbers) {
    if (!isValidMilestoneAge(number)) {
      return {
        ok: false,
        code: "invalid_anniversary_number",
        message: "Each anniversary number must be a positive whole number.",
      };
    }
    if (!anniversaryDeliveryFromBaseDate(baseDateIso, number, now)) {
      return {
        ok: false,
        code: "anniversary_in_past",
        message: `The ${number}${ordinalSuffix(number)} anniversary has already passed. Choose future anniversaries only.`,
      };
    }
  }

  return { ok: true };
}

export function generateRecurringAnniversarySlotsFromSelection(
  baseDateIso: string,
  selectedNumbers: number[],
  sharedRecipient: RecipientContext | undefined,
  now = new Date(),
): SlotDraft[] {
  const validation = validateAnniversarySelection(
    baseDateIso,
    selectedNumbers,
    selectedNumbers.length,
    now,
  );
  if (!validation.ok) {
    throw new Error(validation.code ?? "anniversary_selection_invalid");
  }

  const base = new Date(`${baseDateIso.slice(0, 10)}T12:00:00.000Z`);

  return selectedNumbers.map((number, index) => {
    const iso = toUtcNoonIso(addYears(base, number));
    return {
      slot_index: index + 1,
      moment_label: formatAnniversaryLabel(number),
      delivery_at: iso,
      recipient_context: sharedRecipient,
    };
  });
}

export function previewCustomerAnniversary(
  baseDateIso: string,
  anniversaryNumber: number,
  now = new Date(),
): MilestoneOption | null {
  if (!isValidMilestoneAge(anniversaryNumber)) return null;
  const iso = anniversaryDeliveryFromBaseDate(baseDateIso, anniversaryNumber, now);
  if (!iso) return null;
  return {
    age: anniversaryNumber,
    moment_label: formatAnniversaryLabel(anniversaryNumber),
    delivery_at: iso,
    delivery_written: formatWrittenDate(iso),
  };
}

export function previewRecurringSlots(
  baseDateIso: string,
  count: number,
  config?: TemplateConfig,
  now = new Date(),
): MilestoneOption[] {
  if (isAnniversaryRecurring(config)) {
    throw new Error("anniversary_requires_customer_selection");
  }
  const drafts = generateRecurringSlots(
    baseDateIso,
    count,
    undefined,
    config,
    now,
  );
  return drafts.map((s) => ({
    age: s.slot_index,
    moment_label: s.moment_label,
    delivery_at: s.delivery_at!,
    delivery_written: formatWrittenDate(s.delivery_at!),
  }));
}

/** Next N future birthday occurrences from base month/day (RECURRING birthday only). */
export function generateRecurringSlots(
  baseDateIso: string,
  count: number,
  sharedRecipient: RecipientContext | undefined,
  config?: TemplateConfig,
  now = new Date(),
): SlotDraft[] {
  const base = new Date(`${baseDateIso.slice(0, 10)}T12:00:00.000Z`);
  const type = config?.recurring_type ?? "birthday";
  const labelPrefix = type === "anniversary" ? "Anniversary" : "Birthday";
  const slots: SlotDraft[] = [];
  let year = now.getUTCFullYear();

  while (slots.length < count && year < now.getUTCFullYear() + 120) {
    const candidate = new Date(
      Date.UTC(year, base.getUTCMonth(), base.getUTCDate(), 12, 0, 0),
    );
    const iso = toUtcNoonIso(candidate);
    if (isFutureDelivery(iso, now)) {
      const year = candidate.getUTCFullYear();
      slots.push({
        slot_index: slots.length + 1,
        moment_label:
          type === "anniversary" ? `${labelPrefix} ${slots.length + 1}` : `Birthday ${year}`,
        delivery_at: iso,
        recipient_context: sharedRecipient,
      });
    }
    year++;
  }

  if (slots.length < count) {
    throw new Error("insufficient_future_recurring_dates");
  }

  return slots;
}

export function generateFreeCollectionSlots(count: number): SlotDraft[] {
  return Array.from({ length: count }, (_, i) => ({
    slot_index: i + 1,
    moment_label: `Letter ${i + 1}`,
    delivery_at: null,
  }));
}

export function generateSingleSlot(): SlotDraft {
  return {
    slot_index: 1,
    moment_label: "Your letter",
    delivery_at: null,
  };
}

export function generateCollectionSlots(
  mechanism: CollectionMechanism,
  slotCount: number,
  baseDateIso: string | null,
  sharedRecipient: RecipientContext | undefined,
  config?: TemplateConfig,
  selectedMilestoneAges?: number[],
  selectedAnniversaryNumbers?: number[],
): SlotDraft[] {
  switch (mechanism) {
    case "FIXED_MILESTONES":
      if (!baseDateIso) throw new Error("base_date_required");
      if (!selectedMilestoneAges?.length) {
        throw new Error("selected_milestone_ages_required");
      }
      return generateFixedMilestoneSlotsFromSelection(
        baseDateIso,
        selectedMilestoneAges,
        sharedRecipient,
        config,
      );
    case "RECURRING":
      if (!baseDateIso) throw new Error("base_date_required");
      if (isAnniversaryRecurring(config)) {
        if (!selectedAnniversaryNumbers?.length) {
          throw new Error("selected_anniversary_numbers_required");
        }
        return generateRecurringAnniversarySlotsFromSelection(
          baseDateIso,
          selectedAnniversaryNumbers,
          sharedRecipient,
        );
      }
      return generateRecurringSlots(
        baseDateIso,
        slotCount,
        sharedRecipient,
        config,
      );
    case "FREE_COLLECTION":
      return generateFreeCollectionSlots(slotCount);
    case "SINGLE":
      return [generateSingleSlot()];
    default:
      throw new Error("unknown_mechanism");
  }
}

/** Calculate milestone birthday delivery from DOB + age; null if in past. */
export function milestoneDeliveryFromDob(
  dobIso: string,
  age: number,
  now = new Date(),
): string | null {
  const base = new Date(`${dobIso.slice(0, 10)}T12:00:00.000Z`);
  const iso = toUtcNoonIso(addYears(base, age));
  return isFutureDelivery(iso, now) ? iso : null;
}

export function generatePublicLetterId(uuid: string): string {
  const hex = uuid.replace(/-/g, "").slice(0, 8).toUpperCase();
  return `LV-${hex}`;
}

export const MAX_LETTER_LENGTH = 15_000;

export function validateLetterLength(text: string): boolean {
  return [...text].length <= MAX_LETTER_LENGTH;
}

export function letterCharCount(text: string): number {
  return [...text].length;
}
