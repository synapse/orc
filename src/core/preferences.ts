export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Whether the window was maximized when it was last saved. */
  maximized: boolean;
}

export interface AppPreferences {
  /** Check for and download updates in the background. Manual checks still work when false. */
  autoUpdate: boolean;
  /** Last window geometry, restored on the next launch. Absent until the window has been closed once. */
  windowBounds?: WindowBounds;
}

export const DEFAULT_PREFERENCES: AppPreferences = { autoUpdate: true };
