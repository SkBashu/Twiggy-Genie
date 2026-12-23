import { describe, expect, it } from "vitest";
import {
  ADDITIONAL_CONFIRMATION_THRESHOLD,
  canPlaceOrder,
  cartFingerprint,
  hasAllergenConflict,
  hasKnownAllergenInformation,
  isOrderPreviewCurrent,
} from "./safety";
import {
  DIETARY_OPTIONS,
  TOOL_NAMES,
  type Cart,
  type OrderPreview,
} from "./types";

const cart: Cart = {
  items: [
    {
      menuItem: {
        id: "dish-1",
        restaurantId: "restaurant-1",
        name: "Test dish",
        description: "",
        price: 250,
        image: "",
        dietaryPreference: "veg",
        allergens: [],
        spiceLevel: "mild",
      },
      quantity: 1,
    },
  ],
  total: 250,
  currency: "INR",
};

const preview: OrderPreview = {
  confirmationId: "confirmation-1",
  summary: "1 item",
  total: 250,
  expiresAt: "2099-01-01T00:00:00Z",
};

describe("order approval safeguards", () => {
  it("preserves the competition dietary values and MCP tool names", () => {
    expect(DIETARY_OPTIONS.map((option) => option.value)).toEqual([
      "veg",
      "jain",
      "eggetarian",
      "nonveg",
    ]);
    expect(TOOL_NAMES).toEqual([
      "search_restaurants",
      "get_menu",
      "add_to_cart",
      "view_cart",
      "preview_order",
      "place_order",
      "track_order",
      "cancel_order",
    ]);
  });

  it("requires a current preview and explicit approval before placement", () => {
    const currentFingerprint = cartFingerprint(cart);
    expect(isOrderPreviewCurrent(preview, currentFingerprint, cart)).toBe(true);
    expect(isOrderPreviewCurrent(preview, "stale", cart)).toBe(false);
    expect(
      canPlaceOrder({
        previewIsCurrent: true,
        approved: false,
        highValueApproved: false,
        total: 250,
        busy: false,
      }),
    ).toBe(false);
  });

  it("invalidates previews when item quantities change", () => {
    const changedCart = {
      ...cart,
      items: [{ ...cart.items[0], quantity: 2 }],
    };
    expect(cartFingerprint(changedCart)).not.toBe(cartFingerprint(cart));
    expect(
      isOrderPreviewCurrent(
        preview,
        cartFingerprint(cart),
        changedCart,
      ),
    ).toBe(false);
  });

  it("invalidates previews when cart prices change or the preview expires", () => {
    const repricedCart = {
      ...cart,
      items: [
        {
          ...cart.items[0],
          menuItem: { ...cart.items[0].menuItem, price: 300 },
        },
      ],
      total: 300,
    };
    expect(
      isOrderPreviewCurrent(
        preview,
        cartFingerprint(cart),
        repricedCart,
      ),
    ).toBe(false);
    expect(
      isOrderPreviewCurrent(
        { ...preview, expiresAt: new Date(Date.now() - 1_000).toISOString() },
        cartFingerprint(cart),
        cart,
      ),
    ).toBe(false);
  });

  it("requires a separate approval above the configured spend threshold", () => {
    expect(ADDITIONAL_CONFIRMATION_THRESHOLD).toBe(2_000);
    expect(
      canPlaceOrder({
        previewIsCurrent: true,
        approved: true,
        highValueApproved: false,
        total: 2_001,
        busy: false,
      }),
    ).toBe(false);
    expect(
      canPlaceOrder({
        previewIsCurrent: true,
        approved: true,
        highValueApproved: true,
        total: 2_001,
        busy: false,
      }),
    ).toBe(true);
    expect(
      canPlaceOrder({
        previewIsCurrent: true,
        approved: true,
        highValueApproved: false,
        total: 2_000,
        busy: false,
      }),
    ).toBe(true);
  });
});

describe("allergen information", () => {
  it("matches known allergens without treating unknown information as safe", () => {
    expect(hasAllergenConflict(["Peanuts"], ["peanuts"])).toBe(true);
    expect(hasAllergenConflict([], ["Peanuts"])).toBe(false);
    expect(hasKnownAllergenInformation(null)).toBe(false);
    expect(hasKnownAllergenInformation([])).toBe(true);
  });
});
