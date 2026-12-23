export type DietaryPreference = "veg" | "jain" | "eggetarian" | "nonveg";

export interface UserProfile {
  name: string;
  address: string;
  allergens: string[];
  city: string;
  defaultBudget: number;
  dietaryPreference: DietaryPreference;
}

export interface DeliveryEstimate {
  preparationMinutes: number;
  travelMinutes: number;
  totalMinutes: number;
}

export interface Restaurant {
  id: string;
  name: string;
  cuisine: string[];
  description: string;
  image: string;
  rating: number;
  isOpen: boolean;
  distanceKm: number;
  deliveryEstimate: DeliveryEstimate;
  menu: MenuItem[];
}

export interface MenuItem {
  id: string;
  restaurantId: string;
  name: string;
  description: string;
  price: number;
  image: string;
  dietaryPreference: DietaryPreference;
  allergens: string[] | null;
  spiceLevel: "mild" | "medium" | "hot";
}

export interface CartItem {
  menuItem: MenuItem;
  quantity: number;
}

export interface Cart {
  items: CartItem[];
  total: number;
  currency: "INR";
}

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED";

export interface Order {
  id: string;
  status: OrderStatus;
  total: number;
  createdAt: string;
  restaurantName: string;
  items: CartItem[];
  cancellationAllowed: boolean;
  cancelledAt?: string;
}

export interface OrderPreview {
  confirmationId: string;
  summary: string;
  total: number;
  expiresAt: string;
}

export type ToolName =
  | "search_restaurants"
  | "get_menu"
  | "add_to_cart"
  | "view_cart"
  | "preview_order"
  | "place_order"
  | "track_order"
  | "cancel_order";

export type ToolStatus = "running" | "success" | "error";

export interface ToolCallRecord {
  id: string;
  name: ToolName;
  arguments: Record<string, unknown>;
  status: ToolStatus;
  startedAt: number;
  latencyMs?: number;
  result?: unknown;
  error?: string;
}

export interface EvaluationSummary {
  totalScenarios: number;
  successfulScenarios: number;
  constraintViolations: number;
  averageToolCalls: number;
  averageLatencyMs: number;
  estimatedCost: number;
  currency: string;
  updatedAt: string;
}

export interface AssistantMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatResponse {
  conversationId: string;
  reply: string;
  requiresClarification: boolean;
  toolCalls?: ToolCallRecord[];
  recommendedMenuItemIds?: string[];
}

export interface ToolArguments {
  search_restaurants: { city: string; dietaryPreference: DietaryPreference };
  get_menu: { restaurantId: string };
  add_to_cart: {
    menuItemId: string;
    quantity: number;
    operation: "add" | "set" | "remove";
  };
  view_cart: Record<string, never>;
  preview_order: Record<string, never>;
  place_order: { confirmationId: string };
  track_order: { orderId: string };
  cancel_order: { orderId: string; reason?: string };
}

export interface ToolResults {
  search_restaurants: Restaurant[];
  get_menu: MenuItem[];
  add_to_cart: Cart;
  view_cart: Cart;
  preview_order: OrderPreview;
  place_order: Order;
  track_order: Order;
  cancel_order: { order: Order; message: string };
}

export const TOOL_NAMES: ToolName[] = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
];

export const DIETARY_OPTIONS: {
  value: DietaryPreference;
  label: string;
}[] = [
  { value: "veg", label: "Vegetarian" },
  { value: "jain", label: "Jain" },
  { value: "eggetarian", label: "Eggetarian" },
  { value: "nonveg", label: "Non-vegetarian" },
];
