# Technical Plan & Specification — BrickParts Workbench (`prod-001`)

## 1. Architecture & Framework Decision
- **Format:** Static Web Tool / Offline-capable PWA (`HTML + CSS + vanilla ES Modules`).
- **Why zero runtime dependencies:**
  1. **Zero supply-chain / license risk:** 100% original code under MIT license; no external npm runtime packages to audit or pin.
  2. **100% client-side deterministic execution:** All XML/CSV parsing, repair, merging, subtracting, and serialization run directly in browser memory. Files never leave the user's device.
  3. **Shared core modules:** `src/core/*.mjs` runs identically in modern browsers and Node 24 (`node --test`), ensuring unit and integration tests exercise the exact production logic.
  4. **€0 static hosting compatibility:** Deploys directly as static files to Cloudflare Pages, GitHub Pages, Vercel Static, or Netlify without build servers or runtime compute.

## 2. Hosting & Deployment Target
- **Target:** Pre-authorized static hosting at €0/month (e.g., Cloudflare Pages / GitHub Pages).
- **Current Environment Status:** No connected Git remote or hosting CLI credentials (`gh`, `vercel`, `wrangler`) are present in this workspace. Release artifacts will be prepared and verified locally; publishing will be marked blocked pending user hosting authorization.

## 3. Data Flow & Retention
- **Input:** User pastes text or drops/selects `.xml`, `.csv`, `.tsv`, or `.txt` files (BrickLink Wanted List XML, BrickLink CSV, Rebrickable CSV, or LEGO Pick a Brick CSV).
- **Processing:**
  1. Strip UTF-8 BOM (`\uFEFF`), `<?xml ...?>` prolog headers, leading/trailing junk text before `<INVENTORY>`, and escape unescaped `&` in `<REMARKS>`.
  2. Parse into normalized canonical items (`itemType`, `itemId`, `colorId`, `minQty`, `qtyFilled`, `condition`, `maxPrice`, `remarks`, `notify`, `elementId`, `warnings`).
  3. Perform user-selected operations: Repair/Validate, Merge Lists (aggregate quantities by `itemType + itemId + colorId + condition`), Subtract Owned Inventory (`apply-have` into `QTYFILLED` or `reduce-minqty` into remaining needed), and inline editing.
  4. Serialize cleanly to BrickLink Wanted List XML (`<INVENTORY>...</INVENTORY>` with strict XML escaping and no `<?xml?>` prolog), BrickLink CSV, or Rebrickable CSV.
- **Retention:** Zero server transmission. Optional local persistence in `localStorage` under `brickparts_workbench_v1` only when the user saves or edits their current workbench, with a one-click **Clear Local Data** control.

## 4. Third-Party Dependencies & License Checks
- **Runtime Dependencies:** None (0 external packages).
- **Dev/Test Runtime:** Node.js (`v24.16.0` verified in workspace) built-in `node:test` and `node:assert/strict`.
- **Fonts/Assets:** System UI & monospace font stacks + inline SVG icons/favicon (no external CDN calls, ensuring full offline PWA operation and zero third-party tracking).

## 5. Free-Tier Limits & Quota Failure Behavior
- **Network / Backend Quotas:** None — static assets only; 0 backend endpoints, 0 API keys, 0 database rows.
- **Browser Storage Quota:** `localStorage` typically caps around 5 MB. Saves are wrapped in `try/catch` for `QuotaExceededError`, degrading gracefully with an inline user warning while keeping the in-memory session and file download/copy fully functional.

## 6. Security & Privacy Controls
- **No XSS / HTML Injection:** All user-supplied part IDs, remarks, and diagnostics are rendered via `textContent` or escaped DOM creation (never `innerHTML` with raw XML/CSV strings).
- **XML Escaping:** Outbound `<REMARKS>` and tag values escape `&`, `<`, `>`, `"`, `'` safely; inbound CSV parser handles RFC 4180 quotes, CRLF/LF, and formula-injection awareness (`=`/`+`/`-`/`@` notes).
- **Privacy Policy & About Pages:** Dedicated `privacy.html` and `about.html` accurately disclose zero server uploads, zero analytics, and local-only `localStorage` usage.
- **CSP-friendly:** No inline `<script>` tags or external CDN scripts.

## 7. Test Plan & Rollback Path
- **Unit & Integration Tests (`node --test`):**
  - XML prolog/BOM/junk repair and unescaped `&` fixing.
  - BrickLink XML parsing & round-trip serialization (preserving `ITEMTYPE`, `ITEMID`, `COLOR`, `MINQTY`, `QTYFILLED`, `CONDITION`, `MAXPRICE`, `REMARKS`, `NOTIFY`).
  - CSV parsing (RFC 4180 quoted commas, BrickLink CSV, Rebrickable CSV with core color mapping + unmapped ID warning, Pick a Brick CSV detection).
  - Merge aggregation (summing `MINQTY` and `QTYFILLED`, merging remarks, ignoring duplicates safely).
  - Subtract owned inventory (`reduce-minqty` mode vs `apply-have` mode, over-owned clamping at 0, unmatched parts reporting).
  - Security checks: XSS payloads in `<REMARKS>`, malformed XML error handling, empty inputs.
- **UI & Responsive Verification:** Serve locally and inspect desktop (`1440x900`) and mobile (`390x844`) layouts, keyboard navigation, accessible labels, and end-to-end flows in a real browser.
- **Rollback Path:** Static immutable release folder; rollback consists of re-deploying previous commit/tag or reverting static directory.
