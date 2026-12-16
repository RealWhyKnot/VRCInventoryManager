use std::{
    path::{Path, PathBuf},
    sync::Arc,
};

use anyhow::{Context, Result, ensure};
use vrcim_core::{
    paths::{Companion, UserPaths},
    vrchat_api::{RemoteItem, UploadPayload, User, VrchatApi},
    vrcx_cookies,
};

#[cfg(windows)]
pub(crate) mod pipe;
mod vrcxtra;

pub(crate) struct Inventory {
    pub user: User,
    pub items: Vec<RemoteItem>,
    pub version: String,
}

#[derive(Clone)]
pub(crate) enum InventoryApi {
    Vrcx(Arc<VrchatApi>),
    Vrcxtra(Arc<vrcxtra::Bridge>),
}

pub(crate) fn default_client(paths: &UserPaths, database: &Path) -> Companion {
    #[cfg(windows)]
    if pipe::available(vrcxtra::PIPE) {
        return Companion::Vrcxtra;
    }
    if !database.is_file() && paths.vrcxtra_library().is_file() {
        Companion::Vrcxtra
    } else {
        Companion::Vrcx
    }
}

fn installed_client(paths: &UserPaths) -> PathBuf {
    paths.local_app_data.join("Programs/VRCXtra/vrcxtra.exe")
}

impl InventoryApi {
    pub(crate) async fn connect(client: Companion, paths: &UserPaths) -> Result<(Self, Inventory)> {
        match client {
            Companion::Vrcx => {
                let paths = paths.clone();
                let session = tokio::task::spawn_blocking(move || {
                    let resolved = paths.resolve();
                    vrcx_cookies::load_session(
                        &resolved.database,
                        &resolved.version,
                        &std::env::temp_dir(),
                    )
                })
                .await?
                .context("Sign in to VRChat in VRCX, then reconnect.")?;
                let version = session.user_agent.clone();
                let api = VrchatApi::new(session)?;
                let user = api.user().await?;
                api.fetch_config().await?;
                let items = api.inventory().await?;
                Ok((
                    Self::Vrcx(Arc::new(api)),
                    Inventory {
                        user,
                        items,
                        version,
                    },
                ))
            }
            Companion::Vrcxtra => {
                let (bridge, inventory) = vrcxtra::Bridge::connect(installed_client(paths)).await?;
                Ok((Self::Vrcxtra(Arc::new(bridge)), inventory))
            }
        }
    }

    pub(crate) async fn inventory(&self) -> Result<Vec<RemoteItem>> {
        match self {
            Self::Vrcx(api) => api.inventory().await,
            Self::Vrcxtra(bridge) => bridge.inventory().await,
        }
    }

    pub(crate) async fn image(&self, item: &RemoteItem) -> Result<Vec<u8>> {
        match self {
            Self::Vrcx(api) => api.image(&item.preview_url).await,
            Self::Vrcxtra(bridge) => bridge.image(&item.id).await,
        }
    }

    pub(crate) async fn upload(&self, payload: UploadPayload) -> Result<String> {
        match self {
            Self::Vrcx(api) => api.upload(payload).await,
            Self::Vrcxtra(bridge) => bridge.upload(payload).await,
        }
    }

    pub(crate) async fn delete(&self, id: &str) -> Result<()> {
        ensure!(!id.is_empty(), "Choose an inventory item.");
        match self {
            Self::Vrcx(api) => api.delete(id).await,
            Self::Vrcxtra(bridge) => bridge.delete(id).await,
        }
    }
}
