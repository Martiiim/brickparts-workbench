# BrickParts Workbench

A 100% browser-local static web tool & PWA for LEGO MOC builders and BrickLink buyers.

## Features
- **BrickLink XML Auto-Repair & Validator:** Automatically strips UTF-8 BOMs, `<?xml ...?>` prolog headers (fixing `"Invalid file format: content is not allowed in prolog"`), leading/trailing chatter, and unescaped `&` characters in `<REMARKS>`.
- **XML ↔ CSV Round-Trip:** Converts between BrickLink Wanted List `<INVENTORY>` XML, BrickLink spreadsheet CSV, and Rebrickable CSV (`Part,Color,Quantity`) with verified core Color ID mapping and explicit warnings/overrides for unmapped IDs. Also detects LEGO Pick a Brick (`elementId,quantity`) CSVs safely without fabricating part numbers.
- **Multi-List Merger:** Combines 2–3 XML/CSV lists and sums `MINQTY` + `QTYFILLED` for overlapping parts instead of failing on BrickLink duplicate entries.
- **Owned-Parts Subtractor:** Deducts parts you already own from a target Wanted List either by reducing `MINQTY` (remaining to buy) or populating `QTYFILLED` (`Have`).
- **Offline & Zero Uploads:** Zero backend servers, zero tracking, zero accounts. Optional `localStorage` snapshots.

## Local Setup & Testing

Requires Node.js `>=20.0.0` (verified on Node `v24.16.0`):

```powershell
cd brickparts-workbench
npm test
npm run serve
```

Then open `http://127.0.0.1:4173`.

## License & Dependencies
- **License:** MIT (`LICENSE`)
- **Runtime Dependencies:** None (zero external npm packages; zero CDN requests).
