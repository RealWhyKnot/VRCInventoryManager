use std::{ffi::c_void, path::PathBuf, sync::Arc};

use anyhow::{Context, Result, ensure};
use pageframe::host::{
    ColorScheme, HostConfig, HostEvent, HostInputEvent, PageframeHost, Url, WinitInput, same_origin,
};
use windows::Win32::{
    Foundation::{COLORREF, HWND},
    Graphics::{
        Dwm::{DWMWA_USE_IMMERSIVE_DARK_MODE, DwmSetWindowAttribute},
        Gdi::CreateSolidBrush,
    },
    UI::WindowsAndMessaging::{GCLP_HBRBACKGROUND, SetClassLongPtrW},
};
use winit::{
    application::ApplicationHandler,
    data_transfer::{DataTransferId, TypeHint},
    dpi::{LogicalPosition, LogicalSize, PhysicalPosition},
    event::WindowEvent,
    event_loop::{ActiveEventLoop, AsyncRequestSerial, ControlFlow, DndAction, EventLoop},
    icon::RgbaIcon,
    raw_window_handle::{HasWindowHandle, RawWindowHandle},
    window::{
        ImeCapabilities, ImeEnableRequest, ImeRequest, ImeRequestData, Theme, Window,
        WindowAttributes, WindowId,
    },
};

use crate::state::App;

type View = PageframeHost<Box<dyn Window>>;

pub(crate) fn run(url: &str, app: App, runtime: tokio::runtime::Handle) -> Result<()> {
    let mut event_loop = EventLoop::new()?;
    let url = Url::parse(url)?;
    let mut host = Desktop {
        app,
        runtime,
        url,
        view: None,
        error: None,
        input: WinitInput::new(),
        drag: FileDrag::new(),
        drop_request: None,
    };
    event_loop
        .run_on_demand_ext()
        .context("Couldn't start the desktop event loop.")?
        .run_app_on_demand(&mut host)?;
    host.error.map_or(Ok(()), Err)
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum DragKind {
    Files,
    Other,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum DragStep {
    None,
    Hover(PhysicalPosition<f64>),
    Leave,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum DropStep {
    Fetch(PhysicalPosition<f64>),
    Leave,
    None,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum DragState<Id> {
    PendingFiles(Id),
    HoveringFiles {
        id: Id,
        at: PhysicalPosition<f64>,
        accepted: bool,
    },
    Ignored(Id),
}

pub(crate) struct FileDrag<Id = DataTransferId> {
    state: Option<DragState<Id>>,
}

impl<Id: Copy + PartialEq> FileDrag<Id> {
    pub(crate) const fn new() -> Self {
        Self { state: None }
    }

    pub(crate) fn enter(
        &mut self,
        id: Id,
        kind: DragKind,
        position: Option<PhysicalPosition<f64>>,
    ) -> DragStep {
        let was_hovering = matches!(self.state, Some(DragState::HoveringFiles { .. }));
        match kind {
            DragKind::Files => {
                self.state = Some(DragState::PendingFiles(id));
                match position {
                    Some(at) => DragStep::Hover(at),
                    None if was_hovering => DragStep::Leave,
                    None => DragStep::None,
                }
            }
            DragKind::Other => {
                self.state = Some(DragState::Ignored(id));
                if was_hovering {
                    DragStep::Leave
                } else {
                    DragStep::None
                }
            }
        }
    }

    pub(crate) fn position(
        &mut self,
        id: Id,
        position: PhysicalPosition<f64>,
        classify: impl FnOnce() -> DragKind,
    ) -> DragStep {
        match self.state {
            Some(DragState::PendingFiles(active)) if active == id => DragStep::Hover(position),
            Some(DragState::HoveringFiles { id: active, .. }) if active == id => {
                DragStep::Hover(position)
            }
            Some(
                DragState::PendingFiles(_)
                | DragState::HoveringFiles { .. }
                | DragState::Ignored(_),
            ) => DragStep::None,
            None => match classify() {
                DragKind::Files => {
                    self.state = Some(DragState::PendingFiles(id));
                    DragStep::Hover(position)
                }
                DragKind::Other => {
                    self.state = Some(DragState::Ignored(id));
                    DragStep::None
                }
            },
        }
    }

    pub(crate) fn record_hover(
        &mut self,
        id: Id,
        at: PhysicalPosition<f64>,
        accepted: bool,
    ) -> bool {
        let changed = !matches!(
            self.state,
            Some(DragState::HoveringFiles {
                id: active,
                accepted: was,
                ..
            }) if active == id && was == accepted
        );
        self.state = Some(DragState::HoveringFiles { id, at, accepted });
        changed
    }

    pub(crate) fn leave(&mut self) -> DragStep {
        match self.state.take() {
            Some(DragState::HoveringFiles { .. }) => DragStep::Leave,
            Some(DragState::PendingFiles(_) | DragState::Ignored(_)) | None => DragStep::None,
        }
    }

    pub(crate) fn drop_target(&mut self, id: Id) -> DropStep {
        match self.state.take() {
            Some(DragState::HoveringFiles {
                id: active,
                at,
                accepted: true,
            }) if active == id => DropStep::Fetch(at),
            Some(DragState::HoveringFiles { .. }) => DropStep::Leave,
            Some(DragState::PendingFiles(_) | DragState::Ignored(_)) | None => DropStep::None,
        }
    }
}

struct Desktop {
    app: App,
    runtime: tokio::runtime::Handle,
    url: Url,
    view: Option<View>,
    error: Option<anyhow::Error>,
    input: WinitInput,
    drag: FileDrag,
    drop_request: Option<(AsyncRequestSerial, PhysicalPosition<f64>)>,
}

impl Desktop {
    fn open(&mut self, event_loop: &dyn ActiveEventLoop) -> Result<()> {
        let icon_bytes = include_bytes!("../../../assets/AppIcon.ico");
        let pixels =
            image::load_from_memory_with_format(icon_bytes, image::ImageFormat::Ico)?.into_rgba8();
        let (width, height) = pixels.dimensions();
        let icon = RgbaIcon::new(pixels.into_raw(), width, height)?;
        let attributes = WindowAttributes::default()
            .with_title("VRCInventoryManager")
            .with_surface_size(LogicalSize::new(1360.0, 800.0))
            .with_min_surface_size(LogicalSize::new(1024.0, 640.0))
            .with_visible(false)
            .with_theme(Some(Theme::Dark))
            .with_window_icon(Some(icon.into()));
        let window = Arc::new(event_loop.create_window(attributes)?);
        if let Some(monitor) = window
            .current_monitor()
            .or_else(|| window.primary_monitor())
            && let (Some(at), Some(mode)) = (monitor.position(), monitor.current_video_mode())
        {
            let display = mode.size();
            let size = window.outer_size();
            let middle = |available: u32, used| {
                i32::try_from(available.saturating_sub(used) / 2).unwrap_or_default()
            };
            window.set_outer_position(
                PhysicalPosition::new(
                    at.x + middle(display.width, size.width),
                    at.y + middle(display.height, size.height),
                )
                .into(),
            );
        }
        dark_window(window.as_ref().as_ref());
        let size = window.surface_size();
        let scale = window.scale_factor();
        let proxy = event_loop.create_proxy();
        let shutdown_proxy = proxy.clone();
        let mut shutdown = self.app.shutdown.subscribe();
        self.runtime.spawn(async move {
            if shutdown.wait_for(|&done| done).await.is_ok() {
                shutdown_proxy.wake_up();
            }
        });
        let config = HostConfig::url(self.url.clone())
            .size(
                f64::from(size.width) / scale,
                f64::from(size.height) / scale,
            )
            .scale_factor(scale)
            .color_scheme(ColorScheme::Dark)
            .wake(move || proxy.wake_up());
        let mut view =
            PageframeHost::new(Arc::clone(&window), config).context("Couldn't start Pageframe.")?;
        ensure!(
            view.is_active(),
            "Couldn't start the Pageframe graphics surface."
        );
        let base = self.url.clone();
        view.session_mut()
            .on_navigation(move |url| same_origin(&base, url));
        view.request_redraw();
        window.set_visible(true);
        window.request_redraw();
        self.view = Some(view);
        Ok(())
    }

    fn pump(&mut self, event_loop: &dyn ActiveEventLoop) {
        let shutdown = *self.app.shutdown.borrow();
        if shutdown {
            self.view.take();
            event_loop.exit();
            return;
        }
        let Some(view) = self.view.as_mut() else {
            return;
        };
        if view.poll() {
            view.window().request_redraw();
        }
        for event in view.session_mut().take_events() {
            match event {
                HostEvent::CursorChanged(icon) => {
                    view.window().set_cursor(icon.unwrap_or_default().into());
                }
                HostEvent::ImeEnabled(enabled) => {
                    let request = if enabled {
                        ImeRequest::Enable(
                            ImeEnableRequest::new(
                                ImeCapabilities::new().with_cursor_area(),
                                ImeRequestData::default().with_cursor_area(
                                    LogicalPosition::new(0, 0).into(),
                                    LogicalSize::new(1, 1).into(),
                                ),
                            )
                            .expect("cursor area matches enabled IME capabilities"),
                        )
                    } else {
                        ImeRequest::Disable
                    };
                    let _ = view.window().request_ime_update(request);
                }
                HostEvent::ImeCursorArea {
                    x: left,
                    y: top,
                    width,
                    height,
                } => {
                    let _ = view.window().request_ime_update(ImeRequest::Update(
                        ImeRequestData::default().with_cursor_area(
                            LogicalPosition::new(left, top).into(),
                            LogicalSize::new(width, height).into(),
                        ),
                    ));
                }
                HostEvent::LoadFailed { .. } => {
                    tracing::error!("Pageframe could not load a page.");
                }
                HostEvent::CloseRequested => {
                    self.view.take();
                    event_loop.exit();
                    return;
                }
                _ => {}
            }
        }
        event_loop.set_control_flow(
            view.next_wake()
                .map_or(ControlFlow::Wait, ControlFlow::WaitUntil),
        );
    }

    fn input(&mut self, event: &WindowEvent) {
        let Some(view) = self.view.as_mut() else {
            return;
        };
        match event {
            WindowEvent::RedrawRequested => view.redraw(),
            WindowEvent::Occluded(hidden) => {
                if view.set_hidden(*hidden) {
                    view.window().request_redraw();
                }
            }
            _ => {
                if let Some(input) = self.input.translate(event)
                    && view.handle_input(input)
                {
                    view.window().request_redraw();
                }
            }
        }
    }

    fn file_hover(
        &mut self,
        event_loop: &dyn ActiveEventLoop,
        id: DataTransferId,
        at: PhysicalPosition<f64>,
    ) {
        let Some(view) = self.view.as_mut() else {
            return;
        };
        if view.handle_input(HostInputEvent::FilesHovered { x: at.x, y: at.y }) {
            view.window().request_redraw();
        }
        let accepted = view.drop_accepted();
        if self.drag.record_hover(id, at, accepted) {
            let actions: &[DndAction] = if accepted { &[DndAction::Copy] } else { &[] };
            let _ = event_loop.set_valid_dnd_actions(id, actions);
        }
    }

    fn clear_hover_ui(&mut self) {
        if let Some(view) = &mut self.view
            && view.handle_input(HostInputEvent::FilesHoverLeft)
        {
            view.window().request_redraw();
        }
    }

    fn drag_kind(event_loop: &dyn ActiveEventLoop, id: DataTransferId) -> DragKind {
        if event_loop
            .data_transfer(id)
            .is_ok_and(|data| data.has_type(&TypeHint::UriList))
        {
            DragKind::Files
        } else {
            DragKind::Other
        }
    }

    fn file_drop(&mut self, at: PhysicalPosition<f64>, paths: Vec<PathBuf>) {
        if let Some(view) = &mut self.view
            && view.handle_input(HostInputEvent::FilesDropped {
                x: at.x,
                y: at.y,
                paths,
            })
        {
            view.window().request_redraw();
        }
    }
}

impl ApplicationHandler for Desktop {
    fn can_create_surfaces(&mut self, event_loop: &dyn ActiveEventLoop) {
        if let Some(view) = &mut self.view {
            view.resume();
        } else if let Err(error) = self.open(event_loop) {
            self.error = Some(error);
            event_loop.exit();
        }
    }

    fn destroy_surfaces(&mut self, _: &dyn ActiveEventLoop) {
        if let Some(view) = &mut self.view {
            view.suspend();
        }
    }

    fn window_event(&mut self, event_loop: &dyn ActiveEventLoop, _: WindowId, event: WindowEvent) {
        match event {
            WindowEvent::CloseRequested => {
                self.view.take();
                event_loop.exit();
            }
            WindowEvent::DragEntered { id, position } => {
                let kind = Self::drag_kind(event_loop, id);
                match self.drag.enter(id, kind, position) {
                    DragStep::None => {}
                    DragStep::Hover(at) => self.file_hover(event_loop, id, at),
                    DragStep::Leave => self.clear_hover_ui(),
                }
            }
            WindowEvent::DragPosition { id, position, .. } => {
                match self
                    .drag
                    .position(id, position, || Self::drag_kind(event_loop, id))
                {
                    DragStep::None => {}
                    DragStep::Hover(at) => self.file_hover(event_loop, id, at),
                    DragStep::Leave => self.clear_hover_ui(),
                }
            }
            WindowEvent::DragLeft { .. } => {
                if self.drag.leave() == DragStep::Leave {
                    self.clear_hover_ui();
                }
            }
            WindowEvent::DragDropped { id, .. } => match self.drag.drop_target(id) {
                DropStep::Fetch(at) => {
                    self.drop_request = event_loop
                        .fetch_data_transfer(id, &TypeHint::UriList)
                        .ok()
                        .map(|serial| (serial, at));
                    if self.drop_request.is_none() {
                        self.clear_hover_ui();
                    }
                }
                DropStep::Leave => self.clear_hover_ui(),
                DropStep::None => {}
            },
            WindowEvent::DataTransferReceived { serial, value, .. }
                if self
                    .drop_request
                    .is_some_and(|(pending, _)| pending == serial) =>
            {
                let received = value.try_as_uris();
                if received
                    .as_ref()
                    .is_err_and(|error| error.kind() == std::io::ErrorKind::WouldBlock)
                {
                    return;
                }
                let Some((_, at)) = self.drop_request.take() else {
                    return;
                };
                let paths: Vec<PathBuf> = received
                    .unwrap_or_default()
                    .into_iter()
                    .filter_map(|uri| Url::parse(&uri).ok()?.to_file_path().ok())
                    .take(257)
                    .collect();
                if paths.is_empty() {
                    self.clear_hover_ui();
                } else {
                    self.file_drop(at, paths);
                }
            }
            other => self.input(&other),
        }
    }

    fn proxy_wake_up(&mut self, event_loop: &dyn ActiveEventLoop) {
        self.pump(event_loop);
    }

    fn about_to_wait(&mut self, event_loop: &dyn ActiveEventLoop) {
        self.pump(event_loop);
    }
}

fn dark_window(window: &dyn Window) {
    if let Ok(handle) = window.window_handle()
        && let RawWindowHandle::Win32(handle) = handle.as_raw()
    {
        let hwnd = HWND(std::ptr::with_exposed_provenance_mut::<c_void>(
            handle.hwnd.get().cast_unsigned(),
        ));
        let enabled = 1_i32;
        let enabled_size =
            u32::try_from(std::mem::size_of_val(&enabled)).expect("an i32 is four bytes wide");
        // SAFETY: hwnd is this live window, and enabled_size is the byte size of enabled.
        let _ = unsafe {
            DwmSetWindowAttribute(
                hwnd,
                DWMWA_USE_IMMERSIVE_DARK_MODE,
                (&raw const enabled).cast(),
                enabled_size,
            )
        };
        // SAFETY: CreateSolidBrush takes a plain color value and returns a new brush or null.
        let brush = unsafe { CreateSolidBrush(COLORREF(0x13_0E_0B)) };
        if !brush.0.is_null() {
            let brush_handle = brush.0.expose_provenance().cast_signed();
            // SAFETY: hwnd is this live window and the class keeps the brush for its lifetime.
            unsafe { SetClassLongPtrW(hwnd, GCLP_HBRBACKGROUND, brush_handle) };
        }
    }
}
