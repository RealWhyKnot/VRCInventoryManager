import { nonEmpty } from "./format";
import { logFailure, api, type RemoteMatch } from "./api";
import { isRecord } from "./api-schema";
import { byId, element, setContents } from "./dom";
import { findFolder, normalizedPath } from "./library";
import type { Workbench } from "./workbench";
import { type Operation, pageSize, storageKey, settingsDialog, deleteDialog, updateDialog, errorText } from "./workbench-shared";

type BusyLane = "local" | "remote" | "update" | "settings";

function laneOf(kind: Operation): BusyLane {
  if (kind === "local" || kind === "browse") return "local";
  if (kind === "remote" || kind === "upload" || kind === "delete" || kind === "reconnect") return "remote";
  if (kind === "update") return "update";
  return "settings";
}

function isLaneBusy(board: Workbench, lane: BusyLane): boolean {
  switch (lane) {
    case "local":
      return board.isLocalBusy;
    case "remote":
      return board.isRemoteBusy;
    case "update":
      return board.isUpdateBusy;
    case "settings":
      return board.isSettingsBusy;
  }
}

function matchesKey(matches: readonly RemoteMatch[]): string {
  return matches.map((match) => `${match.id}:${match.tag}`).join("|");
}

export async function start(this: Workbench): Promise<void> {
  await this.loadState();
  await Promise.all([this.loadLocal(), this.loadRemote()]);
  this.listen();
}

export function persist(this: Workbench): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(this.prefs));
    const params = new URLSearchParams(location.hash.slice(1));
    if (this.prefs.remote === "all") params.delete("inventory");
    else params.set("inventory", this.prefs.remote);
    if (this.query) params.set("search", this.query);
    else params.delete("search");
    const hash = params.toString();
    if (hash !== location.hash.slice(1)) history.replaceState(null, "", location.pathname + location.search + (hash ? `#${hash}` : ""));
  } catch {
    return;
  }
}

export async function loadState(this: Workbench): Promise<void> {
  const request = ++this.stateRequest;
  try {
    const next = await api.state();
    if (request !== this.stateRequest) return;
    const old = this.state;
    this.state = next;
    this.rootKind = next.selectedRootKind;
    this.shouldIncludeSubfolders = next.includeSubfolders;
    if (this.rootKind === "custom" && next.localRoot && this.prefs.customRoot !== next.localRoot) {
      this.prefs.customRoot = next.localRoot;
      this.persist();
    }
    const hasRootChanged = old?.localRoot !== next.localRoot;
    const hasKindChanged = old?.selectedRootKind !== next.selectedRootKind;
    if (hasRootChanged || hasKindChanged) {
      this.folder = old?.selectedRootKind === next.selectedRootKind ? "" : (this.prefs.folders[this.rootKind] ?? "");
      this.visibleLimit = pageSize;
      this.openFolders.clear();
      if (this.selected?.source === "local") this.select(null);
    }
    this.renderChrome();
    this.renderLocalTools();
    this.renderRemoteTools();
    this.renderInspector();
    if (settingsDialog.open) this.renderSettings();
    this.offerUpdate();
  } catch (error) {
    if (request === this.stateRequest && !this.state) this.toast(errorText(error), "error");
  }
}

export async function loadLocal(this: Workbench, isResetScroll = false): Promise<void> {
  const request = ++this.localRequest;
  try {
    const library = await api.library(this.folder, this.query, this.shouldIncludeSubfolders);
    if (request !== this.localRequest) return;
    if (this.folder && !findFolder(library.folders, this.folder)) {
      this.folder = "";
      this.prefs.folders[this.rootKind] = "";
      this.openFolders.clear();
      this.persist();
      await this.loadLocal(isResetScroll);
      return;
    }
    this.library = library;
    this.localError = "";
    if (this.importedPaths.length) {
      const byPath = new Map(library.assets.map((asset) => [normalizedPath(asset.path), asset]));
      const item = this.importedPaths.map((path) => byPath.get(path)).find(Boolean) ?? library.assets[0];
      this.importedPaths = [];
      if (item) this.select({ source: "local", asset: item });
    }
    const first = library.assets[0];
    if (this.isFirstLibrary && first) {
      if (!this.selected) this.select({ source: "local", asset: first });
      this.isFirstLibrary = false;
    }
    if (this.selected?.source === "local") {
      const current = this.selected.asset;
      const latest = library.assets.find((asset) => asset.id === current.id);
      if (latest && latest.modifiedMs !== current.modifiedMs) {
        this.select({ source: "local", asset: latest });
      } else if (latest && matchesKey(latest.remoteMatches) !== matchesKey(current.remoteMatches)) {
        this.selected = { source: "local", asset: latest };
        this.renderInspector();
      }
    }
  } catch (error) {
    if (request !== this.localRequest) return;
    this.localError = errorText(error);
  }
  this.renderLocal();
  if (isResetScroll) byId("local-scroll").scrollTop = 0;
}

export async function loadRemote(this: Workbench): Promise<void> {
  const request = ++this.remoteRequest;
  try {
    const inventory = await api.inventory();
    if (request !== this.remoteRequest) return;
    this.inventory = inventory;
    this.remoteError = "";
    if (this.selected?.source === "remote" && !inventory.items.some((item) => item.id === this.selectedId)) this.select(null);
  } catch (error) {
    if (request !== this.remoteRequest) return;
    this.remoteError = errorText(error);
  }
  this.renderChrome();
  this.renderRemote();
  this.renderInspector();
}

export function listen(this: Workbench): void {
  if (typeof EventSource === "function") {
    try {
      const stream = new EventSource("/api/events");
      stream.addEventListener("open", () => {
        this.isStreamOpen = true;
      });
      stream.addEventListener("error", () => {
        this.isStreamOpen = false;
      });
      stream.addEventListener("message", (event: MessageEvent<string>) => {
        try {
          const payload: unknown = JSON.parse(event.data);
          if (!isRecord(payload)) throw new Error("Invalid app event.");
          if (payload["type"] === "update-progress") {
            if (this.isUpdateBusy && typeof payload["progress"] === "number" && Number.isFinite(payload["progress"])) {
              const ratio = payload["progress"];
              this.updateProgress = Math.round(Math.min(1, Math.max(0, ratio)) * 100);
              this.renderProgress();
            }
          } else this.queueEvent(typeof payload["type"] === "string" && payload["type"] ? payload["type"] : "state");
        } catch {
          this.queueEvent("state");
        }
      });
      for (const kind of ["state", "local", "remote", "update", "settings"]) {
        stream.addEventListener(kind, () => this.queueEvent(kind));
      }
      window.addEventListener("pagehide", () => stream.close(), {
        once: true,
      });
    } catch {
      this.isStreamOpen = false;
    }
  }
  const polling = window.setInterval(() => {
    if (!this.isStreamOpen && !this.hasAnyBusy) this.queueEvent("ready");
  }, 30_000);
  window.addEventListener("pagehide", () => window.clearInterval(polling), {
    once: true,
  });
}

export function queueEvent(this: Workbench, kind: string): void {
  this.receivedEvents.add(kind);
  if (this.eventTimer !== null) return;
  this.eventTimer = window.setTimeout(() => {
    this.eventTimer = null;
    const kinds = new Set(this.receivedEvents);
    this.receivedEvents.clear();
    void this.syncEvent(kinds).catch(() => logFailure("Background workbench-session operation failed"));
  }, 100);
}

export async function syncEvent(this: Workbench, kinds: Set<string>): Promise<void> {
  const oldRoot = this.state?.localRoot;
  const wasConnected = this.isConnected;
  await this.loadState();
  const isBoth = kinds.has("ready");
  const requests: Promise<void>[] = [];
  if (isBoth || kinds.has("local") || oldRoot !== this.state?.localRoot) requests.push(this.loadLocal());
  if (isBoth || kinds.has("remote") || wasConnected !== this.isConnected) requests.push(this.loadRemote());
  await Promise.all(requests);
}

export async function operate(this: Workbench, kind: Operation, busyLabel: string, run: () => Promise<void>): Promise<void> {
  if (isLaneBusy(this, laneOf(kind))) return;
  this.activeOps.set(kind, busyLabel);
  this.operationError = "";
  this.settingsNotice = "";
  this.refreshControls();
  const timer = window.setTimeout(() => {
    this.visibleOps.add(kind);
    this.refreshControls();
  }, 250);
  this.opTimers.set(kind, timer);
  try {
    await run();
  } catch (error) {
    const message = errorText(error);
    if (deleteDialog.open || settingsDialog.open || updateDialog.open) this.operationError = message;
    else this.toast(message, "error");
  } finally {
    const activeTimer = this.opTimers.get(kind);
    if (activeTimer !== undefined) window.clearTimeout(activeTimer);
    this.opTimers.delete(kind);
    this.visibleOps.delete(kind);
    this.activeOps.delete(kind);
    if (kind === "update") this.updateProgress = null;
    this.refreshControls();
    this.offerUpdate();
  }
}

export function working(this: Workbench, kind: Operation, fallback: string): string {
  return this.visibleOps.has(kind) ? (this.activeOps.get(kind) ?? fallback) : fallback;
}

export function refreshControls(this: Workbench): void {
  this.renderChrome();
  this.renderLocalTools();
  this.renderRemoteTools();
  this.renderInspector();
  if (settingsDialog.open) this.renderSettings();
  if (deleteDialog.open) this.renderDelete();
  if (updateDialog.open) this.renderUpdate();
}

export function renderChrome(this: Workbench): void {
  const isLoaded = this.state !== null || this.inventory !== null;
  const displayName = nonEmpty(this.state?.user?.displayName) ?? "Connected";
  const offlineTitle = this.state?.authError ?? this.inventory?.authError ?? "Not connected to VRChat. Open VRCX and click Reconnect.";
  const statusClass = this.isConnected ? "connection-status connection-online" : isLoaded ? "connection-status connection-offline" : "connection-status";
  const statusLabel = this.isConnected ? displayName : isLoaded ? "VRCX disconnected" : "Connecting…";
  const statusTitle = this.isConnected ? "Signed in through VRCX" : isLoaded ? offlineTitle : "Connecting through VRCX…";
  setContents(
    byId("connection"),
    element(
      "span",
      { class: statusClass, title: statusTitle },
      element("span", { class: "connection-dot", "aria-hidden": "true" }),
      element("span", { class: "truncate" }, statusLabel)
    )
  );
  const reconnectLabel = this.working("reconnect", "Reconnect");
  this.reconnectButton.disabled = this.isRemoteBusy;
  this.reconnectButton.classList.toggle("primary-button", isLoaded && !this.isConnected);
  this.reconnectButton.title = reconnectLabel;
  this.reconnectButton.setAttribute("aria-label", reconnectLabel);
  const reconnectText = this.reconnectButton.querySelector(".button-label");
  if (reconnectText && reconnectText.textContent !== reconnectLabel) reconnectText.textContent = reconnectLabel;
  this.renderProgress();
}

export function renderProgress(this: Workbench): void {
  const progress = byId("progress");
  const percent = this.updateProgress;
  const firstVisibleOp = this.visibleOps.values().next().value;
  const isServerBusy = this.state?.localBusy === true || this.state?.remoteBusy === true || this.state?.updateBusy === true || this.state?.busy === true;
  const isActive = percent !== null || firstVisibleOp !== undefined || isServerBusy;
  progress.hidden = !isActive;
  if (percent !== null) {
    progress.setAttribute("aria-valuenow", String(percent));
    progress.style.setProperty("--progress-fill", `${percent}%`);
  } else {
    progress.removeAttribute("aria-valuenow");
    progress.style.removeProperty("--progress-fill");
  }
  if (isActive) {
    const serverMessage =
      nonEmpty(this.state?.remoteBusyMessage) ??
      nonEmpty(this.state?.localBusyMessage) ??
      nonEmpty(this.state?.updateBusyMessage) ??
      nonEmpty(this.state?.busyMessage);
    const label =
      percent !== null ? "Downloading update" : firstVisibleOp !== undefined ? (this.activeOps.get(firstVisibleOp) ?? "Working") : (serverMessage ?? "Working");
    progress.setAttribute("role", "progressbar");
    progress.setAttribute("aria-label", label);
  }
  if (updateDialog.open && this.isUpdateBusy) {
    const track = updateDialog.querySelector<HTMLElement>(".update-progress-track");
    const fill = updateDialog.querySelector<HTMLElement>(".update-progress-fill");
    const pctText = updateDialog.querySelector<HTMLElement>(".update-progress-percent");
    if (track && fill && pctText) {
      if (percent !== null) {
        track.removeAttribute("data-indeterminate");
        track.setAttribute("aria-valuenow", String(percent));
        fill.style.setProperty("--update-progress", `${percent}%`);
        pctText.textContent = `${percent}%`;
      } else {
        track.setAttribute("data-indeterminate", "true");
        track.removeAttribute("aria-valuenow");
        pctText.textContent = "Preparing…";
      }
    }
  }
}
