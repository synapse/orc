import type { DesktopUpdateState } from "../core/updates.ts";
import type { AvailableUpdate } from "./updates.ts";

export class UpdateManager {
  state: DesktopUpdateState = { status: "idle", visible: false, message: "" };
  private busy = false;
  private announced?: string;
  private archive?: string;
  private dependencies: {
      current: string;
      packaged: boolean;
      check(): Promise<AvailableUpdate | undefined>;
      download(update: AvailableUpdate): Promise<string>;
      install(file: string): Promise<void>;
      /** Called only after the update archive itself has been verified. */
      rememberNotes?(update: AvailableUpdate): void;
      quit(): void;
      reveal(file: string): void;
      publish(state: DesktopUpdateState): void;
      signal?: AbortSignal;
    };
  constructor(dependencies: UpdateManager["dependencies"]) {
    this.dependencies = dependencies;
  }
  private set(state: DesktopUpdateState) {
    this.state = state;
    this.dependencies.publish({ ...state });
  }
  dismiss() {
    this.set({ ...this.state, visible: false });
  }
  showDownload() {
    if (!this.archive)
      throw new Error("No verified update is ready.");
    this.dependencies.reveal(this.archive);
  }
  async install() {
    if (this.busy) throw new Error("An update task is already running.");
    if (this.state.status !== "ready" || !this.archive)
      throw new Error("No verified update is ready.");
    const version = this.state.version;
    const archive = this.archive;
    this.busy = true;
    this.set({
      status: "installing",
      visible: true,
      version,
      message: `Restarting to install Orc ${version}…`,
    });
    try {
      await this.dependencies.install(archive);
      this.dependencies.quit();
    } catch (error) {
      this.busy = false;
      this.set({
        status: "error",
        visible: true,
        version,
        message:
          error instanceof Error
            ? error.message
            : "The update could not be installed. Use Show download instead.",
      });
    }
  }
  async check(manual = false) {
    if (this.busy || this.dependencies.signal?.aborted) return;
    if (!this.dependencies.packaged) {
      if (manual)
        this.set({
          status: "current",
          visible: true,
          message:
            "Update checks are enabled in packaged builds. Build one with npm run desktop:bundle.",
        });
      return;
    }
    this.busy = true;
    const previous = this.state;
    this.set({
      ...previous,
      status: "checking",
      visible: manual || previous.visible,
      message: "Checking for updates…",
    });
    try {
      const update = await this.dependencies.check();
      if (this.dependencies.signal?.aborted) return;
      if (!update) {
        this.archive = undefined;
        this.set({
          status: "current",
          visible: manual,
          message: `You’re up to date. Installed version: ${this.dependencies.current}.`,
        });
        return;
      }
      if (
        !manual &&
        update.version === this.announced &&
        previous.status === "ready"
      ) {
        this.set(previous);
        return;
      }
      this.set({
        status: "downloading",
        visible: true,
        version: update.version,
        message:
          "Downloading the update in the background. You can keep working.",
      });
      const archive = await this.dependencies.download(update);
      if (this.dependencies.signal?.aborted) return;
      this.archive = archive;
      this.dependencies.rememberNotes?.(update);
      this.announced = update.version;
      this.set({
        status: "ready",
        visible: this.state.visible,
        version: update.version,
        message:
          "Download verified. Restart Orc when convenient to install it. Your saved projects and workflows are kept separately.",
      });
    } catch (error) {
      if (this.dependencies.signal?.aborted) return;
      this.set({
        status: "error",
        visible: manual || this.state.visible,
        message:
          error instanceof Error
            ? error.message
            : "Update check failed. Try again from the app menu.",
      });
    } finally {
      this.busy = false;
    }
  }
}

export function trustedUpdateOrigin(url: string, origin: string) {
  try {
    const candidate = new URL(url);
    const application = new URL(origin);
    if (application.protocol === "file:") {
      candidate.hash = application.hash = "";
      candidate.search = application.search = "";
      return candidate.href === application.href;
    }
    return ["http:", "https:"].includes(application.protocol) && candidate.origin === application.origin;
  } catch {
    return false;
  }
}
