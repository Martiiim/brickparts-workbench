/**
 * BrickLink Wanted List XML repairer, parser, validator, and serializer.
 * Zero DOMParser dependency so it runs identically in Node and browser environments.
 */

const VALID_ITEM_TYPES = new Set(['P', 'S', 'M', 'B', 'G', 'C', 'I', 'O', 'U']);
const VALID_CONDITIONS = new Set(['', 'N', 'U']);
const VALID_NOTIFY = new Set(['', 'Y', 'N']);

/**
 * Escape special XML characters for safe output inside tags.
 * @param {string} value
 */
export function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Unescape standard XML entities back to plain text.
 * @param {string} value
 */
export function unescapeXml(value) {
  return String(value ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Repair common BrickLink XML upload errors such as:
 * - UTF-8 BOM (\uFEFF) or invisible leading characters
 * - <?xml version="1.0" ... ?> declaration ("content is not allowed in prolog")
 * - XML comments or chatter before <INVENTORY> or after </INVENTORY>
 * - Unescaped '&' characters inside tag values (e.g. <REMARKS>Black & White</REMARKS>)
 *
 * @param {string} rawText
 */
export function repairBrickLinkXml(rawText) {
  const repairs = [];
  let text = String(rawText ?? '');

  if (!text.trim()) {
    return { repairedText: '', repairs, hasInventoryRoot: false };
  }

  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
    repairs.push('Removed UTF-8 Byte Order Mark (BOM) from start of file.');
  }

  const trimmedStart = text.replace(/^[\s\u200B-\u200D\uFEFF]+/, '');
  if (trimmedStart.length !== text.length) {
    text = trimmedStart;
    repairs.push('Removed leading whitespace or zero-width invisible characters before XML.');
  }

  const prologRegex = /^<\?xml[\s\S]*?\?>\s*/i;
  if (prologRegex.test(text)) {
    text = text.replace(prologRegex, '');
    repairs.push('Stripped <?xml ...?> prolog header (fixes BrickLink "content is not allowed in prolog" error).');
  }

  const commentPrefixRegex = /^(<!--[\s\S]*?-->\s*)+/;
  if (commentPrefixRegex.test(text)) {
    text = text.replace(commentPrefixRegex, '');
    repairs.push('Removed leading XML comment block before <INVENTORY>.');
  }

  const invStart = text.search(/<INVENTORY\b[^>]*>/i);
  const invEndMatch = /<\/INVENTORY>/i.exec(text);

  if (invStart > 0) {
    text = text.slice(invStart);
    repairs.push('Trimmed unexpected text appearing before <INVENTORY>.');
  }

  if (invEndMatch) {
    const endIdx = text.search(/<\/INVENTORY>/i) + '</INVENTORY>'.length;
    if (endIdx < text.length && text.slice(endIdx).trim().length > 0) {
      text = text.slice(0, endIdx);
      repairs.push('Trimmed trailing characters after </INVENTORY>.');
    }
  } else if (/<ITEM\b/i.test(text) && invStart === -1) {
    text = `<INVENTORY>\n${text.trim()}\n</INVENTORY>`;
    repairs.push('Wrapped bare <ITEM> entries in <INVENTORY>...</INVENTORY>.');
  }

  // Escape raw '&' not already forming a valid XML entity.
  const ampFixed = text.replace(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/g, '&amp;');
  if (ampFixed !== text) {
    text = ampFixed;
    repairs.push('Escaped bare "&" characters as "&amp;" inside XML values.');
  }

  const hasInventoryRoot = /<INVENTORY\b[^>]*>/i.test(text) && /<\/INVENTORY>/i.test(text);
  return { repairedText: text.trim(), repairs, hasInventoryRoot };
}

function extractTagValue(itemBody, tagName) {
  const re = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = re.exec(itemBody);
  if (!match) return undefined;
  return unescapeXml(match[1].trim());
}

function parseNonNegativeInt(raw, fallback = 0) {
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return NaN;
  return Math.floor(n);
}

/**
 * Parse a BrickLink Wanted List XML string after running deterministic repairs.
 * @param {string} rawText
 */
export function parseBrickLinkXml(rawText) {
  const { repairedText, repairs, hasInventoryRoot } = repairBrickLinkXml(rawText);
  const diagnostics = {
    errors: [],
    warnings: [],
    repairs,
  };

  if (!repairedText) {
    diagnostics.errors.push('Input is empty.');
    return { items: [], diagnostics, repairedXml: '' };
  }

  if (!hasInventoryRoot) {
    diagnostics.errors.push('Missing <INVENTORY>...</INVENTORY> root wrapper.');
    return { items: [], diagnostics, repairedXml: repairedText };
  }

  const items = [];
  const itemRegex = /<ITEM\b[^>]*>([\s\S]*?)<\/ITEM>/gi;
  let match;
  let index = 0;

  while ((match = itemRegex.exec(repairedText)) !== null) {
    index += 1;
    const body = match[1];
    const rowWarnings = [];

    const rawType = (extractTagValue(body, 'ITEMTYPE') ?? '').toUpperCase();
    let itemType = rawType;
    if (!itemType) {
      itemType = 'P';
      rowWarnings.push('Missing <ITEMTYPE>; defaulted to "P" (Part).');
    } else if (!VALID_ITEM_TYPES.has(itemType)) {
      rowWarnings.push(`Unrecognized <ITEMTYPE> "${itemType}".`);
    }

    const itemId = (extractTagValue(body, 'ITEMID') ?? '').trim();
    if (!itemId) {
      diagnostics.errors.push(`Item #${index} is missing a required <ITEMID>.`);
      continue;
    }

    const rawColor = extractTagValue(body, 'COLOR');
    const colorId = rawColor === undefined || rawColor === '' ? '0' : String(rawColor).trim();

    const rawMinQty = extractTagValue(body, 'MINQTY');
    let minQty = parseNonNegativeInt(rawMinQty, 1);
    if (rawMinQty === undefined || rawMinQty === '') {
      minQty = 1;
      rowWarnings.push(`Item ${itemId} missing <MINQTY>; defaulted to 1.`);
    } else if (Number.isNaN(minQty)) {
      minQty = 1;
      rowWarnings.push(`Item ${itemId} has invalid <MINQTY> "${rawMinQty}"; defaulted to 1.`);
    }

    const rawQtyFilled = extractTagValue(body, 'QTYFILLED');
    let qtyFilled = parseNonNegativeInt(rawQtyFilled, 0);
    if (Number.isNaN(qtyFilled)) {
      qtyFilled = 0;
      rowWarnings.push(`Item ${itemId} has invalid <QTYFILLED> "${rawQtyFilled}"; defaulted to 0.`);
    }

    const condition = (extractTagValue(body, 'CONDITION') ?? '').toUpperCase();
    if (!VALID_CONDITIONS.has(condition)) {
      rowWarnings.push(`Item ${itemId} has unusual <CONDITION> "${condition}" (expected N, U, or blank).`);
    }

    const maxPrice = (extractTagValue(body, 'MAXPRICE') ?? '').trim();
    const remarks = extractTagValue(body, 'REMARKS') ?? '';
    const notify = (extractTagValue(body, 'NOTIFY') ?? '').toUpperCase();
    if (!VALID_NOTIFY.has(notify)) {
      rowWarnings.push(`Item ${itemId} has unusual <NOTIFY> "${notify}" (expected Y, N, or blank).`);
    }

    if (rowWarnings.length > 0) {
      diagnostics.warnings.push(...rowWarnings);
    }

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
      unmappedColor: false,
      warnings: rowWarnings,
    });
  }

  if (items.length === 0 && diagnostics.errors.length === 0) {
    diagnostics.errors.push('Found <INVENTORY> wrapper, but no valid <ITEM> entries were parsed.');
  }

  return {
    items,
    diagnostics,
    repairedXml: serializeBrickLinkXml(items, { includeZeroNeeded: true }),
  };
}

/**
 * Serialize normalized items into BrickLink-valid Wanted List XML (no <?xml?> prolog).
 * @param {Array<object>} items
 * @param {object} [options]
 * @param {boolean} [options.includeZeroNeeded=false]
 */
export function serializeBrickLinkXml(items, options = {}) {
  const { includeZeroNeeded = false } = options;
  const lines = ['<INVENTORY>'];

  for (const item of items) {
    const minQty = Math.max(0, Math.floor(Number(item.minQty) || 0));
    const qtyFilled = Math.max(0, Math.floor(Number(item.qtyFilled) || 0));
    const remaining = Math.max(0, minQty - qtyFilled);

    if (!includeZeroNeeded && (minQty === 0 || remaining === 0)) {
      continue;
    }

    lines.push('  <ITEM>');
    lines.push(`    <ITEMTYPE>${escapeXml((item.itemType || 'P').toUpperCase())}</ITEMTYPE>`);
    lines.push(`    <ITEMID>${escapeXml(item.itemId)}</ITEMID>`);
    if (item.colorId !== undefined && item.colorId !== '') {
      lines.push(`    <COLOR>${escapeXml(String(item.colorId))}</COLOR>`);
    }
    lines.push(`    <MINQTY>${minQty}</MINQTY>`);
    if (qtyFilled > 0) {
      lines.push(`    <QTYFILLED>${qtyFilled}</QTYFILLED>`);
    }
    if (item.condition) {
      lines.push(`    <CONDITION>${escapeXml(item.condition.toUpperCase())}</CONDITION>`);
    }
    if (item.maxPrice !== undefined && item.maxPrice !== '') {
      lines.push(`    <MAXPRICE>${escapeXml(String(item.maxPrice))}</MAXPRICE>`);
    }
    if (item.remarks) {
      lines.push(`    <REMARKS>${escapeXml(item.remarks)}</REMARKS>`);
    }
    if (item.notify) {
      lines.push(`    <NOTIFY>${escapeXml(item.notify.toUpperCase())}</NOTIFY>`);
    }
    lines.push('  </ITEM>');
  }

  lines.push('</INVENTORY>');
  return lines.join('\n');
}
