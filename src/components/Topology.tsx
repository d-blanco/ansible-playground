import { DragEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { HostState } from '../sim/types';
import { ungrouped } from '../sim/inventory';
import { addGroup, moveHost, removeGroup, set, state, typeCommands, useStore } from '../store';

type Pt = { x: number; y: number };
type Layout = { ctrl: Pt; hosts: Record<string, Pt>; w: number; h: number };

export function Topology() {
  const s = useStore();
  const w = s.world;
  const boxRef = useRef<HTMLDivElement>(null);
  const ctrlRef = useRef<HTMLDivElement>(null);
  const hostRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [layout, setLayout] = useState<Layout>({ ctrl: { x: 0, y: 0 }, hosts: {}, w: 0, h: 0 });
  const [dragOver, setDragOver] = useState<string | null>(null);

  const measure = useCallback(() => {
    const box = boxRef.current;
    const ctrl = ctrlRef.current;
    if (!box || !ctrl) return;
    const b = box.getBoundingClientRect();
    const c = ctrl.getBoundingClientRect();
    const next: Layout = {
      ctrl: { x: c.right - b.left, y: c.top + c.height / 2 - b.top },
      hosts: {},
      w: b.width,
      h: b.height,
    };
    for (const [name, el] of Object.entries(hostRefs.current)) {
      if (!el) continue;
      const r = el.getBoundingClientRect();
      next.hosts[name] = { x: r.left - b.left, y: r.top + r.height / 2 - b.top };
    }
    setLayout((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  }, []);

  useLayoutEffect(measure);
  useEffect(() => {
    const ro = new ResizeObserver(measure);
    if (boxRef.current) ro.observe(boxRef.current);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure]);

  const onDrop = (group: string) => (e: DragEvent) => {
    e.preventDefault();
    setDragOver(null);
    const host = e.dataTransfer.getData('text/host');
    if (host) moveHost(host, group);
  };

  const newGroup = () => {
    const name = window.prompt('New group name (letters, numbers, underscores):', 'production');
    if (!name) return;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return alert('Group names may only contain letters, numbers and underscores.');
    if (!addGroup(name)) alert(`Group "${name}" already exists.`);
  };

  const groups = ['ungrouped', ...w.groupOrder];

  const sshTo = (host: string) => {
    if (s.running) return;
    set({ selected: host, inspectorTab: 'host' });
    if (w.session === host) return;
    typeCommands(...(w.session ? ['exit'] : []), `ssh ${host}`);
  };

  return (
    <div className="topology panel" ref={boxRef}>
      <svg className="links" width={layout.w} height={layout.h}>
        <defs>
          <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="3" result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        {w.hostOrder.map((h) => {
          const p = layout.hosts[h];
          if (!p) return null;
          const c = layout.ctrl;
          const dx = Math.max(40, (p.x - c.x) * 0.5);
          const d = `M ${c.x} ${c.y} C ${c.x + dx} ${c.y}, ${p.x - dx} ${p.y}, ${p.x} ${p.y}`;
          const color = s.links[h];
          const bad = w.lastStatus[h] === 'unreachable';
          return (
            <g key={h}>
              <path d={d} className={`link idle ${bad ? 'bad' : ''}`} />
              {color && (
                <>
                  <path d={d} className={`link glow ${color}`} filter="url(#glow)" />
                  <path d={d} className={`link active ${color}`} />
                  {color !== 'blue' && (
                    <circle r="5" className={`packet ${color}`}>
                      <animateMotion dur="0.7s" repeatCount="indefinite" path={d} />
                    </circle>
                  )}
                </>
              )}
            </g>
          );
        })}
      </svg>

      <div className="topo-left">
        <div
          className={`controller card ${w.session ? '' : 'here'}`}
          ref={ctrlRef}
          onClick={() => w.session && !s.running && typeCommands('exit')}
          title={w.session ? 'Click to exit back to the controller' : 'You are here'}
        >
          <div className="logo">A</div>
          <div className="ctrl-name">control</div>
          <div className="ctrl-sub">Ansible controller</div>
          <div className="ctrl-meta">RHEL 9.4 · 10.0.0.10</div>
          <div className="ctrl-meta">ansible-core 2.16</div>
          {!w.session && <div className="you-are-here">you are here</div>}
        </div>
        <div className="legend">
          <span><i className="lg green" /> ok</span>
          <span><i className="lg yellow" /> changed</span>
          <span><i className="lg red" /> failed</span>
          <span><i className="lg blue" /> ssh</span>
        </div>
      </div>

      <div className="topo-right" onScroll={measure}>
        {groups.map((g) => {
          const members = g === 'ungrouped' ? ungrouped(w) : w.groups[g];
          return (
            <div
              key={g}
              className={`group ${g === 'ungrouped' ? 'ungrouped' : ''} ${dragOver === g ? 'over' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                if (dragOver !== g) setDragOver(g);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(null);
              }}
              onDrop={onDrop(g)}
            >
              <div className="group-head">
                <span className="group-name">{g === 'ungrouped' ? 'ungrouped' : `[${g}]`}</span>
                <span className="group-count">{members.length}</span>
                {g !== 'ungrouped' && (
                  <button className="x" title="Remove group (hosts become ungrouped)" onClick={() => removeGroup(g)}>×</button>
                )}
              </div>
              <div className="group-body">
                {members.length === 0 && <div className="drop-hint">drag hosts here</div>}
                {members.map((h) => (
                  <HostCard
                    key={h}
                    host={w.hosts[h]}
                    refCb={(el) => (hostRefs.current[h] = el)}
                    onSsh={() => sshTo(h)}
                  />
                ))}
              </div>
            </div>
          );
        })}
        <button className="btn ghost add-group" onClick={newGroup}>+ New group</button>
      </div>
    </div>
  );
}

function HostCard({ host, refCb, onSsh }: { host: HostState; refCb: (el: HTMLDivElement | null) => void; onSsh: () => void }) {
  const s = state;
  const status = s.world.lastStatus[host.name];
  const fl = s.flashes[host.name];
  const linked = s.links[host.name];
  const nginx = host.services.nginx;
  const people = Object.entries(host.users).filter(([n, u]) => u.uid >= 1000 && u.uid < 60000 && n !== 'ansible');
  const managed = (host.files['/etc/motd'] ?? '').includes('managed by Ansible');
  const isSession = s.world.session === host.name;

  return (
    <div
      ref={refCb}
      className={`host card ${s.selected === host.name ? 'selected' : ''} ${linked ? 'linked ' + linked : ''} ${isSession ? 'session' : ''}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('text/host', host.name);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onClick={() => {
        state.selected = host.name;
        state.inspectorTab = 'host';
        set({});
      }}
      onDoubleClick={onSsh}
      title="Drag to a group · click to inspect · double-click to SSH"
    >
      {fl && <div key={fl.id} className={`flash ${fl.status}`} />}
      <div className="host-top">
        <span className={`status-dot ${status ?? 'none'}`} />
        <span className="host-name">{host.name}</span>
        <button
          className="ssh-btn"
          onClick={(e) => {
            e.stopPropagation();
            onSsh();
          }}
          title={`ssh ${host.name}`}
        >
          &gt;_
        </button>
      </div>
      <div className="host-meta">{host.os} · {host.ip}</div>
      <div className="badges">
        {nginx && (
          <span className={`badge ${nginx.running ? 'on' : 'off'}`} title={`nginx ${nginx.running ? 'running' : 'stopped'}`}>
            nginx {nginx.running ? '●' : '○'}
          </span>
        )}
        {people.length > 0 && (
          <span className="badge" title={people.map(([n]) => n).join(', ')}>
            👤 {people.length}
          </span>
        )}
        {host.services.chronyd?.running && <span className="badge on" title="chronyd running">⏱</span>}
        {managed && <span className="badge managed" title="/etc/motd written by Ansible">✓ managed</span>}
        {status === 'unreachable' && <span className="badge bad">unreachable</span>}
      </div>
      {isSession && <div className="session-tag">ssh session</div>}
    </div>
  );
}
