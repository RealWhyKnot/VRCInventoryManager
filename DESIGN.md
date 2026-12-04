# VRCInventoryManager

VRChat creators use VRCInventoryManager daily to browse local sticker and emoji folders, inspect transparency and animation frames, upload assets to VRChat, and manage their 18 sticker and 18 emoji slots.

## Direction

Calm, flat, neutral dark Windows desktop utility for everyday use. Three full-height panes divided by 1 px hairlines keep the local browser, image preview, and VRChat inventory side by side without card frames, bevels, or studio chrome.

## Reference

Borrows the three-column local browser, central preview/upload dock, and remote inventory workflow from the legacy WPF VRCInventoryManager desktop app, paired with modern Windows Explorer and File Manager restraint: flat surfaces, hairline dividers, one accent color, and native system typography.

## Defaults we reject

- Darkroom or studio metaphors ("Light table", "platen", corner registration brackets, floating captions over artwork, segmented LED gauges).
- Condensed display fonts (`Bahnschrift`), neon cyan/teal accents, glowing borders, glossy top-rim bevels, and top-bar gradients.
- Boxed 32 × 32 icon frames beside pane or dialog headings.
- Decorative isometric SVG illustrations and shadowed empty-state cards.
- Duplicate Reconnect buttons, permanent disabled upload buttons with static warning copy, and global UI freezes while one pane refreshes.
- Card-in-card padding that steals vertical and horizontal space from the artwork and file grid.

## Tokens

All visual tokens live in [tokens.css](web/src/styles/tokens.css) under `:root`. Components never hardcode raw colors, font stacks, or layer indices.

| Role                              | Token                                    | Value                    |
| --------------------------------- | ---------------------------------------- | ------------------------ |
| App canvas                        | `--color-background`                     | `#141518`                |
| Sunken well, dark preview, inputs | `--color-background-sunken`              | `#0f1013`                |
| Pane surface                      | `--color-surface`                        | `#1b1d22`                |
| Raised controls and tiles         | `--color-surface-raised`                 | `#22252b`                |
| Hover surface                     | `--color-surface-hover`                  | `#2a2e36`                |
| Pressed / active surface          | `--color-surface-active`                 | `#323742`                |
| Hairline divider                  | `--color-border`                         | `#2b2f38`                |
| Subtle divider                    | `--color-border-subtle`                  | `#242830`                |
| Interactive control border        | `--color-border-strong`                  | `#454c59`                |
| High-contrast track/switch border | `--color-border-control`                 | `#5f6878`                |
| Inner image rim                   | `--color-image-rim`                      | `rgb(255 255 255 / 10%)` |
| Primary text                      | `--color-text`                           | `#eceef2`                |
| Muted text                        | `--color-text-muted`                     | `#a6aeb9`                |
| Quiet secondary text              | `--color-text-quiet`                     | `#959eab`                |
| Primary accent (desktop blue)     | `--color-accent`                         | `#5b9bff`                |
| Accent hover                      | `--color-accent-hover`                   | `#78aeff`                |
| Accent subtle fill                | `--color-accent-subtle`                  | `#1d2b40`                |
| Accent border                     | `--color-accent-border`                  | `#4a7fd4`                |
| Text on solid accent              | `--color-on-accent`                      | `#09111f`                |
| Connected / success               | `--color-success`                        | `#4cc38a`                |
| Warning / animated / near quota   | `--color-warning`                        | `#e5a43b`                |
| Warning subtle fill               | `--color-warning-subtle`                 | `#312614`                |
| Danger / full quota               | `--color-danger`                         | `#e5656f`                |
| Danger text on dark               | `--color-danger-text`                    | `#ff9ea6`                |
| Danger subtle fill                | `--color-danger-subtle`                  | `#351e23`                |
| Text on solid danger              | `--color-on-danger`                      | `#1d0609`                |
| Transparency checkerboard         | `--color-checker-a`, `--color-checker-b` | `#191c22`, `#21252d`     |
| Light preview backdrop            | `--color-preview-light`                  | `#e4e7ec`                |

| Scale                     | Values                                                                    |
| ------------------------- | ------------------------------------------------------------------------- |
| Body and headings         | `"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif`             |
| Tabular numbers and paths | `"Cascadia Mono", "Consolas", monospace`                                  |
| Type sizes (5 max)        | `12, 13, 14, 16, 18 px` (`0.75, 0.8125, 0.875, 1, 1.125 rem`)             |
| Weights (2 max)           | `400` regular, `600` semibold                                             |
| Spacing steps             | `4, 8, 12, 16, 24, 32, 48 px`                                             |
| Control height            | `32 px` across buttons, icon buttons, selects, inputs, tabs, and path bar |
| Bar heights               | Top bar `44 px`, pane headers `40 px`                                     |
| Corner radii              | `4 px` controls, `6 px` tiles and rows, `8 px` dialogs and toasts         |

Icons are a single 16 px stroke SVG set (`1.65 px` stroke width). The top-bar app mark uses `favicon.png` (24 × 24 px).

## Screens and regions

1. **Top bar (44 px)**: Three-column grid aligned to the workbench panes: app icon and title on the left, VRCX/VRChat connection status and plain tabular sticker/emoji slot counts (`7/18`) over the center pane, and `Reconnect` plus `Settings` icon button on the right. A 2 px progress hairline runs along the bottom edge during active work.
2. **Local files pane (left)**: 40 px header with file count and `Refresh`. Source segmented tabs (`Emoji`, `Stickers`, `Prints`, `Photos`, `Custom`), folder path button paired with `Browse…`, and search field paired with `Subfolders` toggle on a shared two-column grid. Independent bounded folder tree (`max-block-size: 168 px`, auto-hidden when a root has no subfolders). Auto-loading file grid (`96` items per scroll step) using `role="list"` / `role="listitem"` tiles with `aria-current="true"`. Drag-and-drop overlays a translucent accent tint without hiding contents.
3. **Preview and inspector pane (center)**: 40 px header showing the selected file name, subtle source label (`Local`, `VRChat`, `Dropped`), `Checker` / `Dark` / `Light` backdrop toggle, and `Reveal in Explorer` icon button for local files. Full-bleed preview surface with 12 px padding, zero overlays, and a centered dashed drop frame when empty. Contextual animation transport bar (Play/Pause, Previous/Next frame, scrubbable range slider, tabular `X / N · Y fps` readout, `Linear` / `Ping-pong` toggle) rendered only for animated items. Wrapped discrete metadata facts and aligned contextual upload dock (still images show `Style`, `Upload sticker`, and `Upload emoji`; animated items show `Style`, `Loop`, `FPS`, `Upload animated`, and `Upload sticker`). When no file is selected, the inspector stays visible as a compact idle bar with keyboard shortcuts and a `Choose folder` action. Inline warning text appears only when disconnected or a slot quota is full.
4. **VRChat inventory pane (right)**: 40 px header with item count and `Refresh`. Segmented filter (`All`, `Stickers`, `Emojis`). Scrollable `role="list"` of remote items (`role="listitem"`, `aria-current="true"`) with column-aligned kind tags and dates paired with a 32 px delete icon button. Disconnected state shows a centered empty state directing the user to VRCX and `Reconnect`.
5. **Dialogs**: Native modal `<dialog>` elements floating over a dimmed `::backdrop` scrim without hiding the underlying preview, restoring focus natively on close.
   - **Settings**: Active local folder with `Browse…` and `Open folder`, VRCX version, VRChat account, app version, immediate `Check for updates on startup` switch, optional `Skipped version` row with `Clear`, inline status feedback, `Check now`, and `Done`.
   - **Delete confirmation**: Thumbnail, file name, kind, reassurance that local files stay untouched, `Cancel` (initial focus), and `Delete from VRChat`.
   - **Update**: Version badge, release notes link, inline progress bar and percentage during download, `Later` (initial focus), `Skip this version`, and `Update now`.

## Responsive sizes

- **1024 × 640**: Left pane ~287 px (2-column grid), right pane 264 px, center preview ~473 px. Zero clipping or horizontal scroll.
- **1360 × 800**: Left pane ~381 px (3-column grid), right pane 340 px, center preview ~639 px.
- **1920 × 1080**: Left pane capped at 420 px (4-column grid), right pane capped at 360 px, center preview 1140 px.
