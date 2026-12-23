import type {
  AssistantMessage,
  Cart,
  ChatResponse,
  EvaluationSummary,
  Order,
  OrderPreview,
  ToolArguments,
  ToolName,
  ToolResults,
  UserProfile,
} from "./types";

export class ServiceError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "ServiceError";
  }
}

export interface GenieService {
  readonly isDemo: boolean;
  getProfile(): Promise<UserProfile | null>;
  saveProfile(profile: UserProfile): Promise<UserProfile>;
  invokeTool<N extends ToolName>(
    name: N,
    args: ToolArguments[N],
  ): Promise<ToolResults[N]>;
  sendMessage(
    messages: AssistantMessage[],
    profile: UserProfile,
    conversationId?: string,
  ): Promise<ChatResponse>;
  getEvaluationSummary(): Promise<EvaluationSummary | null>;
  getOrders(): Promise<Order[]>;
}

class ApiService implements GenieService {
  readonly isDemo = false;

  constructor(private readonly baseUrl: string) {}

  getProfile(): Promise<UserProfile | null> {
    return this.request<UserProfile | null>("/api/profile");
  }

  saveProfile(profile: UserProfile): Promise<UserProfile> {
    return this.request<UserProfile>("/api/profile", {
      method: "PUT",
      body: JSON.stringify(profile),
    });
  }

  async invokeTool<N extends ToolName>(
    name: N,
    args: ToolArguments[N],
  ): Promise<ToolResults[N]> {
    return this.request<ToolResults[N]>(`/api/mcp/tools/${name}`, {
      method: "POST",
      body: JSON.stringify({ arguments: args }),
    });
  }

  sendMessage(
    messages: AssistantMessage[],
    profile: UserProfile,
    conversationId?: string,
  ): Promise<ChatResponse> {
    return this.request<ChatResponse>("/api/genie/chat", {
      method: "POST",
      body: JSON.stringify({ messages, profile, conversationId }),
    });
  }

  getEvaluationSummary(): Promise<EvaluationSummary | null> {
    return this.request<EvaluationSummary | null>("/api/evaluations/summary");
  }

  getOrders(): Promise<Order[]> {
    return this.request<Order[]>("/api/orders");
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          "Content-Type": "application/json",
          ...init.headers,
        },
        credentials: "include",
      });
    } catch (error) {
      throw new ServiceError(
        error instanceof Error ? error.message : "Could not reach the API.",
      );
    }

    if (!response.ok) {
      const body = await response.text();
      throw new ServiceError(
        body || `Request failed with status ${response.status}.`,
        response.status,
      );
    }
    return (await response.json()) as T;
  }
}

export function createService(): GenieService {
  const apiBaseUrl = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, "");
  const forceDemo = import.meta.env.VITE_USE_MOCK_DATA === "true";
  if (import.meta.env.DEV && (forceDemo || !apiBaseUrl)) {
    return new DemoService();
  }
  if (!apiBaseUrl) {
    throw new ServiceError(
      "VITE_API_BASE_URL is required outside development mode.",
    );
  }
  return new ApiService(apiBaseUrl);
}

import { DEMO_RESTAURANTS } from "./data";
import type {
  CartItem,
  OrderStatus,
} from "./types";

class DemoService implements GenieService {
  readonly isDemo = true;
  private cartItems: CartItem[] = [];
  private orders: Order[] = [];
  private profile: UserProfile | null = null;
  private readonly orderStatuses: OrderStatus[] = [
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ];

  async invokeTool<N extends ToolName>(
    name: N,
    args: ToolArguments[N],
  ): Promise<ToolResults[N]> {
    await new Promise((resolve) => window.setTimeout(resolve, 180));
    let result: unknown;
    switch (name) {
      case "search_restaurants":
        result = [...DEMO_RESTAURANTS];
        break;
      case "get_menu":
        result =
          DEMO_RESTAURANTS.find(
            (restaurant) =>
              restaurant.id === (args as ToolArguments["get_menu"]).restaurantId,
          )?.menu ?? [];
        break;
      case "add_to_cart":
        result = this.updateCart(args as ToolArguments["add_to_cart"]);
        break;
      case "view_cart":
        result = this.cart();
        break;
      case "preview_order":
        result = this.preview();
        break;
      case "place_order":
        result = this.placeOrder(args as ToolArguments["place_order"]);
        break;
      case "track_order":
        result = this.trackOrder(args as ToolArguments["track_order"]);
        break;
      case "cancel_order":
        result = this.cancelOrder(args as ToolArguments["cancel_order"]);
        break;
    }
    return result as ToolResults[N];
  }

  async getProfile(): Promise<UserProfile | null> {
    return this.profile;
  }

  async saveProfile(profile: UserProfile): Promise<UserProfile> {
    this.profile = profile;
    return profile;
  }

  async sendMessage(
    messages: AssistantMessage[],
    _profile: UserProfile,
    conversationId?: string,
  ): Promise<ChatResponse> {
    const latest = messages.at(-1)?.content.toLowerCase() ?? "";
    const toolCalls: NonNullable<ChatResponse["toolCalls"]> = [];
    let reply =
      "I can help with that. Tell me what you would like to explore, or add a dish from the menu.";
    let requiresClarification = false;
    let recommendedMenuItemIds: string[] | undefined;

    if (latest.includes("usual order")) {
      const lastOrder = this.orders[0];
      reply = lastOrder
        ? `Your latest order was ${lastOrder.restaurantName}: ${lastOrder.items.map((item) => `${item.quantity} × ${item.menuItem.name}`).join(", ")}.`
        : "I don’t have a saved usual order yet. Once your API is connected, I can look up your past orders.";
    } else if (latest.includes("make it two")) {
      const item = this.cartItems.at(-1);
      if (item) {
        const args: ToolArguments["add_to_cart"] = {
          menuItemId: item.menuItem.id,
          quantity: 2,
          operation: "set",
        };
        const startedAt = Date.now();
        const result = await this.invokeTool("add_to_cart", args);
        toolCalls.push({
          id: crypto.randomUUID(),
          name: "add_to_cart",
          arguments: args,
          status: "success",
          startedAt,
          latencyMs: Date.now() - startedAt,
          result,
        });
        reply = `Done — ${item.menuItem.name} is now set to two.`;
      } else {
        reply = "Which dish would you like me to make two of?";
        requiresClarification = true;
      }
    } else if (latest.includes("remove that item") || latest.includes("remove it")) {
      const item = this.cartItems.at(-1);
      if (item) {
        const args: ToolArguments["add_to_cart"] = {
          menuItemId: item.menuItem.id,
          quantity: 0,
          operation: "remove",
        };
        const startedAt = Date.now();
        const result = await this.invokeTool("add_to_cart", args);
        toolCalls.push({
          id: crypto.randomUUID(),
          name: "add_to_cart",
          arguments: args,
          status: "success",
          startedAt,
          latencyMs: Date.now() - startedAt,
          result,
        });
        reply = `Removed ${item.menuItem.name} from your cart.`;
      } else {
        reply = "Which item should I remove?";
        requiresClarification = true;
      }
    } else if (latest.includes("replace the paneer")) {
      reply = "What would you like instead of the paneer dish?";
      requiresClarification = true;
    } else if (latest.includes("less spicy")) {
      recommendedMenuItemIds = DEMO_RESTAURANTS.flatMap((restaurant) =>
        restaurant.menu
          .filter((item) => item.spiceLevel === "mild")
          .map((item) => item.id),
      );
      reply = "Here are the milder dishes I found. Would you like one of these?";
    }

    return {
      conversationId: conversationId ?? crypto.randomUUID(),
      reply,
      requiresClarification,
      toolCalls,
      recommendedMenuItemIds,
    };
  }

  async getEvaluationSummary(): Promise<EvaluationSummary | null> {
    return null;
  }

  async getOrders(): Promise<Order[]> {
    return [...this.orders];
  }

  private cart(): Cart {
    return {
      items: [...this.cartItems],
      total: this.cartItems.reduce(
        (sum, item) => sum + item.menuItem.price * item.quantity,
        0,
      ),
      currency: "INR",
    };
  }

  private updateCart(args: ToolArguments["add_to_cart"]): Cart {
    const item = DEMO_RESTAURANTS.flatMap((restaurant) => restaurant.menu).find(
      (menuItem) => menuItem.id === args.menuItemId,
    );
    if (!item) throw new ServiceError("That menu item is no longer available.");

    const existing = this.cartItems.find(
      (cartItem) => cartItem.menuItem.id === item.id,
    );
    if (args.operation === "remove") {
      this.cartItems = this.cartItems.filter(
        (cartItem) => cartItem.menuItem.id !== item.id,
      );
    } else if (existing) {
      if (args.operation === "set") {
        existing.quantity = args.quantity;
      } else {
        existing.quantity += args.quantity;
      }
      if (existing.quantity <= 0) {
        this.cartItems = this.cartItems.filter(
          (cartItem) => cartItem.menuItem.id !== item.id,
        );
      }
    } else if (args.quantity > 0) {
      this.cartItems = [...this.cartItems, { menuItem: item, quantity: args.quantity }];
    }
    return this.cart();
  }

  private preview(): OrderPreview {
    const cart = this.cart();
    if (cart.items.length === 0) {
      throw new ServiceError("Add a dish before previewing your order.");
    }
    return {
      confirmationId: `demo-${crypto.randomUUID().slice(0, 8)}`,
      summary: `${cart.items.reduce((sum, item) => sum + item.quantity, 0)} items · ₹${cart.total}`,
      total: cart.total,
      expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    };
  }

  private placeOrder(args: ToolArguments["place_order"]): Order {
    if (!args.confirmationId.startsWith("demo-")) {
      throw new ServiceError("That confirmation ID is invalid or has expired.");
    }
    const cart = this.cart();
    if (cart.items.length === 0) {
      throw new ServiceError("Your cart is empty.");
    }
    const restaurantName =
      DEMO_RESTAURANTS.find(
        (restaurant) =>
          restaurant.id === cart.items[0]?.menuItem.restaurantId,
      )?.name ?? "Restaurant";
    const order: Order = {
      id: `TG-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
      status: "PLACED",
      total: cart.total,
      createdAt: new Date().toISOString(),
      restaurantName,
      items: [...cart.items],
      cancellationAllowed: true,
    };
    this.orders = [order, ...this.orders];
    this.cartItems = [];
    return order;
  }

  private trackOrder(args: ToolArguments["track_order"]): Order {
    const order = this.orders.find((candidate) => candidate.id === args.orderId);
    if (!order) throw new ServiceError("We couldn’t find that order.");
    const index = this.orderStatuses.indexOf(order.status);
    if (index < this.orderStatuses.length - 1) {
      order.status = this.orderStatuses[index + 1];
    }
    return order;
  }

  private cancelOrder(args: ToolArguments["cancel_order"]): {
    order: Order;
    message: string;
  } {
    const order = this.orders.find((candidate) => candidate.id === args.orderId);
    if (!order) throw new ServiceError("We couldn’t find that order.");
    if (!order.cancellationAllowed) {
      throw new ServiceError("This order can no longer be cancelled.");
    }
    order.cancellationAllowed = false;
    order.cancelledAt = new Date().toISOString();
    return { order, message: "Your cancellation request was received." };
  }
}

export type ToolInvoker = <N extends ToolName>(
  name: N,
  args: ToolArguments[N],
) => Promise<ToolResults[N]>;
