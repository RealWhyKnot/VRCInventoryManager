use std::sync::Arc;

use axum::{
    Json,
    extract::{Path as Id, Query, State},
    http::{HeaderMap, header},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use serde_json::json;
use vrcim_core::{
    image_pipeline::{self, ImageBytes, MAX_SIDE, SpriteSheet, THUMB_SIDE},
    local_assets::LocalAsset,
};

use super::{ApiError, ApiResult, image_response, image_work, local::asset};
use crate::state::{App, local_hash_key, local_sprite_frames, read_asset};

#[derive(Deserialize)]
pub(super) struct SpriteQuery {
    frame: Option<u32>,
    image: Option<String>,
    raw: Option<String>,
}

async fn prepared_gif(app: &App, asset: &LocalAsset) -> ApiResult<Arc<SpriteSheet>> {
    let key = local_hash_key(asset);
    let mut cached = app.gif_preview.lock().await;
    if let Some((previous, sheet)) = cached.as_ref()
        && previous == &key
    {
        return Ok(Arc::clone(sheet));
    }
    let path = asset.path.clone();
    let sheet = image_work(app, move || image_pipeline::gif_sprite_sheet(&path)).await?;
    let sheet = Arc::new(sheet);
    *cached = Some((key, Arc::clone(&sheet)));
    drop(cached);
    Ok(sheet)
}

pub(super) async fn local_sprite(
    State(app): State<App>,
    Id(id): Id<String>,
    Query(query): Query<SpriteQuery>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    let asset = asset(&app, &id)?;
    let gif = if asset.is_gif() {
        Some(prepared_gif(&app, &asset).await?)
    } else {
        None
    };
    let (frames, fps, size) = if let Some(sheet) = &gif {
        (sheet.frames, sheet.fps, Some((MAX_SIDE, MAX_SIDE)))
    } else {
        let frames = local_sprite_frames(&asset)
            .ok_or_else(|| ApiError::not_found("This file has no sprite sheet."))?;
        (
            frames,
            asset.metadata.fps.unwrap_or(1).min(64),
            asset.dimensions,
        )
    };
    let wants_image = headers
        .get(header::ACCEPT)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.starts_with("image/"));
    if query.frame.is_some_and(|index| index >= frames) {
        return Err(ApiError::not_found(
            "This frame is outside the sprite sheet.",
        ));
    }
    if query.frame.is_some() || query.image.is_some() || query.raw.is_some() || wants_image {
        let image = image_work(&app, move || {
            let bytes = match gif {
                Some(sheet) => sheet.png.clone(),
                None => read_asset(&asset.path)?,
            };
            if let Some(index) = query.frame {
                let sheet = image::load_from_memory(&bytes)?;
                return Ok(ImageBytes::png(image_pipeline::frame_png(
                    &sheet, frames, index, THUMB_SIDE,
                )?));
            }
            image_pipeline::web_image(bytes)
        })
        .await?;
        return Ok(image_response(&image));
    }
    let (width, height) =
        size.ok_or_else(|| ApiError::bad("Couldn't read the sprite sheet dimensions."))?;
    let grid = image_pipeline::grid(frames)?;
    Ok(Json(json!({ "frames": frames, "fps": fps,
        "cols": grid, "rows": grid, "width": width, "height": height,
        "imageUrl": format!("/api/local/spritesheet/{id}?image=1") }))
    .into_response())
}
