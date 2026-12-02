import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Rat, rv, rvFlat } from '../src/core/collision/rat';
import {
  buildCollisionBake,
  parseCollisionBake,
  serializeCollisionBake,
} from '../src/core/collision/bake';
import {
  createCellQuery,
  createMergedQuery,
  createBakeQuery,
  assertTwoPathsAgree,
} from '../src/core/collision/sweep';
import { PlaytestSession, sameScriptPositions } from '../src/core/collision/playtest';
import {
  ACCEPTANCE_SCRIPT,
  CANONICAL_FROM,
  CANONICAL_STOP,
  CANONICAL_TO,
  CORNER_FROM,
  CORNER_STOP,
  CORNER_TO,
  HUG_POS,
  LEAVE_TO,
  SLIDE_TO,
  createCollisionDrillProject,
  runCollisionDrill,
  assertDrillReport,
} from '../src/core/collision/scenario';
import { serializeProject, parseProjectFile } from '../src/core/serialize';
import { SceneModel } from '../src/core/model';
import { HistoryStack } from '../src/core/history';

/** 用最小工程构造一块指定格集合的碰撞烘焙（地形 wall 实心、单层碰撞）。 */
function bakeFromCells(cells: Record<string, string>, opts: { solid?: boolean; layerVisible?: boolean } = {}) {
  const data = createCollisionDrillProject();
  // 替换为单一层、单一 wall 地形，格集合由用例给定。
  data.layers = [
    {
      id: 'L', name: 'L', visible: opts.layerVisible ?? true, opacity: 1,
      collision: true, cells: { ...cells },
    },
  ];
  data.terrains = [{ id: 'wall', name: '墙', color: '#fff', solid: opts.solid ?? true, mapping: Array.from({ length: 16 }, (_, i) => i) }];
  data.playtest = undefined;
  return buildCollisionBake(data);
}

test('Rat 有理运算精确：7/4 这类结果不靠浮点', () => {
  const h = Rat.HALF_BODY;
  assert.equal(h.toString(), '1/4');
  const stopX = Rat.of(2).sub(h); // 墙左界 2 - 1/4
  assert.equal(stopX.toString(), '7/4');
  assert.ok(stopX.eq(Rat.parse('1.75')));
  assert.equal(Rat.parse('-1/2').add(Rat.parse('3/4')).toString(), '1/4');
  assert.equal(Rat.parse('0.35').mul(Rat.of(5)).toString(), '7/4');
  assert.equal(Rat.of(175, 100).toString(), '7/4');
  // floor 负侧语义
  assert.equal(Rat.parse('-0.25').floor(), -1n);
  assert.equal(Rat.parse('1.25').floor(), 1n);
});

test('题目标准用例：单格墙 [2,3]×[0,1]，(0,1/2)→(5,1/2) 止于 (7/4,1/2)', () => {
  const bake = bakeFromCells({ '2,0': 'wall' });
  for (const factory of [createMergedQuery, createCellQuery, createBakeQuery]) {
    const q = factory(bake);
    const r = q.sweep(CANONICAL_FROM, CANONICAL_TO);
    assert.equal(r.blocked, true);
    assert.ok(r.stop.x.eq(CANONICAL_STOP.x) && r.stop.y.eq(CANONICAL_STOP.y),
      `路径 ${q.strategy} 停止点应为 (7/4,1/2)，实际 ${r.stop.x.toString()},${r.stop.y.toString()}`);
    assert.equal(r.travelT.toString(), '7/20');
    assert.deepEqual(r.contact?.faces, ['x-']);
    assert.equal(r.contact?.blockingCells.map((c) => c.key).join(','), '2,0');
    assert.equal(r.contact?.blockingCells[0].sources[0].layerId, 'L');
    // 身体在停止构型只与墙边界接触：身体右缘恰为 x=2。
    const bodyRight = r.stop.x.add(Rat.HALF_BODY);
    assert.ok(bodyRight.eq(Rat.of(2)));
  }
});

test('高速长拖：终点在墙后 (100,1/2) 也不能穿越，仍止于 (7/4,1/2)', () => {
  const bake = bakeFromCells({ '2,0': 'wall' });
  const r = createMergedQuery(bake).sweep(CANONICAL_FROM, rv('100', '1/2'));
  assert.equal(r.blocked, true);
  assert.ok(r.stop.x.eq(Rat.of(7, 4)));
  assert.equal(r.travelT.toString(), '7/400');
  // 终点本身落在墙后远处，请求段确实覆盖整段。
  assert.ok(r.to.x.gt(Rat.of(10)));
});

test('角点同时接触：双格墙斜线逼近在 t=1/2 同时接触两格，停于 (47/4,9/4)', () => {
  const bake = bakeFromCells({ '11,1': 'wall', '12,2': 'wall' });
  const equiv = assertTwoPathsAgree(bake, CORNER_FROM, CORNER_TO);
  assert.ok(equiv.agree, equiv.diff ?? '两路不一致');
  const r = equiv.merged;
  assert.equal(r.blocked, true);
  assert.ok(r.stop.x.eq(CORNER_STOP.x) && r.stop.y.eq(CORNER_STOP.y),
    `角点停止点错误: ${r.stop.x.toString()},${r.stop.y.toString()}`);
  assert.equal(r.contact?.corner, true);
  assert.equal(r.contact?.simultaneousShapes, 2);
  assert.deepEqual(r.contact?.blockingCells.map((c) => c.key).sort(), ['11,1', '12,2']);
  assert.equal(r.travelT.toString(), '1/2');
});

test('贴边位置反向离开与沿边滑行都放行（接触后向外/沿边允许）', () => {
  const bake = bakeFromCells({ '2,0': 'wall' });
  const q = createMergedQuery(bake);
  // 起始恰在接触边界 (7/4,1/2)（身体右缘=2）。
  const check = q.checkPoint(HUG_POS);
  assert.equal(check.valid, true, '贴边出生/站位应合法');

  const leave = q.sweep(HUG_POS, LEAVE_TO);
  assert.equal(leave.blocked, false);
  assert.ok(leave.stop.x.eq(LEAVE_TO.x) && leave.stop.y.eq(LEAVE_TO.y));

  const slide = q.sweep(HUG_POS, SLIDE_TO);
  assert.equal(slide.blocked, false, '沿墙面向角点滑行不应被拦');
  assert.ok(slide.stop.y.eq(SLIDE_TO.y));

  // 反向再向墙内走：t=0 即阻挡，位置不变（本次不滑移）。
  const backIn = q.sweep(HUG_POS, CANONICAL_TO);
  assert.equal(backIn.blocked, true);
  assert.ok(backIn.stop.x.eq(HUG_POS.x) && backIn.stop.y.eq(HUG_POS.y));
  assert.equal(backIn.travelT.toString(), '0');
});

test('出生点在实心内部被拒绝；贴边允许；会话 setSpawn 校验', () => {
  const bake = bakeFromCells({ '2,0': 'wall' });
  const q = createBakeQuery(bake);
  const inside = q.checkPoint(rv('2.5', '0.5')); // 墙格中心
  assert.equal(inside.valid, false);
  assert.deepEqual(inside.blockers.map((b) => b.key), ['2,0']);
  const edge = q.checkPoint(rv('7/4', '1/2'));
  assert.equal(edge.valid, true);

  const session = new PlaytestSession(rv('2.5', '0.5'));
  const r0 = session.revalidate(bake);
  assert.equal(r0, 'invalid');
  assert.equal(session.pos.x.toString(), '5/2'); // 重核不瞬移（2.5 精确分数为 5/2）

  const rejected = session.setSpawn(rv('2.5', '0.5'), bake);
  assert.equal(rejected.ok, false);
  const accepted = session.setSpawn(rv('0', '1/2'), bake);
  assert.equal(accepted.ok, true);
  // 指定出生点不擅自瞬移当前角色：旧位置仍在墙内，状态保持 invalid。
  assert.equal(session.status, 'invalid');
  assert.ok(session.spawn.y.eq(Rat.HALF));
  // 用户显式“回到出生点”后恢复 ready，位置精确等于出生点。
  session.resetToSpawn(bake);
  assert.equal(session.status, 'ready');
  assert.ok(session.pos.x.eq(Rat.ZERO) && session.pos.y.eq(Rat.HALF));
});

test('两条查询路径在整套验收脚本上几何一致且 6 条移动全部符合期望', () => {
  const project = createCollisionDrillProject();
  const bake = buildCollisionBake(project);
  const merged = PlaytestSession.runScript(bake, ACCEPTANCE_SCRIPT, 'merged');
  const cells = PlaytestSession.runScript(bake, ACCEPTANCE_SCRIPT, 'cells');
  assert.ok(merged.allPass, merged.steps.filter((s) => !s.pass).map((s) => s.detail).join('；'));
  assert.ok(cells.allPass, cells.steps.filter((s) => !s.pass).map((s) => s.detail).join('；'));
  assert.ok(sameScriptPositions(merged, cells), '两路脚本逐步位置应相同');
  // 逐条核对关键数字。
  assert.equal(rvFlat(merged.steps[0].stop), '7/4, 1/2');
  assert.deepEqual(merged.steps[0].blockingKeys, ['2,0']);
  assert.equal(rvFlat(merged.steps[2].stop), '47/4, 9/4');
  assert.deepEqual(merged.steps[2].blockingKeys.sort(), ['11,1', '12,2']);
  assert.equal(merged.steps[3].blocked, false);
  assert.equal(merged.steps[5].blocked, false);
});

test('演练指标真实记录：大块墙 16 小盒 vs 1 矩形；挖孔/连桥重建量', () => {
  const report = runCollisionDrill();
  assertDrillReport(report); // 内含全部精确断言
  assert.equal(report.drillSweep.cell.candidateCount, 16);
  assert.equal(report.drillSweep.cell.checkedCount, 16);
  assert.equal(report.drillSweep.merged.candidateCount, 1);
  assert.equal(report.drillSweep.merged.checkedCount, 1);
  assert.equal(report.drillSweep.merged.candidates[0].shapeId, 'rect[20,10..36,19]');
  assert.equal(report.holeEdit.changedCells, 1);
  assert.equal(report.holeEdit.rectsBefore, 9);
  assert.equal(report.holeEdit.rectsAfter, 12);
  assert.equal(report.holeEdit.rebuiltShapes, 5);
  assert.equal(report.bridgeEdit.changedCells, 9);
  assert.equal(report.bridgeEdit.rebuiltShapes, 3);
  assert.ok(report.acceptanceMerged.allPass);
});

test('合并矩形是精确划分：内部不重叠、并集相等、无跨洞包围盒', () => {
  const report = runCollisionDrill();
  const project = createCollisionDrillProject();
  const model = new SceneModel(project);
  // 挖孔 + 连桥后的最终烘焙。
  model.commitBatch('col-main', new Map([['55,4', null]]));
  const bridge = new Map<string, string | null>();
  for (let x = 31; x <= 39; x++) bridge.set(`${x},40`, 'col-wall');
  model.commitBatch('col-main', bridge);
  const bake = buildCollisionBake(project);

  // 1) 每个矩形覆盖的格都在实心格表中。
  for (const r of bake.rects) {
    for (let y = r.cellMinY; y <= r.cellMaxY; y++) {
      for (let x = r.cellMinX; x <= r.cellMaxX; x++) {
        assert.ok(bake.cells[`${x},${y}`], `矩形 ${r.id} 覆盖了非实心格 ${x},${y}（跨洞冒充）`);
      }
    }
  }
  // 2) 矩形内部互不重叠（按格计数不重复）。
  const seen = new Set<string>();
  for (const r of bake.rects) {
    for (let y = r.cellMinY; y <= r.cellMaxY; y++) {
      for (let x = r.cellMinX; x <= r.cellMaxX; x++) {
        const k = `${x},${y}`;
        assert.ok(!seen.has(k), `格 ${k} 被多个合并矩形覆盖`);
        seen.add(k);
      }
    }
  }
  // 3) 并集格数与 cells 表一致。
  assert.equal(seen.size, Object.keys(bake.cells).length);
  // 4) 孔格 (55,4) 不在任何矩形内；且不存在包围孔的大矩形。
  assert.ok(!bake.cells['55,4']);
  assert.ok(!bake.rects.some((r) => r.cellMinX <= 55 && r.cellMaxX >= 55 && r.cellMinY <= 4 && r.cellMaxY >= 4 &&
    !(r.cellMinX === 55 && r.cellMinY === 4)));
  void report;
});

test('烘焙产物 JSON 保存格来源，重载后查询接口跑出相同位置', () => {
  const bake = bakeFromCells({ '2,0': 'wall' });
  const text = serializeCollisionBake(bake);
  const loaded = parseCollisionBake(text);
  assert.equal(loaded.cells['2,0'][0].layerId, 'L');
  assert.equal(loaded.rects[0].id, 'rect[2,0..3,1]');
  const r1 = createBakeQuery(bake).sweep(CANONICAL_FROM, CANONICAL_TO);
  const r2 = createBakeQuery(loaded).sweep(CANONICAL_FROM, CANONICAL_TO);
  assert.ok(r1.stop.x.eq(r2.stop.x) && r1.stop.y.eq(r2.stop.y));
  assert.deepEqual(r2.contact?.blockingCells.map((c) => c.key), ['2,0']);
});

test('工程导出/导入（含碰撞配置与演练脚本）后重放同一组移动得到相同位置', () => {
  const project = createCollisionDrillProject();
  const bakeBefore = buildCollisionBake(project);
  const runBefore = PlaytestSession.runScript(bakeBefore, ACCEPTANCE_SCRIPT);
  const json = serializeProject(project);
  const reloaded = parseProjectFile(json);
  const bakeAfter = buildCollisionBake(reloaded);
  const script = reloaded.playtest?.script ?? [];
  assert.equal(script.length, ACCEPTANCE_SCRIPT.length);
  const runAfter = PlaytestSession.runScript(bakeAfter, script);
  assert.ok(sameScriptPositions(runBefore, runAfter));
  assert.ok(runAfter.allPass);
  // collision/solid 字段确实进入工程文件。
  assert.match(json, /"collision": true/);
  assert.match(json, /"solid": true/);
});

test('隐藏碰撞层眼睛不改变碰撞；撤销开孔经历史栈恢复几何', () => {
  const project = createCollisionDrillProject();
  const bakeOn = buildCollisionBake(project);
  for (const l of project.layers) l.visible = false;
  const bakeOff = buildCollisionBake(project);
  assert.equal(bakeOff.build.solidCellCount, bakeOn.build.solidCellCount);
  assert.deepEqual(
    bakeOff.rects.map((r) => r.id).sort(),
    bakeOn.rects.map((r) => r.id).sort(),
  );

  const model = new SceneModel(project);
  const history = new HistoryStack();
  const changes = model.commitBatch('col-main', new Map([['55,4', null]]));
  history.push({ label: '挖孔', changes, layerIds: ['col-main'] });
  assert.equal(buildCollisionBake(project).rects.length, 12);
  const entry = history.popUndo()!;
  model.applyChanges(entry.changes, 'undo');
  const restored = buildCollisionBake(project);
  assert.equal(restored.rects.length, 9);
  assert.ok(restored.cells['55,4']);
});

test('编辑把角色当前位置盖住：revalidate 标记 invalid 且坐标不变（不瞬移）', () => {
  // 初始空碰撞：角色站在 (2.5,0.5)。
  const data = createCollisionDrillProject();
  data.layers = [{ id: 'L', name: 'L', visible: true, opacity: 1, collision: true, cells: {} }];
  data.terrains = [{ id: 'wall', name: '墙', color: '#fff', solid: true, mapping: Array.from({ length: 16 }, (_, i) => i) }];
  data.playtest = undefined;
  let bake = buildCollisionBake(data);
  const session = new PlaytestSession(rv('2.5', '0.5'));
  assert.equal(session.revalidate(bake), 'ready');

  // 作者在角色身上新画一格墙 (2,0)（模拟图层编辑后的重烤）。
  const model = new SceneModel(data);
  model.commitBatch('L', new Map([['2,0', 'wall']]));
  bake = buildCollisionBake(data);
  const status = session.revalidate(bake);
  assert.equal(status, 'invalid');
  assert.equal(session.pos.x.toString(), '5/2'); // 坐标保持（2.5=5/2），未被瞬移
  assert.ok(session.invalidBlockers.some((b) => b.key === '2,0'));
  // 撤销该墙后重核恢复 ready。
  model.commitBatch('L', new Map([['2,0', null]]));
  bake = buildCollisionBake(data);
  assert.equal(session.revalidate(bake), 'ready');
});
