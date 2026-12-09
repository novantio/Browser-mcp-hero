import type { Point2D } from './svg-path-sampler';

/** A stroke counts as closed when it ends within `tolerance` px of where it began. */
export function isClosedStroke(stroke: Point2D[], tolerance: number): boolean {
  if (stroke.length < 4) return false;
  const first = stroke[0]!;
  const last = stroke[stroke.length - 1]!;
  return Math.hypot(first.x - last.x, first.y - last.y) <= tolerance;
}

/** Horizontal lines `step` px apart across one polygon (even-odd rule). */
function scanlines(poly: Point2D[], step: number): Point2D[][] {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of poly) { minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
  const lines: Point2D[][] = [];
  for (let y = minY + step / 2; y < maxY; y += step) {
    const xs: number[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
        xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
      }
    }
    xs.sort((m, n) => m - n);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = Math.round(xs[k]!);
      const x1 = Math.round(xs[k + 1]!);
      if (x1 > x0) lines.push([{ x: x0, y: Math.round(y) }, { x: x1, y: Math.round(y) }]);
    }
  }
  return lines;
}

/**
 * Horizontal hatch lines that fill the inside of every closed stroke (even-odd rule, each
 * outline on its own). The canvas has no fill tool, so a fill is drawn as many close lines.
 * The number of lines is capped at `maxStrokes`: if the first pass produces more, the spacing
 * grows and the fill is rebuilt, so one call stays within the MCP request time limit.
 */
export function hatchFill(strokes: Point2D[][], spacingPx = 4, maxStrokes = 300): Point2D[][] {
  const polygons = strokes.filter(stroke => isClosedStroke(stroke, Math.max(2, spacingPx)));
  if (polygons.length === 0) return [];

  const build = (step: number): Point2D[][] => polygons.flatMap(poly => scanlines(poly, step));
  let step = Math.max(1, spacingPx);
  let lines = build(step);
  for (let attempt = 0; attempt < 4 && lines.length > maxStrokes; attempt++) {
    step *= Math.max(1.1, lines.length / maxStrokes);
    lines = build(step);
  }
  if (lines.length > maxStrokes) {
    const every = Math.ceil(lines.length / maxStrokes);
    lines = lines.filter((_, index) => index % every === 0);
  }
  return lines;
}
