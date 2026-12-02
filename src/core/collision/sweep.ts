// 精确连续扫掠碰撞查询（无小步采样）：
// 一次移动 = 角色中心沿有理线段 C(t)=from+t*(to-from), t∈[0,1] 连续前进；
// 方形角色半边长 h=1/4（轴对齐）。把每个实心矩形按 h 膨胀为 Minkowski 盒 Q，
// 则“角色与实心区域内部重叠”等价于“中心进入 Q 的严格内部”。
//
// 对每个候选形状做两轴有理 slab 求交，得到中心位于 Q 严格内部的开时间区间；
// 取其进入端作为首接触时刻 t*，停在 C(t*)（身体恰好贴住实心边界、内部不重叠）。
// 起始即贴边且向外/沿边移动时，严格内部区间不覆盖 (0,1] 的前进方向，返回不阻挡；
// 起始已在内部则 t*=0（出生/位置无效，由上层暂停，不瞬移）。
// 超长线段（高速拖动/端点在墙后）同样一次求交，1 格薄墙不可能被采样漏掉。

import {
  Rat,
  type RatRect,
  type RatVec,
  cellWorldRect,
  rectsIntersectClosed,
  vLerp,
  rvFlat,
} from './rat';
import type { BakedRect, CellSource, CollisionBake } from './bake';
import { parseCellKey } from '../coords';

export type ContactFace = 'x-' | 'x+' | 'y-' | 'y+';

export interface BlockingCell {
  key: string;
  x: number;
  y: number;
  sources: CellSource[];
  /** 该格矩形上距停止中心最近的点（实际接触点，有理）。 */
  contactPoint: RatVec;
}

export interface ContactSummary {
  /** 首接触（停止）时刻，有理。 */
  t: Rat;
  /** 停止时角色中心。 */
  center: RatVec;
  /** 本次最早接触涉及的面（同一形状双轴同时命中=角点接触）。 */
  faces: ContactFace[];
  /** 单个形状双轴同时接触，或多个形状在同一 t 接触（角点/多格同时）。 */
  corner: boolean;
  /** 同一最早时刻命中的候选形状数。 */
  simultaneousShapes: number;
  /** 精确阻挡格（由停止构型下与身体闭矩形相交的实心格解析得到，两路一致）。 */
  blockingCells: BlockingCell[];
}

export interface CandidateInfo {
  shapeId: string;
  kind: 'cell' | 'merged';
  rect: RatRect;
  sourceLayers: string[];
  cellKeys: string[];
}

export interface CheckInfo {
  shapeId: string;
  contact: boolean;
  /** 该形状的严格内部时间区间（日志/自检用，有理文本）。 */
  interiorRange: string | null;
  tc: string | null;
  faces: ContactFace[];
}

export interface SweepStats {
  /** 空间索引取出的候选形状数。 */
  candidateCount: number;
  /** 实际做 slab 求交的形状数（当前实现每个候选都检查）。 */
  checkedCount: number;
  /** 命中形状数（含同一时刻并列）。 */
  hitShapeCount: number;
  /** 空间索引/枚举方式说明。 */
  indexInfo: string;
}

export interface SweepResult {
  strategy: 'cells' | 'merged';
  from: RatVec;
  to: RatVec;
  /** 实际停止中心（未阻挡时等于 to）。 */
  stop: RatVec;
  /** 停止时刻 t*；未阻挡为 1。 */
  travelT: Rat;
  blocked: boolean;
  contact: ContactSummary | null;
  candidates: CandidateInfo[];
  checks: CheckInfo[];
  stats: SweepStats;
}

interface SweepShape {
  id: string;
  kind: 'cell' | 'merged';
  /** 原始实心矩形（未膨胀）。 */
  rect: RatRect;
  sources: CellSource[];
  cellKeys: string[];
}

interface ShapeHit {
  shape: SweepShape;
  tc: Rat;
  faces: ContactFace[];
  insideAtStart: boolean;
}

const ZERO = Rat.ZERO;
const ONE = Rat.ONE;

/** 单轴时间区间结果：区间(开) / 'any'=坐标恒定且严格在盒内（全程满足）/ 'none'=恒定在边界或外部（永不可能）。 */
type AxisTime = { lo: Rat; hi: Rat } | 'any' | 'none';

function axisStrictTime(a: Rat, q0: Rat, q1: Rat, d: Rat): AxisTime {
  if (d.eq(ZERO)) {
    return a.gt(q0) && a.lt(q1) ? 'any' : 'none';
  }
  const tCross0 = q0.sub(a).div(d);
  const tCross1 = q1.sub(a).div(d);
  return tCross0.lt(tCross1) ? { lo: tCross0, hi: tCross1 } : { lo: tCross1, hi: tCross0 };
}

/** 求单个实心形状对本次移动的首接触；不造成内部重叠时返回 null。 */
function contactForShape(shape: SweepShape, from: RatVec, to: RatVec, h: Rat): ShapeHit | null {
  const r = shape.rect;
  const q: RatRect = {
    x0: r.x0.sub(h),
    y0: r.y0.sub(h),
    x1: r.x1.add(h),
    y1: r.y1.add(h),
  };
  const d = { x: to.x.sub(from.x), y: to.y.sub(from.y) };

  if (d.x.eq(ZERO) && d.y.eq(ZERO)) {
    if (from.x.gt(q.x0) && from.x.lt(q.x1) && from.y.gt(q.y0) && from.y.lt(q.y1)) {
      return { shape, tc: ZERO, faces: [], insideAtStart: true };
    }
    return null;
  }

  const ix = axisStrictTime(from.x, q.x0, q.x1, d.x);
  const iy = axisStrictTime(from.y, q.y0, q.y1, d.y);
  if (ix === 'none' || iy === 'none') return null; // 某轴恒在边界/外：沿边滑行或错过

  let sLo: Rat | null = null;
  let sHi: Rat | null = null;
  for (const ax of [ix, iy]) {
    if (ax === 'any') continue;
    sLo = sLo === null ? ax.lo : Rat.max(sLo, ax.lo);
    sHi = sHi === null ? ax.hi : Rat.min(sHi, ax.hi);
  }
  if (sLo === null || sHi === null) return null; // 两轴都恒定（零位移已在前面处理）
  if (!sLo.lt(sHi)) return null; // 严格内部区间为空：纯擦角/切线

  // 裁剪到移动时间域 [0,1] 的前进方向。
  if (sHi.le(ZERO)) return null; // 内部时段在移动开始前结束：贴边向外离开
  if (sLo.gt(ONE)) return null; // 接触在请求终点之后：本段到不了

  const tc = sLo.lt(ZERO) ? ZERO : sLo; // 起点已在内部 -> t*=0（上层据此暂停）
  if (tc.gt(ONE)) return null;

  const center = vLerp(from, to, tc);
  const faces: ContactFace[] = [];
  if (center.x.eq(q.x0)) faces.push('x-');
  if (center.x.eq(q.x1)) faces.push('x+');
  if (center.y.eq(q.y0)) faces.push('y-');
  if (center.y.eq(q.y1)) faces.push('y+');
  return { shape, tc, faces, insideAtStart: sLo.lt(ZERO) };
}

/** 停止构型下，与角色闭矩形相交的全部实心格（精确来源解析，两条路径共用）。 */
function resolveBlockingCells(bake: CollisionBake, stop: RatVec, h: Rat): BlockingCell[] {
  const body: RatRect = {
    x0: stop.x.sub(h),
    y0: stop.y.sub(h),
    x1: stop.x.add(h),
    y1: stop.y.add(h),
  };
  const out: BlockingCell[] = [];
  // 只认“停止构型身体闭矩形实际相交”的实心格：合并矩形可能覆盖几百格，
  // 但首接触只发生在边界相邻的那一两个格上，不能把整个大矩形都报成阻挡来源。
  for (const key of Object.keys(bake.cells)) {
    const { x, y } = parseCellKey(key);
    const cr = cellWorldRect(x, y);
    if (!rectsIntersectClosed(cr, body)) continue;
    const sources = bake.cells[key];
    const cx = Rat.max(cr.x0, Rat.min(stop.x, cr.x1));
    const cy = Rat.max(cr.y0, Rat.min(stop.y, cr.y1));
    out.push({ key, x, y, sources, contactPoint: { x: cx, y: cy } });
  }
  out.sort((a, b) => a.y - b.y || a.x - b.x);
  return out;
}

export interface CollisionQuery {
  readonly strategy: 'cells' | 'merged';
  sweep(from: RatVec, to: RatVec): SweepResult;
  /** 出生点/当前点检查：身体是否与实心区域内部重叠（贴边接触合法）。 */
  checkPoint(p: RatVec): { valid: boolean; blockers: BlockingCell[] };
  readonly bake: CollisionBake;
}

/** 扫掠体 AABB：整条线段上身体占据范围的外包矩形（有理精确）。 */
export function sweepBodyBounds(from: RatVec, to: RatVec, h: Rat): RatRect {
  return {
    x0: Rat.min(from.x, to.x).sub(h),
    y0: Rat.min(from.y, to.y).sub(h),
    x1: Rat.max(from.x, to.x).add(h),
    y1: Rat.max(from.y, to.y).add(h),
  };
}

/** 均匀桶空间索引：矩形插入其世界范围覆盖的整数桶，查询按扫掠 AABB 取候选并去重。 */
class RectGridIndex<T extends { rect: RatRect }> {
  private buckets = new Map<string, T[]>();

  constructor(items: T[], private bucketSize: number) {
    for (const item of items) this.insert(item);
  }

  private bucketRange(r: RatRect): { bx0: number; by0: number; bx1: number; by1: number } {
    const bs = this.bucketSize;
    // 注意：r.x0 是 Rat 而非 number，必须 toNumber()；Number(rat) 会走 toString 得到 "1/4" -> NaN。
    return {
      bx0: Math.floor(r.x0.toNumber() / bs),
      by0: Math.floor(r.y0.toNumber() / bs),
      bx1: Math.floor(r.x1.toNumber() / bs),
      by1: Math.floor(r.y1.toNumber() / bs),
    };
  }

  private insert(item: T): void {
    const { bx0, by0, bx1, by1 } = this.bucketRange(item.rect);
    for (let bx = bx0; bx <= bx1; bx++) {
      for (let by = by0; by <= by1; by++) {
        const k = `${bx},${by}`;
        let arr = this.buckets.get(k);
        if (!arr) {
          arr = [];
          this.buckets.set(k, arr);
        }
        arr.push(item);
      }
    }
  }

  query(bounds: RatRect): T[] {
    const { bx0, by0, bx1, by1 } = this.bucketRange(bounds);
    const seen = new Set<T>();
    const out: T[] = [];
    for (let bx = bx0; bx <= bx1; bx++) {
      for (let by = by0; by <= by1; by++) {
        for (const item of this.buckets.get(`${bx},${by}`) ?? []) {
          if (seen.has(item)) continue;
          seen.add(item);
          if (rectsIntersectClosed(item.rect, bounds)) out.push(item);
        }
      }
    }
    return out;
  }

  get bucketCount(): number {
    return this.buckets.size;
  }
}

interface QueryDeps {
  bake: CollisionBake;
  strategy: 'cells' | 'merged';
  candidatesFor: (bounds: RatRect) => SweepShape[];
  indexInfo: string;
}

function createQuery(deps: QueryDeps): CollisionQuery {
  const { bake, strategy } = deps;
  const h = Rat.parse(bake.halfSize);

  const checkPoint = (p: RatVec): { valid: boolean; blockers: BlockingCell[] } => {
    const blockers: BlockingCell[] = [];
    for (const key of Object.keys(bake.cells)) {
      const { x, y } = parseCellKey(key);
      const cr = cellWorldRect(x, y);
      // 严格内部重叠：身体矩形与格矩形有正面积交集（边界相贴不算）。
      const overlapX = cr.x0.lt(p.x.add(h)) && p.x.sub(h).lt(cr.x1);
      const overlapY = cr.y0.lt(p.y.add(h)) && p.y.sub(h).lt(cr.y1);
      if (overlapX && overlapY) {
        const cx = Rat.max(cr.x0, Rat.min(p.x, cr.x1));
        const cy = Rat.max(cr.y0, Rat.min(p.y, cr.y1));
        blockers.push({ key, x, y, sources: bake.cells[key], contactPoint: { x: cx, y: cy } });
      }
    }
    blockers.sort((a, b) => a.y - b.y || a.x - b.x);
    return { valid: blockers.length === 0, blockers };
  };

  const sweep = (from: RatVec, to: RatVec): SweepResult => {
    const bounds = sweepBodyBounds(from, to, h);
    const candidates = deps.candidatesFor(bounds);
    const candidateInfos: CandidateInfo[] = candidates.map((s) => ({
      shapeId: s.id,
      kind: s.kind,
      rect: s.rect,
      sourceLayers: Array.from(new Set(s.sources.map((x) => x.layerId))),
      cellKeys: s.cellKeys,
    }));

    const checks: CheckInfo[] = [];
    const hits: ShapeHit[] = [];
    for (const shape of candidates) {
      const hit = contactForShape(shape, from, to, h);
      if (hit) {
        hits.push(hit);
        checks.push({
          shapeId: shape.id,
          contact: true,
          interiorRange: describeInterior(shape, from, to, h),
          tc: hit.tc.toString(),
          faces: hit.faces,
        });
      } else {
        checks.push({
          shapeId: shape.id,
          contact: false,
          interiorRange: describeInterior(shape, from, to, h),
          tc: null,
          faces: [],
        });
      }
    }

    let contact: ContactSummary | null = null;
    let stop = to;
    let travelT = ONE;
    if (hits.length > 0) {
      const minT = hits.reduce((m, hit) => (hit.tc.lt(m) ? hit.tc : m), hits[0].tc);
      const earliest = hits.filter((hit) => hit.tc.eq(minT));
      travelT = minT;
      stop = vLerp(from, to, minT);
      const faceSet = new Set<ContactFace>();
      for (const hit of earliest) for (const f of hit.faces) faceSet.add(f);
      const faces = Array.from(faceSet);
      const corner = earliest.some((hit) => hit.faces.length >= 2) || earliest.length >= 2;
      const blockingCells = resolveBlockingCells(bake, stop, h);
      contact = {
        t: minT,
        center: stop,
        faces,
        corner,
        simultaneousShapes: earliest.length,
        blockingCells,
      };
    }

    return {
      strategy,
      from,
      to,
      stop,
      travelT,
      blocked: contact !== null,
      contact,
      candidates: candidateInfos,
      checks,
      stats: {
        candidateCount: candidates.length,
        checkedCount: checks.length,
        hitShapeCount: hits.length,
        indexInfo: deps.indexInfo,
      },
    };
  };

  return { strategy, sweep, checkPoint, bake };
}

/** 复算某形状的严格内部区间文本（仅用于检查日志，不参与判定）。 */
function describeInterior(shape: SweepShape, from: RatVec, to: RatVec, h: Rat): string | null {
  const r = shape.rect;
  const q = { x0: r.x0.sub(h), y0: r.y0.sub(h), x1: r.x1.add(h), y1: r.y1.add(h) };
  const d = { x: to.x.sub(from.x), y: to.y.sub(from.y) };
  const ix = axisStrictTime(from.x, q.x0, q.x1, d.x);
  const iy = axisStrictTime(from.y, q.y0, q.y1, d.y);
  if (ix === 'none' || iy === 'none') return null;
  let lo: Rat | null = null;
  let hi: Rat | null = null;
  for (const ax of [ix, iy]) {
    if (ax === 'any') continue;
    lo = lo === null ? ax.lo : Rat.max(lo, ax.lo);
    hi = hi === null ? ax.hi : Rat.min(hi, ax.hi);
  }
  if (lo === null || hi === null || !lo.lt(hi)) return null;
  return `(${lo.toString()}, ${hi.toString()})`;
}

/** 路径一：直接按实心格做空间查询（候选是小盒，改一格只影响一格）。 */
export function createCellQuery(bake: CollisionBake): CollisionQuery {
  const shapes: SweepShape[] = Object.entries(bake.cells).map(([key, sources]) => {
    const { x, y } = parseCellKey(key);
    return {
      id: `cell:${key}`,
      kind: 'cell' as const,
      rect: cellWorldRect(x, y),
      sources,
      cellKeys: [key],
    };
  });
  const byId = new Map(shapes.map((s) => [s.id, s]));
  // 格路径用“扫掠 AABB 枚举整数格 + 精确相交过滤”作为空间查询；
  // 长扫掠会枚举线段扫过的一整行/列格范围，大片实心区检查很多小盒。
  const candidatesFor = (bounds: RatRect): SweepShape[] => {
    const x0 = Number(bounds.x0.floor()) - 1;
    const x1 = Number(bounds.x1.floor()) + 1;
    const y0 = Number(bounds.y0.floor()) - 1;
    const y1 = Number(bounds.y1.floor()) + 1;
    const out: SweepShape[] = [];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const s = byId.get(`cell:${x},${y}`);
        if (s && rectsIntersectClosed(s.rect, bounds)) out.push(s);
      }
    }
    return out;
  };
  return createQuery({
    bake,
    strategy: 'cells',
    candidatesFor,
    indexInfo: '扫掠 AABB 枚举整数格 + 精确相交过滤（逐格小盒）',
  });
}

/** 路径二：精确合并大矩形 + 均匀桶空间索引（候选少；挖洞/连通会触发块拆分重建）。 */
export function createMergedQuery(bake: CollisionBake, bucketSize = 4): CollisionQuery {
  const shapes: SweepShape[] = bake.rects.map((r: BakedRect) => ({
    id: r.id,
    kind: 'merged' as const,
    rect: { x0: Rat.of(r.x0), y0: Rat.of(r.y0), x1: Rat.of(r.x1), y1: Rat.of(r.y1) },
    sources: r.sources,
    cellKeys: enumerateRectCells(r),
  }));
  const grid = new RectGridIndex(shapes.map((s) => ({ rect: s.rect, shape: s })), bucketSize);
  const byId = new Map(shapes.map((s) => [s.id, s]));
  const candidatesFor = (bounds: RatRect): SweepShape[] =>
    grid.query(bounds).map((item) => byId.get(item.shape.id)!).filter((s): s is SweepShape => Boolean(s));
  return createQuery({
    bake,
    strategy: 'merged',
    candidatesFor,
    indexInfo: `均匀桶 size=${bucketSize}，索引桶数=${grid.bucketCount}，合并矩形=${shapes.length}`,
  });
}

function enumerateRectCells(r: BakedRect): string[] {
  const keys: string[] = [];
  for (let y = r.cellMinY; y <= r.cellMaxY; y++) {
    for (let x = r.cellMinX; x <= r.cellMaxX; x++) keys.push(`${x},${y}`);
  }
  return keys;
}

/** 默认查询接口：合并矩形路径（烘焙产物的主查询接口）。 */
export function createBakeQuery(bake: CollisionBake): CollisionQuery {
  return createMergedQuery(bake);
}

/** 跑两条路径并比较碰撞几何是否一致（停止位置 + 阻挡格集合 + 是否阻挡）。 */
export function assertTwoPathsAgree(
  bake: CollisionBake,
  from: RatVec,
  to: RatVec,
): { cell: SweepResult; merged: SweepResult; agree: boolean; diff: string | null } {
  const cell = createCellQuery(bake).sweep(from, to);
  const merged = createMergedQuery(bake).sweep(from, to);
  const cellKeys = cell.contact?.blockingCells.map((c) => c.key).sort() ?? [];
  const mergedKeys = merged.contact?.blockingCells.map((c) => c.key).sort() ?? [];
  const sameStop = cell.stop.x.eq(merged.stop.x) && cell.stop.y.eq(merged.stop.y);
  const sameKeys = JSON.stringify(cellKeys) === JSON.stringify(mergedKeys);
  const agree = sameStop && sameKeys && cell.blocked === merged.blocked;
  let diff: string | null = null;
  if (!agree) {
    diff = `两路不一致: stop ${rvFlat(cell.stop)} vs ${rvFlat(merged.stop)}; cells [${cellKeys.join('|')}] vs [${mergedKeys.join('|')}]`;
  }
  return { cell, merged, agree, diff };
}
