import { getBrickLinkColorInfo } from './core/colors.mjs';
import { serializeBrickLinkCsv, serializeRebrickableCsv } from './core/csv.mjs';
import {
  mergePartLists,
  parseAnyPartsInput,
  subtractOwnedInventory,
  summarizePartList,
} from './core/operations.mjs';
import { serializeBrickLinkXml } from './core/xml.mjs';
import {
  BROKEN_XML_SAMPLE,
  MERGE_LIST_A_SAMPLE,
  MERGE_LIST_B_SAMPLE,
  OWNED_INVENTORY_SAMPLE,
} from './samples.mjs';
import {
  clearWorkspaceStorage,
  loadWorkspaceState,
  saveWorkspaceState,
} from './storage.mjs';

const state = {
  mode: 'repair', // 'repair' | 'merge' | 'subtract'
  items: [],
  snapshots: [],
  customColorOverrides: {},
  diagnostics: { errors: [], warnings: [], repairs: [], unmappedColorIds: [], info: [] },
  filterQuery: '',
  filterStatus: 'all', // 'all' | 'needed' | 'fulfilled' | 'warnings'
  excludeZeroNeeded: true,
};

const els = {};

function $(id) {
  return document.getElementById(id);
}

function setBanner(type, message) {
  const banner = els.statusBanner;
  if (!message) {
    banner.hidden = true;
    banner.textContent = '';
    banner.className = 'banner';
    return;
  }
  banner.hidden = false;
  banner.className = `banner banner-${type}`;
  banner.textContent = message;
}

function persist() {
  const res = saveWorkspaceState({
    items: state.items,
    snapshots: state.snapshots,
    customColorOverrides: state.customColorOverrides,
  });
  if (!res.ok) {
    setBanner('warn', res.error);
  }
}

function formatTextFileDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function renderDiagnostics() {
  const container = els.diagnosticsPanel;
  container.replaceChildren();

  const { repairs = [], errors = [], warnings = [], info = [] } = state.diagnostics;
  if (repairs.length === 0 && errors.length === 0 && warnings.length === 0 && info.length === 0) {
    container.hidden = true;
    return;
  }
  container.hidden = false;

  const addGroup = (title, items, cls) => {
    if (!items || items.length === 0) return;
    const box = document.createElement('div');
    box.className = `diag-box ${cls}`;
    const heading = document.createElement('strong');
    heading.textContent = title;
    box.appendChild(heading);

    const ul = document.createElement('ul');
    for (const msg of items) {
      const li = document.createElement('li');
      li.textContent = msg;
      ul.appendChild(li);
    }
    box.appendChild(ul);
    container.appendChild(box);
  };

  addGroup('Repairs Applied', repairs, 'diag-repair');
  addGroup('Operation Summary', info, 'diag-info');
  addGroup('Warnings', warnings, 'diag-warn');
  addGroup('Errors', errors, 'diag-error');
}

function renderColorOverrideBar() {
  const container = els.colorOverrideBar;
  const unmappedIds = Array.from(
    new Set(
      state.items
        .filter((item) => item.unmappedColor && !item.elementId)
        .map((item) => String(item.colorId))
    )
  );

  container.replaceChildren();
  if (unmappedIds.length === 0) {
    container.hidden = true;
    return;
  }
  container.hidden = false;

  const title = document.createElement('div');
  title.className = 'override-title';
  title.textContent =
    'Unmapped Rebrickable Color IDs detected. Enter the matching BrickLink Color ID to update all matching rows (or verify if already BrickLink IDs):';
  container.appendChild(title);

  const row = document.createElement('div');
  row.className = 'override-controls';

  for (const rbId of unmappedIds) {
    const group = document.createElement('div');
    group.className = 'override-chip';

    const label = document.createElement('label');
    label.textContent = `RB #${rbId} -> BL #`;
    const inputId = `override-${rbId}`;
    label.setAttribute('for', inputId);

    const input = document.createElement('input');
    input.id = inputId;
    input.type = 'text';
    input.className = 'input-xs';
    input.placeholder = 'BL ID';
    input.value = state.customColorOverrides[rbId] || '';

    const applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'btn btn-secondary btn-xs';
    applyBtn.textContent = 'Apply';
    applyBtn.addEventListener('click', () => {
      const targetBl = input.value.trim();
      if (!targetBl) return;
      state.customColorOverrides[rbId] = targetBl;
      state.items = state.items.map((item) => {
        if (item.unmappedColor && String(item.colorId) === rbId) {
          return {
            ...item,
            colorId: targetBl,
            unmappedColor: false,
            warnings: (item.warnings || []).filter((w) => !w.includes('not in the built-in core map')),
          };
        }
        return item;
      });
      persist();
      renderAll();
      setBanner('ok', `Mapped Color #${rbId} -> BrickLink Color #${targetBl}.`);
    });

    group.append(label, input, applyBtn);
    row.appendChild(group);
  }
  container.appendChild(row);
}

function renderSummary() {
  const s = summarizePartList(state.items);
  els.kpiLots.textContent = String(s.totalLots);
  els.kpiWanted.textContent = String(s.totalWantedPieces);
  els.kpiHave.textContent = String(s.totalHavePieces);
  els.kpiRemaining.textContent = String(s.totalRemainingPieces);
  els.kpiWarnings.textContent = String(s.warningLots);
}

function matchesFilter(item) {
  const remaining = Math.max(0, (Number(item.minQty) || 0) - (Number(item.qtyFilled) || 0));
  if (state.filterStatus === 'needed' && remaining <= 0) return false;
  if (state.filterStatus === 'fulfilled' && remaining > 0) return false;
  if (state.filterStatus === 'warnings' && !item.unmappedColor && !(item.warnings && item.warnings.length > 0)) {
    return false;
  }

  const q = state.filterQuery.trim().toLowerCase();
  if (!q) return true;
  const colorInfo = getBrickLinkColorInfo(item.colorId);
  return (
    String(item.itemId).toLowerCase().includes(q) ||
    String(item.colorId).toLowerCase().includes(q) ||
    colorInfo.name.toLowerCase().includes(q) ||
    String(item.remarks || '').toLowerCase().includes(q)
  );
}

function renderTable() {
  const tbody = els.partsTbody;
  tbody.replaceChildren();

  if (state.items.length === 0) {
    els.emptyTableState.hidden = false;
    els.tableWrap.hidden = true;
    return;
  }

  els.emptyTableState.hidden = true;
  els.tableWrap.hidden = false;

  const indexed = state.items
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => matchesFilter(item));

  if (indexed.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 8;
    td.className = 'muted center-cell';
    td.textContent = 'No parts match the current filter.';
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  for (const { item, idx } of indexed) {
    const tr = document.createElement('tr');
    const remaining = Math.max(0, (Number(item.minQty) || 0) - (Number(item.qtyFilled) || 0));
    if (remaining === 0) tr.classList.add('row-fulfilled');
    if (item.unmappedColor || (item.warnings && item.warnings.length > 0)) {
      tr.classList.add('row-warning');
    }

    // Type
    const tdType = document.createElement('td');
    tdType.textContent = item.itemType || 'P';
    tr.appendChild(tdType);

    // Part ID
    const tdId = document.createElement('td');
    const code = document.createElement('code');
    code.textContent = item.itemId;
    tdId.appendChild(code);
    if (item.warnings && item.warnings.length > 0) {
      const badge = document.createElement('span');
      badge.className = 'badge-warn';
      badge.title = item.warnings.join(' ');
      badge.textContent = 'Check';
      tdId.appendChild(document.createTextNode(' '));
      tdId.appendChild(badge);
    }
    tr.appendChild(tdId);

    // Color
    const tdColor = document.createElement('td');
    const colorInfo = getBrickLinkColorInfo(item.colorId);
    const colorCell = document.createElement('div');
    colorCell.className = 'color-cell';
    const swatch = document.createElement('span');
    swatch.className = 'color-swatch';
    swatch.style.backgroundColor = colorInfo.hex;
    const colorInput = document.createElement('input');
    colorInput.type = 'text';
    colorInput.className = 'input-xs color-id-input';
    colorInput.value = item.colorId;
    colorInput.setAttribute('aria-label', `BrickLink color ID for ${item.itemId}`);
    colorInput.addEventListener('change', () => {
      state.items[idx].colorId = colorInput.value.trim() || '0';
      state.items[idx].unmappedColor = false;
      persist();
      renderAll();
    });
    const colorName = document.createElement('span');
    colorName.className = 'color-name';
    colorName.textContent = colorInfo.known ? colorInfo.name : `ID ${item.colorId}`;
    colorCell.append(swatch, colorInput, colorName);
    tdColor.appendChild(colorCell);
    tr.appendChild(tdColor);

    // Want (MINQTY)
    const tdWant = document.createElement('td');
    const wantInput = document.createElement('input');
    wantInput.type = 'number';
    wantInput.min = '0';
    wantInput.className = 'input-num';
    wantInput.value = String(item.minQty ?? 0);
    wantInput.setAttribute('aria-label', `Wanted quantity for ${item.itemId}`);
    wantInput.addEventListener('change', () => {
      state.items[idx].minQty = Math.max(0, Math.floor(Number(wantInput.value) || 0));
      persist();
      renderSummary();
      renderExportPreview();
    });
    tdWant.appendChild(wantInput);
    tr.appendChild(tdWant);

    // Have (QTYFILLED)
    const tdHave = document.createElement('td');
    const haveInput = document.createElement('input');
    haveInput.type = 'number';
    haveInput.min = '0';
    haveInput.className = 'input-num';
    haveInput.value = String(item.qtyFilled ?? 0);
    haveInput.setAttribute('aria-label', `Have quantity for ${item.itemId}`);
    haveInput.addEventListener('change', () => {
      state.items[idx].qtyFilled = Math.max(0, Math.floor(Number(haveInput.value) || 0));
      persist();
      renderAll();
    });
    tdHave.appendChild(haveInput);
    tr.appendChild(tdHave);

    // Remaining
    const tdRem = document.createElement('td');
    tdRem.className = 'num-cell';
    tdRem.textContent = String(remaining);
    if (item.deductedQty > 0) {
      const subNote = document.createElement('span');
      subNote.className = 'deduct-tag';
      subNote.textContent = ` (−${item.deductedQty})`;
      tdRem.appendChild(subNote);
    }
    tr.appendChild(tdRem);

    // Remarks
    const tdRemk = document.createElement('td');
    const remkInput = document.createElement('input');
    remkInput.type = 'text';
    remkInput.className = 'input-remarks';
    remkInput.value = item.remarks || '';
    remkInput.placeholder = 'Optional note';
    remkInput.setAttribute('aria-label', `Remarks for ${item.itemId}`);
    remkInput.addEventListener('change', () => {
      state.items[idx].remarks = remkInput.value;
      persist();
      renderExportPreview();
    });
    tdRemk.appendChild(remkInput);
    tr.appendChild(tdRemk);

    // Actions
    const tdAct = document.createElement('td');
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-ghost btn-xs';
    delBtn.textContent = 'Remove';
    delBtn.setAttribute('aria-label', `Remove ${item.itemId}`);
    delBtn.addEventListener('click', () => {
      state.items.splice(idx, 1);
      persist();
      renderAll();
    });
    tdAct.appendChild(delBtn);
    tr.appendChild(tdAct);

    tbody.appendChild(tr);
  }
}

function renderExportPreview() {
  if (state.items.length === 0) {
    els.xmlOutput.value = '';
    return;
  }
  els.xmlOutput.value = serializeBrickLinkXml(state.items, {
    includeZeroNeeded: !state.excludeZeroNeeded,
  });
}

function renderSnapshots() {
  const listEl = els.snapshotsList;
  listEl.replaceChildren();

  if (state.snapshots.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No saved local snapshots yet. Save a cleaned list to reuse or subtract later.';
    listEl.appendChild(empty);
    return;
  }

  for (let i = 0; i < state.snapshots.length; i += 1) {
    const snap = state.snapshots[i];
    const card = document.createElement('div');
    card.className = 'snapshot-item';

    const meta = document.createElement('div');
    const nameEl = document.createElement('strong');
    nameEl.textContent = snap.name;
    const sub = document.createElement('div');
    sub.className = 'muted small-text';
    const summary = summarizePartList(snap.items || []);
    sub.textContent = `${summary.totalLots} lots • ${summary.totalRemainingPieces} needed • ${new Date(snap.savedAt).toLocaleDateString()}`;
    meta.append(nameEl, sub);

    const actions = document.createElement('div');
    actions.className = 'snapshot-actions';

    const loadBtn = document.createElement('button');
    loadBtn.type = 'button';
    loadBtn.className = 'btn btn-secondary btn-xs';
    loadBtn.textContent = 'Load';
    loadBtn.addEventListener('click', () => {
      state.items = structuredClone(snap.items || []);
      state.diagnostics = {
        errors: [],
        warnings: [],
        repairs: [],
        unmappedColorIds: [],
        info: [`Loaded local snapshot "${snap.name}" (${state.items.length} lots).`],
      };
      persist();
      renderAll();
      setBanner('ok', `Loaded "${snap.name}".`);
    });

    const useOwnedBtn = document.createElement('button');
    useOwnedBtn.type = 'button';
    useOwnedBtn.className = 'btn btn-secondary btn-xs';
    useOwnedBtn.textContent = 'Use as Owned';
    useOwnedBtn.addEventListener('click', () => {
      els.ownedInput.value = serializeBrickLinkXml(snap.items || [], { includeZeroNeeded: true });
      switchMode('subtract');
      setBanner('ok', `Copied "${snap.name}" into Owned Inventory box.`);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-ghost btn-xs';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', () => {
      state.snapshots.splice(i, 1);
      persist();
      renderSnapshots();
    });

    actions.append(loadBtn, useOwnedBtn, delBtn);
    card.append(meta, actions);
    listEl.appendChild(card);
  }
}

function renderAll() {
  renderSummary();
  renderDiagnostics();
  renderColorOverrideBar();
  renderTable();
  renderExportPreview();
  renderSnapshots();
}

function switchMode(mode) {
  state.mode = mode;
  for (const btn of document.querySelectorAll('[data-mode-tab]')) {
    const active = btn.dataset.modeTab === mode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  }
  for (const panel of document.querySelectorAll('[data-mode-panel]')) {
    panel.hidden = panel.dataset.modePanel !== mode;
  }
}

function handleRepairConvert() {
  const raw = els.primaryInput.value;
  const parsed = parseAnyPartsInput(raw, {
    customColorOverrides: state.customColorOverrides,
  });

  state.diagnostics = {
    ...parsed.diagnostics,
    info:
      parsed.items.length > 0
        ? [`Parsed ${parsed.items.length} lots from ${parsed.format}.`]
        : [],
  };

  if (parsed.items.length > 0) {
    state.items = parsed.items;
    persist();
    setBanner('ok', `Loaded ${parsed.items.length} lots (${parsed.diagnostics.repairs.length} XML repairs applied).`);
  } else {
    setBanner('error', parsed.diagnostics.errors[0] || 'Could not parse any parts.');
  }
  renderAll();
}

function handleMergeLists() {
  const rawA = els.mergeInputA.value.trim();
  const rawB = els.mergeInputB.value.trim();
  const rawC = els.mergeInputC.value.trim();
  const rawInputs = [rawA, rawB, rawC].filter(Boolean);

  if (rawInputs.length < 2) {
    setBanner('error', 'Paste or drop at least 2 lists to merge.');
    return;
  }

  const parsedLists = [];
  const allRepairs = [];
  const allWarnings = [];
  const allErrors = [];

  rawInputs.forEach((txt, i) => {
    const res = parseAnyPartsInput(txt, { customColorOverrides: state.customColorOverrides });
    allRepairs.push(...res.diagnostics.repairs);
    allWarnings.push(...res.diagnostics.warnings);
    if (res.diagnostics.errors.length > 0) {
      allErrors.push(`List ${i + 1}: ${res.diagnostics.errors.join(' ')}`);
    } else {
      parsedLists.push(res.items);
    }
  });

  if (allErrors.length > 0 || parsedLists.length === 0) {
    state.diagnostics = { errors: allErrors, warnings: allWarnings, repairs: allRepairs, info: [] };
    renderDiagnostics();
    setBanner('error', allErrors[0] || 'Merge failed due to invalid input.');
    return;
  }

  const matchCondition = els.mergeMatchCondition.checked;
  const merged = mergePartLists(parsedLists, { matchCondition });
  state.items = merged.items;
  state.diagnostics = {
    errors: [],
    warnings: allWarnings,
    repairs: allRepairs,
    info: [
      `Merged ${parsedLists.length} lists (${merged.stats.inputRows} input rows -> ${merged.stats.outputRows} unique lots; combined ${merged.stats.duplicatesCombined} overlapping entries).`,
    ],
  };
  persist();
  renderAll();
  setBanner('ok', `Merged into ${merged.stats.outputRows} unique lots (${merged.stats.duplicatesCombined} duplicates combined).`);
}

function handleSubtractOwned() {
  const ownedRaw = els.ownedInput.value.trim();
  if (!ownedRaw) {
    setBanner('error', 'Paste or upload an Owned Parts XML/CSV list first.');
    return;
  }

  let targetItems = state.items;
  const targetRaw = els.subtractTargetInput.value.trim();
  const repairs = [];
  const warnings = [];
  const errors = [];

  if (targetRaw) {
    const parsedTarget = parseAnyPartsInput(targetRaw, {
      customColorOverrides: state.customColorOverrides,
    });
    repairs.push(...parsedTarget.diagnostics.repairs);
    warnings.push(...parsedTarget.diagnostics.warnings);
    errors.push(...parsedTarget.diagnostics.errors);
    targetItems = parsedTarget.items;
  }

  if (targetItems.length === 0) {
    setBanner('error', errors[0] || 'Provide a target Wanted List above or import one first.');
    return;
  }

  const parsedOwned = parseAnyPartsInput(ownedRaw, {
    customColorOverrides: state.customColorOverrides,
  });
  repairs.push(...parsedOwned.diagnostics.repairs);
  warnings.push(...parsedOwned.diagnostics.warnings);
  if (parsedOwned.diagnostics.errors.length > 0) {
    setBanner('error', `Owned inventory error: ${parsedOwned.diagnostics.errors[0]}`);
    return;
  }

  const mode = els.subtractMode.value;
  const dropFulfilled = els.subtractDropFulfilled.checked;
  const res = subtractOwnedInventory(targetItems, parsedOwned.items, {
    mode,
    dropFulfilled,
  });

  state.items = res.items;
  state.diagnostics = {
    errors: [],
    warnings,
    repairs,
    info: [
      `Subtracted owned inventory across ${res.stats.lotsAffected} lots (${res.stats.piecesDeducted} pieces deducted; ${res.stats.fulfilledLots} lots fully satisfied; ${res.stats.unusedOwnedLots} owned lots were not needed by this MOC).`,
    ],
  };
  persist();
  renderAll();
  setBanner('ok', `Deducted ${res.stats.piecesDeducted} pieces across ${res.stats.lotsAffected} lots.`);
}

function wireDropZone(textarea, fileInput) {
  const loadFiles = async (files) => {
    if (!files || files.length === 0) return;
    const text = await files[0].text();
    textarea.value = text;
    setBanner('ok', `Loaded "${files[0].name}" locally in browser.`);
  };

  fileInput.addEventListener('change', () => loadFiles(fileInput.files));
  textarea.addEventListener('dragover', (e) => {
    e.preventDefault();
    textarea.classList.add('is-dragover');
  });
  textarea.addEventListener('dragleave', () => textarea.classList.remove('is-dragover'));
  textarea.addEventListener('drop', (e) => {
    e.preventDefault();
    textarea.classList.remove('is-dragover');
    loadFiles(e.dataTransfer?.files);
  });
}

function init() {
  els.statusBanner = $('statusBanner');
  els.diagnosticsPanel = $('diagnosticsPanel');
  els.colorOverrideBar = $('colorOverrideBar');
  els.kpiLots = $('kpiLots');
  els.kpiWanted = $('kpiWanted');
  els.kpiHave = $('kpiHave');
  els.kpiRemaining = $('kpiRemaining');
  els.kpiWarnings = $('kpiWarnings');
  els.partsTbody = $('partsTbody');
  els.emptyTableState = $('emptyTableState');
  els.tableWrap = $('tableWrap');
  els.xmlOutput = $('xmlOutput');
  els.snapshotsList = $('snapshotsList');

  els.primaryInput = $('primaryInput');
  els.primaryFile = $('primaryFile');
  els.mergeInputA = $('mergeInputA');
  els.mergeInputB = $('mergeInputB');
  els.mergeInputC = $('mergeInputC');
  els.mergeFileA = $('mergeFileA');
  els.mergeFileB = $('mergeFileB');
  els.mergeFileC = $('mergeFileC');
  els.mergeMatchCondition = $('mergeMatchCondition');

  els.subtractTargetInput = $('subtractTargetInput');
  els.subtractTargetFile = $('subtractTargetFile');
  els.ownedInput = $('ownedInput');
  els.ownedFile = $('ownedFile');
  els.subtractMode = $('subtractMode');
  els.subtractDropFulfilled = $('subtractDropFulfilled');

  const loaded = loadWorkspaceState();
  state.items = loaded.state.items;
  state.snapshots = loaded.state.snapshots;
  state.customColorOverrides = loaded.state.customColorOverrides;
  if (loaded.error) setBanner('warn', loaded.error);

  for (const btn of document.querySelectorAll('[data-mode-tab]')) {
    btn.addEventListener('click', () => switchMode(btn.dataset.modeTab));
  }

  wireDropZone(els.primaryInput, els.primaryFile);
  wireDropZone(els.mergeInputA, els.mergeFileA);
  wireDropZone(els.mergeInputB, els.mergeFileB);
  wireDropZone(els.mergeInputC, els.mergeFileC);
  wireDropZone(els.subtractTargetInput, els.subtractTargetFile);
  wireDropZone(els.ownedInput, els.ownedFile);

  $('btnRepairConvert').addEventListener('click', handleRepairConvert);
  $('btnLoadBrokenSample').addEventListener('click', () => {
    els.primaryInput.value = BROKEN_XML_SAMPLE;
    handleRepairConvert();
  });

  $('btnMergeLists').addEventListener('click', handleMergeLists);
  $('btnLoadMergeSamples').addEventListener('click', () => {
    els.mergeInputA.value = MERGE_LIST_A_SAMPLE;
    els.mergeInputB.value = MERGE_LIST_B_SAMPLE;
    els.mergeInputC.value = '';
    handleMergeLists();
  });

  $('btnSubtractOwned').addEventListener('click', handleSubtractOwned);
  $('btnLoadSubtractSample').addEventListener('click', () => {
    els.subtractTargetInput.value = MERGE_LIST_A_SAMPLE;
    els.ownedInput.value = OWNED_INVENTORY_SAMPLE;
    handleSubtractOwned();
  });

  $('searchParts').addEventListener('input', (e) => {
    state.filterQuery = e.target.value;
    renderTable();
  });

  for (const chip of document.querySelectorAll('[data-status-filter]')) {
    chip.addEventListener('click', () => {
      state.filterStatus = chip.dataset.statusFilter;
      for (const c of document.querySelectorAll('[data-status-filter]')) {
        c.classList.toggle('is-active', c === chip);
      }
      renderTable();
    });
  }

  $('btnAddPartRow').addEventListener('click', () => {
    const id = $('newPartId').value.trim();
    if (!id) {
      setBanner('warn', 'Enter a Part ID (e.g. 3001) to add a manual row.');
      return;
    }
    state.items.unshift({
      itemType: 'P',
      itemId: id,
      colorId: $('newPartColor').value.trim() || '0',
      minQty: Math.max(1, Math.floor(Number($('newPartQty').value) || 1)),
      qtyFilled: 0,
      condition: '',
      maxPrice: '',
      remarks: '',
      notify: '',
      unmappedColor: false,
      warnings: [],
    });
    $('newPartId').value = '';
    persist();
    renderAll();
  });

  $('excludeZeroToggle').addEventListener('change', (e) => {
    state.excludeZeroNeeded = e.target.checked;
    renderExportPreview();
  });

  $('btnCopyXml').addEventListener('click', async () => {
    if (!els.xmlOutput.value) return;
    try {
      await navigator.clipboard.writeText(els.xmlOutput.value);
      setBanner('ok', 'Copied BrickLink-valid XML to clipboard. Paste into BrickLink -> Upload -> Upload BrickLink XML format.');
    } catch {
      els.xmlOutput.select();
      document.execCommand('copy');
      setBanner('ok', 'Selected and copied BrickLink XML.');
    }
  });

  $('btnDownloadXml').addEventListener('click', () => {
    if (!els.xmlOutput.value) return;
    formatTextFileDownload('bricklink-wanted-list.xml', els.xmlOutput.value, 'application/xml;charset=utf-8');
  });

  $('btnDownloadBlCsv').addEventListener('click', () => {
    if (state.items.length === 0) return;
    formatTextFileDownload('bricklink-parts.csv', serializeBrickLinkCsv(state.items), 'text/csv;charset=utf-8');
  });

  $('btnDownloadRbCsv').addEventListener('click', () => {
    if (state.items.length === 0) return;
    formatTextFileDownload(
      'rebrickable-parts.csv',
      serializeRebrickableCsv(state.items, { customColorOverrides: state.customColorOverrides }),
      'text/csv;charset=utf-8'
    );
  });

  $('btnSaveSnapshot').addEventListener('click', () => {
    if (state.items.length === 0) {
      setBanner('warn', 'Import or add parts before saving a snapshot.');
      return;
    }
    const nameInput = $('snapshotName');
    const name = nameInput.value.trim() || `List ${new Date().toLocaleTimeString()}`;
    state.snapshots.unshift({
      name,
      savedAt: new Date().toISOString(),
      items: structuredClone(state.items),
    });
    nameInput.value = '';
    persist();
    renderSnapshots();
    setBanner('ok', `Saved "${name}" locally in this browser.`);
  });

  $('btnClearWorkbench').addEventListener('click', () => {
    state.items = [];
    state.diagnostics = { errors: [], warnings: [], repairs: [], unmappedColorIds: [], info: [] };
    persist();
    renderAll();
    setBanner('ok', 'Cleared active workbench rows.');
  });

  $('btnClearAllStorage').addEventListener('click', () => {
    state.items = [];
    state.snapshots = [];
    state.customColorOverrides = {};
    state.diagnostics = { errors: [], warnings: [], repairs: [], unmappedColorIds: [], info: [] };
    clearWorkspaceStorage();
    renderAll();
    setBanner('ok', 'All local browser data cleared.');
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  renderAll();
}

document.addEventListener('DOMContentLoaded', init);
