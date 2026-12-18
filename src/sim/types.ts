export type ServiceState = { running: boolean; enabled: boolean };

export type User = {
  uid: number;
  group: string;
  groups: string[];
  comment: string;
  shell: string;
  home: string;
};

export type HostState = {
  name: string;
  ip: string;
  os: string; // e.g. "RHEL 9.4"
  distro: string;
  distroVersion: string;
  reachable: boolean;
  cpus: number;
  memMb: number;
  uptimeDays: number;
  packages: string[];
  services: Record<string, ServiceState>;
  users: Record<string, User>;
  groups: Record<string, number>; // name -> gid
  files: Record<string, string>; // absolute path -> content
  dirs: string[];
  firewall: string[]; // enabled firewalld services
};

export type HostStatus = 'ok' | 'changed' | 'failed' | 'unreachable' | 'skipped';

export type World = {
  hosts: Record<string, HostState>;
  hostOrder: string[];
  groups: Record<string, string[]>;
  groupOrder: string[];
  cwd: string; // controller working dir (absolute)
  session: string | null; // host name when ssh'd into a worker
  lastStatus: Record<string, HostStatus>;
};

export type Seg = [string, string?];
export type Line = Seg[];

export type LinkColor = 'green' | 'yellow' | 'red' | 'blue';

export interface Ctx {
  world: World;
  print(text: string | Line, cls?: string): void;
  sleep(ms: number): Promise<void>;
  link(host: string, color: LinkColor | null): void;
  flash(host: string, status: HostStatus): void;
  clear(): void;
  commit(): void; // notify UI that world changed
}

export type ModuleResult = {
  status: 'ok' | 'changed' | 'failed';
  data: Record<string, unknown>;
  // for command/shell ad hoc output
  rc?: number;
  stdout?: string;
  stderr?: string;
};
