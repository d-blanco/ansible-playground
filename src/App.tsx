import { useEffect } from 'react';
import { Topology } from './components/Topology';
import { Terminal } from './components/Terminal';
import { Inspector } from './components/Inspector';
import { LessonPanel } from './components/LessonPanel';
import { resetLab, set, Speed, useStore } from './store';

export function App() {
  const s = useStore();

  useEffect(() => {
    document.documentElement.style.setProperty('--fs', String(s.fontScale));
  }, [s.fontScale]);

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <div className="logo small">A</div>
          <div>
            <div className="title">Ansible Playground</div>
            <div className="subtitle">simulated RHEL lab · follow along!</div>
          </div>
        </div>
        <span className="spacer" />
        <label className="ctl">
          Speed
          <select value={s.speed} onChange={(e) => set({ speed: e.target.value as Speed })}>
            <option value="slow">Slow</option>
            <option value="normal">Normal</option>
            <option value="fast">Fast</option>
            <option value="instant">Instant</option>
          </select>
        </label>
        <span className="ctl">
          Text
          <button className="btn small" onClick={() => set({ fontScale: Math.max(0.8, +(s.fontScale - 0.1).toFixed(1)) })}>A−</button>
          <button className="btn small" onClick={() => set({ fontScale: Math.min(1.6, +(s.fontScale + 0.1).toFixed(1)) })}>A+</button>
        </span>
        <button
          className="btn small danger"
          onClick={() => confirm('Reset every worker and the inventory back to the start?') && resetLab()}
        >
          Reset lab
        </button>
      </header>
      <main className="layout">
        <div className="col left">
          <Topology />
          <LessonPanel />
        </div>
        <div className="col right">
          <Terminal />
          <Inspector />
        </div>
      </main>
    </div>
  );
}
