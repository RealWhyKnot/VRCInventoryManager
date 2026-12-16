# VRCInventoryManager

VRChat players use VRCInventoryManager to find images saved from instances and manage their own custom emojis and stickers. Animated and still emojis share the same 18 slots. Stickers have 18 separate slots.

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

| Scale                     | Values                                                        |
| ------------------------- | ------------------------------------------------------------- |
| Body and headings         | `"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif` |
| Tabular numbers and paths | `"Cascadia Mono", "Consolas", monospace`                      |
| Type sizes (5 max)        | `12, 13, 14, 16, 18 px` (`0.75, 0.8125, 0.875, 1, 1.125 rem`) |
| Weights (2 max)           | `400` regular, `600` semibold                                 |
| Spacing steps             | `4, 8, 12, 16, 24, 32, 48 px`                                 |
| Control height            | `32 px` for regular controls, `36 px` for upload actions      |
| Bar heights               | Top bar `44 px`, pane headers `40 px`                         |
| Corner radii              | `4 px` controls, `6 px` tiles, `8 px` dialogs and toasts      |

Icons are a single 16 px stroke SVG set (`1.65 px` stroke width). The top-bar app mark uses `favicon.png` (24 × 24 px).

## Screens and regions

The top bar shows the signed-in player and the active companion. Switching between VRCX and VRCXtra changes the account and the saved instance folders together. A custom folder stays put. Keep local browsing and playback available while the inventory is offline.

### Saved images

Start in Emojis. Stickers and Prints also come from the companion’s saved instance folders. Photos uses the VRChat screenshot folder. After the player chooses another folder, the folder picker lets them reopen it by name. Keep the four VRChat folders visible.

Show the player’s name when it’s present in a saved instance filename. Keep the original filename in the tooltip. Search by player or file name, filter by animation, and use one folder selector. A collection divided by month shows the newest month first. Load 96 images at a time and keep up to three pages in the grid. Arrow keys follow the grid, and Home and End reach the first and last match.

### Preview and upload

The middle pane shows the selected image against a checkerboard, dark or light background. Drop a file or press `Ctrl+O` to open it directly. Keep the image visible when switching between Emoji and Sticker.

- Offer one upload button for the chosen type. GIFs and saved animated emojis use Upload animated emoji. Sticker previews use the first frame.
- Animation style controls the emoji’s motion in VRChat. The player controls frame playback, including FPS and Linear or Ping-pong looping.
- Compare opens a visual match. Reserve the check mark for an upload the app can link to this revision of the file. Back to saved image restores the upload settings.

### My inventory

Show used slots beside Emojis and Stickers. Use amber at 15 of 18 and coral at 18 of 18. When a category fills up, offer to free a slot and focus that part of the inventory. Keep the draft while the player chooses what to remove.

Each thumbnail has a type icon. Use the upload name when it’s useful, then the animation style or upload date. Show the delete button on hover and keyboard focus. Confirm with the image, player and companion visible. Focus Cancel first.

### Dialogs

Settings shows the active folder, account, companion and app version. Players can check for updates, control startup checks and clear a skipped version. The update dialog links to release notes and focuses Later first. Keep background controls inactive while a dialog is open.

## Responsive sizes

| Window      | Saved images | Preview | My inventory |
| ----------- | -----------: | ------: | -----------: |
| 1024 × 640  |       312 px |  424 px |       288 px |
| 1360 × 800  |       408 px |  585 px |       367 px |
| 1920 × 1080 |       460 px | 1000 px |       460 px |

The galleries use three columns and expand to four at 1660 px. Regular controls are 32 px high. Upload controls are 36 px high.
