import { Fragment, ReactNode, useState } from 'react';
import { LESSONS } from '../lessons';
import { set, typeCommands, useStore } from '../store';

function md(text: string): ReactNode[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g).map((p, i) => {
    if (p.startsWith('`')) return <code key={i}>{p.slice(1, -1)}</code>;
    if (p.startsWith('**')) return <b key={i}>{p.slice(2, -2)}</b>;
    if (p.startsWith('*') && p.length > 2) return <i key={i}>{p.slice(1, -1)}</i>;
    return <Fragment key={i}>{p}</Fragment>;
  });
}

export function LessonPanel() {
  const s = useStore();
  const [collapsed, setCollapsed] = useState(false);
  const i = Math.min(s.lesson, LESSONS.length - 1);
  const l = LESSONS[i];
  const go = (n: number) => set({ lesson: Math.max(0, Math.min(LESSONS.length - 1, n)) });

  return (
    <div className={`lesson panel ${collapsed ? 'collapsed' : ''}`}>
      <div className="panel-head lesson-head">
        <span className="step">Step {i + 1}/{LESSONS.length}</span>
        <select className="lesson-title" value={i} onChange={(e) => go(Number(e.target.value))}>
          {LESSONS.map((x, n) => (
            <option key={n} value={n}>{n + 1}. {x.title}</option>
          ))}
        </select>
        <span className="spacer" />
        <button className="btn small" onClick={() => go(i - 1)} disabled={i === 0}>◀ Prev</button>
        <button className="btn small primary" onClick={() => go(i + 1)} disabled={i === LESSONS.length - 1}>Next ▶</button>
        <button className="btn small ghost" onClick={() => setCollapsed(!collapsed)}>{collapsed ? '▲' : '▼'}</button>
      </div>
      {!collapsed && (
        <div className="lesson-body">
          <p>{md(l.body)}</p>
          <div className="cmds">
            {l.cmds.map((c, n) => (
              <button key={n} className="cmd" disabled={s.running} onClick={() => typeCommands(c)} title="Click to type and run">
                <span className="dollar">$</span> {c}
              </button>
            ))}
            {l.action && (
              <button className="btn small primary" onClick={l.action.run}>{l.action.label}</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
