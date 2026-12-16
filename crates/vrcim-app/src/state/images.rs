use std::sync::Arc;

use anyhow::{Context, Result, ensure};
use vrcim_core::{
    image_pipeline::{self, ImageBytes, MAX_UPLOAD_BYTES},
    vrchat_api::RemoteItem,
};

use super::{AppState, remote_hash_key};

impl AppState {
    pub(crate) async fn remote_original(
        &self,
        items: &Arc<Vec<RemoteItem>>,
        index: usize,
    ) -> Result<Arc<ImageBytes>> {
        let item = &items[index];
        let key = remote_hash_key(item);
        let _load = self.downloads[index % self.downloads.len()].lock().await;
        let api = {
            let data = self.read();
            ensure!(Arc::ptr_eq(&data.items, items), "Your inventory changed.");
            if let Some(original) = self.remote_previews.get(&key) {
                return Ok(original);
            }
            data.api.clone()
        };
        let _permit = self.image_gate.acquire().await?;
        let bytes = if self.fixture.is_some() {
            tokio::fs::read(&item.preview_url).await?
        } else {
            api.context("Reconnect to VRChat first.")?
                .image(item)
                .await?
        };
        let image = tokio::task::spawn_blocking(move || image_pipeline::web_image(bytes)).await??;
        let data = self.read();
        ensure!(Arc::ptr_eq(&data.items, items), "Your inventory changed.");
        if u64::try_from(image.data.len())? > MAX_UPLOAD_BYTES {
            return Ok(Arc::new(image));
        }
        let cached = self.remote_previews.insert(key, image);
        drop(data);
        Ok(cached)
    }
}
