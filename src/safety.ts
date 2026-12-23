import type { Cart, OrderPreview } from "./types";

export const ADDITIONAL_CONFIRMATION_THRESHOLD = 2_000;

export function cartFingerprint(cart: Cart): string {
  return JSON.stringify(
    cart.items
      .map(({ menuItem, quantity }) => [
        menuItem.id,
        quantity,
        menuItem.price,
      ])
      .sort(([a], [b]) => String(a).localeCompare(String(b))),
  ) + `:${cart.total}`;
}

export function isOrderPreviewCurrent(
  preview: OrderPreview | null,
  previewFingerprint: string | null,
  cart: Cart,
): boolean {
  return (
    preview !== null &&
    previewFingerprint !== null &&
    previewFingerprint === cartFingerprint(cart) &&
    Date.parse(preview.expiresAt) > Date.now()
  );
}

export function canPlaceOrder({
  previewIsCurrent,
  approved,
  highValueApproved,
  total,
  busy,
}: {
  previewIsCurrent: boolean;
  approved: boolean;
  highValueApproved: boolean;
  total: number;
  busy: boolean;
}): boolean {
  return (
    previewIsCurrent &&
    approved &&
    (total <= ADDITIONAL_CONFIRMATION_THRESHOLD || highValueApproved) &&
    !busy
  );
}

export function hasAllergenConflict(
  dishAllergens: string[] | null,
  profileAllergens: string[],
): boolean {
  return (
    dishAllergens !== null &&
    dishAllergens.some((dishAllergen) =>
      profileAllergens.some(
        (profileAllergen) =>
          profileAllergen.trim().toLowerCase() ===
          dishAllergen.trim().toLowerCase(),
      ),
    )
  );
}

export function hasKnownAllergenInformation(
  dishAllergens: string[] | null,
): boolean {
  return dishAllergens !== null;
}
