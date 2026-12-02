# Testing Strategy

## Test layers

### TypeScript unit tests

Cover pure frontend logic such as:

- Library grouping and sorting
- Viewer state reducers
- Configurable-separator flashcard import validation (after the multiline rule is decided)
- Import preview summaries
- Error mapping

Run `npm test` after `npm ci` to execute the Vitest React interaction suite and the existing Node built-in logic tests. The suite runs locally without network access once dependencies are installed. `npm run build` checks TypeScript and the production bundle separately.

Vitest uses jsdom and mocked Tauri calls for bookshelf keyboard activation and reading-position labels. The Node suite covers academic calendar dates and other pure frontend logic. Native webview rendering and full PDF interactions still require the manual checks below.

Issue #38 layout operations, tile geometry, and divider ratios have focused Node built-in tests: `node --test tests/workspaceLayout.test.mjs`. Workspace panes stay mounted under stable keys while their tile positions change, avoiding a module reload on rearrangement. Workspace highlighting reuses the full reader's native highlight commands and PDF overlay. Desktop drag, highlighting, keyboard, PDF.js, and platform rendering still require manual validation.

Issue #9 date-only calendar calculations have focused Node built-in tests. Run `TZ=America/Los_Angeles node --test tests/academicDates.test.mjs` and `TZ=Asia/Manila node --test tests/academicDates.test.mjs` to cover both sides of UTC. The configured trimester end date is inclusive; progress reaches 100% at the next local midnight. This does not provide the broader frontend test setup tracked in issue #7.

Issue #11 tree navigation has focused Node built-in tests: `node --test tests/treeNavigation.test.mjs`. Tree semantics, focus behavior, and row actions still require manual checks in both desktop webviews.

Issue #23 Markdown safety has focused Node tests: `node --test tests/markdownSafety.test.mjs`. Native path, encoding, and read-only behavior is covered by `cargo test original --lib` in `src-tauri`.

Issue #16 portable-store tests run with `cargo test portable --lib` in `src-tauri`. They cover unrelated `.syllex` collisions, copied-directory discovery, manifest versions, record backups and interrupted staging, symlink rejection, and portable module paths.

M6 card and import checks run with `cargo test --lib cards`, `cargo test --lib card_io`, and `npm test`. Create, rename, and delete a deck; edit a card with a typed or suggested tag; reopen the vault; preview malformed and duplicate imports; cancel and confirm an import; export and reimport a card containing `\n` and `\\` escapes. Review a deck and a multi-tag set with shuffle on and off, then verify End, Restart all, and Retake missed. These checks should be repeated in Fedora and Windows packages.

Issue #19 watcher checks run with `cargo test --lib watcher`. On each desktop, externally create, change, rename, and remove a module, then verify the library updates without losing the current reader view. Open and read a PDF without changing it and confirm no reload notice appears; change an open document and use its Reload notice. Switch vaults and confirm the old vault no longer triggers refresh; verify manual Refresh remains available after a watcher failure.

Issue #17 migration tests run with `cargo test study --lib` in `src-tauri`. They cover populated and missing legacy data, repeat-safe migration, copied-vault references, changed source fingerprints, invalid portable paths, and case-only collisions within and across portable highlight and library keys. They also verify that a missing legacy `.pptx.pdf`/`.ppt.pdf` preview maps only to its exact validated sibling presentation, while a missing ordinary PDF remains an error. The collision test confirms a conflicting record and both original modules remain unchanged; Windows vault-copy behavior still requires manual validation.

Issue #18 export tests run with `cargo test --lib vault_export` in `src-tauri`. They cover relative course and managed entries, empty archives, destination preservation and vault boundaries, case collisions, linked entries, cancellation, source changes, and a streamed multi-megabyte file. Manually export on Fedora and Windows 11; inspect ZIP contents for notes, cards, highlights, library overrides, absence of device-local app data, and `/`-separated names. Cancel during a large export and verify no destination is published. Check insufficient-space and unreadable-file errors, then manually extract to a new folder and select it as a vault; this is not a built-in restore workflow.

### Rust unit and integration tests

Cover native behavior such as:

- Path containment and canonicalization
- Recursive scanning
- Supported-file detection
- Cache key generation
- LibreOffice command construction
- Conversion result validation
- Database migrations

### End-to-end tests

Cover critical workflows:

- First launch and vault selection
- Opening and navigating a PDF
- Restoring reading progress
- Creating, editing, deleting, importing, exporting, and reviewing flashcards
- Flashcards in both themes: enter a deck name, create and rename a deck, edit a card, toggle shuffle and tags, and confirm field text, selected deck state, buttons, and keyboard focus remain legible at 800×600 and narrow widths
- Copying a vault with portable cards, notes, highlights, and library overrides between Fedora and Windows
- Editing and recovering a companion note beside a module
- Missing LibreOffice behavior
- Cached presentation reopening
- Preview cache management: in Settings > Storage, check the empty and populated size, clear generated previews, and reopen a presentation to rebuild its preview. Clearing during conversion must wait for that conversion; a currently open reader stays usable. Verify failures leave a visible message and original modules and app-data study records remain untouched on Fedora and Windows.

### Manual platform tests

Run on Fedora KDE and Windows 11 for:

- Issue #27 Quick Search: on Fedora/WebKitGTK and Windows 11/WebView2, use a representative catalog with duplicate names in different courses, nested folders, PDF/presentation/Markdown modules, Unicode names, and a large course. Search exact names, prefixes, misspellings, folder paths, and file types; confirm exact title matches lead and every result shows its course/module location. Use Ctrl+K, Tab, Up/Down, Enter, and pointer selection; check screen-reader button names, focus rings, and that both methods open the same module or reveal and focus the same course. Switch vaults while the dialog is open and verify old results disappear. Check empty, missing, and inaccessible vaults, then restore access and refresh. Repeat disconnected from the network; source module bytes must remain unchanged.

- Native dialogs
- WebKitGTK versus WebView2 rendering
- File watching

For M7 on each desktop webview, open a PDF, a cached presentation, and a Markdown module. Open Notes and check both panes at 800×600 in light and dark themes; switch to note-only and raw modes, then close the pane with its header control while preserving the reader page and zoom. Check icon control names and keyboard focus. In formatted mode, click below the final heading or list and type a plain paragraph without using a formatting button. Edit headings, lists, and links, restart, and confirm saved content. Change a note file outside Syllex while editing and verify that the conflict keeps both versions available. Rename a module, find its note in Unlinked Notes, relink it, and repeat after copying the vault between Fedora and Windows. Confirm that the original course files never change.

For issue #56 on Fedora/WebKitGTK and Windows/WebView2, insert a current-page link in a PDF note and a cached-presentation note, restart, and follow it to the exact page. Copy the entire vault to the other platform and repeat with the same managed directory; relink a missing note to a new module and confirm its links follow that module. Replace the source bytes and confirm navigation pauses until an explicit rebind and reload; also try a missing module, unavailable LibreOffice preview, an out-of-range page, malformed custom destinations, and a Markdown module. Check formatted and raw note content survives, keyboard access to insertion and links, and unchanged original-module bytes.
- Reload notice for an externally changed open document
- Keyboard shortcuts
- System file opening
- LibreOffice detection and conversion
- Installer behavior
- Rapid PDF page changes and zoom changes while rendering
- Fast bidirectional scrolling through a long PDF in continuous mode
- Confirm PDF.js's viewer buffer releases distant page views without leaving partial canvases
- Complex tables, non-embedded standard fonts, and CMap-encoded text
- The generated PDF from a representative PPT/PPTX in both Syllex and an external viewer
- Issue #1: hover book covers near each window edge and with a long filename at 800×600 and a narrow window; confirm the tooltip flips or clamps inside the visible viewport and keeps its metadata readable in both themes on Fedora/WebKitGTK and Windows/WebView2.
- Viewer sidebar in both themes: compact file icons and names, folder rows without selection tint, and accessible ellipsis actions
- Issue #8: on the bookshelf in both themes, Tab to a book, open it with Enter and Space, then Tab to its visible Display Name and Hide actions; confirm their focus rings and screen reader names include the module name, format, and reading state.
- Issue #39: in Bookshelves, drag a folder above and below a sibling at the vault root and inside a nested course; confirm the placement line, Move up/Move down menu actions, and saved order after closing and reopening the vault. Copy the vault to the other platform and confirm the order follows `.syllex` while original folders and module bytes remain unchanged. Repeat with an unrelated `.syllex` directory already present.
- Issue #11: in the full and compact Explorer trees, Tab into one focused row and use Up, Down, Home, End, Left, Right, Enter, and Space across nested and empty folders and files. Confirm collapsed descendants are skipped, focus and selection are distinct, and Shift+F10 or the context-menu key opens the focused row's actions; Escape restores tree focus. Check screen reader tree, group, expanded, and selected announcements.
- Issue #12: at 800×600 with the reader drawer open and closed, confirm the title has its own line and the other header actions wrap without clipping. Confirm page navigation, view mode toggle, and the visibly labeled Reader Tools button stay reachable. Open Reader Tools by pointer and keyboard, reach Pages, Reading ruler, Highlight, Find, Filter, Fit Width, and Zoom, check focus and pressed states in both themes, then resize narrower and wider without losing canvas access or clipping controls. Confirm search remains reachable below the toolbar.
- Collapse each ancestor of the open PDF and confirm the Current file link remains visible; selecting another file should reveal its tree path
- Issue #10: in both single-page and continuous modes, drag across wrapped text and non-text regions, then switch every reading filter and verify that highlights remain legible and correctly positioned after zoom and navigation
- Issue #10: drag across an image immediately beside selectable text, including near the edge of a text span, and confirm it creates a free-area box without snapping to text; start directly on letters to confirm wrapped text selection still works on Fedora/WebKitGTK and Windows 11/WebView2
- Issue #10: dock page previews on each side, change width and thumbnail scale, close and reopen the document, and verify that one tape per highlight remains and each tape focuses the corresponding region
- Issue #10: verify compact previews have no blank row spacing, use `p1`, `p2`, … labels at the upper corner, keep tapes outside the page edge on either dock, and follow every document filter without recoloring the tape
- Check that the sans-serif page-preview numbers remain legible over thumbnails in both themes and on both WebKitGTK and WebView2.
- Check the supplied horizontal Syllex wordmark on the landing screen in both themes and in the dark header; confirm there is no light panel or duplicate header title. Check the light square icon in the browser tab, a newly installed web-app shortcut, and the native app on Fedora and Windows.
- Issue #13: in single-page mode, use a mouse wheel and trackpad over both the Explorer file list and page-preview strip (including at their ends) and confirm no page flip; wheel over the document and confirm pages still flip. Repeat with previews docked on either side, in continuous mode, and in both webviews. Check Ctrl/Cmd+wheel zoom over the document and explicit page navigation.
- Issue #23: on Fedora/WebKitGTK and Windows 11/WebView2, open a Markdown module with headings, lists, code, a table, and safe links in both themes. Confirm raw HTML and remote images do not load. Check empty, missing, invalid UTF-8, and inaccessible modules show a recoverable state with Open Original. Compare source-file bytes before and after reading.
- Issue #16: select an empty vault and confirm `.syllex/manifest.json` appears while the library remains empty. Repeat with an unrelated `.syllex` entry and confirm Syllex uses `.syllex-1` without changing the unrelated entry. Copy the full vault between Fedora and Windows and confirm the same managed directory is rediscovered and omitted from library views. Make the manifest malformed or set its version higher than supported; confirm the library stays usable, a portable-data warning appears, and the file and `.json.bak` backup remain intact.
- Issue #17: with legacy highlights, a hidden folder, and display names, select the vault and confirm they remain visible after migration and restart. Edit a highlight or name, restart again, and confirm the newer portable edit persists without duplicate records. Copy the vault to the other OS and verify the same data appears while selected path and reading page remain device-local. Rename or change a referenced source module and confirm recovery warnings rather than reassignment. Make one legacy reference missing before migration and confirm no partial `study.json` is published and the SQLite source remains available.
- Issue #25 remains deferred. Current Fedora and Windows builds should show no bookmark controls or operations; earlier `records/bookmarks.json` files must remain untouched.
- Issue #10: after selecting a thumbnail, navigate with Left and Right and confirm only the new current page has the subdued green overlay and frame; its label and highlight tapes remain legible under every filter, and keyboard focus follows the new thumbnail when navigation started from the preview strip
- Issue #10: choose each highlight color from the visible swatches, draw on text and non-text areas, reopen the document, and confirm its color and tape persist; use H, Escape, Done, and the six-second Undo action
- Issue #10: choose Erase beside the color swatches, click a highlighted region to remove only that highlight, and verify its tape disappears and Undo restores both the region and tape; click unhighlighted page space to confirm nothing is removed, then choose a color and draw again
- Issue #10: add more than ten highlights to one page, verify the later tapes layer behind the first column without expanding the row, and use keyboard focus to reach every tape
- Issue #34: change a highlighted module's display name and hide/restore it or its containing folder; verify highlights and reading position remain intact and the source path and bytes stay unchanged on Fedora/WebKitGTK and Windows 11/WebView2
- Issue #38: start the workspace from a library module and from the full reader; add another module and a second view of the same module. In Add module, expand nested course folders, search by module or folder name, and check the empty result state. Confirm the workspace toolbar rows and each pane's combined title-and-controls header have equal-height buttons and dropdowns at 800×600 and narrow widths. Toggle Compact mode in the main workspace header: compact panes show the More view options button, while expanded panes show Zoom and Reading filter selectors inline. Check that switching modes does not reload PDFs or change page, zoom, filter, or pane arrangement, and that the mode choice survives closing and reopening the workspace within the app session. At wide pane widths, check that the title, view actions, and reading controls share one line; at narrow widths, check that they wrap within one header without clipping the title or controls. Check the compact pane icons for drag, duplicate, full reader, and page/continuous mode, including tooltips, accessible names, and visible focus. Confirm long module titles truncate with an ellipsis and reveal the full name on hover. In compact mode, open More view options and check that labeled Zoom and Reading filter dropdowns are available by mouse and keyboard, close on Escape or outside click, and do not change the pane header width. Check that page counts remain clear with the abbreviated p label. Switch between single-page and continuous modes and verify that the page navigation area keeps its width, the navigation buttons disappear in continuous mode, and the mode, zoom, and filter controls do not shift or wrap differently. Focus each pane and use Left/Right for pages, Ctrl+Plus/Ctrl+Minus for zoom, Ctrl+0 for fit width, D for filters, and C for continuous scroll; confirm there are no zoom +/− buttons, plain Plus/Minus does not zoom, and typing in a field does not trigger those shortcuts. In either mode, select Fit height from Zoom and verify the page height tracks that pane when a horizontal divider moves; switch to Fit width and a percentage to confirm the modes are exclusive. Navigate each pane independently in single-page and continuous modes. Drag dividers in both orientations; the divider should preview its new position while PDF pages stay still, then the correct pane widths or heights should change on release. Use arrow keys on a focused divider and verify nested splits remain within the canvas. Drag a view's six-dot handle onto the left, right, top, and bottom drop zones of another pane, then use the keyboard-accessible Move controls for the same layouts. Build a three-view mixed layout and a four-view grid, close a pane, leave and reopen the workspace within the same session, then restart Syllex and confirm the workspace is empty. During rearrangement, confirm loaded panes keep their current page and do not show Loading module again. Check both desktop webviews. A missing PDF, failed presentation conversion, and an empty library should show usable states without changing original files.
- Workspace picker layering: with one or more views open, open Add module and confirm its folder tree, search field, and results appear above every pane header and remain clickable. Repeat with Highlight in the main toolbar, at 800×600 and a narrow window, on Fedora/WebKitGTK and Windows 11/WebView2. For view arrangement, drag a handle over each edge of another view, including its header edge; release on empty space and confirm the layout stays put. In single-page mode, press Left or Right repeatedly after changing pages without clicking the view again; the selected view should keep responding even if PDF.js replaced the focused page element.
- Issue #38 highlighting: select a workspace pane, then press H or choose Highlight in the main workspace toolbar. Verify its color/eraser popover targets only the selected pane and that selecting another pane ends the previous pane's highlight mode. Select each color, draw across text and a blank area, and erase a mark. Check Undo after saving and erasing, including failure states. Open a second view of the same module and verify changes appear there without reloading the PDF; then open the full reader and verify the same marks remain. Confirm no per-pane Highlight button or page-preview tapes appear in the workspace. Repeat in single-page and continuous modes on Fedora/WebKitGTK and Windows/WebView2; source module bytes must stay unchanged.

The viewer sidebar change is React/CSS only and uses the same behavior on Fedora/WebKitGTK and Windows/WebView2. Validate menu positioning, keyboard focus, and the sticky Current file link on both targets during the PDF smoke test.

Issue #10 currently uses a bundled SQLite database in platform application data. M6 must test migration to versioned portable vault data before changing the storage owner; visual highlighting, thumbnail rendering, focus navigation, and filter contrast still need manual validation in both webviews.

Issue #57: focused Rust tests check version 1 study-record reading and version 2 upgrade without losing highlight geometry or source bytes, plus comment text validation. Manually check comment create/edit/remove from a selected highlight in the full reader, read-only current-page comments in the selected workspace pane, stale or changed-module save errors, and vault-copy behavior on Fedora/WebKitGTK and Windows/WebView2.

For the personal release, test collision-safe managed-directory creation, identification after a manual vault copy, refusal to adopt an unrelated `.syllex` directory, atomic portable writes, and recovery from interrupted or externally conflicting edits. Copy the vault Fedora-to-Windows and Windows-to-Fedora and verify cards, notes, highlights, hidden flags, and display names without absolute path leakage or misattached data. Confirm selected vault path, last-read page, and display preferences remain per device. Verify one-deck and multi-tag review, optional shuffle, session-only Known/Unknown, and each end-of-session choice. Check formatted and raw note editing, closing the note pane, note-only mode, and Unlinked Notes recovery.

Before M6, verify that a selected vault and reading page survive restart, and that a missing vault remains selectable for recovery. Check that the legacy webview page is migrated only for its original vault, and that equal relative PDF names in different vaults retain separate positions. On Fedora and Windows 11, import a module into a course, repeat the same-name import, and confirm the first module bytes remain unchanged; a failed copy must leave no visible partial module.
For issue #33, scan a nested vault with an ancestor link, an outside-vault link or junction, and an unreadable folder. The scan must finish, show reachable modules once, and surface warnings for skipped entries. For issue #34, hide and restore a module and a nonempty folder, change a display name, restart, and confirm the metadata persists without any source-file operation. Native checks cover database migrations and path validation; both webviews still need manual UI validation.

The selected vault and reading position remain in platform app-data SQLite; a moved or unreadable selected root shows a vault-recovery action. A readable root may contain an unreadable child: the scanner keeps other modules and reports the skipped entry. Linked directories and Windows reparse points are skipped during scanning and vault-manager listing. Import stages a copy at the vault root and publishes to the course through the vault directory handle with no-clobber semantics; a copy failure removes its temporary file. On Fedora, use focused native checks for persistence, nested folders, linked entries, same-name imports, injected copy failure, and a replaced course path during import. On Windows 11, manually repeat those workflows with a directory junction and a locked or unreadable folder, and check the native app-data location and WebView2 recovery UI before closing #31–#34.

## Required fixtures

Create synthetic, legally distributable fixtures containing:

- Small and large PDFs
- A password-protected or unreadable PDF
- PPTX with ordinary slides
- Filenames with spaces and Unicode
- Nested directories
- Symlink/path-escape scenarios
- Valid, invalid, and duplicate flashcard import records with non-comma question/answer separators; add multiline cases only after the format rule is decided

Never commit real student modules or personal flashcard data as fixtures.

## Platform matrix

| Check | Fedora | Windows 11 |
| --- | --- | --- |
| Unit tests | Required locally | Required in CI |
| Native build | Required locally | Required in CI |
| PDF smoke test | Required | Required per milestone |
| LibreOffice conversion | Required | Required per conversion milestone |
| Installer smoke test | Before release | Before release |

Development checks run locally on Fedora. CI must compile and test the Windows target before merging. Platform-sensitive milestones still require periodic manual testing of packaged builds on the Windows 11 PC.

The Windows pull-request workflow in `.github/workflows/windows-checks.yml` runs the frontend build, all frontend tests through `npm test`, Rust formatting and tests, and a native Tauri compile without packaging. The manually dispatched `.github/workflows/windows-installer.yml` builds an NSIS installer artifact. Follow `docs/PERSONAL_RELEASE.md` for Fedora RPM/AppImage builds, installation and offline smoke tests, and two-way manual vault-copy validation. A green workflow does not replace the Fedora/WebKitGTK and Windows 11/WebView2 desktop checks above.

## Performance checks

Measure rather than promise fixed targets before representative hardware and documents are selected. Track:

- Cold and warm startup time
- Time to show the initial library
- Scan time for large vaults
- Time to first PDF page
- Memory while scrolling a long PDF
- Cached and uncached presentation-open time

For continuous PDF scrolling, memory should be bounded by pages near the viewport rather than the total number of pages already visited. Test at multiple zoom levels and display scale factors on Fedora/WebKitGTK and Windows 11/WebView2.

Vault indexing must remain read-only and should avoid redundant per-entry filesystem metadata probes. Search validation should cover repeated, cancelled, and rapid query changes: only the latest query may update the interface, and extracted PDF text must remain bounded by the in-memory cache. These behaviors use browser and Rust standard APIs, so they have no platform-specific dependency; verify them on Fedora/WebKitGTK and Windows 11/WebView2 as part of the existing search and large-vault smoke tests.

For issue #28, search text repeated on one page and across PDF.js text items. Select the second occurrence in Quick Search and confirm the reader scrolls to and outlines that occurrence, including after switching pages and at several zoom levels. Repeat with a cached presentation, then clear its preview and search again. Change a source file externally, use Refresh, switch vaults, and confirm stale hits disappear. Search a scanned PDF, malformed PDF, and protected PDF alongside a readable PDF; the readable result must remain available. Confirm PDF and presentation source bytes remain unchanged. Run this on Fedora/WebKitGTK and Windows 11/WebView2; automated tests cover revision invalidation, cancellation, and text offset mapping but cannot prove native text-layer geometry.

For issue #29, search a companion note and both sides of a card from Quick Search, check source badges, excerpts, and front-before-back ranking, then follow results to the note near the selected text and the card in its deck. Edit and remove notes and cards, import cards, switch vaults, and repeat a query to confirm fresh results. Test empty decks and a note over 8 MiB, invalid UTF-8, unreadable note, and corrupt portable records; affected sources must be skipped or reported while the rest remain searchable. Repeat the navigation smoke test on Fedora/WebKitGTK and Windows 11/WebView2 with no network connection.
