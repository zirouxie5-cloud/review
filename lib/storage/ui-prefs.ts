'use client';

/**
 * localStorage is strictly limited to tiny UI preferences (e.g. panel state).
 * Project data, assets, images, Agent outputs, and API keys MUST NEVER be stored here.
 */
const UI_PREFS_KEY = 'ai_design_review_ui_prefs_v1';

export interface UiPreferences {
  rightDrawerCollapsed?: boolean;
  defaultCanvasZoom?: number;
}

export function loadUiPreferences(): UiPreferences {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(UI_PREFS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as UiPreferences;
  } catch {
    return {};
  }
}

export function saveUiPreferences(patch: Partial<UiPreferences>): void {
  if (typeof window === 'undefined') return;
  try {
    const current = loadUiPreferences();
    window.localStorage.setItem(UI_PREFS_KEY, JSON.stringify({ ...current, ...patch }));
  } catch {
    // Ignore storage quota errors for non-essential UI prefs
  }
}
