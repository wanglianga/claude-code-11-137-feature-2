import { useEffect } from 'react';
import { useStore } from './editor/useStore';
import { TopBar } from './components/TopBar';
import { CanvasStage } from './components/CanvasStage';
import { LayerPanel } from './components/LayerPanel';
import { TerrainPanel } from './components/TerrainPanel';
import { InspectorPanel } from './components/InspectorPanel';
import { StatsPanel } from './components/StatsPanel';
import { PlaytestPanel } from './components/PlaytestPanel';
import { ExportDialog } from './components/ExportDialog';
import { ProjectsDialog } from './components/ProjectsDialog';
import { SelfTestDialog } from './components/SelfTestDialog';
import { HelpDialog } from './components/HelpDialog';
import { Icon } from './components/Icon';

const TOOL_KEYS: Record<string, 'inspect' | 'brush' | 'rect' | 'erase' | 'pick' | 'pan' | 'play'> = {
  v: 'inspect',
  b: 'brush',
  r: 'rect',
  e: 'erase',
  i: 'pick',
  h: 'pan',
  p: 'play',
};

function isEditableTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

export function App() {
  const store = useStore();

  // 启动：恢复自动保存或生成演示工程。
  useEffect(() => {
    void store.init();
  }, [store]);

  // 全局快捷键。
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && store.modal) {
        store.setModal(null);
        return;
      }
      if (isEditableTarget(e.target)) return;

      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        store.redo();
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        if (!store.spacePan) store.setSpacePan(true);
        return;
      }
      if (mod || e.altKey) return;

      // 试玩工具下的方向键 / WASD：每次按键发出一条 1 格有理线段。
      if (store.tool === 'play') {
        const nudge: Record<string, [number, number]> = {
          ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
          w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0],
        };
        const mv = nudge[e.key];
        if (mv) {
          e.preventDefault();
          store.playNudge(mv[0], mv[1]);
          return;
        }
      }

      const tool = TOOL_KEYS[e.key.toLowerCase()];
      if (tool) {
        store.setTool(tool);
        return;
      }
      if (e.key.toLowerCase() === 'f') {
        store.resetView();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') store.setSpacePan(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [store]);

  if (!store.ready) {
    return (
      <div className="loading-screen">
        <div className="spinner" />
        <div className="loading-text">
          正在初始化正交瓦片场景编辑器…
          {store.initError ? `（${store.initError}）` : ''}
        </div>
      </div>
    );
  }

  return (
    <div className="app">
      <TopBar />
      <div className="workspace">
        <aside className="panel panel-left">
          <LayerPanel />
          <TerrainPanel />
        </aside>

        <CanvasStage />

        <aside className={`panel panel-right ${store.tool === 'play' ? 'panel-right-play' : ''}`}>
          {store.tool === 'play' && <PlaytestPanel />}
          <InspectorPanel />
          <StatsPanel />
        </aside>
      </div>

      {store.modal === 'export' && <ExportDialog />}
      {store.modal === 'projects' && <ProjectsDialog />}
      {store.modal === 'selftest' && <SelfTestDialog />}
      {store.modal === 'help' && <HelpDialog />}

      <div className="toast-stack">
        {store.toast && (
          <div key={store.toast.id} className={`toast ${store.toast.kind}`}>
            {store.toast.kind === 'ok' && <Icon name="check" style={{ width: 14, height: 14, display: 'inline', verticalAlign: '-2px', marginRight: 6 }} />}
            {store.toast.kind === 'error' && <Icon name="close" style={{ width: 14, height: 14, display: 'inline', verticalAlign: '-2px', marginRight: 6 }} />}
            {store.toast.text}
          </div>
        )}
      </div>
    </div>
  );
}
