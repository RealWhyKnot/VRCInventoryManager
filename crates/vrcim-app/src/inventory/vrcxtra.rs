use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

use anyhow::{Context, Result, bail, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json};
use vrcim_core::{
    image_pipeline::MAX_UPLOAD_BYTES,
    vrchat_api::{RemoteItem, TAGS, UploadPayload, User, sort_items},
};

use super::Inventory;

#[cfg(windows)]
pub(super) const PIPE: &str = r"\\.\pipe\VRCXtra.Inventory.v1";
const LIST_LIMIT: usize = 16 * 1024 * 1024;
const IMAGE_LIMIT: usize = 90 * 1024 * 1024;
const RESULT_LIMIT: usize = 4096;
const CHANGED: &str = "The VRCXtra account changed. Reconnect to see its inventory.";

pub(crate) struct Bridge {
    executable: PathBuf,
    user: String,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Reply<Payload> {
    Error { error: String },
    Data(Payload),
}

#[derive(Deserialize)]
struct Listing {
    user: User,
    version: String,
    items: Vec<Value>,
}

#[derive(Deserialize)]
struct Image {
    png: String,
}

#[derive(Deserialize)]
struct Changed {
    id: String,
}

fn valid_id(value: &str, prefix: &str) -> bool {
    value.strip_prefix(prefix).is_some_and(|id| {
        (1..=128).contains(&id.len())
            && id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    })
}

#[cfg(windows)]
async fn exchange(path: &Path, body: &Value, limit: usize) -> Result<Vec<u8>> {
    super::pipe::request(PIPE, path, &serde_json::to_vec(body)?, limit).await
}

#[cfg(not(windows))]
async fn exchange(_: &Path, _: &Value, _: usize) -> Result<Vec<u8>> {
    bail!("VRCXtra needs Windows.")
}

async fn request<Payload: DeserializeOwned>(
    path: &Path,
    body: &Value,
    limit: usize,
) -> Result<Payload> {
    let bytes = exchange(path, body, limit).await?;
    match serde_json::from_slice::<Reply<Payload>>(&bytes)
        .context("VRCXtra sent an unreadable reply.")?
    {
        Reply::Data(data) => Ok(data),
        Reply::Error { error } => {
            ensure!(
                !error.is_empty() && error.len() <= 256 && !error.chars().any(char::is_control),
                "VRCXtra couldn’t complete that request."
            );
            bail!("{error}")
        }
    }
}

async fn listing(path: &Path) -> Result<Inventory> {
    let Listing {
        user,
        version,
        items,
    } = request(path, &json!({"op":"inventory"}), LIST_LIMIT).await?;
    ensure!(
        valid_id(&user.id, "usr_")
            && !user.display_name.trim().is_empty()
            && user.display_name.len() <= 256,
        "Sign in to VRChat in VRCXtra, then reconnect."
    );
    ensure!(
        items.len() <= 3000 && version.len() <= 128,
        "VRCXtra returned an invalid inventory."
    );
    let mut seen = HashSet::new();
    let mut files = Vec::with_capacity(items.len());
    for raw in items {
        let item = RemoteItem::from_json(&raw, "");
        ensure!(
            valid_id(&item.id, "file_") && TAGS.contains(&item.tag.as_str()),
            "VRCXtra returned an invalid inventory item."
        );
        if seen.insert(item.id.clone()) {
            files.push(item);
        }
    }
    sort_items(&mut files);
    Ok(Inventory {
        user,
        version,
        items: files,
    })
}

impl Bridge {
    pub(super) async fn connect(executable: PathBuf) -> Result<(Self, Inventory)> {
        let inventory = listing(&executable).await?;
        let bridge = Self {
            executable,
            user: inventory.user.id.clone(),
        };
        Ok((bridge, inventory))
    }

    pub(super) async fn inventory(&self) -> Result<Vec<RemoteItem>> {
        let inventory = listing(&self.executable).await?;
        ensure!(self.user == inventory.user.id, CHANGED);
        Ok(inventory.items)
    }

    pub(super) async fn image(&self, id: &str) -> Result<Vec<u8>> {
        let image: Image = request(
            &self.executable,
            &json!({"op":"image","userId":self.user,"id":id}),
            IMAGE_LIMIT,
        )
        .await?;
        let bytes = STANDARD
            .decode(image.png)
            .context("Couldn’t read this image from VRCXtra.")?;
        ensure!(
            !bytes.is_empty() && bytes.len() <= 64 * 1024 * 1024,
            "VRCXtra returned an invalid image size."
        );
        Ok(bytes)
    }

    pub(super) async fn upload(&self, payload: UploadPayload) -> Result<String> {
        ensure!(
            u64::try_from(payload.png.len())? <= MAX_UPLOAD_BYTES,
            "This image is too large for VRChat."
        );
        let mut body = json!({
            "op": "upload",
            "userId": self.user,
            "tag": payload.tag,
            "png": STANDARD.encode(payload.png)
        });
        if let Some(style) = payload.animation_style {
            body["animationStyle"] = json!(style);
        }
        if let Some(style) = payload.loop_style {
            body["loopStyle"] = json!(style);
        }
        if let (Some(frames), Some(fps)) = (payload.frames, payload.fps) {
            body["frames"] = json!(frames);
            body["framesOverTime"] = json!(fps);
        }
        let reply: Changed = request(&self.executable, &body, RESULT_LIMIT).await?;
        ensure!(
            valid_id(&reply.id, "file_"),
            "Refresh your inventory to check the upload."
        );
        Ok(reply.id)
    }

    pub(super) async fn delete(&self, id: &str) -> Result<()> {
        let reply: Changed = request(
            &self.executable,
            &json!({"op":"delete","userId":self.user,"id":id}),
            RESULT_LIMIT,
        )
        .await?;
        ensure!(
            reply.id == id,
            "Refresh your inventory to check the deletion."
        );
        Ok(())
    }
}
