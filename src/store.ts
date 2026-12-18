import { useSyncExternalStore } from 'react';
import type { HostStatus, LinkColor, World } from './sim/types';
import { initialWorld } from './sim/initial';

const KEY = 'ansible-playground-v1';

function load(): World | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as World) : null;
  } catch {
    return null;
  }
}

export type Speed = 'slow' | 'normal' | 'fast' | 'instant';
export const SPEED_FACTOR: Record<Speed, number> = { slow: 1.8, normal: 1, fast: 0.35, instant: 0 };

type State = {
  world: World;
  links: Record<string, LinkColor>;
  flashes: Record<string, { status: HostStatus; id: number }>;
  selected: string | null; // host shown in the inspector
  openFile: string | null; // file shown in the inspector
  inspectorTab: 'files' | 'host';
  running: boolean;
  speed: Speed;
  fontScale: number;
  lesson: number;
};

let flashId = 0;
const listeners = new Set<() => void>();
let version = 0;
let saveTimer: number | undefined;

export const state: State = {
  world: load() ?? initialWorld(),
  links: {},
  flashes: {},
  selected: null,
  openFile: 'site.yml',
  inspectorTab: 'files',
  running: false,
  speed: (localStorage.getItem(KEY + ':speed') as Speed) || 'normal',
  fontScale: Number(localStorage.getItem(KEY + ':font')) || 1,
  lesson: Number(localStorage.getItem(KEY + ':lesson')) || 0,
};
// a session can't survive a reload
state.world.session = null;

export function emit() {
  version++;
  listeners.forEach((l) => l());
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    localStorage.setItem(KEY, JSON.stringify(state.world));
    localStorage.setItem(KEY + ':speed', state.speed);
    localStorage.setItem(KEY + ':font', String(state.fontScale));
    localStorage.setItem(KEY + ':lesson', String(state.lesson));
  }, 300);
}

export function useStore(): State {
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
  );
  return state;
}

export function set(patch: Partial<State>) {
  Object.assign(state, patch);
  emit();
}

export function setLink(host: string, color: LinkColor | null) {
  if (color) state.links = { ...state.links, [host]: color };
  else {
    const { [host]: _, ...rest } = state.links;
    state.links = rest;
  }
  emit();
}

export function flash(host: string, status: HostStatus) {
  state.flashes = { ...state.flashes, [host]: { status, id: ++flashId } };
  emit();
}

export function resetLab() {
  state.world = initialWorld();
  state.links = {};
  state.flashes = {};
  state.selected = null;
  emit();
  terminalBridge.reset?.();
}

// ---- inventory editing (drag and drop) -------------------------------------
export function moveHost(host: string, group: string) {
  const w = state.world;
  for (const g of w.groupOrder) w.groups[g] = w.groups[g].filter((h) => h !== host);
  if (group !== 'ungrouped') w.groups[group].push(host);
  // keep inventory order stable
  if (group !== 'ungrouped') w.groups[group] = w.hostOrder.filter((h) => w.groups[group].includes(h));
  emit();
}

export function addGroup(name: string) {
  const w = state.world;
  if (w.groups[name] || name === 'all' || name === 'ungrouped') return false;
  w.groups[name] = [];
  w.groupOrder.push(name);
  emit();
  return true;
}

export function removeGroup(name: string) {
  const w = state.world;
  delete w.groups[name];
  w.groupOrder = w.groupOrder.filter((g) => g !== name);
  emit();
}

export function autoInventory() {
  const w = state.world;
  w.groups = { webservers: ['web1', 'web2', 'web3'], dbservers: ['db1'] };
  w.groupOrder = ['webservers', 'dbservers'];
  emit();
}

// ---- terminal bridge: lets lessons / buttons type commands into the terminal --
export const terminalBridge: {
  type?: (cmds: string[]) => void;
  reset?: () => void;
} = {};

export function typeCommands(...cmds: string[]) {
  terminalBridge.type?.(cmds);
}
