use std::{path::PathBuf, sync::Arc, time::Duration};

use axum::http::StatusCode;
use serde_json::{Value, json};
use tokio::sync::broadcast;

use crate::{
    fixture::Mode,
    routes,
    state::{AppState, BusyScope, Event},
};

use super::{app, get, post, request};

#[tokio::test]
async fn parallel_locks_isolate_local_remote_settings_and_update() {
    let loading = app(Mode::Loading);
    let loading_state = get(&loading, "/api/state").await;
    assert_eq!(loading_state["busy"], true);
    assert_eq!(loading_state["localBusy"], true);
    assert_eq!(loading_state["remoteBusy"], true);
    assert_eq!(loading_state["updateBusy"], false);

    let state = AppState::new(Some(Mode::Full), PathBuf::from("fixture.exe")).unwrap();
    let router = routes::router(Arc::clone(&state));

    let remote_guard = state.begin_scope(BusyScope::Remote, "Remote busy").unwrap();
    let snap = get(&router, "/api/state").await;
    assert_eq!(snap["busy"], true);
    assert_eq!(snap["busyMessage"], "Remote busy");
    assert_eq!(snap["remoteBusy"], true);
    assert_eq!(snap["remoteBusyMessage"], "Remote busy");
    assert_eq!(snap["localBusy"], false);
    assert!(snap["localBusyMessage"].is_null());
    assert_eq!(snap["updateBusy"], false);

    let remote_blocked = request(&router, "POST", "/api/remote/refresh", Some(json!({}))).await;
    assert_eq!(remote_blocked.status(), StatusCode::CONFLICT);
    let local_ok = request(&router, "POST", "/api/local/refresh", Some(json!({}))).await;
    assert_eq!(local_ok.status(), StatusCode::OK);
    let settings_ok = request(
        &router,
        "POST",
        "/api/settings",
        Some(json!({ "includeSubfolders": false })),
    )
    .await;
    assert_eq!(settings_ok.status(), StatusCode::OK);

    let local_guard = state.begin_scope(BusyScope::Local, "Local busy").unwrap();
    let both = get(&router, "/api/state").await;
    assert_eq!(both["busy"], true);
    assert_eq!(both["busyMessage"], "Remote busy");
    assert_eq!(both["localBusy"], true);
    assert_eq!(both["localBusyMessage"], "Local busy");
    assert_eq!(both["remoteBusy"], true);

    drop(remote_guard);
    let local_only = get(&router, "/api/state").await;
    assert_eq!(local_only["busy"], true);
    assert_eq!(local_only["busyMessage"], "Local busy");
    assert_eq!(local_only["remoteBusy"], false);
    assert!(local_only["remoteBusyMessage"].is_null());
    assert_eq!(local_only["localBusy"], true);

    let local_blocked = request(&router, "POST", "/api/local/refresh", Some(json!({}))).await;
    assert_eq!(local_blocked.status(), StatusCode::CONFLICT);
    let remote_ok = request(&router, "POST", "/api/remote/refresh", Some(json!({}))).await;
    assert_eq!(remote_ok.status(), StatusCode::OK);

    drop(local_guard);
    let idle = get(&router, "/api/state").await;
    assert_eq!(idle["busy"], false);
    assert!(idle["busyMessage"].is_null());
    assert_eq!(idle["localBusy"], false);
    assert_eq!(idle["remoteBusy"], false);
    assert_eq!(idle["updateBusy"], false);
}

fn find_asset<'list>(listing: &'list Value, name: &str) -> &'list Value {
    listing["assets"]
        .as_array()
        .unwrap()
        .iter()
        .find(|asset| asset["name"] == name)
        .unwrap()
}

#[tokio::test]
async fn full_fixture_matches_remote_items_and_updates_on_upload_and_delete() {
    let router = app(Mode::Full);
    let listing = get(&router, "/api/local/assets").await;

    let moon = find_asset(&listing, "Moon Jelly_auraanimationStyle.png");
    let moon_matches = moon["remoteMatches"].as_array().unwrap();
    assert!(
        moon_matches
            .iter()
            .any(|item| item["id"] == "file_sticker_1" && item["tag"] == "sticker")
    );

    let citrus = find_asset(&listing, "Citrus Slice.png");
    let citrus_matches = citrus["remoteMatches"].as_array().unwrap();
    assert!(
        citrus_matches
            .iter()
            .any(|item| item["id"] == "file_emoji_2" && item["tag"] == "emoji")
    );

    let signal = find_asset(
        &listing,
        "Signal_orbitanimationStyle_9frames_12fps_pingpongloopStyle.png",
    );
    let signal_matches = signal["remoteMatches"].as_array().unwrap();
    assert!(
        signal_matches
            .iter()
            .any(|item| item["id"] == "file_emoji_0" && item["tag"] == "emojianimated")
    );

    let cloud = find_asset(&listing, "Cloud Garden.png");
    assert_eq!(cloud["remoteMatches"], json!([]));
    let cloud_id = cloud["id"].as_str().unwrap().to_owned();

    let uploaded = post(
        &router,
        "/api/upload",
        json!({ "assetId": cloud_id, "kind": "sticker" }),
    )
    .await;
    let uploaded_id = uploaded["id"].as_str().unwrap().to_owned();

    let after_upload = get(&router, "/api/local/assets").await;
    let cloud_after_upload = find_asset(&after_upload, "Cloud Garden.png");
    let uploaded_matches = cloud_after_upload["remoteMatches"].as_array().unwrap();
    assert!(
        uploaded_matches
            .iter()
            .any(|item| item["id"] == uploaded_id && item["tag"] == "sticker")
    );

    let deleted = request(
        &router,
        "DELETE",
        &format!("/api/remote/{uploaded_id}"),
        None,
    )
    .await;
    assert_eq!(deleted.status(), StatusCode::OK);

    let after_delete = get(&router, "/api/local/assets").await;
    let cloud_after_delete = find_asset(&after_delete, "Cloud Garden.png");
    assert_eq!(cloud_after_delete["remoteMatches"], json!([]));
}

async fn expect_local_event(events: &mut broadcast::Receiver<Event>) {
    let received = tokio::time::timeout(Duration::from_secs(2), async {
        while let Ok(event) = events.recv().await {
            if event.kind == "local" {
                return true;
            }
        }
        false
    })
    .await
    .unwrap();
    assert!(received);
}

#[tokio::test]
async fn concurrent_settings_and_root_change_preserve_both_updates() {
    let router = app(Mode::Full);
    let initial = get(&router, "/api/state").await;
    let photos = initial["knownFolders"]["photos"].clone();
    let stickers = initial["knownFolders"]["stickers"].clone();

    let (root_response, settings_response) = tokio::join!(
        request(
            &router,
            "POST",
            "/api/local/select-root",
            Some(json!({ "kind": "photos" })),
        ),
        request(
            &router,
            "POST",
            "/api/settings",
            Some(json!({ "updateCheck": false, "includeSubfolders": false })),
        ),
    );
    assert_eq!(root_response.status(), StatusCode::OK);
    assert_eq!(settings_response.status(), StatusCode::OK);

    let after_select = get(&router, "/api/state").await;
    assert_eq!(after_select["selectedRootKind"], "photos");
    assert_eq!(after_select["localRoot"], photos);
    assert_eq!(after_select["settings"]["localRoot"], photos);
    assert_eq!(after_select["settings"]["updateCheck"], false);
    assert_eq!(after_select["includeSubfolders"], false);

    let (import_response, toggle_response) = tokio::join!(
        request(
            &router,
            "POST",
            "/api/local/import-paths",
            Some(json!({ "paths": [stickers.clone()] })),
        ),
        request(
            &router,
            "POST",
            "/api/settings",
            Some(json!({ "updateCheck": true })),
        ),
    );
    assert_eq!(import_response.status(), StatusCode::OK);
    assert_eq!(toggle_response.status(), StatusCode::OK);

    let after_import = get(&router, "/api/state").await;
    assert_eq!(after_import["localRoot"], stickers);
    assert_eq!(after_import["settings"]["localRoot"], stickers);
    assert_eq!(after_import["settings"]["updateCheck"], true);
    assert_eq!(after_import["includeSubfolders"], false);
}

#[tokio::test]
async fn thumbnails_beating_warmer_emit_local_event_and_populate_matches() {
    let state = AppState::new(Some(Mode::Full), PathBuf::from("fixture.exe")).unwrap();
    state.local_hashes.write().unwrap().clear();
    state.remote_hashes.write().unwrap().clear();
    let router = routes::router(Arc::clone(&state));

    let before = get(&router, "/api/local/assets").await;
    let moon = find_asset(&before, "Moon Jelly_auraanimationStyle.png");
    let citrus = find_asset(&before, "Citrus Slice.png");
    assert_eq!(moon["remoteMatches"], json!([]));
    assert_eq!(citrus["remoteMatches"], json!([]));
    let moon_thumb = moon["thumbUrl"].as_str().unwrap().to_owned();
    let citrus_thumb = citrus["thumbUrl"].as_str().unwrap().to_owned();

    let mut events = state.events.subscribe();
    let local_thumb = request(&router, "GET", &moon_thumb, None).await;
    assert_eq!(local_thumb.status(), StatusCode::OK);
    let remote_thumb = request(&router, "GET", "/api/remote/thumb/file_sticker_1", None).await;
    assert_eq!(remote_thumb.status(), StatusCode::OK);
    expect_local_event(&mut events).await;

    let after_first = get(&router, "/api/local/assets").await;
    let moon_after = find_asset(&after_first, "Moon Jelly_auraanimationStyle.png");
    assert!(
        moon_after["remoteMatches"]
            .as_array()
            .unwrap()
            .iter()
            .any(|item| item["id"] == "file_sticker_1" && item["tag"] == "sticker")
    );

    let remote_second = request(&router, "GET", "/api/remote/thumb/file_emoji_2", None).await;
    assert_eq!(remote_second.status(), StatusCode::OK);
    let local_second = request(&router, "GET", &citrus_thumb, None).await;
    assert_eq!(local_second.status(), StatusCode::OK);
    expect_local_event(&mut events).await;

    let after_second = get(&router, "/api/local/assets").await;
    let citrus_after = find_asset(&after_second, "Citrus Slice.png");
    assert!(
        citrus_after["remoteMatches"]
            .as_array()
            .unwrap()
            .iter()
            .any(|item| item["id"] == "file_emoji_2" && item["tag"] == "emoji")
    );
}

#[tokio::test]
async fn animated_asset_matches_uploaded_sticker_via_dhash() {
    let state = AppState::new(Some(Mode::Full), PathBuf::from("fixture.exe")).unwrap();
    let router = routes::router(Arc::clone(&state));
    let before = get(&router, "/api/local/assets").await;
    let star = find_asset(&before, "Star Burst_confettianimationStyle.gif");
    let star_id = star["id"].as_str().unwrap().to_owned();

    let uploaded = post(
        &router,
        "/api/upload",
        json!({ "assetId": star_id, "kind": "sticker" }),
    )
    .await;
    let sticker_id = uploaded["id"].as_str().unwrap().to_owned();
    state.uploaded_links.write().unwrap().clear();

    let after = get(&router, "/api/local/assets").await;
    let star_after = find_asset(&after, "Star Burst_confettianimationStyle.gif");
    assert!(
        star_after["remoteMatches"]
            .as_array()
            .unwrap()
            .iter()
            .any(|item| item["id"] == sticker_id && item["tag"] == "sticker")
    );
}
