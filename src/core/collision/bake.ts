// 碰撞烘焙：把“选中的碰撞层”中、地形被作者标为实心的格取并集，
// 再把并集精确合并为内部互不重叠、并集与格集合完全相等的大矩形。
//
// 关键不变量：
//  - 碰撞只取决于 layer.collision（是否选为碰撞层）与 terrain.solid（作者标记），
//    与 layer.visible / opacity、图集像素 alpha 完全无关；
//  - 合并矩形是格并集的精确划分（partition），绝不允许用跨洞的大包围盒冒充；
//  - 每个实心格保留全部贡献来源（多碰撞层同格取并集时来源不丢）。

import type { ProjectData } from '../types';
import { cellKey, parseCellKey } from '../coords';
import { Rat, type RatVec } from './rat';

/** 一个实心格的来源：哪个碰撞层的哪个地形贡献了它。 */
export interface CellSource {
  layerId: string;
  layerName: string;
  x: number;
  y: number;
  terrainId: string;
  terrainName: string;
}

/** 合并后的大矩形（世界坐标为整数闭边界；覆盖格 x∈[cellMinX,cellMaxX]）。 */
export interface BakedRect {
  /** 确定性 id：由边界决定，编辑前后未变的矩形 id 保持稳定，便于重建 diff。 */
  id: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  cellMinX: number;
  cellMinY: number;
  cellMaxX: number;
  cellMaxY: number;
  /** 该矩形覆盖范围内所有格的来源去重汇总（按 layerId+terrainId）。 */
  sources: CellSource[];
}

/** 最近一次合并的规模信息。 */
export interface BakeBuildInfo {
  algorithm: 'greedy-row-band-partition-v1';
  solidCellCount: number;
  rectCount: number;
  collisionLayerIds: string[];
  solidTerrainIds: string[];
  halfSize: string;
  cellSize: number;
}

/** 可序列化、可重新载入并保留格来源的烘焙产物。 */
export interface CollisionBake {
  format: 'ortho-collision-bake';
  version: 1;
  projectId: string;
  projectName: string;
  cellSize: 1;
  halfSize: string; // 有理字符串 "1/4"
  /** 选中的碰撞层 id（按工程图层顺序）。 */
  layerIds: string[];
  /** 当前标为实心的地形 id。 */
  solidTerrainIds: string[];
  /** key "x,y" -> 该格的全部来源（并集）。 */
  cells: Record<string, CellSource[]>;
  /** 精确合并矩形。 */
  rects: BakedRect[];
  build: BakeBuildInfo;
  /** 构建时刻的可观测指标（合并耗时等由调用方补充）。 */
  generatedAt?: string;
}

/** 一次编辑导致的烘焙重建量（旧矩形集合 -> 新矩形集合的 diff）。 */
export interface BakeRebuildReport {
  reason: string;
  changedCells: number;
  rectsBefore: number;
  rectsAfter: number;
  rectsAdded: string[];
  rectsRemoved: string[];
  rectsUnchanged: number;
  /** 本次重建“动到”的形状数 = 新增 + 删除（合并算法整体重算，但以此度量编辑冲击）。 */
  rebuiltShapes: number;
  solidCellsBefore: number;
  solidCellsAfter: number;
}

export interface CollectOptions {
  /** 显式指定参与碰撞的图层 id（测试/演练用）；缺省取 data.layers 中 collision===true。 */
  layerIds?: string[];
}

/**
 * 从工程收集实心格并集。
 * 注意：刻意不读取 layer.visible —— 隐藏绘制层但仍选为碰撞层时，碰撞许可不变。
 * 也不读取图集像素 —— 透明贴片对应的实心地形仍然阻挡。
 */
export function collectSolidCells(
  data: ProjectData,
  opts: CollectOptions = {},
): Map<string, CellSource[]> {
  const selected = new Set(opts.layerIds ?? data.layers.filter((l) => l.collision === true).map((l) => l.id));
  const solidTerrains = new Set(data.terrains.filter((t) => t.solid === true).map((t) => t.id));
  const out = new Map<string, CellSource[]>();

  for (const layer of data.layers) {
    if (!selected.has(layer.id)) continue;
    for (const [key, terrainId] of Object.entries(layer.cells)) {
      if (!solidTerrains.has(terrainId)) continue; // 可走地形（含未标记/默认 false）不产生碰撞
      const { x, y } = parseCellKey(key);
      const terrain = data.terrains.find((t) => t.id === terrainId);
      const src: CellSource = {
        layerId: layer.id,
        layerName: layer.name,
        x,
        y,
        terrainId,
        terrainName: terrain?.name ?? terrainId,
      };
      const arr = out.get(key);
      if (arr) {
        // 同一碰撞层在同一格只有一个地形；这里仍按 layerId 去重，防止重复收集。
        if (!arr.some((s) => s.layerId === layer.id)) arr.push(src);
      } else {
        out.set(key, [src]);
      }
    }
  }
  return out;
}

function rectId(x0: number, y0: number, x1: number, y1: number): string {
  return `rect[${x0},${y0}..${x1},${y1}]`;
}

/**
 * 把实心格集合精确划分为大矩形（贪心行带扩张）：
 * 按 y 升序、x 升序扫描尚未分配的格，以该格为锚向右扩展同排连续实心格，
 * 再向下扩展“整段 x 范围在该行全部实心且未分配”的行带，发出一个矩形并标记占用。
 *
 * 性质：
 *  - 每个发出矩形的所有格都在并集中（不会跨洞）；
 *  - 格只被分配一次 -> 矩形内部两两不重叠；
 *  - 所有实心格最终都被分配 -> 并集完全相等；
 *  - 挖洞后洞附近的长块会自然拆成多个矩形（见 collision 演练指标）。
 */
export function mergeSolidCells(cellMap: Map<string, CellSource[]>): BakedRect[] {
  if (cellMap.size === 0) return [];
  const solid = new Set<string>(cellMap.keys());
  const assigned = new Set<string>();

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const key of solid) {
    const { x, y } = parseCellKey(key);
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }

  const rects: BakedRect[] = [];
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const anchorKey = cellKey(x, y);
      if (!solid.has(anchorKey) || assigned.has(anchorKey)) continue;

      // 1) 向右扩展：同一行连续、实心且未分配。
      let rx = x;
      while (true) {
        const next = cellKey(rx + 1, y);
        if (solid.has(next) && !assigned.has(next)) rx += 1;
        else break;
      }
      // 2) 向下扩展：候选行的 [x, rx] 整段都实心且未分配。
      let ry = y;
      while (true) {
        const ny = ry + 1;
        if (ny > maxY) break;
        let ok = true;
        for (let cx = x; cx <= rx; cx++) {
          const k = cellKey(cx, ny);
          if (!solid.has(k) || assigned.has(k)) {
            ok = false;
            break;
          }
        }
        if (!ok) break;
        ry = ny;
      }

      // 3) 标记占用并发出矩形（世界边界：格 [cx,cx+1]，故 x1 = rx+1）。
      const sourceSeen = new Set<string>();
      const sources: CellSource[] = [];
      for (let cy = y; cy <= ry; cy++) {
        for (let cx = x; cx <= rx; cx++) {
          const k = cellKey(cx, cy);
          assigned.add(k);
          for (const s of cellMap.get(k) ?? []) {
            const dedup = `${s.layerId}::${s.terrainId}`;
            if (!sourceSeen.has(dedup)) {
              sourceSeen.add(dedup);
              sources.push(s);
            }
          }
        }
      }
      rects.push({
        id: rectId(x, y, rx + 1, ry + 1),
        x0: x,
        y0: y,
        x1: rx + 1,
        y1: ry + 1,
        cellMinX: x,
        cellMinY: y,
        cellMaxX: rx,
        cellMaxY: ry,
        sources,
      });
    }
  }
  // 确定性顺序：按世界位置排序，便于测试与日志稳定。
  rects.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0 || a.y1 - b.y1 || a.x1 - b.x1);
  return rects;
}

/** 从工程构建完整烘焙产物。 */
export function buildCollisionBake(data: ProjectData, opts: CollectOptions & { generatedAt?: string } = {}): CollisionBake {
  const cellMap = collectSolidCells(data, opts);
  const rects = mergeSolidCells(cellMap);
  const layerIds = opts.layerIds ?? data.layers.filter((l) => l.collision === true).map((l) => l.id);
  const solidTerrainIds = data.terrains.filter((t) => t.solid === true).map((t) => t.id);
  const cells: Record<string, CellSource[]> = {};
  for (const [k, v] of cellMap) cells[k] = v.map((s) => ({ ...s }));
  return {
    format: 'ortho-collision-bake',
    version: 1,
    projectId: data.id,
    projectName: data.name,
    cellSize: 1,
    halfSize: Rat.HALF_BODY.toString(),
    layerIds,
    solidTerrainIds,
    cells,
    rects,
    build: {
      algorithm: 'greedy-row-band-partition-v1',
      solidCellCount: cellMap.size,
      rectCount: rects.length,
      collisionLayerIds: layerIds,
      solidTerrainIds,
      halfSize: Rat.HALF_BODY.toString(),
      cellSize: 1,
    },
    ...(opts.generatedAt ? { generatedAt: opts.generatedAt } : {}),
  };
}

/** 比较两次烘焙的矩形 id 集合，给出编辑重建量。 */
export function diffBakeRebuild(
  prev: CollisionBake | null,
  next: CollisionBake,
  reason: string,
  changedCells = 0,
): BakeRebuildReport {
  const beforeIds = new Set(prev?.rects.map((r) => r.id) ?? []);
  const afterIds = new Set(next.rects.map((r) => r.id));
  const rectsAdded = next.rects.map((r) => r.id).filter((id) => !beforeIds.has(id));
  const rectsRemoved = prev ? prev.rects.map((r) => r.id).filter((id) => !afterIds.has(id)) : [];
  const rectsUnchanged = next.rects.filter((r) => beforeIds.has(r.id)).length;
  return {
    reason,
    changedCells,
    rectsBefore: prev?.rects.length ?? 0,
    rectsAfter: next.rects.length,
    rectsAdded,
    rectsRemoved,
    rectsUnchanged,
    rebuiltShapes: rectsAdded.length + rectsRemoved.length,
    solidCellsBefore: prev?.build.solidCellCount ?? 0,
    solidCellsAfter: next.build.solidCellCount,
  };
}

/** 烘焙产物序列化为 JSON 文本（格来源与矩形都保留）。 */
export function serializeCollisionBake(bake: CollisionBake): string {
  return JSON.stringify(bake, null, 2);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** 解析并轻量校验烘焙 JSON；失败抛中文错误。 */
export function parseCollisionBake(text: string): CollisionBake {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`碰撞烘焙 JSON 解析失败: ${(e as Error).message}`);
  }
  if (!isPlainObject(raw) || raw.format !== 'ortho-collision-bake') {
    throw new Error('不是本编辑器的碰撞烘焙文件（format=ortho-collision-bake）');
  }
  if (!isPlainObject(raw.cells) || !Array.isArray(raw.rects)) {
    throw new Error('碰撞烘焙缺少 cells 或 rects');
  }
  const cells: Record<string, CellSource[]> = {};
  for (const [key, arr] of Object.entries(raw.cells as Record<string, unknown>)) {
    if (!/^-?\d+,-?\d+$/.test(key)) throw new Error(`烘焙格键非法: ${key}`);
    if (!Array.isArray(arr)) throw new Error(`烘焙格 ${key} 来源必须是数组`);
    cells[key] = arr.map((item) => {
      if (!isPlainObject(item)) throw new Error(`烘焙格 ${key} 来源非法`);
      return {
        layerId: String(item.layerId ?? ''),
        layerName: String(item.layerName ?? item.layerId ?? ''),
        x: Number(item.x),
        y: Number(item.y),
        terrainId: String(item.terrainId ?? ''),
        terrainName: String(item.terrainName ?? item.terrainId ?? ''),
      };
    });
  }
  const rects: BakedRect[] = (raw.rects as unknown[]).map((r0) => {
    if (!isPlainObject(r0)) throw new Error('烘焙矩形必须是对象');
    const r = r0 as Record<string, number | string>;
    return {
      id: String(r.id ?? rectId(Number(r.x0), Number(r.y0), Number(r.x1), Number(r.y1))),
      x0: Number(r.x0),
      y0: Number(r.y0),
      x1: Number(r.x1),
      y1: Number(r.y1),
      cellMinX: Number(r.cellMinX ?? r.x0),
      cellMinY: Number(r.cellMinY ?? r.y0),
      cellMaxX: Number(r.cellMaxX ?? Number(r.x1) - 1),
      cellMaxY: Number(r.cellMaxY ?? Number(r.y1) - 1),
      sources: Array.isArray(r.sources)
        ? (r.sources as unknown[]).map((s) => {
            const o = s as Record<string, unknown>;
            return {
              layerId: String(o.layerId ?? ''),
              layerName: String(o.layerName ?? o.layerId ?? ''),
              x: Number(o.x),
              y: Number(o.y),
              terrainId: String(o.terrainId ?? ''),
              terrainName: String(o.terrainName ?? o.terrainId ?? ''),
            };
          })
        : [],
    };
  });
  return {
    format: 'ortho-collision-bake',
    version: 1,
    projectId: String(raw.projectId ?? ''),
    projectName: String(raw.projectName ?? '碰撞烘焙'),
    cellSize: 1,
    halfSize: String(raw.halfSize ?? Rat.HALF_BODY.toString()),
    layerIds: Array.isArray(raw.layerIds) ? (raw.layerIds as unknown[]).map(String) : [],
    solidTerrainIds: Array.isArray(raw.solidTerrainIds) ? (raw.solidTerrainIds as unknown[]).map(String) : [],
    cells,
    rects,
    build: isPlainObject(raw.build)
      ? {
          algorithm:
            typeof raw.build.algorithm === 'string'
              ? (raw.build.algorithm as BakeBuildInfo['algorithm'])
              : 'greedy-row-band-partition-v1',
          solidCellCount: Number(raw.build.solidCellCount ?? Object.keys(cells).length),
          rectCount: Number(raw.build.rectCount ?? rects.length),
          collisionLayerIds: Array.isArray(raw.build.collisionLayerIds)
            ? (raw.build.collisionLayerIds as unknown[]).map(String)
            : [],
          solidTerrainIds: Array.isArray(raw.build.solidTerrainIds)
            ? (raw.build.solidTerrainIds as unknown[]).map(String)
            : [],
          halfSize: String(raw.build.halfSize ?? Rat.HALF_BODY.toString()),
          cellSize: 1,
        }
      : {
          algorithm: 'greedy-row-band-partition-v1',
          solidCellCount: Object.keys(cells).length,
          rectCount: rects.length,
          collisionLayerIds: [],
          solidTerrainIds: [],
          halfSize: Rat.HALF_BODY.toString(),
          cellSize: 1,
        },
    ...(typeof raw.generatedAt === 'string' ? { generatedAt: raw.generatedAt } : {}),
  };
}

/** 便捷：从烘焙取半边长。 */
export function bakeHalfSize(bake: CollisionBake): Rat {
  return Rat.parse(bake.halfSize);
}

/** 供渲染/UI 使用：把 RatVec 转成 number 对（仅用于画布坐标）。 */
export function vecToNumber(v: RatVec): { x: number; y: number } {
  return { x: v.x.toNumber(), y: v.y.toNumber() };
}
