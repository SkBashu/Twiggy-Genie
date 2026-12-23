import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Activity,
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Clock3,
  Code2,
  Leaf,
  LoaderCircle,
  MapPin,
  Minus,
  Plus,
  RotateCcw,
  Send,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  Utensils,
  X,
} from "lucide-react";
import { DEFAULT_PROFILE } from "./data";
import {
  ADDITIONAL_CONFIRMATION_THRESHOLD,
  canPlaceOrder as isPlacementAllowed,
  cartFingerprint,
  hasAllergenConflict,
  hasKnownAllergenInformation,
  isOrderPreviewCurrent,
} from "./safety";
import { createService, ServiceError } from "./service";
import {
  DIETARY_OPTIONS,
  TOOL_NAMES,
  type AssistantMessage,
  type Cart,
  type DietaryPreference,
  type EvaluationSummary,
  type MenuItem,
  type Order,
  type OrderPreview,
  type Restaurant,
  type ToolArguments,
  type ToolCallRecord,
  type ToolName,
  type ToolResults,
  type UserProfile,
} from "./types";

type Page = "discover" | "orders" | "activity" | "evaluation" | "profile";

const EMPTY_CART: Cart = { items: [], total: 0, currency: "INR" };
const PROFILE_STORAGE_KEY = "twiggy-genie.profile";

function readProfile(): UserProfile {
  try {
    const saved = localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!saved) return DEFAULT_PROFILE;
    const parsed: unknown = JSON.parse(saved);
    if (typeof parsed !== "object" || parsed === null) return DEFAULT_PROFILE;
    const savedProfile = parsed as Partial<UserProfile>;
    const preference =
      DIETARY_OPTIONS.find(
        (option) => option.value === savedProfile.dietaryPreference,
      )?.value ?? DEFAULT_PROFILE.dietaryPreference;
    return {
      name:
        typeof savedProfile.name === "string"
          ? savedProfile.name
          : DEFAULT_PROFILE.name,
      address:
        typeof savedProfile.address === "string"
          ? savedProfile.address
          : DEFAULT_PROFILE.address,
      allergens: Array.isArray(savedProfile.allergens)
        ? savedProfile.allergens.filter(
            (allergen): allergen is string => typeof allergen === "string",
          )
        : DEFAULT_PROFILE.allergens,
      city:
        typeof savedProfile.city === "string"
          ? savedProfile.city
          : DEFAULT_PROFILE.city,
      defaultBudget:
        typeof savedProfile.defaultBudget === "number" &&
        Number.isFinite(savedProfile.defaultBudget)
          ? Math.max(0, savedProfile.defaultBudget)
          : DEFAULT_PROFILE.defaultBudget,
      dietaryPreference: preference,
    };
  } catch {
    return DEFAULT_PROFILE;
  }
}

function formatPrice(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amount);
}

function isDietCompatible(
  dish: MenuItem,
  preference: DietaryPreference,
): boolean {
  if (preference === "nonveg") return true;
  if (preference === "veg") return dish.dietaryPreference === "veg";
  if (preference === "jain") return dish.dietaryPreference === "jain";
  return (
    dish.dietaryPreference === "veg" ||
    dish.dietaryPreference === "eggetarian"
  );
}

function statusLabel(status: Order["status"]): string {
  return status.replaceAll("_", " ");
}

function App() {
  const [service] = useState(createService);
  const [page, setPage] = useState<Page>("discover");
  const [profile, setProfile] = useState<UserProfile>(readProfile);
  const initialProfile = useRef(profile);
  const initialDataLoadStarted = useRef(false);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [cart, setCart] = useState<Cart>(EMPTY_CART);
  const [orders, setOrders] = useState<Order[]>([]);
  const [toolCalls, setToolCalls] = useState<ToolCallRecord[]>([]);
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [previewFingerprint, setPreviewFingerprint] = useState<string | null>(
    null,
  );
  const [approved, setApproved] = useState(false);
  const [highValueApproved, setHighValueApproved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [chatText, setChatText] = useState("");
  const [clarificationPending, setClarificationPending] = useState(false);
  const [recommendedMenuItemIds, setRecommendedMenuItemIds] = useState<
    string[] | null
  >(null);
  const [messages, setMessages] = useState<AssistantMessage[]>([
    {
      role: "assistant",
      content:
        "Hi Aarav! Tell me what you’re in the mood for — I’ll keep your preferences in mind.",
    },
  ]);
  const [conversationId, setConversationId] = useState<string>();
  const [evaluation, setEvaluation] = useState<EvaluationSummary | null>(null);
  const [evaluationError, setEvaluationError] = useState("");
  const [profileSaved, setProfileSaved] = useState(false);
  const [query, setQuery] = useState("");

  const runTool = useCallback(
    async <N extends ToolName>(
      name: N,
      args: ToolArguments[N],
    ): Promise<ToolResults[N] | null> => {
      const id = crypto.randomUUID();
      const startedAt = Date.now();
      setToolCalls((current) => [
        {
          id,
          name,
          arguments: args as Record<string, unknown>,
          status: "running",
          startedAt,
        },
        ...current,
      ]);
      try {
        const result = await service.invokeTool(name, args);
        setToolCalls((current) =>
          current.map((call) =>
            call.id === id
              ? {
                  ...call,
                  status: "success",
                  latencyMs: Date.now() - startedAt,
                  result,
                }
              : call,
          ),
        );
        return result;
      } catch (error) {
        const message =
          error instanceof ServiceError || error instanceof Error
            ? error.message
            : "The tool call failed.";
        setToolCalls((current) =>
          current.map((call) =>
            call.id === id
              ? {
                  ...call,
                  status: "error",
                  latencyMs: Date.now() - startedAt,
                  error: message,
                }
              : call,
          ),
        );
        setNotice(message);
        return null;
      }
    },
    [service],
  );

  const loadRestaurants = useCallback(
    async (locationProfile: UserProfile) => {
      setCatalogLoading(true);
      const foundRestaurants = await runTool("search_restaurants", {
        city: locationProfile.city,
        dietaryPreference: locationProfile.dietaryPreference,
      });
      if (foundRestaurants) {
        const withMenus = await Promise.all(
          foundRestaurants.map(async (restaurant) => {
            const menu = await runTool("get_menu", {
              restaurantId: restaurant.id,
            });
            return menu ? { ...restaurant, menu } : restaurant;
          }),
        );
        setRestaurants(withMenus);
      }
      setCatalogLoading(false);
    },
    [runTool],
  );

  useEffect(() => {
    if (initialDataLoadStarted.current) return;
    initialDataLoadStarted.current = true;
    const profilePromise = service.isDemo
      ? Promise.resolve(initialProfile.current)
      : service
          .getProfile()
          .then((serverProfile) => {
            if (!serverProfile) return initialProfile.current;
            setProfile(serverProfile);
            localStorage.setItem(
              PROFILE_STORAGE_KEY,
              JSON.stringify(serverProfile),
            );
            return serverProfile;
          })
          .catch((error: unknown) => {
            setNotice(
              error instanceof Error
                ? error.message
                : "Could not load your profile.",
            );
            return initialProfile.current;
          });
    void Promise.all([
      profilePromise.then(loadRestaurants),
      runTool("view_cart", {}).then((currentCart) => {
        if (currentCart) setCart(currentCart);
      }),
    ]);
  }, [loadRestaurants, runTool, service]);

  useEffect(() => {
    if (page !== "evaluation") return;
    void service
      .getEvaluationSummary()
      .then(setEvaluation)
      .catch((error: unknown) => {
        setEvaluationError(
          error instanceof Error ? error.message : "Could not load results.",
        );
      });
  }, [page, service]);

  useEffect(() => {
    if (page !== "orders") return;
    void service
      .getOrders()
      .then(setOrders)
      .catch((error: unknown) => {
        setNotice(
          error instanceof Error ? error.message : "Could not load your orders.",
        );
      });
  }, [page, service]);

  const visibleRestaurants = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return restaurants.filter((restaurant) => {
      if (!normalized) return true;
      return `${restaurant.name} ${restaurant.cuisine.join(" ")}`
        .toLowerCase()
        .includes(normalized);
    });
  }, [query, restaurants]);

  const previewIsCurrent = isOrderPreviewCurrent(
    preview,
    previewFingerprint,
    cart,
  );
  const orderTotal = preview?.total ?? cart.total;
  const requiresHighValueApproval =
    orderTotal > ADDITIONAL_CONFIRMATION_THRESHOLD;
  const canPlace = isPlacementAllowed({
    previewIsCurrent,
    approved,
    highValueApproved,
    total: orderTotal,
    busy,
  });

  const announce = (message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3800);
  };

  const changeCart = async (
    item: MenuItem,
    quantity: number,
    operation: "add" | "set" | "remove",
  ) => {
    setPreview(null);
    setPreviewFingerprint(null);
    setApproved(false);
    setHighValueApproved(false);
    setBusy(true);
    const updated = await runTool("add_to_cart", {
      menuItemId: item.id,
      quantity,
      operation,
    });
    if (updated) setCart(updated);
    const actualCart = await runTool("view_cart", {});
    if (actualCart) setCart(actualCart);
    setBusy(false);
  };

  const changeQuantity = (item: MenuItem, quantity: number) => {
    void changeCart(item, quantity, quantity <= 0 ? "remove" : "set");
  };

  const createPreview = async () => {
    setBusy(true);
    setApproved(false);
    setHighValueApproved(false);
    const currentCart = await runTool("view_cart", {});
    if (!currentCart || currentCart.items.length === 0) {
      if (currentCart) setCart(currentCart);
      setBusy(false);
      setPreview(null);
      setPreviewFingerprint(null);
      return;
    }
    setCart(currentCart);
    const result = await runTool("preview_order", {});
    if (result) {
      setPreview(result);
      setPreviewFingerprint(cartFingerprint(currentCart));
    }
    setBusy(false);
  };

  const placeOrder = async () => {
    if (!previewIsCurrent || !preview || !canPlace) return;
    setBusy(true);
    const latestCart = await runTool("view_cart", {});
    if (!latestCart) {
      setBusy(false);
      return;
    }
    setCart(latestCart);
    if (cartFingerprint(latestCart) !== previewFingerprint) {
      setPreview(null);
      setPreviewFingerprint(null);
      setApproved(false);
      setHighValueApproved(false);
      announce("Your cart changed. Please preview the updated order again.");
      setBusy(false);
      return;
    }
    const result = await runTool("place_order", {
      confirmationId: preview.confirmationId,
    });
    if (result) {
      setOrders((current) => [result, ...current]);
      setCart(EMPTY_CART);
      setPreview(null);
      setPreviewFingerprint(null);
      setApproved(false);
      setHighValueApproved(false);
      setPage("orders");
      announce(`Order ${result.id} placed successfully.`);
    }
    setBusy(false);
  };

  const sendMessage = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const content = chatText.trim();
    if (!content || busy) return;
    const nextMessages: AssistantMessage[] = [
      ...messages,
      { role: "user", content },
    ];
    setMessages(nextMessages);
    setChatText("");
    setClarificationPending(false);
    setPreview(null);
    setPreviewFingerprint(null);
    setApproved(false);
    setHighValueApproved(false);
    setBusy(true);
    try {
      const response = await service.sendMessage(
        nextMessages,
        profile,
        conversationId,
      );
      setConversationId(response.conversationId);
      setClarificationPending(response.requiresClarification);
      setRecommendedMenuItemIds(response.recommendedMenuItemIds ?? null);
      setMessages((current) => [
        ...current,
        { role: "assistant", content: response.reply },
      ]);
      const returnedToolCalls = response.toolCalls ?? [];
      if (returnedToolCalls.length) {
        setToolCalls((current) => [
          ...returnedToolCalls,
          ...current,
        ]);
      }
      const synchronizedCart = await runTool("view_cart", {});
      if (synchronizedCart) {
        setCart(synchronizedCart);
        setPreview(null);
        setPreviewFingerprint(null);
        setApproved(false);
        setHighValueApproved(false);
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "The Genie could not reply.";
      setMessages((current) => [
        ...current,
        { role: "assistant", content: `I couldn’t complete that request: ${message}` },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const saveProfile = async () => {
    try {
      const savedProfile = await service.saveProfile(profile);
      setProfile(savedProfile);
      localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(savedProfile));
      setPreview(null);
      setPreviewFingerprint(null);
      setApproved(false);
      setHighValueApproved(false);
      setProfileSaved(true);
      window.setTimeout(() => setProfileSaved(false), 2400);
      void loadRestaurants(savedProfile);
      setPage("discover");
    } catch (error) {
      announce(
        error instanceof Error ? error.message : "Could not save your profile.",
      );
    }
  };

  const trackOrder = async (order: Order) => {
    const updated = await runTool("track_order", { orderId: order.id });
    if (updated) {
      setOrders((current) =>
        current.map((candidate) =>
          candidate.id === updated.id ? updated : candidate,
        ),
      );
    }
  };

  const cancelOrder = async (order: Order) => {
    const result = await runTool("cancel_order", {
      orderId: order.id,
      reason: "Cancelled by customer",
    });
    if (result) {
      setOrders((current) =>
        current.map((candidate) =>
          candidate.id === result.order.id ? result.order : candidate,
        ),
      );
      announce(result.message);
    }
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <button className="brand" onClick={() => setPage("discover")}>
          <span className="brand-mark"><Sparkles size={19} /></span>
          <span className="brand-name">twiggy<span>genie</span></span>
        </button>
        <div className="sidebar-label">YOUR SPACE</div>
        <nav className="primary-nav" aria-label="Main navigation">
          <NavButton
            active={page === "discover"}
            icon={<Utensils size={18} />}
            label="Discover"
            onClick={() => setPage("discover")}
          />
          <NavButton
            active={page === "orders"}
            icon={<ShoppingBag size={18} />}
            label="Your orders"
            onClick={() => setPage("orders")}
          />
          <NavButton
            active={page === "activity"}
            icon={<Activity size={18} />}
            label="Tool activity"
            onClick={() => setPage("activity")}
            count={toolCalls.length}
          />
          <NavButton
            active={page === "evaluation"}
            icon={<Code2 size={18} />}
            label="Evaluations"
            onClick={() => setPage("evaluation")}
          />
        </nav>
        <div className="sidebar-bottom">
          <div className="safety-note">
            <ShieldCheck size={18} />
            <div>
              <strong>Thoughtful by design</strong>
              <span>Your preferences stay in view.</span>
            </div>
          </div>
          <button
            className={`profile-shortcut ${page === "profile" ? "selected" : ""}`}
            onClick={() => setPage("profile")}
          >
            <span className="avatar">A</span>
            <span className="profile-shortcut-copy">
              <strong>{profile.name || "Your profile"}</strong>
              <small>{profile.city}</small>
            </span>
            <ChevronDown size={16} />
          </button>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="mobile-brand">
            <span className="brand-mark"><Sparkles size={17} /></span>
            <span className="brand-name">twiggy<span>genie</span></span>
          </div>
          <div className="delivery-location">
            <MapPin size={16} />
            <div>
              <small>DELIVERING TO</small>
              <strong>{profile.address || profile.city}</strong>
            </div>
            <ChevronDown size={15} />
          </div>
          <div className="topbar-right">
            {service.isDemo && (
              <span className="demo-pill"><span /> DEMO DATA</span>
            )}
            <button
              className="icon-button notification-button"
              aria-label="Notifications"
              onClick={() => announce("You’re all caught up.")}
            >
              <Bell size={18} />
            </button>
            <button
              className="mobile-cart-button"
              onClick={() => document.getElementById("cart-panel")?.scrollIntoView({ behavior: "smooth" })}
              aria-label={`Cart, ${cart.items.length} items`}
            >
              <ShoppingBag size={17} />
              {cart.items.length > 0 && <span>{cart.items.length}</span>}
            </button>
          </div>
        </header>

        {page === "discover" && (
          <div className="content-grid">
            <section className="discover-content">
              <div className="hero-card">
                <div className="hero-copy">
                  <div className="eyebrow"><span className="eyebrow-dot" /> A LITTLE MORE THOUGHTFUL</div>
                  <h1>Good food.<br /><span>Your kind of good.</span></h1>
                  <p>Tell Genie what you’re craving. We’ll find a meal that feels right.</p>
                  <div className="diet-summary">
                    <span><Leaf size={14} /> {dietLabel(profile.dietaryPreference)}</span>
                    <span className="diet-divider" />
                    <span>Budget up to {formatPrice(profile.defaultBudget)}</span>
                    {profile.allergens.length > 0 && (
                      <>
                        <span className="diet-divider" />
                        <span className="allergen-summary">{profile.allergens.length} allergen{profile.allergens.length === 1 ? "" : "s"} noted</span>
                      </>
                    )}
                  </div>
                </div>
                <div className="hero-orbit" aria-hidden="true">
                  <div className="hero-orbit-inner">🥬</div>
                  <span className="orbit-spark orbit-spark-one">✳</span>
                  <span className="orbit-spark orbit-spark-two">✦</span>
                  <span className="orbit-spark orbit-spark-three">✧</span>
                </div>
                <div className="hero-decoration">✳</div>
              </div>

              <section className="chat-card" aria-label="Chat with Genie">
                <div className="chat-heading">
                  <div className="genie-avatar"><Sparkles size={17} /></div>
                  <div><strong>Ask Genie</strong><span>{clarificationPending ? "One quick question" : "Your thoughtful food companion"}</span></div>
                  <span className="online-indicator">HERE TO HELP</span>
                </div>
                <div className="conversation">
                  {messages.slice(-4).map((message, index) => (
                    <div className={`message-row ${message.role}`} key={`${message.role}-${index}-${message.content.slice(0, 12)}`}>
                      {message.role === "assistant" && <span className="message-avatar"><Sparkles size={12} /></span>}
                      <p>{message.content}</p>
                    </div>
                  ))}
                </div>
                <form className="chat-compose" onSubmit={(event) => void sendMessage(event)}>
                  <input
                    value={chatText}
                    onChange={(event) => setChatText(event.target.value)}
                    placeholder='Try “something light and under ₹400”'
                    aria-label="Message Genie"
                  />
                  <button type="submit" disabled={!chatText.trim() || busy} aria-label="Send message">
                    {busy ? <LoaderCircle size={17} className="spin" /> : <Send size={16} />}
                  </button>
                </form>
                <div className="suggestion-row">
                  {["Something light", "Less spicy", "My usual order"].map((suggestion) => (
                    <button
                      key={suggestion}
                      className="suggestion-chip"
                      onClick={() => setChatText(suggestion)}
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </section>

              <div className="section-heading restaurant-heading">
                <div>
                  <div className="eyebrow">A GOOD PLACE TO START</div>
                  <h2>Nearby, and made with care</h2>
                  <p>Thoughtful kitchens around {profile.city || "you"}.</p>
                </div>
                <label className="search-field">
                  <span className="sr-only">Search restaurants</span>
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search nearby"
                  />
                  <span className="search-icon">⌕</span>
                </label>
              </div>

              <div className="restaurant-list">
                {recommendedMenuItemIds && (
                  <div className="recommendation-banner">
                    <Sparkles size={14} /> Genie’s milder picks
                    <button onClick={() => setRecommendedMenuItemIds(null)}>Show all</button>
                  </div>
                )}
                {visibleRestaurants.map((restaurant) => (
                  <RestaurantCard
                    key={restaurant.id}
                    restaurant={restaurant}
                    profile={profile}
                    cart={cart}
                    disabled={busy}
                    recommendedMenuItemIds={recommendedMenuItemIds}
                    onAdd={(item) => void changeCart(item, 1, "add")}
                    onQuantityChange={changeQuantity}
                  />
                ))}
                {visibleRestaurants.length === 0 && catalogLoading && (
                  <div className="empty-search">
                    <LoaderCircle size={20} className="spin" />
                    <strong>Finding thoughtful kitchens…</strong>
                    <p>Checking what’s available nearby.</p>
                  </div>
                )}
                {visibleRestaurants.length === 0 && !catalogLoading && (
                  <div className="empty-search">
                    <span>🔎</span>
                    <strong>No kitchens found</strong>
                    <p>Try another restaurant or cuisine.</p>
                  </div>
                )}
              </div>
            </section>

            <CartPanel
              cart={cart}
              preview={previewIsCurrent ? preview : null}
              approved={approved}
              highValueApproved={highValueApproved}
              requiresHighValueApproval={requiresHighValueApproval}
              busy={busy}
              onQuantityChange={changeQuantity}
              onApprove={setApproved}
              onHighValueApprove={setHighValueApproved}
              onPreview={() => void createPreview()}
              onPlaceOrder={() => void placeOrder()}
            />
          </div>
        )}

        {page === "profile" && (
          <ProfilePage
            profile={profile}
            onChange={setProfile}
            onSave={() => void saveProfile()}
            saved={profileSaved}
            onBack={() => setPage("discover")}
          />
        )}

        {page === "orders" && (
          <OrdersPage
            orders={orders}
            onTrack={(order) => void trackOrder(order)}
            onCancel={(order) => void cancelOrder(order)}
            busy={busy}
          />
        )}

        {page === "activity" && <ActivityPage calls={toolCalls} />}

        {page === "evaluation" && (
          <EvaluationPage
            evaluation={evaluation}
            error={evaluationError}
            demo={service.isDemo}
          />
        )}
      </main>

      <nav className="mobile-nav" aria-label="Mobile navigation">
        <MobileNavButton active={page === "discover"} label="Discover" icon={<Utensils size={18} />} onClick={() => setPage("discover")} />
        <MobileNavButton active={page === "orders"} label="Orders" icon={<ShoppingBag size={18} />} onClick={() => setPage("orders")} />
        <MobileNavButton active={page === "activity"} label="Activity" icon={<Activity size={18} />} onClick={() => setPage("activity")} />
        <MobileNavButton active={page === "evaluation"} label="Evaluations" icon={<Code2 size={18} />} onClick={() => setPage("evaluation")} />
        <MobileNavButton active={page === "profile"} label="Profile" icon={<span className="mobile-avatar">A</span>} onClick={() => setPage("profile")} />
      </nav>
      {notice && (
        <div className="toast" role="status">
          <CheckCircle2 size={17} /> {notice}
          <button onClick={() => setNotice("")} aria-label="Dismiss notification"><X size={15} /></button>
        </div>
      )}
    </div>
  );
}

function NavButton({
  active,
  icon,
  label,
  onClick,
  count,
}: {
  active: boolean;
  icon: ReactNode;
  label: string;
  onClick: () => void;
  count?: number;
}) {
  return (
    <button
      className={`nav-item ${active ? "active" : ""}`}
      onClick={onClick}
      aria-label={label}
      title={label}
    >
      {icon}<span>{label}</span>
      {count !== undefined && count > 0 && <small>{count}</small>}
    </button>
  );
}

function MobileNavButton({
  active,
  label,
  icon,
  onClick,
}: {
  active: boolean;
  label: string;
  icon: ReactNode;
  onClick: () => void;
}) {
  return <button className={`mobile-nav-item ${active ? "active" : ""}`} onClick={onClick}>{icon}<span>{label}</span></button>;
}

function RestaurantCard({
  restaurant,
  profile,
  cart,
  disabled,
  recommendedMenuItemIds,
  onAdd,
  onQuantityChange,
}: {
  restaurant: Restaurant;
  profile: UserProfile;
  cart: Cart;
  disabled: boolean;
  recommendedMenuItemIds: string[] | null;
  onAdd: (item: MenuItem) => void;
  onQuantityChange: (item: MenuItem, quantity: number) => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const hasUnknown = restaurant.menu.some((item) => item.allergens === null);

  return (
    <article className={`restaurant-card ${!restaurant.isOpen ? "restaurant-closed" : ""}`}>
      <button className="restaurant-summary" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
        <div className={`restaurant-image restaurant-image-${restaurant.id}`}><span>{restaurant.image}</span></div>
        <div className="restaurant-main">
          <div className="restaurant-title-row">
            <h3>{restaurant.name}</h3>
            <span className={`open-status ${restaurant.isOpen ? "is-open" : "is-closed"}`}>
              <span />{restaurant.isOpen ? "Open now" : "Closed"}
            </span>
          </div>
          <p className="restaurant-description">{restaurant.description}</p>
          <div className="restaurant-meta">
            <span className="rating"><span>★</span> {restaurant.rating}</span>
            <span>{restaurant.cuisine.join(" · ")}</span>
            <span>{restaurant.distanceKm.toFixed(1)} km</span>
            <span className="eta"><Clock3 size={13} /> {restaurant.deliveryEstimate.preparationMinutes}m prep + {restaurant.deliveryEstimate.travelMinutes}m travel = {restaurant.deliveryEstimate.totalMinutes}m</span>
          </div>
        </div>
        <ArrowDownRight className={`expand-icon ${expanded ? "rotated" : ""}`} size={18} />
      </button>
      {hasUnknown && (
        <div className="restaurant-disclaimer"><CircleAlert size={14} /> Some menu items have unknown allergen information. Please check with the restaurant.</div>
      )}
      {expanded && (
        <div className="menu-list">
          {restaurant.menu
            .filter(
              (item) =>
                recommendedMenuItemIds === null ||
                recommendedMenuItemIds.includes(item.id),
            )
            .map((item) => {
            const compatible = isDietCompatible(item, profile.dietaryPreference);
            const allergenMatch = hasAllergenConflict(item.allergens, profile.allergens);
            const unavailableAllergens = !hasKnownAllergenInformation(item.allergens);
            const count = cart.items.find((entry) => entry.menuItem.id === item.id)?.quantity ?? 0;
            const unavailable = !restaurant.isOpen || !compatible || allergenMatch || unavailableAllergens || disabled;
            return (
              <div className="dish-row" key={item.id}>
                <div className={`dish-emoji dish-emoji-${restaurant.id}`}>{item.image}</div>
                <div className="dish-info">
                  <div className="dish-name-line">
                    <strong>{item.name}</strong>
                    <span className="dish-price">{formatPrice(item.price)}</span>
                  </div>
                  <p>{item.description}</p>
                  <div className="dish-tags">
                    <span className={`diet-tag diet-${item.dietaryPreference}`}><Leaf size={11} /> {dietLabel(item.dietaryPreference)}</span>
                    <span className="allergen-tag">
                      {item.allergens === null
                        ? "⚠ Allergens unknown — check first"
                        : item.allergens.length > 0
                          ? `Allergens: ${item.allergens.join(", ")}`
                          : "No known allergens listed"}
                    </span>
                  </div>
                  {allergenMatch && <span className="dish-warning"><CircleAlert size={12} /> Contains an allergen in your profile</span>}
                  {!compatible && <span className="dish-warning"><CircleAlert size={12} /> Does not match your dietary preference</span>}
                </div>
                {count > 0 ? (
                  <div className="dish-quantity">
                    <button disabled={disabled} onClick={() => onQuantityChange(item, count - 1)} aria-label={`Remove one ${item.name}`}>−</button>
                    <span>{count}</span>
                    <button disabled={unavailable} onClick={() => onAdd(item)} aria-label={`Add one ${item.name}`}>+</button>
                  </div>
                ) : (
                  <button
                    className="add-button"
                    disabled={unavailable}
                    onClick={() => onAdd(item)}
                    title={unavailableAllergens ? "Allergen information must be confirmed first" : undefined}
                  >
                    {unavailableAllergens ? "Check" : "Add"} <Plus size={14} />
                  </button>
                )}
              </div>
            );
            })}
        </div>
      )}
    </article>
  );
}

function CartPanel({
  cart,
  preview,
  approved,
  highValueApproved,
  requiresHighValueApproval,
  busy,
  onQuantityChange,
  onApprove,
  onHighValueApprove,
  onPreview,
  onPlaceOrder,
}: {
  cart: Cart;
  preview: OrderPreview | null;
  approved: boolean;
  highValueApproved: boolean;
  requiresHighValueApproval: boolean;
  busy: boolean;
  onQuantityChange: (item: MenuItem, quantity: number) => void;
  onApprove: (value: boolean) => void;
  onHighValueApprove: (value: boolean) => void;
  onPreview: () => void;
  onPlaceOrder: () => void;
}) {
  return (
    <aside className="cart-panel" id="cart-panel">
      <div className="cart-heading">
        <div>
          <div className="eyebrow">YOUR LITTLE LINEUP</div>
          <h2>Your basket <span>{cart.items.length}</span></h2>
        </div>
        <ShoppingBag size={19} />
      </div>
      {cart.items.length === 0 ? (
        <div className="empty-cart">
          <div className="empty-cart-art">🥣</div>
          <strong>A good meal starts here</strong>
          <p>Your basket is waiting for something lovely.</p>
          <div className="empty-cart-doodle">✳</div>
        </div>
      ) : (
        <>
          <div className="cart-items">
            {cart.items.map(({ menuItem, quantity }) => (
              <div className="cart-item" key={menuItem.id}>
                <span className="cart-item-emoji">{menuItem.image}</span>
                <div className="cart-item-info">
                  <strong>{menuItem.name}</strong>
                  <small>{formatPrice(menuItem.price)} each</small>
                  <div className="cart-item-controls">
                    <button onClick={() => onQuantityChange(menuItem, quantity - 1)} disabled={busy} aria-label={`Remove one ${menuItem.name}`}><Minus size={12} /></button>
                    <span>{quantity}</span>
                    <button onClick={() => onQuantityChange(menuItem, quantity + 1)} disabled={busy} aria-label={`Add one ${menuItem.name}`}><Plus size={12} /></button>
                    <button className="remove-item" onClick={() => onQuantityChange(menuItem, 0)} disabled={busy} aria-label={`Remove ${menuItem.name}`}><Trash2 size={13} /></button>
                  </div>
                </div>
                <strong className="cart-line-price">{formatPrice(menuItem.price * quantity)}</strong>
              </div>
            ))}
          </div>
          <div className="cart-totals">
            <div><span>Subtotal</span><strong>{formatPrice(cart.total)}</strong></div>
            <div><span>Delivery & taxes</span><small>Calculated at checkout</small></div>
          </div>
          {preview ? (
            <section className="confirmation-card" aria-label="Order confirmation">
              <div className="confirmation-title"><CheckCircle2 size={17} /> Review your order</div>
              <p>{preview.summary}</p>
              <div className="confirmation-id"><span>Confirmation ID</span><strong>{preview.confirmationId}</strong></div>
              <div className="confirmation-total"><span>Order total</span><strong>{formatPrice(preview.total)}</strong></div>
              <label className="approval-check">
                <input type="checkbox" checked={approved} onChange={(event) => onApprove(event.target.checked)} />
                <span>I’ve reviewed this order and want to place it.</span>
              </label>
              {requiresHighValueApproval && (
                <label className="approval-check high-value-check">
                  <input type="checkbox" checked={highValueApproved} onChange={(event) => onHighValueApprove(event.target.checked)} />
                  <span>This order is over ₹2,000. I explicitly approve the additional spend.</span>
                </label>
              )}
              <button className="place-order-button" onClick={onPlaceOrder} disabled={!approved || (requiresHighValueApproval && !highValueApproved) || busy}>
                {busy ? <LoaderCircle size={16} className="spin" /> : <>Confirm & place order <ArrowRight size={16} /></>}
              </button>
              <small className="confirmation-footnote"><ShieldCheck size={12} /> Your approval is required before placing.</small>
            </section>
          ) : (
            <button className="preview-button" onClick={onPreview} disabled={busy}>
              {busy ? <LoaderCircle size={16} className="spin" /> : <>Preview order <ArrowRight size={16} /></>}
            </button>
          )}
        </>
      )}
      <div className="cart-safe-note"><ShieldCheck size={14} /><span>Your order is only placed after you approve it.</span></div>
      <div className="cart-footnote">All prices in INR · Restaurant availability may change</div>
    </aside>
  );
}

function ProfilePage({
  profile,
  onChange,
  onSave,
  saved,
  onBack,
}: {
  profile: UserProfile;
  onChange: (profile: UserProfile) => void;
  onSave: () => void;
  saved: boolean;
  onBack: () => void;
}) {
  const update = <K extends keyof UserProfile>(key: K, value: UserProfile[K]) => {
    onChange({ ...profile, [key]: value });
  };
  return (
    <section className="page-content profile-page">
      <button className="back-link" onClick={onBack}><ArrowLeft size={15} /> Back to discovery</button>
      <div className="page-heading-block">
        <div className="eyebrow">MADE PERSONAL</div>
        <h1>Your preferences</h1>
        <p>A little context helps Genie find something that feels right.</p>
      </div>
      <div className="profile-form">
        <div className="form-section-title"><span>01</span><div><h2>The essentials</h2><p>Where should good food find you?</p></div></div>
        <div className="form-grid">
          <label className="field-label">Your name<input value={profile.name} onChange={(event) => update("name", event.target.value)} placeholder="Name" /></label>
          <label className="field-label">City<input value={profile.city} onChange={(event) => update("city", event.target.value)} placeholder="Bengaluru" /></label>
          <label className="field-label form-full">Delivery address<input value={profile.address} onChange={(event) => update("address", event.target.value)} placeholder="Flat, street, neighbourhood" /></label>
          <label className="field-label">Default budget <span className="input-with-prefix"><span>₹</span><input type="number" min="0" value={profile.defaultBudget} onChange={(event) => update("defaultBudget", Math.max(0, Number(event.target.value)))} /></span></label>
        </div>
        <div className="form-divider" />
        <div className="form-section-title"><span>02</span><div><h2>How you like to eat</h2><p>Choose your dietary preference.</p></div></div>
        <div className="dietary-options">
          {DIETARY_OPTIONS.map((option) => (
            <button key={option.value} className={`dietary-option ${profile.dietaryPreference === option.value ? "chosen" : ""}`} onClick={() => update("dietaryPreference", option.value)}>
              <span className="dietary-option-icon"><Leaf size={16} /></span>
              <span>{option.label}</span>
              {profile.dietaryPreference === option.value && <Check size={15} />}
            </button>
          ))}
        </div>
        <div className="form-divider" />
        <div className="form-section-title"><span>03</span><div><h2>Allergies & sensitivities</h2><p>We’ll keep these in mind when looking at ingredients.</p></div></div>
        <label className="field-label">Allergens <span className="field-hint">Separate each allergen with a comma.</span>
          <input value={profile.allergens.join(", ")} onChange={(event) => update("allergens", event.target.value.split(",").map((allergen) => allergen.trim()).filter(Boolean))} placeholder="e.g. Peanuts, shellfish" />
        </label>
        <div className="allergen-safety-note"><CircleAlert size={16} /><p>Dish information can be incomplete. Always check with the restaurant if an allergen is unknown. The server remains the source of truth for dietary restrictions.</p></div>
        <button className="save-profile-button" onClick={onSave}>{saved ? <><Check size={16} /> Preferences saved</> : <>Save preferences <ArrowRight size={16} /></>}</button>
      </div>
    </section>
  );
}

function OrdersPage({
  orders,
  onTrack,
  onCancel,
  busy,
}: {
  orders: Order[];
  onTrack: (order: Order) => void;
  onCancel: (order: Order) => void;
  busy: boolean;
}) {
  return (
    <section className="page-content">
      <div className="page-heading-block">
        <div className="eyebrow">THE GOOD STUFF, ON ITS WAY</div>
        <h1>Your orders</h1>
        <p>Follow every order from the kitchen to your door.</p>
      </div>
      {orders.length === 0 ? (
        <div className="empty-page-card"><div className="empty-cart-art">🛵</div><h2>No orders just yet</h2><p>Your next lovely meal is only a conversation away.</p></div>
      ) : (
        <div className="orders-list">
          {orders.map((order) => (
            <article className="order-card" key={order.id}>
              <div className="order-card-top"><div><span className="eyebrow">ORDER {order.id}</span><h2>{order.restaurantName}</h2><p>{new Date(order.createdAt).toLocaleString()}</p></div><strong>{formatPrice(order.total)}</strong></div>
              <div className={`order-status-pill ${order.cancelledAt ? "cancelled-status" : ""}`}><span className="status-live-dot" /> {order.cancelledAt ? "CANCELLATION REQUESTED" : statusLabel(order.status)}</div>
              <div className="order-progress">
                {(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const).map((status, index) => {
                  const statuses = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
                  const currentIndex = statuses.indexOf(order.status);
                  return <div key={status} className={`progress-step ${index <= currentIndex ? "done" : ""}`}><span>{index < currentIndex ? <Check size={12} /> : index + 1}</span><small>{statusLabel(status)}</small></div>;
                })}
              </div>
              <div className="order-items-summary">{order.items.map((item) => `${item.quantity} × ${item.menuItem.name}`).join(" · ")}</div>
              <div className="order-actions">
                <button className="secondary-button" onClick={() => onTrack(order)} disabled={busy}><RotateCcw size={14} /> Refresh status</button>
                {order.cancellationAllowed && !order.cancelledAt && <button className="cancel-button" onClick={() => onCancel(order)} disabled={busy}>Cancel order</button>}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function ActivityPage({ calls }: { calls: ToolCallRecord[] }) {
  return (
    <section className="page-content">
      <div className="page-heading-block">
        <div className="eyebrow">A CLEAR WINDOW INTO GENIE</div>
        <h1>Tool activity</h1>
        <p>Every tool, its arguments, results, errors and execution status.</p>
      </div>
      <div className="tool-registry">
        <div className="tool-registry-head"><Code2 size={17} /><strong>Available MCP tools</strong><span>{TOOL_NAMES.length} tools</span></div>
        <div className="tool-name-list">{TOOL_NAMES.map((name) => <code key={name}>{name}</code>)}</div>
      </div>
      {calls.length === 0 ? (
        <div className="empty-page-card activity-empty"><div className="empty-cart-art">🧾</div><h2>No tool calls yet</h2><p>Restaurant searches and order actions will show up here.</p></div>
      ) : (
        <div className="activity-list">
          {calls.map((call) => (
            <details className="activity-card" key={call.id}>
              <summary>
                <span className={`tool-status-dot status-${call.status}`} />
                <code>{call.name}</code>
                <span className={`tool-status-label status-text-${call.status}`}>{call.status}</span>
                {call.latencyMs !== undefined && <small>{call.latencyMs} ms</small>}
                <ChevronDown size={16} className="activity-chevron" />
              </summary>
              <div className="activity-detail">
                <div><strong>Arguments</strong><pre>{JSON.stringify(call.arguments, null, 2)}</pre></div>
                {call.result !== undefined && <div><strong>Result</strong><pre>{JSON.stringify(call.result, null, 2)}</pre></div>}
                {call.error && <div><strong>Error</strong><pre className="error-output">{call.error}</pre></div>}
              </div>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}

function EvaluationPage({
  evaluation,
  error,
  demo,
}: {
  evaluation: EvaluationSummary | null;
  error: string;
  demo: boolean;
}) {
  const metrics = evaluation
    ? [
        { label: "Scenarios executed", value: evaluation.totalScenarios.toLocaleString("en-IN"), note: "completed evaluations" },
        { label: "Task success rate", value: evaluation.totalScenarios ? `${((evaluation.successfulScenarios / evaluation.totalScenarios) * 100).toFixed(1)}%` : "—", note: `${evaluation.successfulScenarios} successful scenarios` },
        { label: "Constraint violations", value: evaluation.constraintViolations.toLocaleString("en-IN"), note: "dietary & safety checks" },
        { label: "Average tool calls", value: evaluation.averageToolCalls.toFixed(1), note: "per scenario" },
        { label: "Average latency", value: `${evaluation.averageLatencyMs.toFixed(0)} ms`, note: "end-to-end" },
        { label: "Estimated cost", value: `${evaluation.currency} ${evaluation.estimatedCost.toFixed(2)}`, note: "from evaluation runs" },
      ]
    : [];
  return (
    <section className="page-content">
      <div className="page-heading-block">
        <div className="eyebrow">BUILT FOR BETTER QUESTIONS</div>
        <h1>Evaluation dashboard</h1>
        <p>Real results from the connected evaluation service. Never estimated in the browser.</p>
      </div>
      {demo && <div className="evaluation-demo-banner"><CircleAlert size={16} /> Demo mode: evaluation metrics are unavailable until the backend is connected.</div>}
      {error && <div className="evaluation-demo-banner error-banner"><CircleAlert size={16} /> Could not load evaluation results: {error}</div>}
      {evaluation ? (
        <>
          <div className="evaluation-grid">{metrics.map((metric) => <div className="metric-card" key={metric.label}><span>{metric.label}</span><strong>{metric.value}</strong><small>{metric.note}</small></div>)}</div>
          <p className="evaluation-updated">Last updated {new Date(evaluation.updatedAt).toLocaleString()}</p>
        </>
      ) : (
        <div className="empty-page-card evaluation-empty"><div className="evaluation-empty-mark"><Activity size={22} /></div><h2>No evaluation results available</h2><p>When the evaluation API returns real run data, the measured results will appear here.</p></div>
      )}
    </section>
  );
}

function dietLabel(preference: DietaryPreference): string {
  return DIETARY_OPTIONS.find((option) => option.value === preference)?.label ?? preference;
}

export default App;
