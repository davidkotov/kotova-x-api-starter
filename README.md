# Kotova X API starter

An example integration of the [Kotova X API](https://docs.kotova.io/x/api), and a
starting point for your own. It is a small Next.js app that gets live quotes, creates
orders and tracks them until they finish, with your API key kept on the server.

**Live demo:** Kotova runs this app at https://convert.kotova.io, against the
production API. Orders there are real orders with real funds.

> **Example code, no warranty.** This repository is provided "as is" under the
> [MIT License](LICENSE), without warranty of any kind. Your use of the Kotova X API is
> governed by the [Kotova X API Terms](https://kotova.io/terms/api), not by this license.
> Before you show quotes to users, read the
> [display requirements](https://docs.kotova.io/x/api/display-requirements).

**Every order is a real order at its source.** A quote has no side effects. An order
that nobody funds expires and nothing is owed, but it counts towards your open-order
limit until then. To try the whole flow, use a small amount, send the deposit from a
wallet you control and receive at an address you control.

## Quick start

Requirements: Node.js 22 or later, pnpm 9.

```bash
pnpm install
cp .env.example .env.local   # then set KOTOVA_API_KEY (and APP_SESSION_SECRET)
pnpm dev                     # http://localhost:3020
```

| Script | What it does |
|---|---|
| `pnpm dev` / `pnpm build` / `pnpm start` | Next.js 16 (React 19), on port 3020 |
| `pnpm typecheck` | `next typegen && tsc --noEmit` (the route types first, so it works before a build) |
| `pnpm lint` | `eslint .` (ESLint 9, flat config in `eslint.config.mjs`) |
| `pnpm gen:api` | Regenerates `src/lib/kx/api-types.ts` from `openapi/openapi.v1.json` |
| `pnpm check:api` | Fails when `src/lib/kx/api-types.ts` is out of date with `openapi/openapi.v1.json` |

## Configuration

All settings are read on the server only (`src/lib/kx/server.ts`). Never prefix them
with `NEXT_PUBLIC_`. `.env.example` lists them with comments.

| Variable | Required | What it is |
|---|---|---|
| `KOTOVA_API_KEY` | yes | Your secret key (`ktv_sk_...`), from https://app.kotova.io/account/api. |
| `APP_SESSION_SECRET` | in production | Signs the cookie that lists the orders created in a browser (see [Orders are private to the browser that created them](#orders-are-private-to-the-browser-that-created-them)). At least 32 characters, for example `openssl rand -hex 32`. Without it, `pnpm dev` uses a random one until the dev server stops and logs a warning; in production the proxy answers `proxy_not_configured`. |
| `KOTOVA_API_BASE` | no | The API base URL. Default `https://api.kotova.io/x/v1`. Must be `https://`; plain `http://` is accepted only for a loopback host (`localhost`, `*.localhost`, `127.0.0.1`, `::1`), so the key never travels in cleartext. |
| `APP_ORIGIN` | no | The origin(s) allowed to POST to `/api/kx` (comma-separated, e.g. `https://swap.example.com`). Set it when a proxy in front of the app rewrites the `Host` header. |
| `KOTOVA_END_USER_IP_HEADER` | no | A header your host sets to the visitor's IP. Without it (or `TRUSTED_PROXY_HOPS`), SideShift and FixedFloat are left out and Lightning payouts are refused. See [End-user IP](#end-user-ip). |
| `TRUSTED_PROXY_HOPS` | no | How many proxies in front of the app append to `X-Forwarded-For`. See [End-user IP](#end-user-ip). |
| `KOTOVA_DEV_END_USER_IP` | no | Development only: a public IP to send as `end_user_ip` from your machine. See [End-user IP](#end-user-ip). |
| `RATE_LIMITS` | no | Overrides the per-visitor limits (`orders`, `quote`, `validate`, `order_status`, `order_action`, `all`), or `off`. See [Rate limits](#rate-limits). |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | no | A Redis for those limits, shared by every instance of the app (Vercel's `KV_REST_API_URL` / `KV_REST_API_TOKEN` work too). See [Rate limits](#rate-limits). |

Outside production the header shows which API host the app calls, and configuration
errors say what is missing. In production (`NODE_ENV=production`) neither is shown to
visitors; the details go to the server log.

## What it does

- **Swap form** (`/`): pick what you send and receive, type the amount on either side,
  choose a fixed or variable rate, and see the best offer as you type. The offer shows
  its source, Kotova X as the provider, the rate, how long the offer is valid and the
  source notices. Then enter the recipient address (and refund address), review, and
  create the order.
- **Review step**: a summary of the order and, visible under **Advanced**, the option
  **Allow fallback to the next best source**. On (the default), the field is left out
  of the request, so `retry_next_best_source` is true and the fallback sources' notices
  are shown with the offer; off sends `retry_next_best_source: false`, so only the
  quote's source is tried. The choice is remembered in the browser.
- **Order page** (`/orders/{id}`): what to send and where (with copy buttons and a QR
  code), progress, transactions with explorer links, what to do when the order needs
  attention, and the notice of the source that executes the order. It refreshes every
  15 seconds until the order is final (and for 10 minutes after an action on it). When
  the order offers a choice (continue the swap or refund the deposit) or needs a refund
  address, the user makes it on this page; see [Acting on an order](#acting-on-an-order).
- **Lightning payouts**: when the user receives BTC on Lightning, the recipient field
  takes a Lightning invoice. The app reads the invoice's amount and expiry, quotes
  exactly that amount at a fixed rate, and checks before the order is created that the
  invoice still matches the offer and stays valid for at least 10 more minutes. See
  [Lightning payouts](#lightning-payouts).
- **Options**: Freeze Protection and switching sources off. Freeze Protection
  (`freeze_protection: true`) quotes only swaps 100% covered by Kotova: the source list
  shows each source's cover limit (`freeze_protection_max_usd`), a covered offer has a
  **Covered** tag (`freeze_protected`), and an amount over the cover limits offers the
  largest covered amount as the max. Switching it on also switches to the variable rate
  when no covered source offers a fixed rate, as on app.kotova.io.

## API contract: pinned to /x/v1

- `openapi/openapi.v1.json` is a copy of https://api.kotova.io/x/v1/openapi.json.
- `src/lib/kx/api-types.ts` is generated from it with
  [openapi-typescript](https://openapi-ts.dev) (`pnpm gen:api`). Do not edit it by hand.
  `src/lib/kx/types.ts` gives the shapes short names, and the proxy's list of endpoints
  is checked against the document's paths at compile time.
- `pnpm check:api` regenerates the types into a temporary file and fails when they
  differ from the committed ones.
- CI (`.github/workflows/ci.yml`) runs `pnpm install --frozen-lockfile`, typecheck, lint,
  build and `check:api` on pushes to `main` and on pull requests, on Node.js 22. Its
  actions are pinned to commit SHAs, and Dependabot (`.github/dependabot.yml`) proposes
  updates. A daily job compares the vendored document with the live one and reports a
  difference as a warning, without failing the workflow.

To update: replace `openapi/openapi.v1.json` with the live document, run
`pnpm gen:api`, fix any type errors and commit both files. A new major version of the
API would come with a new base path; this app stays on `/x/v1` until you move it.

## How it uses the API

The browser never calls the API directly. It calls this app's route handler
(`src/app/api/kx/[...path]/route.ts`), which forwards only the endpoints below, adds the
key to the ones that need it, decides `end_user_ip` on the server and refuses
cross-site POSTs and PUTs (`Sec-Fetch-Site`, `Origin`, `APP_ORIGIN`), POSTs and PUTs
that are not `Content-Type: application/json`, bodies over 16 KB and a malformed
`Idempotency-Key`.
It passes back only JSON (any other answer, such as a load balancer's HTML error page,
becomes a 502 `upstream_invalid_response`), with `Retry-After`, `X-Request-Id`,
`Idempotent-Replayed`, `X-Kotova-Quote-Cache`, `X-Kotova-Status-Refreshed`, the
rate-limit headers (`RateLimit`, `RateLimit-Policy`, `X-RateLimit-Limit`,
`X-RateLimit-Remaining`, `X-RateLimit-Reset`) and `X-Kotova-Weight`.

| Where | Call | Notes |
|---|---|---|
| Currency pickers | `GET /currencies`, `GET /sources` | With the key, like every endpoint the proxy forwards (weight 1 per API call). Cached for 60 s on the server, revalidated with the ETag; when the API fails or rate-limits, the last good copy (up to 1 hour old) is served. `lang` is limited to `en`, `de`, `it`, `es`, `fr`, `ru` (anything else becomes `en`), so the cache stays small. A pair is offered only when an enabled source serves both sides (`send_sources` and `receive_sources`). |
| Live offer | `POST /quote` | Debounced. `amount_type` follows the field you type in. Sends `rate_type`, `exclude_sources`, `freeze_protection` and `lang`; the server adds `end_user_ip` and, if the API refuses it (400 with `details.field: end_user_ip`), asks once more without it. Renewed when `expires_at` passes, counted on the API's clock. After a 503 `sources_unavailable` or a 429 the form asks again with a single timer, never sooner than `Retry-After` (capped at 120 s), backing off 10, 20, 40, then 60 s while it keeps failing, never from a hidden tab, and it keeps an offer that is still valid through such errors. With `details.reason: "upstream_budget"` the sources were not asked because a quote cap for them is used up for the moment; the message names them (`details.sources`). |
| Review order | `POST /addresses/validate` | Advisory format check of the recipient and refund addresses (and memos). |
| Lightning invoice | `POST /addresses/validate` | Only when the user receives on Lightning: reads the pasted invoice's amount and expiry (`invoice`), debounced and cached per invoice. |
| Create order | `POST /orders` | One `Idempotency-Key` per request body; see [Creating an order safely](#creating-an-order-safely). Fallback sources can take the API up to 90 s: the proxy waits up to 100 s, its function may run 110 s (`maxDuration`) and the browser waits 120 s. |
| Order page | `GET /orders/{id}` | Only for orders created in this browser. Polled every 15 s while the tab is visible, until `is_final`, and for 10 minutes after an order action even when final. An order older than 90 days is archived (410 `order_archived`): the page says so and stops polling. |
| Order page: a choice | `POST /orders/{id}/resolve` | Only for orders created in this browser, when the order's `actions` list `resolve`. `{"resolution": "continue"}`, or `"refund"` with `refund_address` (and `refund_memo`) when the action says `refund_address: "required"`. Weight 10 at the API. The proxy waits up to 35 s, the browser 45 s. See [Acting on an order](#acting-on-an-order). |
| Order page: a refund address | `PUT /orders/{id}/refund-address` | Only for orders created in this browser, when the order's `actions` list `set_refund_address`. `{"refund_address", "refund_memo"?}`, checked first with `POST /addresses/validate`. Weight 10, same timeouts. |

### Orders are private to the browser that created them

`GET /orders/{id}` answers every order of your account, made with any of its keys,
with its addresses and transaction hashes, and the order actions act on any of them.
The proxy holds that key, so it must not open or act on any id a visitor types. When
`POST /orders` creates an order, the proxy adds its id to an `httpOnly`,
`SameSite=Strict` cookie signed with `APP_SESSION_SECRET` (HMAC-SHA256; the 20 newest
ids, 30 days, path `/api/kx/orders`). `GET /api/kx/orders/{id}`,
`POST /api/kx/orders/{id}/resolve` and `PUT /api/kx/orders/{id}/refund-address` answer
`404 order_not_found` for any id that is not in that cookie, without calling the API.
So an order opens, and can be acted on, in the browser that created it and nowhere
else; clearing cookies, another browser or a new `APP_SESSION_SECRET` loses access in
this app (the order is not affected; `GET /orders` and your dashboard still list it,
the API for 90 days after the order is created).

The cookie is `Secure` over https, and in production (`NODE_ENV=production`, so
`pnpm build && pnpm start`) always, except on a loopback host (`localhost`,
`*.localhost`, `127.0.0.1`, `::1`). A browser drops a `Secure` cookie sent over plain
http, so a production build opened at `http://192.168.x.x:3020` (a phone on your LAN)
creates orders it then cannot open ("This app shows only the orders created in this
browser"). Test a production build over https or on localhost; `pnpm dev` works over
plain http anywhere.

### Acting on an order

What the user can do for an order comes from its `actions` (in `GET /orders/{id}` and
in the answers of the two endpoints below), never from the status or from
`status_detail.resolve_url` alone. `src/lib/kx/order-actions.ts` reads them; action
types and resolutions the app does not know are ignored. With no actions the page only
says where the order stands and, from `status_detail.auto_resolution`, what happens
next, as an outcome without a time (after a refund was chosen, the order stays
`action_required` with no actions until the source moves on: "The deposit is refunded
to ..."). It points to support where only a person can help.

- **`resolve`**: buttons for the offered `resolutions`, **Continue at the current
  rate** and **Refund the deposit** (`POST /orders/{id}/resolve`). With
  `refund_address: "on_file"` the page says that the refund goes to the refund address
  given with the order and sends none; with `"required"` it asks for one. It shows what
  happens without a choice (`status_detail.auto_resolution` and its time, or the
  action's `available_until`).
- **`set_refund_address`**: a refund address field (`PUT /orders/{id}/refund-address`),
  for example while a source reviews the order, or after an order expired without a
  deposit in time.
- A refund address goes back to the network the deposit came from: the field is
  labelled with the deposit's coin and network ("Refund address (USDT on Solana)"), a
  memo field appears only when that network takes one, and `POST /addresses/validate`
  checks the format first.
- Every choice is confirmed before it is sent, since a refund or a swap at the current
  rate cannot be undone. One request at a time; the order it answers with replaces the
  one on screen, and the page keeps reading the order for 10 minutes even when it reads
  as final, since the status follows once the source moves on. A message about the
  action stays only while the order keeps its status, `status_detail.reason` and what
  it offers, so it goes when the order asks again (a refused refund address).
- Errors (`src/lib/kx/action-errors.ts`): `action_not_available` shows what the order
  offers now (`details.actions`) and reads it again; with `reason: in_progress`, and on
  `rate_limited` and 503 answers, the page waits `Retry-After` before it lets the user
  send again. `source_unavailable` says the source is busy (`details.reason`
  `rate_limited` or `busy`) or does not take it right now (`paused`, `disabled`).
  `invalid_address`, `memo_not_supported`, `refund_address_required` and
  `invalid_request` on `refund_address` or `refund_memo` mark the field (in words,
  never as a code); with `rejected_by_source` the source refused the address, it was
  removed from the order, and the user enters another one. `refund_address_locked`,
  `source_not_ready` and `source_error` say so and read the order again. Without an
  answer (a timeout, a dropped connection, a 5xx) the outcome is unknown, so the page
  reads the order before anything is sent again.
- The hosted order page stays available as **Or use the hosted order page**.

The proxy acts only on orders created in this browser (see above), and each visitor
may send 10 order actions per 10 minutes (`order_action`, see
[Rate limits](#rate-limits)).

### Creating an order safely

`src/components/SwapForm.tsx` follows the API's retry rule: after a timeout, a dropped
connection or a 500, send the request again with the same key and the same body.

- The same body always gets the same `Idempotency-Key`; a new quote or new addresses
  get a new one.
- Before the first attempt is sent, the request (body and key; no secrets) is stored
  in `localStorage`. It is removed only when the answer is definitive. A reload or a
  closed tab at any point, even while the first attempt is still waiting, comes back
  to **outcome unknown** with **Try again (same request)**.
- Repeated with the same key and body, after pauses of 2, 4, 8, 15 and 30 s
  (or `Retry-After`, when longer): `idempotency_in_progress`, a plain `internal_error`,
  any 5xx without an API error code (a host's 502/504 page), a success status whose
  body cannot be read, `quote_already_used` without `details.order_id` (an order from
  this offer may be in progress), and the proxy's and browser's own timeouts and
  network errors.
- Once an attempt had no definitive answer, only an answer that settles the request
  ends it: a 201 (an earlier attempt's order is answered again), or an error the API
  gives only after it has checked the key (`quote_*`, `invalid_address`,
  `memo_not_supported`, `refund_address_required`, `order_cap_reached`,
  `idempotency_conflict`, `source_unavailable`, `source_error` other than
  `outcome_unknown`, and `internal_error` with `details.order_id` or
  `details.sources_tried`; see `settlesOrderRequest` in `src/lib/kx/errors.ts`).
  `rate_limited` and `service_unavailable` come before that check, so the same request
  is sent again after `Retry-After`, within the same number of attempts. Any other
  answer (a malformed request, the key refused, `affiliate_inactive`, this app not
  configured, an error inside the app) says nothing about the earlier attempt and goes
  to **outcome unknown**, never back to an editable form.
- When the repeats run out, or the API answers `source_error` with
  `reason: outcome_unknown` (the source may hold the order), the form enters
  **outcome unknown**: the key is kept, the offer is no longer renewed, the form can't
  be edited, and the only ways out are **Try again (same request)** (same key, same
  body) and **Start a new swap anyway** (after a confirmation). Edit does not clear
  it, and it is kept for the 24 hours the API keeps the key. When another tab of the
  app is about to create an order, it shows this request instead.
- `internal_error` with `details.sources_tried` created nothing (the quote and key were
  released), so it fetches a new quote instead of repeating; with `details.order_id`
  the order exists and opens.

## Display requirements

| Requirement | Where this app meets it |
|---|---|
| **Kotova X** by name and icon wherever a quote or order is shown | `src/components/KotovaXMark.tsx`, next to the offer, in the review step, on the order page and with the list of recent orders. The icon loads from cdn.kotova.io, with assets.kotova.io as the one retry. No Kotova files are bundled. Name and icon link to the Kotova X app, https://app.kotova.io (`KOTOVA_X_URL`). |
| Optional: the quote's **source notice**, with its link, before the user confirms | `NoticeText` in `src/components/SourceNotice.tsx` renders `notice.text` with `link_text` as the link to `link_url`, in the offer, in the same view as Create order, without an extra click. |
| Optional: the **fallback sources' notices** when the order may fall back | An expandable section directly below the quote's notice. With **Allow fallback to the next best source** switched off on the review step, the order is sent with `retry_next_best_source: false` and only the quote's notice applies. |
| After a fallback, the **executing source** (its notice is optional) | The order page shows the order's `source` and its notice; after a `source_fallback` 201 it also names the quoted source. |
| Source logos | Only from the API: when a source's `icon` is `null`, no logo is shown. No source logos are bundled. |
| Expired quotes | The offer counts down to `expires_at`; buttons turn off and a new quote is fetched when it passes. |

Showing the source notices is optional, and this app shows them. If you show one, do not
change its meaning or its link.

Links and images from the API (notice links, explorer and tracking links,
`order_url`, `status_detail.resolve_url`, icons) are used only when they are
`https://` URLs (`src/lib/kx/safe-url.ts`).

## Refund addresses

The refund address sits in the same form as the recipient address. It is marked
**Recommended**, and **Required** only when the quote says
`requirements.refund_address: "required"`. Where the source accepts it, it travels with
the order, so a refund needs no extra step, and fallback sources that need one stay
eligible. A hint under the field appears only when it asks for action: the source
needs the address, or fallback sources are skipped without one. The order page shows
the refund address but not what the source does with it: whether it went with the
order (`refund.forwarded`, the warning `refund_address_on_file`) is for you, not your
end user, as on app.kotova.io. A refund memo is offered when the quote says
`requirements.refund_memo: "optional"`.

## Lightning payouts

A payout to Lightning pays an invoice of an exact amount, so the API takes it only in
one shape (see [Lightning payouts](https://docs.kotova.io/x/api/orders#lightning-payouts)
in the docs). `src/lib/kx/lightning.ts` and `src/components/SwapForm.tsx` follow it:

- Lightning payouts go through FixedFloat only, which takes part only when the quote
  carries `end_user_ip` (see [End-user IP](#end-user-ip)). Without it the quote is
  refused with 422 `no_source_available`, whose `details.reasons` lists `ffio` under
  `end_user_ip_required`. The pickers still offer Lightning, since `GET /currencies`
  cannot know the IP.
- A receive leg with `address_format: "lightning_invoice"` is a Lightning payout. The
  recipient field becomes **Lightning invoice**, the send amount can't be typed, and the
  variable rate is switched off for that pair (the stored choice is kept for other
  pairs).
- The pasted invoice is read with `POST /addresses/validate`: a `lightning:` prefix is
  dropped and the text lower-cased (BOLT11 is case-insensitive). Its amount becomes the
  amount received, and the quote asks for it with `amount_type: "to"` and
  `rate_type: "fixed"`. Before an invoice is pasted, the user may type the amount to see
  the offer first, then create an invoice for exactly that amount.
- The field says when the invoice is not a mainnet BOLT11 invoice, has no amount,
  has more decimals than an order takes, has expired or has less than 10 minutes left.
  For a BTC or XMR deposit it warns below 23 minutes, as app.kotova.io does: the payout
  is made only once the deposit has confirmed.
- **Review order** checks again that the invoice is for exactly the offer's amount and
  still valid. `POST /orders` sends the invoice as `to_address`, and a 422
  `invalid_lightning_invoice` marks the invoice field with what to change.

## Errors

`src/lib/kx/errors.ts` turns every API error into a message and a next step, branching
on `code`, never on `message`:

- `invalid_lightning_invoice` marks the invoice field, with what to change
  (`details.reason`).
- `invalid_address` marks the input named by `details.field` (`to_address`, `to_memo`,
  `refund_address` or `refund_memo`) and, when the source did not say which, every
  field in `details.fields`. `memo_not_supported`, `refund_address_required` and
  field-level `invalid_request` errors are mapped the same way.
- `quote_expired`, `quote_not_found`, `source_unavailable`, `source_error`
  (`retryable: true`) and `internal_error` with `details.sources_tried` fetch a new
  quote; `details.sources_tried` is listed.
- `idempotency_in_progress`, a plain `internal_error`, other 5xx answers, timeouts and
  `quote_already_used` without `details.order_id` repeat the request with the same key
  (see [Creating an order safely](#creating-an-order-safely)); `quote_already_used`
  never fetches a new quote, since an order from the offer may exist.
- On the order request, `rate_limited` and `order_cap_reached` count down from
  `Retry-After`. The live offer asks again by itself (see the **Live offer** row in
  [How it uses the API](#how-it-uses-the-api)).
- `source_error` with `outcome_unknown` enters the outcome-unknown state: the order may
  exist at the source, so the user is told to contact support instead of creating
  another order.
- The order actions' errors are mapped in `src/lib/kx/action-errors.ts` (see
  [Acting on an order](#acting-on-an-order)); codes it does not list fall back to
  `errors.ts`.

### Support contact

Where the user needs a person (an order with an unknown outcome, a payout the source
holds, `affiliate_inactive`), the UI says "contact this site's support" with the
request id or order id. Set your own contact in `SUPPORT_CONTACT`
(`src/lib/support.ts`, the only place it is defined). Do not send your users to
api@kotova.io: that is Kotova's support for you, the integrator. The proxy logs those
cases on the server (`[kx] ...`), with the request id or order id to quote when you
write to api@kotova.io.

## Project layout

```
openapi/openapi.v1.json         vendored API document (/x/v1)
scripts/api-types.mjs           pnpm gen:api / pnpm check:api
src/app/api/kx/[...path]/       server-side proxy (holds the key)
src/app/page.tsx                swap page
src/app/orders/[id]/page.tsx    order page
src/components/                 UI (plain CSS in src/app/globals.css)
src/lib/kx/server.ts            server settings: API base, key, end-user IP, session secret
src/lib/kx/rate-limit.ts        per-visitor limits of /api/kx (memory or Upstash Redis)
src/lib/kx/order-cookie.ts      the signed cookie of orders created in this browser
src/lib/support.ts              SUPPORT_CONTACT: your support, shown to your users
src/lib/kx/                     API types, client, catalogue, errors, helpers
```

The look is deliberately plain: light only, system fonts, square corners and one
accent colour, all set as CSS variables at the top of `src/app/globals.css`.
Checkboxes are drawn in CSS, so they are square in every browser too.

## Language

The UI is English only. The app asks the API for English notices (`UI_LANG` in
`src/lib/kx/client.ts`). If you translate the UI, send your user's language instead
(`en`, `de`, `it`, `es`, `fr` or `ru`), so the source notices come back in it.

## End-user IP

SideShift and FixedFloat need your user's IP address in `end_user_ip` on
`POST /quote` (`requires_end_user_ip` in `GET /sources`; see
[Your user's IP address](https://docs.kotova.io/x/api/quotes#your-users-ip-address) in
the docs). Without it the API leaves them out of the quote, its `fallback_sources` and
the order, and the quote carries the warning `end_user_ip_missing`. Lightning payouts
go through FixedFloat only, so they need it too (see
[Lightning payouts](#lightning-payouts)). `POST /orders` sends no IP: the API uses the
quote's.

The proxy decides the IP on the server: an `end_user_ip` in the browser's request body
is dropped. It trusts no header by default, because a visitor can send any
`X-Forwarded-For` value, and `next start` keeps a header the client sent. On a public
deployment set `KOTOVA_END_USER_IP_HEADER` or `TRUSTED_PROXY_HOPS`:

| Setting | Use it when |
|---|---|
| `KOTOVA_END_USER_IP_HEADER=x-vercel-forwarded-for` | Hosted on Vercel. |
| `KOTOVA_END_USER_IP_HEADER=cf-connecting-ip` | Behind Cloudflare, with the origin reachable only through Cloudflare. |
| `KOTOVA_END_USER_IP_HEADER=fly-client-ip` | Hosted on Fly.io. |
| `KOTOVA_END_USER_IP_HEADER=x-real-ip` | Behind your own nginx with `proxy_set_header X-Real-IP $remote_addr;`. |
| `TRUSTED_PROXY_HOPS=N` | Behind N proxies that each append to `X-Forwarded-For` (nginx `$proxy_add_x_forwarded_for`, a cloud load balancer). The visitor is the N-th entry from the right; entries further left are chosen by the visitor. Only when the app cannot be reached without passing those proxies. |
| neither | No `end_user_ip` is sent: SideShift and FixedFloat are left out, Lightning payouts refused. |

The header must hold one address and is tried first, then the hops; `X-Forwarded-For`
itself is refused as `KOTOVA_END_USER_IP_HEADER`. Check your host's documentation for
which header it sets and whether a client can send it too. Only a public unicast
address is sent, by the API's rules (`publicUnicastIp` in `src/lib/kx/server.ts`:
private, loopback, link-local, CGNAT, documentation, benchmarking and 6to4-relay ranges,
octets with a leading zero, and IPv6 outside `2000::/3` are refused; an IPv4-mapped or
6to4 address is judged by its IPv4 address). If the API still refuses the value (a 400
with `details.field: end_user_ip`), the proxy asks for the quote once more without it,
so the quote comes without SideShift and FixedFloat.

**Tell your users.** The IP address is personal data. Send only the IP of the user who
asks for the quote, never your server's or a fixed one; sending it needs a legal basis,
and your users must be told ([API Terms](https://kotova.io/terms/api), Sections 5 and
7). Kotova keeps it with the order and passes it on only to sources that use it
(currently SideShift). The API Terms also require that users can read the
[Kotova Terms of Service](https://kotova.io/terms/service) and the
[Kotova Privacy Policy](https://kotova.io/terms/privacy) before they place an order.
This app's footer links both and says that the site sends the visitor's IP to
Kotova X. If you fork it, keep those links and that line (change the line if your
deployment sends no IP), next to your own terms and privacy pages.

**Testing from your machine.** Locally there is no public visitor IP, so SideShift and
FixedFloat are left out and Lightning payouts are refused. Set `KOTOVA_DEV_END_USER_IP`
to your own public IP in `.env.local` to try them. It is used only when `NODE_ENV` is not
`production` (so `pnpm dev`) and no trusted IP was found, and it must be a public
address.

## Rate limits

Every call through the proxy spends your account's API budget, and an unfunded order
counts toward your account's cap of open orders. So the proxy limits each visitor
before it calls the API (`src/lib/kx/rate-limit.ts`), on any host:

| Rule | Requests | Default |
|---|---|---|
| `orders` | `POST /api/kx/orders` | 10 per 600 s |
| `quote` | `POST /api/kx/quote` | 30 per 60 s |
| `validate` | `POST /api/kx/addresses/validate` | 20 per 60 s |
| `order_status` | `GET /api/kx/orders/{id}` | 30 per 60 s |
| `order_action` | `POST /api/kx/orders/{id}/resolve`, `PUT /api/kx/orders/{id}/refund-address` | 10 per 600 s |
| `all` | everything under `/api/kx` | 120 per 60 s |

- A request counts toward its own rule and `all`. Windows are fixed (they start on
  multiples of their length).
- Over a limit the proxy answers **429 `rate_limited`** with `Retry-After`, without
  calling the API: no order was created, and the page waits and asks again.
- An order request sent again with the same `Idempotency-Key` (the page does that when
  an answer got lost) is not counted twice, so its outcome can always be read.
- **Visitors** are told apart by the IP from `KOTOVA_END_USER_IP_HEADER` or
  `TRUSTED_PROXY_HOPS` (see [End-user IP](#end-user-ip)); an IPv6 address counts as
  its /64. Without either setting, all visitors share one count. The IP is stored only
  as a salted hash.
- **Where the counts live:** with `UPSTASH_REDIS_REST_URL` and
  `UPSTASH_REDIS_REST_TOKEN` (or Vercel's `KV_REST_API_URL` / `KV_REST_API_TOKEN`) in
  that Redis, over its REST API, shared by every instance; use a database of its own
  for this app (keys start with `kxrl:`). Otherwise in the server process: exact on one
  long-running server, approximate on a serverless host, where each instance counts
  on its own. If the Redis cannot be reached, the counts fall back to the process.
- **`RATE_LIMITS`** overrides them: `off`, or a comma-separated list of
  `name=limit/seconds` or `name=off`, e.g. `orders=5/600,quote=60/60,order_action=5/600`.
  Windows are at most 3600 s.

## Before you deploy

This is fine for local use as it is. Before you put it on the internet:

- **Rate limits** are built in (see [Rate limits](#rate-limits)). Set the visitor IP
  (`KOTOVA_END_USER_IP_HEADER` or `TRUSTED_PROXY_HOPS`) so each visitor has their own
  count, and on a serverless host a Redis so the counts are shared.
- **Set `APP_SESSION_SECRET`** (32+ characters). Keep it stable: a new value makes the
  orders created before it unreadable in this app.
- **End-user IP**: choose `KOTOVA_END_USER_IP_HEADER` or `TRUSTED_PROXY_HOPS` for your
  host (see [End-user IP](#end-user-ip)). With neither, no IP is sent: SideShift and
  FixedFloat are left out of quotes and orders, and Lightning payouts are refused.
  Sending the IP needs a legal basis, and your users must be told
  ([API Terms](https://kotova.io/terms/api), Sections 5 and 7).
- **Terms and privacy**: keep the footer's links to the
  [Kotova Terms of Service](https://kotova.io/terms/service) and the
  [Kotova Privacy Policy](https://kotova.io/terms/privacy), which users must be able to
  read before they place an order (API Terms, Section 5), and its line about the IP.
  Add your own terms and privacy pages next to them.
- **Support contact**: set `SUPPORT_CONTACT` in `src/lib/support.ts` (see
  [Support contact](#support-contact)).
- **Function timeout**: the proxy route exports `maxDuration = 110` (seconds), because
  `POST /orders` may take the API up to 90 s when it tries fallback sources and the
  proxy waits up to 100 s for it. Your host (or plan) must allow a function to run
  that long; otherwise the request is cut off, and the app treats the answer as
  unknown and asks again with the same key.
- **https**: serve the app over https. In production the order cookie is `Secure`
  (see [Orders are private to the browser that created them](#orders-are-private-to-the-browser-that-created-them)).
- **Origin**: if a proxy in front of the app rewrites the `Host` header, set
  `APP_ORIGIN` to your site's origin; otherwise every POST and PUT is refused with
  `forbidden_origin`.
- Review the Content-Security-Policy in `next.config.js`.

## Not included

- An account-wide order list and an order database: the app lists the orders created
  in this browser; the API lists all of them with `GET /orders`, for 90 days after they
  are created. A real integration stores every order in its own database (see
  [Keep your own record](https://docs.kotova.io/x/api/orders#keep-your-own-record)).
- Fiat values: the API has no prices.

## Roadmap

- **React Compiler lint rules.** `eslint-plugin-react-hooks` 7 reports two of its
  guidelines (`set-state-in-effect`, `refs`) at 15 places; `eslint.config.mjs` keeps
  them as warnings until those places are refactored.

## License

[MIT](LICENSE). The license covers the code in this repository. It grants no rights to
the Kotova or Kotova X names or icons, or to any source's name or logo; the app loads
the icons at runtime and shows them as the display requirements describe.

## Security

See [SECURITY.md](SECURITY.md). Report vulnerabilities by encrypted email, using
[Kotova's official PGP Key](https://docs.kotova.io/x/security/pgp-key).
