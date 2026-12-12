import {
  mapBrickLinkToRebrickableColor,
  mapRebrickableToBrickLinkColor,
} from './colors.mjs';

/**
 * Parse RFC-4180 CSV or TSV text into a 2D array of strings.
 * Handles quoted fields, escaped double-quotes (""), and CRLF/LF.
 * @param {string} text
 */
export function parseDelimitedRows(text) {
  let input = String(text ?? '');
  if (input.charCodeAt(0) === 0xfeff) {
    input = input.slice(1);
  }
  const firstLine = input.split(/\r?\n/, 1)[0] ?? '';
  const commaCount = (firstLine.match(/,/g) || []).length;
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;

  let delimiter = ',';
  if (tabCount > commaCount && tabCount >= semiCount) {
    delimiter = '\t';
  } else if (semiCount > commaCount && semiCount > tabCount) {
    delimiter = ';';
  }

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

function normalizeHeader(h) {
  return String(h ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

/**
 * Detect whether a CSV is BrickLink CSV, Rebrickable CSV, or Pick a Brick CSV,
 * then normalize rows into canonical BrickLink-compatible items.
 *
 * @param {string} rawText
 * @param {object} [options]
 * @param {boolean} [options.preserveRawColorIds=false]
 * @param {Record<string, string>} [options.customColorOverrides={}]
 */
export function parsePartsCsv(rawText, options = {}) {
  const { preserveRawColorIds = false, customColorOverrides = {} } = options;
  const rows = parseDelimitedRows(rawText);
  const diagnostics = {
    format: 'unknown',
    errors: [],
    warnings: [],
    repairs: [],
    unmappedColorIds: [],
  };

  if (rows.length < 2) {
    diagnostics.errors.push('CSV needs a header row and at least one part row.');
    return { items: [], diagnostics };
  }

  const headers = rows[0].map(normalizeHeader);
  const idx = (names) => {
    for (const name of names) {
      const i = headers.indexOf(name);
      if (i !== -1) return i;
    }
    return -1;
  };

  const iItemId = idx(['itemid', 'part', 'partnum', 'partid', 'designid']);
  const iElementId = idx(['elementid', 'element']);
  const iColor = idx(['color', 'colorid']);
  const iQty = idx(['minqty', 'quantity', 'qty']);
  const iHave = idx(['qtyfilled', 'have', 'owned']);
  const iType = idx(['itemtype', 'type']);
  const iCond = idx(['condition', 'cond']);
  const iMaxPrice = idx(['maxprice', 'price']);
  const iRemarks = idx(['remarks', 'notes', 'comment']);
  const iNotify = idx(['notify']);
  const iSpare = idx(['isspare', 'spare']);

  const isPickABrickOnly = iElementId !== -1 && iItemId === -1;
  const isRebrickable = headers.includes('part') && headers.includes('color') && headers.includes('quantity');
  diagnostics.format = isPickABrickOnly
    ? 'pick-a-brick-csv'
    : isRebrickable
      ? 'rebrickable-csv'
      : 'bricklink-csv';

  if (isPickABrickOnly) {
    diagnostics.warnings.push(
      'Detected elementId-only LEGO Pick a Brick CSV. Because BrickLink XML requires Part Design ID + BrickLink Color ID (not Element IDs alone), Element IDs are preserved in Remarks with ITEMTYPE=P so you can inspect or map them without fabricating part numbers.'
    );
  } else if (iItemId === -1) {
    diagnostics.errors.push(
      'Could not find a Part / ITEMID column. Expected headers such as ITEMID, Part, or elementId.'
    );
    return { items: [], diagnostics };
  }

  const items = [];
  const unmappedSet = new Set();

  for (let r = 1; r < rows.length; r += 1) {
    const cols = rows[r];
    const rowWarnings = [];

    if (isPickABrickOnly) {
      const elId = (cols[iElementId] ?? '').trim();
      if (!elId) continue;
      const qtyRaw = iQty !== -1 ? cols[iQty] : '1';
      const minQty = Math.max(0, Math.floor(Number(qtyRaw) || 1));
      items.push({
        itemType: 'P',
        itemId: elId,
        colorId: '0',
        minQty,
        qtyFilled: 0,
        condition: '',
        maxPrice: '',
        remarks: `PAB Element ID: ${elId}`,
        notify: '',
        elementId: elId,
        unmappedColor: true,
        warnings: ['Element ID only (requires Design ID + Color ID before BrickLink upload).'],
      });
      continue;
    }

    const itemId = (cols[iItemId] ?? '').trim();
    if (!itemId) {
      diagnostics.warnings.push(`Row ${r + 1} skipped: empty Item ID.`);
      continue;
    }

    const rawColor = iColor !== -1 ? (cols[iColor] ?? '').trim() : '0';
    let colorId = rawColor || '0';
    let unmappedColor = false;

    if (isRebrickable && !preserveRawColorIds) {
      const mapped = mapRebrickableToBrickLinkColor(rawColor, customColorOverrides);
      colorId = mapped.blId;
      if (!mapped.mapped) {
        unmappedColor = true;
        unmappedSet.add(rawColor);
        rowWarnings.push(`Rebrickable Color ID "${rawColor}" is not in the built-in core map; kept raw ID "${rawColor}" for manual review.`);
      }
    }

    const minQtyRaw = iQty !== -1 ? (cols[iQty] ?? '').trim() : '1';
    const minQtyNum = Number(minQtyRaw === '' ? '1' : minQtyRaw);
    const minQty = Number.isFinite(minQtyNum) && minQtyNum >= 0 ? Math.floor(minQtyNum) : 1;

    const haveRaw = iHave !== -1 ? (cols[iHave] ?? '').trim() : '0';
    const haveNum = Number(haveRaw === '' ? '0' : haveRaw);
    const qtyFilled = Number.isFinite(haveNum) && haveNum >= 0 ? Math.floor(haveNum) : 0;

    const itemType = iType !== -1 && cols[iType]?.trim() ? cols[iType].trim().toUpperCase() : 'P';
    const condition = iCond !== -1 ? (cols[iCond] ?? '').trim().toUpperCase() : '';
    const maxPrice = iMaxPrice !== -1 ? (cols[iMaxPrice] ?? '').trim() : '';
    let remarks = iRemarks !== -1 ? (cols[iRemarks] ?? '').trim() : '';

    if (iSpare !== -1 && ['true', 't', '1', 'y', 'yes'].includes((cols[iSpare] ?? '').trim().toLowerCase())) {
      remarks = remarks ? `${remarks} (Spare)` : 'Spare';
    }

    const notify = iNotify !== -1 ? (cols[iNotify] ?? '').trim().toUpperCase() : '';

    items.push({
      itemType,
      itemId,
      colorId,
      minQty,
      qtyFilled,
      condition,
      maxPrice,
      remarks,
      notify,
      unmappedColor,
      warnings: rowWarnings,
    });
  }

  diagnostics.unmappedColorIds = Array.from(unmappedSet);
  if (diagnostics.unmappedColorIds.length > 0) {
    diagnostics.warnings.push(
      `Unmapped Rebrickable color ID(s): ${diagnostics.unmappedColorIds.join(', ')}. Review or set custom overrides before uploading to BrickLink.`
    );
  }

  if (items.length === 0 && diagnostics.errors.length === 0) {
    diagnostics.errors.push('No valid part rows found in CSV.');
  }

  return { items, diagnostics };
}

function csvCell(value) {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Serialize canonical items to BrickLink-friendly Spreadsheet CSV.
 * @param {Array<object>} items
 */
export function serializeBrickLinkCsv(items) {
  const header = ['ITEMTYPE', 'ITEMID', 'COLOR', 'MINQTY', 'QTYFILLED', 'CONDITION', 'MAXPRICE', 'REMARKS', 'NOTIFY'];
  const lines = [header.join(',')];
  for (const item of items) {
    lines.push(
      [
        item.itemType || 'P',
        item.itemId || '',
        item.colorId ?? '0',
        Math.max(0, Math.floor(Number(item.minQty) || 0)),
        Math.max(0, Math.floor(Number(item.qtyFilled) || 0)),
        item.condition || '',
        item.maxPrice || '',
        item.remarks || '',
        item.notify || '',
      ]
        .map(csvCell)
        .join(',')
    );
  }
  return lines.join('\n');
}

/**
 * Serialize canonical items to Rebrickable CSV (`Part,Color,Quantity`).
 * @param {Array<object>} items
 * @param {object} [options]
 * @param {Record<string, string>} [options.customColorOverrides={}]
 */
export function serializeRebrickableCsv(items, options = {}) {
  const { customColorOverrides = {} } = options;
  const lines = ['Part,Color,Quantity'];
  for (const item of items) {
    const remaining = Math.max(0, (Number(item.minQty) || 0) - (Number(item.qtyFilled) || 0));
    const qty = remaining > 0 ? remaining : Math.max(0, Number(item.minQty) || 0);
    if (qty <= 0) continue;
    const mapped = mapBrickLinkToRebrickableColor(item.colorId, customColorOverrides);
    lines.push([item.itemId, mapped.rbId, qty].map(csvCell).join(','));
  }
  return lines.join('\n');
}
