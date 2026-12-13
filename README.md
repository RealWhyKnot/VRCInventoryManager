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

Browse your VRChat screenshots, preview how stickers and emoji will look before uploading, and manage or delete uploads already on your account. The desktop UI renders natively with [Pageframe](https://github.com/RealWhyKnot/Pageframe).

## Install

Choose a **64-bit Windows** build from the [latest release](https://github.com/RealWhyKnot/VRCInventoryManager/releases/latest).

| Build         | How to start                                                                 |
| ------------- | ---------------------------------------------------------------------------- |
| **Installer** | Run setup. It installs for your user account and adds a Start menu shortcut. |
| **Portable**  | Unzip the `win-x64` archive and run `VRCInventoryManager.exe`.               |

> [!TIP]
> You can browse local files without signing in. To manage VRChat uploads, sign in through [VRCX](https://github.com/vrcx-team/VRCX). VRCInventoryManager uses the session cookies VRCX saves on your PC.
>
> If your session expires, sign back into VRCX and click **Reconnect**.

## Browse and upload

- Browse **photos, stickers, emoji, and prints** with the folder tree, search, or drag-and-drop.
- **Photos** reads `picture_output_folder` from `%USERPROFILE%\AppData\LocalLow\VRChat\VRChat\config.json` (defaults to `Pictures\VRChat`; see the [VRChat config docs](https://docs.vrchat.com/docs/configuration-file)).
- Preview **GIFs and PNG sprite sheets** on checkerboard, dark, or light backdrops, test all 27 animation styles, and override the upload loop style.
- Page through your **VRChat inventory**, filter stickers or emoji, check slot quota gauges, and delete old uploads.

## Settings, updates, and logs

Open **Settings** to check your folder, connection, and version, or turn off update checks. Stable builds track stable releases; beta builds include prereleases. The updater asks before installing, then runs the new setup for an installed copy (or replaces the exe for a portable copy) and relaunches the app.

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
