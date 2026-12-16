import { nonEmpty, dateText, decimalText, numberText } from "./format";
import type { Companion, Folder, LocalAsset, RemoteItem, RemoteMatch, RootKind } from "./api";
import { button, element, icon, thumbnail } from "./dom";

export const sources: readonly [RootKind, string][] = [
  ["emoji", "Emojis"],
  ["stickers", "Stickers"],
  ["prints", "Prints"],
  ["photos", "Photos"],
  ["custom", "Custom"],
];

export const animationStyles = [
  "aura",
  "bats",
  "bees",
  "bounce",
  "cloud",
  "confetti",
  "crying",
  "dislike",
  "fire",
  "idea",
  "lasers",
  "like",
  "magnet",
  "mistletoe",
  "money",
  "noise",
  "orbit",
  "pizza",
  "rain",
  "rotate",
  "shake",
  "snow",
  "snowball",
  "spin",
  "splash",
  "stop",
  "zzz",
];

export type RemoteFilter = "all" | "stickers" | "emojis";

export const remoteFilters: readonly [RemoteFilter, string][] = [
  ["all", "All"],
  ["emojis", "Emojis"],
  ["stickers", "Stickers"],
];

export const itemCount = (count: number, singular: string, plural = `${singular}s`) => `${numberText(count)} ${count === 1 ? singular : plural}`;
export const formatExt = (ext: string) => ext.replace(/^\./, "").toUpperCase();
export const formatSize = (size: number, given?: string) => {
  if (given) return given.replace(/\s+(?=[a-z]+$)/i, "\u00a0");
  const unit = size >= 1024 ** 2 ? "MB" : size >= 1024 ? "KB" : "B";
  const amount = size / (unit === "MB" ? 1024 ** 2 : unit === "KB" ? 1024 : 1);
  return `${decimalText(amount)}\u00a0${unit}`;
};

export function matchKindLabel(tag: string): string {
  const lower = tag.toLowerCase();
  if (lower === "sticker") return "Sticker";
  if (lower === "emojianimated") return "Animated emoji";
  return "Emoji";
}

export function matchLabel(match: RemoteMatch): string {
  return match.confirmed ? "In your inventory" : "Similar image in your inventory";
}

export function companionLabel(client: Companion): string {
  return client === "vrcxtra" ? "VRCXtra" : "VRCX";
}

export function remoteKind(item: RemoteItem): "sticker" | "emoji" | "animated" {
  if (item.tag.toLowerCase() === "sticker") return "sticker";
  return item.tag.toLowerCase() === "emojianimated" || (item.frames ?? 0) > 1 ? "animated" : "emoji";
}

export function remoteKindLabel(item: RemoteItem): string {
  const kind = remoteKind(item);
  return kind === "sticker" ? "Sticker" : kind === "animated" ? "Animated emoji" : "Emoji";
}

export function normalizedPath(path: string): string {
  return path
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase();
}

export function findFolder(folders: Folder[], relativePath: string): Folder | undefined {
  for (const folder of folders) {
    if (normalizedPath(folder.relativePath) === normalizedPath(relativePath)) return folder;
    const match = findFolder(folder.children, relativePath);
    if (match) return match;
  }
  return undefined;
}

export function pathText(path: string, limit = 56): string {
  if (path.length <= limit) return path;
  const tail = path.split(/[\\/]/).at(-1) ?? path;
  const head = path.slice(0, Math.min(16, Math.max(3, limit - tail.length - 4)));
  return `${head}…${tail.slice(-(limit - head.length - 1))}`;
}

export function labelStyle(value: string): string {
  return value === "zzz" ? "ZZZ" : value.charAt(0).toUpperCase() + value.slice(1);
}

function imageName(file: string): string {
  const stem = file.replace(/\.(png|gif|jpe?g|bmp|tiff?)$/i, "");
  return stem.replace(/_[a-z]+animationStyle(?:_\d+frames_\d+fps_(?:linear|pingpong)loopStyle)?$/i, "") || stem || file;
}

export function sameRevision(left: LocalAsset, right: LocalAsset): boolean {
  return left.id === right.id && left.modifiedMs === right.modifiedMs && left.sizeBytes === right.sizeBytes;
}

export function localName(asset: LocalAsset): string {
  return asset.instance ? (asset.instance.player ?? asset.instance.date ?? savedKind(asset)) : imageName(asset.name);
}

export function savedKind(asset: LocalAsset): string {
  if (asset.instance?.kind === "print") return "Print";
  if (asset.instance?.kind === "sticker") return "Sticker";
  if (asset.isAnimated) return asset.isGif ? "GIF" : "Animated emoji";
  return asset.instance ? "Emoji" : formatExt(asset.ext);
}

export function remoteName(item: RemoteItem): string {
  const name = imageName(item.name.trim());
  return !name || /^(?:blob|image|emoji(?:animated)?|sticker|file|upload|untitled|(?:file|inv|usr)_.+|[0-9a-f-]{32,})$/i.test(name)
    ? remoteKindLabel(item)
    : name;
}

export function remoteStatus(item: RemoteItem): string | null {
  const status = item.status?.trim();
  if (!status || /^(available|complete|completed|ready|synced)$/i.test(status)) return item.previewUrl ? null : "No preview";
  return /^(waiting|processing|pending|queued)$/i.test(status) ? "Processing" : labelStyle(status);
}

function animationBadge(isGif: boolean): HTMLElement {
  return element("span", { class: "animation-badge", role: "img", "aria-label": isGif ? "GIF" : "Animated emoji" }, icon("film"), isGif ? "GIF" : null);
}

export function localCard(asset: LocalAsset, isSelected: boolean, action: () => void): HTMLElement {
  const match = asset.remoteMatches[0];
  const label = match ? matchLabel(match) : "";
  const name = localName(asset);
  const details = [
    savedKind(asset),
    asset.frames ? `${asset.frames} frames` : "",
    asset.fps ? `${asset.fps} fps` : "",
    formatSize(asset.sizeBytes, asset.sizeText),
  ]
    .filter(Boolean)
    .join(" · ");
  const tile = element(
    "div",
    {
      role: "listitem",
      tabindex: "0",
      class: "asset-tile",
      title: [asset.name, details, label].filter(Boolean).join("\n"),
      "aria-label": [name, savedKind(asset), label].filter(Boolean).join(", "),
      "aria-current": isSelected ? "true" : undefined,
      "data-key": `local:${asset.id}`,
    },
    thumbnail(asset.thumbUrl, "asset-thumbnail"),
    match?.confirmed ? element("span", { class: "uploaded-badge", role: "img", "aria-label": label, title: label }, icon("check")) : null,
    asset.isAnimated ? animationBadge(asset.isGif) : null,
    element("span", { class: "asset-name truncate" }, name)
  );
  tile.addEventListener("click", action);
  tile.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      action();
    }
  });
  return tile;
}

export function remoteCard(item: RemoteItem, isSelected: boolean, isRemoteBusy: boolean, inspect: () => void, remove: () => void): HTMLElement {
  const date = item.createdAt ? new Date(item.createdAt) : null;
  const validDate = date && Number.isFinite(date.getTime()) ? date : null;
  const kind = remoteKind(item);
  const status = remoteStatus(item);
  const image = thumbnail(item.thumbUrl || item.previewUrl, "remote-thumbnail");
  const deleteButton = button(
    `Delete ${remoteName(item)} from VRChat`,
    "trash",
    (event) => {
      event.stopPropagation();
      remove();
    },
    {
      iconOnly: true,
      class: "ghost-button remote-delete",
      title: "Delete from VRChat",
      disabled: isRemoteBusy,
      key: `delete:${item.id}`,
    }
  );
  const name = remoteName(item);
  const styleText = nonEmpty(item.animationStyle);
  const caption =
    name !== remoteKindLabel(item)
      ? name
      : kind !== "sticker" && styleText && styleText.toLowerCase() !== "stop"
        ? labelStyle(styleText)
        : validDate
          ? dateText(validDate)
          : name;
  const tooltipParts = [
    name,
    name === remoteKindLabel(item) ? null : remoteKindLabel(item),
    styleText ? `Animation style · ${labelStyle(styleText)}` : null,
    kind === "animated" && item.frames
      ? `${numberText(item.frames)} frames, ${numberText(item.fps ?? 15)} fps${
          item.loopStyle ? ` (${item.loopStyle.toLowerCase() === "pingpong" ? "Ping-pong" : "Linear"})` : ""
        }`
      : null,
    validDate ? `Uploaded ${dateText(validDate, true)}` : null,
    status,
  ].filter((part): part is string => part !== null);
  const tile = element(
    "div",
    {
      role: "listitem",
      tabindex: "0",
      class: "remote-tile",
      title: tooltipParts.join("\n"),
      "aria-label": tooltipParts.join(", "),
      "aria-current": isSelected ? "true" : undefined,
      "data-key": `remote:${item.id}`,
    },
    image,
    kind === "animated" ? animationBadge(false) : null,
    element(
      "div",
      { class: "remote-tile-footer" },
      element(
        "span",
        { class: "remote-tile-label" },
        icon(kind === "sticker" ? "sticker" : "emoji"),
        element("span", { class: "remote-tag truncate" }, caption),
        status ? element("span", { class: "remote-pending-dot", role: "img", "aria-label": status, title: status }) : null
      ),
      deleteButton
    )
  );
  tile.addEventListener("click", (event) => {
    if (event.target instanceof Node && deleteButton.contains(event.target)) return;
    inspect();
  });
  tile.addEventListener("keydown", (event) => {
    if (event.target !== tile) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      inspect();
    }
  });
  return tile;
}
