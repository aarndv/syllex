# File Formats

## Course modules

- `.pdf`: displayed through PDF.js
- `.ppt` and `.pptx`: converted to a cached PDF when LibreOffice is available
- `.md`: existing course Markdown modules are rendered read-only inside Syllex

App-created companion notes are separate `.md` files in Syllex's managed vault-root directory. They are edited only through the note workflow and do not appear as ordinary course modules. Extension checks are only an initial filter; all file content remains untrusted.

## Managed vault data

The portable store uses `.syllex` at the vault root when free. If that name belongs to unrelated content, Syllex chooses the first free `.syllex-N` directory. Discovery scans root entries for the exact `owner` marker text `syllex-folder-order-v1` (retained for compatibility with existing folder orders); copying the whole vault preserves the chosen name and marker. An unrelated entry is left untouched. Managed directories are hidden from ordinary module scans.

The directory has a `manifest.json` with `format: "syllex-portable"`, `version: 1`, and `path_format: "vault-relative-posix-v1"`. Existing `folder-order.json` remains supported. `records/study.json` atomically groups migrated highlights and library overrides; `records/cards.json` stores independent decks and their plain-text cards. Each record has an outer `version` and a `data` value; cards, notes, and bookmarks remain at version 1, while study records use version 2 after an issue #57 write. `records/notes.json` is an array of `{ id, module }` entries, with vault-relative POSIX module identities and stable SHA-256 note IDs derived from the module path, with a collision-safe alternate when needed. Relinking changes the module identity while retaining the note ID. Each note is `notes/<id>.md`; `notes/<id>.md.bak` retains its previous saved version. Conflict recovery copies are kept in `notes/recovery/`. These files are created only when their features use them. No live SQLite database, generated preview, or converted document belongs here.

Portable module identities are vault-relative paths with `/` separators and exact case, such as `Course/Unit 1/Lecture.pdf`. They contain no absolute prefix, `.` or `..` segment, empty segment, backslash, control character, Windows-forbidden character, trailing dot or space, or Windows device name. A missing referenced module remains unlinked; Syllex must not guess a new match by filename or case. Reading position, selected vault path, and preferences stay in device-local app data.

Rust validates the marker, manifest, record version, path boundaries, and regular-file status before use. Writes stage a file in the managed directory and replace it atomically after syncing; a revision hash guards against replacing edits made since the last read. Each manifest or record retains a `.json.bak` copy of the last known-good bytes. Invalid, corrupt, or newer files are reported and preserved for recovery; Syllex never silently substitutes the backup. Note naming belongs to its feature issue. Existing SQLite highlights and overrides remain intact as a migration recovery source.

`records/study.json` has `data.highlights` and `data.library` maps keyed by vault-relative module paths. A highlight set stores the source module's SHA-256 and its existing highlight IDs, pages, colors, and normalized rectangles. A library entry stores its display name, hidden flag, folder flag, and source SHA-256 for files. Paths in and across both maps must be distinct even when compared without case, because separate Fedora modules with case-only name differences cannot both survive a Windows vault copy. A conflicting existing record is reported for recovery and preserved without changing the original modules. The migration writes both maps in one snapshot, verifies them, and leaves the old SQLite databases intact. Subsequent edits update the portable snapshot. A changed or missing referenced file is reported for recovery rather than matched to another file. Folder references are checked by path and type. The selected vault, reading position, and preferences remain device-local.

For issue #57, a highlight may additionally contain an optional `comment` string (plain text, at most 4,000 Unicode characters). Existing study record version 1 decodes with no comments; the next write emits study record version 2, leaving the manifest and other record versions at 1. Version 2 retains all existing highlight fields and IDs. Older releases reject the newer study version and leave its bytes intact. Clearing a comment omits the field. Comment updates compare the editor's prior value to the stored value and use the portable record revision guard; changed or missing source modules remain unavailable for editing and their study data is preserved for recovery.

## Page bookmarks

`records/bookmarks.json` is an optional, separate version 1 portable record. Its `data.modules` map uses validated vault-relative POSIX paths as keys. Each value contains the source module's SHA-256 and an `items` array of `{ id, name, page_number }`. Only PDF, PPT, and PPTX paths are accepted. IDs are unique, pages are positive, names are bounded printable text, and case-only module-key collisions are rejected. An absent record means there are no bookmarks; no migration of `study.json` is needed. Each update uses the portable record revision and backup mechanism. Missing or changed source modules keep their bookmarks for recovery; Syllex does not open or rename those bookmarks against a replacement module. The user may remove stale bookmarks explicitly.

## Flashcard import and export

Flashcards are plain-text question/answer pairs. An import must ask the user for the separator between question and answer; separate cards default to newline separation. The format must not assume comma-only CSV. Syllex previews parsed cards, errors, and duplicates before any confirmed write. Blank questions or answers and malformed or unsupported input must produce actionable explanations. Cancel or validation failure writes nothing.

For M6, an import targets one existing deck selected in Syllex. One physical UTF-8 line represents one card; the owner chooses a question/answer separator, and a third field after that same separator is an optional plain-text tag. Literal `\n` within a field means a line break in the card text, and `\\` means a literal backslash. Other backslash escapes are invalid. The separator itself cannot occur inside a field, so the preview must flag such records instead of guessing their boundaries. Blank lines do not create cards. Export uses the same separator and escaping rules so its output can be imported on Fedora or Windows; decks are selected at import time, not embedded in each record.

## Later full-vault archive

A full-vault ZIP export is planned after the personal release. It should include original course files and the managed Syllex directory, omit live databases and disposable caches, and be written to a user-selected external location. Restore, collision handling, and cross-platform path normalization require their own reviewed design before implementation.
