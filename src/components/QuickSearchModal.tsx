import React, { useState, useEffect, useRef, useMemo } from "react";
import { VaultNode } from "../types/vault";
import { SearchIcon, CloseIcon, FolderIcon, FileIcon, BookIcon } from "./Icons";
import { searchVaultPdfs } from "../utils/pdfSearch";
import { rankCatalogItems } from "../utils/catalogSearch";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "./QuickSearchModal.css";

export interface SearchResultItem {
  node: VaultNode;
  parentPath: string;
  matchType: "filename" | "folder" | "tag" | "type" | "content";
  snippet?: string;
  targetPage?: number;
  matchIndex?: number;
  searchQuery?: string;
}

export interface StudyHit {
  source_type: "note" | "card_front" | "card_back";
  title: string;
  snippet: string;
  score: number;
  module: string | null;
  note_id: string | null;
  offset: number | null;
  deck_id: string | null;
  card_id: string | null;
}
interface StudyResults { hits: StudyHit[]; skipped_notes: number; cards_error: string | null; notes_error: string | null }
export type SearchScope = "all" | "titles" | "pdf-content" | "study";

interface QuickSearchModalProps {
  isOpen: boolean;
  initialQuery?: string;
  onClose: () => void;
  rootNodes: VaultNode[];
  vaultRoot: string;
  vaultStatus: "unselected" | "loading" | "ready" | "unavailable";
  onSelectResult: (item: SearchResultItem) => void;
  onSelectStudyHit: (hit: StudyHit, query: string) => void;
}

export const QuickSearchModal: React.FC<QuickSearchModalProps> = ({
  isOpen,
  initialQuery = "",
  onClose,
  rootNodes,
  vaultRoot,
  vaultStatus,
  onSelectResult,
  onSelectStudyHit,
}) => {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<SearchScope>("all");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [pdfContentResults, setPdfContentResults] = useState<SearchResultItem[]>([]);
  const [pdfResultsKey, setPdfResultsKey] = useState("");
  const [isSearchingPdfs, setIsSearchingPdfs] = useState<boolean>(false);
  const [studyResults, setStudyResults] = useState<StudyResults | null>(null);
  const [studyVersion, setStudyVersion] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const resultRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Focus input on modal open
  useEffect(() => {
    if (isOpen) {
      const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setQuery(initialQuery);
      setSelectedIndex(0);
      setPdfContentResults([]);
      setStudyResults(null);
      setIsSearchingPdfs(false);
      const focusTimer = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 50);
      return () => {
        window.clearTimeout(focusTimer);
        previousFocus?.focus();
      };
    }
  }, [isOpen, initialQuery]);

  useEffect(() => {
    if (!isOpen) return;
    let dispose: (() => void) | undefined;
    let cancelled = false;
    void listen<{ root: string }>("vault-files-changed", (event) => {
      if (event.payload.root === vaultRoot) setStudyVersion((version) => version + 1);
    }).then((unlisten) => { if (cancelled) unlisten(); else dispose = unlisten; }).catch(() => {});
    return () => { cancelled = true; dispose?.(); };
  }, [isOpen, vaultRoot]);

  useEffect(() => {
    const q = query.trim();
    if (!isOpen || vaultStatus !== "ready" || !vaultRoot || q.length < 2 || scope === "titles" || scope === "pdf-content") {
      setStudyResults(null);
      return;
    }
    setStudyResults(null);
    let live = true;
    const timer = window.setTimeout(() => {
      void invoke<StudyResults>("search_study_data", { query: q }).then((results) => {
        if (live) setStudyResults(results);
      }).catch((error) => { if (live) setStudyResults({ hits: [], skipped_notes: 0, cards_error: String(error), notes_error: null }); });
    }, 180);
    return () => { live = false; window.clearTimeout(timer); };
  }, [isOpen, vaultRoot, vaultStatus, query, scope, studyVersion]);

  // Recursively collect all searchable nodes and PDF nodes from vault tree
  const { allSearchableItems, allPdfNodes } = useMemo(() => {
    const items: { node: VaultNode; parentPath: string }[] = [];
    const pdfs: { node: VaultNode; parentPath: string }[] = [];

    function traverse(nodes: VaultNode[], currentPath: string) {
      for (const node of nodes) {
        const item = {
          node,
          parentPath: currentPath || "Vault Root",
        };
        items.push(item);

        const isPdf =
          typeof node.node_type === "object" &&
          "File" in node.node_type &&
          (node.node_type.File === "Pdf" ||
            node.node_type.File === "Ppt" ||
            node.node_type.File === "Pptx");
        if (isPdf) {
          pdfs.push(item);
        }

        if (node.node_type === "Folder" && node.children && node.children.length > 0) {
          const newPath = currentPath ? `${currentPath} > ${node.name}` : node.name;
          traverse(node.children, newPath);
        }
      }
    }

    traverse(rootNodes, "");
    return { allSearchableItems: items, allPdfNodes: pdfs };
  }, [rootNodes]);

  // Synchronous title and folder results
  const titleResults = useMemo<SearchResultItem[]>(() => {
    if (scope === "pdf-content") return [];
    return rankCatalogItems(allSearchableItems, query, query.trim() ? 20 : 8);
  }, [query, allSearchableItems, scope]);

  // Asynchronous Deep PDF content search
  useEffect(() => {
    setPdfContentResults([]);
    const q = query.trim();
    if (!isOpen || vaultStatus !== "ready" || !vaultRoot || !q || q.length < 2 || allPdfNodes.length === 0 || scope === "titles" || scope === "study") {
      setPdfContentResults([]);
      setIsSearchingPdfs(false);
      return;
    }

    setIsSearchingPdfs(true);
    setPdfContentResults([]);
    const controller = new AbortController();
    let isCurrentSearch = true;
    const formatMatches = (matches: Awaited<ReturnType<typeof searchVaultPdfs>>): SearchResultItem[] => matches.map((m) => ({
      node: m.node,
      parentPath: m.parentPath,
      matchType: "content",
      snippet: m.snippet,
      targetPage: m.pageNum,
      matchIndex: m.matchIndex,
      searchQuery: q,
    }));
    const searchTimeout = window.setTimeout(async () => {
      try {
        const rawMatches = await searchVaultPdfs(vaultRoot, allPdfNodes, q, 25, controller.signal,
          (partial) => { if (isCurrentSearch && !controller.signal.aborted) { setPdfContentResults(formatMatches(partial)); setPdfResultsKey(`${vaultRoot}\u0000${q}`); } });
        if (isCurrentSearch && !controller.signal.aborted) {
          setPdfContentResults(formatMatches(rawMatches));
          setPdfResultsKey(`${vaultRoot}\u0000${q}`);
          setIsSearchingPdfs(false);
        }
      } catch {
        if (isCurrentSearch && !controller.signal.aborted) setIsSearchingPdfs(false);
      }
    }, 220);

    return () => {
      isCurrentSearch = false;
      controller.abort();
      window.clearTimeout(searchTimeout);
    };
  }, [isOpen, query, vaultRoot, vaultStatus, allPdfNodes, scope]);

  // Combined Search Results
  const combinedResults = useMemo(() => {
    const currentPdfResults = pdfResultsKey === `${vaultRoot}\u0000${query.trim()}` ? pdfContentResults : [];
    if (scope === "titles") return titleResults;
    if (scope === "pdf-content") return currentPdfResults;
    if (scope === "study") return [];
    return [...titleResults, ...currentPdfResults];
  }, [titleResults, pdfContentResults, pdfResultsKey, query, vaultRoot, scope]);

  const visibleStudyHits = scope === "all" || scope === "study" ? studyResults?.hits ?? [] : [];
  const totalResults = combinedResults.length + visibleStudyHits.length;

  // Reset selected index when results change
  useEffect(() => {
    setSelectedIndex(0);
  }, [query, scope, rootNodes, totalResults]);

  // Keyboard navigation listener (Up / Down / Enter / Esc)
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      onClose();
    } else if (e.key === "Tab") {
      const focusable = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled])"));
      const edge = e.shiftKey ? focusable[0] : focusable[focusable.length - 1];
      if (document.activeElement === edge) {
        e.preventDefault();
        (e.shiftKey ? focusable[focusable.length - 1] : focusable[0])?.focus();
      }
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (totalResults) {
        const next = e.target === inputRef.current ? 0 : (selectedIndex + 1) % totalResults;
        setSelectedIndex(next);
        resultRefs.current[next]?.focus();
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (totalResults) {
        const next = e.target === inputRef.current ? totalResults - 1 : (selectedIndex - 1 + totalResults) % totalResults;
        setSelectedIndex(next);
        resultRefs.current[next]?.focus();
      }
    } else if (e.key === "Enter" && e.target === inputRef.current) {
      e.preventDefault();
      if (combinedResults[selectedIndex]) onSelectResult(combinedResults[selectedIndex]);
      else if (visibleStudyHits[selectedIndex - combinedResults.length]) onSelectStudyHit(visibleStudyHits[selectedIndex - combinedResults.length], query.trim());
    }
  };

  if (!isOpen) return null;

  return (
    <div className="quick-search-backdrop" onClick={onClose}>
      <div
        className="quick-search-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-search-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <header className="quick-search-header">
          <div className="quick-search-heading-row">
            <div>
              <h2 id="quick-search-title">Search your vault</h2>
              <p>Find files, documents, companion notes, and flashcards.</p>
            </div>
            <button type="button" className="quick-search-close-btn" onClick={onClose} title="Close (Esc)" aria-label="Close search">
              <CloseIcon size={16} />
            </button>
          </div>
          <div className="search-input-wrapper">
            <SearchIcon className="search-input-icon" size={18} />
            <input
              ref={inputRef}
              type="search"
              role="textbox"
              autoComplete="off"
              className="quick-search-input"
              placeholder="Search files, PDF text, notes, or cards…"
              aria-label="Search your vault"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="clear-query-btn"
                onClick={() => {
                  setQuery("");
                  inputRef.current?.focus();
                }}
                aria-label="Clear search"
              >
                <CloseIcon size={14} />
              </button>
            )}
          </div>
        </header>

        {/* Scope Filter Tabs */}
        <nav className="search-scope-tabs" aria-label="Search scope">
          <button
            type="button"
            className={`scope-tab-btn ${scope === "all" ? "active" : ""}`}
            aria-current={scope === "all" ? "page" : undefined}
            onClick={() => setScope("all")}
          >
            All Results
          </button>
          <button
            type="button"
            className={`scope-tab-btn ${scope === "titles" ? "active" : ""}`}
            aria-current={scope === "titles" ? "page" : undefined}
            onClick={() => setScope("titles")}
          >
            File & Folder Titles
          </button>
          <button
            type="button"
            className={`scope-tab-btn ${scope === "pdf-content" ? "active" : ""}`}
            aria-current={scope === "pdf-content" ? "page" : undefined}
            onClick={() => setScope("pdf-content")}
          >
            PDF Full-Text Search
          </button>
          <button type="button" className={`scope-tab-btn ${scope === "study" ? "active" : ""}`}
            aria-current={scope === "study" ? "page" : undefined} onClick={() => setScope("study")}>Notes &amp; Cards</button>

          {isSearchingPdfs && (
            <div className="pdf-scanning-indicator" role="status" aria-live="polite">
              <span className="scanning-dot" aria-hidden="true" />
              <span>Scanning vault PDFs…</span>
            </div>
          )}
        </nav>

        {/* Results List */}
        <div className="quick-search-results-list">
          {(studyResults?.notes_error || studyResults?.cards_error || studyResults?.skipped_notes) && (scope === "all" || scope === "study") &&
            <p role="alert" className="search-empty-hint">{studyResults.notes_error || studyResults.cards_error || `${studyResults.skipped_notes} unavailable note(s) skipped.`}</p>}
          {totalResults === 0 ? (
            <div className="search-empty-state" role="status">
              {vaultStatus === "unselected" ? (
                <p>Choose a vault to search its courses and modules.</p>
              ) : vaultStatus === "loading" ? (
                <p>Loading courses and modules…</p>
              ) : vaultStatus === "unavailable" ? (
                <p>This vault is unavailable. Check its location or permissions, then refresh the library.</p>
              ) : rootNodes.length === 0 && scope !== "study" ? (
                <p>This vault has no visible courses or modules to search.</p>
              ) : isSearchingPdfs ? (
                <p>Searching text inside multiple PDFs in your vault…</p>
              ) : !query.trim() && scope === "pdf-content" ? (
                <p>Type at least two characters to search PDF text.</p>
              ) : (
                <>
                  <p>No matching results found for "{query}"</p>
                  <span className="search-empty-hint">
                    Try another keyword or search scope.
                  </span>
                </>
              )}
            </div>
          ) : (
            <>{combinedResults.map((item, idx) => {
              const isSelected = idx === selectedIndex;
              const isContentMatch = item.matchType === "content";

              let badgeText = "FOLDER";
              let badgeClass = "badge-folder";

              if (isContentMatch) {
                badgeText = `PAGE ${item.targetPage}`;
                badgeClass = "badge-content-match";
              } else if (
                typeof item.node.node_type === "object" &&
                "File" in item.node.node_type
              ) {
                badgeText = item.node.node_type.File.toUpperCase();
                badgeClass = `badge-${item.node.node_type.File.toLowerCase()}`;
              }

              return (
                <button
                  type="button"
                  key={`${item.node.relative_path}-${item.matchType}-${item.targetPage || 0}-${idx}`}
                  ref={(element) => { resultRefs.current[idx] = element; }}
                  className={`search-result-item ${isSelected ? "selected" : ""} ${
                    isContentMatch ? "content-result" : ""
                  }`}
                  onClick={() => onSelectResult(item)}
                  onFocus={() => setSelectedIndex(idx)}
                  onMouseEnter={() => setSelectedIndex(idx)}
                >
                  <div className="result-icon-col">
                    {item.node.node_type === "Folder" ? (
                      <FolderIcon size={18} />
                    ) : badgeText === "MD" ? (
                      <BookIcon size={18} />
                    ) : isContentMatch ? (
                      <SearchIcon size={18} />
                    ) : (
                      <FileIcon size={18} />
                    )}
                  </div>
                  <div className="result-info-col">
                    <div className="result-title-row">
                      <span className="result-title">{item.node.name}</span>
                      <span className={`result-type-badge ${badgeClass}`}>{badgeText}</span>
                    </div>

                    <div className="result-snippet-row">
                      {isContentMatch ? (
                        <><span className="result-path">{item.parentPath}</span><span aria-hidden="true"> · </span><span className="result-content-snippet" title={item.snippet}>{item.snippet}</span></>
                      ) : (
                        <span className="result-path">{item.parentPath}</span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}{visibleStudyHits.map((hit, index) => {
              const idx = combinedResults.length + index;
              const label = hit.source_type === "note" ? "NOTE" : hit.source_type === "card_front" ? "CARD FRONT" : "CARD BACK";
              return <button type="button" key={`${hit.source_type}-${hit.note_id || hit.card_id}-${index}`}
                ref={(element) => { resultRefs.current[idx] = element; }}
                className={`search-result-item content-result study-result ${selectedIndex === idx ? "selected" : ""}`}
                onFocus={() => setSelectedIndex(idx)} onMouseEnter={() => setSelectedIndex(idx)} onClick={() => onSelectStudyHit(hit, query.trim())}>
                <div className="result-icon-col"><BookIcon size={18} /></div>
                <div className="result-info-col"><div className="result-title-row"><span className="result-title">{hit.title}</span><span className="result-type-badge badge-content-match">{label}</span></div>
                  <div className="result-snippet-row"><span className="result-content-snippet">{hit.snippet}</span></div></div>
              </button>;
            })}</>
          )}
        </div>

        <div className="quick-search-footer">
          <div className="footer-shortcut-item">
            <kbd>↑</kbd> <kbd>↓</kbd> to navigate
          </div>
          <div className="footer-shortcut-item">
            <kbd>↵</kbd> open result
          </div>
          <div className="footer-shortcut-item">
            <kbd>esc</kbd> close
          </div>
        </div>
      </div>
    </div>
  );
};
