export interface DesktopUpdateState {
  status: "idle" | "checking" | "downloading" | "ready" | "current" | "error";
  visible: boolean;
  version?: string;
  message: string;
}
export type DesktopUpdateAction = "check" | "show_download" | "dismiss";
