import { id, type MessageKey } from './id.js';
import { en } from './en.js';
import { zh } from './zh.js';

export type { MessageKey };
export type Lang = 'id' | 'en' | 'zh';

export const LANGS: readonly Lang[] = ['id', 'en', 'zh'];
/** Each language is shown in its own language so it can be found whatever the current UI language is. */
export const LANG_NAMES: Record<Lang, string> = { id: 'Bahasa Indonesia', en: 'English', zh: '中文' };

const DICTIONARIES: Record<Lang, Record<MessageKey, string>> = { id, en, zh };

/** Maps a locale tag such as "zh-CN", "id-ID" or "en-US" to a supported language, or null. */
export function normalizeLang(value: string | null | undefined): Lang | null {
  const tag = (value ?? '').toLowerCase();
  if (tag.startsWith('id') || tag === 'in') return 'id';
  if (tag.startsWith('zh')) return 'zh';
  if (tag.startsWith('en')) return 'en';
  return null;
}

/** Looks up a message and fills `{name}` placeholders. Falls back to English, then to the key itself. */
export function translate(lang: Lang, key: MessageKey, params?: Record<string, string | number>): string {
  let text = DICTIONARIES[lang][key] ?? DICTIONARIES.en[key] ?? key;
  if (params) text = text.replace(/\{(\w+)\}/g, (match, name: string) => (name in params ? String(params[name]) : match));
  return text;
}
