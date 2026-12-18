// Trimmed-down ansible-doc content for the modules used in the lab.

type Opt = { name: string; desc: string; type?: string; required?: boolean; default?: string; choices?: string[] };
type Doc = { fqcn: string; short: string; desc: string; options: Opt[]; examples: string };

export const DOCS: Record<string, Doc> = {
  ping: {
    fqcn: 'ansible.builtin.ping',
    short: 'Try to connect to host, verify a usable python and return pong on success',
    desc: 'A trivial test module, this module always returns `pong` on successful contact. It does not make sense in playbooks, but it is useful from `/usr/bin/ansible` to verify the ability to login and that a usable Python is configured. This is NOT ICMP ping, this is just a trivial test module that requires Python on the remote node.',
    options: [{ name: 'data', desc: 'Data to return for the `ping` return value.', type: 'str', default: 'pong' }],
    examples: `- name: Example from an Ansible Playbook
  ansible.builtin.ping:

# ad hoc:  ansible webservers -m ping`,
  },
  command: {
    fqcn: 'ansible.builtin.command',
    short: 'Execute commands on targets',
    desc: 'The `command` module takes the command name followed by a list of space-delimited arguments. The command will not be processed through the shell, so variables like `$HOSTNAME` and operations like `"*"`, `"<"`, `">"`, `"|"`, `";"` and `"&"` will not work. Use the `shell` module if you need these features. This is the DEFAULT module for ad hoc commands.',
    options: [
      { name: 'cmd', desc: 'The command to run.', type: 'str' },
      { name: 'creates', desc: 'A filename or glob pattern. If a matching file already exists, this step will NOT be run.', type: 'path' },
      { name: 'chdir', desc: 'Change into this directory before running the command.', type: 'path' },
    ],
    examples: `- name: Return motd to registered var
  ansible.builtin.command: cat /etc/motd
  register: mymotd

# ad hoc:  ansible all -a "uptime"`,
  },
  shell: {
    fqcn: 'ansible.builtin.shell',
    short: 'Execute shell commands on targets',
    desc: 'The `shell` module takes the command name followed by a list of space-delimited arguments. It is almost exactly like the `command` module but runs the command through a shell (`/bin/sh`) on the remote node, so pipes and redirects work.',
    options: [
      { name: 'cmd', desc: 'The command to run followed by optional arguments.', type: 'str' },
      { name: 'chdir', desc: 'Change into this directory before running the command.', type: 'path' },
    ],
    examples: `- name: Count users with a login shell
  ansible.builtin.shell: getent passwd | grep bash | wc -l`,
  },
  dnf: {
    fqcn: 'ansible.builtin.dnf',
    short: 'Manages packages with the `dnf` package manager',
    desc: 'Installs, upgrade, removes, and lists packages and groups with the `dnf` package manager.',
    options: [
      { name: 'name', desc: 'A package name or package specifier with version, like `name-1.0`. Can be a list.', type: 'list', required: true },
      { name: 'state', desc: 'Whether to install (`present`, `latest`), or remove (`absent`) a package.', type: 'str', default: 'present', choices: ['absent', 'installed', 'latest', 'present', 'removed'] },
      { name: 'update_cache', desc: 'Force dnf to check if cache is out of date and redownload if needed.', type: 'bool', default: 'false' },
    ],
    examples: `- name: Install the latest version of Apache
  ansible.builtin.dnf:
    name: httpd
    state: latest

- name: Install a list of packages
  ansible.builtin.dnf:
    name:
      - nginx
      - tmux
    state: present

# ad hoc:  ansible webservers -b -m dnf -a "name=htop state=present"`,
  },
  service: {
    fqcn: 'ansible.builtin.service',
    short: 'Manage services',
    desc: 'Controls services on remote hosts. Supported init systems include BSD init, OpenRC, SysV, Solaris SMF, systemd, upstart.',
    options: [
      { name: 'name', desc: 'Name of the service.', type: 'str', required: true },
      { name: 'state', desc: '`started`/`stopped` are idempotent actions that will not run commands unless necessary. `restarted` will always bounce the service.', type: 'str', choices: ['reloaded', 'restarted', 'started', 'stopped'] },
      { name: 'enabled', desc: 'Whether the service should start on boot.', type: 'bool' },
    ],
    examples: `- name: Start service nginx, if not started
  ansible.builtin.service:
    name: nginx
    state: started
    enabled: true`,
  },
  user: {
    fqcn: 'ansible.builtin.user',
    short: 'Manage user accounts',
    desc: 'Manage user accounts and user attributes.',
    options: [
      { name: 'name', desc: 'Name of the user to create, remove or modify.', type: 'str', required: true },
      { name: 'state', desc: 'Whether the account should exist or not.', type: 'str', default: 'present', choices: ['absent', 'present'] },
      { name: 'groups', desc: 'List of groups user will be added to.', type: 'list' },
      { name: 'append', desc: 'If `true`, add the user to the groups specified in `groups`. If `false`, user will only be added to the groups specified.', type: 'bool', default: 'false' },
      { name: 'comment', desc: 'Optionally sets the description (aka GECOS) of user account.', type: 'str' },
      { name: 'shell', desc: 'Optionally set the user\'s shell.', type: 'str' },
      { name: 'uid', desc: 'Optionally sets the UID of the user.', type: 'int' },
      { name: 'remove', desc: 'This only affects `state=absent`, it attempts to remove directories associated with the user.', type: 'bool', default: 'false' },
    ],
    examples: `- name: Add the user 'johnd' with a specific uid and a primary group of 'admin'
  ansible.builtin.user:
    name: johnd
    comment: John Doe
    uid: 1040
    groups: admin
    append: true

- name: Remove the user 'johnd'
  ansible.builtin.user:
    name: johnd
    state: absent
    remove: true`,
  },
  group: {
    fqcn: 'ansible.builtin.group',
    short: 'Add or remove groups',
    desc: 'Manage presence of groups on a host.',
    options: [
      { name: 'name', desc: 'Name of the group to manage.', type: 'str', required: true },
      { name: 'state', desc: 'Whether the group should be present or not on the remote host.', type: 'str', default: 'present', choices: ['absent', 'present'] },
      { name: 'gid', desc: 'Optional GID to set for the group.', type: 'int' },
    ],
    examples: `- name: Ensure group "somegroup" exists
  ansible.builtin.group:
    name: somegroup
    state: present`,
  },
  copy: {
    fqcn: 'ansible.builtin.copy',
    short: 'Copy files to remote locations',
    desc: 'The `copy` module copies a file or content from the local or remote machine to a location on the remote machine. Use the `template` module if you need variable interpolation.',
    options: [
      { name: 'dest', desc: 'Remote absolute path where the file should be copied to.', type: 'path', required: true },
      { name: 'src', desc: 'Local path to a file to copy to the remote server.', type: 'path' },
      { name: 'content', desc: 'When used instead of `src`, sets the contents of a file directly to the specified value.', type: 'str' },
      { name: 'mode', desc: 'The permissions of the destination file, like `"0644"`.', type: 'raw' },
    ],
    examples: `- name: Write a file with inline content
  ansible.builtin.copy:
    content: "Hello!\\n"
    dest: /tmp/hello.txt
    mode: "0644"

# ad hoc:  ansible all -m copy -a "content='hi' dest=/tmp/hi.txt"`,
  },
  template: {
    fqcn: 'ansible.builtin.template',
    short: 'Template a file out to a target host',
    desc: 'Templates are processed by the Jinja2 templating language. Variables like `{{ inventory_hostname }}` and facts like `{{ ansible_distribution }}` are filled in per host before the file is written.',
    options: [
      { name: 'src', desc: 'Path of a Jinja2 formatted template on the Ansible controller. Relative paths are looked up in the role\'s templates/ directory.', type: 'path', required: true },
      { name: 'dest', desc: 'Location to render the template to on the remote machine.', type: 'path', required: true },
      { name: 'mode', desc: 'The permissions of the destination file.', type: 'raw' },
    ],
    examples: `- name: Template a file to /etc/motd
  ansible.builtin.template:
    src: motd.j2
    dest: /etc/motd
    mode: "0644"`,
  },
  file: {
    fqcn: 'ansible.builtin.file',
    short: 'Manage files and file properties',
    desc: 'Set attributes of files, directories, or symlinks and their targets. Alternatively, remove files, symlinks or directories.',
    options: [
      { name: 'path', desc: 'Path to the file being managed.', type: 'path', required: true },
      { name: 'state', desc: 'What the path should be.', type: 'str', default: 'file', choices: ['absent', 'directory', 'file', 'hard', 'link', 'touch'] },
      { name: 'mode', desc: 'The permissions the resulting filesystem object should have.', type: 'raw' },
    ],
    examples: `- name: Create a directory if it does not exist
  ansible.builtin.file:
    path: /opt/myapp
    state: directory
    mode: "0755"`,
  },
  firewalld: {
    fqcn: 'ansible.posix.firewalld',
    short: 'Manage arbitrary ports/services with firewalld',
    desc: 'This module allows for addition or deletion of services and ports (either TCP or UDP) in either running or permanent firewalld rules.',
    options: [
      { name: 'service', desc: 'Name of a service to add/remove to/from firewalld.', type: 'str' },
      { name: 'state', desc: 'Enable or disable a setting.', type: 'str', required: true, choices: ['absent', 'disabled', 'enabled', 'present'] },
      { name: 'permanent', desc: 'Whether to apply this change to the permanent firewalld configuration.', type: 'bool' },
      { name: 'immediate', desc: 'Whether to apply this change to the runtime firewalld configuration.', type: 'bool', default: 'false' },
    ],
    examples: `- name: Permit traffic in default zone for https service
  ansible.posix.firewalld:
    service: https
    permanent: true
    immediate: true
    state: enabled`,
  },
  authorized_key: {
    fqcn: 'ansible.posix.authorized_key',
    short: 'Adds or removes an SSH authorized key',
    desc: 'Adds or removes SSH authorized keys for particular user accounts.',
    options: [
      { name: 'user', desc: 'The username on the remote host whose authorized_keys file will be modified.', type: 'str', required: true },
      { name: 'key', desc: 'The SSH public key(s), as a string or url.', type: 'str', required: true },
      { name: 'state', desc: 'Whether the given key should or should not be in the file.', type: 'str', default: 'present', choices: ['absent', 'present'] },
    ],
    examples: `- name: Set authorized key taken from file
  ansible.posix.authorized_key:
    user: charlie
    state: present
    key: "{{ lookup('file', '/home/charlie/.ssh/id_rsa.pub') }}"`,
  },
  setup: {
    fqcn: 'ansible.builtin.setup',
    short: 'Gathers facts about remote hosts',
    desc: 'This module is automatically called by playbooks to gather useful variables about remote hosts that can be used in playbooks. It can also be executed directly by `/usr/bin/ansible` to check what variables are available to a host.',
    options: [{ name: 'filter', desc: 'If supplied, only return facts that match one of the shell-style (fnmatch) patterns.', type: 'list', default: '[]' }],
    examples: `# ad hoc:  ansible web1 -m setup -a "filter=ansible_distribution*"`,
  },
  debug: {
    fqcn: 'ansible.builtin.debug',
    short: 'Print statements during execution',
    desc: 'This module prints statements during execution and can be useful for debugging variables or expressions without necessarily halting the playbook.',
    options: [
      { name: 'msg', desc: 'The customized message that is printed.', type: 'str', default: 'Hello world!' },
      { name: 'var', desc: 'A variable name to debug. Mutually exclusive with the `msg` option.', type: 'str' },
    ],
    examples: `- name: Print the OS
  ansible.builtin.debug:
    msg: "{{ inventory_hostname }} runs {{ ansible_distribution }}"`,
  },
};

DOCS.systemd = { ...DOCS.service, fqcn: 'ansible.builtin.systemd', short: 'Manage systemd units' };
DOCS.yum = { ...DOCS.dnf, fqcn: 'ansible.builtin.yum', short: 'Manages packages with the `yum` package manager' };
DOCS.package = { ...DOCS.dnf, fqcn: 'ansible.builtin.package', short: 'Generic OS package manager' };

// Extra entries so `ansible-doc -l` looks like the real (very long) list.
const EXTRA: Record<string, string> = {
  'ansible.builtin.apt': 'Manages apt-packages',
  'ansible.builtin.assert': 'Asserts given expressions are true',
  'ansible.builtin.cron': 'Manage cron.d and crontab entries',
  'ansible.builtin.fail': 'Fail with custom message',
  'ansible.builtin.fetch': 'Fetch files from remote nodes',
  'ansible.builtin.get_url': 'Downloads files from HTTP, HTTPS, or FTP to node',
  'ansible.builtin.git': 'Deploy software (or files) from git checkouts',
  'ansible.builtin.hostname': 'Manage hostname',
  'ansible.builtin.include_role': 'Load and execute a role',
  'ansible.builtin.lineinfile': 'Manage lines in text files',
  'ansible.builtin.package_facts': 'Package information as facts',
  'ansible.builtin.reboot': 'Reboot a machine',
  'ansible.builtin.replace': 'Replace all instances of a particular string in a file using a back-referenced regular expression',
  'ansible.builtin.set_fact': 'Set host variable(s) and fact(s)',
  'ansible.builtin.stat': 'Retrieve file or file system status',
  'ansible.builtin.unarchive': 'Unpacks an archive after (optionally) copying it from the local machine',
  'ansible.builtin.uri': 'Interacts with webservices',
  'ansible.builtin.wait_for': 'Waits for a condition before continuing',
  'ansible.posix.selinux': 'Change policy and state of SELinux',
  'ansible.posix.sysctl': 'Manage entries in sysctl.conf',
};

export function docList(): string[] {
  const all: [string, string][] = [
    ...Object.values(DOCS).map((d) => [d.fqcn, d.short] as [string, string]),
    ...Object.entries(EXTRA),
  ];
  const uniq = [...new Map(all).entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const w = Math.max(...uniq.map(([n]) => n.length)) + 1;
  return uniq.map(([n, s]) => `${n.padEnd(w)} ${s}`);
}

function wrap(text: string, indent: string, width = 76): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const word of words) {
    if ((cur + ' ' + word).trim().length > width) {
      lines.push(indent + cur.trim());
      cur = word;
    } else cur += ' ' + word;
  }
  if (cur.trim()) lines.push(indent + cur.trim());
  return lines;
}

export function findDoc(name: string): Doc | undefined {
  const short = name.replace(/^(ansible\.builtin|ansible\.posix)\./, '');
  return DOCS[short];
}

export function docFull(name: string): string[] | null {
  const d = findDoc(name);
  if (!d) return null;
  const file = d.fqcn.split('.').pop();
  const out = [
    `> ${d.fqcn.toUpperCase()}    (/usr/lib/python3.11/site-packages/ansible/modules/${file}.py)`,
    '',
    ...wrap(d.desc, '  '),
    '',
    'OPTIONS (red indicates it is required):',
    '',
  ];
  for (const o of d.options) {
    out.push(`  ${o.name.padEnd(12)}${o.required ? ' (required)' : ''}`);
    out.push(...wrap(o.desc, '        '));
    if (o.choices) out.push(`        choices: [${o.choices.join(', ')}]`);
    if (o.default !== undefined) out.push(`        default: ${o.default}`);
    if (o.type) out.push(`        type: ${o.type}`);
    out.push('');
  }
  out.push('EXAMPLES:', '', ...d.examples.split('\n'), '');
  return out;
}

export function docSnippet(name: string): string[] | null {
  const d = findDoc(name);
  if (!d) return null;
  const out = [`- name: ${d.short}`, `  ${d.fqcn}:`];
  for (const o of d.options) {
    const short = o.desc.split('. ')[0].replace(/\.$/, '');
    out.push(`      ${(o.name + ':').padEnd(16)}# ${o.required ? '(required) ' : ''}${short.length > 70 ? short.slice(0, 67) + '...' : short}`);
  }
  return out;
}
