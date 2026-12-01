import React, { useState, useEffect, useRef, useMemo } from "react";
import { VaultNode } from "../types/vault";
import { SearchIcon, CloseIcon, FolderIcon, FileIcon, BookIcon } from "./Icons";
import { searchVaultPdfs } from "../utils/pdfSearch";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "./QuickSearchModal.css";

export interface SearchResultItem {
  node: VaultNode;
  parentPath: string;
  matchType: "filename" | "folder" | "tag" | "type" | "content";
  snippet?: string;
  targetPage?: number;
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
  onClose: () => void;
  rootNodes: VaultNode[];
  vaultRoot: string;
  onSelectResult: (item: SearchResultItem) => void;
  onSelectStudyHit: (hit: StudyHit, query: string) => void;
}

export const QuickSearchModal: React.FC<QuickSearchModalProps> = ({
  isOpen,
  onClose,
  rootNodes,
  vaultRoot,
  onSelectResult,
  onSelectStudyHit,
}) => {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<SearchScope>("all");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [pdfContentResults, setPdfContentResults] = useState<SearchResultItem[]>([]);
  const [isSearchingPdfs, setIsSearchingPdfs] = useState<boolean>(false);
  const [studyResults, setStudyResults] = useState<StudyResults | null>(null);
  const [studyVersion, setStudyVersion] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);

  // Focus input on modal open
  useEffect(() => {
    if (isOpen) {
      setQuery("");
      setSelectedIndex(0);
      setPdfContentResults([]);
      setStudyResults(null);
      setIsSearchingPdfs(false);
      setTimeout(() => {
        inputRef.current?.focus();
      }, 50);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    let dispose: (() => void) | undefined;
    void listen<{ root: string }>("vault-files-changed", (event) => {
      if (event.payload.root === vaultRoot) setStudyVersion((version) => version + 1);
    }).then((unlisten) => { dispose = unlisten; });
    return () => { dispose?.(); };
  }, [isOpen, vaultRoot]);

  useEffect(() => {
    const q = query.trim();
    if (!isOpen || !vaultRoot || q.length < 2 || scope === "titles" || scope === "pdf-content") {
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
  }, [isOpen, vaultRoot, query, scope, studyVersion]);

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
    const q = query.trim().toLowerCase();
    if (!q) {
      // Show default suggestions when empty
      return allSearchableItems.slice(0, 8).map((item) => ({
        ...item,
        matchType: "filename" as const,
        snippet: `Location: ${item.parentPath}`,
      }));
    }

    if (scope === "pdf-content") return [];

    const results: SearchResultItem[] = [];
    for (const item of allSearchableItems) {
      const nameLower = item.node.name.toLowerCase();
      const parentLower = item.parentPath.toLowerCase();

      let extString = "";
      if (typeof item.node.node_type === "object" && "File" in item.node.node_type) {
        extString = item.node.node_type.File.toLowerCase();
      } else {
        extString = "folder";
      }

      if (nameLower.includes(q)) {
        results.push({
          node: item.node,
          parentPath: item.parentPath,
          matchType: "filename",
          snippet: `Matches title in ${item.parentPath}`,
        });
      } else if (parentLower.includes(q)) {
        results.push({
          node: item.node,
          parentPath: item.parentPath,
          matchType: "folder",
          snippet: `Located inside folder "${item.parentPath}"`,
        });
      } else if (extString.includes(q)) {
        results.push({
          node: item.node,
          parentPath: item.parentPath,
          matchType: "type",
          snippet: `${extString.toUpperCase()} document in ${item.parentPath}`,
        });
      }
    }

    return results.slice(0, 20);
  }, [query, allSearchableItems, scope]);

  // Asynchronous Deep PDF content search
  useEffect(() => {
    const q = query.trim();
    if (!isOpen || !vaultRoot || !q || q.length < 2 || scope === "titles" || scope === "study") {
      setPdfContentResults([]);
      setIsSearchingPdfs(false);
      return;
    }

    setIsSearchingPdfs(true);
    const controller = new AbortController();
    let isCurrentSearch = true;
    const searchTimeout = window.setTimeout(async () => {
      try {
        const rawMatches = await searchVaultPdfs(vaultRoot, allPdfNodes, q, 25, controller.signal);
        if (isCurrentSearch && !controller.signal.aborted) {
          const formatted: SearchResultItem[] = rawMatches.map((m) => ({
            node: m.node,
            parentPath: m.parentPath,
            matchType: "content",
            snippet: m.snippet,
            targetPage: m.pageNum,
            searchQuery: q,
          }));
          setPdfContentResults(formatted);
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
  }, [isOpen, query, vaultRoot, allPdfNodes, scope]);

  // Combined Search Results
  const combinedResults = useMemo(() => {
    if (scope === "titles") return titleResults;
    if (scope === "pdf-content") return pdfContentResults;
    if (scope === "study") return [];
    return [...titleResults, ...pdfContentResults];
  }, [titleResults, pdfContentResults, scope]);

  const visibleStudyHits = scope === "all" || scope === "study" ? studyResults?.hits ?? [] : [];
  const totalResults = combinedResults.length + visibleStudyHits.length;

  // Reset selected index when results change
  useEffect(() => {
    setSelectedIndex(0);
  }, [query, scope, totalResults]);

  // Keyboard navigation listener (Up / Down / Enter / Esc)
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) =>
        totalResults > 0 ? (prev + 1) % totalResults : 0
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) =>
        totalResults > 0 ? (prev - 1 + totalResults) % totalResults : 0
      );
    } else if (e.key === "Enter") {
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
              type="text"
              className="quick-search-input"
              placeholder="Search files, PDF text, notes, or cards..."
              aria-label="Search your vault"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button type="button" className="clear-query-btn" onClick={() => setQuery("")} aria-label="Clear search">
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
            <div className="pdf-scanning-indicator">
              <span className="scanning-dot" />
              <span>Scanning vault PDFs...</span>
            </div>
          )}
        </nav>

        {/* Results List */}
        <div className="quick-search-results-list">
          {(studyResults?.notes_error || studyResults?.cards_error || studyResults?.skipped_notes) && (scope === "all" || scope === "study") &&
            <p role="status" className="search-empty-hint">{studyResults.notes_error || studyResults.cards_error || `${studyResults.skipped_notes} unavailable note(s) skipped.`}</p>}
          {totalResults === 0 ? (
            <div className="search-empty-state">
              {isSearchingPdfs ? (
                <p>Searching text inside multiple PDFs in your vault...</p>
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
                <div
                  key={`${item.node.relative_path}-${item.matchType}-${item.targetPage || 0}-${idx}`}
                  className={`search-result-item ${isSelected ? "selected" : ""} ${
                    isContentMatch ? "content-result" : ""
                  }`}
                  onClick={() => onSelectResult(item)}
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
                        <span className="result-content-snippet" title={item.snippet}>
                          {item.snippet}
                        </span>
                      ) : (
                        <span className="result-path">{item.parentPath}</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}{visibleStudyHits.map((hit, index) => {
              const idx = combinedResults.length + index;
              const label = hit.source_type === "note" ? "NOTE" : hit.source_type === "card_front" ? "CARD FRONT" : "CARD BACK";
              return <button type="button" key={`${hit.source_type}-${hit.note_id || hit.card_id}-${index}`}
                className={`search-result-item content-result study-result ${selectedIndex === idx ? "selected" : ""}`}
                onMouseEnter={() => setSelectedIndex(idx)} onClick={() => onSelectStudyHit(hit, query.trim())}>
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
            <kbd>↵</kbd> open document
          </div>
          <div className="footer-shortcut-item">
            <kbd>esc</kbd> close
          </div>
        </div>
      </div>
    </div>
  );
};
