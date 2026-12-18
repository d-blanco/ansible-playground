import { autoInventory, set } from './store';

export type Lesson = {
  title: string;
  body: string; // tiny markdown: `code` and **bold**
  cmds: string[];
  action?: { label: string; run: () => void };
};

export const LESSONS: Lesson[] = [
  {
    title: 'Meet the lab',
    body: 'On the left is one **controller** (Ansible is installed here) and five **managed nodes** running RHEL. Ansible is **agentless**: it connects over SSH, pushes a small Python module, runs it, and cleans up. You are on the controller now.',
    cmds: ['hostname', 'ansible --version', 'ls', 'cat ansible.cfg'],
  },
  {
    title: 'Visit a worker',
    body: 'Click **>_** on a worker (or type `ssh`). Look around: no Ansible here, just SSH and Python. Note that **alice** doesn\'t exist yet, nginx isn\'t installed, and **dave** (who left the company) still has an account.',
    cmds: ['ssh web1', 'cat /etc/redhat-release', 'id alice', 'id dave', 'systemctl status nginx', 'ansible --version', 'exit'],
  },
  {
    title: 'Build an inventory',
    body: 'The **inventory** lists the hosts Ansible manages, organized into **groups**. **Drag** web1, web2 and web3 into `[webservers]` and db1 into `[dbservers]`. Leave legacy1 ungrouped. Watch `inventory.ini` update live.',
    cmds: ['cat inventory.ini', 'ansible-inventory --graph', 'ansible webservers --list-hosts', 'ansible "all:!webservers" --list-hosts'],
    action: { label: 'Arrange it for me', run: () => { autoInventory(); set({ openFile: 'inventory.ini', inspectorTab: 'files' }); } },
  },
  {
    title: 'Ping everything',
    body: 'The `ping` module isn\'t ICMP. It logs in over SSH and checks for a usable Python. Watch the green lines. **legacy1** is UNREACHABLE: real fleets always have one.',
    cmds: ['ansible all -m ping', 'ansible webservers -m ping', 'ansible all -m ping -o'],
  },
  {
    title: 'Ad hoc commands',
    body: 'Ad hoc = one module, many hosts, no playbook. The default module is `command`. Use `shell` when you need pipes. `setup` returns **facts** (OS, IP, memory) that playbooks can use as variables.',
    cmds: ['ansible all -a "uptime"', 'ansible webservers -a "cat /etc/redhat-release"', 'ansible db1 -m setup -a "filter=ansible_distribution*"', 'ansible all -m shell -a "getent passwd | grep bash"'],
  },
  {
    title: 'Change something (become + idempotency)',
    body: 'Installing a package needs root, so the first command **fails**. Add `-b` (**become**, i.e. sudo). Run the same command twice: yellow **CHANGED** the first time, green **SUCCESS** the second. That\'s **idempotency**: describe the desired state, and Ansible only acts when reality differs.',
    cmds: [
      'ansible webservers -m dnf -a "name=htop state=present"',
      'ansible webservers -b -m dnf -a "name=htop state=present"',
      'ansible webservers -b -m dnf -a "name=htop state=present"',
      'ansible web1 -a "rpm -q htop"',
    ],
  },
  {
    title: 'Read the docs: ansible-doc',
    body: 'Everything is documented offline. Use `-l` to list modules, a module name for full docs, and `-s` for a copy-paste **snippet** of the task syntax.',
    cmds: ['ansible-doc -l', 'ansible-doc -l | grep dnf', 'ansible-doc dnf', 'ansible-doc -s user'],
  },
  {
    title: 'Playbooks & roles',
    body: 'A **playbook** maps groups of hosts to **roles**. A role bundles **tasks**, **handlers**, **templates** and **defaults** (variables). Open `site.yml` in the explorer, then click a role chip to look inside it.',
    cmds: ['cat site.yml', 'tree roles', 'ansible-playbook site.yml --syntax-check', 'ansible-playbook site.yml --list-tasks'],
    action: { label: 'Open site.yml', run: () => set({ openFile: 'site.yml', inspectorTab: 'files' }) },
  },
  {
    title: 'Dry run with --check',
    body: '**Check mode** reports what *would* change without touching anything. It\'s a great habit before running against production.',
    cmds: ['ansible-playbook site.yml --check'],
  },
  {
    title: 'Run the playbook',
    body: 'Watch the lines: **yellow** = changed, **green** = already correct, **red** = failed or unreachable. Hosts differ because they started differently (db1 already had chrony, web2 had nginx installed but stopped). The **handler** only runs where nginx.conf changed.',
    cmds: ['ansible-playbook site.yml'],
  },
  {
    title: 'Verify on the workers',
    body: 'SSH in: the **motd** is now templated, nginx serves our page, alice exists with sudo through the `devops` group, and dave is gone.',
    cmds: ['ssh web1', 'curl localhost', 'id alice', 'id dave', 'exit', 'ansible webservers -a "systemctl is-active nginx"'],
  },
  {
    title: 'Run it again (idempotency)',
    body: 'Same playbook, second run: **changed=0** everywhere. That makes playbooks safe to run on a schedule.',
    cmds: ['ansible-playbook site.yml'],
  },
  {
    title: 'Fix configuration drift',
    body: 'Someone logs into web2 and stops nginx by hand. Instead of hunting it down, re-run the playbook, limited to that host. Ansible puts it back.',
    cmds: ['ssh web2', 'sudo systemctl stop nginx', 'curl localhost', 'exit', 'ansible-playbook webservers.yml --limit web2'],
  },
  {
    title: 'Free play',
    body: 'Try anything! Add a user ad hoc, run `hello.yml`, make a new group and drag hosts into it, or hit **Reset lab** (top right) to start over.',
    cmds: ['ansible-playbook hello.yml', 'ansible all -b -m user -a "name=erin comment=\'Erin Lee\' groups=devops append=true"', 'ansible-playbook users.yml --check', 'help'],
  },
];
