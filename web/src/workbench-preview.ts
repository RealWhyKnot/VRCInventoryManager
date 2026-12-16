import { dateText, nonEmpty, numberText } from "./format";
import { logFailure, api, type LocalAsset, type LoopStyle, type UploadKind, type UploadOptions } from "./api";
import { button, byId, element, icon, setContents } from "./dom";
import {
  animationStyles,
  formatExt,
  formatSize,
  labelStyle,
  localName,
  matchKindLabel,
  matchLabel,
  remoteKindLabel,
  remoteName,
  remoteStatus,
  sameRevision,
  savedKind,
} from "./library";
import { type PreviewItem } from "./playback";
import type { Workbench } from "./workbench";
import { backdrops, replaceMedia, errorText } from "./workbench-shared";

export type SavedSelection = {
  asset: LocalAsset;
  target: "sticker" | "emoji";
  style: string;
  loop: LoopStyle;
  fpsOverride: string;
};

type MetaFact = {
  text: string;
  title?: string;
  isPath?: boolean;
};

function metaSummary(facts: (MetaFact | null)[]): HTMLElement {
  const items: HTMLElement[] = [];
  for (const fact of facts) {
    if (!fact?.text) continue;
    items.push(
      element(
        "span",
        {
          class: fact.isPath ? "meta-fact meta-fact-path" : "meta-fact",
          title: fact.title ?? (fact.isPath ? fact.text : undefined),
        },
        fact.text
      )
    );
  }
  return element("div", { class: "meta-strip numeric" }, items);
}

function parseFpsOverride(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Math.round(Number(trimmed));
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 64) return null;
  return parsed;
}

export function renderBackdrop(this: Workbench): void {
  byId("preview-surface").setAttribute("data-backdrop", this.prefs.backdrop);
  setContents(
    byId("backdrops"),
    ...backdrops.map(([value, label]) =>
      button(
        label,
        null,
        () => {
          this.prefs.backdrop = value;
          this.persist();
          this.renderBackdrop();
        },
        {
          class: `swatch swatch-${value}`,
          iconOnly: true,
          pressed: value === this.prefs.backdrop,
          title: `${label} preview background`,
          key: value,
        }
      )
    )
  );
}

export function select(this: Workbench, item: PreviewItem | null, saved?: SavedSelection): void {
  const previous = this.selected;
  if (item?.source === "local" && previous?.source === "local" && sameRevision(item.asset, previous.asset)) return;
  if (item?.source === "remote" && previous?.source === "remote" && previous.asset === item.asset) return;
  if (item?.source === "remote" && previous?.source === "local") {
    this.savedSelection = { asset: previous.asset, target: this.target, style: this.style, loop: this.loop, fpsOverride: this.fpsOverride };
  }
  if (item?.source !== "remote") this.savedSelection = null;
  this.selected = item;
  this.target =
    item?.source === "local" && !item.asset.isAnimated && (item.asset.instance?.kind === "sticker" || (!item.asset.instance && this.rootKind === "stickers"))
      ? "sticker"
      : "emoji";
  this.style =
    item?.source === "local" && item.asset.animationStyle && animationStyles.includes(item.asset.animationStyle.toLowerCase())
      ? item.asset.animationStyle.toLowerCase()
      : "stop";
  this.loop = item && item.source !== "drop" && item.asset.loopStyle?.toLowerCase() === "pingpong" ? "pingpong" : "linear";
  this.fpsOverride = "";
  if (saved && item?.source === "local" && sameRevision(saved.asset, item.asset)) {
    this.target = saved.target;
    this.style = saved.style;
    this.loop = saved.loop;
    this.fpsOverride = saved.fpsOverride;
  }
  this.renderStage();
  for (const changed of [previous, item]) {
    if (!changed || changed.source === "drop") continue;
    const scope = changed.source;
    const container = byId(scope === "local" ? "local-collection" : "remote-collection");
    const key = `${scope}:${changed.asset.id}`;
    for (const option of container.querySelectorAll<HTMLElement>('[role="listitem"][data-key]')) {
      if (option.getAttribute("data-key") !== key) continue;
      const isSelected = this.selected?.source === scope && this.selectedId === changed.asset.id;
      if (isSelected) option.setAttribute("aria-current", "true");
      else option.removeAttribute("aria-current");
      break;
    }
  }
}

export function restoreSaved(this: Workbench): void {
  const saved = this.savedSelection;
  if (!saved) {
    this.select(null);
    return;
  }
  const asset = this.library?.assets.find((item) => item.id === saved.asset.id);
  this.select({ source: "local", asset: asset ?? saved.asset }, saved);
  if (asset) this.focusItem("local", asset.id);
  else void this.loadLocal(true, saved.asset.id).catch(() => logFailure("Couldn’t return to the saved image"));
}

export function jumpToRemote(this: Workbench, remoteId: string): void {
  const remoteItem = this.inventory?.items.find((item) => item.id === remoteId);
  if (!remoteItem) {
    this.toast("Item isn’t in the current VRChat inventory.", "error");
    return;
  }
  const isVisible = this.filteredRemote.some((item) => item.id === remoteItem.id);
  if (!isVisible) {
    this.prefs.remote = "all";
    this.persist();
    this.renderRemote();
  }
  this.select({ source: "remote", asset: remoteItem });
  this.focusItem("remote", remoteItem.id);
}

export function renderStage(this: Workbench): void {
  const title = byId("stage-title");
  const sourceLabel = byId("stage-source");
  const actions = byId("stage-actions");
  const item = this.selected;
  if (item) {
    const name = item.source === "drop" ? item.name : item.source === "local" ? localName(item.asset) : remoteName(item.asset);
    title.textContent = name;
    title.title = item.source === "local" ? item.asset.name : name;
    sourceLabel.textContent = item.source === "local" ? savedKind(item.asset) : item.source === "remote" ? "My inventory" : "Dropped image";
    sourceLabel.hidden = false;
    if (item.source === "local") {
      const revealPath = item.asset.path;
      setContents(
        actions,
        button(
          "Reveal in Explorer",
          "external",
          () => {
            void api.openExternal({ revealPath }).catch((error: unknown) => this.toast(errorText(error), "error"));
          },
          { iconOnly: true, class: "ghost-button", key: "reveal" }
        )
      );
    } else {
      actions.replaceChildren();
    }
    if (item.source === "remote" && !item.asset.previewUrl) {
      replaceMedia.clear();
    } else {
      void replaceMedia
        .show(item, { sticker: this.target === "sticker", loop: this.loop, fps: parseFpsOverride(this.fpsOverride) })
        .then(() => {
          if (item.source === "local" && item.asset.isGif && this.selectedId === item.asset.id) this.renderInspector();
        })
        .catch(() => logFailure("Background workbench-preview operation failed"));
    }
  } else {
    title.textContent = "Preview";
    title.title = "";
    sourceLabel.textContent = "";
    sourceLabel.hidden = true;
    actions.replaceChildren();
    replaceMedia.clear();
  }
  this.renderInspector();
}

export function renderInspector(this: Workbench): void {
  const node = byId("inspector");
  const item = this.selected;
  node.hidden = !item;
  if (!item) {
    node.replaceChildren();
    const shortcuts = [
      ["Ctrl+O", "Open image"],
      ["Ctrl+F", "Search"],
      ["← →", "Browse"],
    ] as const;
    setContents(
      byId("preview"),
      element(
        "div",
        { class: "stage-empty" },
        element("p", { class: "stage-empty-title" }, "Drop an image or GIF here"),
        button("Open image", "image", () => this.importPaths(), {
          disabled: this.isLocalBusy,
          title: "Open image (Ctrl+O)",
          key: "choose-image",
        }),
        element(
          "div",
          { class: "shortcuts" },
          shortcuts.map(([key, label]) => element("span", {}, element("kbd", {}, key), label))
        )
      )
    );
    return;
  }
  if (item.source === "local") {
    setContents(node, ...this.localInspector(item.asset));
  } else if (item.source === "remote") {
    const asset = item.asset;
    const created = asset.createdAt ? new Date(asset.createdAt) : null;
    const validDate = created && Number.isFinite(created.getTime()) ? created : null;
    const frameCount = asset.frames;
    const isAnimated = frameCount !== null && frameCount > 1;
    const isRemoteLocked = this.isRemoteBusy || !this.isConnected;
    const status = remoteStatus(asset);
    if (!asset.previewUrl) {
      const isProcessing = status === "Processing";
      const copy = isProcessing ? this.library?.assets.find((image) => image.remoteMatches.some((match) => match.confirmed && match.id === asset.id)) : null;
      const message = isProcessing ? `VRChat is processing this ${remoteKindLabel(asset).toLowerCase()}.` : "Preview unavailable";
      setContents(
        byId("preview"),
        element(
          "div",
          { class: copy ? "pending-preview" : "stage-empty", role: "status" },
          copy ? element("img", { class: "preview-media", src: copy.thumbUrl, alt: "Saved copy", title: copy.name }) : null,
          element("p", { class: "preview-status" }, copy ? `Saved copy · ${message}` : message),
          button("Refresh inventory", "refresh", () => this.refreshRemote(), { key: "refresh-preview", disabled: isRemoteLocked })
        )
      );
    }
    setContents(
      node,
      metaSummary([
        ...(remoteName(asset) === remoteKindLabel(asset) ? [] : [{ text: remoteKindLabel(asset) }]),
        status && asset.previewUrl ? { text: status } : null,
        validDate ? { text: `Uploaded ${dateText(validDate)}`, title: dateText(validDate, true) } : null,
        isAnimated ? { text: `${numberText(asset.fps ?? 15)}\u00a0fps` } : null,
        asset.animationStyle ? { text: labelStyle(asset.animationStyle), title: "Animation style" } : null,
      ]),
      element(
        "div",
        { class: "action-dock" },
        this.savedSelection ? button("Back to saved image", "prev", () => this.restoreSaved(), { key: "back-to-saved" }) : null,
        button("Delete from VRChat", "trash", () => this.openDelete(asset), {
          class: "danger-button",
          disabled: isRemoteLocked,
          key: "stage-delete",
        })
      )
    );
  } else {
    const ext = formatExt(nonEmpty(item.name.split(".").at(-1)) ?? "");
    setContents(
      node,
      metaSummary([ext ? { text: ext } : null, { text: formatSize(item.size) }]),
      element(
        "div",
        { class: "action-dock" },
        button("Open image", "image", () => this.importPaths(), {
          disabled: this.isLocalBusy,
          key: "drop-browse",
        }),
        element("span", { class: "dock-note" }, "Open the file on your PC to upload it.")
      )
    );
  }
}

function styleField(board: Workbench): HTMLElement {
  const styles = element(
    "select",
    { id: "animation-style", "data-key": "animation-style", disabled: board.isUploading },
    animationStyles.map((style) => element("option", { value: style, selected: style === board.style }, labelStyle(style)))
  );
  styles.value = board.style;
  styles.addEventListener("change", () => {
    board.style = styles.value;
  });
  return element("label", { class: "inline-field", for: "animation-style" }, element("span", { class: "inline-field-label" }, "Animation style"), styles);
}

function fpsField(board: Workbench, asset: LocalAsset): HTMLElement {
  const sourceFps = asset.isGif ? replaceMedia.sourceFps : asset.fps;
  const input = element("input", {
    id: "fps-override",
    type: "number",
    class: "fps-input",
    min: "1",
    max: "64",
    step: "1",
    placeholder: sourceFps ? String(Math.min(sourceFps, 64)) : "Auto",
    value: board.fpsOverride,
    "data-key": "fps-override",
    title: "1 to 64 frames per second. Leave blank to use the original speed.",
    disabled: board.isUploading,
  });
  input.value = board.fpsOverride;
  input.addEventListener("input", () => {
    board.fpsOverride = input.value.trim();
    replaceMedia.setFpsOverride(parseFpsOverride(board.fpsOverride));
  });
  input.addEventListener("blur", () => {
    const value = input.value.trim();
    if (!value) board.fpsOverride = "";
    else board.fpsOverride = String(Math.min(64, Math.max(1, Math.round(Number(value)) || 1)));
    input.value = board.fpsOverride;
    replaceMedia.setFpsOverride(parseFpsOverride(board.fpsOverride));
  });
  return element("label", { class: "inline-field", for: "fps-override" }, element("span", { class: "inline-field-label" }, "FPS"), input);
}

function targetPicker(board: Workbench): HTMLElement {
  const targets = ["emoji", "sticker"] as const;
  return element(
    "div",
    { class: "segmented upload-target", role: "group", "aria-label": "Upload as" },
    targets.map((target) =>
      button(
        labelStyle(target),
        target,
        () => {
          if (board.target === target) return;
          board.target = target;
          board.renderStage();
        },
        { pressed: board.target === target, key: `as-${target}`, disabled: board.isUploading }
      )
    )
  );
}

function manageSlots(board: Workbench, kind: "emoji" | "sticker"): void {
  board.prefs.remote = kind === "sticker" ? "stickers" : "emojis";
  board.persist();
  board.renderRemote();
  byId("remote-scroll").scrollTop = 0;
  byId("remote-collection").querySelector<HTMLElement>(".remote-tile")?.focus();
  board.toast(`Choose ${kind === "emoji" ? "an emoji" : "a sticker"} to delete`);
}

export function localInspector(this: Workbench, asset: LocalAsset): HTMLElement[] {
  const isSticker = this.target === "sticker";
  const kind: UploadKind = isSticker ? "sticker" : asset.isAnimated ? "emojianimated" : "emoji";
  const counts = this.counts;
  const isFull = this.isConnected && (isSticker ? counts.stickers >= counts.stickersMax : counts.emojis >= counts.emojisMax);
  const match = asset.remoteMatches.find((entry) => entry.confirmed && entry.tag === kind) ?? asset.remoteMatches[0];
  const controls = element("div", { class: "upload-row" }, targetPicker(this));
  const blocks: HTMLElement[] = [];
  const details = metaSummary([
    asset.width && asset.height && !asset.isSpriteSheet ? { text: `${numberText(asset.width)} × ${numberText(asset.height)}` } : null,
    { text: formatSize(asset.sizeBytes, asset.sizeText), title: asset.path },
    asset.relativeDir ? { text: asset.relativeDir, title: asset.path, isPath: true } : null,
  ]);
  if (this.isConnected && match) {
    const isConfirmed = match.confirmed;
    blocks.push(
      element(
        "div",
        { class: "match-banner", role: "status" },
        element("span", { class: "match-banner-info" }, isConfirmed ? icon("check") : null, element("span", { class: "match-banner-text" }, matchLabel(match))),
        button(isConfirmed ? "View in inventory" : "Compare", null, () => this.jumpToRemote(match.id), {
          class: "match-jump",
          key: "view-in-inventory",
          title: `View ${matchKindLabel(match.tag).toLowerCase()} in my inventory`,
        })
      )
    );
  }
  if (!isSticker) {
    blocks.push(element("div", { class: "upload-options" }, styleField(this), asset.isAnimated ? fpsField(this, asset) : null, details));
  } else {
    blocks.push(element("div", { class: "sticker-options" }, asset.isAnimated ? element("span", { class: "first-frame" }, "First frame only") : null, details));
  }
  const label = `Upload ${matchKindLabel(kind).toLowerCase()}`;
  const action = isFull
    ? button(`Free ${isSticker ? "a sticker" : "an emoji"} slot`, "layers", () => manageSlots(this, isSticker ? "sticker" : "emoji"), {
        class: "primary-button",
        disabled: this.isRemoteBusy,
        key: "manage-slots",
      })
    : button(this.working("upload", label), "upload", () => this.upload(asset, kind), {
        class: "primary-button",
        key: kind,
        disabled: !this.account || this.isRemoteBusy || this.isLocalBusy,
        title: this.isConnected ? `${label} to VRChat` : `Connect through ${this.clientName} to upload`,
      });
  controls.append(action);
  blocks.push(controls);
  return blocks;
}

export function upload(this: Workbench, asset: LocalAsset, kind: UploadKind): void {
  const account = this.account;
  if (!account) return;
  const options: UploadOptions = {
    assetId: asset.id,
    kind,
    revision: { sizeBytes: asset.sizeBytes, modifiedMs: asset.modifiedMs },
  };
  if (kind !== "sticker") {
    options.animationStyle = this.style;
    options.loopStyle = this.loop;
  }
  if (kind === "emojianimated") {
    const fpsOverride = parseFpsOverride(this.fpsOverride);
    if (fpsOverride !== null) options.fpsOverride = fpsOverride;
  }
  void this.operate("upload", "Uploading…", async () => {
    await api.upload(account, options);
    const label = kind === "sticker" ? "sticker" : kind === "emojianimated" ? "animated emoji" : "emoji";
    this.toast(`Uploaded ${label} to VRChat`);
    await this.loadState();
    await Promise.all([this.loadRemote(), this.loadLocal()]);
  }).catch(() => logFailure("Background workbench-preview operation failed"));
}
