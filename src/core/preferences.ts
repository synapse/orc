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

export interface AppPreferences {
  /** Check for and download updates in the background. Manual checks still work when false. */
  autoUpdate: boolean;
  /** Last window geometry, restored on the next launch. Absent until the window has been closed once. */
  windowBounds?: WindowBounds;
  /** Canvas appearance and behaviour, applied to every workflow. */
  interface: InterfacePreferences;
}

export const DEFAULT_PREFERENCES: AppPreferences = { autoUpdate: true, interface: DEFAULT_INTERFACE_PREFERENCES };
