# Personal release checks

Record the commit, app version, Fedora version, Windows version, bundle filenames, and results before calling M8 complete. Use a disposable test vault containing a PDF, presentation, Markdown module, deck, card, note, highlight, hidden item, and display-name override. Keep an untouched copy of that vault for comparison.

## Build packages

On the Fedora development laptop, install the Tauri 2 Linux prerequisites and run `npm ci`, then `npm run tauri build -- --bundles rpm,appimage`. Find bundles under `src-tauri/target/release/bundle/rpm/` and `src-tauri/target/release/bundle/appimage/`. Inspect the RPM with `rpm -qip`, `rpm -qlp`, and `rpm -qp --requires`. Tauri's AppImage helper may need network access during the build; record any helper download or FUSE failure rather than treating a failed build as a package. Do not commit bundles.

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
