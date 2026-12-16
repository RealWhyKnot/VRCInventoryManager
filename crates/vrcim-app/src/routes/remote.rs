use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{Path as Id, State},
    response::Response,
    routing::{delete, get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;
use vrcim_core::{
    image_pipeline,
    local_assets::LocalAsset,
    paths::Companion,
    vrchat_api::{self, INVENTORY_LIMIT, RemoteItem, UploadKind, UploadPayload},
};

use crate::state::{
    App, BusyScope, Snapshot, expired_session, remote_failure, remote_hash_key,
    remote_sprite_frames,
};

use super::{ApiError, ApiResult, image_response, image_work, local::asset};

pub(super) fn router() -> Router<App> {
    Router::new()
        .route("/api/remote/items", get(remote_items))
        .route("/api/remote/thumb/{id}", get(remote_thumb))
        .route("/api/remote/preview/{id}", get(remote_preview))
        .route("/api/remote/reconnect", post(reconnect))
        .route("/api/remote/client", post(select_client))
        .route("/api/remote/refresh", post(refresh_remote))
        .route("/api/remote/{id}", delete(delete_remote))
        .route("/api/upload", post(upload))
}

async fn remote_items(State(app): State<App>) -> Json<Value> {
    let (items, client, user_id, auth_error) = {
        let data = app.read();
        (
            Arc::clone(&data.items),
            data.client,
            data.user.as_ref().map(|user| user.id.clone()),
            data.auth_error.clone(),
        )
    };
    let (stickers, emojis) = vrchat_api::counts(&items);
    let views: Vec<_> = items
        .iter()
        .map(|item| {
            let image = |size: &str| {
                if item.preview_url.is_empty() {
                    String::new()
                } else {
                    format!("/api/remote/{size}/{}", encode_id(&item.id))
                }
            };
            json!({
                "id": item.id, "name": item.name, "tag": item.tag,
                "createdAt": item.created_at.map(|timestamp| timestamp.to_string()),
                "status": item.status, "frames": item.frames, "fps": item.fps,
                "animationStyle": item.animation_style, "loopStyle": item.loop_style,
                "thumbUrl": image("thumb"), "previewUrl": image("preview"),
            })
        })
        .collect();
    Json(json!({
        "client":client,
        "connected": user_id.is_some(),
        "userId": user_id,
        "authError": auth_error,
        "stickersCount": stickers,
        "stickersMax": INVENTORY_LIMIT,
        "emojisCount": emojis,
        "emojisMax": INVENTORY_LIMIT,
        "items": views,
    }))
}

fn encode_id(id: &str) -> String {
    const HEX: &[u8] = b"0123456789ABCDEF";
    let mut encoded = String::with_capacity(id.len());
    for byte in id.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            encoded.push(char::from(byte));
        } else {
            encoded.push('%');
            encoded.push(char::from(HEX[usize::from(byte >> 4)]));
            encoded.push(char::from(HEX[usize::from(byte & 15)]));
        }
    }
    encoded
}

async fn remote_thumb(State(app): State<App>, Id(id): Id<String>) -> ApiResult<Response> {
    remote_image(&app, &id, true).await
}

async fn remote_preview(State(app): State<App>, Id(id): Id<String>) -> ApiResult<Response> {
    remote_image(&app, &id, false).await
}

async fn remote_image(app: &App, id: &str, thumbnail: bool) -> ApiResult<Response> {
    let items = Arc::clone(&app.read().items);
    let index = items
        .iter()
        .position(|item| item.id == id)
        .ok_or_else(|| ApiError::not_found("This VRChat item is no longer available."))?;
    let item = &items[index];
    if item.preview_url.is_empty() {
        return Err(ApiError::not_found("This VRChat item has no preview."));
    }
    let key = remote_hash_key(item);
    if thumbnail && let Some(image) = app.remote_thumbs.get(&key) {
        return Ok(image_response(&image));
    }
    let original = app.remote_original(&items, index).await?;
    if !thumbnail {
        return Ok(image_response(&original));
    }
    let frames = remote_sprite_frames(item);
    let (image, hash) = image_work(app, move || {
        image_pipeline::thumbnail_with_hash(&original.data, frames)
    })
    .await?;
    let data = app.read();
    if !Arc::ptr_eq(&data.items, &items) {
        return Ok(image_response(&image));
    }
    let changed = hash.filter(|&hash| app.record_remote_hash(key.clone(), hash));
    let image = app.remote_thumbs.insert(key, image);
    drop(data);
    if let Some(hash) = changed {
        app.notify_remote_hash_match(&item.tag, hash);
    }
    Ok(image_response(&image))
}

#[derive(Deserialize)]
struct SelectClient {
    client: Companion,
}

async fn select_client(
    State(app): State<App>,
    Json(request): Json<SelectClient>,
) -> ApiResult<Json<Snapshot>> {
    app.switch_client(request.client).await?;
    Arc::clone(&app).warm_match_hashes();
    Ok(Json(app.snapshot()))
}

async fn reconnect(State(app): State<App>) -> ApiResult<Json<Snapshot>> {
    {
        let _operation = app.begin_scope(BusyScope::Remote, "Connecting to VRChat…")?;
        app.reconnect().await;
    }
    Arc::clone(&app).warm_match_hashes();
    Ok(Json(app.snapshot()))
}

async fn refresh_remote(State(app): State<App>) -> ApiResult<Json<Snapshot>> {
    {
        let _operation = app.begin_scope(BusyScope::Remote, "Refreshing VRChat inventory…")?;
        app.refresh_remote().await?;
    }
    Arc::clone(&app).warm_match_hashes();
    Ok(Json(app.snapshot()))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Account {
    client: Companion,
    user_id: String,
}

fn check_account(app: &App, account: Option<&Account>) -> ApiResult<()> {
    let data = app.read();
    let user = data
        .user
        .as_ref()
        .ok_or_else(|| ApiError::conflict("Reconnect to VRChat first."))?;
    let matches = account.map_or(data.client == Companion::Vrcx, |expected| {
        expected.client == data.client && expected.user_id == user.id
    });
    drop(data);
    if !matches {
        return Err(ApiError::conflict(
            "Your VRChat account changed. Refresh your inventory and try again.",
        ));
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Revision {
    size_bytes: u64,
    modified_ms: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Upload {
    account: Option<Account>,
    asset_id: String,
    revision: Option<Revision>,
    kind: String,
    animation_style: Option<String>,
    loop_style: Option<String>,
    fps_override: Option<u32>,
}

impl Upload {
    fn prepare(
        self,
        asset: LocalAsset,
        kind: UploadKind,
    ) -> ApiResult<(LocalAsset, UploadPayload, Option<u64>)> {
        let changed = || {
            ApiError::conflict(
                "The image changed. Refresh saved images and review it before uploading.",
            )
        };
        if self.revision.is_some_and(|version| {
            version.size_bytes != asset.size_bytes || version.modified_ms != asset.modified_ms
        }) || !asset.is_current()
        {
            return Err(changed());
        }
        let payload = UploadPayload::prepare(
            &asset,
            kind,
            self.animation_style.as_deref(),
            self.loop_style.as_deref(),
            self.fps_override,
        )
        .map_err(|error| ApiError::bad(error.to_string()))?;
        if !asset.is_current() {
            return Err(changed());
        }
        let hash = image_pipeline::dhash_bytes(&payload.png, payload.frames)
            .ok()
            .flatten();
        Ok((asset, payload, hash))
    }
}

async fn upload(State(app): State<App>, Json(request): Json<Upload>) -> ApiResult<Json<Value>> {
    let kind = match request.kind.to_ascii_lowercase().as_str() {
        "sticker" => UploadKind::Sticker,
        "emoji" | "static" | "staticemoji" | "static-emoji" => UploadKind::Emoji,
        "animated" | "emojianimated" | "animatedemoji" | "animated-emoji" => UploadKind::Animated,
        "auto" | "autoemoji" | "auto-emoji" => UploadKind::AutoEmoji,
        _ => return Err(ApiError::bad("Choose sticker, emoji, or animated emoji.")),
    };
    let _operation = app.begin_scope(BusyScope::Remote, "Uploading to VRChat…")?;
    check_account(&app, request.account.as_ref())?;
    let asset = asset(&app, &request.asset_id)?;
    let api = {
        let data = app.read();
        let (stickers, emojis) = vrchat_api::counts(&data.items);
        if kind == UploadKind::Sticker && stickers >= INVENTORY_LIMIT {
            return Err(ApiError::conflict("Your 18 sticker slots are full."));
        }
        if kind != UploadKind::Sticker && emojis >= INVENTORY_LIMIT {
            return Err(ApiError::conflict("Your 18 emoji slots are full."));
        }
        data.api.clone()
    };
    let (asset, payload, payload_hash) =
        tokio::task::spawn_blocking(move || request.prepare(asset, kind)).await??;
    let name = asset.name.clone();
    let tag = payload.tag;
    let file_id = if let Some(fixture) = &app.fixture {
        let id = format!("file_{}", Uuid::new_v4());
        let image = fixture.remote_image(&id);
        tokio::fs::write(&image, payload.png).await?;
        let item = RemoteItem {
            id: id.clone(),
            name,
            tag: payload.tag.into(),
            mime_type: "image/png".into(),
            created_at: Some(jiff::Timestamp::now()),
            status: "complete".into(),
            frames: payload.frames,
            fps: payload.fps,
            animation_style: payload.animation_style.unwrap_or_default().into(),
            loop_style: payload.loop_style.unwrap_or_default().into(),
            mask_tag: "square".into(),
            preview_url: image.to_string_lossy().into_owned(),
        };
        let mut data = app.write();
        let items = Arc::make_mut(&mut data.items);
        items.push(item);
        vrchat_api::sort_items(items);
        drop(data);
        id
    } else {
        let api = api.ok_or_else(|| ApiError::conflict("Reconnect to VRChat first."))?;
        let id = reconcile_mutation(&app, api.upload(payload).await).await?;
        if let Err(error) = app.refresh_remote().await {
            tracing::warn!("Uploaded an image. {}.", remote_failure(&error));
            if !id.is_empty() && app.read().user.is_some() {
                let mut data = app.write();
                let items = Arc::make_mut(&mut data.items);
                items.push(RemoteItem {
                    id: id.clone(),
                    name,
                    tag: tag.into(),
                    status: "waiting".into(),
                    created_at: Some(jiff::Timestamp::now()),
                    ..RemoteItem::default()
                });
                vrchat_api::sort_items(items);
                drop(data);
            }
        }
        id
    };
    if !file_id.is_empty() && app.read().user.is_some() {
        app.record_upload_match(&asset, &file_id, payload_hash);
    }
    app.notify("remote");
    app.notify("local");
    Ok(Json(json!({ "id": file_id, "tag": tag })))
}

async fn reconcile_mutation<Outcome>(
    app: &App,
    result: anyhow::Result<Outcome>,
) -> ApiResult<Outcome> {
    match result {
        Err(error) if app.read().client == Companion::Vrcxtra => {
            if let Err(refresh) = app.refresh_remote().await {
                tracing::warn!("Couldn’t refresh VRCXtra. {}.", remote_failure(&refresh));
            }
            Err(ApiError::conflict(error.to_string()))
        }
        Err(error) => {
            if let Some(message) = expired_session(&error) {
                app.disconnect(message.into());
                return Err(ApiError::conflict(message));
            }
            Err(error.into())
        }
        Ok(outcome) => Ok(outcome),
    }
}

async fn delete_remote(
    State(app): State<App>,
    Id(id): Id<String>,
    account: Option<Json<Account>>,
) -> ApiResult<Json<Value>> {
    let _operation = app.begin_scope(BusyScope::Remote, "Deleting from VRChat…")?;
    check_account(&app, account.as_deref())?;
    let api = {
        let data = app.read();
        if !data.items.iter().any(|item| item.id == id) {
            return Err(ApiError::not_found(
                "This VRChat item is no longer available.",
            ));
        }
        data.api.clone()
    };
    if let Some(fixture) = &app.fixture {
        let _ = tokio::fs::remove_file(fixture.remote_image(&id)).await;
    } else {
        let api = api.ok_or_else(|| ApiError::conflict("Reconnect to VRChat first."))?;
        reconcile_mutation(&app, api.delete(&id).await).await?;
    }
    Arc::make_mut(&mut app.write().items).retain(|item| item.id != id);
    app.prune_remote_match(&id);
    app.clear_remote_images();
    app.notify("remote");
    app.notify("local");
    Ok(Json(json!({ "id": id })))
}
