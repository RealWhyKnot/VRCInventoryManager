use super::{Mode, app};

#[test]
fn pageframe_reads_and_mutates_fixture_api_without_a_window() {
    use pageframe::host::{ColorScheme, HostConfig, HostSession, Url};
    use std::{
        cell::RefCell,
        rc::Rc,
        sync::mpsc,
        time::{Duration, Instant},
    };

    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .unwrap();
    let listener = runtime
        .block_on(tokio::net::TcpListener::bind("127.0.0.1:0"))
        .unwrap();
    let url = Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
    let router = app(Mode::Empty);
    let _server = runtime.spawn(async move { axum::serve(listener, router).await });
    let (woke, wakes) = mpsc::channel();
    let config = HostConfig::url(url)
        .color_scheme(ColorScheme::Dark)
        .wake(move || {
            let _ = woke.send(());
        });
    let mut session = HostSession::new(config).unwrap();
    let posts = Rc::new(RefCell::new(Vec::new()));
    let collected = Rc::clone(&posts);
    session.on_post_message(move |message| collected.borrow_mut().push(message.to_owned()));
    session.eval(
        r#"
        fetch('/api/state').then(response => response.json()).then(async state => {
            const settings = document.querySelector('#studio-actions [data-key="settings"]');
            settings.dispatchEvent(new MouseEvent('click'));
            const settingsOpen = document.getElementById('settings-dialog').open;
            const response = await fetch('/api/local/select-root', {
                method: 'POST', headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({kind:'photos'})
            });
            const next = await response.json();
            ipc.postMessage(
                ['fixture', state.selectedRootKind, next.selectedRootKind, settingsOpen].join(':')
            );
        }).catch(error => ipc.postMessage('fixture-error:' + error.message));
    "#,
    );
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        session.poll();
        if !posts.borrow().is_empty() {
            break;
        }
        let now = Instant::now();
        let remaining = deadline.saturating_duration_since(now);
        assert!(
            !remaining.is_zero(),
            "page script did not post a message within 30 seconds"
        );
        let wait = session.next_wake().map_or(remaining, |at| {
            at.saturating_duration_since(now).min(remaining)
        });
        assert!(
            !matches!(
                wakes.recv_timeout(wait),
                Err(mpsc::RecvTimeoutError::Disconnected)
            ),
            "the page session dropped its wake callback"
        );
    }
    assert!(
        posts
            .borrow()
            .iter()
            .any(|message| message == "fixture:emoji:photos:true"),
        "{:?}. Script errors: {:?}",
        posts.borrow(),
        session.document_mut().take_js_errors()
    );
}
