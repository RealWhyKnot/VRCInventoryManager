# VRCInventoryManager

VRChat creators use VRCInventoryManager daily to manage their 18 Sticker slots and 18 Emoji slots alongside their local VRChat image folders, using VRCX quietly as the zero-login authentication bridge.

## Direction

Calm, flat, deep charcoal Windows desktop utility with a rich teal accent for everyday use. Three full-height panes divided by 1 px hairlines keep the local file browser, central image preview and upload dock, and visual VRChat inventory gallery side by side without card frames, bevels, neon glows, or studio chrome.

## Reference

Evolves the legacy WPF `AppTheme.xaml` deep charcoal and calm teal visual identity and three-column workflow, paired with modern Windows File Explorer restraint: flat surfaces, hairline dividers, one WCAG AA verified accent color, and native system typography.

## Defaults we reject

- Darkroom or studio metaphors ("Light table", "platen", corner registration brackets, floating captions over artwork, segmented LED gauges).
- Condensed display fonts (`Bahnschrift`), neon cyan glows, glossy top-rim bevels, and top-bar gradients.
- Boxed 32 × 32 icon frames beside pane or dialog headings.
- Decorative isometric SVG illustrations and shadowed empty-state cards.
- Duplicate Reconnect buttons, top-bar quota clutter, global UI freezes while one pane refreshes, and text-only remote lists where VRChat names uploads `"blob"`.
- Card-in-card padding that steals vertical and horizontal space from the artwork and thumbnail grids.

## Tokens

All visual tokens live in [tokens.css](web/src/styles/tokens.css) under `:root`. Components never hardcode raw colors, font stacks, or layer indices.

| Role                              | Token                                    | Value                    |
| --------------------------------- | ---------------------------------------- | ------------------------ |
| App canvas                        | `--color-background`                     | `#101114`                |
| Sunken well, dark preview, inputs | `--color-background-sunken`              | `#0c0e11`                |
| Pane surface                      | `--color-surface`                        | `#17191d`                |
| Raised controls and tiles         | `--color-surface-raised`                 | `#1f232a`                |
| Hover surface                     | `--color-surface-hover`                  | `#272c35`                |
| Pressed / active surface          | `--color-surface-active`                 | `#303642`                |
| Hairline divider                  | `--color-border`                         | `#292e38`                |
| Subtle divider                    | `--color-border-subtle`                  | `#21252d`                |
| Interactive control border        | `--color-border-strong`                  | `#3e4554`                |
| High-contrast track/switch border | `--color-border-control`                 | `#596274`                |
| Inner image rim                   | `--color-image-rim`                      | `rgb(255 255 255 / 10%)` |
| Primary text                      | `--color-text`                           | `#f3f4f6`                |
| Muted text                        | `--color-text-muted`                     | `#a8b0bc`                |
| Quiet secondary text              | `--color-text-quiet`                     | `#959eab`                |
| Accent edge, focus ring, progress | `--color-accent`                         | `#2dd4bf`                |
| Primary button solid fill         | `--color-accent-fill`                    | `#0f766e`                |
| Primary button hover fill         | `--color-accent-fill-hover`              | `#12847b`                |
| Primary button active fill        | `--color-accent-fill-active`             | `#0b5e58`                |
| Accent subtle fill                | `--color-accent-subtle`                  | `#142c2b`                |
| Accent border                     | `--color-accent-border`                  | `#2a7d75`                |
| Text on solid accent              | `--color-on-accent`                      | `#ffffff`                |
| Connected / On VRChat success     | `--color-success`                        | `#34d399`                |
| Success subtle fill               | `--color-success-subtle`                 | `#112921`                |
| Success border                    | `--color-success-border`                 | `#236b52`                |
| Warning icon / pending dot        | `--color-warning`                        | `#f59e0b`                |
| Warning text on dark              | `--color-warning-text`                   | `#fbbf24`                |
| Warning subtle fill               | `--color-warning-subtle`                 | `#2e2211`                |
| Warning badge border              | `--color-warning-border`                 | `#785316`                |
| Danger primary fill               | `--color-danger`                         | `#c93644`                |
| Danger primary hover fill         | `--color-danger-hover`                   | `#b32d3a`                |
| Danger text on dark               | `--color-danger-text`                    | `#ff9ca5`                |
| Danger subtle fill                | `--color-danger-subtle`                  | `#341a20`                |
| Text on solid danger              | `--color-on-danger`                      | `#ffffff`                |
| Transparency checkerboard         | `--color-checker-a`, `--color-checker-b` | `#15181e`, `#1d2129`     |
| Light preview backdrop            | `--color-preview-light`                  | `#e4e7ec`                |

| Scale                     | Values                                                          |
| ------------------------- | --------------------------------------------------------------- |
| Body and headings         | `"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif`   |
| Tabular numbers and paths | `"Cascadia Mono", "Consolas", monospace`                        |
| Type sizes (5 max)        | `12, 13, 14, 16, 18 px` (`0.75, 0.8125, 0.875, 1, 1.125 rem`)   |
| Weights (2 max)           | `400` regular, `600` semibold                                   |
| Spacing steps             | `4, 8, 12, 16, 24, 32, 48 px`                                   |
| Control height            | `32 px` across buttons, icon buttons, selects, inputs, and tabs |
| Bar heights               | Top bar `44 px`, pane headers `40 px`                           |
| Corner radii              | `4 px` controls, `6 px` tiles, `8 px` dialogs and toasts        |

Icons are a single 16 px stroke SVG set (`1.65 px` stroke width). The top-bar app mark uses `favicon.png` (24 × 24 px).

## Screens and regions

1. **Top bar (44 px)**: Simple two-side flex bar with `favicon.png` and `VRCInventoryManager` on the left, and quiet VRCX account status (green dot + display name with `"Signed in through VRCX"` tooltip, or amber dot + `VRCX disconnected`), a single `Reconnect` button (primary teal when disconnected, secondary when connected), and a 32 × 32 `Settings` icon button on the right. A 2 px teal progress hairline runs along the bottom edge during local, remote, or update work.
2. **Local files pane (left)**: 40 px header with tabular file count and three 32 × 32 ghost icon buttons (`Browse folder`, `Open in Explorer` showing the active folder path in its tooltip, and `Refresh local files`). Two compact control rows below: a full-width search field (`Search files…`) over uniform 5-column segmented source tabs (`Emoji`, `Stickers`, `Prints`, `Photos`, `Custom`). Bounded folder tree (`max-block-size: 144 px`, auto-hidden when a root has no subfolders, pairing the `Folders` toggle with the `Subfolders` switch in its header and showing the custom folder basename when `Custom` is selected). Auto-loading file grid (`96` items per scroll step) with top-left emerald check badges on files perceptually matched to VRChat inventory and top-right amber badges on animated files. Local controls disable only during local scans/browsing.
3. **Preview and inspector pane (center)**: 40 px header showing the selected file name, subtle source label (`Local`, `VRChat`, `Dropped`), `Checker` / `Dark` / `Light` backdrop toggle, and `Reveal in Explorer` icon button for local files. Full-bleed preview surface with 12 px padding, zero overlays, and a centered dashed drop frame when empty. Contextual animation transport bar (Play/Pause, Previous/Next frame, scrubbable range slider, tabular `X / N · Y fps` readout, `Linear` / `Ping-pong` toggle) rendered only for animated items. Inspector shows wrapped discrete metadata facts, an inline emerald `"Already on VRChat"` bar with `"View in inventory"` jump when the selected local file matches remote inventory, and purpose-built upload controls: still images pair standalone `Upload sticker` beside a separated `Emoji effect` + `Upload emoji` group; animated files show aligned `Emoji effect`, `Loop`, and live-previewed `FPS` fields over `Upload animated` and `Upload sticker` (first frame). Remote items show metadata and `Delete from VRChat`. When no file is selected, a compact idle bar keeps keyboard shortcuts and `Choose folder` visible.
4. **VRChat inventory pane (right)**: 40 px header with `VRChat inventory` and `Refresh`. Segmented filter tabs with live tabular slot quotas (`All 14`, `Stickers 7/18`, `Emojis 7/18`) tinted warning amber at 15+/18 and danger coral at 18/18. Visual square-thumbnail gallery grid (`2` columns below 1320 px, `3` columns at 1320 px and above) with 2D arrow-key navigation, top-right amber badge on animated emojis, compact type label plus optional pending status dot, full metadata tooltip, and a 32 × 32 ghost delete button that opens confirmation without clearing the selected local file. Disconnected state shows a centered empty state directing the user to VRCX and `Reconnect`.
5. **Dialogs**: Native modal `<dialog>` elements floating over a dimmed `::backdrop` scrim without hiding the underlying preview, restoring focus natively on close.
   - **Settings**: Active local folder with `Browse…` (scoped to `localBusy`) and `Open folder`, VRCX version, VRChat account, app version, immediate `Check for updates on startup` switch (never blocked by local or remote busy), optional `Skipped version` row with `Clear`, inline status feedback, `Check now` (scoped to `updateBusy`), and `Done`.
   - **Delete confirmation**: Thumbnail, file name, kind, reassurance that local files stay untouched, `Cancel` (initial focus), and `Delete from VRChat` (scoped to `remoteBusy`).
   - **Update**: Version badge, release notes link, inline progress bar and percentage during download, `Later` (initial focus), `Skip this version`, and `Update now` (all scoped to `updateBusy`).

## Responsive sizes

- **1024 × 640**: Left pane ~287 px (2-column grid), right pane ~277 px (2-column visual gallery), center preview ~460 px (still upload dock stacks cleanly onto two aligned rows). Zero clipping or horizontal scroll.
- **1360 × 800**: Left pane ~381 px (3-column grid), right pane ~367 px (3-column visual gallery), center preview ~612 px (single-row still upload dock).
- **1920 × 1080**: Left pane capped at 420 px (4-column grid), right pane capped at 390 px (3-column visual gallery), center preview 1110 px.
