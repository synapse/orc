export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** Convert a persisted pixel size to the percentage layout used by react-resizable-panels. */
export const pxToPct = (px: number, group: number) => group > 0 ? (px / group) * 100 : 0;

/** Height the activity panel keeps for its header while collapsed. */
export const COLLAPSED_PANEL_PX = 40;
