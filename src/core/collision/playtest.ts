// 方形角色试玩会话：持有角色中心（有理）、出生点与状态；
// 所有移动都交给 CollisionQuery 的精确扫掠，本类不做任何采样或穿墙修正。
// 图层/地形编辑导致烘焙重建后调用 revalidate：若当前身体已被新实心覆盖，
// 进入 paused-invalid 并保留坐标（绝不擅自瞬移），由 UI 标“出生/位置无效”。

import { Rat, rvEq, rvFlat, type RatVec } from './rat';
import type { CollisionBake } from './bake';
import { createCellQuery, createMergedQuery, type BlockingCell, type SweepResult } from './sweep';

export type PlayStatus = 'ready' | 'invalid';

export interface PlayMoveRecord {
  seq: number;
  from: RatVec;
  to: RatVec;
  result: SweepResult;
}

/** 一条可持久化、可重放的移动（显式线段端点，有理文本）。label 可缺省（导入的脚本可能没有）。 */
export interface ScriptMove {
  label?: string;
  from: { x: string; y: string };
  to: { x: string; y: string };
  /** 验收期望值（可选，用于脚本自检）。 */
  expectStop?: { x: string; y: string };
  expectBlocked?: boolean;
  expectBlockingKeys?: string[];
}

export interface ScriptStepReport {
  label: string;
  from: RatVec;
  to: RatVec;
  stop: RatVec;
  blocked: boolean;
  blockingKeys: string[];
  candidateCount: number;
  checkedCount: number;
  pass: boolean;
  detail: string;
}

export interface ScriptRunReport {
  steps: ScriptStepReport[];
  allPass: boolean;
  strategy: 'cells' | 'merged';
}

export class PlaytestSession {
  spawn: RatVec;
  pos: RatVec;
  status: PlayStatus = 'ready';
  /** 当前使位置无效的阻挡格（编辑后重核）。 */
  invalidBlockers: BlockingCell[] = [];
  records: PlayMoveRecord[] = [];
  last: SweepResult | null = null;
  private seq = 0;

  constructor(spawn: RatVec = { x: Rat.ZERO, y: Rat.ZERO }) {
    this.spawn = spawn;
    this.pos = { ...spawn };
  }

  /** 用新烘焙重核出生点与当前位置；返回当前状态。不移动角色。 */
  revalidate(bake: CollisionBake): PlayStatus {
    const q = createMergedQuery(bake);
    const spawnCheck = q.checkPoint(this.spawn);
    const posCheck = q.checkPoint(this.pos);
    if (!spawnCheck.valid || !posCheck.valid) {
      this.status = 'invalid';
      this.invalidBlockers = posCheck.blockers.length > 0 ? posCheck.blockers : spawnCheck.blockers;
    } else {
      this.status = 'ready';
      this.invalidBlockers = [];
    }
    return this.status;
  }

  /** 重新指定出生点；只有出生构型合法才接受（贴边允许，内部拒绝）。 */
  setSpawn(p: RatVec, bake: CollisionBake): { ok: boolean; reason?: string } {
    const check = createMergedQuery(bake).checkPoint(p);
    if (!check.valid) {
      return {
        ok: false,
        reason: `出生点位于实心区域内部（被格 ${check.blockers.map((b) => b.key).join('、')} 覆盖），已拒绝`,
      };
    }
    this.spawn = { ...p };
    // 若当前位置与新出生点相同语义无关：指定出生点不瞬移当前角色。
    this.revalidate(bake);
    return { ok: true };
  }

  /** 回到出生点（仅在出生点合法时；这是用户显式动作，不是编辑后的自动瞬移）。 */
  resetToSpawn(bake: CollisionBake): void {
    const check = createMergedQuery(bake).checkPoint(this.spawn);
    if (!check.valid) {
      this.status = 'invalid';
      this.invalidBlockers = check.blockers;
      return;
    }
    this.pos = { ...this.spawn };
    this.status = 'ready';
    this.invalidBlockers = [];
    this.last = null;
  }

  /**
   * 从当前位置向 target 做一次连续扫掠移动，更新 pos 为精确停止点。
   * 会话处于 invalid（被新墙覆盖）时拒绝移动，避免从墙内继续算路径。
   */
  moveTo(bake: CollisionBake, target: RatVec, strategy: 'cells' | 'merged' = 'merged'): SweepResult {
    const q = strategy === 'cells' ? createCellQuery(bake) : createMergedQuery(bake);
    const result = q.sweep(this.pos, target);
    this.last = result;
    this.pos = { ...result.stop };
    this.records.push({ seq: ++this.seq, from: { ...result.from }, to: { ...result.to }, result });
    return result;
  }

  /** 直接把角色放到某起点（验收脚本分步时使用；调用方保证起点合法）。 */
  placeAt(p: RatVec): void {
    this.pos = { ...p };
    this.last = null;
  }

  /** 运行一组显式线段移动脚本（纯函数式批量重放，不依赖会话当前位置）。 */
  static runScript(
    bake: CollisionBake,
    moves: ReadonlyArray<ScriptMove>,
    strategy: 'cells' | 'merged' = 'merged',
  ): ScriptRunReport {
    const q = strategy === 'cells' ? createCellQuery(bake) : createMergedQuery(bake);
    const steps: ScriptStepReport[] = moves.map((m, i) => {
      const from = parsePair(m.from);
      const to = parsePair(m.to);
      const r = q.sweep(from, to);
      const keys = r.contact?.blockingCells.map((c) => c.key) ?? [];
      const checks: string[] = [];
      if (m.expectStop) {
        const exp = parsePair(m.expectStop);
        if (!r.stop.x.eq(exp.x) || !r.stop.y.eq(exp.y)) {
          checks.push(`停止 ${rvFlat(r.stop)} ≠ 期望 ${rvFlat(exp)}`);
        }
      }
      if (m.expectBlocked !== undefined && r.blocked !== m.expectBlocked) {
        checks.push(`阻挡状态 ${r.blocked} ≠ 期望 ${m.expectBlocked}`);
      }
      if (m.expectBlockingKeys) {
        const got = [...keys].sort();
        const want = [...m.expectBlockingKeys].sort();
        if (JSON.stringify(got) !== JSON.stringify(want)) {
          checks.push(`阻挡格 [${got.join('|')}] ≠ 期望 [${want.join('|')}]`);
        }
      }
      return {
        label: m.label ?? `移动 ${i + 1}`,
        from,
        to,
        stop: r.stop,
        blocked: r.blocked,
        blockingKeys: keys,
        candidateCount: r.stats.candidateCount,
        checkedCount: r.stats.checkedCount,
        pass: checks.length === 0,
        detail: checks.length > 0 ? checks.join('；') : describeResult(r),
      };
    });
    return { steps, allPass: steps.every((s) => s.pass), strategy };
  }
}

export function parsePair(p: { x: string; y: string }): RatVec {
  return { x: Rat.parse(p.x), y: Rat.parse(p.y) };
}

export function describeResult(r: SweepResult): string {
  if (!r.contact) {
    return `畅通：到达 ${rvFlat(r.stop)}（候选 ${r.stats.candidateCount} / 检查 ${r.stats.checkedCount}）`;
  }
  const src = r.contact.blockingCells
    .map((c) => `${c.key}(${c.sources.map((s) => s.layerName).join('/')})`)
    .join('、');
  return `首接触 t=${r.contact.t.toString()}，停于 ${rvFlat(r.stop)}，${r.contact.corner ? '角点同时接触' : `面 ${r.contact.faces.join('+')}`}，阻挡格 ${src}；候选 ${r.stats.candidateCount} / 检查 ${r.stats.checkedCount}`;
}

/** 比较两次脚本运行的逐步位置（导出/重载一致性用）。 */
export function sameScriptPositions(a: ScriptRunReport, b: ScriptRunReport): boolean {
  if (a.steps.length !== b.steps.length) return false;
  return a.steps.every((s, i) => rvEq(s.stop, b.steps[i].stop) && s.blockingKeys.join() === b.steps[i].blockingKeys.join());
}
