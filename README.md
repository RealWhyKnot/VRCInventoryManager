<p align="center"><img src=".github/assets/banner.png" alt="VRCInventoryManager" width="100%"></p>

<p align="center">
  <a href="https://github.com/RealWhyKnot/VRCInventoryManager/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/RealWhyKnot/VRCInventoryManager/ci.yml?branch=main&label=ci&style=flat-square&labelColor=0f1419&color=2dd4bf"></a>
  <a href="https://github.com/RealWhyKnot/VRCInventoryManager/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/RealWhyKnot/VRCInventoryManager?label=release&style=flat-square&labelColor=0f1419&color=2dd4bf"></a>
  <a href="https://github.com/RealWhyKnot/VRCInventoryManager/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/RealWhyKnot/VRCInventoryManager/total?label=downloads&style=flat-square&labelColor=0f1419&color=2dd4bf"></a>
  <img alt="Windows x64" src="https://img.shields.io/badge/platform-windows%20x64-2dd4bf?style=flat-square&labelColor=0f1419">
  <a href="https://github.com/RealWhyKnot/Pageframe"><img alt="Powered by Pageframe" src="https://img.shields.io/badge/powered%20by-Pageframe-2dd4bf?style=flat-square&labelColor=0f1419"></a>
  <a href="LICENSE"><img alt="GPL-3.0-or-later" src="https://img.shields.io/badge/license-GPL--3.0--or--later-2dd4bf?style=flat-square&labelColor=0f1419"></a>
</p>

<p align="center">
  <a href="https://github.com/RealWhyKnot/VRCInventoryManager/releases/latest">Download</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="https://github.com/RealWhyKnot/VRCInventoryManager/issues/new">Report a bug</a> ·
  <a href=".github/SECURITY.md">Security</a>
</p>

Browse your VRChat screenshots, preview how stickers and emoji will look before uploading, and manage or delete uploads already on your account. The desktop UI renders natively with [Pageframe](https://github.com/RealWhyKnot/Pageframe).

## Install

Download the setup file from the [latest release](https://github.com/RealWhyKnot/VRCInventoryManager/releases/latest) (64-bit Windows, per-user install with Start menu shortcut), or unzip the `win-x64` archive for a portable copy and run `VRCInventoryManager.exe`.

To manage remote VRChat uploads, sign in through [VRCX](https://github.com/vrcx-team/VRCX). VRCInventoryManager reuses VRCX's saved local session cookies; if your session expires, sign back into VRCX and click **Reconnect**. Local browsing works without VRCX.

## Browse and upload

- Browse local photos, stickers, emoji, and prints with the folder tree, search, or drag-and-drop.
- **Photos** reads `picture_output_folder` from `%USERPROFILE%\AppData\LocalLow\VRChat\VRChat\config.json` (defaults to `Pictures\VRChat`; see the [VRChat config docs](https://docs.vrchat.com/docs/configuration-file)).
- Preview GIFs and PNG sprite sheets on checkerboard, dark, or light backdrops, test all 27 animation styles, and override the upload loop style.
- Page through your VRChat inventory, filter stickers or emoji, check slot quota gauges, and delete old uploads.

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

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).
