/** State of the one reusable changelog dialog owned by the main process. */
export interface DesktopChangelogState {
  open: boolean;
  version: string;
  status: "idle" | "loading" | "ready" | "empty" | "error";
  markdown?: string;
  message?: string;
}
export type DesktopChangelogAction = "close" | "retry" | "presented";
