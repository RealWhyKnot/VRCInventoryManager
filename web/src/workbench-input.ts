import { logFailure, api } from "./api";
import { byId } from "./dom";
import type { Workbench } from "./workbench";
import { type Scope, dropLimit, rootSearch, settingsDialog, deleteDialog, updateDialog, errorText, readFile } from "./workbench-shared";

function gridColumns(scope: Scope): number {
  const container = byId(scope === "local" ? "local-collection" : "remote-collection");
  const grid = container.querySelector(scope === "local" ? ".asset-grid" : ".remote-grid");
  if (!grid) return 1;
  const template = window.getComputedStyle(grid).gridTemplateColumns.trim();
  if (template && template !== "none") {
    const parts = template.split(/\s+/).filter(Boolean);
    if (parts.length > 0) return parts.length;
  }
  const tiles = Array.from(grid.querySelectorAll<HTMLElement>('[role="listitem"]'));
  const firstTop = tiles[0]?.offsetTop;
  if (firstTop === undefined) return 1;
  let count = 0;
  for (const tile of tiles) {
    if (tile.offsetTop !== firstTop) break;
    count++;
  }
  return Math.max(1, count);
}

export function handleKeys(this: Workbench, event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing || settingsDialog.open || deleteDialog.open || updateDialog.open) return;
  if (event.ctrlKey && !event.altKey && event.key.toLowerCase() === "o") {
    event.preventDefault();
    if (!event.repeat && !this.isLocalBusy) this.importPaths();
    return;
  }
  const target = event.target;
  if (target instanceof HTMLElement && (target.closest("input, select, textarea, [contenteditable]") || target.isContentEditable)) return;
  if ((event.ctrlKey && event.key.toLowerCase() === "f") || (event.key === "/" && !event.ctrlKey && !event.altKey && !event.metaKey)) {
    event.preventDefault();
    rootSearch.focus();
    return;
  }
  if (event.ctrlKey || event.altKey || event.metaKey) return;
  const key = event.key;
  if (key === "Escape" && this.selected) {
    this.select(null);
    return;
  }
  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(key)) return;
  if (target instanceof HTMLElement && target.closest("button, a") && !target.closest('[role="listitem"]')) return;
  const focusScope = target instanceof HTMLElement ? target.closest(".remote-scroll, .local-scroll") : null;
  const focusedKey = target instanceof HTMLElement ? target.getAttribute("data-key") : null;
  if (focusedKey && (!focusScope || !/^(local|remote):/.test(focusedKey))) return;
  const scope: Scope = focusScope?.classList.contains("remote-scroll") || (!focusScope && this.selected?.source === "remote") ? "remote" : "local";
  const items = scope === "remote" ? this.filteredRemote : (this.library?.assets ?? []);
  if (!items.length) return;
  const focusedItem = target instanceof HTMLElement ? target.closest<HTMLElement>('[role="listitem"][data-key]') : null;
  const focusedItemKey = focusedItem?.getAttribute("data-key") ?? null;
  const prefix = `${scope}:`;
  const focusedId = focusScope && focusedItemKey?.startsWith(prefix) ? focusedItemKey.slice(prefix.length) : null;
  const startId = focusedId ?? (this.selected?.source === scope ? this.selectedId : null);
  const offset = scope === "local" ? (this.library?.start ?? 0) : 0;
  const total = scope === "local" ? (this.library?.matchedCount ?? 0) : items.length;
  const index = startId !== null ? items.findIndex((item) => item.id === startId) : -1;
  const current = index + offset;
  let next: number;
  if (key === "Home") next = 0;
  else if (key === "End") next = total - 1;
  else if (index < 0) next = key === "ArrowLeft" || key === "ArrowUp" ? offset + items.length - 1 : offset;
  else if (key === "ArrowLeft") next = Math.max(0, current - 1);
  else if (key === "ArrowRight") next = Math.min(total - 1, current + 1);
  else {
    const columns = gridColumns(scope);
    if (key === "ArrowUp") next = current >= columns ? current - columns : current;
    else next = Math.min(total - 1, current + columns);
  }
  event.preventDefault();
  if (scope === "local") {
    void this.navigateLocal(next).catch(() => logFailure("Couldn’t select the next image"));
    return;
  }
  const item = this.filteredRemote[next];
  if (!item) return;
  this.select({ source: "remote", asset: item });
  this.focusItem(scope, item.id);
}

export function focusItem(this: Workbench, scope: Scope, id: string): void {
  const container = byId(scope === "local" ? "local-collection" : "remote-collection");
  for (const node of container.querySelectorAll<HTMLElement>('[role="listitem"][data-key]')) {
    if (node.getAttribute("data-key") === `${scope}:${id}`) {
      node.focus({ preventScroll: true });
      node.scrollIntoView({ block: "nearest", inline: "nearest" });
      return;
    }
  }
}

export function mountDrop(this: Workbench): void {
  const surface = byId("workbench");
  const zone = byId("drop-zone");
  const dialogOpen = () => settingsDialog.open || deleteDialog.open || updateDialog.open;
  const setDropVisible = (isVisible: boolean) => {
    zone.hidden = !isVisible;
    if (isVisible) surface.setAttribute("data-dropping", "true");
    else surface.removeAttribute("data-dropping");
  };
  const hasFiles = (event: DragEvent) => event.dataTransfer !== null && Array.from(event.dataTransfer.types).includes("Files");
  surface.addEventListener("dragenter", (event) => {
    if (!hasFiles(event) || dialogOpen()) return;
    event.preventDefault();
    this.dropDepth++;
    setDropVisible(true);
  });
  surface.addEventListener("dragover", (event) => {
    if (!hasFiles(event) || dialogOpen()) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  });
  surface.addEventListener("dragleave", (event) => {
    if (!hasFiles(event)) return;
    this.dropDepth = Math.max(0, this.dropDepth - 1);
    if (!this.dropDepth) setDropVisible(false);
  });
  surface.addEventListener("drop", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    this.dropDepth = 0;
    setDropVisible(false);
    if (dialogOpen()) return;
    this.isDropExpected = true;
    const files = Array.from(event.dataTransfer?.files ?? []);
    const paths = files.map((file): unknown => Reflect.get(file, "path")).filter((path): path is string => typeof path === "string" && path.length > 0);
    if (paths.length) this.importPaths(paths);
    else if (files.length) void this.inspectDrop(files[0]).catch(() => logFailure("Background workbench-input operation failed"));
  });
  window.addEventListener("dragover", (event) => {
    if (hasFiles(event)) event.preventDefault();
  });
  window.addEventListener("drop", (event) => {
    if (hasFiles(event)) event.preventDefault();
  });
}

export function importPaths(this: Workbench, paths?: string[]): void {
  if (paths && !paths.length) {
    this.toast("Couldn’t read the dropped files.", "error");
    return;
  }
  if (this.isLocalBusy) {
    this.toast("Wait for the current folder scan to finish before dropping files.", "error");
    return;
  }
  this.isDropExpected = false;
  this.dropSequence++;
  void this.operate("local", paths ? "Opening files…" : "Choosing an image…", async () => {
    const { importedId, importedFolder } = await api.importPaths(paths);
    if (!paths && !importedId) return;
    await this.loadState();
    if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
    this.searchTimer = null;
    this.folder = this.shouldIncludeSubfolders ? "" : (importedFolder ?? "");
    this.prefs.folders[this.rootKind] = this.folder;
    this.query = rootSearch.value = "";
    this.animation = "all";
    this.persist();
    await this.loadLocal(true, importedId ?? undefined);
    this.toast(importedId ? "Opened saved image" : "Opened folder");
  }).catch(() => logFailure("Background workbench-input operation failed"));
}

export async function inspectDrop(this: Workbench, file: File | undefined): Promise<void> {
  if (!file) return;
  const sequence = ++this.dropSequence;
  const path: unknown = Reflect.get(file, "path");
  if (typeof path === "string" && path) {
    this.importPaths([path]);
    return;
  }
  if (file.size > dropLimit || (!file.type.startsWith("image/") && !/\.(png|gif|jpe?g|bmp|tiff?)$/i.test(file.name))) {
    this.toast("Drop an image smaller than 32 MB.", "error");
    return;
  }
  try {
    const url = await readFile(file);
    if (sequence !== this.dropSequence || !this.isDropExpected) return;
    this.select({
      source: "drop",
      file,
      name: file.name,
      size: file.size,
      url,
    });
  } catch (error) {
    if (sequence === this.dropSequence) this.toast(errorText(error), "error");
  }
}
