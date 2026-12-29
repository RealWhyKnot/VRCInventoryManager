import { nonEmpty } from "./format";
import { logFailure, api, type RemoteItem, type UpdateAction } from "./api";
import { button, byId, element, icon, setContents, thumbnail } from "./dom";
import { pathText, remoteKindLabel, remoteName } from "./library";
import type { Workbench } from "./workbench";
import { type Operation, settingsDialog, deleteDialog, updateDialog, errorText, detail } from "./workbench-shared";

export function closeDialog(dialog: HTMLDialogElement): void {
  if (dialog.open) dialog.close();
}

export function openSettings(this: Workbench): void {
  this.operationError = "";
  this.settingsNotice = "";
  this.renderSettings();
  this.showDialog(settingsDialog);
}

export function syncModalState(): void {
  const isOpen = settingsDialog.open || deleteDialog.open || updateDialog.open;
  for (const id of ["topbar", "workbench", "toasts"]) {
    const area = byId(id);
    if (isOpen) area.setAttribute("aria-disabled", "true");
    else area.removeAttribute("aria-disabled");
  }
}

export function showDialog(this: Workbench, dialog: HTMLDialogElement): void {
  byId("drop-zone").hidden = true;
  byId("workbench").removeAttribute("data-dropping");
  if (!dialog.open) dialog.showModal();
  syncModalState();
}

export function dialogHeading(this: Workbench, id: string, title: string, dialog: HTMLDialogElement): HTMLElement {
  return element(
    "div",
    { class: "dialog-head" },
    element("h2", { id }, title),
    button("Close", "close", () => closeDialog(dialog), {
      iconOnly: true,
      class: "ghost-button",
      key: "close-dialog",
      blocked: (dialog === updateDialog && this.isUpdateBusy) || (dialog === deleteDialog && this.isDeleting),
    })
  );
}

export function renderSettings(this: Workbench): void {
  const state = this.state;
  const isChecked = state?.settings.updateCheck ?? true;
  const update = element("input", {
    id: "update-check",
    type: "checkbox",
    role: "switch",
    checked: isChecked,
    "aria-disabled": this.isSettingsBusy ? "true" : undefined,
    "data-key": "update-check",
    autofocus: true,
  });
  update.checked = isChecked;
  update.addEventListener("click", (event) => {
    if (this.isSettingsBusy) event.preventDefault();
  });
  update.addEventListener("change", () => {
    const isNext = update.checked;
    void this.operate("settings", "Saving settings…", async () => {
      await api.settings({ updateCheck: isNext });
      await this.loadState();
    }).catch(() => logFailure("Background workbench-dialogs operation failed"));
  });
  const root = nonEmpty(state?.localRoot);
  const skipped = nonEmpty(state?.settings.skippedUpdate);
  const status = this.dialogStatus("settings", "update", "browse");
  const feedback = status.length ? status : this.settingsNotice ? [element("p", { class: "settings-note", role: "status" }, this.settingsNotice)] : [];
  setContents(
    settingsDialog,
    this.dialogHeading("settings-title", "Settings", settingsDialog),
    element(
      "div",
      { class: "dialog-body" },
      element(
        "div",
        { class: "settings-section" },
        element("span", { class: "settings-label" }, "Local folder"),
        element(
          "div",
          { class: "settings-folder-row" },
          element(
            "span",
            { class: "settings-path", title: root ?? "" },
            element("span", { class: "truncate" }, root ? pathText(root, 44) : "No folder selected")
          ),
          button(this.working("browse", "Browse…"), "open", () => this.browse(), {
            disabled: this.isLocalBusy,
            key: "settings-browse",
          }),
          button(
            "Open folder",
            "external",
            () => {
              if (!root) return;
              this.settingsNotice = "";
              void api.openExternal({ revealPath: root }).catch((error: unknown) => {
                this.operationError = errorText(error);
                this.renderSettings();
              });
            },
            {
              disabled: !root,
              key: "settings-open-folder",
            }
          )
        )
      ),
      element(
        "dl",
        { class: "settings-details" },
        detail(
          this.clientName,
          state?.vrcxVersion && state.vrcxVersion !== this.clientName ? state.vrcxVersion : this.isConnected ? "Connected" : "Not connected"
        ),
        detail("VRChat", this.isConnected ? (nonEmpty(state?.user?.displayName) ?? "Connected") : "Disconnected"),
        detail("App version", nonEmpty(state?.version) ?? "Unknown")
      ),
      element(
        "label",
        { class: "settings-preference switch-label", for: "update-check" },
        update,
        element("span", { class: "switch-track", "aria-hidden": "true" }, element("span", { class: "switch-knob" })),
        element("span", {}, "Check for updates on startup")
      ),
      skipped
        ? element(
            "div",
            { class: "skipped-row" },
            element("span", { class: "skipped-info" }, "Skipped version", element("span", { class: "version numeric" }, skipped)),
            button("Clear", null, () => this.clearSkippedUpdate(), {
              disabled: this.isSettingsBusy,
              key: "clear-skipped-update",
            })
          )
        : null,
      ...feedback
    ),
    element(
      "div",
      { class: "dialog-actions" },
      button(
        "Support",
        null,
        () => {
          this.settingsNotice = "";
          void api.openExternal({ url: "https://whyknot.dev/supporters" }).catch((error: unknown) => {
            this.operationError = errorText(error);
            this.renderSettings();
          });
        },
        {
          class: "ghost-button settings-support",
          title: "After you support me on Patreon, you can choose to show your display name and tier on my sites.",
          key: "settings-support",
        }
      ),
      button(this.working("update", "Check now"), "refresh", () => this.checkForUpdate(), {
        blocked: this.isUpdateBusy,
        key: "check-now",
      }),
      button("Done", null, () => closeDialog(settingsDialog), {
        class: "primary-button",
        key: "done",
      })
    )
  );
}

export function clearSkippedUpdate(this: Workbench): void {
  void this.operate("settings", "Clearing skipped version…", async () => {
    await api.settings({ skippedUpdate: null });
    await this.loadState();
    if (settingsDialog.open) this.settingsNotice = "Skipped update cleared.";
    else this.toast("Skipped update cleared.");
  }).catch(() => logFailure("Background workbench-dialogs operation failed"));
}

export function checkForUpdate(this: Workbench): void {
  void this.operate("update", "Checking for updates…", async () => {
    await api.update("check");
    await this.loadState();
    if (this.state?.updateOffer) {
      this.seenOffer = "";
      closeDialog(settingsDialog);
    } else if (settingsDialog.open) {
      this.settingsNotice = "You’re up to date.";
    } else {
      this.toast("You’re up to date.");
    }
  }).catch(() => logFailure("Background workbench-dialogs operation failed"));
}

export function openDelete(this: Workbench, item: RemoteItem): void {
  if (this.isRemoteBusy || !this.account || deleteDialog.open || !this.inventory?.items.some((candidate) => candidate.id === item.id)) return;
  this.pendingDelete = item;
  this.operationError = "";
  this.renderDelete();
  this.showDialog(deleteDialog);
}

export function renderDelete(this: Workbench): void {
  const item = this.pendingDelete;
  const account = this.account;
  if (!item || !account) return;
  const cancel = button("Cancel", null, () => closeDialog(deleteDialog), {
    key: "cancel-delete",
    blocked: this.isDeleting,
  });
  cancel.setAttribute("autofocus", "");
  setContents(
    deleteDialog,
    this.dialogHeading("delete-title", `Delete this ${remoteKindLabel(item).toLowerCase()} from VRChat?`, deleteDialog),
    element(
      "div",
      { class: "dialog-body" },
      element(
        "div",
        { class: "delete-item" },
        thumbnail(item.thumbUrl, "dialog-thumbnail"),
        element(
          "div",
          { class: "delete-name" },
          element("strong", { class: "truncate", title: remoteName(item) }, remoteName(item)),
          element("span", {}, `${this.state?.user?.displayName ?? "My inventory"} · ${this.clientName}`)
        )
      ),
      element("p", {}, "Saved copies stay on your PC."),
      ...this.dialogStatus("delete")
    ),
    element(
      "div",
      { class: "dialog-actions" },
      cancel,
      button(
        this.working("delete", "Delete from VRChat"),
        "trash",
        () => {
          void this.operate("delete", "Deleting…", async () => {
            await api.deleteRemote(account, item.id);
            closeDialog(deleteDialog);
            this.toast("Deleted from VRChat");
            await this.loadState();
            await Promise.all([this.loadRemote(), this.loadLocal()]);
            if (!document.activeElement || document.activeElement === document.body) {
              byId("remote-tools").querySelector("button")?.focus();
            }
          }).catch(() => logFailure("Background workbench-dialogs operation failed"));
        },
        {
          class: "danger-primary",
          blocked: this.isRemoteBusy || !this.isConnected,
          key: "confirm-delete",
        }
      )
    )
  );
}

export function offerUpdate(this: Workbench): void {
  const offer = this.state?.updateOffer;
  if (!offer || this.isUpdateBusy || settingsDialog.open || deleteDialog.open || updateDialog.open || this.seenOffer === offer.tag) return;
  this.seenOffer = offer.tag;
  this.currentOffer = offer;
  this.renderUpdate();
  this.showDialog(updateDialog);
}

export function renderUpdate(this: Workbench): void {
  const offer = this.currentOffer;
  if (!offer) return;
  const later = button("Later", null, () => this.updateAction("later"), {
    key: "update-later",
    blocked: this.isUpdateBusy,
  });
  later.setAttribute("autofocus", "");
  const percent = this.updateProgress;
  let progressBlock: HTMLElement | null = null;
  if (this.isUpdateBusy) {
    const fill = element("span", { class: "update-progress-fill" });
    if (percent !== null) fill.style.setProperty("--update-progress", `${percent}%`);
    const track = element(
      "div",
      {
        class: "update-progress-track",
        role: "progressbar",
        "aria-label": "Update download progress",
        "aria-valuemin": "0",
        "aria-valuemax": "100",
        "aria-valuenow": percent !== null ? String(percent) : undefined,
        "data-indeterminate": percent === null ? "true" : undefined,
      },
      fill
    );
    progressBlock = element(
      "div",
      { class: "update-progress", role: "status" },
      element(
        "div",
        { class: "update-progress-row" },
        element("span", {}, this.activeOps.get("update") ?? "Downloading update…"),
        element("span", { class: "update-progress-percent numeric" }, percent !== null ? `${percent}%` : "Preparing…")
      ),
      track
    );
  }
  setContents(
    updateDialog,
    this.dialogHeading("update-title", "Update available", updateDialog),
    element(
      "div",
      { class: "dialog-body" },
      element(
        "div",
        { class: "update-release" },
        element("span", { class: "version numeric" }, offer.version),
        offer.isBeta ? element("span", { class: "remote-tag tag-animated" }, "Beta") : null,
        button(
          "Release notes",
          "external",
          () => {
            void api.openExternal({ url: offer.htmlUrl }).catch((error: unknown) => {
              this.operationError = errorText(error);
              this.renderUpdate();
            });
          },
          { key: "release-notes" }
        )
      ),
      progressBlock,
      this.operationError ? element("p", { class: "dialog-error", role: "alert" }, this.operationError) : null
    ),
    element(
      "div",
      { class: "dialog-actions" },
      later,
      button("Skip this version", null, () => this.updateAction("skip"), {
        key: "update-skip",
        blocked: this.isUpdateBusy,
      }),
      button(this.working("update", "Update now"), "download", () => this.updateAction("install"), {
        class: "primary-button",
        key: "update-install",
        blocked: this.isUpdateBusy,
      })
    )
  );
}

export function updateAction(this: Workbench, action: UpdateAction): void {
  void this.operate("update", action === "install" ? "Downloading update…" : "Saving update choice…", async () => {
    await api.update(action);
    closeDialog(updateDialog);
    await this.loadState();
  }).catch(() => logFailure("Background workbench-dialogs operation failed"));
}

export function dialogStatus(this: Workbench, ...operations: Operation[]): HTMLElement[] {
  if (this.operationError) return [element("p", { class: "dialog-error", role: "alert" }, this.operationError)];
  for (const op of operations) {
    if (this.visibleOps.has(op)) return [element("p", { class: "dock-note", role: "status" }, this.activeOps.get(op) ?? "Working…")];
  }
  return [];
}

export function toast(this: Workbench, message: string, type: "success" | "error" = "success"): void {
  const stack = byId("toasts");
  while (stack.children.length >= 3) stack.firstElementChild?.remove();
  const item = element(
    "div",
    {
      class: `toast toast-${type}`,
      role: type === "error" ? "alert" : "status",
    },
    icon(type === "error" ? "warning" : "check"),
    element("span", { title: message }, message),
    button("Dismiss notification", "close", () => item.remove(), {
      iconOnly: true,
      class: "ghost-button",
    })
  );
  stack.append(item);
  if (type === "success") window.setTimeout(() => item.remove(), 5_000);
}
