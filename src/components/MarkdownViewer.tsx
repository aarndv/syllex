import { useErrorState } from "../utils/errorNotifications";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { VaultNode } from "../types/vault";
import { OpenOriginalButton } from "./OpenOriginalButton";
import { markdownComponents } from "../utils/markdownComponents";
import { CompanionNote } from "./CompanionNote";
import "./MarkdownViewer.css";

interface MarkdownModule { content: string }

export function MarkdownViewer({ node, vaultRoot, initialNoteSearch, onClose }: { node: VaultNode; vaultRoot: string; initialNoteSearch?: { offset: number; query: string } | null; onClose: () => void }) {
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useErrorState();
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [notesOpen, setNotesOpen] = useState(!!initialNoteSearch);
  const [noteLayout, setNoteLayout] = useState<"both" | "document" | "note">(initialNoteSearch ? "note" : "both");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setContent(null);
    setError(null);
    invoke<MarkdownModule>("read_markdown_module", { relativePath: node.relative_path })
      .then((result) => { if (active) setContent(result.content); })
      .catch((failure: unknown) => {
        if (active) setError(typeof failure === "string" ? failure : "Could not read this Markdown module.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [node.relative_path, revision]);

  return <div className={`pdf-viewer-overlay markdown-reader note-layout-${notesOpen ? noteLayout : "document"}`}>
    <header className="markdown-reader-toolbar">
      <button type="button" className="toolbar-btn" onClick={onClose}>Back to library</button>
      <strong title={node.name}>{node.name}</strong>
      <OpenOriginalButton relativePath={node.relative_path} />
      <button type="button" className="toolbar-btn" onClick={() => { setNotesOpen(true); setNoteLayout("both"); }}>Notes</button>
    </header>
    {notesOpen && <nav className="companion-layout-controls" aria-label="Reader layout">
      {(["both", "document", "note"] as const).map((layout) => <button key={layout} type="button" aria-pressed={noteLayout === layout}
        onClick={() => setNoteLayout(layout)}>{layout === "both" ? "Document + Note" : layout === "document" ? "Document only" : "Note only"}</button>)}
      <button type="button" onClick={() => { setNotesOpen(false); setNoteLayout("both"); }}>Close notes</button>
    </nav>}
    <div className="companion-reader-content">
    <main className="markdown-reader-scroll" aria-label="Markdown module reader">
      {loading && <p role="status">Loading Markdown module…</p>}
      {error && <div className="markdown-reader-state">
        <p>Module unavailable.</p>
        <button type="button" className="toolbar-btn" onClick={() => setRevision((value) => value + 1)}>Retry</button>
        <OpenOriginalButton relativePath={node.relative_path} />
      </div>}
      {!loading && !error && content !== null && (
        content.trim() ? <article className="markdown-reader-content">
          <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={markdownComponents}>{content}</ReactMarkdown>
        </article> : <div className="markdown-reader-state">
          <p>This Markdown module is empty.</p>
          <OpenOriginalButton relativePath={node.relative_path} />
        </div>
      )}
    </main>
    {notesOpen && <CompanionNote module={node.relative_path} vaultRoot={vaultRoot} initialSearch={initialNoteSearch} />}
    </div>
  </div>;
}
