import { api, type LocalAsset, type LocalLibrary, type PageRequest } from "./api";
import { byId } from "./dom";
import { findFolder, sameRevision } from "./library";
import type { Workbench } from "./workbench";
import { errorText, pageSize } from "./workbench-shared";

type Direction = "before" | "after";
const maxTiles = pageSize * 3;

function readPage(board: Workbench, page: PageRequest): Promise<LocalLibrary & { offscreen: LocalAsset | null }> {
  return api.library(board.folder, board.query, board.shouldIncludeSubfolders, board.animation, page);
}

function reconcileSelection(
  board: Workbench,
  library: LocalLibrary,
  offscreen: LocalAsset | null,
  requestedId: string | undefined,
  shouldReset: boolean,
  anchor?: string
): void {
  const first = anchor === "last" ? library.assets.at(-1) : library.assets[0];
  const current = board.selected;
  const local = current?.source === "local" ? current.asset : null;
  const retained = local ?? board.savedSelection?.asset;
  const latest = retained && (offscreen?.id === retained.id ? offscreen : library.assets.find((asset) => asset.id === retained.id));
  if (board.savedSelection && requestedId === board.savedSelection.asset.id && !latest) {
    board.savedSelection = null;
    board.renderInspector();
  }
  const imported = anchor && anchor !== "last" ? library.assets.find((asset) => asset.id === anchor) : null;
  if (imported && imported.id !== local?.id) {
    board.select({ source: "local", asset: imported });
  } else if (local && latest) {
    if (!sameRevision(latest, local)) {
      board.select({ source: "local", asset: latest });
    } else {
      board.selected = { source: "local", asset: latest };
      if (JSON.stringify(latest.remoteMatches) !== JSON.stringify(local.remoteMatches)) board.renderInspector();
    }
  } else if (local && requestedId === local.id) {
    board.select(null);
    board.toast("This image is no longer in the folder.");
  } else if (shouldReset || (board.isFirstLibrary && !current) || (local && library.matchedCount === library.assets.length)) {
    board.select(first ? { source: "local", asset: first } : null);
  }
  if (first) board.isFirstLibrary = false;
}

export async function loadLocal(this: Workbench, shouldReset = false, anchor?: string): Promise<void> {
  const prior = this.localRequest;
  const active = this.localLoad ?? this.paging;
  if (!shouldReset && active) {
    await active;
    if (prior !== this.localRequest) return;
  }
  const request = ++this.localRequest;
  const load = fetchLocal(this, request, shouldReset, anchor);
  this.localLoad = load;
  try {
    await load;
  } finally {
    if (this.localLoad === load) this.localLoad = null;
  }
}

async function fetchLocal(board: Workbench, request: number, shouldReset: boolean, anchor?: string): Promise<void> {
  board.isLoadingLocal = shouldReset || !board.library;
  const previous = shouldReset ? null : board.library;
  const page: PageRequest = { limit: Math.max(pageSize, previous?.assets.length ?? 0) };
  const selected = board.selected?.source === "local" ? board.selected.asset : board.savedSelection?.asset;
  if (previous && selected) page.selectedId = selected.id;
  if (anchor) page.anchor = anchor;
  else if (previous?.previousCursor) page.anchor = previous.previousCursor;
  try {
    const { offscreen, ...library } = await readPage(board, page);
    if (request !== board.localRequest) return;
    if (board.folder && !findFolder(library.folders, board.folder)) {
      board.folder = "";
      board.prefs.folders[board.rootKind] = "";
      board.persist();
      await board.loadLocal(true, anchor);
      return;
    }
    const isUnchanged =
      previous &&
      !board.localError &&
      previous.start === library.start &&
      previous.matchedCount === library.matchedCount &&
      previous.totalCount === library.totalCount &&
      previous.root === library.root &&
      sameAssets(previous.assets, library.assets);
    reconcileSelection(board, library, offscreen, page.selectedId, shouldReset, anchor);
    if (isUnchanged && JSON.stringify(previous.folders) === JSON.stringify(library.folders)) return;
    board.library = library;
    board.localError = "";
  } catch (error) {
    if (request !== board.localRequest) return;
    board.localError = errorText(error);
  } finally {
    if (request === board.localRequest) board.isLoadingLocal = false;
  }
  board.renderLocal();
  if (shouldReset) {
    if (anchor && anchor !== "last" && board.selectedId === anchor) board.focusItem("local", anchor);
    else byId("local-scroll").scrollTop = 0;
  }
}

function sameAssets(previous: LocalAsset[], current: LocalAsset[]): boolean {
  return (
    previous.length === current.length &&
    previous.every((asset, index) => {
      const next = current[index];
      return (
        next !== undefined &&
        sameRevision(asset, next) &&
        asset.remoteMatches.length === next.remoteMatches.length &&
        asset.remoteMatches.every((match, pos) => match.id === next.remoteMatches[pos]?.id && match.confirmed === next.remoteMatches[pos].confirmed)
      );
    })
  );
}

function combinePages(previous: LocalLibrary, page: LocalLibrary, direction: Direction): LocalLibrary | null {
  const first = direction === "after" ? previous : page;
  const last = direction === "after" ? page : previous;
  if (first.start + first.assets.length !== last.start || page.matchedCount !== previous.matchedCount || first.root !== last.root) return null;
  const combined = first.assets.concat(last.assets);
  const removed = direction === "after" ? Math.max(0, combined.length - maxTiles) : 0;
  const start = first.start + removed;
  const assets = combined.slice(removed, removed + maxTiles);
  return {
    ...page,
    assets,
    start,
    previousCursor: start > 0 ? (assets[0]?.id ?? null) : null,
    nextCursor: start + assets.length < page.matchedCount ? (assets.at(-1)?.id ?? null) : null,
  };
}

function tile(id: string | undefined): HTMLElement | undefined {
  if (!id) return;
  for (const item of byId("local-collection").querySelectorAll<HTMLElement>(".asset-tile")) {
    if (item.dataset["key"] === `local:${id}`) return item;
  }
  return;
}

async function extend(board: Workbench, direction: Direction, previous: LocalLibrary, cursor: string): Promise<void> {
  const request = ++board.localRequest;
  try {
    const page = await readPage(board, { limit: pageSize, [direction]: cursor });
    if (request !== board.localRequest) return;
    const next = combinePages(previous, page, direction);
    if (!next) {
      await board.loadLocal(true, previous.previousCursor ?? undefined);
      return;
    }
    const reference = direction === "after" ? previous.assets.at(-1) : previous.assets[0];
    const previousTop = tile(reference?.id)?.getBoundingClientRect().top;
    board.library = next;
    board.renderLocalCollection();
    const moved = tile(reference?.id)?.getBoundingClientRect().top;
    if (moved !== undefined && previousTop !== undefined) byId("local-scroll").scrollTop += moved - previousTop;
  } catch (error) {
    if (request !== board.localRequest) return;
    board.toast(errorText(error), "error");
    await board.loadLocal(true, previous.previousCursor ?? undefined);
  }
}

export async function loadMoreLocal(this: Workbench, direction: Direction): Promise<void> {
  if (this.paging) return this.paging;
  const library = this.library;
  const cursor = direction === "after" ? library?.nextCursor : library?.previousCursor;
  if (!library || !cursor || this.isLoadingLocal || this.isLocalBusy) return;
  this.paging = extend(this, direction, library, cursor);
  try {
    await this.paging;
  } finally {
    this.paging = null;
  }
}

function focusLocal(board: Workbench, asset?: LocalAsset): void {
  if (!asset) return;
  board.select({ source: "local", asset });
  board.focusItem("local", asset.id);
}

export async function navigateLocal(this: Workbench, position: number): Promise<void> {
  const library = this.library;
  if (!library || this.isLoadingLocal || this.isLocalBusy || !library.matchedCount) return;
  const index = Math.max(0, Math.min(library.matchedCount - 1, position));
  const current = library.assets[index - library.start];
  if (current) {
    focusLocal(this, current);
    return;
  }
  if (index === 0 || index === library.matchedCount - 1) {
    await this.loadLocal(true, index === 0 ? undefined : "last");
  } else {
    await this.loadMoreLocal(index < library.start ? "before" : "after");
  }
  if (this.library?.root === library.root && this.library.matchedCount === library.matchedCount) {
    focusLocal(this, this.library.assets[index - this.library.start]);
  }
}
