use std::path::PathBuf;

use serde::Serialize;
use vrcim_core::{
    paths::{Companion, KnownFolders},
    settings::Settings,
    updater::ReleaseVersion,
    vrchat_api::{INVENTORY_LIMIT, User, counts},
};

use crate::VERSION;

use super::{AppState, RootKind};

impl AppState {
    pub(crate) fn snapshot(&self) -> Snapshot {
        let is_installed = self.fixture.is_none() && self.updater.is_installed();
        let data = self.read();
        let (stickers, emojis) = counts(&data.items);
        let busy_message = data
            .remote_busy
            .clone()
            .or_else(|| data.local_busy.clone())
            .or_else(|| data.update_busy.clone());
        let scoped_busy = ScopedBusy {
            local_busy: data.local_busy.is_some(),
            local_busy_message: data.local_busy.clone(),
            remote_busy: data.remote_busy.is_some(),
            remote_busy_message: data.remote_busy.clone(),
            update_busy: data.update_busy.is_some(),
            update_busy_message: data.update_busy.clone(),
        };
        Snapshot {
            version: VERSION,
            is_installed,
            busy: busy_message.is_some(),
            busy_message,
            scoped_busy,
            account: Account {
                connected: data.user.is_some(),
                auth_error: data.auth_error.clone(),
                user: data.user.clone(),
            },
            client: data.client,
            vrcx_version: data.version.clone(),
            selected_root_kind: data.kind,
            local_root: data.root.clone(),
            include_subfolders: data.settings.include_subfolders,
            known_folders: data.known.clone(),
            settings: SettingsView::from(&data.settings),
            counts: Counts {
                stickers,
                emojis,
                stickers_max: INVENTORY_LIMIT,
                emojis_max: INVENTORY_LIMIT,
            },
            update_offer: data.update.as_ref().map(|offer| UpdateOffer {
                version: ReleaseVersion::parse(&offer.tag)
                    .map_or_else(|| offer.tag.clone(), |version| version.to_string()),
                tag: offer.tag.clone(),
                html_url: offer.html_url.clone(),
                is_beta: offer.prerelease,
            }),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    version: &'static str,
    is_installed: bool,
    busy: bool,
    busy_message: Option<String>,
    #[serde(flatten)]
    scoped_busy: ScopedBusy,
    #[serde(flatten)]
    account: Account,
    client: Companion,
    vrcx_version: String,
    selected_root_kind: RootKind,
    local_root: PathBuf,
    include_subfolders: bool,
    known_folders: KnownFolders,
    settings: SettingsView,
    counts: Counts,
    update_offer: Option<UpdateOffer>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ScopedBusy {
    local_busy: bool,
    local_busy_message: Option<String>,
    remote_busy: bool,
    remote_busy_message: Option<String>,
    update_busy: bool,
    update_busy_message: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Account {
    connected: bool,
    auth_error: Option<String>,
    user: Option<User>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SettingsView {
    local_root: String,
    update_check: bool,
    skipped_update: Option<String>,
}

impl From<&Settings> for SettingsView {
    fn from(settings: &Settings) -> Self {
        Self {
            local_root: settings.local_root.clone(),
            update_check: settings.update_check,
            skipped_update: settings.skipped_update.clone(),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Counts {
    stickers: usize,
    stickers_max: usize,
    emojis: usize,
    emojis_max: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateOffer {
    version: String,
    tag: String,
    html_url: String,
    is_beta: bool,
}
