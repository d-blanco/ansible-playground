import type { HostState, ModuleResult } from './types';
import { PACKAGE_CATALOG } from './initial';
import { addUser, delUser, exec, installPackage, removePackage } from './shell';
import { facts, render } from './render';

export type ModuleEnv = {
  become: boolean;
  check: boolean;
  freeform?: string; // raw string for command/shell
  readLab?: (src: string) => string | undefined; // resolve template/copy src on the controller
  scope?: Record<string, unknown>;
};

export const MODULES = [
  'ping', 'command', 'shell', 'setup', 'debug', 'dnf', 'yum', 'package', 'service', 'systemd', 'user', 'group',
  'copy', 'template', 'file', 'firewalld', 'authorized_key',
];

export function normalizeModule(name: string): string {
  return name.replace(/^(ansible\.builtin|ansible\.posix|ansible\.legacy)\./, '');
}

const ok = (data: Record<string, unknown> = {}): ModuleResult => ({ status: 'ok', data: { changed: false, ...data } });
const changed = (data: Record<string, unknown> = {}): ModuleResult => ({ status: 'changed', data: { changed: true, ...data } });
const fail = (msg: string, data: Record<string, unknown> = {}): ModuleResult => ({ status: 'failed', data: { changed: false, msg, ...data } });

const toBool = (v: unknown) => v === true || v === 'true' || v === 'yes' || v === 'True' || v === 1 || v === '1';
const toList = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(String) : v === undefined || v === '' ? [] : String(v).split(',').map((s) => s.trim()).filter(Boolean);

export function checksum(s: string): string {
  let h1 = 0x811c9dc5;
  let out = '';
  for (let round = 0; round < 5; round++) {
    for (let i = 0; i < s.length; i++) h1 = Math.imul(h1 ^ s.charCodeAt(i), 16777619) >>> 0;
    h1 = Math.imul(h1 ^ round, 16777619) >>> 0;
    out += h1.toString(16).padStart(8, '0');
  }
  return out;
}

const writable = (path: string, become: boolean) => become || path.startsWith('/home/ansible/') || path.startsWith('/tmp/');

export function runModule(h: HostState, rawModule: string, args: Record<string, unknown>, env: ModuleEnv): ModuleResult {
  const module = normalizeModule(rawModule);
  const { become, check } = env;

  switch (module) {
    case 'ping':
      return ok({ ping: args.data ?? 'pong' });

    case 'debug': {
      if (args.var) return ok({ [String(args.var)]: env.scope?.[String(args.var)] ?? 'VARIABLE IS NOT DEFINED!' });
      return ok({ msg: args.msg ?? 'Hello world!' });
    }

    case 'setup': {
      let f = facts(h);
      if (args.filter) {
        const pats = toList(args.filter).map((p) => new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'));
        f = Object.fromEntries(Object.entries(f).filter(([k]) => pats.some((re) => re.test(k))));
      }
      return { status: 'ok', data: { ansible_facts: f, changed: false } };
    }

    case 'command':
    case 'shell': {
      const cmd = env.freeform ?? String(args.cmd ?? args._raw_params ?? '');
      if (!cmd) return fail('no command given', { rc: 256 });
      if (module === 'command' && /[|><;&]/.test(cmd)) {
        // command module doesn't use a shell
        const first = cmd.split(/\s+/)[0];
        const r = exec(h, cmd.split('|')[0], become);
        if (r.rc !== 0) return { status: 'failed', data: { changed: true, msg: 'non-zero return code', rc: r.rc }, rc: r.rc, stdout: r.stdout, stderr: r.stderr };
        return {
          status: 'changed', data: { changed: true, rc: 0 }, rc: 0,
          stdout: `${r.stdout}\n(note: '${first}' ran without a shell, so "|" was passed as a literal argument. Use -m shell for pipes.)`, stderr: '',
        };
      }
      if (check) return { status: 'ok', data: { changed: false, msg: 'Command would have run if not in check mode', skipped: true }, rc: 0, stdout: '', stderr: '' };
      const r = exec(h, cmd, become);
      return {
        status: r.rc === 0 ? 'changed' : 'failed',
        data: { changed: true, cmd, rc: r.rc, stdout: r.stdout, stderr: r.stderr, ...(r.rc ? { msg: 'non-zero return code' } : {}) },
        rc: r.rc, stdout: r.stdout, stderr: r.stderr,
      };
    }

    case 'yum':
    case 'package':
    case 'dnf': {
      const names = toList(args.name ?? args.pkg);
      const state = String(args.state ?? 'present');
      if (!names.length) return fail("missing required arguments: name");
      if (!become) return fail('This command has to be run under the root user.', { rc: 1, results: [] });
      const unknown = names.filter((n) => !PACKAGE_CATALOG[n]);
      if (unknown.length && ['present', 'installed', 'latest'].includes(state)) {
        return fail(`Failed to install some of the specified packages`, { failures: unknown.map((n) => `No package ${n} available.`), rc: 1, results: [] });
      }
      const results: string[] = [];
      for (const n of names) {
        if (['present', 'installed', 'latest'].includes(state) && !h.packages.includes(n)) {
          if (!check) installPackage(h, n);
          results.push(`Installed: ${n}-${PACKAGE_CATALOG[n]}.x86_64`);
        } else if (['absent', 'removed'].includes(state) && h.packages.includes(n)) {
          if (!check) removePackage(h, n);
          results.push(`Removed: ${n}-${PACKAGE_CATALOG[n] ?? ''}.x86_64`);
        }
      }
      return results.length ? changed({ msg: '', rc: 0, results }) : ok({ msg: 'Nothing to do', rc: 0, results: [] });
    }

    case 'service':
    case 'systemd': {
      const name = String(args.name ?? '').replace(/\.service$/, '');
      if (!name) return fail('missing required arguments: name');
      const s = h.services[name];
      if (!s) return fail(`Could not find the requested service ${name}: host`);
      const state = args.state ? String(args.state) : undefined;
      const wantEnabled = args.enabled === undefined ? undefined : toBool(args.enabled);
      let didChange = false;
      const next = { ...s };
      if (state === 'started' && !s.running) { next.running = true; didChange = true; }
      if (state === 'stopped' && s.running) { next.running = false; didChange = true; }
      if (state === 'restarted' || state === 'reloaded') { next.running = true; didChange = true; }
      if (wantEnabled !== undefined && wantEnabled !== s.enabled) { next.enabled = wantEnabled; didChange = true; }
      if (didChange && !become) return fail(`Unable to ${state === 'stopped' ? 'stop' : 'start'} service ${name}: Failed to ${state === 'stopped' ? 'stop' : 'start'} ${name}.service: Access denied`);
      if (didChange && !check) h.services[name] = next;
      const data = { name, state: next.running ? 'started' : 'stopped', ...(wantEnabled !== undefined ? { enabled: next.enabled } : {}) };
      return didChange ? changed(data) : ok(data);
    }

    case 'group': {
      const name = String(args.name ?? '');
      const state = String(args.state ?? 'present');
      if (!name) return fail('missing required arguments: name');
      const exists = name in h.groups;
      if (state === 'present') {
        if (exists) return ok({ gid: h.groups[name], name, state, system: false });
        if (!become) return fail('groupadd: Permission denied.\ngroupadd: cannot lock /etc/group; try again later.\n', { name });
        const gid = args.gid ? Number(args.gid) : Math.max(1000, ...Object.values(h.groups).filter((g) => g < 60000)) + 1;
        if (!check) h.groups[name] = gid;
        return changed({ gid, name, state, system: false });
      }
      if (!exists) return ok({ name, state });
      if (!become) return fail('groupdel: Permission denied.', { name });
      if (!check) delete h.groups[name];
      return changed({ name, state });
    }

    case 'user': {
      const name = String(args.name ?? '');
      const state = String(args.state ?? 'present');
      if (!name) return fail('missing required arguments: name');
      const u = h.users[name];
      if (state === 'absent') {
        if (!u) return ok({ name, state });
        if (!become) return fail('userdel: Permission denied.\nuserdel: cannot lock /etc/passwd; try again later.\n', { name, rc: 1 });
        if (!check) delUser(h, name);
        return changed({ force: false, name, remove: toBool(args.remove), state });
      }
      const groups = toList(args.groups);
      for (const g of groups) if (!(g in h.groups)) return fail(`Group ${g} does not exist`, { name });
      const append = toBool(args.append);
      const comment = args.comment !== undefined ? String(args.comment) : undefined;
      const shell = args.shell !== undefined ? String(args.shell) : undefined;
      const uid = args.uid !== undefined ? Number(args.uid) : undefined;
      if (!u) {
        if (!become) return fail('useradd: Permission denied.\nuseradd: cannot lock /etc/passwd; try again later.\n', { name, rc: 1 });
        const target = check ? structuredClone(h) : h;
        addUser(target, name, { uid, comment, groups, shell });
        const nu = target.users[name];
        return changed({ comment: nu.comment, create_home: true, group: target.groups[name], home: nu.home, name, shell: nu.shell, state, system: false, uid: nu.uid });
      }
      const newGroups = append ? [...new Set([...u.groups, ...groups])] : args.groups !== undefined ? groups : u.groups;
      const diff =
        (comment !== undefined && comment !== u.comment) ||
        (shell !== undefined && shell !== u.shell) ||
        (uid !== undefined && uid !== u.uid) ||
        newGroups.slice().sort().join() !== u.groups.slice().sort().join();
      const data = { append, comment: comment ?? u.comment, group: h.groups[u.group], home: u.home, move_home: false, name, shell: shell ?? u.shell, state, uid: uid ?? u.uid };
      if (!diff) return ok(data);
      if (!become) return fail('usermod: Permission denied.\nusermod: cannot lock /etc/passwd; try again later.\n', { name, rc: 1 });
      if (!check) h.users[name] = { ...u, groups: newGroups, comment: comment ?? u.comment, shell: shell ?? u.shell, uid: uid ?? u.uid };
      return changed(data);
    }

    case 'authorized_key': {
      const user = String(args.user ?? '');
      const key = String(args.key ?? '');
      const u = h.users[user];
      if (!u) return fail(`Failed to lookup user ${user}: "getpwnam(): name not found: '${user}'"`);
      const path = `${u.home}/.ssh/authorized_keys`;
      const cur = h.files[path] ?? '';
      if (cur.split('\n').includes(key)) return ok({ key, user, path: null, state: 'present', exclusive: false });
      if (!become && user !== 'ansible') return fail(`Permission denied: '${u.home}/.ssh'`);
      if (!check) {
        h.files[path] = (cur ? cur + '\n' : '') + key;
        if (!h.dirs.includes(`${u.home}/.ssh`)) h.dirs.push(`${u.home}/.ssh`);
      }
      return changed({ key, user, path: null, state: 'present', exclusive: false });
    }

    case 'template':
    case 'copy': {
      const dest = String(args.dest ?? '');
      if (!dest) return fail('dest is required');
      let content: string;
      if (module === 'template' || args.src !== undefined) {
        const src = String(args.src ?? '');
        const raw = env.readLab?.(src);
        if (raw === undefined) return fail(`Could not find or access '${src}'\nSearched in:\n\t/home/ansible/ansible-lab/templates/${src}\n\t/home/ansible/ansible-lab/${src} on the Ansible Controller.`);
        try {
          content = module === 'template' ? String(render(raw, env.scope ?? {})) : raw;
        } catch (e) {
          return fail(`AnsibleUndefinedVariable: ${(e as Error).message}`);
        }
      } else if (args.content !== undefined) {
        content = String(args.content);
      } else {
        return fail('src (or content) is required');
      }
      let path = dest;
      if (dest.endsWith('/') || (h.dirs.includes(dest) && h.files[dest] === undefined)) {
        path = dest.replace(/\/$/, '') + '/' + String(args.src ?? 'file').split('/').pop()!.replace(/\.j2$/, '');
      }
      const parent = path.slice(0, path.lastIndexOf('/')) || '/';
      if (!h.dirs.includes(parent) && !Object.keys(h.files).some((f) => f.startsWith(parent + '/')))
        return fail(`Destination directory ${parent} does not exist`, { checksum: checksum(content) });
      const data = { checksum: checksum(content), dest: path, gid: 0, group: 'root', mode: String(args.mode ?? '0644'), owner: 'root', size: content.length, state: 'file', uid: 0 };
      if (h.files[path] === content) return ok(data);
      if (!writable(path, become)) return fail(`Destination ${parent} not writable`, { checksum: checksum(content) });
      if (!check) h.files[path] = content;
      return changed(data);
    }

    case 'file': {
      const path = String(args.path ?? args.dest ?? args.name ?? '');
      const state = String(args.state ?? 'file');
      if (!path) return fail('path is required');
      const isFile = h.files[path] !== undefined;
      const isDirectory = h.dirs.includes(path);
      const data = { path, state, mode: String(args.mode ?? (state === 'directory' ? '0755' : '0644')), owner: 'root', group: 'root' };
      if (state === 'directory') {
        if (isDirectory) return ok(data);
        if (!writable(path, become)) return fail(`There was an issue creating ${path} as requested: [Errno 13] Permission denied: '${path}'`, { path });
        if (!check) h.dirs.push(path);
        return changed(data);
      }
      if (state === 'touch') {
        if (!writable(path, become)) return fail(`Error, could not touch target: [Errno 13] Permission denied: '${path}'`, { path });
        if (!check && !isFile) h.files[path] = '';
        return changed(data);
      }
      if (state === 'absent') {
        if (!isFile && !isDirectory) return ok({ path, state: 'absent' });
        if (!writable(path, become)) return fail(`rmtree failed: [Errno 13] Permission denied: '${path}'`, { path });
        if (!check) {
          delete h.files[path];
          h.dirs = h.dirs.filter((d) => d !== path && !d.startsWith(path + '/'));
          for (const f of Object.keys(h.files)) if (f.startsWith(path + '/')) delete h.files[f];
        }
        return changed({ path, state: 'absent' });
      }
      if (!isFile && !isDirectory) return fail(`file (${path}) is absent, cannot continue`, { path, state: 'absent' });
      return ok(data);
    }

    case 'firewalld': {
      const svc = String(args.service ?? '');
      const state = String(args.state ?? 'enabled');
      if (!svc) return fail('firewalld: only "service=" is supported in this lab');
      const has = h.firewall.includes(svc);
      const want = state === 'enabled';
      if (has === want) return ok({ msg: `Permanent and Non-Permanent(immediate) operation` });
      if (!become) return fail('ERROR: Exception caught: org.fedoraproject.FirewallD1.Exception: ACCESS_DENIED');
      if (!check) h.firewall = want ? [...h.firewall, svc] : h.firewall.filter((s) => s !== svc);
      return changed({ msg: `Permanent and Non-Permanent(immediate) operation, Changed service ${svc} to ${state}` });
    }
  }
  return fail(`The module ${rawModule} was not found in configured module search path.`);
}
