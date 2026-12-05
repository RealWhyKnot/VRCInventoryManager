import { nonEmpty, numberText } from "./format";
import { logFailure, api, type Folder, type RootKind } from "./api";
import { button, byId, element, emptyState, icon, setContents } from "./dom";
import { findFolder, itemCount, localCard, normalizedPath, remoteCard, remoteFilters, sources, type RemoteFilter } from "./library";
import type { Workbench } from "./workbench";
import { errorText, pageSize, rootSearch, subfolders } from "./workbench-shared";

export function renderLocalTools(this: Workbench): void {
  const activeFolder = this.library && this.folder ? findFolder(this.library.folders, this.folder) : undefined;
  const activePath = nonEmpty(activeFolder?.path) ?? nonEmpty(this.library?.root) ?? nonEmpty(this.state?.localRoot);
  setContents(
    byId("local-tools"),
    button("Browse folder", "open", () => this.browse(), {
      iconOnly: true,
      class: "ghost-button",
      title: this.working("browse", "Browse folder"),
      disabled: this.isLocalBusy,
      key: "browse",
    }),
    button(
      "Open in Explorer",
      "external",
      () => {
        if (!activePath) return;
        void api.openExternal({ revealPath: activePath }).catch((error: unknown) => this.toast(errorText(error), "error"));
      },
      {
        iconOnly: true,
        class: "ghost-button",
        title: activePath ? `Open ${activePath} in Explorer` : "No folder selected",
        disabled: !activePath,
        key: "open-active-folder",
      }
    ),
    button("Refresh local files", "refresh", () => this.refreshLocal(), {
      iconOnly: true,
      class: "ghost-button",
      title: this.working("local", "Refresh local files"),
      disabled: this.isLocalBusy,
      key: "refresh-local",
    })
  );
  setContents(
    byId("sources"),
    ...sources.map(([kind, label]) =>
      button(label, null, () => this.changeRoot(kind), {
        pressed: this.rootKind === kind,
        disabled: this.isLocalBusy,
        key: kind,
      })
    )
  );
  subfolders.checked = this.shouldIncludeSubfolders;
  if (this.isSettingsBusy) subfolders.setAttribute("aria-disabled", "true");
  else subfolders.removeAttribute("aria-disabled");
  byId("clear-search").hidden = !rootSearch.value;
}

export function renderRemoteTools(this: Workbench): void {
  setContents(
    byId("remote-tools"),
    button("Refresh inventory", "refresh", () => this.refreshRemote(), {
      iconOnly: true,
      class: "ghost-button",
      disabled: this.isRemoteBusy || !this.isConnected,
      key: "refresh-remote",
    })
  );
  const { stickers, stickersMax, emojis, emojisMax } = this.counts;
  const stickersCap = stickersMax > 0 ? stickersMax : 18;
  const emojisCap = emojisMax > 0 ? emojisMax : 18;
  const counts = {
    all: stickers + emojis,
    stickers,
    emojis,
  } as const satisfies Record<RemoteFilter, number>;
  setContents(
    byId("remote-filters"),
    ...remoteFilters.map(([filter, label]) => {
      const count = counts[filter];
      const capacity = filter === "stickers" ? stickersCap : filter === "emojis" ? emojisCap : 0;
      const countText = !this.isConnected ? "" : filter === "all" ? numberText(count) : `${numberText(count)}/${numberText(capacity)}`;
      const quotaState = !this.isConnected || filter === "all" ? undefined : count >= capacity ? "full" : count >= capacity - 3 ? "near" : undefined;
      const choice = button(
        label,
        null,
        () => {
          this.prefs.remote = filter;
          this.persist();
          this.renderRemote();
          byId("remote-scroll").scrollTop = 0;
        },
        { pressed: this.prefs.remote === filter, key: filter }
      );
      if (countText) choice.append(element("span", { class: "filter-count numeric" }, countText));
      if (quotaState) choice.setAttribute("data-quota", quotaState);
      const ariaDetail = !this.isConnected
        ? label
        : filter === "all"
          ? `${label}, ${itemCount(count, "item")}`
          : `${label}, ${numberText(count)} of ${numberText(capacity)} slots used`;
      choice.setAttribute("aria-label", ariaDetail);
      choice.title = ariaDetail;
      return choice;
    })
  );
  for (const action of byId("remote-collection").querySelectorAll<HTMLButtonElement>(".remote-delete")) action.disabled = this.isRemoteBusy;
}

export function renderLocal(this: Workbench): void {
  this.renderLocalTools();
  this.renderFolders();
  this.renderLocalCollection();
  const count = this.library?.assets.length;
  byId("local-count").textContent = count === undefined ? "" : numberText(count);
}

export function renderFolders(this: Workbench): void {
  const node = byId("folders");
  const list = byId("folder-list");
  const root = this.library?.folders.find((folder) => !folder.relativePath);
  const children = root?.children ?? [];
  if (!this.library?.folders.length || !children.length) {
    node.hidden = true;
    list.hidden = true;
    list.replaceChildren();
    return;
  }
  node.hidden = false;
  const toggle = byId("folders-toggle");
  toggle.setAttribute("aria-expanded", String(this.isFolderExpanded));
  toggle.replaceChildren(icon(this.isFolderExpanded ? "down" : "chevron"), element("span", { class: "button-label" }, "Folders"));
  list.hidden = !this.isFolderExpanded;
  if (this.isFolderExpanded) {
    const rawRootPath = nonEmpty(root?.path) ?? nonEmpty(this.library.root) ?? nonEmpty(this.state?.localRoot);
    const customName = rawRootPath?.split(/[\\/]/).filter(Boolean).at(-1);
    const rootLabel = this.rootKind === "custom" && customName ? customName : "All";
    setContents(
      list,
      this.folderRow("", rootLabel, root?.directCount ?? this.library.assets.filter((asset) => !asset.relativeDir).length, this.library.totalCount, 0),
      ...children.map((folder) => this.folderNode(folder, 0))
    );
  } else {
    list.replaceChildren();
  }
}

export function folderNode(this: Workbench, folder: Folder, depth: number): HTMLElement {
  const key = normalizedPath(folder.relativePath);
  const selectedPath = normalizedPath(this.folder);
  const isExpanded = this.openFolders.has(key) || selectedPath.startsWith(`${key}/`);
  const item = this.folderRow(folder.relativePath, folder.name, folder.directCount, folder.totalCount, depth, folder.path);
  if (folder.children.length && depth < 24) {
    const expand = button(
      `${isExpanded ? "Collapse" : "Expand"} ${folder.name}`,
      isExpanded ? "down" : "chevron",
      () => {
        if (isExpanded) {
          this.openFolders.delete(key);
          if (selectedPath.startsWith(`${key}/`)) this.chooseFolder(folder.relativePath);
        } else this.openFolders.add(key);
        this.renderFolders();
      },
      { iconOnly: true, class: "folder-expand", key: `expand:${key}` }
    );
    expand.setAttribute("aria-expanded", String(isExpanded));
    item.firstElementChild?.append(expand);
    if (isExpanded) {
      const nested = element("ul", { class: "folder-list" });
      for (const child of folder.children) nested.append(this.folderNode(child, depth + 1));
      item.append(nested);
    }
  }
  return item;
}

export function folderRow(this: Workbench, path: string, name: string, direct: number, total: number, depth: number, title = name): HTMLElement {
  const isSelected = normalizedPath(path) === normalizedPath(this.folder);
  const row = button(name, path ? "folder" : "layers", () => this.chooseFolder(path), {
    class: "folder-row",
    pressed: isSelected,
    title,
    key: `folder:${path}`,
  });
  const countTitle = `${itemCount(direct, "file")} here, ${numberText(total)} total`;
  row.append(element("span", { class: "folder-count numeric", title: countTitle, "aria-hidden": "true" }, `${numberText(direct)} / ${numberText(total)}`));
  row.setAttribute("aria-label", `${name}, ${countTitle}`);
  const line = element("div", { class: "folder-line" }, row);
  line.style.setProperty("--folder-indent", `${Math.min(depth, 5) * 12}px`);
  return element("li", {}, line);
}

export function renderLocalCollection(this: Workbench): void {
  const node = byId("local-collection");
  const assets = this.library?.assets ?? [];
  if (this.localError) {
    setContents(
      node,
      emptyState(
        "Couldn’t load files",
        this.localError,
        button("Refresh", "refresh", () => this.refreshLocal(), {
          blocked: this.isLocalBusy,
          key: "retry-local",
        })
      )
    );
  } else if (!this.library || (!assets.length && this.isLocalBusy && !this.query)) {
    setContents(node, this.loading(nonEmpty(this.state?.localBusyMessage) ?? nonEmpty(this.state?.busyMessage) ?? "Loading files…", true));
  } else if (!assets.length) {
    setContents(
      node,
      this.query
        ? emptyState(
            "No matching files",
            undefined,
            button("Clear search", "close", () => this.clearSearch())
          )
        : emptyState(
            "No images in this folder",
            undefined,
            button("Choose folder", "open", () => this.browse(), {
              class: "primary-button",
              disabled: this.isLocalBusy,
            }),
            button("Refresh", "refresh", () => this.refreshLocal(), {
              disabled: this.isLocalBusy,
            })
          )
    );
  } else {
    const list = element(
      "div",
      { class: "asset-grid", role: "list", "aria-label": "Local files" },
      assets
        .slice(0, this.visibleLimit)
        .map((asset) => localCard(asset, this.selected?.source === "local" && this.selectedId === asset.id, () => this.select({ source: "local", asset })))
    );
    setContents(node, list);
  }
}

export function loadMoreLocal(this: Workbench): void {
  const assets = this.library?.assets ?? [];
  if (this.visibleLimit >= assets.length) return;
  const grid = byId("local-collection").querySelector(".asset-grid");
  if (!grid) return;
  const start = this.visibleLimit;
  this.visibleLimit = Math.min(assets.length, this.visibleLimit + pageSize);
  const fragment = document.createDocumentFragment();
  for (const asset of assets.slice(start, this.visibleLimit)) {
    fragment.append(localCard(asset, this.selected?.source === "local" && this.selectedId === asset.id, () => this.select({ source: "local", asset })));
  }
  grid.append(fragment);
}

export function renderRemote(this: Workbench): void {
  this.renderRemoteTools();
  const node = byId("remote-collection");
  if (this.remoteError) {
    setContents(
      node,
      emptyState(
        "Couldn’t load inventory",
        this.remoteError,
        button("Refresh", "refresh", () => this.refreshRemote(), {
          blocked: this.isRemoteBusy,
          key: "retry-remote",
        })
      )
    );
  } else if ((!this.state && !this.inventory) || (!this.isConnected && this.isRemoteBusy && !this.state?.authError)) {
    setContents(node, this.loading(nonEmpty(this.state?.remoteBusyMessage) ?? nonEmpty(this.state?.busyMessage) ?? "Loading inventory…", false));
  } else if (!this.isConnected) {
    setContents(node, emptyState("VRChat disconnected", "Open VRCX and click Reconnect."));
  } else if (!this.filteredRemote.length) {
    setContents(node, emptyState(this.prefs.remote === "all" ? "No stickers or emojis in VRChat" : `No ${this.prefs.remote} in VRChat`));
  } else {
    const grid = element(
      "div",
      { class: "remote-grid", role: "list", "aria-label": "VRChat inventory" },
      this.filteredRemote.map((item) =>
        remoteCard(
          item,
          this.selected?.source === "remote" && item.id === this.selectedId,
          this.isRemoteBusy,
          () => this.select({ source: "remote", asset: item }),
          () => this.openDelete(item)
        )
      )
    );
    setContents(node, grid);
  }
}

export function loading(this: Workbench, label: string, isLocal: boolean): HTMLElement {
  return element(
    "div",
    { class: "loading-state", role: "status" },
    element("span", { class: "loading-label" }, icon("refresh"), label),
    element(
      "div",
      {
        class: isLocal ? "asset-grid loading-grid" : "remote-grid loading-grid",
        "aria-hidden": "true",
      },
      Array.from({ length: 6 }, () => element("span", { class: "loading-block" }))
    )
  );
}

export function changeRoot(this: Workbench, kind: RootKind): void {
  if (kind === this.rootKind) return;
  if (kind === "custom" && !this.prefs.customRoot) {
    this.browse();
    return;
  }
  const path = kind === "custom" ? this.prefs.customRoot : undefined;
  void this.operate("local", "Opening folder…", async () => {
    await api.selectRoot(kind, this.shouldIncludeSubfolders, nonEmpty(path) ?? undefined);
    await this.loadState();
    await this.loadLocal(true);
  }).catch(() => logFailure("Background workbench-library operation failed"));
}

export function browse(this: Workbench): void {
  void this.operate("browse", "Choosing folder…", async () => {
    const result = await api.browse();
    if (result.cancelled || !result.path) return;
    if (!result.selectedRootKind) await api.selectRoot("custom", this.shouldIncludeSubfolders, result.path);
    await this.loadState();
    await this.loadLocal(true);
  }).catch(() => logFailure("Background workbench-library operation failed"));
}

export function refreshLocal(this: Workbench): void {
  void this.operate("local", "Refreshing files…", async () => {
    await api.refreshLocal();
    await this.loadState();
    await this.loadLocal();
  }).catch(() => logFailure("Background workbench-library operation failed"));
}

export function refreshRemote(this: Workbench): void {
  void this.operate("remote", "Refreshing inventory…", async () => {
    if (this.isConnected) await api.refreshRemote();
    await this.loadState();
    await Promise.all([this.loadRemote(), this.loadLocal()]);
  }).catch(() => logFailure("Background workbench-library operation failed"));
}

export function reconnect(this: Workbench): void {
  void this.operate("reconnect", "Reconnecting…", async () => {
    await api.reconnect();
    await this.loadState();
    await Promise.all([this.loadRemote(), this.loadLocal()]);
    if (this.isConnected) this.toast("Connected to VRChat");
    else throw new Error(this.state?.authError ?? this.inventory?.authError ?? "Not connected to VRChat. Open VRCX and click Reconnect.");
  }).catch(() => logFailure("Background workbench-library operation failed"));
}

export function chooseFolder(this: Workbench, path: string): void {
  if (this.folder === path) return;
  this.folder = path;
  this.prefs.folders[this.rootKind] = path;
  this.persist();
  this.visibleLimit = pageSize;
  this.renderFolders();
  void this.loadLocal(true).catch(() => logFailure("Background workbench-library operation failed"));
}

export function debounceSearch(this: Workbench): void {
  byId("clear-search").hidden = !rootSearch.value;
  if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
  this.searchTimer = window.setTimeout(() => this.applySearch(), 250);
}

export function applySearch(this: Workbench): void {
  if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
  this.searchTimer = null;
  const query = rootSearch.value.trim();
  if (query === this.query) return;
  this.query = query;
  this.persist();
  this.visibleLimit = pageSize;
  void this.loadLocal(true).catch(() => logFailure("Background workbench-library operation failed"));
}

export function clearSearch(this: Workbench): void {
  rootSearch.value = "";
  byId("clear-search").hidden = true;
  this.applySearch();
  rootSearch.focus();
}
