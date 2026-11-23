export const COLLECTION_INIT_IN_PROGRESS_CODE = "collection_init_in_progress";

export const COLLECTION_INIT_IN_PROGRESS_MESSAGE =
  "Your collection is still being created. Please wait a moment and try again.";

type SlotIdentity = {
  slot_index: number;
  collection_id?: string | null;
};

/**
 * A collection is ready only when every planned slot exists once, in order,
 * and belongs to that collection. A shorter or gapped set is still in progress.
 */
export function collectionSlotsAreComplete(
  slotCount: number,
  slots: readonly SlotIdentity[],
  collectionId: string,
): boolean {
  if (!Number.isInteger(slotCount) || slotCount < 1) return false;
  if (slots.length !== slotCount) return false;
  const seen = new Set<number>();
  for (const slot of slots) {
    if (slot.collection_id !== collectionId) return false;
    if (
      !Number.isInteger(slot.slot_index) ||
      slot.slot_index < 1 ||
      slot.slot_index > slotCount ||
      seen.has(slot.slot_index)
    ) {
      return false;
    }
    seen.add(slot.slot_index);
  }
  return seen.size === slotCount;
}
