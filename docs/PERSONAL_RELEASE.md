# Personal release checks

Record the commit, app version, Fedora version, Windows version, bundle filenames, and results before calling M8 complete. Use a disposable test vault containing a PDF, presentation, Markdown module, deck, card, note, highlight, hidden item, and display-name override. Keep an untouched copy of that vault for comparison.

## Build packages

On the Fedora development laptop, install the Tauri 2 Linux prerequisites and run `npm ci`, then `npm run tauri build -- --bundles rpm`. For AppImage on Fedora 44, run `NO_STRIP=1 APPIMAGE_EXTRACT_AND_RUN=1 npm run tauri build -- --bundles appimage`; linuxdeploy's bundled `strip` cannot read modern `.relr.dyn` sections. If the binary is already built, use `NO_STRIP=1 APPIMAGE_EXTRACT_AND_RUN=1 ./node_modules/.bin/tauri bundle --bundles appimage` to avoid recompiling. Find bundles under `src-tauri/target/release/bundle/rpm/` and `src-tauri/target/release/bundle/appimage/`. Inspect the RPM with `rpm -qip`, `rpm -qlp`, and `rpm -qp --requires`. Tauri's AppImage helper may need network access during the build; record any helper download or FUSE failure rather than treating a failed build as a package. Do not commit bundles.

On GitHub, manually run the **Windows installer** workflow for the intended commit. Download its `syllex-windows-installer` artifact and record the NSIS setup filename. The installer includes WebView2 for offline installation; LibreOffice remains optional. Do not use a Windows source-development checkout.

## Install and smoke-test

On Fedora, install the RPM with `sudo dnf install ./<bundle>.rpm`, launch Syllex, then remove that installation before testing the AppImage. Make the AppImage executable with `chmod +x <bundle>.AppImage` and launch it. On Windows 11, run the NSIS setup executable and launch Syllex. Record install, launch, update/reinstall, and removal results for each package.

On each package, disconnect network access after installation and check: vault selection, PDF and Markdown reading, presentation preview with LibreOffice (or the missing-LibreOffice and Open Original fallback), flashcards, notes and autosave, highlights, automatic library refresh, cache size and clear, and opening an original in the system app. Clear previews while a presentation is open, then close and reopen it to confirm regeneration. Check both themes, keyboard focus, app-data/cache locations, and that no original module bytes changed. Record any failure with the package name and platform.

## Copy the vault both ways

1. In a disposable vault, save a deck/card, a companion note, a colored highlight, a hidden item, and a display-name override. Record the relative paths and hashes of original course modules. Close Syllex, then copy the whole vault folder from Fedora to Windows. Select the copied vault there; repeat in the reverse direction with a separate copy.
2. Confirm all portable study data appears on the destination. Confirm selected vault path, last-read page, and display preferences remain local to each device. The copied vault must not need a live SQLite file, cache, or absolute source-device path.
3. In separate disposable copies, remove a linked module and recover its note through Unlinked Notes; change a module's bytes without attaching old study data to a different file; place an unrelated `.syllex` directory at the root; and try an incomplete or newer-version managed record. Errors must preserve original modules and existing study data.
4. Compare original module hashes before and after all workflows. Record the result and any recovery steps. Do not treat one-direction success or a CI build as cross-platform validation.

## Result record

| Item | Fedora RPM | Fedora AppImage | Windows NSIS |
| --- | --- | --- | --- |
| Commit, app version, OS version | Pending | Pending | Pending |
| Bundle filename and install/launch | Pending | Pending | Pending |
| Offline reader, cards, notes, watcher, cache | Pending | Pending | Pending |
| Original module hashes unchanged | Pending | Pending | Pending |
| Vault copy from other platform | Pending | Pending | Pending |

## Build record — 2026-12-01

Commit `3d6945d`, Syllex 0.1.0, Fedora 44 KDE, Node 22.23.1, Rust 1.100.1. The RPM built as `Syllex-0.1.0-1.x86_64.rpm` (SHA-256 `e25b40968129657311f38b1033a457ad17867eeadf00794d11a48ce679652af1`). Its package contains `/usr/bin/syllex`, a desktop entry, and icons; it declares GTK 3 and WebKitGTK 4.1 dependencies. Installation is pending because unattended `sudo` requires the device owner's password.

The AppImage built as `Syllex_0.1.0_amd64.AppImage` (SHA-256 `77b1f67429738beee0c6515c47c5a160510b49a6c5b5b7ff2e4d8b8c14b5a9b5`). It stayed running for a 12-second isolated launch with empty application-data and cache directories, with no logged error. This does not establish that its UI or offline workflows passed. The first bundling attempt failed on linuxdeploy's old `strip`; the `NO_STRIP=1` rebundle succeeded.

Fedora native library tests passed (44 tests, including portable records, copied snapshots, notes, migration, and watcher scope). The Windows pull-request checks for the packaging commit passed. Two manually dispatched NSIS runs compiled Syllex but failed while validating a downloaded Tauri bundler asset: the first on the NSIS zip, the second on the NSIS utility DLL. The workflow now compiles once and retries the checksum-verified bundle step up to three times. The next run and its result are recorded below.

## Validation record — 2026-12-01

The [Windows installer workflow run](https://github.com/aarndv/syllex/actions/runs/46593890180) succeeded for main commit `89dca29508844a4cc0d429ed747c908014b33f1b`. The log shows checksum validation for the NSIS zip and utility DLL. Its `syllex-windows-installer` artifact contains `Syllex_0.1.0_x64-setup.exe` (304823031 bytes, SHA-256 `7bbf0fca517fbb2a69002c6135181c1a54c36a422e3c6b4d4015b3e79135fba3`). Windows installation and desktop behavior have not been checked.

The existing Fedora AppImage rendered its first-run welcome screen during a 12-second launch in an isolated virtual KDE desktop with network access blocked and separate application-data, cache, and configuration directories. A disposable Markdown module retained its SHA-256. Virtual-desktop control prompted for Remote Control permission, so vault selection and the offline reader, cards, notes, watcher, and cache workflows remain untested. The RPM was inspected but not installed; installation requires the device owner's password.

On Fedora, all 44 native library tests passed, and a disposable synthetic whole-vault copy preserved a module hash while carrying cards, a note, highlights, library overrides, folder order, and an unrelated `.syllex` collision. Missing and changed destination modules were detected. This is a local fixture check, not a Fedora-to-Windows or Windows-to-Fedora package test. It exposed case-colliding study paths that could not both survive a normal Windows copy; commit `39290e2` rejects conflicting portable highlight and library keys with a recoverable error. After that fix, focused study tests passed 7/7 and all native library tests passed 45/45 on Fedora. The [Windows native checks for the fix](https://github.com/aarndv/syllex/actions/runs/46595942244) passed, including the frontend build and tests, Rust formatting and tests, and a native Tauri compile without bundling. Manual Windows validation remains pending. Two-way vault copying, device-local settings, recovery from partial or newer records, and original-module hash checks in installed packages remain pending.
