/**
 * Runs in the page; serialized without module dependencies.
 * Finds one visible control and tags it with data-hero-draw-control so the caller can click or
 * fill it by selector. `kind: 'name'` matches a button/swatch/radio whose accessible name
 * (aria-label, title, value or text) equals `name`, ignoring case. `kind: 'range'` finds the
 * brush-size slider: the visible range input whose label (aria-label, title, id, name or a
 * <label>) mentions size, width, thickness, brush or stroke. A slider with no such hint is not
 * touched, even when it is the only one.
 */
export function markDrawControl(kind: 'name' | 'range', name: string): { status: 'ok' | 'not_found' | 'ambiguous'; count: number } {
  document.querySelectorAll('[data-hero-draw-control]').forEach(node => node.removeAttribute('data-hero-draw-control'));
  const isVisible = (el: Element): boolean => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility === 'visible' && style.display !== 'none';
  };
  const norm = (text: string | null | undefined): string => (text || '').replace(/\s+/g, ' ').trim().toLowerCase();

  let candidates: Element[];
  if (kind === 'name') {
    const target = norm(name);
    const selector = 'button, [role="button"], [role="radio"], [role="menuitem"], [role="option"], [role="tab"], '
      + 'input[type="radio"], input[type="checkbox"], input[type="button"], label, a[href]';
    candidates = Array.from(document.querySelectorAll(selector)).filter(el => {
      if (!isVisible(el)) return false;
      const names = [el.getAttribute('aria-label'), el.getAttribute('title'), el instanceof HTMLInputElement ? el.value : null, el.textContent];
      return names.some(value => norm(value) === target);
    });
  } else {
    // Only a slider that says it sets the size counts: the lone slider on a page may be opacity or zoom.
    const hint = /size|width|thick|brush|stroke|ukuran|tebal/i;
    const ranges = Array.from(document.querySelectorAll('input[type="range"]')).filter(isVisible);
    candidates = ranges.filter(el => {
      const labels = el instanceof HTMLInputElement && el.labels ? Array.from(el.labels).map(label => label.textContent) : [];
      return hint.test([el.getAttribute('aria-label'), el.getAttribute('title'), el.id, el.getAttribute('name'), ...labels].join(' '));
    });
  }

  // A label wrapped around its input matches twice; keep the innermost element.
  const leaves = candidates.filter(el => !candidates.some(other => other !== el && el.contains(other)));
  if (leaves.length === 0) return { status: 'not_found', count: 0 };
  if (leaves.length > 1) return { status: 'ambiguous', count: leaves.length };
  leaves[0]!.setAttribute('data-hero-draw-control', '1');
  return { status: 'ok', count: 1 };
}
