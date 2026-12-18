import type { HostState } from './types';

// Tiny Jinja subset: {{ var }} and {{ var.path.to.thing }}.
// If a string is exactly one expression, the raw value is returned (so lists stay lists).
const EXPR = /\{\{\s*([\w.]+)\s*\}\}/g;

function lookup(scope: Record<string, unknown>, path: string): unknown {
  let cur: unknown = scope;
  for (const part of path.split('.')) {
    if (cur && typeof cur === 'object' && part in (cur as object)) cur = (cur as Record<string, unknown>)[part];
    else throw new Error(`'${path}' is undefined`);
  }
  return cur;
}

export function render(value: unknown, scope: Record<string, unknown>): unknown {
  if (typeof value === 'string') {
    const whole = value.match(/^\s*\{\{\s*([\w.]+)\s*\}\}\s*$/);
    if (whole) return lookup(scope, whole[1]);
    return value.replace(EXPR, (_, p) => {
      const v = lookup(scope, p);
      return typeof v === 'object' ? JSON.stringify(v) : String(v);
    });
  }
  if (Array.isArray(value)) return value.map((v) => render(v, scope));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, render(v, scope)]));
  }
  return value;
}

export function facts(h: HostState): Record<string, unknown> {
  return {
    ansible_hostname: h.name,
    ansible_fqdn: `${h.name}.lab.local`,
    ansible_distribution: h.distro,
    ansible_distribution_version: h.distroVersion,
    ansible_distribution_major_version: h.distroVersion.split('.')[0],
    ansible_os_family: 'RedHat',
    ansible_pkg_mgr: h.distro === 'CentOS' ? 'yum' : 'dnf',
    ansible_kernel: h.distro === 'CentOS' ? '3.10.0-1160.el7.x86_64' : '5.14.0-427.13.1.el9_4.x86_64',
    ansible_architecture: 'x86_64',
    ansible_processor_vcpus: h.cpus,
    ansible_memtotal_mb: h.memMb,
    ansible_default_ipv4: { address: h.ip, interface: 'eth0', gateway: h.ip.replace(/\.\d+$/, '.1') },
    ansible_python_version: '3.9.18',
    ansible_uptime_seconds: h.uptimeDays * 86400 + 11640,
    ansible_selinux: { status: 'enabled', mode: 'enforcing' },
  };
}

export function hostScope(h: HostState): Record<string, unknown> {
  return { inventory_hostname: h.name, ...facts(h) };
}
