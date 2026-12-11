import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { VaultNode } from "../types/vault";
import { markdownComponents } from "../utils/markdownComponents";
import { useDialogA11y } from "../utils/useDialogA11y";
import "./MarkdownViewer.css";
import "./CompanionNote.css";

interface Unlinked { id: string; module: string }
interface Note extends Unlinked { content: string; revision: string }
function files(nodes: VaultNode[]): VaultNode[] { return nodes.flatMap((node) => node.node_type === "Folder" ? files(node.children) : [node]); }

export function UnlinkedNotes({ nodes, initialHit, onClose }: { nodes: VaultNode[]; initialHit?: { id: string; query: string; offset: number } | null; onClose: () => void }) {
  const [items, setItems] = useState<Unlinked[]>([]);
  const [selected, setSelected] = useState<Note | null>(null);
  const [target, setTarget] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogA11y({ isOpen: true, onClose, containerRef: dialogRef });
  const options = files(nodes);
  useEffect(() => {
    invoke<Unlinked[]>("list_unlinked_notes").then(setItems).catch((failure) => setError(String(failure))).finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    if (initialHit) void inspect(initialHit.id);
  }, [initialHit]);
  async function inspect(id: string) {
    try { setSelected(await invoke<Note>("open_unlinked_note", { id })); setError(null); }
    catch (failure) { setError(String(failure)); }
  }
  async function relink() {
    if (!selected || !target) return;
    try {
      await invoke("relink_companion_note", { id: selected.id, module: target.replace(/\\/g, "/") });
      setItems((current) => current.filter((item) => item.id !== selected.id));
      setSelected(null); setTarget(""); setError(null);
    } catch (failure) { setError(String(failure)); }
  }
  return <div ref={dialogRef} className="pdf-viewer-overlay markdown-reader unlinked-notes-view" role="dialog" aria-modal="true" aria-label="Unlinked Notes">
    <header className="markdown-reader-toolbar"><button type="button" className="toolbar-btn" onClick={onClose}>Back to library</button><strong>Unlinked Notes</strong></header>
    <main className="markdown-reader-scroll">
      {loading && <p role="status">Finding unlinked notes…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !error && items.length === 0 && <p>No unlinked notes in this vault.</p>}
      <ul className="unlinked-note-list">{items.map((item) => <li key={item.id}>
        <button type="button" onClick={() => inspect(item.id)}>{item.module}</button>
      </li>)}</ul>
      {selected && <section aria-label="Recovered note" className="unlinked-note-detail">
        <h2>Note from {selected.module}</h2>
        {initialHit?.id === selected.id && <p>Match near: <mark>{Array.from(selected.content).slice(Math.max(0, initialHit.offset - 30), initialHit.offset + initialHit.query.length + 50).join("")}</mark></p>}
        <article className="markdown-reader-content"><ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={markdownComponents}>{selected.content}</ReactMarkdown></article>
        <label>Relink to module <select value={target} onChange={(event) => setTarget(event.target.value)}>
          <option value="">Choose a module</option>
          {options.map((node) => <option key={node.relative_path} value={node.relative_path}>{node.relative_path}</option>)}
        </select></label>
        <button type="button" disabled={!target} onClick={relink}>Relink note</button>
      </section>}
    </main>
  </div>;
}
