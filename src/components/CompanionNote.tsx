import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { Markdown } from "@tiptap/markdown";
import { safeMarkdownLink } from "../utils/markdownSafety";
import { companionEditorExtensions, safeEditorDocument } from "../utils/companionMarkdown";
import "./CompanionNote.css";

interface Note { id: string; module: string; content: string; revision: string }
type SaveStatus = "saved" | "editing" | "saving" | "error";
function retainedDraftKey(vaultRoot: string, id: string) { return `syllex-note-draft:${vaultRoot}:${id}`; }
function retainDraft(key: string, content: string) { try { localStorage.setItem(key, content); } catch { /* Native recovery remains available. */ } }
function clearRetainedDraft(key: string) { try { localStorage.removeItem(key); } catch { /* Ignore unavailable browser storage. */ } }
function FormattedEditor({ content, onChange }: { content: string; onChange: (value: string) => void }) {
  const initialContent = useMemo(() => safeEditorDocument(content), []);
  const editor = useEditor({
    extensions: [companionEditorExtensions, Markdown],
    content: initialContent,
    immediatelyRender: false,
    editorProps: { attributes: { "aria-label": "Formatted companion note", role: "textbox", "aria-multiline": "true" } },
    onUpdate: ({ editor }) => onChange(editor.getMarkdown()),
  });
  if (!editor) return null;
  function addLink() {
    const input = window.prompt("Link URL (https, http, or mailto):");
    if (!input) return;
    const href = safeMarkdownLink(input);
    if (href && !href.startsWith("#")) editor?.chain().focus().setLink({ href }).run();
  }
  return <div className="companion-formatted">
    <div className="companion-format-toolbar" aria-label="Note formatting">
      <button type="button" onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}>H1</button>
      <button type="button" onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>H2</button>
      <button type="button" onClick={() => editor.chain().focus().toggleBold().run()}>Bold</button>
      <button type="button" onClick={() => editor.chain().focus().toggleItalic().run()}>Italic</button>
      <button type="button" onClick={() => editor.chain().focus().toggleBulletList().run()}>Bullets</button>
      <button type="button" onClick={() => editor.chain().focus().toggleOrderedList().run()}>Numbers</button>
      <button type="button" onClick={addLink}>Link</button>
    </div>
    <div className="companion-editor-scroll" onClickCapture={(event) => {
      const anchor = (event.target as HTMLElement).closest("a");
      if (anchor && !safeMarkdownLink(anchor.getAttribute("href") || undefined)) event.preventDefault();
    }}><EditorContent editor={editor} aria-label="Formatted companion note" /></div>
  </div>;
}

export function CompanionNote({ module, vaultRoot }: { module: string; vaultRoot: string }) {
  const [note, setNote] = useState<Note | null>(null);
  const [draft, setDraft] = useState("");
  const [savedDraft, setSavedDraft] = useState("");
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [error, setError] = useState<string | null>(null);
  const [raw, setRaw] = useState(false);
  const [editorVersion, setEditorVersion] = useState(0);
  const [recoveryPath, setRecoveryPath] = useState<string | null>(null);
  const [pendingDraft, setPendingDraft] = useState<string | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const savingRef = useRef(false);
  const savePromiseRef = useRef<Promise<string> | null>(null);
  const revisionRef = useRef("");
  const savedDraftRef = useRef("");
  const noteRef = useRef<Note | null>(null);
  noteRef.current = note;

  useEffect(() => {
    let active = true;
    setNote(null); setError(null); setDraft(""); setSavedDraft(""); setPendingDraft(null); setRaw(false);
    invoke<Note>("open_companion_note", { module }).then((loaded) => {
      if (!active) return;
      setNote(loaded); revisionRef.current = loaded.revision;
      setDraft(loaded.content); setSavedDraft(loaded.content); savedDraftRef.current = loaded.content;
      let retained: string | null = null;
      try { retained = localStorage.getItem(retainedDraftKey(vaultRoot, loaded.id)); } catch { /* Ignore unavailable browser storage. */ }
      setPendingDraft(retained && retained !== loaded.content ? retained : null);
      setEditorVersion((value) => value + 1);
    }).catch((failure: unknown) => { if (active) setError(String(failure)); });
    return () => { active = false; };
  }, [module, vaultRoot]);

  useEffect(() => () => {
    const loaded = noteRef.current;
    if (!loaded) return;
    const key = retainedDraftKey(vaultRoot, loaded.id);
    const flush = async () => {
      if (savePromiseRef.current) {
        try { await savePromiseRef.current; } catch { return; }
      }
      const latest = draftRef.current;
      if (latest === savedDraftRef.current) return;
      try {
        const revision = await invoke<string>("save_companion_note", { id: loaded.id, content: latest, expectedRevision: revisionRef.current });
        revisionRef.current = revision;
        clearRetainedDraft(key);
      } catch { retainDraft(key, latest); }
    };
    void flush();
  }, [module, vaultRoot]);

  useEffect(() => {
    if (!note || error || draft === savedDraft || savingRef.current) return;
    setStatus("editing");
    const timer = window.setTimeout(async () => {
      if (savingRef.current) return;
      savingRef.current = true;
      setStatus("saving");
      const content = draftRef.current;
      try {
        const request = invoke<string>("save_companion_note", {
          id: note.id, content, expectedRevision: revisionRef.current,
        });
        savePromiseRef.current = request;
        const revision = await request;
        revisionRef.current = revision;
        savedDraftRef.current = content;
        setSavedDraft(content);
        setStatus("saved");
        clearRetainedDraft(retainedDraftKey(vaultRoot, note.id));
      } catch (failure) {
        setError(String(failure));
        setStatus("error");
      } finally { savingRef.current = false; savePromiseRef.current = null; }
    }, 700);
    return () => window.clearTimeout(timer);
  }, [draft, savedDraft, note, error, vaultRoot]);

  useEffect(() => {
    if (!note || draft === savedDraft) return;
    retainDraft(retainedDraftKey(vaultRoot, note.id), draft);
  }, [draft, savedDraft, note, vaultRoot]);

  async function keepRecoveryCopy() {
    if (!note) return false;
    try {
      const path = await invoke<string>("save_companion_recovery", { id: note.id, content: draftRef.current });
      setRecoveryPath(path);
      return true;
    } catch (failure) { setError(String(failure)); return false; }
  }

  async function reloadDiskVersion() {
    if (!note) return;
    try {
      if (draftRef.current !== savedDraftRef.current && !await keepRecoveryCopy()) return;
      const loaded = await invoke<Note>("open_companion_note", { module });
      setNote(loaded); revisionRef.current = loaded.revision;
      setDraft(loaded.content); setSavedDraft(loaded.content); savedDraftRef.current = loaded.content;
      clearRetainedDraft(retainedDraftKey(vaultRoot, loaded.id));
      setPendingDraft(null); setError(null); setStatus("saved"); setEditorVersion((value) => value + 1);
    } catch (failure) { setError(String(failure)); }
  }

  async function preserveRetainedDraft() {
    if (!note || pendingDraft === null) return;
    try {
      const path = await invoke<string>("save_companion_recovery", { id: note.id, content: pendingDraft });
      setRecoveryPath(path); setPendingDraft(null);
      clearRetainedDraft(retainedDraftKey(vaultRoot, note.id));
    } catch (failure) { setError(String(failure)); }
  }

  return <section className="companion-note-panel" aria-label="Companion note">
    <header className="companion-note-header">
      <strong>Notes</strong>
      <span role="status" aria-live="polite">{status === "saved" ? "Saved" : status === "editing" ? "Unsaved changes" : status === "saving" ? "Saving…" : "Save failed"}</span>
      <button type="button" aria-pressed={raw} disabled={!note} onClick={() => setRaw((value) => !value)}>{raw ? "Formatted" : "Raw Markdown"}</button>
    </header>
    {!note && !error && <p className="companion-note-state">Opening note…</p>}
    {note && pendingDraft !== null && <div className="companion-note-error" role="alert">
      <p>An unsaved draft from a previous session is available. Save a recovery copy before comparing it with the disk version.</p>
      <button type="button" onClick={preserveRetainedDraft}>Save retained draft as recovery copy</button>
      <details><summary>View retained draft</summary><pre>{pendingDraft}</pre></details>
    </div>}
    {error && <div className="companion-note-error" role="alert">
      <p>{error}</p>
      {note && <div className="companion-note-recovery-actions">
        <button type="button" onClick={keepRecoveryCopy}>Save draft as recovery copy</button>
        <button type="button" onClick={reloadDiskVersion}>Reload disk version</button>
      </div>}
      {recoveryPath && <p>Recovery copy saved: {recoveryPath}</p>}
      {!note && <button type="button" onClick={() => { setError(null); invoke<Note>("open_companion_note", { module }).then((loaded) => {
        setNote(loaded); revisionRef.current = loaded.revision; setDraft(loaded.content); setSavedDraft(loaded.content); savedDraftRef.current = loaded.content;
      }).catch((failure) => setError(String(failure))); }}>Retry</button>}
    </div>}
    {note && (raw
      ? <textarea className="companion-raw-editor" aria-label="Raw Markdown companion note" value={draft} onChange={(event) => setDraft(event.target.value)} />
      : <FormattedEditor key={`${note.id}:${editorVersion}:${raw}`} content={draft} onChange={setDraft} />)}
  </section>;
}
