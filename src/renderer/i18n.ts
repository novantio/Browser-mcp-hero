import { LANGS, LANG_NAMES, normalizeLang, translate, type Lang, type MessageKey } from '../shared/i18n/index.js';

const STORAGE_KEY = 'hero.language';
let current: Lang = 'en';
const listeners: Array<() => void> = [];

export type { Lang, MessageKey };
export const getLang = (): Lang => current;
export function t(key: MessageKey, params?: Record<string, string | number>): string { return translate(current, key, params); }
/** Runs after the language changes so dynamic parts of the UI can redraw. */
export function onLanguageChange(listener: () => void): void { listeners.push(listener); }

function stored(): Lang | null {
  try { return normalizeLang(localStorage.getItem(STORAGE_KEY)); } catch { return null; }
}

/**
 * Picks the first-run language: a saved choice, else HERO_LANG / the OS locale reported by the main
 * process, else the browser locale, else English. Call once before the first render.
 */
export async function initLanguage(): Promise<void> {
  let hint: string | null = null;
  try { hint = (await window.browser.getLanguageHint?.()) ?? null; } catch { /* the hint is optional */ }
  current = stored() ?? normalizeLang(hint) ?? normalizeLang(navigator.language) ?? 'en';
  applyStatic();
  const select = document.getElementById('language-select') as HTMLSelectElement | null;
  if (select) {
    select.replaceChildren(...LANGS.map(lang => {
      const option = document.createElement('option');
      option.value = lang;
      option.textContent = LANG_NAMES[lang];
      return option;
    }));
    select.value = current;
    select.addEventListener('change', () => setLanguage(select.value as Lang));
  }
}

export function setLanguage(lang: Lang): void {
  current = lang;
  try { localStorage.setItem(STORAGE_KEY, lang); } catch { /* the choice is optional to remember */ }
  const select = document.getElementById('language-select') as HTMLSelectElement | null;
  if (select) select.value = lang;
  applyStatic();
  for (const listener of listeners) listener();
}

/** Fills every element marked with data-i18n* attributes from the current dictionary. */
export function applyStatic(): void {
  document.documentElement.lang = current;
  document.title = t('app.title');
  for (const el of document.querySelectorAll<HTMLElement>('[data-i18n]')) el.textContent = t(el.dataset.i18n as MessageKey);
  // Dictionary values are trusted static markup from our own source, never user input.
  for (const el of document.querySelectorAll<HTMLElement>('[data-i18n-html]')) el.innerHTML = t(el.dataset.i18nHtml as MessageKey);
  for (const [attribute, dataKey] of [['title', 'i18nTitle'], ['aria-label', 'i18nAria'], ['placeholder', 'i18nPlaceholder']] as const) {
    for (const el of document.querySelectorAll<HTMLElement>(`[data-i18n-${attribute === 'aria-label' ? 'aria' : attribute}]`)) {
      el.setAttribute(attribute, t(el.dataset[dataKey] as MessageKey));
    }
  }
}
