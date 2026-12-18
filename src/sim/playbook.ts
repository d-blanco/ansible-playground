import { parse } from 'yaml';
import type { Ctx, HostState, Line, ModuleResult } from './types';
import { LAB_FILES } from './labfs';
import { resolvePattern } from './inventory';
import { MODULES, normalizeModule, runModule } from './modules';
import { hostScope, render } from './render';

export type Task = {
  name: string;
  role?: string;
  module: string;
  args: Record<string, unknown>;
  freeform?: string;
  loop?: unknown;
  label?: string;
  notify?: string[];
};

export type Play = {
  name: string;
  hosts: string;
  become: boolean;
  gather: boolean;
  vars: Record<string, unknown>;
  tasks: Task[];
  handlers: Task[];
  roles: string[];
};

const KEYWORDS = new Set(['name', 'loop', 'loop_control', 'notify', 'become', 'when', 'register', 'tags', 'vars', 'ignore_errors', 'changed_when']);

function readYaml(path: string): unknown {
  const text = LAB_FILES[path];
  if (text === undefined) throw new Error(`ERROR! Could not find or access '${path}'`);
  try {
    return parse(text);
  } catch (e) {
    throw new Error(`ERROR! We were unable to read either as JSON nor YAML, these are the errors we got from each:\n${(e as Error).message}`);
  }
}

function parseTask(raw: Record<string, unknown>, role?: string): Task {
  const modKey = Object.keys(raw).find((k) => !KEYWORDS.has(k));
  if (!modKey) throw new Error(`ERROR! no module/action detected in task: ${raw.name ?? '(unnamed)'}`);
  const short = normalizeModule(modKey);
  if (!MODULES.includes(short)) {
    throw new Error(`ERROR! couldn't resolve module/action '${modKey}'. This often indicates a misspelling, missing collection, or incorrect module path.`);
  }
  const val = raw[modKey];
  const lc = raw.loop_control as Record<string, string> | undefined;
  return {
    name: String(raw.name ?? short),
    role,
    module: short,
    args: typeof val === 'object' && val ? (val as Record<string, unknown>) : {},
    freeform: typeof val === 'string' ? val : undefined,
    loop: raw.loop,
    label: lc?.label,
    notify: raw.notify ? ([] as string[]).concat(raw.notify as string) : undefined,
  };
}

export function loadRole(role: string) {
  const base = `roles/${role}`;
  if (!LAB_FILES[`${base}/tasks/main.yml`]) throw new Error(`ERROR! the role '${role}' was not found in /home/ansible/ansible-lab/roles`);
  const tasks = ((readYaml(`${base}/tasks/main.yml`) as Record<string, unknown>[]) ?? []).map((t) => parseTask(t, role));
  const handlers = LAB_FILES[`${base}/handlers/main.yml`]
    ? ((readYaml(`${base}/handlers/main.yml`) as Record<string, unknown>[]) ?? []).map((t) => parseTask(t, role))
    : [];
  const defaults = LAB_FILES[`${base}/defaults/main.yml`] ? ((readYaml(`${base}/defaults/main.yml`) as Record<string, unknown>) ?? {}) : {};
  return { tasks, handlers, defaults };
}

export function loadPlaybook(path: string): Play[] {
  const doc = readYaml(path);
  if (!Array.isArray(doc)) throw new Error(`ERROR! A playbook must be a list of plays, got a ${typeof doc} instead`);
  return doc.map((p: Record<string, unknown>) => {
    if (!p.hosts) throw new Error(`ERROR! the field 'hosts' is required but was not set`);
    const roles = ((p.roles as unknown[]) ?? []).map((r) => (typeof r === 'string' ? r : String((r as Record<string, unknown>).role)));
    let vars: Record<string, unknown> = {};
    const tasks: Task[] = [];
    const handlers: Task[] = [];
    for (const r of roles) {
      const loaded = loadRole(r);
      vars = { ...vars, ...loaded.defaults };
      tasks.push(...loaded.tasks);
      handlers.push(...loaded.handlers);
    }
    vars = { ...vars, ...((p.vars as Record<string, unknown>) ?? {}) };
    tasks.push(...((p.tasks as Record<string, unknown>[]) ?? []).map((t) => parseTask(t)));
    handlers.push(...((p.handlers as Record<string, unknown>[]) ?? []).map((t) => parseTask(t)));
    return {
      name: String(p.name ?? p.hosts),
      hosts: String(p.hosts),
      become: p.become === true,
      gather: p.gather_facts !== false,
      vars,
      tasks,
      handlers,
      roles,
    };
  });
}

// ---------------------------------------------------------------------------
// Output helpers
export const banner = (s: string) => {
  const width = 78;
  return s + ' ' + '*'.repeat(Math.max(3, width - s.length - 1));
};

/** Python-style single-line JSON: {"a": 1, "b": "x"} */
export function json1(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(json1).join(', ') + ']';
  if (v && typeof v === 'object') return '{' + Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${json1(x)}`).join(', ') + '}';
  return JSON.stringify(v);
}

export function jsonPretty(v: unknown): string {
  return JSON.stringify(sortKeys(v), null, 4);
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]));
  return v;
}

const unreachableMsg = (h: HostState) => `Failed to connect to the host via ssh: ssh: connect to host ${h.ip} port 22: Connection timed out`;

// ---------------------------------------------------------------------------
type Stats = { ok: number; changed: number; unreachable: number; failed: number; skipped: number; rescued: number; ignored: number };
const emptyStats = (): Stats => ({ ok: 0, changed: 0, unreachable: 0, failed: 0, skipped: 0, rescued: 0, ignored: 0 });

export type RunOpts = { check: boolean; limit?: string; verbose: boolean };

export async function runPlaybook(ctx: Ctx, path: string, plays: Play[], opts: RunOpts) {
  const w = ctx.world;
  // Check mode runs against a throwaway copy of every host so nothing really changes.
  const hosts: Record<string, HostState> = opts.check ? structuredClone(w.hosts) : w.hosts;
  const stats: Record<string, Stats> = {};
  const dead = new Set<string>(); // failed/unreachable hosts drop out of later plays
  const st = (h: string) => (stats[h] ??= emptyStats());

  let limitHosts: string[] | null = null;
  if (opts.limit) {
    const r = resolvePattern(w, opts.limit);
    for (const u of r.unmatched) ctx.print(`[WARNING]: Could not match supplied host pattern, ignoring: ${u}`, 'warn');
    limitHosts = r.hosts;
  }

  outer: for (const play of plays) {
    const pat = resolvePattern(w, play.hosts);
    let active = pat.hosts.filter((h) => !dead.has(h) && (!limitHosts || limitHosts.includes(h)));
    ctx.print('');
    ctx.print(banner(`PLAY [${play.name}]`), 'bold');
    if (!active.length) {
      ctx.print('skipping: no hosts matched', 'skip');
      continue;
    }
    await ctx.sleep(250);
    const notified: Record<string, Set<string>> = {};

    const runStep = async (header: string, task: Task | null, targets: string[]) => {
      ctx.print('');
      ctx.print(banner(header), 'bold');
      targets.forEach((h) => ctx.link(h, 'green'));
      // compute every host's result up front, then reveal them in a jittered order
      const results = targets.map((name) => {
        const h = hosts[name];
        const delay = !h.reachable ? 1400 : 180 + Math.random() * 380;
        const lines: Line[] = [];
        let status: 'ok' | 'changed' | 'failed' | 'unreachable' = 'ok';

        if (!h.reachable) {
          status = 'unreachable';
          lines.push([[`fatal: [${name}]: UNREACHABLE! => ${json1({ changed: false, msg: unreachableMsg(h), unreachable: true })}`, 'fail']]);
          return { name, delay, lines, status };
        }
        if (!task) {
          lines.push([[`ok: [${name}]`, 'ok']]);
          return { name, delay, lines, status };
        }
        const scope: Record<string, unknown> = { ...hostScope(h), ...play.vars };
        // In check mode we operate on a cloned world, so modules may "apply" changes to the clone
        // (later tasks then see a consistent predicted state). Commands are still skipped.
        const env = {
          become: play.become, check: opts.check && (task.module === 'command' || task.module === 'shell'), scope,
          readLab: (src: string) =>
            (task.role && (LAB_FILES[`roles/${task.role}/templates/${src}`] ?? LAB_FILES[`roles/${task.role}/files/${src}`])) ??
            LAB_FILES[`templates/${src}`] ?? LAB_FILES[src],
        };
        let items: unknown[] | null = null;
        if (task.loop !== undefined) {
          try {
            const l = render(task.loop, scope);
            items = Array.isArray(l) ? l : [l];
          } catch (e) {
            status = 'failed';
            lines.push([[`fatal: [${name}]: FAILED! => ${json1({ msg: `'${String(task.loop)}' is undefined` })}`, 'fail']]);
            return { name, delay, lines, status };
          }
        }
        const runOnce = (item?: unknown): { r: ModuleResult; label?: string } => {
          const s = item === undefined ? scope : { ...scope, item };
          let args: Record<string, unknown>;
          let freeform: string | undefined;
          try {
            args = render(task.args, s) as Record<string, unknown>;
            freeform = task.freeform ? String(render(task.freeform, s)) : undefined;
          } catch (e) {
            return { r: { status: 'failed', data: { msg: `The task includes an option with an undefined variable. ${(e as Error).message}` } } };
          }
          const label = item === undefined ? undefined : task.label ? String(render(task.label, s)) : typeof item === 'object' ? json1(item) : String(item);
          return { r: runModule(h, task.module, args, { ...env, freeform, scope: s }), label };
        };

        const runs = items ? items.map((it) => runOnce(it)) : [runOnce()];
        for (const { r, label } of runs) {
          const item = label !== undefined ? ` => (item=${label})` : '';
          const itemF = label !== undefined ? ` (item=${label})` : '';
          if (r.status === 'failed') {
            status = 'failed';
            lines.push([[label !== undefined ? `failed: [${name}]${itemF} => ${json1({ ansible_loop_var: 'item', item: label, ...r.data })}` : `fatal: [${name}]: FAILED! => ${json1(r.data)}`, 'fail']]);
          } else {
            if (r.status === 'changed' && status === 'ok') status = 'changed';
            const cls = r.status === 'changed' ? 'changed' : 'ok';
            if (task.module === 'debug') {
              lines.push([[`ok: [${name}] => ${jsonPretty({ msg: r.data.msg })}`, 'ok']]);
            } else {
              const v = opts.verbose ? ' => ' + json1(r.data) : '';
              lines.push([[`${r.status === 'changed' ? 'changed' : 'ok'}: [${name}]${item}${label === undefined ? v : ''}`, cls]]);
            }
          }
        }
        return { name, delay, lines, status };
      });

      results.sort((a, b) => a.delay - b.delay);
      let elapsed = 0;
      for (const r of results) {
        await ctx.sleep(r.delay - elapsed);
        elapsed = r.delay;
        r.lines.forEach((l) => ctx.print(l));
        ctx.link(r.name, null);
        ctx.flash(r.name, r.status);
        const s = st(r.name);
        if (r.status === 'unreachable') s.unreachable++;
        else if (r.status === 'failed') s.failed++;
        else {
          s.ok++;
          if (r.status === 'changed') s.changed++;
        }
        if (r.status === 'failed' || r.status === 'unreachable') dead.add(r.name);
        if (r.status === 'changed' && task?.notify) {
          for (const n of task.notify) (notified[n] ??= new Set()).add(r.name);
        }
        if (!opts.check) ctx.commit();
      }
      active = active.filter((h) => !dead.has(h));
    };

    if (play.gather) await runStep('TASK [Gathering Facts]', null, active);

    for (const task of play.tasks) {
      if (!active.length) break;
      await runStep(`TASK [${task.role ? task.role + ' : ' : ''}${task.name}]`, task, active);
    }

    for (const handler of play.handlers) {
      const targets = [...(notified[handler.name] ?? [])].filter((h) => active.includes(h));
      if (!targets.length) continue;
      await runStep(`RUNNING HANDLER [${handler.role ? handler.role + ' : ' : ''}${handler.name}]`, handler, targets);
    }

    if (!active.length) {
      ctx.print('');
      ctx.print(banner('NO MORE HOSTS LEFT'), 'bold');
      break outer;
    }
  }

  // ----- recap -----
  ctx.print('');
  ctx.print(banner('PLAY RECAP'), 'bold');
  const pad = Math.max(...Object.keys(stats).map((h) => h.length)) + 1;
  for (const h of w.hostOrder) {
    const s = stats[h];
    if (!s) continue;
    const hostCls = s.failed || s.unreachable ? 'fail' : s.changed ? 'changed' : 'ok';
    const n = (k: keyof Stats, cls: string) => [`${k}=${String(s[k]).padEnd(4)} `, s[k] ? cls : undefined] as [string, string?];
    ctx.print([
      [h.padEnd(pad), hostCls],
      [': '],
      n('ok', 'ok'),
      n('changed', 'changed'),
      n('unreachable', 'fail'),
      n('failed', 'fail'),
      n('skipped', 'skip'),
      n('rescued', 'skip'),
      [`ignored=${s.ignored}`, s.ignored ? 'skip' : undefined],
    ]);
    if (!opts.check) {
      w.lastStatus[h] = s.unreachable ? 'unreachable' : s.failed ? 'failed' : s.changed ? 'changed' : 'ok';
    }
  }
  if (opts.check) ctx.print('(check mode: nothing was actually changed on the workers)', 'dim');
  ctx.commit();
}

export function listTasks(ctx: Ctx, path: string, plays: Play[]) {
  ctx.print('');
  ctx.print(`playbook: ${path}`);
  plays.forEach((p, i) => {
    ctx.print('');
    ctx.print(`  play #${i + 1} (${p.hosts}): ${p.name}\tTAGS: []`);
    ctx.print('    tasks:');
    for (const t of p.tasks) ctx.print(`      ${t.role ? t.role + ' : ' : ''}${t.name}\tTAGS: []`);
  });
}

export function listHosts(ctx: Ctx, path: string, plays: Play[], limit?: string) {
  const w = ctx.world;
  const lim = limit ? resolvePattern(w, limit).hosts : null;
  ctx.print('');
  ctx.print(`playbook: ${path}`);
  plays.forEach((p, i) => {
    const hs = resolvePattern(w, p.hosts).hosts.filter((h) => !lim || lim.includes(h));
    ctx.print('');
    ctx.print(`  play #${i + 1} (${p.hosts}): ${p.name}\tTAGS: []`);
    ctx.print(`    pattern: ['${p.hosts}']`);
    ctx.print(`    hosts (${hs.length}):`);
    hs.forEach((h) => ctx.print(`      ${h}`));
  });
}
