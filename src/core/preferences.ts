export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Whether the window was maximized when it was last saved. */
  maximized: boolean;
}

export type InterfaceEdgeType = 'default' | 'straight' | 'step' | 'smoothstep';

export interface InterfacePreferences {
  edgeType: InterfaceEdgeType;
  animateRunEdges: boolean;
  showBackground: boolean;
  showMinimap: boolean;
  showControls: boolean;
  preventNodeCollision: boolean;
  focusRunningNode: boolean;
}

export const DEFAULT_INTERFACE_PREFERENCES: InterfacePreferences = {
  edgeType: 'smoothstep',
  animateRunEdges: false,
  showBackground: true,
  showMinimap: true,
  showControls: true,
  preventNodeCollision: false,
  focusRunningNode: false,
};

const EDGE_TYPES: InterfaceEdgeType[] = ['default', 'straight', 'step', 'smoothstep'];

/** Per-field fallback: invalid fields reset individually, never throwing. */
export function normalizeInterfacePreferences(input: unknown): InterfacePreferences {
  if (!input || typeof input !== 'object') return { ...DEFAULT_INTERFACE_PREFERENCES };
  const fields = input as Record<string, unknown>;
  type BooleanKey = 'animateRunEdges' | 'showBackground' | 'showMinimap' | 'showControls' | 'preventNodeCollision' | 'focusRunningNode';
  const booleanField = (key: BooleanKey): boolean =>
    typeof fields[key] === 'boolean' ? fields[key] : DEFAULT_INTERFACE_PREFERENCES[key];
  return {
    edgeType: EDGE_TYPES.find((candidate) => candidate === fields.edgeType)
      ?? DEFAULT_INTERFACE_PREFERENCES.edgeType,
    animateRunEdges: booleanField('animateRunEdges'),
    showBackground: booleanField('showBackground'),
    showMinimap: booleanField('showMinimap'),
    showControls: booleanField('showControls'),
    preventNodeCollision: booleanField('preventNodeCollision'),
    focusRunningNode: booleanField('focusRunningNode'),
  };
}

export interface CompanionPreferences {
  /** Allow paired companion apps on the LAN. Off by default; disabling leaves existing device tokens dormant. */
  enabled: boolean;
  /** TCP port the companion server binds when enabled. Changes apply after an app restart. */
  port: number;
}

export const DEFAULT_COMPANION_PREFERENCES: CompanionPreferences = { enabled: false, port: 8798 };

/** Per-field fallback: invalid fields reset individually, never throwing. Port must be a valid TCP port. */
export function normalizeCompanionPreferences(input: unknown): CompanionPreferences {
  if (!input || typeof input !== 'object') return { ...DEFAULT_COMPANION_PREFERENCES };
  const fields = input as Record<string, unknown>;
  const enabled = typeof fields.enabled === 'boolean' ? fields.enabled : DEFAULT_COMPANION_PREFERENCES.enabled;
  const port = typeof fields.port === 'number' && Number.isInteger(fields.port) && fields.port >= 1 && fields.port <= 65535
    ? fields.port
    : DEFAULT_COMPANION_PREFERENCES.port;
  return { enabled, port };
}

export interface AppPreferences {
  /** Check for and download updates in the background. Manual checks still work when false. */
  autoUpdate: boolean;
  /** Last window geometry, restored on the next launch. Absent until the window has been closed once. */
  windowBounds?: WindowBounds;
  /** Canvas appearance and behaviour, applied to every workflow. */
  interface: InterfacePreferences;
  /** LAN companion server settings. */
  companion: CompanionPreferences;
}

export const DEFAULT_PREFERENCES: AppPreferences = { autoUpdate: true, interface: DEFAULT_INTERFACE_PREFERENCES, companion: DEFAULT_COMPANION_PREFERENCES };
