import type { World } from './types';

export function ungrouped(w: World): string[] {
  const grouped = new Set(Object.values(w.groups).flat());
  return w.hostOrder.filter((h) => !grouped.has(h));
}

export function inventoryIni(w: World): string {
  const lines = ['# inventory.ini (live: drag hosts between groups on the canvas!)', ''];
  const hostLine = (h: string) => `${h.padEnd(8)} ansible_host=${w.hosts[h].ip}`;
  const ug = ungrouped(w);
  if (ug.length) {
    lines.push('# ungrouped hosts', ...ug.map(hostLine), '');
  }
  for (const g of w.groupOrder) {
    lines.push(`[${g}]`, ...w.groups[g].map(hostLine), '');
  }
  return lines.join('\n');
}

function glob(p: string) {
  return new RegExp('^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
}

export type PatternResult = { hosts: string[]; unmatched: string[] };

/** Resolve an Ansible host pattern: all, groups, hosts, globs, a:b (union), a:&b (intersect), a:!b (exclude), commas. */
export function resolvePattern(w: World, pattern: string): PatternResult {
  const parts = pattern.split(/[:,]/).filter(Boolean);
  let set: string[] = [];
  const unmatched: string[] = [];
  const expand = (term: string): string[] | null => {
    if (term === 'all' || term === '*') return [...w.hostOrder];
    if (term === 'ungrouped') return ungrouped(w);
    if (w.groups[term]) return [...w.groups[term]];
    if (w.hosts[term]) return [term];
    if (/[*?]/.test(term)) {
      const re = glob(term);
      const hs = new Set<string>();
      w.hostOrder.filter((h) => re.test(h)).forEach((h) => hs.add(h));
      w.groupOrder.filter((g) => re.test(g)).forEach((g) => w.groups[g].forEach((h) => hs.add(h)));
      return hs.size ? w.hostOrder.filter((h) => hs.has(h)) : null;
    }
    return null;
  };
  for (const raw of parts) {
    const op = raw[0] === '!' ? '!' : raw[0] === '&' ? '&' : '+';
    const term = op === '+' ? raw : raw.slice(1);
    const hs = expand(term);
    if (!hs) {
      unmatched.push(term);
      continue;
    }
    if (op === '+') set = [...set, ...hs.filter((h) => !set.includes(h))];
    else if (op === '!') set = set.filter((h) => !hs.includes(h));
    else set = set.filter((h) => hs.includes(h));
  }
  return { hosts: w.hostOrder.filter((h) => set.includes(h)), unmatched };
}

export function inventoryGraph(w: World): string {
  const out = ['@all:'];
  const ug = ungrouped(w);
  if (ug.length) out.push('  |--@ungrouped:', ...ug.map((h) => `  |  |--${h}`));
  for (const g of w.groupOrder) {
    out.push(`  |--@${g}:`, ...w.groups[g].map((h) => `  |  |--${h}`));
  }
  return out.join('\n');
}

export function inventoryList(w: World): string {
  const obj: Record<string, unknown> = {
    _meta: { hostvars: Object.fromEntries(w.hostOrder.map((h) => [h, { ansible_host: w.hosts[h].ip }])) },
    all: { children: ['ungrouped', ...w.groupOrder] },
    ungrouped: { hosts: ungrouped(w) },
  };
  for (const g of w.groupOrder) obj[g] = { hosts: w.groups[g] };
  return JSON.stringify(obj, null, 4);
}
