<p align="center">
  <img src=".github/assets/banner.png" alt="VRCInventoryManager" width="100%">
</p>

<p align="center">
  <a href="https://github.com/RealWhyKnot/VRCInventoryManager/releases/latest"><img src=".github/assets/download.svg" alt="Download VRCInventoryManager"></a>
  <a href="#browse-and-upload"><img src=".github/assets/uploads.svg" alt="Browse and upload"></a>
  <a href="CHANGELOG.md"><img src=".github/assets/changelog.svg" alt="Changelog"></a>
</p>

<p align="center">
  <a href="https://github.com/RealWhyKnot/VRCInventoryManager/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/RealWhyKnot/VRCInventoryManager?label=release&amp;style=flat&amp;labelColor=1f232a&amp;color=0f766e"></a>
  <a href="https://github.com/RealWhyKnot/VRCInventoryManager/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/RealWhyKnot/VRCInventoryManager/total?label=downloads&amp;style=flat&amp;labelColor=1f232a&amp;color=355663"></a>
</p>

Find an emoji or sticker you saw in a VRChat instance, preview it and upload it to your own inventory. You can also open an image or GIF from your PC. The desktop app uses [Pageframe](https://github.com/RealWhyKnot/Pageframe).

## Install

Choose a **64-bit Windows** build from the [latest release](https://github.com/RealWhyKnot/VRCInventoryManager/releases/latest).

| Build         | How to start                                                                 |
| ------------- | ---------------------------------------------------------------------------- |
| **Installer** | Run setup. It installs for your user account and adds a Start menu shortcut. |
| **Portable**  | Unzip the `win-x64` archive and run `VRCInventoryManager.exe`.               |

## Connect to VRChat

You can browse and preview saved images offline. Choose a companion in the top bar and check the VRChat display name next to it. Uploading [custom emojis](https://wiki.vrchat.com/wiki/Emojis) and [stickers](https://wiki.vrchat.com/wiki/Stickers) requires VRC+.

- **[VRCX](https://github.com/vrcx-team/VRCX)** uses the session VRCX saved on this PC. If it expires, sign in again in VRCX and click **Reconnect**.
- **VRCXtra** handles inventory requests in the running app. Install both apps in their default folders, sign in to VRCXtra and leave it running. This connection requires a version of VRCXtra with inventory support.

In builds that include the gallery shortcut, open **Emojis** or **Stickers** and choose **Open VRCInventoryManager**. It opens the installed copy with that client selected. If you use the portable build, start it directly and select VRCX.

## Find images from an instance

In VRCX or VRCXtra settings, turn on **Save Instance Emoji to File**, **Save Instance Stickers to File** or **Save Instance Prints to File**. For emojis and prints, add `--enable-sdk-log-levels` to the VRChat launch options. A player name on a saved image tells you who used it in the instance. The creator may be someone else.

## Browse and upload

1. Select **Emojis**, **Stickers** or **Prints** to browse images your companion saved from instances. Search by player or file name, or pick a month. **Photos** opens your [VRChat screenshot folder](https://docs.vrchat.com/docs/configuration-file).
2. To use another image, drop it into the window or press **Ctrl+O**. You can browse a different folder with the folder button.
3. Choose **Emoji** or **Sticker**. GIFs and saved animated emojis open with playback controls. You can change the animation style, frame rate and loop before uploading. A sticker uses the first frame.
4. **My inventory** shows how many emoji and sticker slots you’ve used. If a category is full, free a slot and return to your saved image. Deleting an upload leaves your local files alone.

**Compare** opens a similar image from your inventory. **Back to saved image** restores your upload settings.

## Settings, updates, and logs

Open **Settings** to check your folder, connection, and version, or turn off update checks. Stable builds track stable releases. Beta builds include prereleases. The updater asks before installing, then runs the new setup for an installed copy (or replaces the exe for a portable copy) and relaunches the app.

Settings are stored in `%APPDATA%\VRCInventoryManager\settings.json`. Logs go to `VRCInventoryManager.debug.log` next to the exe (or in the settings folder), capped at 2 MiB with one backup. Set `VRCIM_DEBUG=1` before launch for debug output.

## Build from source

Requires 64-bit Windows, rustup (uses `rust-toolchain.toml`), Visual Studio C++ build tools + Windows SDK, Node.js 24, and PowerShell 7. Build the frontend first so Cargo can embed it into the Pageframe UI binary:

```powershell
npm ci
npm run build
cargo build --locked
cargo test --workspace --all-targets --locked
```

With [NSIS](https://nsis.sourceforge.io) installed, build the portable zip, installer, SHA-256 files, and integrity manifest into `release\`:

```powershell
.\build.ps1 -Release -RequireInstaller
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for local checks.

[Report a bug](https://github.com/RealWhyKnot/VRCInventoryManager/issues/new) · [Report a security issue](.github/SECURITY.md)

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).
