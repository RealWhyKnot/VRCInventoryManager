use std::{
    hash::{DefaultHasher, Hash, Hasher},
    path::{Path, PathBuf},
    sync::Arc,
};

use axum::{
    Json, Router,
    extract::{Path as Id, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use vrcim_core::{
    image_pipeline::{self, ImageBytes},
    local_assets::{self, LocalAsset},
    vrchat_api::{UploadKind, UploadPayload},
};

use crate::state::{
    App, BusyScope, RemoteMatchView, RootKind, Snapshot, local_hash_key, local_sprite_frames,
    read_asset, same_path,
};

use super::{ApiError, ApiResult, image_response, image_work};

pub(super) fn router() -> Router<App> {
    Router::new()
        .route("/api/local/assets", get(local_assets_route))
        .route("/api/local/thumb/{id}", get(local_thumb))
        .route("/api/local/preview/{id}", get(local_preview))
        .route(
            "/api/local/spritesheet/{id}",
            get(super::sprites::local_sprite),
        )
        .route("/api/local/select-root", post(select_root))
        .route("/api/local/browse", post(browse))
        .route("/api/local/open-image", post(open_image))
        .route("/api/local/refresh", post(refresh_local))
        .route("/api/local/import-paths", post(import_paths))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AssetFilter {
    #[serde(default)]
    folder: String,
    #[serde(default)]
    query: String,
    include_subfolders: Option<bool>,
    animation: Option<AnimationFilter>,
    limit: Option<usize>,
    after: Option<String>,
    before: Option<String>,
    anchor: Option<String>,
    selected_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum AnimationFilter {
    Animated,
    Still,
}

impl AssetFilter {
    fn range(&self, matches: &[&LocalAsset]) -> ApiResult<std::ops::Range<usize>> {
        let total = matches.len();
        let limit = self.limit.unwrap_or(total);
        if self.limit.is_some() && !(1..=288).contains(&limit) {
            return Err(ApiError::bad("Choose between 1 and 288 images."));
        }
        let position = |id: &str| matches.iter().position(|asset| asset.id == id);
        let missing = || ApiError::conflict("The folder changed. Refresh it to keep browsing.");
        let start = match (
            self.after.as_deref(),
            self.before.as_deref(),
            self.anchor.as_deref(),
        ) {
            (None, None, None) => 0,
            (Some(id), None, None) => position(id).ok_or_else(missing)? + 1,
            (None, Some(id), None) => {
                let end = position(id).ok_or_else(missing)?;
                return Ok(end.saturating_sub(limit)..end);
            }
            (None, None, Some("last")) => total.saturating_sub(limit),
            (None, None, Some(id)) => position(id).unwrap_or(0).min(total.saturating_sub(limit)),
            _ => return Err(ApiError::bad("Choose one position in the folder.")),
        };
        Ok(start..start.saturating_add(limit).min(total))
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalAssetView<'asset> {
    id: &'asset str,
    name: &'asset str,
    instance: Option<&'asset local_assets::InstanceImage>,
    path: &'asset Path,
    relative_dir: &'asset str,
    bucket: &'asset str,
    ext: &'asset str,
    size_bytes: u64,
    size_text: String,
    modified_ms: i64,
    width: Option<u32>,
    height: Option<u32>,
    is_animated: bool,
    is_gif: bool,
    is_sprite_sheet: bool,
    frames: Option<u32>,
    fps: Option<u32>,
    animation_style: &'asset str,
    loop_style: &'asset str,
    thumb_url: String,
    preview_url: String,
    sprite_sheet_url: Option<String>,
    remote_matches: Vec<RemoteMatchView>,
}

impl<'asset> LocalAssetView<'asset> {
    fn from_asset(
        asset: &'asset LocalAsset,
        folder: u64,
        remote_matches: Vec<RemoteMatchView>,
    ) -> Self {
        Self {
            id: &asset.id,
            name: &asset.name,
            instance: asset.instance.as_ref(),
            path: &asset.path,
            relative_dir: &asset.relative_dir,
            bucket: &asset.bucket,
            ext: &asset.ext,
            size_bytes: asset.size_bytes,
            size_text: asset.size_text(),
            modified_ms: asset.modified_ms,
            width: asset.dimensions.map(|(width, _)| width),
            height: asset.dimensions.map(|(_, height)| height),
            is_animated: asset.is_animated(),
            is_gif: asset.is_gif(),
            is_sprite_sheet: asset.is_sprite_sheet(),
            frames: asset.metadata.frames,
            fps: asset.metadata.fps,
            animation_style: asset.metadata.animation_style,
            loop_style: asset.metadata.loop_style,
            thumb_url: format!("/api/local/thumb/{}?folder={folder}", asset.id),
            preview_url: format!("/api/local/preview/{}", asset.id),
            sprite_sheet_url: asset
                .is_animated()
                .then(|| format!("/api/local/spritesheet/{}", asset.id)),
            remote_matches,
        }
    }
}

fn folder_key(root: &Path) -> u64 {
    let mut key = DefaultHasher::new();
    root.hash(&mut key);
    key.finish()
}

async fn local_assets_route(
    State(app): State<App>,
    Query(query): Query<AssetFilter>,
) -> ApiResult<Json<Value>> {
    let (root, assets, items, include) = {
        let data = app.read();
        (
            data.root.clone(),
            Arc::clone(&data.assets),
            Arc::clone(&data.items),
            query
                .include_subfolders
                .unwrap_or(data.settings.include_subfolders),
        )
    };
    if query.query.len() > 1024 || query.folder.len() > 4096 {
        return Err(ApiError::bad("The folder or search text is too long."));
    }
    let relative_folder = Path::new(&query.folder)
        .strip_prefix(&root)
        .ok()
        .and_then(Path::to_str)
        .unwrap_or(&query.folder);
    let search = local_assets::Search::new(relative_folder, &query.query, include);
    let matches: Vec<_> = assets
        .iter()
        .filter(|asset| match query.animation {
            Some(AnimationFilter::Animated) => asset.is_animated(),
            Some(AnimationFilter::Still) => !asset.is_animated(),
            None => true,
        })
        .filter(|asset| search.matches(asset))
        .collect();
    let range = query.range(&matches)?;
    let matched_assets = &matches[range.clone()];
    let next = matched_assets
        .last()
        .filter(|_| range.end < matches.len())
        .map(|asset| &asset.id);
    let previous = matched_assets
        .first()
        .filter(|_| range.start > 0)
        .map(|asset| &asset.id);
    let offscreen = query
        .selected_id
        .as_ref()
        .and_then(|id| matches.iter().position(|asset| asset.id == *id))
        .filter(|index| !range.contains(index))
        .map(|index| matches[index]);
    let visible: Vec<_> = matched_assets.iter().copied().chain(offscreen).collect();
    let remote_matches = app.match_remote_items(&visible, &items);
    let folder = folder_key(&root);
    let filtered: Vec<_> = visible
        .iter()
        .zip(remote_matches)
        .map(|(asset, matches)| LocalAssetView::from_asset(asset, folder, matches))
        .collect();
    let tree = local_assets::folder_tree(&root, &assets);
    Ok(Json(json!({
        "root": root,
        "totalCount": assets.len(),
        "folders": [tree],
        "assets": &filtered[..range.len()],
        "offscreen": filtered.get(range.len()),
        "matchedCount": matches.len(),
        "start": range.start,
        "nextCursor": next,
        "previousCursor": previous
    })))
}

pub(super) fn asset(app: &App, id: &str) -> ApiResult<LocalAsset> {
    find_asset(&app.read().assets, id)
}

fn find_asset(assets: &[LocalAsset], id: &str) -> ApiResult<LocalAsset> {
    assets
        .iter()
        .find(|asset| asset.id == id)
        .cloned()
        .ok_or_else(|| ApiError::not_found("This image is no longer in the selected folder."))
}

#[derive(Deserialize)]
struct ThumbnailQuery {
    folder: Option<u64>,
}

async fn local_thumb(
    State(app): State<App>,
    Id(id): Id<String>,
    Query(query): Query<ThumbnailQuery>,
) -> ApiResult<Response> {
    let asset = {
        let data = app.read();
        if query
            .folder
            .is_some_and(|key| key != folder_key(&data.root))
        {
            return Ok(StatusCode::NO_CONTENT.into_response());
        }
        find_asset(&data.assets, &id)?
    };
    let key = local_hash_key(&asset);
    if let Some(image) = app.local_thumbs.get(&key) {
        return Ok(image_response(&image));
    }
    let is_animated = asset.is_animated();
    let (image, hash) = image_work(&app, move || {
        let source = read_asset(&asset.path)?;
        image_pipeline::thumbnail_with_hash(&source, local_sprite_frames(&asset))
    })
    .await?;
    if let Some(hash) = hash
        && app.record_local_hash(key.clone(), hash)
    {
        app.notify_local_hash_match(is_animated, hash);
    }
    let image = app.local_thumbs.insert(key, image);
    Ok(image_response(&image))
}

#[derive(Deserialize)]
struct PreviewQuery {
    sticker: Option<bool>,
}

async fn local_preview(
    State(app): State<App>,
    Id(id): Id<String>,
    Query(query): Query<PreviewQuery>,
) -> ApiResult<Response> {
    let asset = asset(&app, &id)?;
    let image = image_work(&app, move || {
        if query.sticker == Some(true) {
            let payload = UploadPayload::prepare(&asset, UploadKind::Sticker, None, None, None)?;
            return Ok(ImageBytes::png(payload.png));
        }
        image_pipeline::web_image(read_asset(&asset.path)?)
    })
    .await?;
    Ok(image_response(&image))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SelectRoot {
    kind: RootKind,
    path: Option<PathBuf>,
    include_subfolders: Option<bool>,
}

async fn select_root(
    State(app): State<App>,
    Json(request): Json<SelectRoot>,
) -> ApiResult<Json<Snapshot>> {
    change_root(&app, request).await?;
    Ok(Json(app.snapshot()))
}

async fn change_root(app: &App, request: SelectRoot) -> ApiResult<()> {
    let _operation = app.begin_scope(BusyScope::Local, "Scanning images…")?;
    scan_root(app, request).await
}

async fn scan_root(app: &App, request: SelectRoot) -> ApiResult<()> {
    let client = app.read().client;
    let known = app.folders_for(client).await?;
    let (root, exclude, imported) = {
        let data = app.read();
        let root = if let Some(path) = request.kind.path(&known) {
            path.to_owned()
        } else if let Some(path) = request.path {
            if !path.is_absolute() || !path.is_dir() {
                return Err(ApiError::bad("Choose an existing folder."));
            }
            std::path::absolute(path)?
        } else if data.kind == RootKind::Custom {
            data.root.clone()
        } else {
            return Err(ApiError::bad("Choose a folder first."));
        };
        let imported = if same_path(&root, &data.root) {
            data.imported.clone()
        } else {
            Vec::new()
        };
        let exclude = same_path(&root, &known.photos);
        drop(data);
        (root, exclude, imported)
    };
    let assets = app.scan(root.clone(), exclude, imported.clone()).await?;
    let local_root = root.to_string_lossy().into_owned();
    let include_subfolders = request.include_subfolders;
    app.update_settings(|settings| {
        settings.local_root = local_root;
        settings.local_source = Some(request.kind);
        if let Some(include_subfolders) = include_subfolders {
            settings.include_subfolders = include_subfolders;
        }
    })?;
    let mut data = app.write();
    data.kind = request.kind;
    data.known = known;
    data.root = root;
    data.assets = Arc::new(assets);
    data.imported = imported;
    drop(data);
    app.local_thumbs.clear();
    app.notify("local");
    Arc::clone(app).warm_match_hashes();
    Ok(())
}

async fn refresh_local(State(app): State<App>) -> ApiResult<Json<Snapshot>> {
    let (kind, root) = {
        let data = app.read();
        (data.kind, data.root.clone())
    };
    change_root(
        &app,
        SelectRoot {
            kind,
            path: Some(root),
            include_subfolders: None,
        },
    )
    .await?;
    Ok(Json(app.snapshot()))
}

async fn browse(State(app): State<App>) -> ApiResult<Json<Value>> {
    let folder = {
        let _operation = app.begin_scope(BusyScope::Local, "Choosing a folder…")?;
        let folder = if app.fixture.is_some() {
            Some(app.read().known.photos.clone())
        } else {
            let root = app.read().root.clone();
            tokio::task::spawn_blocking(move || pick_folder(&root)).await?
        };
        if let Some(path) = &folder {
            scan_root(
                &app,
                SelectRoot {
                    kind: RootKind::Custom,
                    path: Some(path.clone()),
                    include_subfolders: None,
                },
            )
            .await?;
        }
        folder
    };
    let mut response = serde_json::to_value(app.snapshot()).map_err(anyhow::Error::from)?;
    response["cancelled"] = Value::Bool(folder.is_none());
    response["path"] = serde_json::to_value(folder).map_err(anyhow::Error::from)?;
    Ok(Json(response))
}

#[cfg(windows)]
fn pick_folder(root: &Path) -> Option<PathBuf> {
    rfd::FileDialog::new()
        .set_title("Choose an image folder")
        .set_directory(root)
        .pick_folder()
}

#[cfg(not(windows))]
fn pick_folder(_: &Path) -> Option<PathBuf> {
    None
}

#[cfg(windows)]
fn pick_image(root: &Path) -> Option<PathBuf> {
    rfd::FileDialog::new()
        .set_title("Open image")
        .set_directory(root)
        .add_filter(
            "Images",
            &["png", "gif", "jpg", "jpeg", "bmp", "tif", "tiff"],
        )
        .pick_file()
}

#[cfg(not(windows))]
fn pick_image(_: &Path) -> Option<PathBuf> {
    None
}

async fn open_image(State(app): State<App>) -> ApiResult<Json<Value>> {
    let selection = {
        let _operation = app.begin_scope(BusyScope::Local, "Choosing an image…")?;
        let path = if app.fixture.is_some() {
            app.read().assets.first().map(|asset| asset.path.clone())
        } else {
            let root = app.read().root.clone();
            tokio::task::spawn_blocking(move || pick_image(&root)).await?
        };
        match path {
            Some(path) => app.import_paths(vec![path]).await?,
            None => None,
        }
    };
    import_response(&app, selection)
}

#[derive(Deserialize)]
struct ImportPaths {
    paths: Vec<PathBuf>,
}

async fn import_paths(
    State(app): State<App>,
    Json(request): Json<ImportPaths>,
) -> ApiResult<Json<Value>> {
    let selection = {
        let _operation = app.begin_scope(BusyScope::Local, "Importing images…")?;
        app.import_paths(request.paths).await?
    };
    import_response(&app, selection)
}

fn import_response(app: &App, selection: Option<(String, String)>) -> ApiResult<Json<Value>> {
    let (imported_id, folder) = selection.unzip();
    Arc::clone(app).warm_match_hashes();
    let mut response = serde_json::to_value(app.snapshot()).map_err(anyhow::Error::from)?;
    response["importedId"] = json!(imported_id);
    response["importedFolder"] = json!(folder);
    Ok(Json(response))
}
