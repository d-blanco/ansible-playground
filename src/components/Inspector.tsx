import { parse } from 'yaml';
import { LAB, BASE_PACKAGES } from '../sim/initial';
import { LAB_FILES, PLAYBOOKS } from '../sim/labfs';
import { readController } from '../sim/engine';
import { ungrouped } from '../sim/inventory';
import { set, typeCommands, useStore } from '../store';
import { CodeView } from './CodeView';

type TreeNode = { name: string; path: string; children?: TreeNode[] };

function buildTree(): TreeNode[] {
  const root: TreeNode = { name: '', path: '', children: [] };
  const files = ['ansible.cfg', 'inventory.ini', ...Object.keys(LAB_FILES).filter((f) => f !== 'ansible.cfg')];
  for (const f of files) {
    const parts = f.split('/');
    let cur = root;
    parts.forEach((p, i) => {
      const path = parts.slice(0, i + 1).join('/');
      let next = cur.children!.find((c) => c.name === p);
      if (!next) {
        next = { name: p, path, children: i < parts.length - 1 ? [] : undefined };
        cur.children!.push(next);
      }
      cur = next;
    });
  }
  return root.children!;
}
const TREE = buildTree();

function roleOf(path: string): string | null {
  return path.match(/^roles\/([^/]+)\//)?.[1] ?? null;
}

export function Inspector() {
  const s = useStore();
  return (
    <div className="inspector panel">
      <div className="panel-head tabs">
        <button className={`tab ${s.inspectorTab === 'files' ? 'active' : ''}`} onClick={() => set({ inspectorTab: 'files' })}>
          📁 Playbooks &amp; roles
        </button>
        <button className={`tab ${s.inspectorTab === 'host' ? 'active' : ''}`} onClick={() => set({ inspectorTab: 'host', selected: s.selected ?? 'web1' })}>
          🖥 Host: {s.selected ?? '-'}
        </button>
      </div>
      {s.inspectorTab === 'files' ? <Files /> : <HostDetails />}
    </div>
  );
}

function Files() {
  const s = useStore();
  const file = s.openFile ?? 'site.yml';
  const text = readController(s.world, `${LAB}/${file}`) ?? '';
  const isPlaybook = PLAYBOOKS.includes(file);
  const role = roleOf(file);

  let roles: string[] = [];
  if (isPlaybook) {
    try {
      const doc = parse(text) as { roles?: string[] }[];
      roles = [...new Set(doc.flatMap((p) => p.roles ?? []))];
    } catch {
      /* ignore */
    }
  }
  const roleFiles = role ? Object.keys(LAB_FILES).filter((f) => f.startsWith(`roles/${role}/`)) : [];
  const busy = s.running;

  return (
    <div className="files">
      <div className="file-tree">
        {TREE.map((n) => (
          <TreeItem key={n.path} node={n} depth={0} open={file} />
        ))}
      </div>
      <div className="file-view">
        <div className="file-bar">
          <span className="file-path">~/ansible-lab/{file}</span>
          {isPlaybook && (
            <span className="file-actions">
              <button className="btn small run" disabled={busy} onClick={() => typeCommands(...(s.world.session ? ['exit'] : []), `ansible-playbook ${file}`)}>▶ Run</button>
              <button className="btn small" disabled={busy} onClick={() => typeCommands(...(s.world.session ? ['exit'] : []), `ansible-playbook ${file} --check`)}>Check (dry run)</button>
              <button className="btn small ghost" disabled={busy} onClick={() => typeCommands(...(s.world.session ? ['exit'] : []), `ansible-playbook ${file} --list-tasks`)}>List tasks</button>
            </span>
          )}
        </div>
        {isPlaybook && roles.length > 0 && (
          <div className="chips">
            <span className="dim">Roles in this playbook:</span>
            {roles.map((r) => (
              <button key={r} className="chip role" onClick={() => set({ openFile: `roles/${r}/tasks/main.yml` })}>{r}</button>
            ))}
          </div>
        )}
        {role && (
          <div className="chips">
            <span className="dim">role <b>{role}</b>:</span>
            {roleFiles.map((f) => (
              <button key={f} className={`chip ${f === file ? 'active' : ''}`} onClick={() => set({ openFile: f })}>
                {f.slice(`roles/${role}/`.length)}
              </button>
            ))}
          </div>
        )}
        <CodeView path={file} text={text} />
      </div>
    </div>
  );
}

function TreeItem({ node, depth, open }: { node: TreeNode; depth: number; open: string }) {
  const isDir = !!node.children;
  const pb = PLAYBOOKS.includes(node.path);
  return (
    <>
      <div
        className={`tree-item ${isDir ? 'dir' : ''} ${open === node.path ? 'active' : ''} ${pb ? 'playbook' : ''}`}
        style={{ paddingLeft: 8 + depth * 12 }}
        onClick={() => !isDir && set({ openFile: node.path })}
      >
        {isDir ? '▾ ' : pb ? '▶ ' : '  '}
        {node.name}
        {isDir ? '/' : ''}
      </div>
      {node.children?.map((c) => <TreeItem key={c.path} node={c} depth={depth + 1} open={open} />)}
    </>
  );
}

function HostDetails() {
  const s = useStore();
  const w = s.world;
  const name = s.selected ?? 'web1';
  const h = w.hosts[name];
  if (!h) return null;
  const groups = [...w.groupOrder.filter((g) => w.groups[g].includes(name)), ...(ungrouped(w).includes(name) ? ['ungrouped'] : [])];
  const people = Object.entries(h.users).filter(([, u]) => u.uid >= 1000 && u.uid < 60000).sort((a, b) => a[1].uid - b[1].uid);
  const extraPkgs = h.packages.filter((p) => !BASE_PACKAGES.includes(p));
  const notable = ['/etc/motd', '/etc/sudoers.d/devops', '/etc/nginx/nginx.conf', '/usr/share/nginx/html/index.html'].filter((f) => h.files[f]);

  return (
    <div className="host-details">
      <div className="hd-head">
        <select value={name} onChange={(e) => set({ selected: e.target.value })}>
          {w.hostOrder.map((n) => <option key={n}>{n}</option>)}
        </select>
        <span>{h.os} · {h.ip} · {h.cpus} vCPU · {Math.round(h.memMb / 1024)} GB</span>
        <span className="dim">groups: {groups.join(', ')}</span>
        <button className="btn small" disabled={s.running} onClick={() => typeCommands(...(w.session ? ['exit'] : []), `ssh ${name}`)}>ssh {name}</button>
      </div>
      {!h.reachable && (
        <div className="warnbox">This host doesn't answer on SSH (port 22 times out). Ansible will report it as UNREACHABLE.</div>
      )}
      <div className="hd-grid">
        <section>
          <h4>Services</h4>
          <table>
            <tbody>
              {Object.entries(h.services).map(([n, sv]) => (
                <tr key={n}>
                  <td>{n}</td>
                  <td className={sv.running ? 'ok' : 'fail'}>{sv.running ? '● running' : '○ stopped'}</td>
                  <td className="dim">{sv.enabled ? 'enabled' : 'disabled'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h4>Firewall (firewalld)</h4>
          <div>{h.firewall.map((f) => <span key={f} className={`chip static ${f === 'http' ? 'good' : ''}`}>{f}</span>)}</div>
        </section>
        <section>
          <h4>Users (uid ≥ 1000)</h4>
          <table>
            <tbody>
              {people.map(([n, u]) => (
                <tr key={n}>
                  <td>{n}</td>
                  <td className="dim">{u.uid}</td>
                  <td>{u.groups.join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h4>Added packages</h4>
          <div>
            {extraPkgs.length ? extraPkgs.map((p) => <span key={p} className="chip static">{p}</span>) : <span className="dim">only the base install</span>}
          </div>
        </section>
      </div>
      {notable.map((f) => (
        <details key={f} open={f === '/etc/motd'}>
          <summary>{f}</summary>
          <CodeView path={f} text={h.files[f]} />
        </details>
      ))}
    </div>
  );
}
