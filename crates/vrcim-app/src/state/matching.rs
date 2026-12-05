use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, PoisonError, atomic::Ordering},
};

use serde::Serialize;
use vrcim_core::{
    image_pipeline::{DHASH_MAX_DISTANCE, MAX_FRAMES, dhash_bytes, dhash_distance},
    local_assets::LocalAsset,
    vrchat_api::{ANIMATED, RemoteItem, VrchatApi},
};

use super::{App, AppState, read_asset};

const MAX_WARM_REMOTE: usize = 36;
const MAX_WARM_LOCAL: usize = 256;
const LOCAL_HASH_BATCH: usize = 8;

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RemoteMatchView {
    pub id: String,
    pub tag: String,
    pub name: String,
}

pub(crate) fn local_hash_key(asset: &LocalAsset) -> String {
    format!("{}:{}:{}", asset.id, asset.modified_ms, asset.size_bytes)
}

pub(crate) fn remote_hash_key(item: &RemoteItem) -> String {
    format!("{}:{}", item.id, item.preview_url)
}

pub(crate) fn local_sprite_frames(asset: &LocalAsset) -> Option<u32> {
    asset
        .metadata
        .frames
        .filter(|&frames| asset.is_sprite_sheet() && frames <= MAX_FRAMES)
}

pub(crate) fn remote_sprite_frames(item: &RemoteItem) -> Option<u32> {
    item.frames
        .filter(|&frames| item.tag == ANIMATED && (2..=MAX_FRAMES).contains(&frames))
}

fn tags_compatible(item_tag: &str, asset_animated: bool) -> bool {
    item_tag != ANIMATED || asset_animated
}

impl AppState {
    pub(crate) fn record_local_hash(&self, key: String, hash: u64) -> bool {
        let previous = self
            .local_hashes
            .write()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(key, hash);
        let changed = previous != Some(hash);
        if changed {
            self.match_dirty.store(true, Ordering::Release);
        }
        changed
    }

    pub(crate) fn record_remote_hash(&self, key: String, hash: u64) -> bool {
        let previous = self
            .remote_hashes
            .write()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(key, hash);
        let changed = previous != Some(hash);
        if changed {
            self.match_dirty.store(true, Ordering::Release);
        }
        changed
    }

    pub(crate) fn notify_local_hash_match(&self, asset_animated: bool, hash: u64) {
        let items = {
            let data = self.read();
            if data.assets.is_empty() || data.items.is_empty() {
                return;
            }
            Arc::clone(&data.items)
        };
        let matched = {
            let remote_hashes = self
                .remote_hashes
                .read()
                .unwrap_or_else(PoisonError::into_inner);
            items.iter().any(|item| {
                tags_compatible(&item.tag, asset_animated)
                    && remote_hashes
                        .get(&remote_hash_key(item))
                        .is_some_and(|&remote_hash| {
                            dhash_distance(hash, remote_hash) <= DHASH_MAX_DISTANCE
                        })
            })
        };
        if matched {
            self.match_dirty.store(false, Ordering::Release);
            self.notify("local");
        }
    }

    pub(crate) fn notify_remote_hash_match(&self, item_tag: &str, hash: u64) {
        let assets = {
            let data = self.read();
            if data.assets.is_empty() || data.items.is_empty() {
                return;
            }
            Arc::clone(&data.assets)
        };
        let matched = {
            let local_hashes = self
                .local_hashes
                .read()
                .unwrap_or_else(PoisonError::into_inner);
            assets.iter().any(|asset| {
                tags_compatible(item_tag, asset.is_animated())
                    && local_hashes
                        .get(&local_hash_key(asset))
                        .is_some_and(|&local_hash| {
                            dhash_distance(local_hash, hash) <= DHASH_MAX_DISTANCE
                        })
            })
        };
        if matched {
            self.match_dirty.store(false, Ordering::Release);
            self.notify("local");
        }
    }

    pub(crate) fn record_upload_match(
        &self,
        asset: &LocalAsset,
        remote_id: &str,
        payload_hash: Option<u64>,
    ) {
        {
            let mut links = self
                .uploaded_links
                .write()
                .unwrap_or_else(PoisonError::into_inner);
            let entry = links.entry(asset.id.clone()).or_default();
            if !entry.iter().any(|existing| existing == remote_id) {
                entry.push(remote_id.to_owned());
            }
            drop(links);
        }
        let local_key = local_hash_key(asset);
        let existing_local = self
            .local_hashes
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .get(&local_key)
            .copied();
        let hash = payload_hash.or(existing_local);
        if existing_local.is_none()
            && !asset.is_gif()
            && let Some(hash) = payload_hash
        {
            self.record_local_hash(local_key, hash);
        }
        if let Some(hash) = hash {
            let remote_key = self
                .read()
                .items
                .iter()
                .find(|item| item.id == remote_id && !item.preview_url.is_empty())
                .map(remote_hash_key);
            if let Some(key) = remote_key {
                self.record_remote_hash(key, hash);
            }
        }
    }

    pub(crate) fn prune_remote_match(&self, remote_id: &str) {
        {
            let mut links = self
                .uploaded_links
                .write()
                .unwrap_or_else(PoisonError::into_inner);
            links.retain(|_, remote_ids| {
                remote_ids.retain(|id| id != remote_id);
                !remote_ids.is_empty()
            });
        }
        let prefix = format!("{remote_id}:");
        self.remote_hashes
            .write()
            .unwrap_or_else(PoisonError::into_inner)
            .retain(|key, _| !key.starts_with(&prefix));
    }

    pub(crate) fn match_remote_items(
        &self,
        assets: &[&LocalAsset],
        items: &[RemoteItem],
    ) -> Vec<Vec<RemoteMatchView>> {
        if assets.is_empty() || items.is_empty() {
            return vec![Vec::new(); assets.len()];
        }
        let items_by_id: HashMap<&str, &RemoteItem> =
            items.iter().map(|item| (item.id.as_str(), item)).collect();
        let hashed_remotes: Vec<(&RemoteItem, u64)> = {
            let remote_hashes = self
                .remote_hashes
                .read()
                .unwrap_or_else(PoisonError::into_inner);
            items
                .iter()
                .filter_map(|item| {
                    remote_hashes
                        .get(&remote_hash_key(item))
                        .copied()
                        .map(|hash| (item, hash))
                })
                .collect()
        };
        let local_hashes = self
            .local_hashes
            .read()
            .unwrap_or_else(PoisonError::into_inner);
        let uploaded_links = self
            .uploaded_links
            .read()
            .unwrap_or_else(PoisonError::into_inner);
        assets
            .iter()
            .map(|asset| {
                let mut matched: Vec<&RemoteItem> = Vec::new();
                if let Some(linked) = uploaded_links.get(&asset.id) {
                    for remote_id in linked {
                        if let Some(&item) = items_by_id.get(remote_id.as_str())
                            && !matched.iter().any(|existing| existing.id == item.id)
                        {
                            matched.push(item);
                        }
                    }
                }
                if let Some(&local_hash) = local_hashes.get(&local_hash_key(asset)) {
                    let asset_animated = asset.is_animated();
                    for &(item, remote_hash) in &hashed_remotes {
                        if tags_compatible(&item.tag, asset_animated)
                            && dhash_distance(local_hash, remote_hash) <= DHASH_MAX_DISTANCE
                            && !matched.iter().any(|existing| existing.id == item.id)
                        {
                            matched.push(item);
                        }
                    }
                }
                matched.sort_by(|left, right| left.id.cmp(&right.id));
                matched
                    .into_iter()
                    .map(|item| RemoteMatchView {
                        id: item.id.clone(),
                        tag: item.tag.clone(),
                        name: item.name.clone(),
                    })
                    .collect()
            })
            .collect()
    }

    pub(crate) fn prewarm_fixture_hashes(&self) {
        let (items, assets) = {
            let data = self.read();
            (Arc::clone(&data.items), Arc::clone(&data.assets))
        };
        for item in items.iter().take(MAX_WARM_REMOTE) {
            if item.preview_url.is_empty() {
                continue;
            }
            if let Ok(bytes) = std::fs::read(&item.preview_url)
                && let Ok(Some(hash)) = dhash_bytes(&bytes, remote_sprite_frames(item))
            {
                self.record_remote_hash(remote_hash_key(item), hash);
            }
        }
        for asset in assets.iter().take(MAX_WARM_LOCAL) {
            if let Ok(bytes) = read_asset(&asset.path)
                && let Ok(Some(hash)) = dhash_bytes(&bytes, local_sprite_frames(asset))
            {
                self.record_local_hash(local_hash_key(asset), hash);
            }
        }
        self.match_dirty.store(false, Ordering::Release);
    }

    pub(crate) fn warm_match_hashes(self: App) {
        tokio::spawn(async move {
            let _guard = self.warm_gate.lock().await;
            self.warm_hashes_once().await;
        });
    }

    async fn warm_hashes_once(&self) {
        let (items, api, assets) = {
            let data = self.read();
            (
                Arc::clone(&data.items),
                data.api.clone(),
                Arc::clone(&data.assets),
            )
        };
        if !items.is_empty() {
            self.warm_remote_hashes(&items, api.as_ref()).await;
            self.warm_local_hashes(&assets).await;
        }
        let has_items = !self.read().items.is_empty();
        if has_items && self.match_dirty.swap(false, Ordering::AcqRel) {
            self.notify("local");
        }
    }

    async fn warm_remote_hashes(&self, items: &[RemoteItem], api: Option<&VrchatApi>) {
        for item in items.iter().take(MAX_WARM_REMOTE) {
            if item.preview_url.is_empty() {
                continue;
            }
            let key = remote_hash_key(item);
            let already_cached = self
                .remote_hashes
                .read()
                .unwrap_or_else(PoisonError::into_inner)
                .contains_key(&key);
            if already_cached {
                continue;
            }
            let bytes = if let Some(cached) = self.remote_previews.get(&key) {
                cached.data.clone()
            } else if self.fixture.is_some() {
                let Ok(bytes) = tokio::fs::read(&item.preview_url).await else {
                    continue;
                };
                bytes
            } else if let Some(api) = api {
                let Ok(permit) = self.image_gate.acquire().await else {
                    return;
                };
                let fetched = api.image(&item.preview_url).await;
                drop(permit);
                let Ok(bytes) = fetched else {
                    continue;
                };
                bytes
            } else {
                continue;
            };
            let frames = remote_sprite_frames(item);
            let computed = tokio::task::spawn_blocking(move || dhash_bytes(&bytes, frames)).await;
            if let Ok(Ok(Some(hash))) = computed {
                self.record_remote_hash(key, hash);
            }
            tokio::task::yield_now().await;
        }
    }

    async fn warm_local_hashes(&self, assets: &[LocalAsset]) {
        let pending: Vec<(String, PathBuf, Option<u32>)> = {
            let local_hashes = self
                .local_hashes
                .read()
                .unwrap_or_else(PoisonError::into_inner);
            assets
                .iter()
                .take(MAX_WARM_LOCAL)
                .filter_map(|asset| {
                    let key = local_hash_key(asset);
                    if local_hashes.contains_key(&key) {
                        None
                    } else {
                        Some((key, asset.path.clone(), local_sprite_frames(asset)))
                    }
                })
                .collect()
        };
        if pending.is_empty() {
            return;
        }
        for chunk in pending.chunks(LOCAL_HASH_BATCH) {
            let batch = chunk.to_vec();
            let computed = tokio::task::spawn_blocking(move || {
                batch
                    .into_iter()
                    .filter_map(|(key, path, frames)| {
                        let bytes = read_asset(&path).ok()?;
                        let hash = dhash_bytes(&bytes, frames).ok().flatten()?;
                        Some((key, hash))
                    })
                    .collect::<Vec<_>>()
            })
            .await;
            if let Ok(entries) = computed
                && !entries.is_empty()
            {
                let mut changed = false;
                {
                    let mut local_hashes = self
                        .local_hashes
                        .write()
                        .unwrap_or_else(PoisonError::into_inner);
                    for (key, hash) in entries {
                        if local_hashes.insert(key, hash) != Some(hash) {
                            changed = true;
                        }
                    }
                }
                if changed {
                    self.match_dirty.store(true, Ordering::Release);
                }
            }
            tokio::task::yield_now().await;
        }
    }
}
