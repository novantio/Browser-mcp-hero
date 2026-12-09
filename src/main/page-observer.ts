/**
 * Runs inside the browser page; serialized without module dependencies.
 * Extracts an AI-friendly semantic snapshot of interactive elements with stable [1], [2] IDs.
 */
export interface ObserveFilterOptions {
  maxLength?: number;
  region?: { x: number; y: number; width: number; height: number };
  nearElementId?: number;
  nearSelector?: string;
  radius?: number;
  roles?: string[];
  tags?: string[];
  query?: string;
  maxElements?: number;
}

export function observePage(options: ObserveFilterOptions = {}): {
  url: string;
  title: string;
  loading: boolean;
  viewport: { width: number; height: number };
  scroll: { x: number; y: number };
  totalElements: number;
  overlays?: Array<{
    tag: string;
    name?: string;
    bounds?: { x: number; y: number; width: number; height: number };
    closeButton?: { elementId?: number; text?: string; selector?: string };
  }>;
  elements: Array<{
    id: number;
    tag: string;
    role: string;
    name: string;
    type?: string;
    value?: string;
    checked?: boolean;
    disabled?: boolean;
    required?: boolean;
    options?: string[];
    selected?: string;
    href?: string;
    context?: string;
    bounds?: { x: number; y: number; width: number; height: number };
  }>;
  text: string;
} {
  const url = window.location.href;
  const title = document.title || 'Tanpa judul';
  const loading = document.readyState !== 'complete';
  const viewport = {
    width: Math.round(window.innerWidth || document.documentElement?.clientWidth || 0),
    height: Math.round(window.innerHeight || document.documentElement?.clientHeight || 0),
  };
  const scroll = {
    x: Math.round(window.scrollX || window.pageXOffset || 0),
    y: Math.round(window.scrollY || window.pageYOffset || 0),
  };

  // Resolve nearElementId or nearSelector before clearing previous data-hero-id attributes
  let nearBox: { left: number; top: number; right: number; bottom: number } | null = null;
  if (options.nearElementId !== undefined) {
    try {
      const prevNear = document.querySelector(`[data-hero-id="${options.nearElementId}"]`);
      if (prevNear) {
        const r = prevNear.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          nearBox = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        }
      }
    } catch {}
  } else if (options.nearSelector) {
    try {
      const nearEl = document.querySelector(options.nearSelector);
      if (nearEl) {
        const r = nearEl.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          nearBox = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        }
      }
    } catch {}
  }

  // Clear previous hero element IDs across document and open shadow roots
  const clearHeroIds = (root: Element | Document | ShadowRoot) => {
    try {
      for (const old of root.querySelectorAll('[data-hero-id]')) {
        old.removeAttribute('data-hero-id');
      }
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) clearHeroIds(el.shadowRoot);
      }
    } catch {}
  };
  clearHeroIds(document);

  if (!document.body) {
    return {
      url,
      title,
      loading,
      viewport,
      scroll,
      totalElements: 0,
      elements: [],
      text: `URL: ${url}\nTitle: ${title}\nViewport: ${viewport.width}x${viewport.height} (scroll: ${scroll.x},${scroll.y})\n(Halaman kosong atau belum memuat body)`,
    };
  }

  const isVisible = (el: Element): boolean => {
    if (el.id === '__hero_virtual_cursor__' || el.hasAttribute('data-hero-virtual-cursor')) {
      return false;
    }
    if (el.matches('script, style, template, noscript, iframe, object, embed, meta, link, input[type="hidden"], [hidden], [aria-hidden="true"]')) {
      return false;
    }
    let current: Element | null = el;
    while (current) {
      const style = getComputedStyle(current);
      if (style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0') {
        return false;
      }
      if (current.parentElement) {
        current = current.parentElement;
      } else {
        const root = current.getRootNode();
        if (root && 'host' in root && (root as ShadowRoot).host) {
          current = (root as ShadowRoot).host;
        } else {
          break;
        }
      }
    }
    return Boolean(el.getClientRects().length);
  };

  const atomicControlSelector = [
    'button',
    'a[href]',
    'input',
    'select',
    'textarea',
    'canvas',
    'summary',
    '[onclick]',
    '[role="button"]',
    '[role="checkbox"]',
    '[role="radio"]',
    '[role="link"]',
    '[role="textbox"]',
    '[role="combobox"]',
    '[role="menuitem"]',
    '[role="option"]',
    '[role="tab"]',
    '[role="switch"]',
    '.tool',
    '[data-tool]',
    '[data-action]',
    '[data-cmd]',
    '[data-command]',
  ].join(',');

  const interactiveSelector = [
    atomicControlSelector,
    '[tabindex]:not([tabindex="-1"])',
    '[class*="btn"]:not([class*="group"]):not([class*="container"]):not([class*="bar"]):not([class*="toolbar"]):not([class*="wrapper"])',
    '[class*="button"]:not([class*="group"]):not([class*="container"]):not([class*="bar"]):not([class*="toolbar"]):not([class*="wrapper"])',
    '[class*="swatch"]:not([class*="group"]):not([class*="container"]):not([class*="bar"]):not([class*="palette"]):not([class*="picker"])',
  ].join(',');

  const seenCandidates = new Set<Element>();
  const collectCandidates = (root: Element | Document | ShadowRoot): Element[] => {
    const list: Element[] = [];
    try {
      for (const el of Array.from(root.querySelectorAll(interactiveSelector))) {
        if (!seenCandidates.has(el)) {
          seenCandidates.add(el);
          list.push(el);
        }
      }
      for (const el of Array.from(root.querySelectorAll('div, span, img, svg, li, i, label'))) {
        if (seenCandidates.has(el) || el.id === '__hero_virtual_cursor__' || el.hasAttribute('data-hero-virtual-cursor')) continue;
        const cls = typeof (el as HTMLElement).className === 'string' ? (el as HTMLElement).className.toLowerCase() : '';
        const isContainerClass = /\b(toolbar|tools|container|wrapper|group|list|bar|panel|header|footer|menu|nav|board|stage|app|main)\b/.test(cls);
        if (isContainerClass) continue;
        if (el.closest(atomicControlSelector)) continue;
        const hasInteractiveClass = /\b(tool|btn|button|swatch|color-swatch|suggestion|option|item|clickable|action|icon-btn)\b/.test(cls);
        const style = getComputedStyle(el);
        if (style.pointerEvents === 'none') continue;
        if (style.cursor !== 'pointer' && !hasInteractiveClass) continue;
        const parent = el.parentElement;
        const parentPointer = parent ? getComputedStyle(parent).cursor === 'pointer' : false;
        const tagLower = el.tagName.toLowerCase();
        const hasOwnIdentity = el.hasAttribute('title') || el.hasAttribute('aria-label') || el.hasAttribute('alt') || el.hasAttribute('onclick') || el.hasAttribute('data-tool') || el.hasAttribute('data-action');
        if (parentPointer && !hasOwnIdentity && (tagLower === 'span' || tagLower === 'svg' || tagLower === 'i' || (tagLower === 'img' && parent && parent.children.length <= 2) || (parent && parent.children.length <= 1))) {
          continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.width < 10 || rect.height < 10 || rect.width > 900 || rect.height > 400) continue;
        seenCandidates.add(el);
        list.push(el);
      }
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) {
          list.push(...collectCandidates(el.shadowRoot));
        }
      }
    } catch {}
    return list;
  };

  const rawCandidates = collectCandidates(document.body);

  // Filter visible and remove redundant outer containers when inner is also a candidate
  const visible = rawCandidates.filter(isVisible);
  const isAtomic = (el: Element): boolean => {
    const cls = typeof (el as HTMLElement).className === 'string' ? (el as HTMLElement).className.toLowerCase() : '';
    if (/\b(toolbar|tools|container|wrapper|group|list|bar|panel|menu|nav)\b/.test(cls)) return false;
    return el.matches(atomicControlSelector);
  };
  const semanticChildSelector = 'button, a[href], input, select, textarea, summary, [role="button"], [role="link"], [role="textbox"], [role="combobox"], [role="checkbox"], [role="radio"]';
  const filtered = visible.filter(el => {
    if (el.matches('select, canvas')) return true;
    const atomicAncestor = visible.find(other => other !== el && other.contains(el) && isAtomic(other));
    if (atomicAncestor && !el.matches(semanticChildSelector)) {
      return false;
    }
    if (isAtomic(el)) {
      const hasSemanticChild = visible.some(other => other !== el && el.contains(other) && (other.matches(semanticChildSelector) || isAtomic(other)));
      if (!hasSemanticChild) return true;
    }
    const hasInteractiveChild = visible.some(other => other !== el && el.contains(other));
    if (hasInteractiveChild) return false;
    return true;
  });

  const elements: Array<{
    id: number;
    tag: string;
    role: string;
    name: string;
    type?: string;
    value?: string;
    checked?: boolean;
    disabled?: boolean;
    required?: boolean;
    options?: string[];
    selected?: string;
    href?: string;
    context?: string;
    bounds?: { x: number; y: number; width: number; height: number };
  }> = [];

  const nodes: Element[] = [];
  let nextId = 1;
  const lines: string[] = [];
  const canvasRects = filtered
    .filter(el => el.tagName.toLowerCase() === 'canvas')
    .map(el => el.getBoundingClientRect());

  for (const el of filtered) {
    const id = nextId++;
    el.setAttribute('data-hero-id', String(id));

    const tag = el.tagName.toLowerCase();
    let role = el.getAttribute('role') || '';
    if (!role) {
      if (tag === 'button') role = 'button';
      else if (tag === 'a') role = 'link';
      else if (tag === 'select') role = 'combobox';
      else if (tag === 'textarea') role = 'textbox';
      else if (tag === 'canvas') role = 'canvas';
      else if (tag === 'input') {
        const inputType = (el as HTMLInputElement).type || 'text';
        if (['checkbox', 'radio'].includes(inputType)) role = inputType;
        else if (['button', 'submit', 'reset'].includes(inputType)) role = 'button';
        else if (inputType === 'range') role = 'slider';
        else role = 'textbox';
      } else if (['div', 'span', 'svg', 'img', 'li', 'i'].includes(tag)) {
        role = 'button';
      } else {
        role = tag;
      }
    }

    // Determine accessible name
    let name = '';
    if (el.getAttribute('aria-label')) {
      name = el.getAttribute('aria-label')!;
    } else if (el.getAttribute('aria-labelledby')) {
      const labelEl = document.getElementById(el.getAttribute('aria-labelledby')!);
      if (labelEl) name = (labelEl.textContent || '').trim();
    } else if (el instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(el.type)) {
      name = el.value || '';
    } else if (el.id) {
      const labelFor = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (labelFor) name = (labelFor.textContent || '').trim();
    }
    const isField = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
    if (!name && isField) {
      // <label>Kota <select>…</select></label>: use the label's own text, not the options.
      const wrapping = el.closest('label');
      if (wrapping) {
        name = Array.from(wrapping.childNodes)
          .filter(node => node !== el && !(node instanceof Element && node.matches('input, select, textarea')))
          .map(node => node.textContent || '').join(' ').trim();
      }
    }
    if (!name && isField) {
      name = (el as HTMLInputElement).placeholder || (el as HTMLInputElement).name || '';
    }
    if (!name && !(el instanceof HTMLSelectElement) && tag !== 'canvas') {
      name = (el.textContent || '').trim();
    }
    if (!name) {
      name = el.getAttribute('title')
        || el.getAttribute('data-tooltip')
        || el.getAttribute('data-title')
        || el.getAttribute('data-label')
        || el.getAttribute('data-name')
        || el.getAttribute('data-tool')
        || el.getAttribute('alt')
        || '';
    }
    if (!name && !isField) {
      const childLabeled = el.querySelector('img[alt], img[title], [title], [aria-label]');
      if (childLabeled) {
        name = childLabeled.getAttribute('alt')
          || childLabeled.getAttribute('title')
          || childLabeled.getAttribute('aria-label')
          || '';
      }
    }
    if (!name && !isField) {
      const imgEl = tag === 'img' ? el : el.querySelector('img[src]');
      let imgStem = '';
      if (imgEl) {
        const rawSrc = imgEl.getAttribute('src') || '';
        if (rawSrc && !rawSrc.startsWith('data:')) {
          const cleanPath = rawSrc.split('?')[0]?.split('#')[0] || '';
          const fileName = cleanPath.split('/').pop() || '';
          const stem = fileName.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').trim();
          if (stem && stem.length >= 2 && stem.length <= 50 && !/^[0-9a-f]{8,}$/i.test(stem)) {
            imgStem = stem;
          }
        }
      }
      const rawClass = typeof (el as HTMLElement).className === 'string' ? (el as HTMLElement).className.trim().replace(/\s+/g, ' ') : '';
      const isGenericClass = !rawClass || /^(tool|btn|button|item|option|suggestion|swatch|color|icon|active|selected|\s)+$/i.test(rawClass);
      if (el.id) {
        name = el.id;
      } else if (imgStem && isGenericClass) {
        name = imgStem;
      } else if (rawClass) {
        name = imgStem ? `${rawClass} (${imgStem})` : rawClass;
      } else if (imgStem) {
        name = imgStem;
      } else if (tag === 'canvas') {
        name = 'canvas';
      }
    }
    name = name.replace(/\s+/g, ' ').slice(0, 100);

    const rect = el.getBoundingClientRect();
    const bx = Math.round(rect.left);
    const by = Math.round(rect.top);
    const bw = Math.round(rect.width);
    const bh = Math.round(rect.height);

    const item: (typeof elements)[0] = {
      id,
      tag,
      role,
      name,
      bounds: { x: bx, y: by, width: bw, height: bh },
    };

    const outlineParts: string[] = [`[${id}]`, role];

    if (tag === 'canvas') {
      outlineParts.push(`(${bw}x${bh} @ ${bx},${by})`);
    } else if (el instanceof HTMLInputElement) {
      item.type = el.type || 'text';
      if (['checkbox', 'radio'].includes(el.type)) {
        item.checked = el.checked;
        outlineParts.push(el.checked ? '(checked)' : '(unchecked)');
      } else if (el.type === 'password') {
        item.value = el.value ? '••••••••' : '';
        outlineParts.push('(password)');
      } else if (!['button', 'submit', 'reset'].includes(el.type)) {
        item.value = el.value || '';
        outlineParts.push(`(value: "${el.value || ''}")`);
      }
      if (el.required) item.required = true;
      if (el.disabled) item.disabled = true;
    } else if (el instanceof HTMLTextAreaElement) {
      item.value = el.value || '';
      outlineParts.push(`(value: "${el.value || ''}")`);
      if (el.required) item.required = true;
      if (el.disabled) item.disabled = true;
    } else if (el instanceof HTMLSelectElement) {
      const opts = Array.from(el.options).map(o => (o.text || o.value).trim());
      item.options = opts.slice(0, 30);
      const selected = el.selectedOptions[0]?.text || el.value || '';
      item.selected = selected;
      outlineParts.push(opts.length <= 10
        ? `(selected: "${selected}", options: ${opts.map(o => `"${o}"`).join(', ')})`
        : `(selected: "${selected}", options: ${opts.length})`);
      if (el.disabled) item.disabled = true;
    } else if (el instanceof HTMLAnchorElement && el.href) {
      try {
        const parsed = new URL(el.href);
        item.href = parsed.pathname + parsed.search;
        outlineParts.push(`-> ${item.href}`);
      } catch {
        item.href = el.href;
      }
    }

    if (name) {
      outlineParts.splice(2, 0, `"${name}"`);
    }

    // When a canvas exists on the page, annotate controls overlapping or near the canvas
    // with their coordinates so agents drawing on the canvas avoid hitting nearby buttons/popups.
    if (tag !== 'canvas' && canvasRects.length > 0) {
      const nearCanvas = canvasRects.some(cr =>
        rect.right >= cr.left - 48 &&
        rect.left <= cr.right + 48 &&
        rect.bottom >= cr.top - 48 &&
        rect.top <= cr.bottom + 48
      );
      if (nearCanvas) {
        outlineParts.push(`(@ ${bx},${by} ${bw}x${bh})`);
      }
    }

    if (el.matches(':disabled') || el.closest('[disabled], [aria-disabled="true"]')) {
      item.disabled = true;
      outlineParts.push('[disabled]');
    }

    elements.push(item);
    nodes.push(el);
    lines.push(outlineParts.join(' '));
  }

  // Identical controls ("Add", "Delete", "Reply") are useless to an agent without the
  // row they belong to, so give each duplicate a short snippet of its surrounding text.
  const counts = new Map<string, number>();
  for (const item of elements) counts.set(item.role + '\u0000' + item.name, (counts.get(item.role + '\u0000' + item.name) || 0) + 1);
  elements.forEach((item, index) => {
    if ((counts.get(item.role + '\u0000' + item.name) || 0) < 2) return;
    for (let parent = nodes[index]!.parentElement, depth = 0; parent && parent !== document.body && depth < 5; parent = parent.parentElement, depth++) {
      const text = (parent.textContent || '').replace(/\s+/g, ' ').trim();
      if (text.length > item.name.length + 2) {
        const context = text.replace(item.name, '').replace(/\s+/g, ' ').trim().slice(0, 80);
        if (context && text.length <= 400) {
          item.context = context;
          lines[index] += ` (dekat: "${context}")`;
        }
        break;
      }
    }
  });

  // Detect active modals / popups / overlays and their close buttons
  const overlays: Array<{
    tag: string;
    name?: string;
    bounds?: { x: number; y: number; width: number; height: number };
    closeButton?: { elementId?: number; text?: string; selector?: string };
  }> = [];
  try {
    const overlayCandidates = Array.from(document.body.querySelectorAll(
      'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"], .modal, .popup, .dialog, [class*="modal"], [class*="popup"]'
    ));
    const seenOverlayEls = new Set<Element>();
    for (const ov of overlayCandidates) {
      if (seenOverlayEls.has(ov) || !isVisible(ov)) continue;
      if (ov.querySelector('canvas') && ov.contains(document.querySelector('main') || ov)) {
        // Skip app-shell wrappers that contain the main drawing canvas
        if (ov.tagName.toLowerCase() !== 'dialog' && ov.getAttribute('role') !== 'dialog' && ov.getAttribute('aria-modal') !== 'true') {
          continue;
        }
      }
      const r = ov.getBoundingClientRect();
      if (r.width < 40 || r.height < 30) continue;
      // Avoid duplicate parent/child modal wrappers
      if (Array.from(seenOverlayEls).some(prev => prev.contains(ov) || ov.contains(prev))) continue;
      seenOverlayEls.add(ov);

      const heading = ov.querySelector('h1, h2, h3, h4, [class*="title"], [class*="header"]');
      const rawName = ov.getAttribute('aria-label')
        || (heading ? heading.textContent : '')
        || (ov.textContent || '');
      const ovName = (rawName || '').replace(/\s+/g, ' ').trim().slice(0, 80) || undefined;

      // Find a close button inside the overlay
      let closeBtn: { elementId?: number; text?: string; selector?: string } | undefined;
      const btnCandidates = Array.from(ov.querySelectorAll('button, [role="button"], a, [onclick], [class*="close"], [aria-label]'));
      for (const b of btnCandidates) {
        if (!isVisible(b)) continue;
        const bText = (b.textContent || '').replace(/\s+/g, ' ').trim();
        const bLabel = (b.getAttribute('aria-label') || b.getAttribute('title') || '').trim();
        const bClass = typeof (b as HTMLElement).className === 'string' ? (b as HTMLElement).className : '';
        const isClose =
          /^(×|✕|✖|x|close|tutup|dismiss|cancel|batal|got it|ok|no thanks|later|skip)$/i.test(bText) ||
          /\b(close|tutup|dismiss|cancel)\b/i.test(bLabel) ||
          /\b(close|dismiss|btn-close|modal-close|popup-close)\b/i.test(bClass);
        if (isClose) {
          const hid = b.getAttribute('data-hero-id');
          const elementId = hid ? parseInt(hid, 10) : undefined;
          const selector = b.id ? `#${CSS.escape(b.id)}` : (elementId ? `[data-hero-id="${elementId}"]` : undefined);
          closeBtn = {
            ...(elementId ? { elementId } : {}),
            ...((bText || bLabel) ? { text: (bText || bLabel).slice(0, 40) } : {}),
            ...(selector ? { selector } : {}),
          };
          break;
        }
      }

      overlays.push({
        tag: ov.tagName.toLowerCase(),
        ...(ovName ? { name: ovName } : {}),
        bounds: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
        ...(closeBtn ? { closeButton: closeBtn } : {}),
      });
      if (overlays.length >= 5) break;
    }
  } catch {}

  const totalElements = elements.length;

  // Fallback for nearElementId if it matched a newly assigned ID in this pass
  if (!nearBox && options.nearElementId !== undefined) {
    const matched = elements.find(e => e.id === options.nearElementId);
    if (matched?.bounds) {
      nearBox = {
        left: matched.bounds.x,
        top: matched.bounds.y,
        right: matched.bounds.x + matched.bounds.width,
        bottom: matched.bounds.y + matched.bounds.height,
      };
    }
  }

  // Apply optional filters (region, nearBox, roles, tags, query, maxElements)
  const hasFilters = Boolean(
    options.region ||
    nearBox ||
    (options.roles && options.roles.length > 0) ||
    (options.tags && options.tags.length > 0) ||
    (options.query && options.query.trim()) ||
    options.maxElements !== undefined
  );

  let finalElements = elements;
  let finalLines = lines;
  let queryNote = '';

  if (hasFilters) {
    const roleSet = options.roles && options.roles.length > 0
      ? new Set(options.roles.map(r => r.toLowerCase().trim()))
      : null;
    const tagSet = options.tags && options.tags.length > 0
      ? new Set(options.tags.map(t => t.toLowerCase().trim()))
      : null;
    const qLower = options.query ? options.query.toLowerCase().trim() : '';
    const rad = options.radius ?? 150;

    const keptElements: typeof elements = [];
    const keptLines: string[] = [];
    // A query is matched in tiers so a descriptive phrase does not silently return nothing:
    // 3 = the whole phrase, 2 = every word, 1 = any word. Only the best tier found is kept.
    // Words are matched whole and only against what a person would read (name, context, link,
    // value), so "to" does not match every <button>. Short Latin words carry no meaning here.
    const qWords = qLower
      ? Array.from(new Set(qLower.split(/\s+/).filter(w => w.length >= 3 || /[^\x00-\x7f]/.test(w))))
      : [];
    const keptLevels: number[] = [];

    for (let i = 0; i < elements.length; i++) {
      const el = elements[i]!;
      const b = el.bounds;
      if (options.region && b) {
        const reg = options.region;
        const overlaps =
          b.x + b.width >= reg.x &&
          b.x <= reg.x + reg.width &&
          b.y + b.height >= reg.y &&
          b.y <= reg.y + reg.height;
        if (!overlaps) continue;
      }
      if (nearBox && b) {
        const overlapsNear =
          b.x + b.width >= nearBox.left - rad &&
          b.x <= nearBox.right + rad &&
          b.y + b.height >= nearBox.top - rad &&
          b.y <= nearBox.bottom + rad;
        if (!overlapsNear) continue;
      }
      if (roleSet && !roleSet.has(el.role.toLowerCase())) continue;
      if (tagSet && !tagSet.has(el.tag.toLowerCase())) continue;
      let level = 3;
      if (qLower) {
        const hay = `${el.name} ${el.role} ${el.tag} ${el.context || ''} ${el.href || ''} ${el.value || ''}`.toLowerCase();
        if (hay.includes(qLower)) level = 3;
        else if (qWords.length > 1) {
          const readable = `${el.name} ${el.context || ''} ${el.href || ''} ${el.value || ''}`.toLowerCase();
          const present = new Set(readable.split(/[^\p{L}\p{N}]+/u).filter(Boolean));
          if (qWords.every(w => present.has(w))) level = 2;
          else if (qWords.some(w => present.has(w))) level = 1;
          else continue;
        } else continue;
      }
      keptElements.push(el);
      keptLines.push(lines[i]!);
      keptLevels.push(level);
      // With a query the best tier is only known after the scan, so cap the count afterwards.
      if (!qLower && options.maxElements !== undefined && keptElements.length >= options.maxElements) {
        break;
      }
    }
    finalElements = keptElements;
    finalLines = keptLines;
    if (qLower && keptLevels.length > 0) {
      const best = Math.max(...keptLevels);
      const idx = keptLevels.map((lv, k) => (lv === best ? k : -1)).filter(k => k >= 0);
      const limit = options.maxElements !== undefined ? idx.slice(0, options.maxElements) : idx;
      finalElements = limit.map(k => keptElements[k]!);
      finalLines = limit.map(k => keptLines[k]!);
      if (best < 3) {
        queryNote = best === 2
          ? `No element contains the exact phrase "${options.query!.trim()}"; showing elements that contain every word.\n`
          : `No element contains the exact phrase "${options.query!.trim()}" or all of its words; showing elements that contain any word.\n`;
      }
    } else if (qLower) {
      queryNote = `No element matched query "${options.query!.trim()}" (${elements.length} interactive elements are on the page; try fewer or different words, or drop the query).\n`;
    }
  }

  const maxLen = Math.min(Math.max(options.maxLength ?? 30000, 1000), 100000);
  const overlayBanner = overlays.length > 0
    ? `Active Overlays/Modals (${overlays.length}): ` + overlays.map(o => {
        const closeHint = o.closeButton
          ? ` [close: ${o.closeButton.elementId ? `[${o.closeButton.elementId}]` : (o.closeButton.selector || '')}${o.closeButton.text ? ` "${o.closeButton.text}"` : ''}]`
          : '';
        return `<${o.tag}>${o.name ? ` "${o.name}"` : ''}${closeHint}`;
      }).join('; ') + '\n'
    : '';
  const countLabel = hasFilters ? `${finalElements.length} of ${totalElements}` : `${totalElements}`;
  const header = `URL: ${url}\nTitle: ${title}\nStatus: ${loading ? 'Loading...' : 'Ready'}\nViewport: ${viewport.width}x${viewport.height} (scroll: ${scroll.x},${scroll.y})\n${overlayBanner}${queryNote}Interactive elements (${countLabel}):\n`;
  const body = finalLines.join('\n');
  const text = (header + body).slice(0, maxLen);

  return {
    url,
    title,
    loading,
    viewport,
    scroll,
    totalElements,
    ...(overlays.length > 0 ? { overlays } : {}),
    elements: finalElements,
    text,
  };
}
