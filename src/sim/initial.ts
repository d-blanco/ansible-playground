import type { HostState, World } from './types';

const RHEL_RELEASE = 'Red Hat Enterprise Linux release 9.4 (Plow)';

const OS_RELEASE = `NAME="Red Hat Enterprise Linux"
VERSION="9.4 (Plow)"
ID="rhel"
ID_LIKE="fedora"
VERSION_ID="9.4"
PLATFORM_ID="platform:el9"
PRETTY_NAME="Red Hat Enterprise Linux 9.4 (Plow)"`;

export const BASE_PACKAGES = [
  'bash', 'coreutils', 'dnf', 'firewalld', 'openssh-server', 'python3', 'sudo', 'systemd', 'vim-minimal',
];

function rhelHost(name: string, ip: string, extra: Partial<HostState> = {}): HostState {
  const h: HostState = {
    name,
    ip,
    os: 'RHEL 9.4',
    distro: 'RedHat',
    distroVersion: '9.4',
    reachable: true,
    cpus: 2,
    memMb: 3936,
    uptimeDays: 12,
    packages: [...BASE_PACKAGES],
    services: {
      sshd: { running: true, enabled: true },
      firewalld: { running: true, enabled: true },
      crond: { running: true, enabled: true },
    },
    users: {
      ansible: { uid: 1000, group: 'ansible', groups: ['wheel'], comment: 'Ansible automation', shell: '/bin/bash', home: '/home/ansible' },
    },
    groups: { root: 0, wheel: 10, ansible: 1000 },
    files: {
      '/etc/redhat-release': RHEL_RELEASE,
      '/etc/os-release': OS_RELEASE,
      '/etc/hostname': name,
      '/etc/motd': '',
    },
    dirs: ['/etc', '/etc/sudoers.d', '/home', '/home/ansible', '/tmp', '/var', '/var/log', '/usr', '/usr/share', '/opt'],
    firewall: ['cockpit', 'dhcpv6-client', 'ssh'],
  };
  return { ...h, ...extra };
}

export function initialWorld(): World {
  const web1 = rhelHost('web1', '10.0.1.11');
  const web2 = rhelHost('web2', '10.0.1.12', { uptimeDays: 41 });
  const web3 = rhelHost('web3', '10.0.1.13', { uptimeDays: 3 });
  const db1 = rhelHost('db1', '10.0.2.21', { cpus: 4, memMb: 15731, uptimeDays: 88 });
  const legacy1 = rhelHost('legacy1', '10.0.9.99', {
    os: 'CentOS 7', distro: 'CentOS', distroVersion: '7.9', reachable: false, uptimeDays: 812,
  });

  // A little realistic drift so the first playbook run has mixed results.
  // dave left the company but still has accounts on web1 and db1.
  for (const h of [web1, db1]) {
    h.users.dave = { uid: 1501, group: 'dave', groups: [], comment: 'Dave (contractor)', shell: '/bin/bash', home: '/home/dave' };
    h.groups.dave = 1501;
    h.dirs.push('/home/dave');
  }
  // db1 already has chrony installed and running.
  db1.packages.push('chrony');
  db1.services.chronyd = { running: true, enabled: true };
  // Someone hand-installed nginx on web2 once... and never started it.
  web2.packages.push('nginx');
  web2.services.nginx = { running: false, enabled: false };
  web2.users.nginx = { uid: 993, group: 'nginx', groups: [], comment: 'Nginx web server', shell: '/sbin/nologin', home: '/var/lib/nginx' };
  web2.files['/etc/nginx/nginx.conf'] = DEFAULT_NGINX_CONF;
  web2.files['/usr/share/nginx/html/index.html'] = DEFAULT_INDEX;
  web2.dirs.push('/etc/nginx', '/usr/share/nginx', '/usr/share/nginx/html');

  const hosts = { web1, web2, web3, db1, legacy1 };
  return {
    hosts,
    hostOrder: Object.keys(hosts),
    groups: { webservers: [], dbservers: [] },
    groupOrder: ['webservers', 'dbservers'],
    cwd: LAB,
    session: null,
    lastStatus: {},
  };
}

export const LAB = '/home/ansible/ansible-lab';

export const DEFAULT_NGINX_CONF = `# Default nginx.conf shipped by the RHEL package
user nginx;
worker_processes auto;
error_log /var/log/nginx/error.log;

events {
    worker_connections 1024;
}

http {
    server {
        listen       80;
        server_name  _;
        root         /usr/share/nginx/html;
    }
}`;

export const DEFAULT_INDEX = `<!doctype html>
<html>
  <head><title>Test Page for the HTTP Server on Red Hat Enterprise Linux</title></head>
  <body>
    <h1>Red Hat Enterprise Linux Test Page</h1>
    <p>This page is used to test the proper operation of an HTTP server.</p>
  </body>
</html>`;

// Packages the simulated dnf repos know about.
export const PACKAGE_CATALOG: Record<string, string> = {
  nginx: '1:1.20.1-14.el9_2.1',
  htop: '3.3.0-1.el9',
  'vim-enhanced': '2:8.2.2637-20.el9_1',
  chrony: '4.5-1.el9',
  tmux: '3.2a-5.el9',
  'bash-completion': '1:2.11-5.el9',
  git: '2.43.0-1.el9',
  tree: '1.8.0-10.el9',
  curl: '7.76.1-29.el9',
  wget: '1.21.1-7.el9',
  httpd: '2.4.57-8.el9',
  'postgresql-server': '13.14-1.el9',
  cowsay: '3.04-24.el9',
  ...Object.fromEntries(['bash', 'coreutils', 'dnf', 'firewalld', 'openssh-server', 'python3', 'sudo', 'systemd', 'vim-minimal'].map((p) => [p, 'el9'])),
};
