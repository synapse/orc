export interface AppPreferences {
  /** Check for and download updates in the background. Manual checks still work when false. */
  autoUpdate: boolean;
}

export const DEFAULT_PREFERENCES: AppPreferences = { autoUpdate: true };
