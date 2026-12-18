import { KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Ctx, Line } from '../sim/types';
import { complete, execute, prompt } from '../sim/engine';
import { emit, flash, set, setLink, SPEED_FACTOR, state, terminalBridge, useStore } from '../store';

const ABORT = Symbol('abort');
const MAX_LINES = 3000;

const WELCOME: Line[] = [
  [['Ansible Playground', 'bold'], [': a simulated RHEL 9 lab. Nothing here touches a real server.', 'dim']],
  [['Type ', 'dim'], ['help', 'info'], [' to see what you can do, or follow the lessons. Tab completes, Up/Down = history.', 'dim']],
  [['']],
];

const toLines = (text: string | Line, cls?: string): Line[] =>
  typeof text === 'string' ? text.split('\n').map((t) => [[t, cls]] as Line) : [text];

export function Terminal() {
  const s = useStore();
  const [lines, setLines] = useState<Line[]>(WELCOME);
  const [input, setInput] = useState('');
  const history = useRef<string[]>(JSON.parse(localStorage.getItem('ansible-playground-history') || '[]'));
  const histIdx = useRef<number>(-1);
  const token = useRef<{ aborted: boolean } | null>(null);
  const typing = useRef(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const print = (text: string | Line, cls?: string) =>
    setLines((ls) => {
      const next = [...ls, ...toLines(text, cls)];
      return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
    });

  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, input]);

  async function run(cmd: string) {
    print([[prompt(state.world), 'prompt'], [cmd]]);
    if (cmd.trim()) {
      history.current = [...history.current.filter((h) => h !== cmd), cmd].slice(-100);
      localStorage.setItem('ansible-playground-history', JSON.stringify(history.current));
    }
    histIdx.current = -1;
    const tok = { aborted: false };
    token.current = tok;
    set({ running: true });
    const ctx: Ctx = {
      world: state.world,
      print,
      sleep: (ms) =>
        new Promise<void>((resolve, reject) => {
          if (tok.aborted) return reject(ABORT);
          const f = SPEED_FACTOR[state.speed];
          if (f === 0 || ms <= 0) return resolve();
          setTimeout(() => (tok.aborted ? reject(ABORT) : resolve()), ms * f);
        }),
      link: setLink,
      flash,
      clear: () => setLines([]),
      commit: emit,
    };
    try {
      await execute(cmd, ctx);
    } catch (e) {
      if (e !== ABORT) print(`internal error: ${(e as Error).message}`, 'fail');
    } finally {
      // drop any in-flight animation lines, but keep the SSH session line
      for (const h of Object.keys(state.links)) if (h !== state.world.session) setLink(h, null);
      if (state.world.session) setLink(state.world.session, 'blue');
      token.current = null;
      set({ running: false });
    }
  }

  async function typeAndRun(cmds: string[]) {
    if (typing.current || state.running) return;
    typing.current = true;
    try {
      for (const c of cmds) {
        const f = SPEED_FACTOR[state.speed];
        if (f > 0) {
          for (let i = 1; i <= c.length; i++) {
            setInput(c.slice(0, i));
            await new Promise((r) => setTimeout(r, 16));
          }
          await new Promise((r) => setTimeout(r, 180));
        }
        setInput('');
        await run(c);
        if (token.current === null && cmds.length > 1) await new Promise((r) => setTimeout(r, 250 * Math.max(f, 0.3)));
      }
    } finally {
      typing.current = false;
      inputRef.current?.focus();
    }
  }

  useEffect(() => {
    terminalBridge.type = (cmds) => void typeAndRun(cmds);
    terminalBridge.reset = () => {
      token.current && (token.current.aborted = true);
      setLines([...WELCOME, [['Lab reset: every worker is back to its original state.', 'changed']]]);
      setInput('');
    };
  });

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.ctrlKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      if (token.current) {
        token.current.aborted = true;
        print('^C', 'fail');
        print(' [ERROR]: User interrupted execution', 'fail');
      } else {
        print([[prompt(state.world), 'prompt'], [input + '^C']]);
        setInput('');
      }
      return;
    }
    if (e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      setLines([]);
      return;
    }
    if (state.running || typing.current) {
      if (e.key === 'Enter') e.preventDefault();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const cmd = input;
      setInput('');
      void run(cmd);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const h = history.current;
      if (!h.length) return;
      histIdx.current = histIdx.current === -1 ? h.length - 1 : Math.max(0, histIdx.current - 1);
      setInput(h[histIdx.current]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const h = history.current;
      if (histIdx.current === -1) return;
      histIdx.current++;
      if (histIdx.current >= h.length) {
        histIdx.current = -1;
        setInput('');
      } else setInput(h[histIdx.current]);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const r = complete(state.world, input);
      if (r.options.length) {
        print([[prompt(state.world), 'prompt'], [input]]);
        print(r.options.join('    '), 'dim');
      }
      setInput(r.replace);
    }
  }

  const w = s.world;
  return (
    <div className="terminal panel" onClick={() => window.getSelection()?.toString() || inputRef.current?.focus()}>
      <div className="panel-head term-head">
        <span className="dots"><i /><i /><i /></span>
        <span className="term-title">
          {w.session ? (
            <>ansible@<b className="session-host">{w.session}</b> <span className="dim">(ssh from control)</span></>
          ) : (
            <>ansible@<b>control</b> <span className="dim">: {w.cwd.replace('/home/ansible', '~')}</span></>
          )}
        </span>
        <span className="spacer" />
        {s.running && (
          <button className="btn small danger" onClick={() => token.current && ((token.current.aborted = true), print('^C', 'fail'))}>
            Stop (Ctrl+C)
          </button>
        )}
        <button className="btn small ghost" onClick={() => setLines([])} title="Clear (Ctrl+L)">Clear</button>
      </div>
      <div className="term-body" ref={bodyRef}>
        {lines.map((l, i) => (
          <div className="tl" key={i}>
            {l.map(([t, c], j) => (
              <span key={j} className={c}>{t}</span>
            ))}
          </div>
        ))}
        <div className="tl input-line">
          {!s.running && <span className="prompt">{prompt(w)}</span>}
          <input
            ref={inputRef}
            className="term-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKey}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            autoFocus
            aria-label="terminal input"
          />
        </div>
      </div>
    </div>
  );
}
