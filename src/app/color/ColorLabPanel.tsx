import { useState } from 'react';
import { useColorLab } from './useColorLab';
import { ColorChecker } from './ColorChecker';
import { ColorModeEditor } from './ColorModeEditor';
import { ColorBenchmarkPanel } from './ColorBenchmarkPanel';
import { COLOR_EXAMPLES, FAULT_SCENARIOS, FaultKey } from '../../core/color/colorExamples';

type ColorView = 'checker' | 'editor' | 'bench';

/**
 * 彩色标记网实验室页签：
 * 顶部载入正规示例 / 五类故障演练；主体在 绑定检查器 / 模式与令牌编辑 / 绑定基准 间切换。
 * 彩色模式直接建在基础应用内，数据独立持久化到 IndexedDB。
 */
export function ColorLabPanel() {
  const lab = useColorLab();
  const [view, setView] = useState<ColorView>('checker');

  const runFault = (key: FaultKey) => {
    const f = FAULT_SCENARIOS.find((s) => s.key === key);
    if (!f) return;
    lab.loadScenario(f.build(), { key: f.key, note: f.note, manualSlotIds: f.manualSlotIds });
    setView('checker');
  };

  return (
    <div className="color-lab">
      <div className="color-toolbar panel">
        <span className="tool-group">
          <b>彩色示例：</b>
          {COLOR_EXAMPLES.map((ex) => (
            <button
              key={ex.key}
              className="btn small"
              onClick={() => { lab.loadScenario(ex.build()); setView('checker'); }}
            >
              {ex.title}
            </button>
          ))}
          <button className="btn small" onClick={() => { lab.resetToPair(); setView('checker'); }}>重置为小例</button>
        </span>
        <span className="tool-group">
          <b>故障演练：</b>
          {FAULT_SCENARIOS.map((f) => (
            <button key={f.key} className="btn small danger" onClick={() => runFault(f.key)} title={f.note}>
              {f.title}
            </button>
          ))}
        </span>
        <span className="tool-group color-save">
          <span className={`save-state save-${lab.saveState}`}>
            {!lab.loaded ? '加载中…' : ({ idle: '待保存', saving: '保存中…', saved: '彩色模式已存入 IndexedDB', error: '保存失败' }[lab.saveState])}
          </span>
        </span>
      </div>

      <div className="tabs color-tabs">
        <button className={`tab ${view === 'checker' ? 'active' : ''}`} onClick={() => setView('checker')}>绑定检查器</button>
        <button className={`tab ${view === 'editor' ? 'active' : ''}`} onClick={() => setView('editor')}>模式与令牌</button>
        <button className={`tab ${view === 'bench' ? 'active' : ''}`} onClick={() => setView('bench')}>彩色绑定基准</button>
      </div>

      {view === 'checker' && <ColorChecker lab={lab} drill={lab.drill} />}
      {view === 'editor' && <ColorModeEditor lab={lab} />}
      {view === 'bench' && <ColorBenchmarkPanel />}
    </div>
  );
}
