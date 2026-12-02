import { useState } from 'react';
import { useStore } from '../editor/useStore';
import { Icon } from './Icon';
import { rvFlat } from '../core/collision/rat';
import { describeResult } from '../core/collision/playtest';

/** 方形角色碰撞试玩面板：状态 / 移动控制 / 验收脚本 / 首接触与来源 / 烘焙与查询指标。 */
export function PlaytestPanel() {
  const store = useStore();
  const [xText, setXText] = useState('');
  const [yText, setYText] = useState('');

  const data = store.model?.data;
  const bake = store.collisionBake;
  const session = store.playSession;
  const last = store.lastSweep;
  const invalid = store.collisionStatus === 'invalid';
  const collisionLayers = data?.layers.filter((l) => l.collision) ?? [];
  const solidTerrains = data?.terrains.filter((t) => t.solid) ?? [];
  const rebuild = store.collisionRebuild;
  const drill = store.drillReport;

  const submitRational = () => {
    if (!xText.trim() || !yText.trim()) {
      store.showToast('请填写目标中心的有理坐标（整数 / 小数 / a/b 分数）', 'error');
      return;
    }
    store.playMoveByText(xText, yText);
  };

  return (
    <section className="section play-section">
      <div className="section-head">
        <span>
          <Icon name="play" style={{ width: 14, height: 14, verticalAlign: '-2px', marginRight: 6 }} />
          方形角色试玩（半边长 1/4 · 有理坐标 · 连续扫掠）
        </span>
      </div>
      <div className="section-body">
        {/* 状态条 */}
        <div className={`play-status ${invalid ? 'invalid' : 'ready'}`}>
          <Icon name={invalid ? 'warning' : 'check'} style={{ width: 15, height: 15 }} />
          <div>
            <div className="play-status-title">
              {invalid ? '已暂停：角色被新墙覆盖 / 出生无效' : '试玩运行中'}
            </div>
            <div className="play-status-sub">
              角色中心 <code>{rvFlat(session.pos)}</code> · 出生点 <code>{rvFlat(session.spawn)}</code>
            </div>
            {invalid && session.invalidBlockers.length > 0 && (
              <div className="play-blocker-keys">
                覆盖格：{session.invalidBlockers.map((b) => b.key).join('、')}
                （不自动瞬移；撤销/擦除新墙或重新指定出生点后自动重核）
              </div>
            )}
          </div>
        </div>

        {/* 场景与烘焙 */}
        <div className="play-action-grid">
          <button className="btn primary" onClick={() => store.loadCollisionPlayground()} title="载入含标准墙/角点/大块墙/长廊/单格孔的验收工程">
            <Icon name="spark" /> 载入碰撞试玩场
          </button>
          <button className="btn" onClick={() => store.playRunAcceptance()}>
            <Icon name="step" /> 重放验收脚本
          </button>
          <button className="btn" onClick={() => store.runCollisionDrillReport()}>
            <Icon name="grid" /> 演练指标
          </button>
          <button className="btn" onClick={() => store.exportCollisionBake()} disabled={!bake}>
            <Icon name="download" /> 导出碰撞烘焙
          </button>
        </div>

        <div className="play-config-line">
          <Icon name="shield" style={{ width: 13, height: 13, color: '#b7a6ff' }} />
          碰撞层：{collisionLayers.length ? collisionLayers.map((l) => `「${l.name}」${l.visible ? '' : '(画面已隐藏仍生效)'}`).join('、') : '无（在图层面板点盾图标选择）'}
        </div>
        <div className="play-config-line">
          <Icon name="target" style={{ width: 13, height: 13, color: '#7fd0ff' }} />
          实心地形：{solidTerrains.length ? solidTerrains.map((t) => `「${t.name}」`).join('、') : '无（在地形面板切换实心/可走）'}
          {bake ? ` · 烘焙 ${bake.build.solidCellCount} 格 / ${bake.rects.length} 矩形` : ''}
        </div>

        {/* 移动控制 */}
        <div className="play-move-row">
          <div className="dpad" aria-label="方向步进">
            <button className="dpad-btn up" title="上（-y）" onClick={() => store.playNudge(0, -1)}>↑</button>
            <button className="dpad-btn left" title="左（-x）" onClick={() => store.playNudge(-1, 0)}>←</button>
            <button className="dpad-btn down" title="下（+y）" onClick={() => store.playNudge(0, 1)}>↓</button>
            <button className="dpad-btn right" title="右（+x）" onClick={() => store.playNudge(1, 0)}>→</button>
          </div>
          <div className="play-rational">
            <div className="play-input-row">
              <label>X</label>
              <input className="num-input" value={xText} placeholder="如 7/4 或 1.75" onChange={(e) => setXText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submitRational()} />
              <label>Y</label>
              <input className="num-input" value={yText} placeholder="如 1/2" onChange={(e) => setYText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submitRational()} />
              <button className="btn" onClick={submitRational}>移动</button>
            </div>
            <div className="play-spawn-row">
              <button className={`btn ${store.spawnPicking ? 'primary' : ''}`} onClick={() => store.toggleSpawnPicking()}>
                <Icon name="target" /> {store.spawnPicking ? '点击画布选点中…' : '指定出生点'}
              </button>
              <button className="btn" onClick={() => store.playResetToSpawn()}>
                <Icon name="reset" /> 回到出生点
              </button>
            </div>
            <p className="atlas-hint" style={{ margin: '6px 0 0' }}>
              也可直接在画布点击/拖拽：端点吸附到 1/4 格；每次移动都是中心沿整条线段的精确扫掠，
              停在接触边界且本次不滑移；贴边向外或沿边移动放行。
            </p>
          </div>
        </div>

        {/* 最近一次扫掠读数 */}
        {last && (
          <div className={`play-sweep-card ${last.blocked ? 'hit' : 'free'}`}>
            <div className="play-sweep-title">
              {last.blocked ? <Icon name="warning" style={{ width: 14, height: 14 }} /> : <Icon name="check" style={{ width: 14, height: 14 }} />}
              最近扫掠（{last.strategy === 'merged' ? '合并矩形查询' : '逐格查询'}）
            </div>
            <div className="play-sweep-line">
              请求段 <code>{rvFlat(last.from)} → {rvFlat(last.to)}</code>
            </div>
            <div className="play-sweep-line">
              实际停止 <code className={last.blocked ? 'stop-hit' : ''}>{rvFlat(last.stop)}</code>
              {last.contact ? <> · 接触时刻 t=<code>{last.contact.t.toString()}</code> · {last.contact.corner ? '角点同时接触' : `面 ${last.contact.faces.join('+') || '内部'}`}</> : ' · 全程畅通'}
            </div>
            {last.contact && last.contact.blockingCells.length > 0 && (
              <div className="play-sweep-line blockers">
                阻挡格来源：
                {last.contact.blockingCells.map((c) => (
                  <span key={c.key} className="blocker-chip" title={c.sources.map((s) => `${s.layerName}/${s.terrainName}`).join('；')}>
                    {c.key}
                    <em>{Array.from(new Set(c.sources.map((s) => s.layerName))).join('/')}</em>
                  </span>
                ))}
              </div>
            )}
            <div className="play-sweep-line metrics">
              候选形状 <strong>{last.stats.candidateCount}</strong> · 实际检查 <strong>{last.stats.checkedCount}</strong> · 命中 {last.stats.hitShapeCount}
              <span className="index-info" title={last.stats.indexInfo}>{last.stats.indexInfo}</span>
            </div>
            <details className="candidate-details">
              <summary>候选形状（{last.candidates.length}）与逐项检查</summary>
              <ul>
                {last.candidates.map((c) => (
                  <li key={c.shapeId}>
                    <code>{c.shapeId}</code>
                    <span className="cand-rect">
                      [{c.rect.x0.toString()},{c.rect.y0.toString()}..{c.rect.x1.toString()},{c.rect.y1.toString()}]
                    </span>
                    {(() => {
                      const chk = last.checks.find((k) => k.shapeId === c.shapeId);
                      return chk?.contact
                        ? <span className="chk hit">命中 tc={chk.tc} {chk.faces.join('+')}</span>
                        : <span className="chk miss">未阻挡{chk?.interiorRange ? ` 内部区间${chk.interiorRange}` : ''}</span>;
                    })()}
                  </li>
                ))}
                {last.candidates.length === 0 && <li className="text-faint">空间查询无候选（扫掠体不接触任何碰撞形状）</li>}
              </ul>
              <p className="atlas-hint" style={{ marginBottom: 0 }}>{describeResult(last)}</p>
            </details>
          </div>
        )}

        {/* 验收脚本结果 */}
        {store.scriptRun && (
          <div className="script-card">
            <div className="play-sweep-title">
              验收脚本 {store.scriptRun.steps.filter((s) => s.pass).length}/{store.scriptRun.steps.length} 通过
              <span className={store.scriptRun.allPass ? 'tag-ok' : 'tag-fail'}>
                {store.scriptRun.allPass ? '全部符合期望' : '存在不符'}
              </span>
            </div>
            <ol className="script-steps">
              {store.scriptRun.steps.map((s, i) => (
                <li key={i} className={s.pass ? 'pass' : 'fail'}>
                  <span className="script-icon">{s.pass ? '✓' : '✕'}</span>
                  <div>
                    <div className="script-label">{s.label}</div>
                    <div className="script-detail">
                      停止 <code>{rvFlat(s.stop)}</code> · 阻挡 [{s.blockingKeys.join('|') || '—'}] ·
                      候选 {s.candidateCount}/检查 {s.checkedCount}
                      {!s.pass && <div className="script-fail-reason">{s.detail}</div>}
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}

        {/* 编辑重建量 */}
        {rebuild && (
          <div className="rebuild-card">
            <div className="play-sweep-title">本次编辑的烘焙重建量</div>
            <div className="rebuild-line">
              原因：{rebuild.reason} · 改动格 {rebuild.changedCells}
            </div>
            <div className="rebuild-grid">
              <div><b>{rebuild.rectsBefore}</b><span>旧矩形</span></div>
              <div><b>{rebuild.rectsAfter}</b><span>新矩形</span></div>
              <div className="add"><b>+{rebuild.rectsAdded.length}</b><span>新增</span></div>
              <div className="del"><b>−{rebuild.rectsRemoved.length}</b><span>删除</span></div>
              <div><b>{rebuild.rebuiltShapes}</b><span>重建形状</span></div>
            </div>
            <details className="candidate-details">
              <summary>矩形 diff（id 由边界决定）</summary>
              <div className="diff-list">
                {rebuild.rectsAdded.map((id) => <div key={id} className="diff-add">+ {id}</div>)}
                {rebuild.rectsRemoved.map((id) => <div key={id} className="diff-del">− {id}</div>)}
                {rebuild.rectsAdded.length + rebuild.rectsRemoved.length === 0 && <div className="text-faint">几何未变（仅来源/选择变化）</div>}
              </div>
            </details>
          </div>
        )}

        {/* 演练指标（大块墙/长廊/单格孔） */}
        {drill && (
          <div className="drill-card">
            <div className="play-sweep-title">碰撞演练指标（题目场景实测）</div>
            <div className="drill-query-row">
              <div className="drill-path">
                <b>逐格路径</b>
                <span>候选 {drill.drillSweep.cell.candidateCount} / 实查 {drill.drillSweep.cell.checkedCount}</span>
                <code>停止 {drill.drillSweep.cell.stop} · 阻挡 {drill.drillSweep.cell.blockingKeys.join('|')}</code>
              </div>
              <div className="drill-path merged">
                <b>合并矩形路径</b>
                <span>候选 {drill.drillSweep.merged.candidateCount} / 实查 {drill.drillSweep.merged.checkedCount}</span>
                <code>停止 {drill.drillSweep.merged.stop} · 阻挡 {drill.drillSweep.merged.blockingKeys.join('|')}</code>
              </div>
            </div>
            <div className="drill-edit-line">
              挖孔 (55,4)：矩形 {drill.holeEdit.rectsBefore}→{drill.holeEdit.rectsAfter}，重建形状 {drill.holeEdit.rebuiltShapes}（{drill.holeEdit.expectedNote}）
            </div>
            <div className="drill-edit-line">
              9 格桥连两片长墙：矩形 {drill.bridgeEdit.rectsBefore}→{drill.bridgeEdit.rectsAfter}，重建形状 {drill.bridgeEdit.rebuiltShapes}
            </div>
            <details className="candidate-details">
              <summary>演练记录与候选形状</summary>
              <ul className="drill-lines">
                {drill.lines.map((l, i) => <li key={i}>{l}</li>)}
              </ul>
              <div className="diff-list">
                {drill.drillSweep.cell.candidates.map((c) => (
                  <div key={c.shapeId} className="diff-add">格候选 {c.shapeId} {c.rect}</div>
                ))}
                {drill.drillSweep.merged.candidates.map((c) => (
                  <div key={c.shapeId} className="diff-add">矩形候选 {c.shapeId} {c.rect}（层 {c.sourceLayers.join('/')}）</div>
                ))}
              </div>
            </details>
          </div>
        )}

        <p className="atlas-hint play-note">
          碰撞几何只有一套：逐格查询与合并矩形查询结果必须一致（自检/测试强制比对）；
          合并矩形是格并集的精确划分，不使用跨洞包围盒。撤销开孔、隐藏碰撞层眼睛、导入导出/恢复工程都不会改变碰撞许可。
        </p>
      </div>
    </section>
  );
}
