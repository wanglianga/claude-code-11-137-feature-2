// 碰撞验收场景与演练指标（纯逻辑，Node 测试 / 应用自检 / 试玩面板共用同一份几何）。
//
// 包含题目点名的全部要素：
//  - 标准单格墙 [2,3]×[0,1]：(0,1/2) 直移到 (5,1/2) 必须止于 (7/4,1/2)；
//  - 角点同时接触（两片对角/相邻墙在同一网格角同时接触）；
//  - 从贴边位置反向离开 / 沿边滑行必须放行；
//  - 大块墙体（16×9）、细长走廊（61 格长条夹出 1 格宽通道）、刚挖开的单格孔（11×9 墙挖 1 格）；
//  - 两片长墙用 9 格桥连通的重建对比；
//  - 一次扫掠查询的候选形状、实际检查数，以及每次编辑的烘焙重建量。

import type { AtlasInfo, ProjectData, TerrainDef } from '../types';
import { nowIso } from '../model';
import type { DefaultAtlasBundle } from '../../atlas/defaultAtlas';
import { Rat, rv, rvFlat, type RatVec } from './rat';
import { buildCollisionBake, diffBakeRebuild, type BakeRebuildReport, type CollisionBake } from './bake';
import { assertTwoPathsAgree, createCellQuery, createMergedQuery, type SweepResult } from './sweep';
import { PlaytestSession, type ScriptMove, type ScriptRunReport } from './playtest';
import { SceneModel } from '../model';

// ---- 标准验收几何（有理坐标） ----

export const CANONICAL_WALL_KEY = '2,0';
export const CANONICAL_FROM: RatVec = rv('0', '1/2');
export const CANONICAL_TO: RatVec = rv('5', '1/2');
export const CANONICAL_STOP: RatVec = rv('7/4', '1/2');

/** 角点双接触：格 (11,1)=[11,12]×[1,2] 与 (12,2)=[12,13]×[2,3] 共用网格角 (12,2) 附近的自由象限。 */
export const CORNER_CELL_KEYS = ['11,1', '12,2'];
export const CORNER_FROM: RatVec = rv('31/4', '17/4');
export const CORNER_TO: RatVec = rv('63/4', '1/4');
export const CORNER_STOP: RatVec = rv('47/4', '9/4');

export const HUG_POS: RatVec = rv('7/4', '1/2');
export const LEAVE_TO: RatVec = rv('0', '1/2');
export const SLIDE_TO: RatVec = rv('7/4', '5/4');

/** 细长走廊：上下两条 61 格长条，中间 row y=23 是 1 格宽通道，中心 y=23.5=47/2。 */
export const CORRIDOR_FROM: RatVec = rv('21', '47/2');
export const CORRIDOR_TO: RatVec = rv('79', '47/2');

/** 验收脚本：导出工程的 playtest.script 与 Node/浏览器重放都用它。 */
export const ACCEPTANCE_SCRIPT: ScriptMove[] = [
  {
    label: '① 单格墙直移：(0,1/2)→(5,1/2) 止于 (7/4,1/2)',
    from: { x: '0', y: '1/2' },
    to: { x: '5', y: '1/2' },
    expectStop: { x: '7/4', y: '1/2' },
    expectBlocked: true,
    expectBlockingKeys: ['2,0'],
  },
  {
    label: '② 高速长拖：端点 (100,1/2) 在墙后，仍止于 (7/4,1/2)',
    from: { x: '0', y: '1/2' },
    to: { x: '100', y: '1/2' },
    expectStop: { x: '7/4', y: '1/2' },
    expectBlocked: true,
    expectBlockingKeys: ['2,0'],
  },
  {
    label: '③ 角点同时接触：双格墙斜线逼近止于 (47/4,9/4)',
    from: { x: '31/4', y: '17/4' },
    to: { x: '63/4', y: '1/4' },
    expectStop: { x: '47/4', y: '9/4' },
    expectBlocked: true,
    expectBlockingKeys: ['11,1', '12,2'],
  },
  {
    label: '④ 贴边反向离开：(7/4,1/2)→(0,1/2) 全程畅通',
    from: { x: '7/4', y: '1/2' },
    to: { x: '0', y: '1/2' },
    expectStop: { x: '0', y: '1/2' },
    expectBlocked: false,
  },
  {
    label: '⑤ 沿墙边滑行：(7/4,1/2)→(7/4,5/4) 不被拦',
    from: { x: '7/4', y: '1/2' },
    to: { x: '7/4', y: '5/4' },
    expectStop: { x: '7/4', y: '5/4' },
    expectBlocked: false,
  },
  {
    label: '⑥ 细长走廊贯通：(21,23.5)→(79,23.5)',
    from: { x: '21', y: '47/2' },
    to: { x: '79', y: '47/2' },
    expectStop: { x: '79', y: '47/2' },
    expectBlocked: false,
  },
];

export const ACCEPTANCE_SPAWN = { x: '0', y: '1/2' };

// ---- 演练场景几何（指标记录用） ----

export const LAYER_MAIN = 'col-main';
export const LAYER_ACCEPT = 'col-accept';
export const TERRAIN_WALL = 'col-wall';

export const DRILL_GEOM = {
  bigWall: { x0: 20, y0: 10, x1: 35, y1: 18 }, // 格范围含端点：16×9
  corridorTopY: 22,
  corridorBottomY: 24,
  corridorX0: 20,
  corridorX1: 80,
  holeWall: { x0: 50, y0: 0, x1: 60, y1: 8, holeX: 55, holeY: 4 }, // 11×9，挖 (55,4)
  bridgeLeft: { x0: 0, x1: 30, y: 40 },
  bridgeRight: { x0: 40, x1: 70, y: 40 },
  bridgeX0: 31,
  bridgeX1: 39, // 9 格桥
  /** 记录指标的那次扫掠：横穿大块墙体的长线段（模拟高速拖动）。 */
  sweepFrom: rv('18', '29/2'), // y=14.5
  sweepTo: rv('40', '29/2'),
  sweepStop: rv('79/4', '29/2'),
};

export interface DrillCandidateRecord {
  shapeId: string;
  kind: 'cell' | 'merged';
  rect: string;
  sourceLayers: string[];
}

export interface DrillQueryRecord {
  strategy: 'cells' | 'merged';
  candidateCount: number;
  checkedCount: number;
  hitShapeCount: number;
  indexInfo: string;
  candidates: DrillCandidateRecord[];
  stop: string;
  blocked: boolean;
  contactT: string | null;
  blockingKeys: string[];
  agreeWithOtherPath: boolean;
}

export interface EditRebuildRecord extends BakeRebuildReport {
  edit: string;
  expectedNote: string;
}

export interface CollisionDrillReport {
  acceptanceMerged: ScriptRunReport;
  acceptanceCells: ScriptRunReport;
  canonicalEquivalence: { agree: boolean; diff: string | null; cellStop: string; mergedStop: string };
  drillSweep: { cell: DrillQueryRecord; merged: DrillQueryRecord; agree: boolean };
  holeEdit: EditRebuildRecord;
  bridgeEdit: EditRebuildRecord;
  bakeAfterEdits: { cells: number; rects: number };
  liveSessionDemo: { spawnValid: boolean; afterCanonicalMove: string; blocked: boolean };
  lines: string[];
}

// ---- 工程构建 ----

function tinyAtlas(): AtlasInfo {
  // 1×1 像素 PNG（与 selftest fixture 同一张），仅用于 Node 纯逻辑演练；碰撞不读像素。
  return {
    name: 'drill-atlas.png',
    cols: 16,
    rows: 1,
    tileSize: 8,
    dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  };
}

function wallTerrain(): TerrainDef {
  return {
    id: TERRAIN_WALL,
    name: '碰撞墙',
    color: '#8b7cf6',
    solid: true,
    mapping: Array.from({ length: 16 }, (_, i) => i),
  };
}

function fillRect(cells: Record<string, string>, x0: number, y0: number, x1: number, y1: number, tid: string): void {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) cells[`${x},${y}`] = tid;
}

/** 碰撞演练工程（无 DOM 依赖，Node 测试/自检直接使用）：孔完整、桥未连通的初始状态。 */
export function createCollisionDrillProject(): ProjectData {
  const now = nowIso();
  const mainCells: Record<string, string> = {};
  const g = DRILL_GEOM;
  // 大块墙体 16×9。
  fillRect(mainCells, g.bigWall.x0, g.bigWall.y0, g.bigWall.x1, g.bigWall.y1, TERRAIN_WALL);
  // 细长走廊的两条长边（各 61 格）。
  fillRect(mainCells, g.corridorX0, g.corridorTopY, g.corridorX1, g.corridorTopY, TERRAIN_WALL);
  fillRect(mainCells, g.corridorX0, g.corridorBottomY, g.corridorX1, g.corridorBottomY, TERRAIN_WALL);
  // 刚挖开的单格孔所在的墙：初始完整 11×9（演练中再提交挖孔编辑）。
  fillRect(mainCells, g.holeWall.x0, g.holeWall.y0, g.holeWall.x1, g.holeWall.y1, TERRAIN_WALL);
  // 两片待连通的长墙（桥缺失）。
  fillRect(mainCells, g.bridgeLeft.x0, g.bridgeLeft.y, g.bridgeLeft.x1, g.bridgeLeft.y, TERRAIN_WALL);
  fillRect(mainCells, g.bridgeRight.x0, g.bridgeRight.y, g.bridgeRight.x1, g.bridgeRight.y, TERRAIN_WALL);

  const acceptCells: Record<string, string> = {
    [`${CANONICAL_WALL_KEY}`]: TERRAIN_WALL,
    [`${CORNER_CELL_KEYS[0]}`]: TERRAIN_WALL,
    [`${CORNER_CELL_KEYS[1]}`]: TERRAIN_WALL,
  };

  return {
    format: 'ortho-tile-scene',
    formatVersion: 1,
    id: 'collision-drill',
    name: '碰撞烘焙演练工程（墙·走廊·单格孔）',
    createdAt: now,
    updatedAt: now,
    atlas: tinyAtlas(),
    terrains: [
      wallTerrain(),
      { id: 'floor', name: '可走地面', color: '#5ea84e', solid: false, mapping: Array.from({ length: 16 }, () => 0) },
    ],
    layers: [
      { id: LAYER_MAIN, name: '主结构墙（大块/走廊/孔墙/断桥）', visible: true, opacity: 1, collision: true, cells: mainCells },
      { id: LAYER_ACCEPT, name: '验收用例墙（单格墙/角点）', visible: true, opacity: 1, collision: true, cells: acceptCells },
    ],
    playtest: { spawn: ACCEPTANCE_SPAWN, script: ACCEPTANCE_SCRIPT.map((m) => ({ ...m, from: { ...m.from }, to: { ...m.to } })) },
  };
}

/** 应用内「碰撞试玩」载入的工程：复用内置虚构图集，墙地形映射到石板行，带可走草地底。 */
export function createCollisionPlaygroundProject(bundle: DefaultAtlasBundle): ProjectData {
  const base = createCollisionDrillProject();
  const now = nowIso();
  // 把演练工程的极简图集/地形替换为内置图集，并让碰撞墙使用石板行贴片（32..63）。
  const wall: TerrainDef = {
    id: TERRAIN_WALL,
    name: '碰撞墙（实心）',
    color: '#8b7cf6',
    solid: true,
    mapping: Array.from({ length: 16 }, (_, mask) => 32 + mask),
  };
  const grass = bundle.terrains.find((t) => t.id === 'grass') ?? bundle.terrains[0];
  const groundCells: Record<string, string> = {};
  fillRect(groundCells, -2, -2, 82, 42, grass.id);
  return {
    ...base,
    id: 'collision-playground',
    name: '碰撞试玩场（标准墙·角点·大块墙·长廊·单格孔）',
    createdAt: now,
    updatedAt: now,
    atlas: bundle.info,
    terrains: [wall, ...bundle.terrains.map((t) => ({ ...t, mapping: [...t.mapping] }))],
    layers: [
      { id: 'layer-col-ground', name: '可走草地（不参与碰撞）', visible: true, opacity: 1, collision: false, cells: groundCells },
      ...base.layers.map((l) => ({ ...l, cells: { ...l.cells } })),
    ],
  };
}

// ---- 演练执行 ----

function queryRecord(result: SweepResult, other: SweepResult): DrillQueryRecord {
  return {
    strategy: result.strategy,
    candidateCount: result.stats.candidateCount,
    checkedCount: result.stats.checkedCount,
    hitShapeCount: result.stats.hitShapeCount,
    indexInfo: result.stats.indexInfo,
    candidates: result.candidates.map((c) => ({
      shapeId: c.shapeId,
      kind: c.kind,
      rect: `[${c.rect.x0.toString()},${c.rect.y0.toString()}..${c.rect.x1.toString()},${c.rect.y1.toString()}]`,
      sourceLayers: c.sourceLayers,
    })),
    stop: rvFlat(result.stop),
    blocked: result.blocked,
    contactT: result.contact?.t.toString() ?? null,
    blockingKeys: result.contact?.blockingCells.map((c) => c.key) ?? [],
    agreeWithOtherPath:
      result.stop.x.eq(other.stop.x) &&
      result.stop.y.eq(other.stop.y) &&
      JSON.stringify(result.contact?.blockingCells.map((c) => c.key).sort() ?? []) ===
        JSON.stringify(other.contact?.blockingCells.map((c) => c.key).sort() ?? []),
  };
}

/**
 * 执行完整碰撞演练：构建烘焙 -> 记录一次扫掠的候选/检查 -> 挖单格孔并记录重建量
 * -> 连通两片长墙并记录重建量 -> 跑验收脚本（两路）-> 实时会话演示。
 * 所有数字都是实际计算结果，供测试断言与面板/自检展示。
 */
export function runCollisionDrill(): CollisionDrillReport {
  const project = createCollisionDrillProject();
  const model = new SceneModel(project);

  // 初始烘焙（孔完整、桥断开）。
  const bake0 = buildCollisionBake(project);

  // 记录那次跨大块墙的长扫掠（两条查询路径各跑一次，几何必须一致）。
  const cellSweep = createCellQuery(bake0).sweep(DRILL_GEOM.sweepFrom, DRILL_GEOM.sweepTo);
  const mergedSweep = createMergedQuery(bake0).sweep(DRILL_GEOM.sweepFrom, DRILL_GEOM.sweepTo);
  const drillCell = queryRecord(cellSweep, mergedSweep);
  const drillMerged = queryRecord(mergedSweep, cellSweep);
  const drillAgree = drillCell.agreeWithOtherPath && drillMerged.agreeWithOtherPath;

  // 标准用例两路等价性。
  const canon = assertTwoPathsAgree(bake0, CANONICAL_FROM, CANONICAL_TO);

  // 编辑 1：挖开刚形成的单格孔 (55,4)（走真实模型提交路径，与 UI 擦除同构）。
  const holeChanges = model.commitBatch(LAYER_MAIN, new Map([[`${DRILL_GEOM.holeWall.holeX},${DRILL_GEOM.holeWall.holeY}`, null]]));
  if (holeChanges.length !== 1) throw new Error(`挖孔应产生 1 条变化，实际 ${holeChanges.length}`);
  const bake1 = buildCollisionBake(project);
  const holeRebuild: EditRebuildRecord = {
    ...diffBakeRebuild(bake0, bake1, '擦除单格孔 (55,4)', 1),
    edit: '挖开单格孔 (55,4)：11×9 完整墙去掉 1 格',
    expectedNote: '完整 1 个大矩形 -> 孔周围精确拆成 4 个矩形（顶带 + 孔行左右竖带 + 孔下窄条），每个矩形都不含孔格、无跨洞包围盒',
  };

  // 编辑 2：用 9 格桥连通两片长墙。
  const bridgeTargets = new Map<string, string | null>();
  for (let x = DRILL_GEOM.bridgeX0; x <= DRILL_GEOM.bridgeX1; x++) {
    bridgeTargets.set(`${x},${DRILL_GEOM.bridgeLeft.y}`, TERRAIN_WALL);
  }
  const bridgeChanges = model.commitBatch(LAYER_MAIN, bridgeTargets);
  const bake2 = buildCollisionBake(project);
  const bridgeRebuild: EditRebuildRecord = {
    ...diffBakeRebuild(bake1, bake2, '铺设 9 格桥连通两片长墙', bridgeChanges.length),
    edit: `铺桥 ${bridgeChanges.length} 格连通 (0..30) 与 (40..70) 两条长墙`,
    expectedNote: '2 个长矩形合并为 1 个 71×1 长矩形；仅改 9 格却替换 3 个形状',
  };

  // 验收脚本：在最终烘焙（孔已开、桥已连）上分别用两路重放。
  const acceptanceMerged = PlaytestSession.runScript(bake2, ACCEPTANCE_SCRIPT, 'merged');
  const acceptanceCells = PlaytestSession.runScript(bake2, ACCEPTANCE_SCRIPT, 'cells');

  // 实时会话演示：出生点合法性 + 标准移动后位置。
  const session = new PlaytestSession({ ...ACCEPTANCE_SPAWN_RAV() });
  const spawnCheck = createMergedQuery(bake2).checkPoint(session.spawn);
  const liveResult = session.moveTo(bake2, CANONICAL_TO);

  const lines: string[] = [
    `扫掠查询（跨 16×9 大块墙的长线段 (18,14.5)→(40,14.5)）：格路径候选 ${drillCell.candidateCount}、实查 ${drillCell.checkedCount}；合并路径候选 ${drillMerged.candidateCount}、实查 ${drillMerged.checkedCount}；两路停止点均为 ${drillMerged.stop}`,
    `候选形状：格路径=${drillCell.candidates.map((c) => c.shapeId).join(', ')}；合并路径=${drillMerged.candidates.map((c) => c.shapeId).join(', ')}`,
    `挖孔重建：矩形 ${holeRebuild.rectsBefore}→${holeRebuild.rectsAfter}，新增 ${holeRebuild.rectsAdded.length} / 删除 ${holeRebuild.rectsRemoved.length}，重建形状量 ${holeRebuild.rebuiltShapes}`,
    `连桥重建：矩形 ${bridgeRebuild.rectsBefore}→${bridgeRebuild.rectsAfter}，新增 ${bridgeRebuild.rectsAdded.length} / 删除 ${bridgeRebuild.rectsRemoved.length}，重建形状量 ${bridgeRebuild.rebuiltShapes}`,
    `验收脚本 ${acceptanceMerged.steps.filter((s) => s.pass).length}/${acceptanceMerged.steps.length} 通过（合并路径）；格路径 ${acceptanceCells.steps.filter((s) => s.pass).length}/${acceptanceCells.steps.length}`,
  ];

  return {
    acceptanceMerged,
    acceptanceCells,
    canonicalEquivalence: {
      agree: canon.agree,
      diff: canon.diff,
      cellStop: rvFlat(canon.cell.stop),
      mergedStop: rvFlat(canon.merged.stop),
    },
    drillSweep: { cell: drillCell, merged: drillMerged, agree: drillAgree },
    holeEdit: holeRebuild,
    bridgeEdit: bridgeRebuild,
    bakeAfterEdits: { cells: bake2.build.solidCellCount, rects: bake2.rects.length },
    liveSessionDemo: { spawnValid: spawnCheck.valid, afterCanonicalMove: rvFlat(session.pos), blocked: liveResult.blocked },
    lines,
  };
}

function ACCEPTANCE_SPAWN_RAV(): RatVec {
  return rv(ACCEPTANCE_SPAWN.x, ACCEPTANCE_SPAWN.y);
}

/** 供 UI/测试使用：在指定烘焙上跑验收脚本并返回报告。 */
export function runAcceptanceScript(bake: CollisionBake, strategy: 'cells' | 'merged' = 'merged'): ScriptRunReport {
  return PlaytestSession.runScript(bake, ACCEPTANCE_SCRIPT, strategy);
}

/** 断言演练报告满足题目全部硬指标（测试与自检共用；失败抛错）。 */
export function assertDrillReport(report: CollisionDrillReport): void {
  if (!report.canonicalEquivalence.agree) throw new Error(report.canonicalEquivalence.diff ?? '标准用例两路不一致');
  if (report.canonicalEquivalence.mergedStop !== '7/4, 1/2') {
    throw new Error(`标准移动停止点应为 7/4, 1/2，实际 ${report.canonicalEquivalence.mergedStop}`);
  }
  if (!report.drillSweep.agree) throw new Error('演练扫掠两路几何不一致');
  const c = report.drillSweep.cell;
  const m = report.drillSweep.merged;
  if (c.candidateCount !== 16 || c.checkedCount !== 16) {
    throw new Error(`大块墙扫掠格路径应候选/检查 16，实际 ${c.candidateCount}/${c.checkedCount}`);
  }
  if (m.candidateCount !== 1 || m.checkedCount !== 1) {
    throw new Error(`大块墙扫掠合并路径应候选/检查 1，实际 ${m.candidateCount}/${m.checkedCount}`);
  }
  if (m.stop !== '79/4, 29/2') throw new Error(`演练扫掠停止点错误: ${m.stop}`);
  if (JSON.stringify(m.blockingKeys) !== JSON.stringify(['20,14'])) {
    throw new Error(`演练扫掠阻挡格应为 20,14，实际 ${m.blockingKeys.join('|')}`);
  }
  if (report.holeEdit.rectsBefore !== 9 || report.holeEdit.rectsAfter !== 12) {
    throw new Error(`挖孔重建矩形数应为 9→12，实际 ${report.holeEdit.rectsBefore}→${report.holeEdit.rectsAfter}`);
  }
  if (report.holeEdit.rebuiltShapes !== 5 || report.holeEdit.changedCells !== 1) {
    throw new Error(`挖孔重建量应为 1 格改动 / 5 形状动（删 1 增 4），实际 ${report.holeEdit.changedCells} 格 / ${report.holeEdit.rebuiltShapes}`);
  }
  if (report.bridgeEdit.changedCells !== 9 || report.bridgeEdit.rebuiltShapes !== 3) {
    throw new Error(`连桥重建量应为 9 格改动 / 3 形状动，实际 ${report.bridgeEdit.changedCells} 格 / ${report.bridgeEdit.rebuiltShapes}`);
  }
  if (!report.acceptanceMerged.allPass) {
    const failed = report.acceptanceMerged.steps.filter((s) => !s.pass).map((s) => `${s.label}: ${s.detail}`);
    throw new Error(`验收脚本合并路径失败:\n${failed.join('\n')}`);
  }
  if (!report.acceptanceCells.allPass) {
    const failed = report.acceptanceCells.steps.filter((s) => !s.pass).map((s) => `${s.label}: ${s.detail}`);
    throw new Error(`验收脚本格路径失败:\n${failed.join('\n')}`);
  }
  if (!report.liveSessionDemo.spawnValid) throw new Error('标准出生点 (0,1/2) 应合法');
  if (report.liveSessionDemo.afterCanonicalMove !== '7/4, 1/2') {
    throw new Error(`实时会话标准移动后位置错误: ${report.liveSessionDemo.afterCanonicalMove}`);
  }
}

/** 便捷：把 Rat 文本对转成 RatVec（UI 层用）。 */
export function ratVecOfText(p: { x: string; y: string }): RatVec {
  return { x: Rat.parse(p.x), y: Rat.parse(p.y) };
}
