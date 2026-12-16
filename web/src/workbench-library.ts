import { nonEmpty, numberText } from "./format";
import { logFailure, api, type AnimationFilter, type Folder, type RootKind } from "./api";
import { button, byId, element, emptyState, setContents } from "./dom";
import { findFolder, itemCount, labelStyle, localCard, pathText, remoteCard, remoteFilters, sources, type RemoteFilter } from "./library";
import type { Workbench } from "./workbench";
import { errorText, rootSearch } from "./workbench-shared";

function includeSubfolders(board: Workbench, isEnabled: boolean): void {
  void board
    .operate("settings", "Updating saved images…", async () => {
      await api.settings({ includeSubfolders: isEnabled });
      await board.loadState();
      await board.loadLocal(true);
    })
    .catch(() => logFailure("Couldn’t change the subfolder setting"));
}

function folderChooser(board: Workbench): HTMLElement {
  const path = board.prefs.customRoot;
  if (!path) {
    return button("Browse folder", "open", () => board.browse(), {
      iconOnly: true,
      class: "ghost-button",
      title: board.working("browse", "Browse folder"),
      disabled: board.isLocalBusy,
      key: "browse",
    });
  }
  const isActive = board.rootKind === "custom";
  const name =
    path
      .split(/[\\/]+/)
      .filter(Boolean)
      .at(-1) ?? path;
  const chooser = element(
    "select",
    { id: "custom-folder", "aria-label": "Custom folder", "data-key": "browse", title: path, disabled: board.isLocalBusy },
    isActive ? null : element("option", { value: "", disabled: true }, "Folders"),
    element("option", { value: "custom", title: path }, name),
    element("option", { value: "browse" }, "Choose folder…")
  );
  chooser.value = isActive ? "custom" : "";
  chooser.addEventListener("change", () => {
    if (chooser.value === "custom") board.changeRoot("custom");
    else if (chooser.value === "browse") board.browse();
  });
  return chooser;
}

export function renderLocalTools(this: Workbench): void {
  setContents(
    byId("local-tools"),
    button("Open image", "image", () => this.importPaths(), {
      iconOnly: true,
      class: "ghost-button",
      title: "Open image (Ctrl+O)",
      disabled: this.isLocalBusy,
      key: "open-image",
    }),
    folderChooser(this),
    button("Refresh saved images", "refresh", () => this.refreshLocal(), {
      iconOnly: true,
      class: "ghost-button",
      title: this.working("local", "Refresh saved images"),
      disabled: this.isLocalBusy,
      key: "refresh-local",
    })
  );
  setContents(
    byId("sources"),
    ...sources
      .filter(([kind]) => kind !== "custom")
      .map(([kind, label]) =>
        button(label, null, () => this.changeRoot(kind), {
          pressed: this.rootKind === kind,
          title: kind === "photos" ? "VRChat screenshots" : `${this.clientName} · Saved instance ${label.toLowerCase()}`,
          disabled: this.isLocalBusy,
          key: kind,
        })
      )
  );
  const filter = byId("animation-filter", HTMLSelectElement);
  filter.value = this.animation;
  filter.disabled = this.isLocalBusy;
  byId("folder", HTMLSelectElement).disabled = this.isLocalBusy;
  const { shouldIncludeSubfolders } = this;
  setContents(
    byId("subfolder-toggle"),
    button("Subfolders", shouldIncludeSubfolders ? "check" : null, () => includeSubfolders(this, !shouldIncludeSubfolders), {
      title: "Include images in subfolders",
      pressed: shouldIncludeSubfolders,
      key: "subfolders",
      blocked: this.isSettingsBusy || this.isLocalBusy,
    })
  );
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
  byId("remote-controls").hidden = !this.isConnected;
  byId("remote-tools").hidden = !this.isConnected;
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
      const countText = !this.isConnected || filter === "all" ? "" : `${numberText(count)}/${numberText(capacity)}`;
      const quotaState = !this.isConnected || filter === "all" ? undefined : count >= capacity ? "full" : count >= capacity - 3 ? "near" : undefined;
      const choice = button(
        label,
        null,
        () => {
          this.prefs.remote = filter;
          if (this.selected?.source === "remote" && !this.filteredRemote.some((item) => item.id === this.selectedId)) this.restoreSaved();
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
  const count = this.library?.matchedCount;
  byId("local-count").textContent = count === undefined ? "" : numberText(count);
}

function folderOptions(folders: Folder[], shouldInclude: boolean): HTMLOptionElement[] {
  const options: HTMLOptionElement[] = [];
  for (const folder of folders) {
    const count = shouldInclude ? folder.totalCount : folder.directCount;
    const label = pathText(folder.relativePath.replaceAll("\\", " / "), 46);
    options.push(element("option", { value: folder.relativePath, title: folder.path }, `${label} · ${numberText(count)}`));
    if (folder.children.length) options.push(...folderOptions(folder.children, shouldInclude));
  }
  return options;
}

export function renderFolders(this: Workbench): void {
  const root = this.library?.folders.find((folder) => !folder.relativePath);
  const children = root?.children ?? [];
  const picker = byId("folder", HTMLSelectElement);
  byId("folders").hidden = !children.length;
  if (!children.length) {
    picker.replaceChildren();
    return;
  }
  const isByMonth = this.shouldIncludeSubfolders && children.every((child) => !child.children.length && /^\d{4}-(0[1-9]|1[0-2])$/.test(child.name));
  byId("subfolder-toggle").hidden = isByMonth;
  const sorted = isByMonth ? [...children].sort((left, right) => right.name.localeCompare(left.name)) : children;
  const summary = isByMonth ? "All months" : this.shouldIncludeSubfolders ? "All folders" : "This folder";
  picker.replaceChildren(element("option", { value: "" }, summary), ...folderOptions(sorted, this.shouldIncludeSubfolders));
  picker.value = this.folder;
  const path = this.folder ? findFolder(children, this.folder)?.path : root?.path;
  picker.title = path ?? summary;
  setContents(
    byId("folder-tools"),
    button(
      "Open in Explorer",
      "external",
      () => {
        if (path) void api.openExternal({ revealPath: path }).catch((error: unknown) => this.toast(errorText(error), "error"));
      },
      { iconOnly: true, class: "ghost-button", title: path ? `Open ${path} in Explorer` : "No folder selected", disabled: !path, key: "open-active-folder" }
    )
  );
}

function emptyFolder(board: Workbench): HTMLElement {
  const source = board.rootKind;
  const browse = button("Choose folder", "open", () => board.browse(), { disabled: board.isLocalBusy });
  if (source === "custom" || source === "photos") {
    return emptyState(source === "photos" ? "No VRChat photos" : "No saved images", "Choose a folder or drop an image here.", browse);
  }
  const name = source === "emoji" ? "emojis" : source;
  return emptyState(`No saved ${name}`, `Check “Save Instance ${labelStyle(source)} to File” in ${board.clientName} settings.`, browse);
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
    setContents(node, this.loading(nonEmpty(this.state?.localBusyMessage) ?? "Loading saved images…", true));
  } else if (
    !assets.length &&
    !this.query &&
    this.animation === "all" &&
    !this.shouldIncludeSubfolders &&
    findFolder(this.library.folders, this.folder)?.children.length
  ) {
    setContents(
      node,
      emptyState(
        "Images are in subfolders",
        undefined,
        button("Include subfolders", "open", () => includeSubfolders(this, true), {
          key: "include-subfolders",
          disabled: this.isSettingsBusy,
        })
      )
    );
  } else if (!assets.length) {
    setContents(
      node,
      this.query || this.animation !== "all"
        ? emptyState(
            "No matching images",
            undefined,
            button("Clear filters", "close", () => {
              this.animation = "all";
              if (this.query) this.clearSearch();
              else void this.loadLocal(true).catch(() => logFailure("Couldn’t clear the image filter"));
            })
          )
        : emptyFolder(this)
    );
  } else {
    const list = element(
      "div",
      { class: "asset-grid", role: "list", "aria-label": "Saved images" },
      assets.map((asset) => localCard(asset, this.selected?.source === "local" && this.selectedId === asset.id, () => this.select({ source: "local", asset })))
    );
    setContents(node, list);
  }
}

export function filterAnimation(this: Workbench, animation: AnimationFilter): void {
  if (animation === this.animation) return;
  this.animation = animation;
  void this.loadLocal(true).catch(() => logFailure("Couldn’t filter saved images"));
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
  } else if ((!this.inventory && (!this.state || this.isConnected)) || (!this.isConnected && this.isRemoteBusy && !this.state?.authError)) {
    setContents(node, this.loading(nonEmpty(this.state?.remoteBusyMessage) ?? nonEmpty(this.state?.busyMessage) ?? "Loading VRChat inventory…", false));
  } else if (!this.isConnected) {
    setContents(
      node,
      emptyState(
        `Connect through ${this.clientName}`,
        this.state?.authError ?? this.inventory?.authError ?? `Open ${this.clientName}, sign in to VRChat and reconnect.`
      )
    );
  } else if (!this.filteredRemote.length) {
    setContents(
      node,
      !this.inventory?.items.length ? emptyState("No custom emojis or stickers", "Uploads require VRC+.") : emptyState(`No custom ${this.prefs.remote}`)
    );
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
    element("span", { class: "loading-label" }, label),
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
    else throw new Error(this.state?.authError ?? this.inventory?.authError ?? `Sign in to ${this.clientName} and reconnect.`);
  }).catch(() => logFailure("Background workbench-library operation failed"));
}

export function chooseFolder(this: Workbench, path: string): void {
  if (this.folder === path) return;
  this.folder = path;
  this.prefs.folders[this.rootKind] = path;
  this.persist();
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
  void this.loadLocal(true).catch(() => logFailure("Background workbench-library operation failed"));
}

export function clearSearch(this: Workbench): void {
  rootSearch.value = "";
  byId("clear-search").hidden = true;
  this.applySearch();
  rootSearch.focus();
}
