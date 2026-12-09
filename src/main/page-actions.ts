/** Runs in the page; serialized without module dependencies. Never returns field values. */
export function fillPageInput(target: string | { elementId?: number; selector?: string }, text: string, clear: boolean): string | null {
  let el: Element | null = null;
  if (typeof target === 'object' && target.elementId !== undefined) {
    let found = document.querySelector(`[data-hero-id="${target.elementId}"]`);
    if (!found) {
      const searchShadow = (root: Element | Document | ShadowRoot): Element | null => {
        try {
          const direct = root.querySelector(`[data-hero-id="${target.elementId}"]`);
          if (direct) return direct;
          for (const child of root.querySelectorAll('*')) {
            if (child.shadowRoot) {
              const res = searchShadow(child.shadowRoot);
              if (res) return res;
            }
          }
        } catch {}
        return null;
      };
      found = searchShadow(document.body);
    }
    if (!found) return 'ELEMENT_NOT_FOUND';
    el = found;
  } else {
    const selector = typeof target === 'string' ? target : (target.selector || '');
    let matches: NodeListOf<Element>;
    try { matches = document.querySelectorAll(selector); }
    catch { return 'INVALID_SELECTOR'; }
    if (!matches.length) return 'ELEMENT_NOT_FOUND';
    if (matches.length !== 1) return 'ELEMENT_AMBIGUOUS';
    el = matches[0]!;
  }
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return 'ELEMENT_NOT_EDITABLE';
  // Sliders and pickers take one whole value (no appending); the browser clamps or rounds it
  // to min/max/step, and a different final value is reported as INPUT_VALUE_REJECTED below.
  const wholeValueTypes = ['range', 'color', 'date', 'time', 'datetime-local', 'month', 'week'];
  if (el instanceof HTMLInputElement && !['text', 'search', 'email', 'password', 'tel', 'url', 'number', ...wholeValueTypes].includes(el.type))
    return 'ELEMENT_NOT_EDITABLE';
  if (el.matches(':disabled') || el.readOnly || el.closest('[inert], [aria-disabled="true"]')) return 'ELEMENT_NOT_INTERACTABLE';
  for (let parent: Element | null = el; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0') return 'ELEMENT_NOT_INTERACTABLE';
  }
  if (!el.getClientRects().length) return 'ELEMENT_NOT_INTERACTABLE';
  const preRect = el.getBoundingClientRect();
  const vh = window.innerHeight || document.documentElement.clientHeight;
  const vw = window.innerWidth || document.documentElement.clientWidth;
  if (!(preRect.width > 0 && preRect.height > 0 && preRect.top >= 0 && preRect.left >= 0 && preRect.bottom <= vh && preRect.right <= vw)) {
    el.scrollIntoView({ behavior: 'instant', block: 'nearest', inline: 'nearest' });
  }
  el.focus();
  if (document.activeElement !== el) return 'ELEMENT_NOT_INTERACTABLE';
  const value = el instanceof HTMLInputElement && wholeValueTypes.includes(el.type) ? text : (clear ? '' : el.value) + text;
  // Bypass an instance value tracker so controlled forms can detect the input event.
  const prototype = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: null }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  const current = el;
  if (!(current instanceof HTMLInputElement || current instanceof HTMLTextAreaElement)) return 'INPUT_VALUE_REJECTED';
  // The browser normalises some values it accepts (#FF8800 -> #ff8800, 30.0 -> 30, a date-time
  // loses ":00" seconds), so compare what it means, not the exact characters.
  let kept = current.value === value;
  if (current instanceof HTMLInputElement && wholeValueTypes.includes(current.type)) {
    if (current.type === 'range') kept = value.trim() !== '' && Number.isFinite(Number(value)) && Number(current.value) === Number(value);
    else if (current.type === 'color') kept = current.value.toLowerCase() === value.toLowerCase();
    else kept = value === '' ? current.value === '' : current.value !== '';
  }
  return kept ? null : 'INPUT_VALUE_REJECTED';
}

export function clickPageElement(target: { elementId?: number; selector?: string; text?: string }): string | null {
  let el: Element | null = null;

  if (target.elementId !== undefined) {
    let found = document.querySelector(`[data-hero-id="${target.elementId}"]`);
    if (!found) {
      const searchShadow = (root: Element | Document | ShadowRoot): Element | null => {
        try {
          const direct = root.querySelector(`[data-hero-id="${target.elementId}"]`);
          if (direct) return direct;
          for (const child of root.querySelectorAll('*')) {
            if (child.shadowRoot) {
              const res = searchShadow(child.shadowRoot);
              if (res) return res;
            }
          }
        } catch {}
        return null;
      };
      found = searchShadow(document.body);
    }
    if (!found) return 'ELEMENT_NOT_FOUND';
    el = found;
  } else if (target.selector) {
    let matches: NodeListOf<Element>;
    try { matches = document.querySelectorAll(target.selector); }
    catch { return 'INVALID_SELECTOR'; }
    if (!matches.length) return 'ELEMENT_NOT_FOUND';
    if (matches.length !== 1) return 'ELEMENT_AMBIGUOUS';
    el = matches[0]!;
  } else if (target.text) {
    const targetText = target.text.trim().replace(/\s+/g, ' ').toLowerCase();
    if (!targetText) return 'ELEMENT_NOT_FOUND';

    const isInteractive = (node: Element): boolean => {
      return node.matches('button, a[href], input[type="button"], input[type="submit"], input[type="reset"], [role="button"], summary, select, [tabindex]:not([tabindex="-1"])');
    };

    const all = Array.from(document.body ? document.body.querySelectorAll('*:not(script):not(style):not(noscript):not(template)') : []);
    const tier1: Element[] = [];
    const tier2: Element[] = [];
    const tier3: Element[] = [];
    const tier4: Element[] = [];

    for (const node of all) {
      let raw = '';
      if (node instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(node.type)) {
        raw = node.value || '';
      } else {
        raw = node.textContent || '';
      }
      if (!raw && node.hasAttribute('aria-label')) {
        raw = node.getAttribute('aria-label') || '';
      }
      const text = raw.trim().replace(/\s+/g, ' ').toLowerCase();
      if (!text) continue;

      const exact = text === targetText;
      const partial = !exact && text.includes(targetText);
      if (!exact && !partial) continue;

      const interactive = isInteractive(node);
      if (exact) {
        if (interactive) tier1.push(node);
        else tier2.push(node);
      } else {
        if (interactive) tier3.push(node);
        else tier4.push(node);
      }
    }

    const filterLeaves = (tier: Element[]): Element[] => {
      return tier.filter(c => !tier.some(other => other !== c && c.contains(other)));
    };

    for (const tier of [tier1, tier2, tier3, tier4]) {
      if (tier.length === 0) continue;
      const candidates = filterLeaves(tier);
      if (candidates.length === 1) {
        el = candidates[0]!;
        break;
      }
      if (candidates.length > 1) {
        return 'ELEMENT_AMBIGUOUS';
      }
    }

    if (!el) return 'ELEMENT_NOT_FOUND';
  } else {
    return 'ELEMENT_NOT_FOUND';
  }

  if (el.matches(':disabled') || (el as any).disabled || el.closest('[inert], [aria-disabled="true"], :disabled')) {
    return 'ELEMENT_NOT_INTERACTABLE';
  }

  if (getComputedStyle(el).pointerEvents === 'none') {
    return 'ELEMENT_NOT_INTERACTABLE';
  }

  for (let parent: Element | null = el; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0') {
      return 'ELEMENT_NOT_INTERACTABLE';
    }
  }

  if (!el.getClientRects().length) {
    return 'ELEMENT_NOT_INTERACTABLE';
  }

  const preRect = el.getBoundingClientRect();
  const vh = window.innerHeight || document.documentElement.clientHeight;
  const vw = window.innerWidth || document.documentElement.clientWidth;
  if (!(preRect.width > 0 && preRect.height > 0 && preRect.top >= 0 && preRect.left >= 0 && preRect.bottom <= vh && preRect.right <= vw)) {
    el.scrollIntoView({ behavior: 'instant', block: 'nearest', inline: 'nearest' });
  }

  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return 'ELEMENT_NOT_INTERACTABLE';
  }

  const isDocHidden = Boolean(document.hidden || window.innerWidth <= 0 || window.innerHeight <= 0);

  if (!isDocHidden) {
    const visibleLeft = Math.max(0, rect.left);
    const visibleRight = Math.min(window.innerWidth, rect.right);
    const visibleTop = Math.max(0, rect.top);
    const visibleBottom = Math.min(window.innerHeight, rect.bottom);
    if (visibleRight <= visibleLeft || visibleBottom <= visibleTop) {
      return 'ELEMENT_NOT_INTERACTABLE';
    }

    const cx = (visibleLeft + visibleRight) / 2;
    const cy = (visibleTop + visibleBottom) / 2;
    const topEl = document.elementFromPoint(cx, cy);
    if (!topEl || (topEl !== el && !el.contains(topEl))) {
      return 'ELEMENT_NOT_INTERACTABLE';
    }
  } else {
    // When running in background or hidden window, Chromium suspends compositor rendering
    // so elementFromPoint often returns null. If it returns an actual overlay, check occlusion;
    // otherwise do not block the click if element has valid non-zero geometry.
    const effectiveWidth = window.innerWidth || rect.width;
    const effectiveHeight = window.innerHeight || rect.height;
    const visibleLeft = Math.max(0, rect.left);
    const visibleRight = Math.min(effectiveWidth, rect.right);
    const visibleTop = Math.max(0, rect.top);
    const visibleBottom = Math.min(effectiveHeight, rect.bottom);
    if (visibleRight > visibleLeft && visibleBottom > visibleTop) {
      const cx = (visibleLeft + visibleRight) / 2;
      const cy = (visibleTop + visibleBottom) / 2;
      const topEl = document.elementFromPoint(cx, cy);
      if (topEl && topEl !== el && !el.contains(topEl)) {
        return 'ELEMENT_NOT_INTERACTABLE';
      }
    }
  }

  (window as any).__heroLastClickedEl = el;
  if (typeof (el as HTMLElement).click === 'function') {
    (el as HTMLElement).click();
  } else {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
  }

  return null;
}

export function selectPageOption(
  target: { elementId?: number; selector?: string },
  option: { value?: string; text?: string; index?: number }
): string | null {
  let selector = target.selector || '';
  if (target.elementId !== undefined) {
    selector = `[data-hero-id="${target.elementId}"]`;
  }
  let matches: NodeListOf<Element>;
  try { matches = document.querySelectorAll(selector); }
  catch { return 'INVALID_SELECTOR'; }
  if (!matches.length) return 'ELEMENT_NOT_FOUND';
  if (matches.length !== 1) return 'ELEMENT_AMBIGUOUS';
  const el = matches[0]!;
  if (!(el instanceof HTMLSelectElement)) return 'ELEMENT_NOT_EDITABLE';
  if (el.matches(':disabled') || el.closest('[inert], [aria-disabled="true"], :disabled')) return 'ELEMENT_NOT_INTERACTABLE';

  for (let parent: Element | null = el; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0') return 'ELEMENT_NOT_INTERACTABLE';
  }

  let matchedOption: HTMLOptionElement | null = null;
  let targetIndex = -1;

  if (option.index !== undefined && option.index >= 0 && option.index < el.options.length) {
    matchedOption = el.options[option.index]!;
    targetIndex = option.index;
  } else if (option.value !== undefined) {
    for (let i = 0; i < el.options.length; i++) {
      if (el.options[i]!.value === option.value) {
        matchedOption = el.options[i]!;
        targetIndex = i;
        break;
      }
    }
  } else if (option.text !== undefined) {
    const query = option.text.trim().toLowerCase();
    for (let i = 0; i < el.options.length; i++) {
      if ((el.options[i]!.text || el.options[i]!.textContent || '').trim().toLowerCase() === query) {
        matchedOption = el.options[i]!;
        targetIndex = i;
        break;
      }
    }
    if (!matchedOption) {
      for (let i = 0; i < el.options.length; i++) {
        if ((el.options[i]!.text || el.options[i]!.textContent || '').trim().toLowerCase().includes(query)) {
          matchedOption = el.options[i]!;
          targetIndex = i;
          break;
        }
      }
    }
  }

  if (!matchedOption || targetIndex === -1) return 'ELEMENT_NOT_FOUND';

  const preRect = el.getBoundingClientRect();
  const vh = window.innerHeight || document.documentElement.clientHeight;
  const vw = window.innerWidth || document.documentElement.clientWidth;
  if (!(preRect.width > 0 && preRect.height > 0 && preRect.top >= 0 && preRect.left >= 0 && preRect.bottom <= vh && preRect.right <= vw)) {
    el.scrollIntoView({ behavior: 'instant', block: 'nearest', inline: 'nearest' });
  }
  el.focus();
  el.selectedIndex = targetIndex;
  el.value = matchedOption.value;
  el.dispatchEvent(new InputEvent('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return null;
}

export function setCheckboxState(
  target: { elementId?: number; selector?: string },
  checked: boolean
): string | null {
  let selector = target.selector || '';
  if (target.elementId !== undefined) {
    selector = `[data-hero-id="${target.elementId}"]`;
  }
  let matches: NodeListOf<Element>;
  try { matches = document.querySelectorAll(selector); }
  catch { return 'INVALID_SELECTOR'; }
  if (!matches.length) return 'ELEMENT_NOT_FOUND';
  if (matches.length !== 1) return 'ELEMENT_AMBIGUOUS';
  const el = matches[0]!;
  if (!(el instanceof HTMLInputElement && ['checkbox', 'radio'].includes(el.type))) {
    return 'ELEMENT_NOT_EDITABLE';
  }
  if (el.matches(':disabled') || el.closest('[inert], [aria-disabled="true"], :disabled')) return 'ELEMENT_NOT_INTERACTABLE';

  for (let parent: Element | null = el; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0') return 'ELEMENT_NOT_INTERACTABLE';
  }

  const preRect = el.getBoundingClientRect();
  const vh = window.innerHeight || document.documentElement.clientHeight;
  const vw = window.innerWidth || document.documentElement.clientWidth;
  if (!(preRect.width > 0 && preRect.height > 0 && preRect.top >= 0 && preRect.left >= 0 && preRect.bottom <= vh && preRect.right <= vw)) {
    el.scrollIntoView({ behavior: 'instant', block: 'nearest', inline: 'nearest' });
  }
  el.focus();

  if (el.checked !== checked) {
    el.click();
    if (el.checked !== checked) {
      el.checked = checked;
      el.dispatchEvent(new InputEvent('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
  return null;
}

export function hoverPageElement(target: { elementId?: number; selector?: string; text?: string }): string | null {
  let el: Element | null = null;

  if (target.elementId !== undefined) {
    const found = document.querySelector(`[data-hero-id="${target.elementId}"]`);
    if (!found) return 'ELEMENT_NOT_FOUND';
    el = found;
  } else if (target.selector) {
    let matches: NodeListOf<Element>;
    try { matches = document.querySelectorAll(target.selector); }
    catch { return 'INVALID_SELECTOR'; }
    if (!matches.length) return 'ELEMENT_NOT_FOUND';
    if (matches.length !== 1) return 'ELEMENT_AMBIGUOUS';
    el = matches[0]!;
  } else if (target.text) {
    const targetText = target.text.trim().toLowerCase();
    const all = Array.from(document.body ? document.body.querySelectorAll('*:not(script):not(style)') : []);
    const match = all.find(node => (node.textContent || '').trim().toLowerCase().includes(targetText));
    if (!match) return 'ELEMENT_NOT_FOUND';
    el = match;
  } else {
    return 'ELEMENT_NOT_FOUND';
  }

  for (let parent: Element | null = el; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0') return 'ELEMENT_NOT_INTERACTABLE';
  }

  const preRect = el.getBoundingClientRect();
  const vh = window.innerHeight || document.documentElement.clientHeight;
  const vw = window.innerWidth || document.documentElement.clientWidth;
  if (!(preRect.width > 0 && preRect.height > 0 && preRect.top >= 0 && preRect.left >= 0 && preRect.bottom <= vh && preRect.right <= vw)) {
    el.scrollIntoView({ behavior: 'instant', block: 'nearest', inline: 'nearest' });
  }
  el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, cancelable: true, view: window }));
  el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true, view: window }));
  el.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, view: window }));
  return null;
}

