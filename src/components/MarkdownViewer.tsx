import { useErrorState } from "../utils/errorNotifications";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { VaultNode } from "../types/vault";
import { OpenOriginalButton } from "./OpenOriginalButton";
import { markdownComponents } from "../utils/markdownComponents";
import { CompanionNote } from "./CompanionNote";
import "./MarkdownViewer.css";

interface MarkdownModule { content: string }

const COMPANION_NOTE_RATIO_KEY = "syllex_companion_note_ratio";
const DEFAULT_COMPANION_NOTE_RATIO = 42;
const MIN_COMPANION_NOTE_RATIO = 25;
const MAX_COMPANION_NOTE_RATIO = 70;

function readCompanionNoteRatio(): number {
  try {
    const raw = localStorage.getItem(COMPANION_NOTE_RATIO_KEY);
    if (raw) {
      const parsed = Number.parseFloat(raw);
      if (Number.isFinite(parsed)) {
        return Math.min(MAX_COMPANION_NOTE_RATIO, Math.max(MIN_COMPANION_NOTE_RATIO, parsed));
      }
    }
  } catch { /* ignore storage errors */ }
  return DEFAULT_COMPANION_NOTE_RATIO;
}

function clampCompanionNoteRatio(value: number): number {
  return Math.round(Math.min(MAX_COMPANION_NOTE_RATIO, Math.max(MIN_COMPANION_NOTE_RATIO, value)) * 10) / 10;
}

export function MarkdownViewer({ node, vaultRoot, initialNoteSearch, onClose }: { node: VaultNode; vaultRoot: string; initialNoteSearch?: { offset: number; query: string } | null; onClose: () => void }) {
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useErrorState();
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [notesOpen, setNotesOpen] = useState(!!initialNoteSearch);
  const [noteLayout, setNoteLayout] = useState<"both" | "note">(initialNoteSearch ? "note" : "both");
  const [noteRatio, setNoteRatio] = useState<number>(readCompanionNoteRatio);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const liveNoteRatioRef = useRef<number>(noteRatio);
  const splitRafRef = useRef<number | null>(null);
  const splitDragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    liveNoteRatioRef.current = noteRatio;
  }, [noteRatio]);

  useEffect(() => () => {
    splitDragCleanupRef.current?.();
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const active = document.activeElement as HTMLElement | null;
      if (
        active &&
        (active.tagName === "INPUT" ||
          active.tagName === "TEXTAREA" ||
          active.tagName === "SELECT" ||
          active.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const persistNoteRatio = (ratio: number) => {
    const clamped = clampCompanionNoteRatio(ratio);
    setNoteRatio(clamped);
    liveNoteRatioRef.current = clamped;
    try { localStorage.setItem(COMPANION_NOTE_RATIO_KEY, String(clamped)); } catch { /* ignore */ }
  };

  const handleSplitPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const container = splitContainerRef.current;
    if (!container) return;
    event.preventDefault();
    const handleEl = event.currentTarget;
    const pointerId = event.pointerId;
    try { handleEl.setPointerCapture(pointerId); } catch { /* ignore */ }

    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    setIsDraggingSplit(true);

    let pendingClientX: number | null = null;
    const applyRatio = () => {
      splitRafRef.current = null;
      if (pendingClientX === null) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const rightPct = ((rect.right - pendingClientX) / rect.width) * 100;
      const clamped = clampCompanionNoteRatio(rightPct);
      liveNoteRatioRef.current = clamped;
      container.style.setProperty("--companion-note-ratio", `${clamped}%`);
      container.style.setProperty("--companion-doc-ratio", `${100 - clamped}%`);
    };

    const onPointerMove = (moveEvent: PointerEvent) => {
      pendingClientX = moveEvent.clientX;
      if (splitRafRef.current === null) {
        splitRafRef.current = window.requestAnimationFrame(applyRatio);
      }
    };

    const cleanup = () => {
      handleEl.removeEventListener("pointermove", onPointerMove);
      handleEl.removeEventListener("pointerup", onPointerUp);
      handleEl.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("pointerup", onPointerUp);
      if (splitRafRef.current !== null) {
        window.cancelAnimationFrame(splitRafRef.current);
        splitRafRef.current = null;
      }
      try {
        if (handleEl.hasPointerCapture(pointerId)) {
          handleEl.releasePointerCapture(pointerId);
        }
      } catch { /* ignore */ }
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      setIsDraggingSplit(false);
      splitDragCleanupRef.current = null;
    };

    const onPointerUp = () => {
      if (splitRafRef.current !== null) {
        window.cancelAnimationFrame(splitRafRef.current);
        applyRatio();
      }
      cleanup();
      persistNoteRatio(liveNoteRatioRef.current);
    };

    splitDragCleanupRef.current = cleanup;
    handleEl.addEventListener("pointermove", onPointerMove);
    handleEl.addEventListener("pointerup", onPointerUp);
    handleEl.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("pointerup", onPointerUp);
  };

  const handleSplitKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 5 : 2;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      persistNoteRatio(noteRatio + step);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      persistNoteRatio(noteRatio - step);
    } else if (event.key === "Home") {
      event.preventDefault();
      persistNoteRatio(MIN_COMPANION_NOTE_RATIO);
    } else if (event.key === "End") {
      event.preventDefault();
      persistNoteRatio(MAX_COMPANION_NOTE_RATIO);
    } else if (event.key === "Enter" || event.key === "0") {
      event.preventDefault();
      persistNoteRatio(DEFAULT_COMPANION_NOTE_RATIO);
    }
  };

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
      <button
        type="button"
        className={`toolbar-btn${notesOpen ? " active" : ""}`}
        aria-pressed={notesOpen}
        onClick={() => {
          if (notesOpen) {
            setNotesOpen(false);
            setNoteLayout("both");
          } else {
            setNotesOpen(true);
            setNoteLayout("both");
          }
        }}
      >
        Notes
      </button>
    </header>
    {notesOpen && <nav className="companion-layout-controls" aria-label="Reader layout">
      {(["both", "note"] as const).map((layout) => <button key={layout} type="button" aria-pressed={noteLayout === layout}
        onClick={() => setNoteLayout(layout)}>{layout === "both" ? "Document + Note" : "Note only"}</button>)}
    </nav>}
    <div
      ref={splitContainerRef}
      className="companion-reader-content"
      style={
        notesOpen && noteLayout === "both"
          ? ({
              "--companion-note-ratio": `${noteRatio}%`,
              "--companion-doc-ratio": `${100 - noteRatio}%`,
            } as React.CSSProperties)
          : undefined
      }
    >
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
    {notesOpen && noteLayout === "both" && (
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize document and companion note"
        aria-valuemin={MIN_COMPANION_NOTE_RATIO}
        aria-valuemax={MAX_COMPANION_NOTE_RATIO}
        aria-valuenow={Math.round(noteRatio)}
        tabIndex={0}
        title="Drag to resize notes panel (double-click to reset)"
        className={`companion-split-resizer${isDraggingSplit ? " is-dragging" : ""}`}
        onPointerDown={handleSplitPointerDown}
        onDoubleClick={() => persistNoteRatio(DEFAULT_COMPANION_NOTE_RATIO)}
        onKeyDown={handleSplitKeyDown}
      />
    )}
    {notesOpen && <CompanionNote module={node.relative_path} vaultRoot={vaultRoot} initialSearch={initialNoteSearch}
      onClose={() => { setNotesOpen(false); setNoteLayout("both"); }} />}
    </div>
  </div>;
}
