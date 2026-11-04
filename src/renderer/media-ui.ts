import type { BrowserState } from '../shared/types.js';
import { app, command } from './app-state.js';
import { element, showToast } from './dom.js';
import { t, type MessageKey } from './i18n.js';

type Mode = 'full' | 'no-video' | 'lite';
const ORDER: Mode[] = ['full', 'no-video', 'lite'];
const LABEL: Record<Mode, MessageKey> = { full: 'media.full', 'no-video': 'media.noVideo', lite: 'media.lite' };
const TOAST: Record<Mode, MessageKey> = { full: 'media.toastFull', 'no-video': 'media.toastNoVideo', lite: 'media.toastLite' };

/** Toolbar switch cycling full -> no video -> no images & video. */
export function renderMediaMode(state: BrowserState): void {
  const mode: Mode = state.mediaMode ?? 'full';
  const button = element('toggle-media');
  button.classList.toggle('active', mode !== 'full');
  button.setAttribute('aria-pressed', String(mode !== 'full'));
  element('toggle-media-label').textContent = t(LABEL[mode]);
}

export function toggleMediaMode(): void {
  const current: Mode = app.current?.mediaMode ?? 'full';
  const next = ORDER[(ORDER.indexOf(current) + 1) % ORDER.length]!;
  void command({ action: 'set-media-mode', mode: next }).then(ok => { if (ok) showToast(t(TOAST[next])); });
}

export function setupMediaToggle(): void {
  element('toggle-media').addEventListener('click', toggleMediaMode);
}
