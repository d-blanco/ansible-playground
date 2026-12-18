import type { Ctx, Line, ModuleResult, World } from './types';
import { LAB, PACKAGE_CATALOG } from './initial';
import { LAB_FILES, PLAYBOOKS } from './labfs';
import { inventoryGraph, inventoryIni, inventoryList, resolvePattern } from './inventory';
import { MODULES, runModule } from './modules';
import { exec, tokenize, WORKER_COMMANDS } from './shell';
import { docFull, docList, docSnippet, findDoc } from './docs';
import { jsonPretty, json1, listHosts, listTasks, loadPlaybook, runPlaybook } from './playbook';

export const CONTROLLER_COMMANDS = [
  'ansible', 'ansible-doc', 'ansible-inventory', 'ansible-playbook', 'ansible-galaxy', 'cat', 'cd', 'clear', 'echo', 'help',
  'hostname', 'ls', 'pwd', 'ssh', 'tree', 'whoami',
];

// ---------------------------------------------------------------------------
// controller filesystem (read-only view of LAB_FILES + live inventory.ini)

function normPath(cwd: string, p: string): string {
  let path = p.startsWith('/') ? p : p.startsWith('~') ? '/home/ansible' + p.slice(1) : `${cwd}/${p}`;
  const out: string[] = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  path = '/' + out.join('/');
  return path;
}

function labRel(abs: string): string | null {
  if (abs === LAB) return '';
  if (abs.startsWith(LAB + '/')) return abs.slice(LAB.length + 1);
  return null;
}

export function readController(w: World, abs: string): string | undefined {
  const rel = labRel(abs);
  if (rel === null) return undefined;
  if (rel === 'inventory.ini') return inventoryIni(w);
  return LAB_FILES[rel];
}

function allLabFiles(): string[] {
  return [...Object.keys(LAB_FILES), 'inventory.ini'].sort();
}

function isControllerDir(abs: string): boolean {
  if (abs === '/' || abs === '/home' || abs === '/home/ansible' || abs === LAB) return true;
  const rel = labRel(abs);
  return rel !== null && allLabFiles().some((f) => f.startsWith(rel + '/'));
}

function listController(abs: string): string[] {
  if (abs === '/') return ['bin', 'etc', 'home', 'usr', 'var'];
  if (abs === '/home') return ['ansible'];
  if (abs === '/home/ansible') return ['ansible-lab'];
  const rel = labRel(abs);
  if (rel === null) return [];
  const prefix = rel ? rel + '/' : '';
  const kids = new Set<string>();
  for (const f of allLabFiles()) if (f.startsWith(prefix)) kids.add(f.slice(prefix.length).split('/')[0]);
  return [...kids].sort();
}

function tree(abs: string, prefix = ''): string[] {
  const out: string[] = [];
  const kids = listController(abs);
  kids.forEach((k, i) => {
    const last = i === kids.length - 1;
    const child = `${abs}/${k}`;
    const dir = isControllerDir(child);
    out.push(`${prefix}${last ? '└── ' : '├── '}${k}${dir ? '/' : ''}`);
    if (dir) out.push(...tree(child, prefix + (last ? '    ' : '│   ')));
  });
  return out;
}

// ---------------------------------------------------------------------------

function splitPipes(line: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let q: string | null = null;
  for (const ch of line) {
    if (q) {
      if (ch === q) q = null;
      cur += ch;
    } else if (ch === '"' || ch === "'") {
      q = ch;
      cur += ch;
    } else if (ch === '|') {
      parts.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  parts.push(cur.trim());
  return parts;
}

function parseKv(s: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const re = /([\w]+)=("([^"]*)"|'([^']*)'|(\S+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out[m[1]] = m[3] ?? m[4] ?? m[5];
  return out;
}

const textOf = (l: Line) => l.map((s) => s[0]).join('');

export async function execute(raw: string, ctx: Ctx) {
  const line = raw.trim();
  if (!line) return;
  const pipes = splitPipes(line);
  const w = ctx.world;

  // In a worker session the shell handles pipes itself.
  if (w.session) return workerCommand(line, ctx);

  // Support "<cmd> | grep foo" on the controller by filtering printed lines.
  let c = ctx;
  if (pipes.length > 1) {
    const filters = pipes.slice(1).map((p) => tokenize(p));
    for (const f of filters) {
      if (f[0] !== 'grep' && f[0] !== 'less' && f[0] !== 'head' && f[0] !== 'more') {
        ctx.print(`bash: ${f[0]}: command not found (only "| grep" is supported here)`, 'fail');
        return;
      }
    }
    c = {
      ...ctx,
      print(text, cls) {
        const plain = typeof text === 'string' ? text : textOf(text);
        for (const f of filters) {
          if (f[0] !== 'grep') continue;
          const needle = f[f.length - 1];
          const inv = f.includes('-v');
          const ci = f.includes('-i');
          const hit = ci ? plain.toLowerCase().includes(needle.toLowerCase()) : plain.includes(needle);
          if (hit === inv) return;
        }
        ctx.print(text, cls);
      },
    };
  }
  return controllerCommand(pipes[0], c);
}

async function workerCommand(line: string, ctx: Ctx) {
  const w = ctx.world;
  const host = w.hosts[w.session!];
  const t = tokenize(line);
  if (t[0] === 'exit' || t[0] === 'logout') {
    ctx.print('logout');
    ctx.print(`Connection to ${host.name} closed.`, 'dim');
    ctx.link(host.name, null);
    w.session = null;
    ctx.commit();
    return;
  }
  if (t[0] === 'clear') return ctx.clear();
  if (t[0] === 'ssh') return ctx.print(`Let's not nest SSH sessions. Type "exit" to get back to the controller first.`, 'warn');
  if (t[0]?.startsWith('ansible')) {
    ctx.print(`bash: ${t[0]}: command not found`, 'fail');
    ctx.print(`Ansible is only installed on the controller. Workers just need SSH + Python: that's "agentless".`, 'info');
    return;
  }
  const r = exec(host, line, false);
  if (r.stdout) ctx.print(r.stdout);
  if (r.stderr) ctx.print(r.stderr, 'fail');
  ctx.commit();
}

async function controllerCommand(line: string, ctx: Ctx) {
  const w = ctx.world;
  const t = tokenize(line);
  const [cmd, ...args] = t;

  switch (cmd) {
    case 'clear':
      return ctx.clear();
    case 'help':
      return help(ctx);
    case 'hostname':
      return ctx.print('control');
    case 'whoami':
      return ctx.print('ansible');
    case 'pwd':
      return ctx.print(w.cwd);
    case 'echo':
      return ctx.print(args.join(' '));
    case 'cd': {
      const target = normPath(w.cwd, args[0] ?? LAB);
      if (!isControllerDir(target)) return ctx.print(`bash: cd: ${args[0]}: No such file or directory`, 'fail');
      w.cwd = target;
      ctx.commit();
      return;
    }
    case 'ls': {
      const p = normPath(w.cwd, args.find((a) => !a.startsWith('-')) ?? '.');
      if (readController(w, p) !== undefined) return ctx.print(p.split('/').pop()!);
      if (!isControllerDir(p)) return ctx.print(`ls: cannot access '${args[0]}': No such file or directory`, 'fail');
      const kids = listController(p);
      return ctx.print(kids.map((k) => [k + '  ', isControllerDir(`${p}/${k}`) && !k.includes('.') ? 'info' : undefined] as [string, string?]));
    }
    case 'tree': {
      const p = normPath(w.cwd, args[0] ?? '.');
      if (!isControllerDir(p)) return ctx.print(`${args[0]} [error opening dir]`, 'fail');
      ctx.print(args[0] ?? '.', 'info');
      tree(p).forEach((l) => ctx.print(l));
      return;
    }
    case 'cat': {
      if (!args.length) return ctx.print('cat: missing file operand', 'fail');
      for (const a of args) {
        const p = normPath(w.cwd, a);
        const c = readController(w, p);
        if (c === undefined) {
          ctx.print(isControllerDir(p) ? `cat: ${a}: Is a directory` : `cat: ${a}: No such file or directory`, 'fail');
          continue;
        }
        c.replace(/\n$/, '').split('\n').forEach((l) => ctx.print(l));
      }
      return;
    }
    case 'vi':
    case 'vim':
    case 'nano':
      return ctx.print(`Editing is disabled in this demo. Open files in the Explorer panel to read them.`, 'warn');
    case 'ssh':
      return ssh(args, ctx);
    case 'ansible':
      return adhoc(args, ctx);
    case 'ansible-doc':
      return ansibleDoc(args, ctx);
    case 'ansible-inventory':
      if (args.includes('--graph')) return inventoryGraph(w).split('\n').forEach((l) => ctx.print(l));
      if (args.includes('--list')) return inventoryList(w).split('\n').forEach((l) => ctx.print(l));
      return ctx.print('usage: ansible-inventory --graph | --list', 'warn');
    case 'ansible-playbook':
      return playbook(args, ctx);
    case 'ansible-galaxy':
      if (args[0] === 'collection' && args[1] === 'list') {
        ['', '# /usr/share/ansible/collections/ansible_collections', 'Collection        Version', '----------------- -------', 'ansible.posix     1.5.4', 'community.general 8.3.0'].forEach((l) => ctx.print(l));
        return;
      }
      return ctx.print('This lab supports: ansible-galaxy collection list', 'warn');
    case 'sudo':
      return ctx.print(`No need for sudo on the controller. Use "--become" (-b) to escalate on the workers.`, 'warn');
    case 'dnf':
    case 'yum':
    case 'systemctl':
      return ctx.print(`You're on the controller. Try it on a worker: "ssh web1", or remotely with "ansible ... -m ${cmd === 'systemctl' ? 'service' : 'dnf'}".`, 'warn');
    case 'exit':
      return ctx.print(`You're already on the controller.`, 'dim');
    default:
      ctx.print(`bash: ${cmd}: command not found`, 'fail');
      ctx.print(`Type "help" to see what this lab can do.`, 'dim');
  }
}

function help(ctx: Ctx) {
  const rows: [string, string][] = [
    ['ansible all -m ping', 'check SSH + Python on every host'],
    ['ansible webservers -a "uptime"', 'ad hoc command (default module: command)'],
    ['ansible web1 -m setup -a "filter=ansible_dist*"', 'gather facts'],
    ['ansible webservers -b -m dnf -a "name=htop"', 'install a package (-b = become root)'],
    ['ansible-inventory --graph', 'show the inventory tree'],
    ['ansible-doc -l | grep dnf', 'search module docs'],
    ['ansible-doc user   /   ansible-doc -s user', 'full docs / snippet'],
    ['ansible-playbook site.yml --check', 'dry run'],
    ['ansible-playbook site.yml', 'apply the playbook'],
    ['ansible-playbook site.yml --limit web1', 'run on a subset'],
    ['ssh web1', 'log into a worker (exit to come back)'],
    ['ls, cd, cat, tree', 'look around ~/ansible-lab'],
  ];
  ctx.print('Things to try (Tab completes, Up/Down = history, Ctrl+C = stop, Ctrl+L = clear):', 'bold');
  for (const [a, b] of rows) ctx.print([[`  ${a.padEnd(48)}`, 'info'], [b, 'dim']]);
}

async function ssh(args: string[], ctx: Ctx) {
  const w = ctx.world;
  const target = args.find((a) => !a.startsWith('-'))?.split('@').pop();
  if (!target) return ctx.print('usage: ssh <host>', 'warn');
  const h = w.hosts[target] ?? Object.values(w.hosts).find((x) => x.ip === target);
  if (!h) return ctx.print(`ssh: Could not resolve hostname ${target}: Name or service not known`, 'fail');
  ctx.link(h.name, 'blue');
  await ctx.sleep(h.reachable ? 400 : 2200);
  if (!h.reachable) {
    ctx.link(h.name, null);
    ctx.flash(h.name, 'unreachable');
    w.lastStatus[h.name] = 'unreachable';
    ctx.commit();
    return ctx.print(`ssh: connect to host ${h.ip} port 22: Connection timed out`, 'fail');
  }
  const motd = h.files['/etc/motd'];
  if (motd) motd.replace(/\n$/, '').split('\n').forEach((l) => ctx.print(l, 'changed'));
  ctx.print(`Last login: Tue Oct 13 09:58:12 2026 from 10.0.0.10`, 'dim');
  w.session = h.name;
  ctx.commit();
}

// ---------------------------------------------------------------------------
// ad hoc

const INTERP = { ansible_facts: { discovered_interpreter_python: '/usr/bin/python3' } };

async function adhoc(args: string[], ctx: Ctx) {
  const w = ctx.world;
  if (!args.length || args[0] === '-h' || args[0] === '--help') {
    ctx.print('usage: ansible <host-pattern> [-m MODULE_NAME] [-a MODULE_ARGS] [-b] [-C] [-o] [--list-hosts]', 'warn');
    return;
  }
  if (args[0] === '--version') {
    [
      'ansible [core 2.16.3]',
      `  config file = ${LAB}/ansible.cfg`,
      "  configured module search path = ['/home/ansible/.ansible/plugins/modules', '/usr/share/ansible/plugins/modules']",
      '  ansible python module location = /usr/lib/python3.11/site-packages/ansible',
      '  ansible collection location = /home/ansible/.ansible/collections:/usr/share/ansible/collections',
      '  executable location = /usr/bin/ansible',
      '  python version = 3.11.7 (main, Jan 22 2024, 00:00:00) [GCC 11.4.1 20231218 (Red Hat 11.4.1-3)] (/usr/bin/python3.11)',
      '  jinja version = 3.1.2',
      '  libyaml = True',
    ].forEach((l) => ctx.print(l));
    return;
  }
  let pattern = '';
  let module = 'command';
  let moduleGiven = false;
  let argStr = '';
  let become = false;
  let check = false;
  let oneLine = false;
  let listOnly = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-m' || a === '--module-name') { module = args[++i] ?? ''; moduleGiven = true; }
    else if (a === '-a' || a === '--args') argStr = args[++i] ?? '';
    else if (a === '-b' || a === '--become') become = true;
    else if (a === '-C' || a === '--check') check = true;
    else if (a === '-o' || a === '--one-line') oneLine = true;
    else if (a === '--list-hosts') listOnly = true;
    else if (a === '-i' || a === '--inventory' || a === '-u' || a === '-f' || a === '--forks') i++;
    else if (a === '-K' || a === '-v' || a === '-vv' || a === '-vvv') { /* ignore */ }
    else if (a.startsWith('-')) return ctx.print(`ansible: error: unrecognized arguments: ${a}`, 'fail');
    else if (!pattern) pattern = a;
    else return ctx.print(`ansible: error: unrecognized arguments: ${a}  (hint: quote the -a arguments)`, 'fail');
  }
  if (!pattern) return ctx.print('ERROR! Missing target hosts', 'fail');

  const short = module.replace(/^(ansible\.builtin|ansible\.posix)\./, '');
  if (!MODULES.includes(short)) {
    ctx.print(`ERROR! couldn't resolve module/action '${module}'. This often indicates a misspelling, missing collection, or incorrect module path.`, 'fail');
    return;
  }

  const { hosts, unmatched } = resolvePattern(w, pattern);
  for (const u of unmatched) ctx.print(`[WARNING]: Could not match supplied host pattern, ignoring: ${u}`, 'warn');
  if (!hosts.length) {
    ctx.print('[WARNING]: No hosts matched, nothing to do', 'warn');
    return;
  }
  if (!listOnly && !moduleGiven && !argStr) return ctx.print(`ERROR! No argument passed to command module`, 'fail');
  if (listOnly) {
    ctx.print(`  hosts (${hosts.length}):`);
    hosts.forEach((h) => ctx.print(`    ${h}`));
    return;
  }

  const freeform = short === 'command' || short === 'shell' ? argStr : undefined;
  const kv = freeform === undefined ? parseKv(argStr) : {};
  if (short === 'shell' || short === 'command') {
    if (!argStr) return ctx.print(`ERROR! No argument passed to ${short} module`, 'fail');
  }

  hosts.forEach((h) => ctx.link(h, 'green'));
  const results = hosts.map((name) => {
    const h = w.hosts[name];
    const delay = h.reachable ? 200 + Math.random() * 450 : 1600;
    let res: ModuleResult | null = null;
    if (h.reachable) res = runModule(h, short, kv, { become, check, freeform, scope: { inventory_hostname: name } });
    return { name, delay, res };
  });
  results.sort((a, b) => a.delay - b.delay);
  let elapsed = 0;
  for (const { name, delay, res } of results) {
    await ctx.sleep(delay - elapsed);
    elapsed = delay;
    ctx.link(name, null);
    const h = w.hosts[name];
    if (!res) {
      const data = { changed: false, msg: `Failed to connect to the host via ssh: ssh: connect to host ${h.ip} port 22: Connection timed out`, unreachable: true };
      printBlock(ctx, `${name} | UNREACHABLE!`, data, 'fail', oneLine);
      ctx.flash(name, 'unreachable');
      w.lastStatus[name] = 'unreachable';
      ctx.commit();
      continue;
    }
    if (freeform !== undefined && res.rc !== undefined && !(res.data as { skipped?: boolean }).skipped) {
      const failed = res.status === 'failed';
      const cls = failed ? 'fail' : 'changed';
      const body = [res.stdout, res.stderr].filter(Boolean).join('\n');
      if (oneLine) ctx.print(`${name} | ${failed ? 'FAILED' : 'CHANGED'} | rc=${res.rc} | (stdout) ${body.replace(/\n/g, '\\n')}`, cls);
      else {
        ctx.print(`${name} | ${failed ? 'FAILED' : 'CHANGED'} | rc=${res.rc} >>`, cls);
        if (res.stdout) res.stdout.split('\n').forEach((l) => ctx.print(l, cls));
        if (res.stderr) res.stderr.split('\n').forEach((l) => ctx.print(l, cls));
        if (failed) ctx.print('non-zero return code', 'fail');
      }
    } else {
      const label = res.status === 'failed' ? 'FAILED!' : res.status === 'changed' ? 'CHANGED' : 'SUCCESS';
      const cls = res.status === 'failed' ? 'fail' : res.status === 'changed' ? 'changed' : 'ok';
      const data = short === 'setup' ? res.data : { ...INTERP, ...res.data };
      printBlock(ctx, `${name} | ${label}`, data, cls, oneLine);
    }
    ctx.flash(name, res.status);
    w.lastStatus[name] = res.status;
    ctx.commit();
  }
}

function printBlock(ctx: Ctx, head: string, data: unknown, cls: string, oneLine: boolean) {
  if (oneLine) return ctx.print(`${head} => ${json1(data)}`, cls);
  const body = jsonPretty(data).split('\n');
  ctx.print(`${head} => ${body[0]}`, cls);
  body.slice(1).forEach((l) => ctx.print(l, cls));
}

// ---------------------------------------------------------------------------

function ansibleDoc(args: string[], ctx: Ctx) {
  if (!args.length) return ctx.print('usage: ansible-doc [-l] [-s] <module>', 'warn');
  if (args.includes('-l') || args.includes('--list')) {
    docList().forEach((l) => ctx.print(l));
    return;
  }
  const snippet = args.includes('-s') || args.includes('--snippet');
  const name = args.find((a) => !a.startsWith('-'));
  if (!name) return ctx.print('usage: ansible-doc [-l] [-s] <module>', 'warn');
  if (!findDoc(name)) {
    ctx.print(`[WARNING]: ${name} was not found`, 'warn');
    ctx.print('(this lab has docs for: ' + Object.keys(docsShort()).join(', ') + ')', 'dim');
    return;
  }
  const lines = snippet ? docSnippet(name)! : docFull(name)!;
  for (const l of lines) {
    if (/^> /.test(l) || l === 'EXAMPLES:' || l.startsWith('OPTIONS')) ctx.print(l, 'bold');
    else if (/^ {2}\S.*\(required\)/.test(l)) ctx.print(l, 'fail');
    else if (/^ {2}\S/.test(l) && !snippet) ctx.print(l, 'info');
    else ctx.print(l);
  }
}

function docsShort() {
  return Object.fromEntries(MODULES.filter((m) => findDoc(m)).map((m) => [m, true]));
}

// ---------------------------------------------------------------------------

async function playbook(args: string[], ctx: Ctx) {
  const w = ctx.world;
  let file = '';
  let check = false;
  let limit: string | undefined;
  let verbose = false;
  let mode: 'run' | 'syntax' | 'tasks' | 'hosts' = 'run';
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--check' || a === '-C') check = true;
    else if (a === '--limit' || a === '-l') limit = args[++i];
    else if (a.startsWith('--limit=')) limit = a.slice(8);
    else if (a === '-v' || a === '-vv' || a === '-vvv') verbose = true;
    else if (a === '--syntax-check') mode = 'syntax';
    else if (a === '--list-tasks') mode = 'tasks';
    else if (a === '--list-hosts') mode = 'hosts';
    else if (a === '-i' || a === '--inventory') i++;
    else if (a === '-b' || a === '--become' || a === '--diff' || a === '-D' || a === '-K') { /* accepted */ }
    else if (a.startsWith('-')) return ctx.print(`ansible-playbook: error: unrecognized arguments: ${a}`, 'fail');
    else file = a;
  }
  if (!file) {
    ctx.print('usage: ansible-playbook [--check] [--limit SUBSET] [--list-tasks] [--syntax-check] playbook.yml', 'warn');
    ctx.print('playbooks here: ' + PLAYBOOKS.join(', '), 'dim');
    return;
  }
  const abs = normPath(w.cwd, file);
  const rel = labRel(abs);
  if (rel === null || LAB_FILES[rel] === undefined) {
    ctx.print(`ERROR! the playbook: ${file} could not be found`, 'fail');
    return;
  }
  let plays;
  try {
    plays = loadPlaybook(rel);
  } catch (e) {
    (e as Error).message.split('\n').forEach((l) => ctx.print(l, 'fail'));
    return;
  }
  if (mode === 'syntax') {
    ctx.print('');
    ctx.print(`playbook: ${file}`, 'ok');
    return;
  }
  if (mode === 'tasks') return listTasks(ctx, file, plays);
  if (mode === 'hosts') return listHosts(ctx, file, plays, limit);
  await runPlaybook(ctx, rel, plays, { check, limit, verbose });
}

// ---------------------------------------------------------------------------
// Tab completion

export function complete(w: World, input: string): { replace: string; options: string[] } {
  const endsWithSpace = /\s$/.test(input);
  const toks = input.trim() ? input.trim().split(/\s+/) : [];
  const cur = endsWithSpace ? '' : toks.pop() ?? '';
  const prev = toks[toks.length - 1];
  let pool: string[];
  if (!toks.length) {
    pool = w.session ? [...WORKER_COMMANDS, 'clear'] : CONTROLLER_COMMANDS;
  } else if (w.session) {
    const cmd = toks[0] === 'sudo' ? toks[1] : toks[0];
    if (cmd === 'systemctl') pool = toks.length <= (toks[0] === 'sudo' ? 2 : 1) ? ['status', 'start', 'stop', 'restart', 'is-active', 'enable', 'disable'] : Object.keys(w.hosts[w.session].services);
    else if (cmd === 'id') pool = Object.keys(w.hosts[w.session].users);
    else if (cmd === 'dnf' || cmd === 'rpm') pool = ['install', 'remove', 'list', 'installed', '-q', ...Object.keys(PACKAGE_CATALOG)];
    else if (cmd === 'cat' || cmd === 'ls') pool = ['/etc/motd', '/etc/passwd', '/etc/group', '/etc/redhat-release', '/etc/nginx/nginx.conf', '/etc/sudoers.d/devops', '/usr/share/nginx/html/index.html', '/home'];
    else pool = [];
  } else if (prev === '-m') pool = MODULES;
  else if (toks[0] === 'ansible-doc') pool = ['-l', '-s', ...MODULES];
  else if (toks[0] === 'ansible' && toks.length === 1) pool = ['all', ...w.groupOrder, 'ungrouped', ...w.hostOrder, '--version'];
  else if (toks[0] === 'ansible') pool = ['-m', '-a', '-b', '--become', '--check', '-o', '--list-hosts'];
  else if (prev === '--limit' || prev === '-l') pool = [...w.groupOrder, ...w.hostOrder];
  else if (toks[0] === 'ssh') pool = w.hostOrder;
  else if (toks[0] === 'ansible-inventory') pool = ['--graph', '--list'];
  else if (toks[0] === 'ansible-playbook' && cur.startsWith('-')) pool = ['--check', '--limit', '--list-tasks', '--list-hosts', '--syntax-check', '-v'];
  else {
    // file path completion relative to cwd
    const slash = cur.lastIndexOf('/');
    const dirPart = slash >= 0 ? cur.slice(0, slash + 1) : '';
    const abs = normPath(w.cwd, dirPart || '.');
    pool = listController(abs).map((k) => dirPart + k + (isControllerDir(`${abs}/${k}`) && !k.includes('.') ? '/' : ''));
    if (toks[0] === 'ansible-playbook') pool = pool.filter((p) => p.endsWith('.yml') || p.endsWith('/'));
  }
  const options = pool.filter((p) => p.startsWith(cur));
  if (!options.length) return { replace: input, options: [] };
  // longest common prefix
  let lcp = options[0];
  for (const o of options) while (!o.startsWith(lcp)) lcp = lcp.slice(0, -1);
  const base = input.slice(0, input.length - cur.length);
  const done = options.length === 1 && !lcp.endsWith('/');
  return { replace: base + lcp + (done ? ' ' : ''), options: options.length > 1 ? options : [] };
}

export function prompt(w: World): string {
  if (w.session) return `[ansible@${w.session} ~]$ `;
  const dir = w.cwd === '/home/ansible' ? '~' : w.cwd.split('/').pop() || '/';
  return `[ansible@control ${dir}]$ `;
}
