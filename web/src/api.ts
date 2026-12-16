import { nonEmpty } from "./format";
import { isBrowseResult, isImportResult, isLocalLibrary, isRecord, isRemoteInventory, isResult, isSpriteSheet, isState } from "./api-schema";
export type Companion = "vrcx" | "vrcxtra";
export type AnimationFilter = "all" | "animated" | "still";
export type RootKind = "emoji" | "stickers" | "prints" | "photos" | "custom";
export type UploadKind = "sticker" | "emoji" | "emojianimated";
export type LoopStyle = "linear" | "pingpong";
export type UpdateAction = "install" | "skip" | "later" | "check";

export type Counts = {
  stickers: number;
  stickersMax: number;
  emojis: number;
  emojisMax: number;
};

export type UpdateOffer = {
  version: string;
  tag: string;
  htmlUrl: string;
  isBeta: boolean;
};

export type State = {
  client: Companion;
  version: string;
  isInstalled: boolean;
  busy: boolean;
  busyMessage: string | null;
  localBusy: boolean;
  localBusyMessage: string | null;
  remoteBusy: boolean;
  remoteBusyMessage: string | null;
  updateBusy: boolean;
  updateBusyMessage: string | null;
  connected: boolean;
  authError: string | null;
  user: { id: string; displayName: string } | null;
  vrcxVersion: string | null;
  selectedRootKind: RootKind;
  localRoot: string | null;
  includeSubfolders: boolean;
  knownFolders: Record<Exclude<RootKind, "custom">, string | null>;
  settings: {
    localRoot: string | null;
    updateCheck: boolean;
    skippedUpdate: string | null;
  };
  counts: Counts;
  updateOffer: UpdateOffer | null;
};

export type RemoteMatch = {
  confirmed: boolean;
  id: string;
  tag: string;
  name: string;
};

export type Folder = {
  path: string;
  name: string;
  relativePath: string;
  directCount: number;
  totalCount: number;
  children: Folder[];
};

export type LocalAsset = {
  instance: { player: string | null; date: string | null; kind: "emoji" | "sticker" | "print" } | null;
  id: string;
  name: string;
  path: string;
  relativeDir: string;
  bucket: string;
  ext: string;
  sizeBytes: number;
  sizeText: string;
  modifiedMs: number;
  width: number | null;
  height: number | null;
  isAnimated: boolean;
  isGif: boolean;
  isSpriteSheet: boolean;
  frames: number | null;
  fps: number | null;
  animationStyle: string | null;
  loopStyle: string | null;
  thumbUrl: string;
  previewUrl: string;
  spriteSheetUrl: string | null;
  remoteMatches: RemoteMatch[];
};

export type PageRequest = { limit: number; anchor?: string; before?: string; after?: string; selectedId?: string };

export type LocalLibrary = {
  matchedCount: number;
  start: number;
  previousCursor: string | null;
  nextCursor: string | null;
  root: string | null;
  totalCount: number;
  folders: Folder[];
  assets: LocalAsset[];
};

export type SpriteSheet = {
  frames: number;
  fps: number;
  cols: number;
  rows: number;
  width: number;
  height: number;
  imageUrl: string;
};

export type RemoteItem = {
  id: string;
  name: string;
  tag: string;
  createdAt: string | null;
  status: string | null;
  frames: number | null;
  fps: number | null;
  animationStyle: string | null;
  loopStyle: string | null;
  thumbUrl: string;
  previewUrl: string;
};

export type Account = { client: Companion; userId: string };

export type RemoteInventory = {
  client: Companion;
  userId: string | null;
  connected: boolean;
  authError: string | null;
  stickersCount: number;
  stickersMax: number;
  emojisCount: number;
  emojisMax: number;
  items: RemoteItem[];
};

export type UploadOptions = {
  assetId: string;
  revision: Pick<LocalAsset, "sizeBytes" | "modifiedMs">;
  kind: UploadKind;
  animationStyle?: string;
  loopStyle?: LoopStyle;
  fpsOverride?: number;
};

const loggedFailures = new Set<string>();

export function logFailure(operation: string, status?: number): void {
  const key = status === undefined ? operation : `${operation} (${status})`;
  if (loggedFailures.size >= 24 || loggedFailures.has(key)) return;
  loggedFailures.add(key);
  console.warn(`VRCInventoryManager: ${key}`);
}

async function request<Value>(
  path: string,
  validate: (value: unknown) => value is Value,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal
): Promise<Value> {
  const operation = `${method} ${path.split("?")[0]?.replace(/(\/spritesheet|\/remote)\/[^/]+$/, "$1/:id")}`;
  const options: RequestInit = {
    method,
    signal: AbortSignal.timeout(method === "GET" ? 30_000 : path === "/api/local/browse" || path === "/api/local/open-image" ? 3_600_000 : 300_000),
    headers: { Accept: "application/json" },
  };
  if (signal && options.signal) options.signal = AbortSignal.any([signal, options.signal]);
  if (body !== undefined) {
    options.headers = {
      Accept: "application/json",
      "Content-Type": "application/json",
    };
    options.body = JSON.stringify(body);
  }
  let response: Response;
  try {
    response = await fetch(path, options);
  } catch (cause) {
    if (signal?.aborted) throw cause;
    logFailure(`${operation} did not connect`);
    throw new Error("Can’t reach the app. Try refreshing.", { cause });
  }
  const responseText = await response.text();
  let data: unknown;
  try {
    data = responseText ? JSON.parse(responseText) : {};
  } catch (cause) {
    logFailure(`${operation} returned invalid JSON`, response.status);
    throw new Error("The app sent an unreadable response. Try refreshing.", {
      cause,
    });
  }
  if (!response.ok || (isRecord(data) && data["ok"] === false)) {
    logFailure(`${operation} failed`, response.status);
    const message = isRecord(data) ? (data["message"] ?? data["error"]) : undefined;
    throw new Error(typeof message === "string" && message ? message : `Request failed (${response.status}).`);
  }
  if (!validate(data)) {
    logFailure(`${operation} returned invalid data`, response.status);
    throw new Error("The app sent an unreadable response. Try refreshing.");
  }
  return data;
}

export const api = {
  state: () => request("/api/state", isState),
  library: (folder: string, query: string, shouldIncludeSubfolders: boolean, animation: AnimationFilter, page: PageRequest) => {
    const params = new URLSearchParams({
      folder,
      query,
      includeSubfolders: String(shouldIncludeSubfolders),
    });
    if (animation !== "all") params.set("animation", animation);
    for (const [key, value] of Object.entries(page)) {
      params.set(key, String(value));
    }
    return request(`/api/local/assets?${params}`, isLocalLibrary);
  },
  spriteSheet: (id: string, url: string | null, signal: AbortSignal) =>
    request(nonEmpty(url) ?? `/api/local/spritesheet/${encodeURIComponent(id)}`, isSpriteSheet, "GET", undefined, signal),
  selectRoot: (kind: RootKind, shouldIncludeSubfolders: boolean, path?: string) =>
    request("/api/local/select-root", isResult, "POST", {
      kind,
      path,
      includeSubfolders: shouldIncludeSubfolders,
    }),
  browse: () => request("/api/local/browse", isBrowseResult, "POST", {}),
  importPaths: (paths?: string[]) =>
    paths ? request("/api/local/import-paths", isImportResult, "POST", { paths }) : request("/api/local/open-image", isImportResult, "POST", {}),
  refreshLocal: () => request("/api/local/refresh", isResult, "POST", {}),
  inventory: () => request("/api/remote/items", isRemoteInventory),
  selectClient: (client: Companion) => request("/api/remote/client", isState, "POST", { client }),
  reconnect: () => request("/api/remote/reconnect", isResult, "POST", {}),
  refreshRemote: () => request("/api/remote/refresh", isResult, "POST", {}),
  upload: (account: Account, options: UploadOptions) => request("/api/upload", isResult, "POST", { ...options, account }),
  deleteRemote: (account: Account, id: string) => request(`/api/remote/${encodeURIComponent(id)}`, isResult, "DELETE", account),
  settings: (settings: { includeSubfolders?: boolean; updateCheck?: boolean; skippedUpdate?: string | null }) =>
    request("/api/settings", isState, "POST", settings),
  update: (action: UpdateAction) => request("/api/update/action", isResult, "POST", { action }),
  openExternal: (target: { url?: string; revealPath?: string }) => request("/api/system/open-external", isResult, "POST", target),
};
