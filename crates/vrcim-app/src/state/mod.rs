use std::{
    collections::HashMap,
    fs,
    num::NonZeroUsize,
    path::{Path, PathBuf},
    sync::{
        Arc, RwLock, RwLockReadGuard, RwLockWriteGuard,
        atomic::{AtomicBool, Ordering},
    },
    time::Instant,
};

use anyhow::Result;
use serde::Serialize;
use tokio::sync::{Mutex, MutexGuard, Semaphore, broadcast, watch};
use vrcim_core::{
    image_pipeline::{ImageCache, SpriteSheet},
    local_assets::{self, LocalAsset},
    paths::{Companion, KnownFolders, UserPaths, read_vrcx_version},
    settings::{Settings, SettingsStore},
    updater::{Release, Updater},
    vrchat_api::{HttpError, RemoteItem, User},
};

use crate::{
    VERSION,
    fixture::{Fixture, Mode},
    inventory::{InventoryApi, default_client},
    routes::{ApiError, ApiResult},
};

mod connection;
mod images;
mod matching;
mod snapshot;

pub(crate) use matching::{
    RemoteMatchView, local_hash_key, local_sprite_frames, remote_hash_key, remote_sprite_frames,
};
pub(crate) use snapshot::Snapshot;
pub(crate) use vrcim_core::paths::{RootKind, same_path};

pub(crate) type App = Arc<AppState>;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum BusyScope {
    Local,
    Remote,
    Update,
    Settings,
}

pub(crate) struct AppState {
    pub paths: UserPaths,
    pub store: Option<SettingsStore>,
    pub updater: Updater,
    pub fixture: Option<Fixture>,
    pub local_thumbs: ImageCache,
    pub gif_preview: Mutex<Option<(String, Arc<SpriteSheet>)>>,
    pub remote_thumbs: ImageCache,
    remote_previews: ImageCache,
    downloads: [Mutex<()>; matching::MAX_WARM_REMOTE],
    pub image_gate: Semaphore,
    pub events: broadcast::Sender<Event>,
    pub shutdown: watch::Sender<bool>,
    pub local_hashes: RwLock<HashMap<String, u64>>,
    pub remote_hashes: RwLock<HashMap<String, u64>>,
    pub uploaded_links: RwLock<HashMap<String, Vec<String>>>,
    match_dirty: AtomicBool,
    data: RwLock<Data>,
    local_gate: Mutex<()>,
    remote_gate: Mutex<()>,
    update_gate: Mutex<()>,
    settings_gate: Mutex<()>,
    settings_write_lock: std::sync::Mutex<()>,
    warm_gate: Mutex<()>,
}

pub(crate) struct Data {
    pub known: KnownFolders,
    pub kind: RootKind,
    pub root: PathBuf,
    pub assets: Arc<Vec<LocalAsset>>,
    pub imported: Vec<PathBuf>,
    pub settings: Settings,
    pub local_busy: Option<String>,
    pub remote_busy: Option<String>,
    pub update_busy: Option<String>,
    pub user: Option<User>,
    pub auth_error: Option<String>,
    pub version: String,
    pub client: Companion,
    pub api: Option<InventoryApi>,
    pub items: Arc<Vec<RemoteItem>>,
    pub update: Option<Release>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Event {
    #[serde(rename = "type")]
    pub kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progress: Option<f64>,
}

fn restored_root(
    settings: &Settings,
    known: &KnownFolders,
    classic: &KnownFolders,
) -> (RootKind, PathBuf) {
    let saved = PathBuf::from(&settings.local_root);
    let kind = if settings.local_root.trim().is_empty() {
        RootKind::Emoji
    } else {
        settings.local_source.unwrap_or_else(|| {
            let original = KnownFolders::from_photos(known.photos.clone());
            [known, classic, &original]
                .into_iter()
                .map(|folders| RootKind::from_path(&saved, folders))
                .find(|kind| *kind != RootKind::Custom)
                .unwrap_or(RootKind::Custom)
        })
    };
    let root = kind.path(known).map_or_else(
        || std::path::absolute(&saved).unwrap_or(saved),
        Path::to_path_buf,
    );
    (kind, root)
}

impl AppState {
    pub(crate) fn new(mode: Option<Mode>, executable: PathBuf) -> Result<App> {
        Self::with_client(mode, executable, None)
    }

    pub(crate) fn with_client(
        mode: Option<Mode>,
        executable: PathBuf,
        requested: Option<Companion>,
    ) -> Result<App> {
        let paths = UserPaths::current();
        let fixture = mode.map(Fixture::new).transpose()?;
        let store = fixture
            .is_none()
            .then(|| SettingsStore::new(paths.roaming().join("settings.json")));
        let settings = store
            .as_ref()
            .map_or_else(Settings::default, SettingsStore::load);
        let classic = paths.resolve();
        let client = requested.or(settings.client).unwrap_or_else(|| {
            if fixture.is_some() {
                Companion::Vrcx
            } else {
                default_client(&paths, &classic.database)
            }
        });
        let known = if let Some(fixture) = &fixture {
            fixture.folders.clone()
        } else if client == Companion::Vrcxtra {
            paths.resolve_for(client).folders
        } else {
            classic.folders.clone()
        };
        let (kind, root) = restored_root(&settings, &known, &classic.folders);
        let assets = if fixture.is_some() {
            local_assets::scan(&root, false)
        } else {
            Vec::new()
        };
        let items = fixture
            .as_ref()
            .map(Fixture::inventory)
            .transpose()?
            .unwrap_or_default();
        let version = if client == Companion::Vrcxtra {
            client.label().to_owned()
        } else if fixture.is_some() {
            "VRCX/2026.11.20".into()
        } else {
            read_vrcx_version(&classic.version)
        };
        let user = fixture.as_ref().and_then(Fixture::user);
        let auth_error = fixture
            .as_ref()
            .and_then(|fixture| fixture.auth_error(client));
        let update = fixture.as_ref().and_then(Fixture::release);
        let loading = mode == Some(Mode::Loading);
        let cache = |capacity| {
            ImageCache::new(
                NonZeroUsize::new(capacity).expect("cache capacity is greater than zero"),
            )
        };
        let updater = Updater::new(executable, paths.local(), VERSION)?;
        let app = Arc::new(Self {
            paths,
            store,
            updater,
            fixture,
            gif_preview: Mutex::new(None),
            local_thumbs: cache(512),
            remote_thumbs: cache(128),
            remote_previews: cache(16),
            downloads: std::array::from_fn(|_| Mutex::new(())),
            image_gate: Semaphore::new(8),
            events: broadcast::channel(128).0,
            shutdown: watch::channel(false).0,
            local_hashes: RwLock::new(HashMap::new()),
            remote_hashes: RwLock::new(HashMap::new()),
            uploaded_links: RwLock::new(HashMap::new()),
            match_dirty: AtomicBool::new(false),
            data: RwLock::new(Data {
                known,
                kind,
                root,
                assets: Arc::new(assets),
                imported: Vec::new(),
                settings,
                local_busy: loading.then(|| "Loading saved images…".into()),
                remote_busy: loading.then(|| "Loading VRChat inventory…".into()),
                update_busy: None,
                user,
                auth_error,
                version,
                client,
                api: None,
                items: Arc::new(items),
                update,
            }),
            local_gate: Mutex::new(()),
            remote_gate: Mutex::new(()),
            update_gate: Mutex::new(()),
            settings_gate: Mutex::new(()),
            settings_write_lock: std::sync::Mutex::new(()),
            warm_gate: Mutex::new(()),
        });
        if app.fixture.is_some() && mode != Some(Mode::Loading) {
            app.prewarm_fixture_hashes();
        }
        Ok(app)
    }

    pub(crate) fn read(&self) -> RwLockReadGuard<'_, Data> {
        self.data
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub(crate) fn write(&self) -> RwLockWriteGuard<'_, Data> {
        self.data
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub(crate) fn notify(&self, kind: &'static str) {
        let _ = self.events.send(Event {
            kind,
            progress: None,
        });
    }

    pub(crate) fn progress(&self, progress: f64) {
        let _ = self.events.send(Event {
            kind: "update-progress",
            progress: Some(progress),
        });
    }

    pub(crate) fn begin_scope(&self, scope: BusyScope, message: &str) -> ApiResult<Operation<'_>> {
        let gate = match scope {
            BusyScope::Local => &self.local_gate,
            BusyScope::Remote => &self.remote_gate,
            BusyScope::Update => &self.update_gate,
            BusyScope::Settings => &self.settings_gate,
        };
        let Ok(guard) = gate.try_lock() else {
            return Err(ApiError::conflict("Another operation is in progress."));
        };
        if self
            .fixture
            .as_ref()
            .is_some_and(|fixture| fixture.mode == Mode::Loading)
        {
            return Err(ApiError::conflict("The inventory is still loading."));
        }
        match scope {
            BusyScope::Local => {
                self.write().local_busy = Some(message.into());
                self.notify("state");
            }
            BusyScope::Remote => {
                self.write().remote_busy = Some(message.into());
                self.notify("state");
            }
            BusyScope::Update => {
                self.write().update_busy = Some(message.into());
                self.notify("state");
            }
            BusyScope::Settings => {}
        }
        Ok(Operation {
            app: self,
            scope,
            _guard: guard,
        })
    }

    fn save(&self, settings: &Settings) -> Result<()> {
        if let Some(store) = &self.store {
            store.save(settings)?;
        }
        Ok(())
    }

    pub(crate) fn update_settings(&self, mutate: impl FnOnce(&mut Settings)) -> Result<Settings> {
        let _guard = self
            .settings_write_lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut settings = self.read().settings.clone();
        mutate(&mut settings);
        self.save(&settings)?;
        self.write().settings = settings.clone();
        Ok(settings)
    }

    pub(crate) async fn startup(self: App) {
        if self.fixture.is_some() {
            return;
        }
        let local_task = async {
            let Ok(_guard) = self.begin_scope(BusyScope::Local, "Scanning local files…") else {
                return;
            };
            let (root, excluded) = {
                let data = self.read();
                (data.root.clone(), same_path(&data.root, &data.known.photos))
            };
            if let Ok(assets) = self.scan(root, excluded, Vec::new()).await {
                self.write().assets = Arc::new(assets);
                self.notify("local");
                Arc::clone(&self).warm_match_hashes();
            } else {
                tracing::warn!("Could not scan the local folder.");
            }
        };
        let remote_task = async {
            let Ok(_guard) = self.begin_scope(BusyScope::Remote, "Connecting to VRChat…") else {
                return;
            };
            self.reconnect().await;
            Arc::clone(&self).warm_match_hashes();
        };
        tokio::join!(local_task, remote_task);
        self.updater.clean_up().await;
        let enabled = self.read().settings.update_check;
        if enabled && self.check_update(false).await.is_err() {
            tracing::warn!("Could not check for an update.");
        }
    }

    pub(crate) async fn scan(
        &self,
        root: PathBuf,
        excluded: bool,
        imported: Vec<PathBuf>,
    ) -> Result<Vec<LocalAsset>> {
        let started = Instant::now();
        let assets = tokio::task::spawn_blocking(move || {
            let mut assets = local_assets::scan(&root, excluded);
            let mut existing: std::collections::HashSet<_> =
                assets.iter().map(|asset| asset.id.clone()).collect();
            for path in imported {
                if let Some(asset) = LocalAsset::read(&path, &root)
                    && existing.insert(asset.id.clone())
                {
                    assets.push(asset);
                }
            }
            local_assets::sort_assets(&mut assets);
            assets
        })
        .await?;
        tracing::debug!(
            images = assets.len(),
            elapsed_ms = started.elapsed().as_millis(),
            "Scanned the local folder."
        );
        Ok(assets)
    }

    fn notify_remote_updated(&self) {
        self.notify("remote");
        if !self.read().assets.is_empty() {
            self.match_dirty.store(true, Ordering::Release);
            self.notify("local");
        }
    }

    pub(crate) async fn check_update(&self, manual: bool) -> Result<()> {
        let skipped = self.read().settings.skipped_update.clone();
        let offer = if let Some(fixture) = &self.fixture {
            fixture
                .release()
                .filter(|offer| manual || Some(offer.tag.as_str()) != skipped.as_deref())
        } else {
            self.updater
                .find(if manual { None } else { skipped.as_deref() })
                .await?
        };
        self.write().update = offer;
        self.notify("update");
        Ok(())
    }

    pub(crate) async fn import_paths(
        &self,
        paths: Vec<PathBuf>,
    ) -> ApiResult<Option<(String, String)>> {
        if paths.len() > 256 {
            return Err(ApiError::bad("Choose up to 256 files or folders at once."));
        }
        let mut files = Vec::new();
        let mut directories = Vec::new();
        for path in paths {
            if !path.is_absolute() {
                return Err(ApiError::bad("Choose an absolute file or folder path."));
            }
            if path.is_file() {
                files.push(path);
            } else if path.is_dir() {
                directories.push(path);
            }
        }
        if files.is_empty() && directories.is_empty() {
            return Err(ApiError::bad(
                "None of the selected files or folders are available.",
            ));
        }
        let (mut root, mut kind, mut imported, known) = {
            let data = self.read();
            (
                data.root.clone(),
                data.kind,
                data.imported.clone(),
                data.known.clone(),
            )
        };
        let has_directory = !directories.is_empty();
        if let Some(folder) = directories.first() {
            root = folder.clone();
            kind = RootKind::from_path(&root, &known);
            imported.clear();
        }
        for folder in directories.into_iter().skip(1) {
            files.extend(
                self.scan(folder, false, Vec::new())
                    .await?
                    .into_iter()
                    .map(|asset| asset.path),
            );
        }
        if files.iter().any(|file| !valid_image_path(file)) {
            files.retain(|file| valid_image_path(file));
        }
        if files.is_empty() && !has_directory {
            return Err(ApiError::bad("Choose a supported image file."));
        }
        let first = files.first().cloned();
        imported.extend(files);
        imported.sort_unstable();
        imported.dedup();
        let assets = self
            .scan(
                root.clone(),
                same_path(&root, &known.photos),
                imported.clone(),
            )
            .await?;
        let selection = first.and_then(|path| {
            assets
                .iter()
                .find(|asset| same_path(&asset.path, &path))
                .map(|asset| (asset.id.clone(), asset.relative_dir.clone()))
        });
        let local_root = root.to_string_lossy().into_owned();
        self.update_settings(|settings| {
            settings.local_root = local_root;
            settings.local_source = Some(kind);
        })?;
        let mut data = self.write();
        data.root = root;
        data.kind = kind;
        data.assets = Arc::new(assets);
        data.imported = imported;
        drop(data);
        self.local_thumbs.clear();
        self.notify("local");
        Ok(selection)
    }
}

pub(crate) fn expired_session(error: &anyhow::Error) -> Option<&'static str> {
    (error.downcast_ref::<HttpError>()?.status == reqwest::StatusCode::UNAUTHORIZED)
        .then_some("Sign in to VRChat in VRCX, then reconnect.")
}

pub(crate) fn remote_failure(error: &anyhow::Error) -> String {
    if let Some(error) = error.downcast_ref::<HttpError>() {
        return format!("VRChat request failed with HTTP {}", error.status.as_u16());
    }
    "Couldn't complete the VRChat request".into()
}

fn valid_image_path(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| {
            matches!(
                ext.to_ascii_lowercase().as_str(),
                "png" | "gif" | "jpg" | "jpeg" | "bmp" | "tif" | "tiff"
            )
        })
}

pub(crate) struct Operation<'app> {
    app: &'app AppState,
    scope: BusyScope,
    _guard: MutexGuard<'app, ()>,
}

impl Drop for Operation<'_> {
    fn drop(&mut self) {
        match self.scope {
            BusyScope::Local => {
                self.app.write().local_busy = None;
                self.app.notify("state");
            }
            BusyScope::Remote => {
                self.app.write().remote_busy = None;
                self.app.notify("state");
            }
            BusyScope::Update => {
                self.app.write().update_busy = None;
                self.app.notify("state");
            }
            BusyScope::Settings => {}
        }
    }
}

pub(crate) fn read_asset(path: &Path) -> Result<Vec<u8>> {
    use std::io::Read;
    let mut data = Vec::new();
    let limit = 64 * 1024 * 1024;
    fs::File::open(path)?
        .take(limit + 1)
        .read_to_end(&mut data)?;
    anyhow::ensure!(
        u64::try_from(data.len())? <= limit,
        "This image is too large to preview."
    );
    Ok(data)
}
