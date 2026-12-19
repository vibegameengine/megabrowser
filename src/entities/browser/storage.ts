import type { MbHostLink } from '../../shared/api/hostLink.ts';
import { initialState, upgradeState, type MbState } from './model.ts';

const LOCAL_KEY = 'megabrowser.state';

function parse(text: string | null): MbState | null {
  if (!text) return null;
  try {
    const state = JSON.parse(text) as MbState;
    return state.version === 1 ? upgradeState(state) : null;
  } catch {
    return null;
  }
}

function sleepInactiveOnStartup(state: MbState): MbState {
  const activeGroup = state.groups.find((group) => group.id === state.activeGroupId);
  const keepId = activeGroup?.activeTabId ?? null;
  for (const tab of Object.values(state.tabs)) {
    if (tab.id !== keepId) tab.state = 'sleeping';
  }
  return state;
}

export async function loadState(host: MbHostLink, coldStart = false): Promise<MbState> {
  const finalize = (state: MbState) => (coldStart ? sleepInactiveOnStartup(state) : state);
  if (host.available) {
    const stored = parse(await host.readState());
    if (stored) return finalize(stored);
    const earlier = parse(localStorage.getItem(LOCAL_KEY));
    if (earlier) host.writeState(JSON.stringify(earlier));
    return finalize(earlier ?? initialState());
  }
  return finalize(parse(localStorage.getItem(LOCAL_KEY)) ?? initialState());
}

export function saveState(host: MbHostLink, state: MbState): void {
  const text = JSON.stringify(state);
  if (host.available) {
    host.writeState(text);
    return;
  }
  localStorage.setItem(LOCAL_KEY, text);
}
