import { dateText, nonEmpty, numberText } from "./format";
import { logFailure, api, type LocalAsset, type UploadKind, type UploadOptions } from "./api";
import { button, byId, element, icon, setContents, type Icon } from "./dom";
import { animationStyles, formatExt, formatRemoteMatches, formatSize, remoteKindLabel } from "./library";
import { type PreviewItem } from "./playback";
import type { Workbench } from "./workbench";
import { backdrops, replaceMedia, errorText, labelStyle } from "./workbench-shared";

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

function shortcutHint(keys: readonly string[], label: string): HTMLElement {
  return element(
    "span",
    { class: "shortcut-hint" },
    keys.map((key) => element("kbd", {}, key)),
    element("span", {}, label)
  );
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
          pressed: value === this.prefs.backdrop,
          title: `${label} preview background`,
          key: value,
        }
      )
    )
  );
}

export function select(this: Workbench, item: PreviewItem | null): void {
  const previous = this.selected;
  if (item && item.source !== "drop" && previous && previous.source !== "drop" && previous.source === item.source && previous.asset === item.asset) return;
  this.selected = item;
  this.style =
    item?.source === "local" && item.asset.animationStyle && animationStyles.includes(item.asset.animationStyle.toLowerCase())
      ? item.asset.animationStyle.toLowerCase()
      : "stop";
  this.loop = item && item.source !== "drop" && item.asset.loopStyle?.toLowerCase() === "pingpong" ? "pingpong" : "linear";
  this.fpsOverride = "";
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
    const name = item.source === "drop" ? item.name : item.asset.name;
    title.textContent = name;
    title.title = name;
    sourceLabel.textContent = item.source === "local" ? "Local" : item.source === "remote" ? "VRChat" : "Dropped";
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
    void replaceMedia.show(item).catch(() => logFailure("Background workbench-preview operation failed"));
  } else {
    title.textContent = "Preview";
    title.title = "";
    sourceLabel.textContent = "";
    sourceLabel.hidden = true;
    actions.replaceChildren();
    replaceMedia.clear();
    byId("preview").append(
      element(
        "div",
        { class: "stage-empty" },
        element("p", { class: "stage-empty-title" }, "No file selected"),
        element("p", { class: "stage-empty-hint" }, "Select a file or drop images here.")
      )
    );
  }
  this.renderInspector();
}

export function renderInspector(this: Workbench): void {
  const node = byId("inspector");
  const item = this.selected;
  node.hidden = false;
  if (!item) {
    setContents(
      node,
      element(
        "div",
        { class: "inspector-idle" },
        shortcutHint(["Ctrl+F"], "Search"),
        shortcutHint(["←", "→"], "Browse"),
        button("Choose folder", "open", () => this.browse(), {
          disabled: this.isLocalBusy,
          key: "idle-browse",
        })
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
    setContents(
      node,
      metaSummary([
        { text: remoteKindLabel(asset) },
        { text: nonEmpty(asset.status) ?? "Available" },
        validDate ? { text: dateText(validDate), title: dateText(validDate, true) } : null,
        isAnimated ? { text: `${numberText(frameCount)} frames` } : null,
        isAnimated ? { text: `${numberText(asset.fps ?? 15)}\u00a0fps` } : null,
        asset.animationStyle ? { text: `Effect: ${labelStyle(asset.animationStyle)}` } : null,
        isAnimated && asset.loopStyle ? { text: `Loop: ${asset.loopStyle.toLowerCase() === "pingpong" ? "Ping-pong" : "Linear"}` } : null,
      ]),
      element(
        "div",
        { class: "action-dock action-dock-single" },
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
        { class: "action-dock action-dock-single" },
        button("Browse…", "open", () => this.browse(), {
          disabled: this.isLocalBusy,
          key: "drop-browse",
        }),
        element("span", { class: "dock-note" }, "Open its folder to upload this file.")
      )
    );
  }
}

export function localInspector(this: Workbench, asset: LocalAsset): HTMLElement[] {
  const isAnimated = asset.isAnimated || asset.isGif || asset.isSpriteSheet;
  const counts = this.counts;
  const isStickerFull = counts.stickers >= counts.stickersMax;
  const isEmojiFull = counts.emojis >= counts.emojisMax;
  const ext = formatExt(asset.ext);
  const relativeDir = nonEmpty(asset.relativeDir);
  const details = metaSummary([
    asset.width && asset.height ? { text: `${numberText(asset.width)}\u00a0×\u00a0${numberText(asset.height)}` } : null,
    ext ? { text: ext } : null,
    { text: formatSize(asset.sizeBytes, asset.sizeText) },
    relativeDir ? { text: relativeDir, title: asset.path, isPath: true } : null,
    isAnimated && asset.frames ? { text: `${numberText(asset.frames)} frames` } : null,
    isAnimated && asset.frames && asset.fps ? { text: `${numberText(asset.fps)}\u00a0fps` } : null,
  ]);
  const firstMatch = asset.remoteMatches[0];
  const matchBanner = firstMatch
    ? element(
        "div",
        { class: "match-banner", role: "status" },
        element(
          "span",
          { class: "match-banner-info" },
          icon("check"),
          element("span", { class: "match-banner-text" }, `Already on VRChat (${formatRemoteMatches(asset.remoteMatches)})`)
        ),
        button("View in inventory", null, () => this.jumpToRemote(firstMatch.id), {
          class: "match-jump",
          key: "view-in-inventory",
        })
      )
    : null;
  const styles = element(
    "select",
    {
      id: "animation-style",
      "data-key": "animation-style",
      disabled: this.isUploading,
    },
    animationStyles.map((style) => element("option", { value: style, selected: this.style === style }, labelStyle(style)))
  );
  styles.value = this.style;
  styles.addEventListener("change", () => {
    this.style = styles.value;
  });
  const blocks: HTMLElement[] = [details];
  if (matchBanner) blocks.push(matchBanner);
  if (isAnimated) {
    const loops = element(
      "select",
      {
        id: "loop-style",
        "data-key": "loop-style",
        disabled: this.isUploading,
      },
      element("option", { value: "linear", selected: this.loop === "linear" }, "Linear"),
      element("option", { value: "pingpong", selected: this.loop === "pingpong" }, "Ping-pong")
    );
    loops.value = this.loop;
    loops.addEventListener("change", () => {
      this.loop = loops.value === "pingpong" ? "pingpong" : "linear";
      replaceMedia.setLoop(this.loop);
    });
    const fpsInput = element("input", {
      id: "fps-override",
      type: "number",
      class: "fps-input",
      min: "1",
      max: "64",
      step: "1",
      placeholder: "Auto",
      value: this.fpsOverride,
      "data-key": "fps-override",
      title: "Override upload frame rate (1-64 fps, blank for Auto)",
      disabled: this.isUploading,
    });
    fpsInput.value = this.fpsOverride;
    fpsInput.addEventListener("input", () => {
      this.fpsOverride = fpsInput.value.trim();
      replaceMedia.setFpsOverride(parseFpsOverride(this.fpsOverride));
    });
    fpsInput.addEventListener("blur", () => {
      const raw = fpsInput.value.trim();
      if (!raw) {
        this.fpsOverride = "";
        replaceMedia.setFpsOverride(null);
        return;
      }
      const parsed = Math.round(Number(raw));
      const clamped = !Number.isFinite(parsed) || parsed < 1 ? 1 : Math.min(64, parsed);
      this.fpsOverride = String(clamped);
      fpsInput.value = this.fpsOverride;
      replaceMedia.setFpsOverride(clamped);
    });
    const primary: UploadKind = isEmojiFull && !isStickerFull ? "sticker" : "emojianimated";
    const choices: readonly [UploadKind, string, Icon, boolean, string, string][] = [
      ["emojianimated", "Upload animated", "film", isEmojiFull, "Emoji slots are full.", "Upload animated emoji"],
      ["sticker", "Upload sticker", "sticker", isStickerFull, "Sticker slots are full.", "Upload first frame as static sticker"],
    ];
    blocks.push(
      element(
        "div",
        { class: "upload-options upload-options-animated" },
        element("label", { class: "inline-field", for: "animation-style" }, element("span", { class: "inline-field-label" }, "Emoji effect"), styles),
        element("label", { class: "inline-field", for: "loop-style" }, element("span", { class: "inline-field-label" }, "Loop"), loops),
        element("label", { class: "inline-field", for: "fps-override" }, element("span", { class: "inline-field-label" }, "FPS"), fpsInput)
      ),
      element(
        "div",
        { class: "action-dock" },
        choices.map(([kind, label, glyph, isUnavailable, reason, tooltip]) =>
          button(label, glyph, () => this.upload(asset, kind), {
            class: kind === primary ? "primary-button" : "",
            disabled: this.isRemoteBusy || !this.isConnected || isUnavailable,
            title: !this.isConnected ? "Connect to VRChat to upload" : isUnavailable ? reason : tooltip,
            key: kind,
          })
        )
      )
    );
  } else {
    styles.className = "effect-select";
    const primary: UploadKind = this.rootKind === "stickers" || (isEmojiFull && !isStickerFull) ? "sticker" : "emoji";
    const stickerButton = button("Upload sticker", "sticker", () => this.upload(asset, "sticker"), {
      class: primary === "sticker" ? "primary-button" : "",
      disabled: this.isRemoteBusy || !this.isConnected || isStickerFull,
      title: !this.isConnected ? "Connect to VRChat to upload" : isStickerFull ? "Sticker slots are full." : "Upload sticker",
      key: "sticker",
    });
    const emojiButton = button("Upload emoji", "emoji", () => this.upload(asset, "emoji"), {
      class: primary === "emoji" ? "primary-button" : "",
      disabled: this.isRemoteBusy || !this.isConnected || isEmojiFull,
      title: !this.isConnected ? "Connect to VRChat to upload" : isEmojiFull ? "Emoji slots are full." : "Upload emoji",
      key: "emoji",
    });
    blocks.push(
      element(
        "div",
        { class: "upload-row-still" },
        stickerButton,
        element(
          "div",
          { class: "emoji-upload-group" },
          element("label", { class: "inline-select-label", for: "animation-style" }, "Emoji effect"),
          styles,
          emojiButton
        )
      )
    );
  }
  const blockedNote = !this.isConnected
    ? "Connect to VRChat to upload."
    : isStickerFull && isEmojiFull
      ? `Slots full (${counts.stickers}/${counts.stickersMax}). Remove one to upload.`
      : isStickerFull
        ? `Sticker slots full (${counts.stickers}/${counts.stickersMax}). Remove one to upload.`
        : isEmojiFull
          ? `Emoji slots full (${counts.emojis}/${counts.emojisMax}). Remove one to upload.`
          : "";
  const statusNote = this.visibleOps.has("upload")
    ? element("p", { class: "dock-note", role: "status" }, this.working("upload", "Uploading…"))
    : blockedNote
      ? element("p", { class: "dock-note" }, blockedNote)
      : null;
  if (statusNote) blocks.push(statusNote);
  return blocks;
}

export function upload(this: Workbench, asset: LocalAsset, kind: UploadKind): void {
  const options: UploadOptions =
    kind === "sticker"
      ? { assetId: asset.id, kind }
      : {
          assetId: asset.id,
          kind,
          animationStyle: this.style,
          loopStyle: this.loop,
        };
  if (kind === "emojianimated") {
    const fpsOverride = parseFpsOverride(this.fpsOverride);
    if (fpsOverride !== null) options.fpsOverride = fpsOverride;
  }
  void this.operate("upload", "Uploading…", async () => {
    await api.upload(options);
    const label = kind === "sticker" ? "sticker" : kind === "emojianimated" ? "animated emoji" : "emoji";
    this.toast(`Uploaded ${label} to VRChat`);
    await this.loadState();
    await Promise.all([this.loadRemote(), this.loadLocal()]);
  }).catch(() => logFailure("Background workbench-preview operation failed"));
}
