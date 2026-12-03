export interface DesktopUpdateState {
  status: "idle" | "checking" | "downloading" | "installing" | "ready" | "current" | "error";
  visible: boolean;
  version?: string;
  message: string;
}
export type DesktopUpdateAction = "check" | "install" | "show_download" | "dismiss";
