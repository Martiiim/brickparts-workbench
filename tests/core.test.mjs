import test from 'node:test';
import assert from 'node:assert/strict';

import {
  repairBrickLinkXml,
  parseBrickLinkXml,
  serializeBrickLinkXml,
} from '../src/core/xml.mjs';
import {
  parsePartsCsv,
  serializeBrickLinkCsv,
  serializeRebrickableCsv,
} from '../src/core/csv.mjs';
import {
  mergePartLists,
  subtractOwnedInventory,
  parseAnyPartsInput,
  summarizePartList,
} from '../src/core/operations.mjs';
import {
  mapRebrickableToBrickLinkColor,
  mapBrickLinkToRebrickableColor,
} from '../src/core/colors.mjs';

test('repairBrickLinkXml strips BOM, <?xml?> prolog, comments, and escapes bare &', () => {
  const broken = `\uFEFF  <?xml version="1.0" encoding="UTF-8"?>
<!-- note -->
<INVENTORY>
  <ITEM>
    <ITEMTYPE>P</ITEMTYPE>
    <ITEMID>3001</ITEMID>
    <COLOR>11</COLOR>
    <MINQTY>4</MINQTY>
    <REMARKS>A & B</REMARKS>
  </ITEM>
</INVENTORY>
extra trailing text`;

  const { repairedText, repairs, hasInventoryRoot } = repairBrickLinkXml(broken);
  assert.equal(hasInventoryRoot, true);
  assert.ok(repairedText.startsWith('<INVENTORY>'));
  assert.ok(repairedText.endsWith('</INVENTORY>'));
  assert.ok(repairedText.includes('<REMARKS>A &amp; B</REMARKS>'));
  assert.ok(repairs.some((r) => r.includes('BOM')));
  assert.ok(repairs.some((r) => r.includes('prolog')));
  assert.ok(repairs.some((r) => r.includes('&amp;')));
});

test('parseBrickLinkXml handles missing ITEMTYPE and round-trips safely without XML prolog', () => {
  const xml = `<?xml version="1.0"?>
<INVENTORY>
  <ITEM>
    <ITEMID>3020</ITEMID>
    <COLOR>86</COLOR>
    <MINQTY>10</MINQTY>
    <QTYFILLED>3</QTYFILLED>
    <CONDITION>N</CONDITION>
    <REMARKS>Deck <Top> & Side</REMARKS>
  </ITEM>
</INVENTORY>`;

  const { items, diagnostics } = parseBrickLinkXml(xml);
  assert.equal(diagnostics.errors.length, 0);
  assert.equal(items.length, 1);
  assert.equal(items[0].itemType, 'P');
  assert.equal(items[0].itemId, '3020');
  assert.equal(items[0].minQty, 10);
  assert.equal(items[0].qtyFilled, 3);

  const outXml = serializeBrickLinkXml(items);
  assert.ok(!outXml.includes('<?xml'));
  assert.ok(outXml.startsWith('<INVENTORY>'));
  assert.ok(outXml.includes('<REMARKS>Deck &lt;Top&gt; &amp; Side</REMARKS>'));
});

test('Rebrickable CSV maps verified colors and flags unmapped color IDs honestly', () => {
  const csv = `Part,Color,Quantity,Is Spare
3001,0,5,False
3004,15,3,True
9999,999,2,False`;

  const { items, diagnostics } = parsePartsCsv(csv);
  assert.equal(diagnostics.format, 'rebrickable-csv');
  assert.equal(items.length, 3);

  // RB 0 -> BL 11 (Black)
  assert.equal(items[0].colorId, '11');
  assert.equal(items[0].unmappedColor, false);

  // RB 15 -> BL 1 (White), spare noted
  assert.equal(items[1].colorId, '1');
  assert.equal(items[1].remarks, 'Spare');

  // Unmapped RB 999 stays 999 and flags warning
  assert.equal(items[2].colorId, '999');
  assert.equal(items[2].unmappedColor, true);
  assert.deepEqual(diagnostics.unmappedColorIds, ['999']);
});

test('custom color overrides resolve unmapped Rebrickable color IDs', () => {
  const mapped = mapRebrickableToBrickLinkColor('999', { '999': '156' });
  assert.equal(mapped.mapped, true);
  assert.equal(mapped.blId, '156');

  const rev = mapBrickLinkToRebrickableColor('11');
  assert.equal(rev.rbId, '0');
});

test('Pick a Brick elementId-only CSV is detected without fabricating Design IDs', () => {
  const pab = `elementId,quantity
4211398,12
300121,4`;
  const { items, diagnostics } = parsePartsCsv(pab);
  assert.equal(diagnostics.format, 'pick-a-brick-csv');
  assert.equal(items.length, 2);
  assert.equal(items[0].elementId, '4211398');
  assert.equal(items[0].minQty, 12);
  assert.ok(diagnostics.warnings.some((w) => w.includes('Element ID')));
});

test('mergePartLists sums overlapping items and combines remarks cleanly', () => {
  const listA = parseAnyPartsInput(`<INVENTORY>
    <ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>3001</ITEMID><COLOR>11</COLOR><MINQTY>10</MINQTY><REMARKS>MOC A</REMARKS></ITEM>
    <ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>3023</ITEMID><COLOR>86</COLOR><MINQTY>4</MINQTY></ITEM>
  </INVENTORY>`).items;

  const listB = parseAnyPartsInput(`Part,Color,Quantity
3001,0,6
32000,72,2`).items;

  const { items, stats } = mergePartLists([listA, listB]);
  assert.equal(stats.inputRows, 4);
  assert.equal(stats.outputRows, 3);
  assert.equal(stats.duplicatesCombined, 1);

  const blackBrick = items.find((x) => x.itemId === '3001' && x.colorId === '11');
  assert.equal(blackBrick.minQty, 16);
  assert.equal(blackBrick.remarks, 'MOC A');
});

test('subtractOwnedInventory works in both reduce-minqty and apply-have modes', () => {
  const target = parseAnyPartsInput(`<INVENTORY>
    <ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>3001</ITEMID><COLOR>11</COLOR><MINQTY>10</MINQTY></ITEM>
    <ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>3023</ITEMID><COLOR>86</COLOR><MINQTY>6</MINQTY></ITEM>
  </INVENTORY>`).items;

  const owned = parseAnyPartsInput(`ITEMTYPE,ITEMID,COLOR,MINQTY
P,3001,11,12
P,3023,86,2
P,9999,1,5`).items;

  // Mode 1: reduce-minqty + dropFulfilled=true
  const reduced = subtractOwnedInventory(target, owned, {
    mode: 'reduce-minqty',
    dropFulfilled: true,
  });
  assert.equal(reduced.items.length, 1);
  assert.equal(reduced.items[0].itemId, '3023');
  assert.equal(reduced.items[0].minQty, 4);
  assert.equal(reduced.stats.piecesDeducted, 12);
  assert.equal(reduced.stats.unusedOwnedLots, 2);

  // Mode 2: apply-have
  const withHave = subtractOwnedInventory(target, owned, {
    mode: 'apply-have',
    dropFulfilled: false,
  });
  const item3001 = withHave.items.find((x) => x.itemId === '3001');
  const item3023 = withHave.items.find((x) => x.itemId === '3023');
  assert.equal(item3001.minQty, 10);
  assert.equal(item3001.qtyFilled, 10);
  assert.equal(item3023.qtyFilled, 2);

  const summary = summarizePartList(withHave.items);
  assert.equal(summary.totalWantedPieces, 16);
  assert.equal(summary.totalHavePieces, 12);
  assert.equal(summary.totalRemainingPieces, 4);
  assert.equal(summary.fulfilledLots, 1);
});

test('CSV round-trip preserves RFC-4180 quoted commas and exports Rebrickable CSV', () => {
  const items = [
    {
      itemType: 'P',
      itemId: '3001',
      colorId: '11',
      minQty: 5,
      qtyFilled: 2,
      condition: 'N',
      maxPrice: '0.25',
      remarks: 'Front, Left',
      notify: 'Y',
    },
  ];
  const blCsv = serializeBrickLinkCsv(items);
  assert.ok(blCsv.includes('"Front, Left"'));
  const reparsed = parsePartsCsv(blCsv);
  assert.equal(reparsed.items[0].remarks, 'Front, Left');
  assert.equal(reparsed.items[0].qtyFilled, 2);

  const rbCsv = serializeRebrickableCsv(items);
  assert.equal(rbCsv, 'Part,Color,Quantity\n3001,0,3');
});

import {
  BROKEN_XML_SAMPLE,
  MERGE_LIST_A_SAMPLE,
  MERGE_LIST_B_SAMPLE,
  OWNED_INVENTORY_SAMPLE,
} from '../src/samples.mjs';

test('Malformed / empty inputs return helpful errors without throwing', () => {
  const empty = parseAnyPartsInput('   ');
  assert.equal(empty.items.length, 0);
  assert.ok(empty.diagnostics.errors.length > 0);

  const badXml = parseBrickLinkXml('<FOO><BAR>1</BAR></FOO>');
  assert.equal(badXml.items.length, 0);
  assert.ok(badXml.diagnostics.errors.some((e) => e.includes('<INVENTORY>')));
});

test('Built-in UI sample datasets parse, merge, and subtract cleanly end-to-end', () => {
  const broken = parseAnyPartsInput(BROKEN_XML_SAMPLE);
  assert.equal(broken.diagnostics.errors.length, 0);
  assert.equal(broken.items.length, 3);
  assert.ok(broken.diagnostics.repairs.length >= 3);

  const a = parseAnyPartsInput(MERGE_LIST_A_SAMPLE).items;
  const b = parseAnyPartsInput(MERGE_LIST_B_SAMPLE).items;
  const merged = mergePartLists([a, b]);
  assert.equal(merged.stats.outputRows, 4);
  assert.equal(merged.stats.duplicatesCombined, 2);

  const owned = parseAnyPartsInput(OWNED_INVENTORY_SAMPLE).items;
  const sub = subtractOwnedInventory(a, owned, { mode: 'reduce-minqty', dropFulfilled: true });
  assert.equal(sub.stats.piecesDeducted, 26);
  assert.equal(sub.items.length, 2);
});

test('XSS-style characters in ITEMID or REMARKS are XML-escaped on export', () => {
  const maliciousXml = `<INVENTORY>
  <ITEM>
    <ITEMTYPE>P</ITEMTYPE>
    <ITEMID>3001</ITEMID>
    <COLOR>11</COLOR>
    <MINQTY>2</MINQTY>
    <REMARKS><script>alert(1)</script> & "test"</REMARKS>
  </ITEM>
</INVENTORY>`;
  const parsed = parseBrickLinkXml(maliciousXml);
  assert.equal(parsed.items.length, 1);
  const out = serializeBrickLinkXml(parsed.items);
  assert.ok(!out.includes('<script>'));
  assert.ok(out.includes('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;test&quot;'));
});
