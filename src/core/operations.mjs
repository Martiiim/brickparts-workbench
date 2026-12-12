import { parseBrickLinkXml } from './xml.mjs';
import { parsePartsCsv } from './csv.mjs';

/**
 * Auto-detect XML vs CSV/TSV input and parse into canonical items.
 * @param {string} rawText
 * @param {object} [options]
 */
export function parseAnyPartsInput(rawText, options = {}) {
  const trimmed = String(rawText ?? '').replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    return {
      format: 'empty',
      items: [],
      diagnostics: { errors: ['Input is empty.'], warnings: [], repairs: [], unmappedColorIds: [] },
    };
  }

  if (trimmed.startsWith('<') || /<INVENTORY\b|<ITEM\b/i.test(trimmed.slice(0, 400))) {
    const parsed = parseBrickLinkXml(rawText);
    return {
      format: 'bricklink-xml',
      items: parsed.items,
      diagnostics: {
        ...parsed.diagnostics,
        unmappedColorIds: [],
      },
      repairedXml: parsed.repairedXml,
    };
  }

  const parsedCsv = parsePartsCsv(rawText, options);
  return {
    format: parsedCsv.diagnostics.format,
    items: parsedCsv.items,
    diagnostics: parsedCsv.diagnostics,
  };
}

/**
 * Build a deterministic grouping key for merging or subtracting parts.
 * @param {object} item
 * @param {boolean} [matchCondition=false]
 */
export function getItemKey(item, matchCondition = false) {
  const type = String(item.itemType || 'P').trim().toUpperCase();
  const id = String(item.itemId || '').trim().toLowerCase();
  const color = String(item.colorId ?? '0').trim();
  const cond = matchCondition ? String(item.condition || '').trim().toUpperCase() : '';
  return `${type}::${id}::${color}::${cond}`;
}

function combineRemarks(a, b) {
  const cleanA = String(a ?? '').trim();
  const cleanB = String(b ?? '').trim();
  if (!cleanA) return cleanB;
  if (!cleanB) return cleanA;
  const parts = new Set([...cleanA.split(' | '), ...cleanB.split(' | ')].filter(Boolean));
  return Array.from(parts).join(' | ');
}

/**
 * Merge multiple item arrays into one deduplicated Wanted List,
 * summing MINQTY and QTYFILLED instead of failing on duplicates.
 *
 * @param {Array<Array<object>>} lists
 * @param {object} [options]
 * @param {boolean} [options.matchCondition=false]
 */
export function mergePartLists(lists, options = {}) {
  const { matchCondition = false } = options;
  const map = new Map();
  let inputRows = 0;

  for (const list of lists) {
    for (const raw of list) {
      inputRows += 1;
      const key = getItemKey(raw, matchCondition);
      const existing = map.get(key);
      const minQty = Math.max(0, Math.floor(Number(raw.minQty) || 0));
      const qtyFilled = Math.max(0, Math.floor(Number(raw.qtyFilled) || 0));

      if (!existing) {
        map.set(key, {
          ...raw,
          itemType: String(raw.itemType || 'P').toUpperCase(),
          colorId: String(raw.colorId ?? '0'),
          minQty,
          qtyFilled,
          condition: matchCondition ? String(raw.condition || '').toUpperCase() : String(raw.condition || '').toUpperCase(),
          warnings: [...(raw.warnings || [])],
        });
      } else {
        existing.minQty += minQty;
        existing.qtyFilled += qtyFilled;
        existing.remarks = combineRemarks(existing.remarks, raw.remarks);
        if (!existing.condition && raw.condition) {
          existing.condition = String(raw.condition).toUpperCase();
        } else if (existing.condition && raw.condition && existing.condition !== raw.condition) {
          existing.condition = '';
        }
        if (!existing.maxPrice && raw.maxPrice) {
          existing.maxPrice = raw.maxPrice;
        }
        if (raw.notify === 'Y') {
          existing.notify = 'Y';
        }
        existing.unmappedColor = Boolean(existing.unmappedColor || raw.unmappedColor);
      }
    }
  }

  const items = Array.from(map.values());
  return {
    items,
    stats: {
      inputRows,
      outputRows: items.length,
      duplicatesCombined: Math.max(0, inputRows - items.length),
    },
  };
}

/**
 * Subtract an owned-parts inventory from a target Wanted List.
 *
 * Modes:
 * - 'reduce-minqty': decreases MINQTY by owned quantity (clamped at 0).
 * - 'apply-have': increases QTYFILLED ("Have") by owned quantity (capped at MINQTY if requested).
 *
 * @param {Array<object>} targetItems
 * @param {Array<object>} ownedItems
 * @param {object} [options]
 * @param {'reduce-minqty'|'apply-have'} [options.mode='reduce-minqty']
 * @param {boolean} [options.dropFulfilled=false]
 * @param {boolean} [options.matchCondition=false]
 */
export function subtractOwnedInventory(targetItems, ownedItems, options = {}) {
  const {
    mode = 'reduce-minqty',
    dropFulfilled = false,
    matchCondition = false,
  } = options;

  // Aggregate owned quantities by key first
  const ownedPool = new Map();
  for (const item of ownedItems) {
    const key = getItemKey(item, matchCondition);
    // An owned list may store quantity in minQty (standard XML/CSV) or qtyFilled
    const qty = Math.max(0, Math.floor(Number(item.minQty) || Number(item.qtyFilled) || 0));
    ownedPool.set(key, (ownedPool.get(key) || 0) + qty);
  }

  // First merge target list so duplicate target lots share the owned pool cleanly
  const { items: mergedTarget } = mergePartLists([targetItems], { matchCondition });
  const result = [];
  let lotsAffected = 0;
  let piecesDeducted = 0;
  let fulfilledLots = 0;

  for (const item of mergedTarget) {
    const key = getItemKey(item, matchCondition);
    const available = ownedPool.get(key) || 0;

    if (available <= 0) {
      const remaining = Math.max(0, item.minQty - item.qtyFilled);
      if (remaining === 0) fulfilledLots += 1;
      if (!dropFulfilled || remaining > 0) {
        result.push({ ...item, deductedQty: 0 });
      }
      continue;
    }

    if (mode === 'apply-have') {
      const needed = Math.max(0, item.minQty - item.qtyFilled);
      const applied = Math.min(needed, available);
      const nextHave = item.qtyFilled + applied;
      const remaining = Math.max(0, item.minQty - nextHave);
      ownedPool.set(key, available - applied);
      if (applied > 0) {
        lotsAffected += 1;
        piecesDeducted += applied;
      }
      if (remaining === 0) fulfilledLots += 1;
      if (!dropFulfilled || remaining > 0) {
        result.push({
          ...item,
          qtyFilled: nextHave,
          deductedQty: applied,
        });
      }
    } else {
      const applied = Math.min(item.minQty, available);
      const nextMinQty = Math.max(0, item.minQty - applied);
      const nextHave = Math.min(item.qtyFilled, nextMinQty);
      ownedPool.set(key, available - applied);
      if (applied > 0) {
        lotsAffected += 1;
        piecesDeducted += applied;
      }
      if (nextMinQty - nextHave === 0) fulfilledLots += 1;
      if (!dropFulfilled || nextMinQty > 0) {
        result.push({
          ...item,
          minQty: nextMinQty,
          qtyFilled: nextHave,
          deductedQty: applied,
        });
      }
    }
  }

  let unusedOwnedLots = 0;
  for (const left of ownedPool.values()) {
    if (left > 0) unusedOwnedLots += 1;
  }

  return {
    items: result,
    stats: {
      lotsAffected,
      piecesDeducted,
      fulfilledLots,
      unusedOwnedLots,
      outputRows: result.length,
    },
  };
}

/**
 * Compute live summary counts for any canonical item list.
 * @param {Array<object>} items
 */
export function summarizePartList(items) {
  let totalLots = items.length;
  let totalWantedPieces = 0;
  let totalHavePieces = 0;
  let totalRemainingPieces = 0;
  let fulfilledLots = 0;
  let unmappedColorLots = 0;
  let warningLots = 0;

  for (const item of items) {
    const want = Math.max(0, Math.floor(Number(item.minQty) || 0));
    const have = Math.max(0, Math.floor(Number(item.qtyFilled) || 0));
    const rem = Math.max(0, want - have);
    totalWantedPieces += want;
    totalHavePieces += have;
    totalRemainingPieces += rem;
    if (rem === 0) fulfilledLots += 1;
    if (item.unmappedColor) unmappedColorLots += 1;
    if ((item.warnings && item.warnings.length > 0) || item.unmappedColor) warningLots += 1;
  }

  return {
    totalLots,
    totalWantedPieces,
    totalHavePieces,
    totalRemainingPieces,
    fulfilledLots,
    unmappedColorLots,
    warningLots,
  };
}
