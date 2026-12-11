import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { Markdown } from "@tiptap/markdown";
import { pageLinkHref, pageLinkNumber, safeCompanionLink, safeMarkdownLink } from "../utils/markdownSafety";
import { companionEditorExtensions, safeEditorDocument } from "../utils/companionMarkdown";
import { CloseIcon, CodeIcon, PencilIcon } from "./Icons";
import "./CompanionNote.css";

interface Note { id: string; module: string; content: string; revision: string }
type SaveStatus = "saved" | "editing" | "saving" | "error";
function retainedDraftKey(vaultRoot: string, id: string) { return `syllex-note-draft:${vaultRoot}:${id}`; }
function retainDraft(key: string, content: string) { try { localStorage.setItem(key, content); } catch { /* Native recovery remains available. */ } }
function clearRetainedDraft(key: string) { try { localStorage.removeItem(key); } catch { /* Ignore unavailable browser storage. */ } }
function FormattedEditor({ content, onChange, currentPage, onBind, onFollow }: {
  content: string; onChange: (value: string) => void; currentPage?: number;
  onBind: () => Promise<void>; onFollow: (page: number) => void;
}) {
  const initialContent = useMemo(() => safeEditorDocument(content), []);
  const editor = useEditor({
    extensions: [companionEditorExtensions, Markdown],
    content: initialContent,
    immediatelyRender: false,
    editorProps: { attributes: { "aria-label": "Formatted companion note", role: "textbox", "aria-multiline": "true" } },
    onUpdate: ({ editor }) => onChange(editor.getMarkdown()),
  });
  if (!editor) return null;
  const activeEditor = editor;
  function addLink() {
    const input = window.prompt("Link URL (https, http, or mailto):");
    if (!input) return;
    const href = safeMarkdownLink(input);
    if (href && !href.startsWith("#")) editor?.chain().focus().setLink({ href }).run();
  }
  async function addPageLink() {
    const href = pageLinkHref(currentPage ?? 0);
    if (!href) return;
    try {
      await onBind();
      const selected = !activeEditor.state.selection.empty;
      if (selected) activeEditor.chain().focus().setLink({ href }).run();
      else activeEditor.chain().focus().insertContent({ type: "text", text: `Page ${currentPage}`, marks: [{ type: "link", attrs: { href } }] }).run();
    } catch { /* The parent shows the binding error. */ }
  }
  function focusBlankArea(event: React.MouseEvent<HTMLDivElement>) {
    const editorElement = event.currentTarget.querySelector<HTMLElement>(".tiptap");
    const lastBlock = editorElement?.lastElementChild;
    if (!editorElement || !lastBlock || event.clientY <= lastBlock.getBoundingClientRect().bottom) return;
    event.preventDefault();
    if (lastBlock.tagName !== "P" || lastBlock.textContent?.trim()) {
      activeEditor.chain().focus("end").insertContentAt(activeEditor.state.doc.content.size, { type: "paragraph" }).run();
    } else {
      activeEditor.chain().focus("end").run();
    }
  }
  return <div className="companion-formatted">
    <div className="companion-format-toolbar" role="toolbar" aria-label="Note formatting">
      <div className="companion-format-group" role="group" aria-label="Headings">
        <button type="button" aria-label="Heading 1" title="Heading 1" aria-pressed={editor.isActive("heading", { level: 1 })} onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}>H1</button>
        <button type="button" aria-label="Heading 2" title="Heading 2" aria-pressed={editor.isActive("heading", { level: 2 })} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>H2</button>
      </div>
      <div className="companion-format-group" role="group" aria-label="Text style">
        <button type="button" aria-label="Bold" title="Bold" aria-pressed={editor.isActive("bold")} onClick={() => editor.chain().focus().toggleBold().run()}><strong>B</strong></button>
        <button type="button" aria-label="Italic" title="Italic" aria-pressed={editor.isActive("italic")} onClick={() => editor.chain().focus().toggleItalic().run()}><em>I</em></button>
      </div>
      <div className="companion-format-group" role="group" aria-label="Lists">
        <button type="button" aria-label="Bulleted list" title="Bulleted list" aria-pressed={editor.isActive("bulletList")} onClick={() => editor.chain().focus().toggleBulletList().run()}><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M9 6h12M9 12h12M9 18h12" /><circle cx="4" cy="6" r="1" fill="currentColor" /><circle cx="4" cy="12" r="1" fill="currentColor" /><circle cx="4" cy="18" r="1" fill="currentColor" /></svg></button>
        <button type="button" aria-label="Numbered list" title="Numbered list" aria-pressed={editor.isActive("orderedList")} onClick={() => editor.chain().focus().toggleOrderedList().run()}><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M9 6h12M9 12h12M9 18h12M3 5h2v4M3 15h2l-2 3h2" /></svg></button>
      </div>
      <div className="companion-format-group" role="group" aria-label="Links">
        <button type="button" aria-label="Insert link" title="Insert link" onClick={addLink}><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.1 0l2-2a5 5 0 0 0-7.1-7.1l-1.1 1.1" /><path d="M14 11a5 5 0 0 0-7.1 0l-2 2a5 5 0 0 0 7.1 7.1l1.1-1.1" /></svg></button>
        {currentPage !== undefined && <button type="button" onClick={() => { void addPageLink(); }} aria-label={`Link current page ${currentPage}`} title={`Link current page ${currentPage}`}><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 3h10l4 4v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" /><path d="M15 3v5h4M8 14h8M8 17h5" /></svg></button>}
      </div>
    </div>
    <div className="companion-editor-scroll" onMouseDown={focusBlankArea} onClickCapture={(event) => {
      const anchor = (event.target as HTMLElement).closest("a");
      if (!anchor) return;
      const href = anchor.getAttribute("href") || undefined;
      const page = pageLinkNumber(href);
      if (page !== null) { event.preventDefault(); onFollow(page); }
      else if (!safeCompanionLink(href)) event.preventDefault();
    }} onKeyDownCapture={(event) => {
      if (event.key !== "Enter") return;
      const anchor = (event.target as HTMLElement).closest("a");
      const page = pageLinkNumber(anchor?.getAttribute("href") || undefined);
      if (page !== null) { event.preventDefault(); onFollow(page); }
    }}><EditorContent editor={editor} aria-label="Formatted companion note" /></div>
  </div>;
}

export function CompanionNote({ module, vaultRoot, currentPage, onNavigatePage, onReloadSource, initialSearch, onClose }: {
  module: string; vaultRoot: string; currentPage?: number;
  onNavigatePage?: (page: number) => string | null; onReloadSource?: () => void;
  initialSearch?: { offset: number; query: string } | null;
  onClose: () => void;
}) {
  const [note, setNote] = useState<Note | null>(null);
  const [draft, setDraft] = useState("");
  const [savedDraft, setSavedDraft] = useState("");
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [error, setError] = useState<string | null>(null);
  const [raw, setRaw] = useState(!!initialSearch);
  const rawRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!note || !initialSearch || !raw) return;
    const field = rawRef.current;
    if (!field) return;
    const prefix = Array.from(note.content).slice(0, initialSearch.offset).join("");
    const offset = prefix.length;
    const end = offset + initialSearch.query.length;
    field.focus();
    field.setSelectionRange(offset, end);
  }, [note, initialSearch, raw]);
  const [editorVersion, setEditorVersion] = useState(0);
  const [recoveryPath, setRecoveryPath] = useState<string | null>(null);
  const [pendingDraft, setPendingDraft] = useState<string | null>(null);
  const [linkMessage, setLinkMessage] = useState<string | null>(null);
  const [canRebind, setCanRebind] = useState(false);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const savingRef = useRef(false);
  const savePromiseRef = useRef<Promise<string> | null>(null);
  const revisionRef = useRef("");
  const savedDraftRef = useRef("");
  const noteRef = useRef<Note | null>(null);
  noteRef.current = note;

  const normalizedModule = useMemo(() => module.replace(/\\/g, "/"), [module]);

  useEffect(() => {
    let active = true;
    setNote(null); setError(null); setDraft(""); setSavedDraft(""); setPendingDraft(null); setRaw(!!initialSearch); setLinkMessage(null); setCanRebind(false);
    invoke<Note>("open_companion_note", { module: normalizedModule }).then((loaded) => {
      if (!active) return;
      setNote(loaded); revisionRef.current = loaded.revision;
      setDraft(loaded.content); setSavedDraft(loaded.content); savedDraftRef.current = loaded.content;
      let retained: string | null = null;
      try { retained = localStorage.getItem(retainedDraftKey(vaultRoot, loaded.id)); } catch { /* Ignore unavailable browser storage. */ }
      setPendingDraft(retained && retained !== loaded.content ? retained : null);
      setEditorVersion((value) => value + 1);
    }).catch((failure: unknown) => { if (active) setError(String(failure)); });
    return () => { active = false; };
  }, [normalizedModule, vaultRoot]);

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
      const loaded = await invoke<Note>("open_companion_note", { module: normalizedModule });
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

  async function bindLinks(rebindChanged = false) {
    if (!note) return;
    try {
      const state = await invoke<"ready" | "unbound" | "changed">("page_link_status", { id: note.id });
      if (state !== "ready") await invoke("bind_page_links", { id: note.id, rebindChanged });
      setLinkMessage(null); setCanRebind(false);
      if (state !== "ready") onReloadSource?.();
    } catch (failure) { setLinkMessage(String(failure)); setCanRebind(true); throw failure; }
  }

  async function followPage(page: number) {
    if (!note || !onNavigatePage) return;
    try {
      const state = await invoke<"ready" | "unbound" | "changed">("page_link_status", { id: note.id });
      if (state !== "ready") {
        setCanRebind(true);
        setLinkMessage(state === "changed" ? "The source module changed. Review it, then rebind page links to this version." : "These page links have no source binding. Review the module, then bind them.");
        return;
      }
      setCanRebind(false);
      setLinkMessage(onNavigatePage(page));
    } catch (failure) { setCanRebind(false); setLinkMessage(String(failure)); }
  }

  return <section className="companion-note-panel" aria-label="Companion note">
    <header className="companion-note-header">
      <div className="companion-note-heading">
        <strong>Notes</strong>
        <span className={`companion-save-status status-${status}`} role="status" aria-live="polite">{status === "saved" ? "Saved" : status === "editing" ? "Unsaved changes" : status === "saving" ? "Saving…" : "Save failed"}</span>
      </div>
      <div className="companion-note-actions">
        <button type="button" className="companion-mode-button" aria-label={raw ? "Switch to formatted editing" : "Edit raw Markdown"} aria-pressed={raw} disabled={!note} onClick={() => setRaw((value) => !value)} title={raw ? "Switch to formatted editing" : "Edit raw Markdown"}>{raw ? <PencilIcon size={16} /> : <CodeIcon size={16} />}</button>
        <button type="button" className="companion-close-button" aria-label="Close notes" title="Close notes" onClick={onClose}><CloseIcon size={16} /></button>
      </div>
    </header>
    {linkMessage && <div className="companion-note-error" role="alert"><p>{linkMessage}</p>{canRebind && <button type="button" onClick={() => { void bindLinks(true).catch(() => {}); }}>Rebind page links to current module</button>}</div>}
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
      ? <textarea ref={rawRef} className="companion-raw-editor" aria-label="Raw Markdown companion note" value={draft} onChange={(event) => setDraft(event.target.value)} />
      : <FormattedEditor key={`${note.id}:${editorVersion}:${raw}`} content={draft} onChange={setDraft} currentPage={currentPage} onBind={bindLinks} onFollow={(page) => { void followPage(page); }} />)}
  </section>;
}
