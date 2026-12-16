use std::{
    path::{Path, PathBuf},
    time::Duration,
};

use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};

use super::KnownFolders;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Companion {
    Vrcx,
    Vrcxtra,
}

impl Companion {
    #[must_use]
    pub fn label(self) -> &'static str {
        match self {
            Self::Vrcx => "VRCX",
            Self::Vrcxtra => "VRCXtra",
        }
    }
}

#[derive(Deserialize)]
struct LibraryPreferences {
    content: Option<Content>,
}

#[derive(Deserialize)]
struct Content {
    folder: Option<PathBuf>,
}

fn setting(path: &Path, sql: &str, key: &str) -> Option<String> {
    let database = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).ok()?;
    database.busy_timeout(Duration::from_millis(250)).ok()?;
    database.query_row(sql, [key], |row| row.get(0)).ok()
}

fn vrcxtra(library: &Path) -> Option<Content> {
    let value = setting(
        library,
        "SELECT value FROM settings_kv WHERE key=?1 AND length(value)<=1048576",
        "app_settings",
    )?;
    serde_json::from_str::<LibraryPreferences>(&value)
        .ok()?
        .content
}

fn vrcx(database: &Path) -> Content {
    let folder = setting(
        database,
        "SELECT value FROM configs WHERE key=?1 AND length(value)<=32768",
        "config:vrcx_usergeneratedcontentpath",
    )
    .map(PathBuf::from);
    Content { folder }
}

pub(super) fn folders(
    client: Companion,
    photos: PathBuf,
    database: &Path,
    library: &Path,
) -> KnownFolders {
    let content = match client {
        Companion::Vrcx => vrcx(database),
        Companion::Vrcxtra => vrcxtra(library).unwrap_or_else(|| vrcx(database)),
    };
    let root = content
        .folder
        .as_deref()
        .filter(|path| path.is_absolute())
        .unwrap_or(&photos);
    KnownFolders {
        emoji: root.join("Emoji"),
        stickers: root.join("Stickers"),
        prints: root.join("Prints"),
        photos,
    }
}

pub(super) fn upgraded(database: PathBuf) -> PathBuf {
    let Some(stem) = database.file_stem() else {
        return database;
    };
    if stem.to_string_lossy().ends_with("-v2") {
        return database;
    }
    let mut name = stem.to_os_string();
    name.push("-v2");
    if let Some(ext) = database.extension() {
        name.push(".");
        name.push(ext);
    }
    let upgraded = database.with_file_name(name);
    if upgraded.is_file() {
        upgraded
    } else {
        database
    }
}
