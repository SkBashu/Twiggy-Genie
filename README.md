# Twiggy-Genie

AI-powered food ordering platform that enables users to discover restaurants,
customize food orders, and place orders through any MCP-compatible AI assistant
using secure APIs, intelligent agents, and built-in safety guardrails.

## Frontend

The React + TypeScript frontend includes profile preferences, restaurant/menu
discovery, cart editing, an explicit order-preview and approval flow, order
tracking/cancellation, MCP tool activity, and an evaluation dashboard.

### Run locally

```sh
npm install
npm run dev
```

In development, the app uses an isolated, clearly labelled demo adapter when
`VITE_API_BASE_URL` is unset. Set `VITE_API_BASE_URL` to connect to the API;
`VITE_USE_MOCK_DATA=true` explicitly selects the demo adapter. Copy
`.env.example` to `.env.local` to configure the frontend. Never place API
credentials or secrets in frontend environment variables.

```sh
npm run typecheck
npm run lint
npm test
npm run build
```

### API integration contract

The typed service client expects the Express API to expose:

- `POST /api/mcp/tools/{toolName}` with `{ "arguments": ... }` for the eight
  exact MCP tools in `src/types.ts`.
- `POST /api/genie/chat` for conversation turns and optional tool execution
  records (`toolCalls`) returned by the agent.
- `GET /api/profile` and `PUT /api/profile` for the typed user profile.
- `GET /api/orders` for the user's order history.
- `GET /api/evaluations/summary` for measured evaluation results.

Successful endpoints return the corresponding typed JSON payload. Errors are
shown in the tool activity or UI; the client uses same-origin credentials and
does not store authentication tokens. The API, database, MCP server, Genie
agent, authoritative dietary/allergen enforcement, and actual evaluation
pipeline are not included in this frontend repository.

### Safety and demo boundaries

Order placement requires a current `preview_order` confirmation ID and explicit
user approval. A changed cart invalidates its preview; totals above ₹2,000
require a separate approval. This client-side flow is not a security boundary:
the backend must independently validate confirmation IDs, totals, cart state,
restaurant availability, dietary preferences, and allergens.

Dish allergen data marked unknown is warned about and cannot be added from the
frontend. Restaurant/menu text is rendered as text, never executed as HTML.
The evaluation dashboard only displays API-provided results and stays empty
when no evaluation data is available. Demo restaurants and demo order behavior
are isolated in `src/data.ts` and `src/service.ts`; they are not real backend or
MCP integrations.
