import {
  logFailure,
  type Account,
  type AnimationFilter,
  type Companion,
  type Counts,
  type LocalLibrary,
  type LoopStyle,
  type RemoteInventory,
  type RemoteItem,
  type RootKind,
  type State,
  type UpdateOffer,
} from "./api";
import { button, byId, element, icon } from "./dom";
import { companionLabel, remoteKind } from "./library";
import { isCompanion } from "./api-schema";
import * as pages from "./workbench-pages";
import { type PreviewItem } from "./playback";
import * as session from "./workbench-session";
import * as library from "./workbench-library";
import * as preview from "./workbench-preview";
import * as dialogs from "./workbench-dialogs";
import * as input from "./workbench-input";
import { type Operation, defaultCounts, rootSearch, settingsDialog, deleteDialog, updateDialog, replaceMedia, loadPreferences } from "./workbench-shared";

export class Workbench {
  readonly prefs = loadPreferences();
  readonly activeOps = new Map<Operation, string>();
  readonly visibleOps = new Set<Operation>();
  readonly opTimers = new Map<Operation, number>();
  readonly reconnectButton = button("Reconnect", "link", () => this.reconnect(), {
    key: "reconnect",
  });
  state: State | null = null;
  library: LocalLibrary | null = null;
  inventory: RemoteInventory | null = null;
  selected: PreviewItem | null = null;
  rootKind: RootKind = "emoji";
  folder = "";
  query = new URLSearchParams(location.hash.slice(1)).get("search")?.slice(0, 160) ?? "";
  shouldIncludeSubfolders = true;
  animation: AnimationFilter = "all";
  paging: Promise<void> | null = null;
  localLoad: Promise<void> | null = null;
  isLoadingLocal = false;
  target: "sticker" | "emoji" = "emoji";
  savedSelection: preview.SavedSelection | null = null;
  style = "stop";
  loop: LoopStyle = "linear";
  fpsOverride = "";
  localError = "";
  remoteError = "";
  searchTimer: number | null = null;
  localRequest = 0;
  isFirstLibrary = true;
  remoteRequest = 0;
  remoteGeneration = 0;
  stateRequest = 0;
  operationError = "";
  settingsNotice = "";
  updateProgress: number | null = null;
  dropDepth = 0;
  isDropExpected = false;
  dropSequence = 0;
  pendingDelete: RemoteItem | null = null;
  currentOffer: UpdateOffer | null = null;
  seenOffer = "";
  isStreamOpen = false;
  eventTimer: number | null = null;
  readonly receivedEvents = new Set<string>();

  private start = session.start;
  persist = session.persist;
  loadState = session.loadState;
  loadLocal = pages.loadLocal;
  loadMoreLocal = pages.loadMoreLocal;
  navigateLocal = pages.navigateLocal;
  selectClient = session.selectClient;
  loadRemote = session.loadRemote;
  listen = session.listen;
  queueEvent = session.queueEvent;
  syncEvent = session.syncEvent;
  operate = session.operate;
  working = session.working;
  refreshControls = session.refreshControls;
  renderChrome = session.renderChrome;
  renderProgress = session.renderProgress;

  renderLocalTools = library.renderLocalTools;
  renderRemoteTools = library.renderRemoteTools;
  renderLocal = library.renderLocal;
  renderFolders = library.renderFolders;
  renderLocalCollection = library.renderLocalCollection;
  renderRemote = library.renderRemote;
  loading = library.loading;
  changeRoot = library.changeRoot;
  browse = library.browse;
  refreshLocal = library.refreshLocal;
  refreshRemote = library.refreshRemote;
  reconnect = library.reconnect;
  chooseFolder = library.chooseFolder;
  filterAnimation = library.filterAnimation;
  private debounceSearch = library.debounceSearch;
  applySearch = library.applySearch;
  clearSearch = library.clearSearch;

  renderBackdrop = preview.renderBackdrop;
  select = preview.select;
  jumpToRemote = preview.jumpToRemote;
  restoreSaved = preview.restoreSaved;
  renderStage = preview.renderStage;
  renderInspector = preview.renderInspector;
  localInspector = preview.localInspector;
  upload = preview.upload;

  private openSettings = dialogs.openSettings;
  showDialog = dialogs.showDialog;
  dialogHeading = dialogs.dialogHeading;
  renderSettings = dialogs.renderSettings;
  checkForUpdate = dialogs.checkForUpdate;
  clearSkippedUpdate = dialogs.clearSkippedUpdate;
  openDelete = dialogs.openDelete;
  renderDelete = dialogs.renderDelete;
  offerUpdate = dialogs.offerUpdate;
  renderUpdate = dialogs.renderUpdate;
  updateAction = dialogs.updateAction;
  dialogStatus = dialogs.dialogStatus;
  toast = dialogs.toast;

  private handleKeys = input.handleKeys;
  focusItem = input.focusItem;
  private mountDrop = input.mountDrop;
  importPaths = input.importPaths;
  inspectDrop = input.inspectDrop;

  constructor() {
    rootSearch.value = this.query;
    byId("studio-actions").append(
      this.reconnectButton,
      button("Settings", "settings", () => this.openSettings(), {
        iconOnly: true,
        key: "settings",
      })
    );
    byId("search-icon").append(icon("search"));
    byId("drop-zone").append(element("div", { class: "drop-target" }, icon("upload"), element("span", {}, "Drop images to open")));
    byId("clear-search").append(
      button("Clear search", "close", () => this.clearSearch(), {
        iconOnly: true,
        class: "search-clear",
      })
    );
    replaceMedia.setLoopListener((nextLoop) => {
      this.loop = nextLoop;
    });
    const client = byId("client", HTMLSelectElement);
    client.addEventListener("change", () => {
      if (isCompanion(client.value)) this.selectClient(client.value);
    });
    const filter = byId("animation-filter", HTMLSelectElement);
    filter.addEventListener("change", () => {
      this.filterAnimation(filter.value === "animated" || filter.value === "still" ? filter.value : "all");
    });
    const folder = byId("folder", HTMLSelectElement);
    folder.addEventListener("change", () => this.chooseFolder(folder.value));
    const localScroll = byId("local-scroll");
    let previousScroll = 0;
    localScroll.addEventListener("scroll", () => {
      const top = localScroll.scrollTop;
      if (top > previousScroll && localScroll.scrollHeight - top - localScroll.clientHeight < 360)
        void this.loadMoreLocal("after").catch(() => logFailure("Couldn’t load more images"));
      if (top < previousScroll && top < 360) void this.loadMoreLocal("before").catch(() => logFailure("Couldn’t load more images"));
      previousScroll = top;
    });
    rootSearch.addEventListener("input", () => this.debounceSearch());
    document.addEventListener("keydown", (event) => this.handleKeys(event));
    [settingsDialog, deleteDialog, updateDialog].forEach((dialog) => {
      dialog.addEventListener("close", () => {
        if (dialog === settingsDialog) this.settingsNotice = "";
        if (dialog === deleteDialog) this.pendingDelete = null;
        if (dialog === updateDialog) this.currentOffer = null;
        this.operationError = "";
        dialogs.syncModalState();
        this.offerUpdate();
      });
      dialog.addEventListener("cancel", (event) => {
        if ((dialog === deleteDialog && this.isDeleting) || (dialog === updateDialog && this.isUpdateBusy)) event.preventDefault();
      });
    });
    this.mountDrop();
    this.renderBackdrop();
    this.renderStage();
    this.renderLocal();
    this.renderRemote();
    this.renderChrome();
    void this.start().catch(() => logFailure("Background workbench operation failed"));
  }

  get client(): Companion {
    return this.state?.client ?? this.inventory?.client ?? "vrcx";
  }

  get clientName(): string {
    return companionLabel(this.client);
  }

  get account(): Account | null {
    const userId = this.state?.user?.id;
    return userId && this.inventory?.client === this.client && this.inventory.userId === userId ? { client: this.client, userId } : null;
  }

  get isConnected(): boolean {
    return this.state?.connected ?? this.inventory?.connected ?? false;
  }

  get isLocalBusy(): boolean {
    return this.activeOps.has("client") || this.activeOps.has("local") || this.activeOps.has("browse") || this.state?.localBusy === true;
  }

  get isRemoteBusy(): boolean {
    return (
      this.activeOps.has("client") ||
      this.activeOps.has("remote") ||
      this.activeOps.has("upload") ||
      this.activeOps.has("delete") ||
      this.activeOps.has("reconnect") ||
      this.state?.remoteBusy === true
    );
  }

  get isUploading(): boolean {
    return this.activeOps.has("upload");
  }

  get isDeleting(): boolean {
    return this.activeOps.has("delete");
  }

  get isUpdateBusy(): boolean {
    return this.activeOps.has("update") || this.state?.updateBusy === true;
  }

  get isSettingsBusy(): boolean {
    return this.activeOps.has("settings");
  }

  get hasAnyBusy(): boolean {
    return this.isLocalBusy || this.isRemoteBusy || this.isUpdateBusy || this.isSettingsBusy || this.state?.busy === true;
  }

  get counts(): Counts {
    if (this.inventory?.connected === this.isConnected) {
      return {
        stickers: this.inventory.stickersCount,
        stickersMax: this.inventory.stickersMax,
        emojis: this.inventory.emojisCount,
        emojisMax: this.inventory.emojisMax,
      };
    }
    return this.state?.counts ?? defaultCounts;
  }

  get filteredRemote(): RemoteItem[] {
    const items = this.inventory?.items ?? [];
    if (this.prefs.remote === "all") return items;
    const isStickers = this.prefs.remote === "stickers";
    return items.filter((item) => (remoteKind(item) === "sticker") === isStickers);
  }

  get selectedId(): string | null {
    return this.selected && this.selected.source !== "drop" ? this.selected.asset.id : null;
  }
}
