// 碰撞试玩的画布叠加层（由 CanvasStage 每帧调用，直接读 store 可变状态，不走 React）：
// 绘制烘焙碰撞矩形、出生点、悬停幽灵身体、请求线段（完整虚线）、实际行进段、
// 方形角色实际身体、首接触标记与阻挡格来源（图层名+格坐标），以及被新墙覆盖的暂停横幅。

import type { EditorStore } from '../editor/EditorStore';
import type { ViewTransform } from '../core/coords';
import { Rat } from '../core/collision/rat';

const BODY_HALF = Rat.HALF_BODY.toNumber(); // 1/4

function sxOf(wx: number, view: ViewTransform): number {
  return wx * view.scale + view.offsetX;
}
function syOf(wy: number, view: ViewTransform): number {
  return wy * view.scale + view.offsetY;
}

function worldRectScreen(
  x0: number, y0: number, x1: number, y1: number,
  view: ViewTransform,
): { left: number; top: number; w: number; h: number } {
  const left = sxOf(x0, view);
  const top = syOf(y0, view);
  return { left, top, w: (x1 - x0) * view.scale, h: (y1 - y0) * view.scale };
}

function drawLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  bg = 'rgba(16,19,28,0.82)',
): void {
  ctx.font = '11px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
  const padX = 5;
  const w = ctx.measureText(text).width + padX * 2;
  const h = 17;
  ctx.fillStyle = bg;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  const rx = x - w / 2;
  const ry = y - h - 6;
  ctx.beginPath();
  ctx.roundRect(rx, ry, w, h, 4);
  ctx.fill();
  ctx.globalAlpha = 0.55;
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, ry + h / 2 + 0.5);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  x0: number, y0: number, x1: number, y1: number,
  color: string,
): void {
  const ang = Math.atan2(y1 - y0, x1 - x0);
  const size = 9;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - size * Math.cos(ang - Math.PI / 7), y1 - size * Math.sin(ang - Math.PI / 7));
  ctx.lineTo(x1 - size * Math.cos(ang + Math.PI / 7), y1 - size * Math.sin(ang + Math.PI / 7));
  ctx.closePath();
  ctx.fill();
}

/** 绘制碰撞试玩叠加；仅在工具为 play 时生效。 */
export function drawPlaytestOverlay(
  ctx: CanvasRenderingContext2D,
  store: EditorStore,
  view: ViewTransform,
  cssW: number,
  cssH: number,
): void {
  if (store.tool !== 'play') return;
  const bake = store.collisionBake;
  const session = store.playSession;

  // ---- 1) 烘焙碰撞几何（精确合并矩形；与格并集完全相等） ----
  if (bake) {
    for (const r of bake.rects) {
      const rc = worldRectScreen(r.x0, r.y0, r.x1, r.y1, view);
      ctx.fillStyle = 'rgba(255, 96, 96, 0.10)';
      ctx.fillRect(rc.left, rc.top, rc.w, rc.h);
      ctx.strokeStyle = 'rgba(255, 120, 120, 0.55)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(rc.left + 0.5, rc.top + 0.5, rc.w - 1, rc.h - 1);
    }
    // 碰撞层为 0 时给一个提示角标。
    if (bake.rects.length === 0) {
      drawLabel(ctx, '当前没有碰撞实心格：在图层面板勾选图层的「盾」并把地形标为实心', cssW / 2, 70, '#e8b34b');
    }
  }

  // ---- 2) 编辑后覆盖角色的新墙：强高亮 + 暂停标记 ----
  if (session.status === 'invalid') {
    for (const b of session.invalidBlockers) {
      const rc = worldRectScreen(b.x, b.y, b.x + 1, b.y + 1, view);
      ctx.fillStyle = 'rgba(239, 106, 106, 0.42)';
      ctx.fillRect(rc.left, rc.top, rc.w, rc.h);
      ctx.strokeStyle = '#ff4d4d';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(rc.left + 1, rc.top + 1, rc.w - 2, rc.h - 2);
    }
    const bannerW = Math.min(680, cssW - 40);
    const bx = (cssW - bannerW) / 2;
    ctx.fillStyle = 'rgba(60, 16, 18, 0.92)';
    ctx.strokeStyle = '#ef6a6a';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(bx, 14, bannerW, 40, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffd7d7';
    ctx.font = '13px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('⚠ 角色已被新墙覆盖，试玩已暂停并标出生/位置无效（不自动瞬移）；请撤销/擦除新墙或重新指定出生点', cssW / 2, 34);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  // ---- 3) 出生点菱形 ----
  const spawn = session.spawn;
  const spx = sxOf(spawn.x.toNumber(), view);
  const spy = syOf(spawn.y.toNumber(), view);
  const spawnOk = session.status === 'ready';
  ctx.save();
  ctx.translate(spx, spy);
  ctx.rotate(Math.PI / 4);
  const ds = 7;
  ctx.fillStyle = spawnOk ? 'rgba(76,195,138,0.35)' : 'rgba(239,106,106,0.4)';
  ctx.strokeStyle = spawnOk ? '#4cc38a' : '#ef6a6a';
  ctx.lineWidth = 2;
  ctx.fillRect(-ds / 2, -ds / 2, ds, ds);
  ctx.strokeRect(-ds / 2, -ds / 2, ds, ds);
  ctx.restore();
  drawLabel(ctx, store.spawnPicking ? '点击画布指定新出生点…' : '出生点', spx, spy - 12, spawnOk ? '#7fe0b0' : '#ff9a9a');

  // ---- 4) 悬停幽灵身体（1/4 半边长方形） ----
  if (store.playHover && !store.spawnPicking) {
    const hx = sxOf(store.playHover.x.toNumber() - BODY_HALF, view);
    const hy = syOf(store.playHover.y.toNumber() - BODY_HALF, view);
    const hs = BODY_HALF * 2 * view.scale;
    ctx.fillStyle = 'rgba(91, 140, 255, 0.12)';
    ctx.strokeStyle = 'rgba(150, 180, 255, 0.8)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 3]);
    ctx.fillRect(hx, hy, hs, hs);
    ctx.strokeRect(hx, hy, hs, hs);
    ctx.setLineDash([]);
  }

  const last = store.lastSweep;

  // ---- 5) 最近一次请求线段（完整、含墙后终点） ----
  if (last) {
    const fx = sxOf(last.from.x.toNumber(), view);
    const fy = syOf(last.from.y.toNumber(), view);
    const tx = sxOf(last.to.x.toNumber(), view);
    const ty = syOf(last.to.y.toNumber(), view);
    ctx.strokeStyle = 'rgba(255, 217, 138, 0.9)';
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.lineTo(tx, ty);
    ctx.stroke();
    ctx.setLineDash([]);
    drawArrow(ctx, fx, fy, tx, ty, '#ffd98a');
    ctx.fillStyle = '#ffd98a';
    ctx.beginPath();
    ctx.arc(tx, ty, 3.5, 0, Math.PI * 2);
    ctx.fill();
    drawLabel(ctx, `请求线段 → (${last.to.x.toString()}, ${last.to.y.toString()})`, tx, ty + 14, '#ffd98a');

    // ---- 6) 实际行进段（起点 -> 精确停止点） ----
    const stx = sxOf(last.stop.x.toNumber(), view);
    const sty = syOf(last.stop.y.toNumber(), view);
    if (!(last.stop.x.eq(last.from.x) && last.stop.y.eq(last.from.y))) {
      ctx.strokeStyle = '#35e0c8';
      ctx.lineWidth = 3.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.lineTo(stx, sty);
      ctx.stroke();
      ctx.lineCap = 'butt';
    }

    // ---- 7) 首接触：阻挡格高亮 + 接触点 + 来源标签 ----
    if (last.contact) {
      const c = last.contact;
      for (const cell of c.blockingCells) {
        const rc = worldRectScreen(cell.x, cell.y, cell.x + 1, cell.y + 1, view);
        ctx.fillStyle = 'rgba(239, 106, 106, 0.30)';
        ctx.fillRect(rc.left, rc.top, rc.w, rc.h);
        ctx.strokeStyle = '#ff5d5d';
        ctx.lineWidth = 2.5;
        ctx.strokeRect(rc.left + 1.5, rc.top + 1.5, rc.w - 3, rc.h - 3);

        const cpx = sxOf(cell.contactPoint.x.toNumber(), view);
        const cpy = syOf(cell.contactPoint.y.toNumber(), view);
        ctx.fillStyle = '#ff3b3b';
        ctx.beginPath();
        ctx.arc(cpx, cpy, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        const layerNames = Array.from(new Set(cell.sources.map((s) => s.layerName))).join('/');
        const terrainNames = Array.from(new Set(cell.sources.map((s) => s.terrainName))).join('/');
        drawLabel(
          ctx,
          `阻挡格 (${cell.x},${cell.y}) · ${layerNames} · ${terrainNames}`,
          rc.left + rc.w / 2,
          rc.top - 2,
          '#ff8a8a',
        );
      }
      // 首接触中心标记（停止构型的角色中心）。
      const ccx = sxOf(c.center.x.toNumber(), view);
      const ccy = syOf(c.center.y.toNumber(), view);
      ctx.strokeStyle = '#ffd98a';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(ccx, ccy, 10, 0, Math.PI * 2);
      ctx.stroke();
      const faceText = c.corner ? '角点同时接触' : `首接触 ${c.faces.join('+')}`;
      drawLabel(ctx, `${faceText} t=${c.t.toString()}`, ccx + 46, ccy - 18, '#ffb84d');
    }
  }

  // ---- 8) 角色实际身体（轴对齐方形，半边长 1/4 格 = 边长 1/2 格） ----
  const pos = session.pos;
  const bx = sxOf(pos.x.toNumber() - BODY_HALF, view);
  const by = syOf(pos.y.toNumber() - BODY_HALF, view);
  const bs = BODY_HALF * 2 * view.scale;
  const bodyInvalid = session.status === 'invalid';
  ctx.fillStyle = bodyInvalid ? 'rgba(239,106,106,0.35)' : 'rgba(53, 224, 200, 0.32)';
  ctx.strokeStyle = bodyInvalid ? '#ff6b6b' : '#35e0c8';
  ctx.lineWidth = 2.2;
  ctx.fillRect(bx, by, bs, bs);
  ctx.strokeRect(bx + 0.5, by + 0.5, bs - 1, bs - 1);
  // 身体中心小点。
  const pcx = sxOf(pos.x.toNumber(), view);
  const pcy = syOf(pos.y.toNumber(), view);
  ctx.fillStyle = bodyInvalid ? '#ffd0d0' : '#d8fff8';
  ctx.beginPath();
  ctx.arc(pcx, pcy, 2.2, 0, Math.PI * 2);
  ctx.fill();
  drawLabel(
    ctx,
    `角色 ${pos.x.toString()}, ${pos.y.toString()}（半边长 1/4）`,
    pcx,
    by + bs + 16,
    bodyInvalid ? '#ff9a9a' : '#8ff2e4',
  );

  // ---- 9) 底部操作提示（位于底部 hint-bar 上方） ----
  ctx.font = '11.5px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(230,233,242,0.78)';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(
    store.spawnPicking
      ? '指定出生点模式：点击画布选择合法出生点（落在实心内部会被拒绝，贴边合法）'
      : '试玩：点击/拖拽 = 中心沿线段精确扫掠（高速不穿薄墙、不滑步）· 方向键/WASD 步进 1 格 · 右侧面板可输入有理坐标 / 重放验收脚本',
    14,
    cssH - 46,
  );
}
