const STORAGE_KEY = 'brickparts_workbench_v1';

const DEFAULT_STATE = {
  items: [],
  snapshots: [],
  customColorOverrides: {},
};

export function loadWorkspaceState() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { state: { ...DEFAULT_STATE }, error: null };
    const parsed = JSON.parse(raw);
    return {
      state: {
        items: Array.isArray(parsed.items) ? parsed.items : [],
        snapshots: Array.isArray(parsed.snapshots) ? parsed.snapshots : [],
        customColorOverrides:
          parsed.customColorOverrides && typeof parsed.customColorOverrides === 'object'
            ? parsed.customColorOverrides
            : {},
      },
      error: null,
    };
  } catch (err) {
    return {
      state: { ...DEFAULT_STATE },
      error: `Could not read local workspace: ${err?.message || 'unknown error'}`,
    };
  }
}

export function saveWorkspaceState(state) {
  try {
    const payload = {
      items: state.items || [],
      snapshots: state.snapshots || [],
      customColorOverrides: state.customColorOverrides || {},
      updatedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    return { ok: true, error: null };
  } catch (err) {
    return {
      ok: false,
      error:
        err?.name === 'QuotaExceededError'
          ? 'Browser localStorage quota reached (~5 MB). Your current session and file exports still work, or delete older saved snapshots.'
          : `Could not save locally: ${err?.message || 'unknown error'}`,
    };
  }
}

export function clearWorkspaceStorage() {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: err?.message || 'Failed to clear storage' };
  }
}
