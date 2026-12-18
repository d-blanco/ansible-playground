import type { HostState } from './types';
import { DEFAULT_INDEX, DEFAULT_NGINX_CONF, PACKAGE_CATALOG } from './initial';

export type ShellResult = { rc: number; stdout: string; stderr: string };

const ok = (stdout = ''): ShellResult => ({ rc: 0, stdout, stderr: '' });
const err = (stderr: string, rc = 1): ShellResult => ({ rc, stdout: '', stderr });

const SYSTEM_USERS = `root:x:0:0:root:/root:/bin/bash
bin:x:1:1:bin:/bin:/sbin/nologin
daemon:x:2:2:daemon:/sbin:/sbin/nologin
sshd:x:74:74:Privilege-separated SSH:/usr/share/empty.sshd:/sbin/nologin
chrony:x:992:987::/var/lib/chrony:/sbin/nologin`;

export const WORKER_COMMANDS = [
  'cat', 'curl', 'date', 'df', 'dnf', 'echo', 'exit', 'firewall-cmd', 'free', 'getent', 'help', 'hostname', 'id',
  'ip', 'ls', 'pwd', 'rpm', 'sudo', 'systemctl', 'uname', 'uptime', 'useradd', 'userdel', 'whoami',
];

export function passwd(h: HostState): string {
  const users = Object.entries(h.users)
    .sort((a, b) => a[1].uid - b[1].uid)
    .map(([n, u]) => `${n}:x:${u.uid}:${h.groups[u.group] ?? u.uid}:${u.comment}:${u.home}:${u.shell}`);
  return [SYSTEM_USERS, ...users].join('\n');
}

function groupFile(h: HostState): string {
  return Object.entries(h.groups)
    .sort((a, b) => a[1] - b[1])
    .map(([g, gid]) => {
      const members = Object.entries(h.users).filter(([, u]) => u.groups.includes(g)).map(([n]) => n);
      return `${g}:x:${gid}:${members.join(',')}`;
    })
    .join('\n');
}

export function readFile(h: HostState, path: string): string | undefined {
  if (path === '/etc/passwd') return passwd(h);
  if (path === '/etc/group') return groupFile(h);
  return h.files[path];
}

export function isDir(h: HostState, path: string): boolean {
  if (path === '/') return true;
  if (h.dirs.includes(path)) return true;
  return Object.keys(h.files).some((f) => f.startsWith(path + '/'));
}

export function listDir(h: HostState, path: string): string[] {
  const p = path === '/' ? '' : path;
  const children = new Set<string>();
  for (const f of [...Object.keys(h.files), ...h.dirs, '/etc/passwd', '/etc/group']) {
    if (f.startsWith(p + '/')) children.add(f.slice(p.length + 1).split('/')[0]);
  }
  return [...children].sort();
}

// --- package side effects --------------------------------------------------
export function installPackage(h: HostState, pkg: string) {
  if (h.packages.includes(pkg)) return;
  h.packages.push(pkg);
  if (pkg === 'nginx') {
    h.services.nginx = { running: false, enabled: false };
    h.users.nginx = { uid: 993, group: 'nginx', groups: [], comment: 'Nginx web server', shell: '/sbin/nologin', home: '/var/lib/nginx' };
    h.groups.nginx = 993;
    h.files['/etc/nginx/nginx.conf'] = DEFAULT_NGINX_CONF;
    h.files['/usr/share/nginx/html/index.html'] = DEFAULT_INDEX;
    h.dirs.push('/etc/nginx', '/usr/share/nginx', '/usr/share/nginx/html');
  }
  if (pkg === 'chrony') h.services.chronyd = { running: false, enabled: true };
  if (pkg === 'httpd') h.services.httpd = { running: false, enabled: false };
}

export function removePackage(h: HostState, pkg: string) {
  h.packages = h.packages.filter((p) => p !== pkg);
  if (pkg === 'nginx') {
    delete h.services.nginx;
    delete h.users.nginx;
    delete h.groups.nginx;
    delete h.files['/usr/share/nginx/html/index.html'];
  }
  if (pkg === 'chrony') delete h.services.chronyd;
  if (pkg === 'httpd') delete h.services.httpd;
}

export function addUser(h: HostState, name: string, opts: { uid?: number; comment?: string; groups?: string[]; shell?: string } = {}) {
  const uid = opts.uid ?? Math.max(1000, ...Object.values(h.users).map((u) => u.uid).filter((u) => u < 60000)) + 1;
  h.groups[name] = h.groups[name] ?? uid;
  h.users[name] = {
    uid, group: name, groups: opts.groups ?? [], comment: opts.comment ?? '', shell: opts.shell ?? '/bin/bash', home: `/home/${name}`,
  };
  if (!h.dirs.includes(`/home/${name}`)) h.dirs.push(`/home/${name}`);
}

export function delUser(h: HostState, name: string) {
  delete h.users[name];
  delete h.groups[name];
  h.dirs = h.dirs.filter((d) => d !== `/home/${name}` && !d.startsWith(`/home/${name}/`));
  for (const f of Object.keys(h.files)) if (f.startsWith(`/home/${name}/`)) delete h.files[f];
}

// --- the shell ---------------------------------------------------------------
export function tokenize(line: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

function svcName(s: string) {
  return s.replace(/\.service$/, '');
}

function fmtUptime(h: HostState) {
  return ` 10:42:07 up ${h.uptimeDays} days,  3:14,  1 user,  load average: 0.08, 0.03, 0.01`;
}

export function exec(h: HostState, line: string, asRoot = false, cwd = '/home/ansible'): ShellResult {
  // pipes: only "| grep x" is supported
  const [cmdPart, ...pipes] = line.split('|').map((s) => s.trim());
  let res = execOne(h, cmdPart, asRoot, cwd);
  for (const p of pipes) {
    const t = tokenize(p);
    if (t[0] === 'grep' && t[1]) {
      const needle = t[t.length - 1];
      const inv = t.includes('-v');
      const lines = res.stdout.split('\n').filter((l) => l.includes(needle) !== inv);
      res = { ...res, stdout: lines.join('\n'), rc: lines.length ? 0 : 1 };
    } else if (t[0] === 'wc' && t[1] === '-l') {
      res = { ...res, stdout: String(res.stdout ? res.stdout.split('\n').length : 0) };
    } else if (t[0] === 'head' || t[0] === 'less' || t[0] === 'more') {
      // no-op
    } else {
      return err(`bash: ${t[0]}: command not found`, 127);
    }
  }
  return res;
}

function execOne(h: HostState, line: string, asRoot: boolean, cwd: string): ShellResult {
  const t = tokenize(line);
  if (!t.length) return ok();
  let [cmd, ...args] = t;
  if (cmd === 'sudo') {
    if (!args.length) return err('usage: sudo command');
    return execOne(h, args.join(' '), true, cwd);
  }
  const user = asRoot ? 'root' : 'ansible';
  const needRoot = (what: string) => err(`${what}: Permission denied (try sudo)`);
  const abs = (p: string) => (p.startsWith('/') ? p : p === '~' ? '/home/ansible' : `${cwd.replace(/\/$/, '')}/${p}`);

  switch (cmd) {
    case 'hostname':
      if (args[0] === '-I') return ok(h.ip);
      if (args[0] === '-f') return ok(`${h.name}.lab.local`);
      return ok(h.name);
    case 'whoami':
      return ok(user);
    case 'pwd':
      return ok(cwd);
    case 'echo':
      return ok(args.join(' ').replace(/\$HOSTNAME/g, h.name).replace(/\$USER/g, user));
    case 'date':
      return ok('Tue Oct 13 10:42:07 UTC 2026');
    case 'uptime':
      return ok(fmtUptime(h));
    case 'uname':
      if (args.includes('-r')) return ok(h.distro === 'CentOS' ? '3.10.0-1160.el7.x86_64' : '5.14.0-427.13.1.el9_4.x86_64');
      return ok(`Linux ${h.name} 5.14.0-427.13.1.el9_4.x86_64 #1 SMP PREEMPT_DYNAMIC x86_64 GNU/Linux`);
    case 'free': {
      const used = Math.round(h.memMb * 0.31);
      return ok(`               total        used        free      shared  buff/cache   available
Mem:          ${String(h.memMb).padStart(6)}      ${String(used).padStart(6)}      ${String(h.memMb - used - 600).padStart(6)}          12         600      ${String(h.memMb - used).padStart(6)}
Swap:           2047           0        2047`);
    }
    case 'df':
      return ok(`Filesystem             Size  Used Avail Use% Mounted on
/dev/mapper/rhel-root   36G  4.2G   32G  12% /
/dev/vda1             1014M  287M  728M  29% /boot`);
    case 'ip':
      return ok(`lo               UNKNOWN        127.0.0.1/8 ::1/128
eth0             UP             ${h.ip}/24`);
    case 'id': {
      const name = args[0] ?? user;
      if (name === 'root') return ok('uid=0(root) gid=0(root) groups=0(root)');
      const u = h.users[name];
      if (!u) return err(`id: '${name}': no such user`);
      const gid = h.groups[u.group] ?? u.uid;
      const extra = u.groups.map((g) => `${h.groups[g]}(${g})`);
      return ok(`uid=${u.uid}(${name}) gid=${gid}(${u.group}) groups=${[`${gid}(${u.group})`, ...extra].join(',')}`);
    }
    case 'getent': {
      if (args[0] === 'passwd') {
        const all = passwd(h).split('\n');
        if (!args[1]) return ok(all.join('\n'));
        const l = all.find((x) => x.startsWith(args[1] + ':'));
        return l ? ok(l) : err('', 2);
      }
      if (args[0] === 'group') {
        const all = groupFile(h).split('\n');
        if (!args[1]) return ok(all.join('\n'));
        const l = all.find((x) => x.startsWith(args[1] + ':'));
        return l ? ok(l) : err('', 2);
      }
      return err('getent: unsupported database');
    }
    case 'cat': {
      if (!args.length) return err('cat: missing file operand');
      const outs: string[] = [];
      for (const a of args) {
        const p = abs(a);
        if (p.startsWith('/etc/sudoers.d/') && !asRoot) return err(`cat: ${a}: Permission denied`);
        if (p.match(/^\/home\/[^/]+\/\.ssh/) && !asRoot && !p.startsWith('/home/ansible')) return err(`cat: ${a}: Permission denied`);
        const c = readFile(h, p);
        if (c === undefined) return err(isDir(h, p) ? `cat: ${a}: Is a directory` : `cat: ${a}: No such file or directory`);
        outs.push(c.replace(/\n$/, ''));
      }
      return ok(outs.join('\n'));
    }
    case 'ls': {
      const flags = args.filter((a) => a.startsWith('-')).join('');
      const target = abs(args.find((a) => !a.startsWith('-')) ?? cwd);
      if (readFile(h, target) !== undefined) return ok(target);
      if (!isDir(h, target)) return err(`ls: cannot access '${target}': No such file or directory`, 2);
      const kids = listDir(h, target).filter((k) => flags.includes('a') || !k.startsWith('.'));
      if (flags.includes('l')) {
        return ok(
          `total ${kids.length * 4}\n` +
            kids
              .map((k) => {
                const p = `${target === '/' ? '' : target}/${k}`;
                const d = isDir(h, p) && readFile(h, p) === undefined;
                const owner = target === '/home' ? k : 'root';
                return `${d ? 'drwxr-xr-x.' : '-rw-r--r--.'} 1 ${owner.padEnd(7)} ${owner.padEnd(7)} ${String(d ? 4096 : (readFile(h, p) ?? '').length).padStart(5)} Oct 13 10:42 ${k}`;
              })
              .join('\n'),
        );
      }
      return ok(kids.join('  '));
    }
    case 'rpm': {
      if (args[0] !== '-q' || !args[1]) return err('rpm: only "rpm -q <package>" is supported in this lab');
      return h.packages.includes(args[1])
        ? ok(`${args[1]}-${(PACKAGE_CATALOG[args[1]] ?? '1.0-1.el9').replace(/^\d+:/, '')}.x86_64`)
        : err(`package ${args[1]} is not installed`);
    }
    case 'yum':
    case 'dnf': {
      const sub = args.find((a) => !a.startsWith('-'));
      const pkgs = args.filter((a) => !a.startsWith('-') && a !== sub);
      if (sub === 'list' && pkgs[0] === 'installed') {
        const list = (pkgs[1] ? h.packages.filter((p) => p === pkgs[1]) : [...h.packages].sort()).map(
          (p) => `${(p + '.x86_64').padEnd(30)}${(PACKAGE_CATALOG[p] ?? 'el9').padEnd(26)}@rhel-9-baseos`,
        );
        if (!list.length) return err('Error: No matching Packages to list');
        return ok(['Installed Packages', ...list].join('\n'));
      }
      if (sub === 'install' || sub === 'remove') {
        if (!asRoot) return err('Error: This command has to be run with superuser privileges (under the root user on most systems).');
        const out: string[] = [];
        for (const p of pkgs) {
          if (sub === 'install') {
            if (!PACKAGE_CATALOG[p]) return err(`No match for argument: ${p}\nError: Unable to find a match: ${p}`);
            if (h.packages.includes(p)) out.push(`Package ${p} is already installed.`);
            else {
              installPackage(h, p);
              out.push(`Installed:\n  ${p}-${PACKAGE_CATALOG[p]}.x86_64`);
            }
          } else {
            if (!h.packages.includes(p)) out.push(`No match for argument: ${p}\nNo packages marked for removal.`);
            else {
              removePackage(h, p);
              out.push(`Removed:\n  ${p}-${PACKAGE_CATALOG[p] ?? ''}.x86_64`);
            }
          }
        }
        return ok(out.join('\n') + '\n\nComplete!');
      }
      return err(`dnf: try "dnf list installed", "sudo dnf install <pkg>" or "sudo dnf remove <pkg>"`);
    }
    case 'systemctl': {
      const [action, rawName] = args.filter((a) => !a.startsWith('-'));
      if (!action || !rawName) {
        return err('systemctl: try "systemctl status nginx", "systemctl is-active nginx", "sudo systemctl stop nginx"');
      }
      const name = svcName(rawName);
      const s = h.services[name];
      if (!s) {
        if (action === 'is-active') return { rc: 4, stdout: 'inactive', stderr: '' };
        return err(`Unit ${name}.service could not be found.`, 4);
      }
      const mutating = ['start', 'stop', 'restart', 'enable', 'disable', 'reload'];
      if (mutating.includes(action) && !asRoot) {
        return err(`Failed to ${action} ${name}.service: Access denied\nSee system logs and 'systemctl status ${name}.service' for details.`);
      }
      switch (action) {
        case 'status': {
          const lines = [
            `${s.running ? '●' : '○'} ${name}.service`,
            `     Loaded: loaded (/usr/lib/systemd/system/${name}.service; ${s.enabled ? 'enabled' : 'disabled'}; preset: disabled)`,
            `     Active: ${s.running ? 'active (running) since Tue 2026-10-13 10:31:55 UTC; 10min ago' : 'inactive (dead)'}`,
          ];
          if (s.running) lines.push(`   Main PID: ${1000 + name.length * 37} (${name})`);
          return { rc: s.running ? 0 : 3, stdout: lines.join('\n'), stderr: '' };
        }
        case 'is-active':
          return { rc: s.running ? 0 : 3, stdout: s.running ? 'active' : 'inactive', stderr: '' };
        case 'is-enabled':
          return { rc: s.enabled ? 0 : 1, stdout: s.enabled ? 'enabled' : 'disabled', stderr: '' };
        case 'start':
        case 'restart':
        case 'reload':
          s.running = true;
          return ok();
        case 'stop':
          s.running = false;
          return ok();
        case 'enable':
          s.enabled = true;
          return ok(`Created symlink /etc/systemd/system/multi-user.target.wants/${name}.service.`);
        case 'disable':
          s.enabled = false;
          return ok(`Removed "/etc/systemd/system/multi-user.target.wants/${name}.service".`);
      }
      return err(`Unknown command verb ${action}.`);
    }
    case 'firewall-cmd':
      if (args.includes('--list-services')) return ok(h.firewall.join(' '));
      if (args.includes('--state')) return ok('running');
      return err('firewall-cmd: try "firewall-cmd --list-services"');
    case 'curl': {
      const url = args.find((a) => !a.startsWith('-')) ?? '';
      const local = /^(https?:\/\/)?(localhost|127\.0\.0\.1)/.test(url) || url.includes(h.name);
      if (!local) return err(`curl: (6) Could not resolve host: ${url}`, 6);
      if (!h.services.nginx?.running && !h.services.httpd?.running) {
        return err('curl: (7) Failed to connect to localhost port 80 after 0 ms: Connection refused', 7);
      }
      return ok(readFile(h, '/usr/share/nginx/html/index.html') ?? '');
    }
    case 'useradd': {
      if (!asRoot) return needRoot('useradd');
      const name = args.filter((a) => !a.startsWith('-')).pop();
      if (!name) return err('useradd: missing user name');
      if (h.users[name]) return err(`useradd: user '${name}' already exists`, 9);
      addUser(h, name);
      return ok();
    }
    case 'userdel': {
      if (!asRoot) return needRoot('userdel');
      const name = args.filter((a) => !a.startsWith('-')).pop();
      if (!name || !h.users[name]) return err(`userdel: user '${name}' does not exist`, 6);
      delUser(h, name);
      return ok();
    }
    case 'vi':
    case 'vim':
    case 'nano':
      return err(`${cmd}: editors are disabled in this demo. That's the point: let Ansible make the changes!`);
    case 'help':
      return ok(
        'Commands on this worker:\n  ' +
          WORKER_COMMANDS.join(', ') +
          '\nTry: systemctl status nginx | curl localhost | id alice | cat /etc/motd | rpm -q htop | exit',
      );
    default:
      return err(`bash: ${cmd}: command not found`, 127);
  }
}
