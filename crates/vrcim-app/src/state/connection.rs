use std::{
    path::Path,
    sync::{Arc, PoisonError},
};

use super::{AppState, BusyScope, expired_session, remote_failure, same_path};
use crate::{inventory::InventoryApi, routes::ApiResult};
use anyhow::Result;
use vrcim_core::{
    paths::{Companion, KnownFolders},
    vrchat_api::HttpError,
};

impl AppState {
    pub(crate) async fn folders_for(&self, client: Companion) -> Result<KnownFolders> {
        if let Some(fixture) = &self.fixture {
            return Ok(fixture.folders.clone());
        }
        let paths = self.paths.clone();
        Ok(tokio::task::spawn_blocking(move || paths.resolve_for(client).folders).await?)
    }

    pub(crate) async fn switch_client(&self, client: Companion) -> ApiResult<()> {
        let _remote = self.begin_scope(BusyScope::Remote, "Connecting to VRChat…")?;
        {
            let _local = self.begin_scope(BusyScope::Local, "Checking saved images…")?;
            let known = self.folders_for(client).await?;
            let (kind, previous) = {
                let data = self.read();
                (data.kind, data.root.clone())
            };
            let root = kind
                .path(&known)
                .map_or_else(|| previous.clone(), Path::to_path_buf);
            let assets = if same_path(&root, &previous) {
                None
            } else {
                Some(
                    self.scan(root.clone(), same_path(&root, &known.photos), Vec::new())
                        .await?,
                )
            };
            self.update_settings(|settings| {
                settings.client = Some(client);
                settings.local_source = Some(kind);
                settings.local_root = root.to_string_lossy().into_owned();
            })?;
            let mut data = self.write();
            data.known = known;
            data.root = root;
            if let Some(assets) = assets {
                data.assets = Arc::new(assets);
                data.imported.clear();
            }
            data.client = client;
            data.version = client.label().into();
            data.api = None;
            data.user = None;
            data.auth_error = None;
            if self.fixture.is_none() {
                data.items = Arc::default();
            }
            drop(data);
            self.clear_account_cache();
            self.notify_remote_updated();
        }
        self.reconnect().await;
        Ok(())
    }

    pub(crate) fn clear_remote_images(&self) {
        self.remote_thumbs.clear();
        self.remote_previews.clear();
    }

    fn clear_account_cache(&self) {
        self.uploaded_links
            .write()
            .unwrap_or_else(PoisonError::into_inner)
            .clear();
        self.remote_hashes
            .write()
            .unwrap_or_else(PoisonError::into_inner)
            .clear();
        self.clear_remote_images();
    }

    pub(crate) async fn reconnect(&self) {
        let client = self.read().client;
        if let Some(fixture) = &self.fixture {
            let mut data = self.write();
            data.user = fixture.user();
            data.auth_error = fixture.auth_error(client);
            drop(data);
            self.notify_remote_updated();
            return;
        }
        let result = InventoryApi::connect(client, &self.paths).await;
        let mut data = self.write();
        let previous = data.user.take();
        match result {
            Ok((api, inventory)) => {
                data.api = Some(api);
                data.user = Some(inventory.user);
                data.items = Arc::new(inventory.items);
                data.version = inventory.version;
                data.auth_error = None;
            }
            Err(error) => {
                tracing::warn!(client = client.label(), "{}.", remote_failure(&error));
                data.auth_error = Some(if let Some(message) = expired_session(&error) {
                    message.into()
                } else if let Some(http) = error.downcast_ref::<HttpError>() {
                    http.to_string()
                } else if error.is::<reqwest::Error>() {
                    "Couldn’t reach VRChat. Check your connection and reconnect.".into()
                } else {
                    error.to_string()
                });
                data.api = None;
                data.items = Arc::default();
            }
        }
        let changed =
            previous.as_ref().map(|user| &user.id) != data.user.as_ref().map(|user| &user.id);
        drop(data);
        if changed {
            self.clear_account_cache();
        } else {
            self.clear_remote_images();
        }
        self.notify_remote_updated();
    }

    pub(crate) fn disconnect(&self, reason: String) {
        let mut data = self.write();
        data.user = None;
        data.api = None;
        data.auth_error = Some(reason);
        data.items = Arc::default();
        drop(data);
        self.clear_account_cache();
        self.notify_remote_updated();
    }

    pub(crate) async fn refresh_remote(&self) -> Result<()> {
        if self.fixture.is_some() {
            self.notify_remote_updated();
            return Ok(());
        }
        let Some(api) = self.read().api.clone() else {
            return Ok(());
        };
        match api.inventory().await {
            Ok(items) => self.write().items = Arc::new(items),
            Err(error) => {
                if let Some(message) = expired_session(&error) {
                    self.disconnect(message.into());
                } else if matches!(api, InventoryApi::Vrcxtra(_)) {
                    self.disconnect(error.to_string());
                } else {
                    return Err(error);
                }
                return Ok(());
            }
        }
        self.clear_remote_images();
        self.notify_remote_updated();
        Ok(())
    }
}
