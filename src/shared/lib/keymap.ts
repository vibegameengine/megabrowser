import chromeLayer from '../../../keymap/chrome.json';

export type KeyContext = 'anywhere' | 'page' | 'editable' | 'link' | 'addressBar' | 'findBar' | 'tabStrip' | 'newTabButton';
export type KeyDevice = 'key' | 'app' | 'wheel' | 'click';

export interface KeyBindingSpec {
  keys: string;
  command: string | null;
  context?: KeyContext;
  reserved?: boolean;
  repeat?: boolean;
}

export interface KeyLayer {
  name: string;
  description?: string;
  enabled?: boolean;
  bindings: KeyBindingSpec[];
}

export interface KeyChord {
  device: KeyDevice;
  code: string;
  mods: number;
}

export interface KeyBinding {
  context: KeyContext;
  chord: KeyChord;
  command: string;
  reserved: boolean;
  repeat: boolean;
  layer: string;
}

export const MODIFIERS = { Ctrl: 1, Shift: 2, Alt: 4, Meta: 8, AltGr: 16 } as const;

const CONTEXTS: readonly KeyContext[] = ['anywhere', 'page', 'editable', 'link', 'addressBar', 'findBar', 'tabStrip', 'newTabButton'];

const NAMED_KEYS: Record<string, number> = {
  Backspace: 0x08,
  Tab: 0x09,
  Enter: 0x0d,
  Escape: 0x1b,
  Space: 0x20,
  PageUp: 0x21,
  PageDown: 0x22,
  End: 0x23,
  Home: 0x24,
  Left: 0x25,
  Up: 0x26,
  Right: 0x27,
  Down: 0x28,
  Insert: 0x2d,
  Delete: 0x2e,
  Semicolon: 0x3b,
  Equals: 0x3d,
  NumpadMultiply: 0x6a,
  NumpadAdd: 0x6b,
  NumpadSubtract: 0x6d,
  NumpadDecimal: 0x6e,
  NumpadDivide: 0x6f,
  Plus: 0xab,
  Minus: 0xad,
  Comma: 0xbc,
  Period: 0xbe,
  Slash: 0xbf,
  BackQuote: 0xc0,
  OpenBracket: 0xdb,
  BackSlash: 0xdc,
  CloseBracket: 0xdd,
  Quote: 0xde,
};

function keyCodeOf(name: string): number | undefined {
  if (name in NAMED_KEYS) return NAMED_KEYS[name];
  if (/^[A-Z]$/.test(name)) return name.charCodeAt(0);
  if (/^[0-9]$/.test(name)) return name.charCodeAt(0);
  const numpad = /^Numpad([0-9])$/.exec(name);
  if (numpad) return 0x60 + Number(numpad[1]);
  const fn = /^F([1-9]|1[0-9]|2[0-4])$/.exec(name);
  if (fn) return 0x6f + Number(fn[1]);
  return undefined;
}

export function parseChord(keys: string): KeyChord {
  if (keys.startsWith('App:')) return { device: 'app', code: keys.slice(4), mods: 0 };
  const parts = keys.split('+');
  const last = parts.pop()!;
  let mods = 0;
  for (const part of parts) {
    const bit = MODIFIERS[part as keyof typeof MODIFIERS];
    if (!bit) throw new Error(`unknown modifier "${part}" in "${keys}"`);
    mods |= bit;
  }
  if (last === 'Click') return { device: 'click', code: '0', mods };
  if (last === 'MiddleClick') return { device: 'click', code: '1', mods };
  if (last === 'WheelUp') return { device: 'wheel', code: 'up', mods };
  if (last === 'WheelDown') return { device: 'wheel', code: 'down', mods };
  const code = keyCodeOf(last);
  if (code === undefined) throw new Error(`unknown key "${last}" in "${keys}"`);
  return { device: 'key', code: String(code), mods };
}

function chordId(context: KeyContext, chord: KeyChord): string {
  return `${context}|${chord.device}|${chord.code}|${chord.mods}`;
}

export interface Keymap {
  bindings: KeyBinding[];
  problems: string[];
}

export function resolveLayers(layers: KeyLayer[], commands: ReadonlySet<string>): Keymap {
  const table = new Map<string, KeyBinding>();
  const problems: string[] = [];
  for (const layer of layers) {
    if (layer.enabled === false) continue;
    for (const spec of layer.bindings) {
      const context = spec.context ?? 'anywhere';
      if (!CONTEXTS.includes(context)) {
        problems.push(`${layer.name}: unknown context "${context}" for "${spec.keys}"`);
        continue;
      }
      let chord: KeyChord;
      try {
        chord = parseChord(spec.keys);
      } catch (error) {
        problems.push(`${layer.name}: ${(error as Error).message}`);
        continue;
      }
      const id = chordId(context, chord);
      if (spec.command === null) {
        table.delete(id);
        continue;
      }
      if (!commands.has(spec.command)) {
        problems.push(`${layer.name}: no command "${spec.command}" for "${spec.keys}"`);
        continue;
      }
      table.set(id, {
        context,
        chord,
        command: spec.command,
        reserved: !!spec.reserved,
        repeat: !!spec.repeat,
        layer: layer.name,
      });
    }
  }
  return { bindings: [...table.values()], problems };
}

export function compileKeymap(keymap: Keymap): string {
  return keymap.bindings
    .map((binding) =>
      [
        binding.context,
        binding.chord.device,
        binding.chord.code,
        binding.chord.mods,
        binding.command,
        `${binding.reserved ? 'r' : ''}${binding.repeat ? 'p' : ''}`,
      ].join('\t'),
    )
    .join('\n');
}

export function modsOf(event: KeyboardEvent | MouseEvent): number {
  const altGraph = event.getModifierState?.('AltGraph') ?? false;
  return (
    (event.ctrlKey && !altGraph ? MODIFIERS.Ctrl : 0) |
    (event.shiftKey ? MODIFIERS.Shift : 0) |
    (event.altKey && !altGraph ? MODIFIERS.Alt : 0) |
    (event.metaKey ? MODIFIERS.Meta : 0) |
    (altGraph ? MODIFIERS.AltGr : 0)
  );
}

export function findBinding(keymap: Keymap, contexts: readonly KeyContext[], device: KeyDevice, code: string, mods: number): KeyBinding | undefined {
  for (const context of contexts) {
    const found = keymap.bindings.find(
      (binding) => binding.context === context && binding.chord.device === device && binding.chord.code === code && binding.chord.mods === mods,
    );
    if (found) return found;
  }
  return undefined;
}

export const BUILT_IN_LAYERS: KeyLayer[] = [chromeLayer as KeyLayer];

export function parseUserLayers(text: string): KeyLayer[] {
  if (!text.trim()) return [];
  const value = JSON.parse(text) as { layers?: KeyLayer[] } | KeyLayer;
  if ('layers' in value && Array.isArray(value.layers)) return value.layers;
  return [value as KeyLayer];
}
