export interface Point2D {
  x: number;
  y: number;
}

export interface DrawShapeInput {
  type: 'cubic' | 'quadratic' | 'line' | 'circle' | 'ellipse' | 'rect' | 'polygon';
  points?: Point2D[];
  p0?: Point2D;
  p1?: Point2D;
  p2?: Point2D;
  p3?: Point2D;
  cx?: number;
  cy?: number;
  r?: number;
  rx?: number;
  ry?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  closed?: boolean;
}

export interface SampleOptions {
  sampleDistancePx?: number;
  scale?: number;
  offsetX?: number;
  offsetY?: number;
}

function sampleCubicBezier(p0: Point2D, p1: Point2D, p2: Point2D, p3: Point2D, stepPx: number): Point2D[] {
  const approxLen =
    Math.hypot(p1.x - p0.x, p1.y - p0.y) +
    Math.hypot(p2.x - p1.x, p2.y - p1.y) +
    Math.hypot(p3.x - p2.x, p3.y - p2.y);
  const steps = Math.min(Math.max(Math.ceil(approxLen / Math.max(stepPx, 1)), 4), 120);
  const pts: Point2D[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const x =
      mt * mt * mt * p0.x +
      3 * mt * mt * t * p1.x +
      3 * mt * t * t * p2.x +
      t * t * t * p3.x;
    const y =
      mt * mt * mt * p0.y +
      3 * mt * mt * t * p1.y +
      3 * mt * t * t * p2.y +
      t * t * t * p3.y;
    pts.push({ x, y });
  }
  return pts;
}

function sampleQuadraticBezier(p0: Point2D, p1: Point2D, p2: Point2D, stepPx: number): Point2D[] {
  const approxLen = Math.hypot(p1.x - p0.x, p1.y - p0.y) + Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const steps = Math.min(Math.max(Math.ceil(approxLen / Math.max(stepPx, 1)), 4), 100);
  const pts: Point2D[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const x = mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x;
    const y = mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y;
    pts.push({ x, y });
  }
  return pts;
}

function sampleLine(p0: Point2D, p1: Point2D, stepPx: number): Point2D[] {
  const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const steps = Math.min(Math.max(Math.ceil(dist / Math.max(stepPx * 2, 2)), 1), 80);
  const pts: Point2D[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    pts.push({
      x: p0.x + (p1.x - p0.x) * t,
      y: p0.y + (p1.y - p0.y) * t,
    });
  }
  return pts;
}

function sampleArc(
  p0: Point2D,
  rxIn: number,
  ryIn: number,
  xAxisRotationDeg: number,
  largeArcFlag: number,
  sweepFlag: number,
  p1: Point2D,
  stepPx: number
): Point2D[] {
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0 || (p0.x === p1.x && p0.y === p1.y)) {
    return sampleLine(p0, p1, stepPx);
  }
  const phi = (xAxisRotationDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const dx2 = (p0.x - p1.x) / 2;
  const dy2 = (p0.y - p1.y) / 2;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const sqrtL = Math.sqrt(lambda);
    rx *= sqrtL;
    ry *= sqrtL;
  }

  const rxSq = rx * rx;
  const rySq = ry * ry;
  const x1pSq = x1p * x1p;
  const y1pSq = y1p * y1p;

  const radicand = Math.max(0, (rxSq * rySq - rxSq * y1pSq - rySq * x1pSq) / (rxSq * y1pSq + rySq * x1pSq));
  const coef = (largeArcFlag === sweepFlag ? -1 : 1) * Math.sqrt(radicand);
  const cxp = coef * ((rx * y1p) / ry);
  const cyp = coef * (-(ry * x1p) / rx);

  const cx = cosPhi * cxp - sinPhi * cyp + (p0.x + p1.x) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (p0.y + p1.y) / 2;

  const angle = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    const cos = Math.min(1, Math.max(-1, len === 0 ? 1 : dot / len));
    const sign = ux * vy - uy * vx < 0 ? -1 : 1;
    return sign * Math.acos(cos);
  };

  const theta1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dTheta = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweepFlag && dTheta > 0) dTheta -= 2 * Math.PI;
  else if (sweepFlag && dTheta < 0) dTheta += 2 * Math.PI;

  const approxArcLen = Math.abs(dTheta) * Math.max(rx, ry);
  const steps = Math.min(Math.max(Math.ceil(approxArcLen / Math.max(stepPx, 1)), 6), 120);
  const pts: Point2D[] = [];
  for (let i = 1; i <= steps; i++) {
    const theta = theta1 + (dTheta * i) / steps;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    pts.push({
      x: cosPhi * rx * cosT - sinPhi * ry * sinT + cx,
      y: sinPhi * rx * cosT + cosPhi * ry * sinT + cy,
    });
  }
  return pts;
}

/**
 * Parses an SVG `d` path string (supporting M/m, L/l, H/h, V/v, C/c, S/s, Q/q, T/t, A/a, Z/z)
 * into an array of discrete polyline strokes.
 */
export function parseSvgPathToStrokes(d: string, stepPx = 6): Point2D[][] {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens || tokens.length === 0) return [];

  const strokes: Point2D[][] = [];
  let currentStroke: Point2D[] = [];
  let cur: Point2D = { x: 0, y: 0 };
  let startPt: Point2D = { x: 0, y: 0 };
  let lastCubicCtrl: Point2D | null = null;
  let lastQuadCtrl: Point2D | null = null;
  let cmd = '';
  let i = 0;

  const nextNum = (): number => {
    const val = Number(tokens[i++]);
    return Number.isFinite(val) ? val : 0;
  };
  const hasMoreNums = (): boolean => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]!);

  const pushStrokeIfNonEmpty = () => {
    if (currentStroke.length > 0) {
      strokes.push(currentStroke);
      currentStroke = [];
    }
  };

  while (i < tokens.length) {
    const token = tokens[i]!;
    if (/^[a-zA-Z]$/.test(token)) {
      cmd = token;
      i++;
    } else if (!cmd) {
      break;
    }

    const isRel = cmd === cmd.toLowerCase();
    const upper = cmd.toUpperCase();

    if (upper === 'Z') {
      if (currentStroke.length > 0 && (cur.x !== startPt.x || cur.y !== startPt.y)) {
        currentStroke.push(...sampleLine(cur, startPt, stepPx));
      }
      cur = { ...startPt };
      lastCubicCtrl = null;
      lastQuadCtrl = null;
      continue;
    }

    if (upper === 'M') {
      pushStrokeIfNonEmpty();
      const x = nextNum() + (isRel ? cur.x : 0);
      const y = nextNum() + (isRel ? cur.y : 0);
      cur = { x, y };
      startPt = { x, y };
      currentStroke = [{ x, y }];
      lastCubicCtrl = null;
      lastQuadCtrl = null;
      while (hasMoreNums()) {
        const lx = nextNum() + (isRel ? cur.x : 0);
        const ly = nextNum() + (isRel ? cur.y : 0);
        const nextPt = { x: lx, y: ly };
        currentStroke.push(...sampleLine(cur, nextPt, stepPx));
        cur = nextPt;
      }
      continue;
    }

    if (currentStroke.length === 0) {
      currentStroke = [{ ...cur }];
    }

    if (upper === 'L') {
      do {
        const x = nextNum() + (isRel ? cur.x : 0);
        const y = nextNum() + (isRel ? cur.y : 0);
        const nextPt = { x, y };
        currentStroke.push(...sampleLine(cur, nextPt, stepPx));
        cur = nextPt;
      } while (hasMoreNums());
      lastCubicCtrl = null;
      lastQuadCtrl = null;
    } else if (upper === 'H') {
      do {
        const x = nextNum() + (isRel ? cur.x : 0);
        const nextPt = { x, y: cur.y };
        currentStroke.push(...sampleLine(cur, nextPt, stepPx));
        cur = nextPt;
      } while (hasMoreNums());
      lastCubicCtrl = null;
      lastQuadCtrl = null;
    } else if (upper === 'V') {
      do {
        const y = nextNum() + (isRel ? cur.y : 0);
        const nextPt = { x: cur.x, y };
        currentStroke.push(...sampleLine(cur, nextPt, stepPx));
        cur = nextPt;
      } while (hasMoreNums());
      lastCubicCtrl = null;
      lastQuadCtrl = null;
    } else if (upper === 'C') {
      do {
        const x1 = nextNum() + (isRel ? cur.x : 0);
        const y1 = nextNum() + (isRel ? cur.y : 0);
        const x2 = nextNum() + (isRel ? cur.x : 0);
        const y2 = nextNum() + (isRel ? cur.y : 0);
        const x = nextNum() + (isRel ? cur.x : 0);
        const y = nextNum() + (isRel ? cur.y : 0);
        const p1 = { x: x1, y: y1 };
        const p2 = { x: x2, y: y2 };
        const p3 = { x, y };
        currentStroke.push(...sampleCubicBezier(cur, p1, p2, p3, stepPx));
        lastCubicCtrl = p2;
        lastQuadCtrl = null;
        cur = p3;
      } while (hasMoreNums());
    } else if (upper === 'S') {
      do {
        const p1: Point2D = lastCubicCtrl
          ? { x: 2 * cur.x - lastCubicCtrl.x, y: 2 * cur.y - lastCubicCtrl.y }
          : { ...cur };
        const x2 = nextNum() + (isRel ? cur.x : 0);
        const y2 = nextNum() + (isRel ? cur.y : 0);
        const x = nextNum() + (isRel ? cur.x : 0);
        const y = nextNum() + (isRel ? cur.y : 0);
        const p2 = { x: x2, y: y2 };
        const p3 = { x, y };
        currentStroke.push(...sampleCubicBezier(cur, p1, p2, p3, stepPx));
        lastCubicCtrl = p2;
        lastQuadCtrl = null;
        cur = p3;
      } while (hasMoreNums());
    } else if (upper === 'Q') {
      do {
        const x1 = nextNum() + (isRel ? cur.x : 0);
        const y1 = nextNum() + (isRel ? cur.y : 0);
        const x = nextNum() + (isRel ? cur.x : 0);
        const y = nextNum() + (isRel ? cur.y : 0);
        const p1 = { x: x1, y: y1 };
        const p2 = { x, y };
        currentStroke.push(...sampleQuadraticBezier(cur, p1, p2, stepPx));
        lastQuadCtrl = p1;
        lastCubicCtrl = null;
        cur = p2;
      } while (hasMoreNums());
    } else if (upper === 'T') {
      do {
        const p1: Point2D = lastQuadCtrl
          ? { x: 2 * cur.x - lastQuadCtrl.x, y: 2 * cur.y - lastQuadCtrl.y }
          : { ...cur };
        const x = nextNum() + (isRel ? cur.x : 0);
        const y = nextNum() + (isRel ? cur.y : 0);
        const p2 = { x, y };
        currentStroke.push(...sampleQuadraticBezier(cur, p1, p2, stepPx));
        lastQuadCtrl = p1;
        lastCubicCtrl = null;
        cur = p2;
      } while (hasMoreNums());
    } else if (upper === 'A') {
      do {
        const rx = nextNum();
        const ry = nextNum();
        const xAxisRotation = nextNum();
        const largeArcFlag = nextNum();
        const sweepFlag = nextNum();
        const x = nextNum() + (isRel ? cur.x : 0);
        const y = nextNum() + (isRel ? cur.y : 0);
        const nextPt = { x, y };
        currentStroke.push(...sampleArc(cur, rx, ry, xAxisRotation, largeArcFlag, sweepFlag, nextPt, stepPx));
        cur = nextPt;
      } while (hasMoreNums());
      lastCubicCtrl = null;
      lastQuadCtrl = null;
    } else {
      break;
    }
  }

  pushStrokeIfNonEmpty();
  return strokes;
}

export function sampleGeometricShape(shape: DrawShapeInput, stepPx = 6): Point2D[] {
  if (shape.type === 'circle' || shape.type === 'ellipse') {
    const cx = shape.cx ?? shape.x ?? 0;
    const cy = shape.cy ?? shape.y ?? 0;
    const rx = shape.type === 'circle' ? (shape.r ?? shape.rx ?? 20) : (shape.rx ?? shape.r ?? 20);
    const ry = shape.type === 'circle' ? (shape.r ?? shape.ry ?? 20) : (shape.ry ?? shape.r ?? 20);
    const perim = 2 * Math.PI * Math.max(rx, ry);
    const steps = Math.min(Math.max(Math.ceil(perim / Math.max(stepPx, 1)), 12), 180);
    const pts: Point2D[] = [];
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      pts.push({
        x: cx + rx * Math.cos(a),
        y: cy + ry * Math.sin(a),
      });
    }
    return pts;
  }

  if (shape.type === 'rect') {
    const x = shape.x ?? 0;
    const y = shape.y ?? 0;
    const w = shape.width ?? 40;
    const h = shape.height ?? 40;
    const c0 = { x, y };
    const c1 = { x: x + w, y };
    const c2 = { x: x + w, y: y + h };
    const c3 = { x, y: y + h };
    return [
      c0,
      ...sampleLine(c0, c1, stepPx),
      ...sampleLine(c1, c2, stepPx),
      ...sampleLine(c2, c3, stepPx),
      ...sampleLine(c3, c0, stepPx),
    ];
  }

  const pts =
    shape.points && shape.points.length > 0
      ? shape.points
      : [shape.p0, shape.p1, shape.p2, shape.p3].filter((p): p is Point2D => Boolean(p));
  if (pts.length === 0) return [];
  if (pts.length === 1) return [pts[0]!];

  if (shape.type === 'cubic' && pts.length >= 4) {
    const out: Point2D[] = [pts[0]!];
    for (let i = 0; i + 3 < pts.length; i += 3) {
      out.push(...sampleCubicBezier(pts[i]!, pts[i + 1]!, pts[i + 2]!, pts[i + 3]!, stepPx));
    }
    if (shape.closed && out.length > 1) {
      out.push(...sampleLine(out[out.length - 1]!, out[0]!, stepPx));
    }
    return out;
  }

  if (shape.type === 'quadratic' && pts.length >= 3) {
    const out: Point2D[] = [pts[0]!];
    for (let i = 0; i + 2 < pts.length; i += 2) {
      out.push(...sampleQuadraticBezier(pts[i]!, pts[i + 1]!, pts[i + 2]!, stepPx));
    }
    if (shape.closed && out.length > 1) {
      out.push(...sampleLine(out[out.length - 1]!, out[0]!, stepPx));
    }
    return out;
  }

  const out: Point2D[] = [pts[0]!];
  for (let i = 0; i + 1 < pts.length; i++) {
    out.push(...sampleLine(pts[i]!, pts[i + 1]!, stepPx));
  }
  if ((shape.type === 'polygon' || shape.closed) && out.length > 1) {
    out.push(...sampleLine(out[out.length - 1]!, out[0]!, stepPx));
  }
  return out;
}

export function buildSampledStrokes(
  input: {
    svgPath?: string;
    svgPaths?: string[];
    shapes?: DrawShapeInput[];
  },
  options: SampleOptions = {}
): Point2D[][] {
  const stepPx = Math.min(Math.max(options.sampleDistancePx ?? 6, 1), 100);
  const scale = options.scale ?? 1;
  const offX = options.offsetX ?? 0;
  const offY = options.offsetY ?? 0;

  const rawStrokes: Point2D[][] = [];
  if (input.svgPath) {
    rawStrokes.push(...parseSvgPathToStrokes(input.svgPath, stepPx));
  }
  if (Array.isArray(input.svgPaths)) {
    for (const d of input.svgPaths) {
      rawStrokes.push(...parseSvgPathToStrokes(d, stepPx));
    }
  }
  if (Array.isArray(input.shapes)) {
    for (const s of input.shapes) {
      const stroke = sampleGeometricShape(s, stepPx);
      if (stroke.length > 0) rawStrokes.push(stroke);
    }
  }

  return rawStrokes
    .slice(0, 100)
    .map(stroke => {
      const transformed = stroke.map(pt => ({
        x: Math.round(pt.x * scale + offX),
        y: Math.round(pt.y * scale + offY),
      }));
      if (transformed.length <= 500) return transformed;
      const downsampled: Point2D[] = [];
      for (let i = 0; i < 500; i++) {
        const idx = Math.min(transformed.length - 1, Math.round((i / 499) * (transformed.length - 1)));
        downsampled.push(transformed[idx]!);
      }
      return downsampled;
    })
    .filter(s => s.length > 0);
}
