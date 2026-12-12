/**
 * Verified core LEGO color dictionary mapping BrickLink Color IDs,
 * Rebrickable Color IDs, canonical names, and display hex swatches.
 *
 * Unmapped IDs are surfaced explicitly to the user rather than guessed.
 */
export const CORE_COLORS = [
  { blId: '0', rbId: '-1', name: '(Not Applicable / Any)', hex: '#9ca3af' },
  { blId: '1', rbId: '15', name: 'White', hex: '#f8fafc' },
  { blId: '2', rbId: '19', name: 'Tan', hex: '#e4cd9e' },
  { blId: '3', rbId: '14', name: 'Yellow', hex: '#f2cd37' },
  { blId: '4', rbId: '25', name: 'Orange', hex: '#fe8a18' },
  { blId: '5', rbId: '4', name: 'Red', hex: '#c91a09' },
  { blId: '6', rbId: '2', name: 'Green', hex: '#237841' },
  { blId: '7', rbId: '1', name: 'Blue', hex: '#0055bf' },
  { blId: '11', rbId: '0', name: 'Black', hex: '#1b2a34' },
  { blId: '12', rbId: '47', name: 'Trans-Clear', hex: '#e2e8f0' },
  { blId: '34', rbId: '27', name: 'Lime', hex: '#bbe90b' },
  { blId: '42', rbId: '73', name: 'Medium Blue', hex: '#5a93db' },
  { blId: '48', rbId: '378', name: 'Sand Green', hex: '#a0bcac' },
  { blId: '59', rbId: '320', name: 'Dark Red', hex: '#720e0f' },
  { blId: '63', rbId: '272', name: 'Dark Blue', hex: '#0a3463' },
  { blId: '69', rbId: '28', name: 'Dark Tan', hex: '#958a73' },
  { blId: '85', rbId: '72', name: 'Dark Bluish Gray', hex: '#6c6e68' },
  { blId: '86', rbId: '71', name: 'Light Bluish Gray', hex: '#a0a5a9' },
  { blId: '88', rbId: '70', name: 'Reddish Brown', hex: '#582a12' },
];

const BY_BL_ID = new Map(CORE_COLORS.map((c) => [c.blId, c]));
const BY_RB_ID = new Map(CORE_COLORS.map((c) => [c.rbId, c]));

/**
 * Look up display info for a BrickLink Color ID.
 * @param {string|number} blColorId
 */
export function getBrickLinkColorInfo(blColorId) {
  const key = String(blColorId ?? '').trim();
  if (!key) {
    return { blId: '0', name: 'Any / Unspecified', hex: '#9ca3af', known: false };
  }
  const hit = BY_BL_ID.get(key);
  if (hit) {
    return { ...hit, known: true };
  }
  return { blId: key, name: `Color #${key}`, hex: '#cbd5e1', known: false };
}

/**
 * Convert a Rebrickable Color ID to a BrickLink Color ID using custom overrides first,
 * then the verified core dictionary.
 * @param {string|number} rbColorId
 * @param {Record<string, string>} [customOverrides]
 */
export function mapRebrickableToBrickLinkColor(rbColorId, customOverrides = {}) {
  const key = String(rbColorId ?? '').trim();
  if (!key) {
    return { blId: '0', mapped: true, source: 'empty' };
  }
  if (customOverrides[key]) {
    return { blId: String(customOverrides[key]).trim(), mapped: true, source: 'custom' };
  }
  const hit = BY_RB_ID.get(key);
  if (hit) {
    return { blId: hit.blId, mapped: true, source: 'core' };
  }
  return { blId: key, mapped: false, source: 'passthrough' };
}

/**
 * Convert a BrickLink Color ID to a Rebrickable Color ID.
 * @param {string|number} blColorId
 * @param {Record<string, string>} [customOverrides]
 */
export function mapBrickLinkToRebrickableColor(blColorId, customOverrides = {}) {
  const key = String(blColorId ?? '').trim();
  if (!key) {
    return { rbId: '-1', mapped: true, source: 'empty' };
  }
  if (customOverrides[key]) {
    return { rbId: String(customOverrides[key]).trim(), mapped: true, source: 'custom' };
  }
  const hit = BY_BL_ID.get(key);
  if (hit) {
    return { rbId: hit.rbId, mapped: true, source: 'core' };
  }
  return { rbId: key, mapped: false, source: 'passthrough' };
}
