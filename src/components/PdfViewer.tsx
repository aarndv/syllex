import { useErrorState } from "../utils/errorNotifications";
import { canWheelFlipSinglePage } from "../utils/singlePageWheel";
import React, { useEffect, useId, useRef, useState, useMemo, useCallback } from "react";
import { pdfjsLib, getPdfDocumentParams } from "../utils/pdfInit";
import { invoke } from "@tauri-apps/api/core";
import { VaultNode } from "../types/vault";
import { FileTree } from "./FileTree";
import {
  CheckIcon,
  FolderIcon,
  CloseIcon,
  RefreshIcon,
  ReadingRulerIcon,
  HighlighterIcon,
  PageModeIcon,
  ContinuousModeIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  SearchIcon,
  SidebarToggleIcon,
  ChevronUpIcon,
  ChevronDownIcon,
  FitWidthIcon,
  ExpandIcon,
  MoonIcon,
  SettingsIcon,
  DuplicateIcon,
  PencilIcon,
  EraserIcon,
} from "./Icons";
import {
  extractLoadedPdfDocText,
  searchInDocPages,
  PdfPageText,
  PdfSearchMatch,
} from "../utils/pdfSearch";
import { PdfJsViewer } from "./PdfJsViewer";
import { ReadingRulerSettings } from "./ReadingRulerControls";
import { PdfPageSidebar } from "./PdfPageSidebar";
import type { AppSettings } from "./SettingsModal";
import { HIGHLIGHT_COLORS } from "../types/highlight";
import type { Highlight, HighlightColor, HighlightFocus, HighlightRect } from "../types/highlight";
import { toUserFacingError } from "../utils/userFacingError";
import { OpenOriginalButton } from "./OpenOriginalButton";
import { CompanionNote } from "./CompanionNote";
import "./PdfViewer.css";

interface PdfViewerProps {
  settings: AppSettings;
  onUpdateSettings: (settings: AppSettings) => void;
  vaultRoot: string;
  node: VaultNode;
  allNodes: VaultNode[];
  initialPage?: number;
  initialSearchQuery?: string;
  initialMatchIndex?: number;
  initialNoteSearch?: { offset: number; query: string } | null;
  onSelectNode: (node: VaultNode) => void;
  onAddFile: (folderRelPath?: string) => void;
  onRemoveItem: (relPath: string, isFolder: boolean) => void;
  onRenameItem?: (relPath: string, isFolder: boolean, currentName: string) => void;
  onRefreshVault?: () => void;
  onOpenWorkspace: (page: number) => void;
  onClose: () => void;
}

export type DocumentViewMode =
  | "original"
  | "fast-dark"
  | "sepia"
  | "dark-sepia"
  | "grayscale"
  | "high-contrast-dark"
  | "ocean-dark";

const VIEW_MODE_ORDER: DocumentViewMode[] = [
  "original",
  "fast-dark",
  "sepia",
  "dark-sepia",
  "grayscale",
  "high-contrast-dark",
  "ocean-dark",
];

export const VIEW_MODE_LABELS: Record<DocumentViewMode, string> = {
  "original": "Original (Full Color)",
  "fast-dark": "Fast Dark Mode",
  "sepia": "Warm Sepia",
  "dark-sepia": "Midnight Sepia",
  "grayscale": "Monochrome Grayscale",
  "high-contrast-dark": "High Contrast Dark",
  "ocean-dark": "Ocean Dark Blue",
};

export const VIEW_MODE_SHORT_LABELS: Record<DocumentViewMode, string> = {
  "original": "Original",
  "fast-dark": "Fast dark",
  "sepia": "Sepia",
  "dark-sepia": "Midnight",
  "grayscale": "Grayscale",
  "high-contrast-dark": "High contrast",
  "ocean-dark": "Ocean blue",
};

const DEFAULT_DRAWER_WIDTH = 320;
const MIN_DRAWER_WIDTH = 220;
const MAX_DRAWER_WIDTH = 750;
const DRAWER_WIDTH_STORAGE_KEY = "syllex_pdf_drawer_width";
const COMPANION_NOTE_RATIO_KEY = "syllex_companion_note_ratio";
const DEFAULT_COMPANION_NOTE_RATIO = 42;
const MIN_COMPANION_NOTE_RATIO = 25;
const MAX_COMPANION_NOTE_RATIO = 70;
const HIGHLIGHT_COLOR_STORAGE_KEY = "syllex_highlight_color";
const LEGACY_PROGRESS_VAULT_KEY = "syllex_legacy_progress_vault_path";

function clampCompanionNoteRatio(value: number): number {
  return Math.round(Math.min(MAX_COMPANION_NOTE_RATIO, Math.max(MIN_COMPANION_NOTE_RATIO, value)) * 10) / 10;
}

function readCompanionNoteRatio(): number {
  try {
    const saved = localStorage.getItem(COMPANION_NOTE_RATIO_KEY);
    if (saved) {
      const parsed = Number.parseFloat(saved);
      if (Number.isFinite(parsed)) return clampCompanionNoteRatio(parsed);
    }
  } catch { /* ignore */ }
  return DEFAULT_COMPANION_NOTE_RATIO;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 5.0;
const PRESET_ZOOMS = [50, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400];

export const PdfViewer: React.FC<PdfViewerProps> = ({
  settings,
  onUpdateSettings,
  vaultRoot,
  node,
  allNodes,
  initialPage,
  initialSearchQuery,
  initialMatchIndex,
  initialNoteSearch,
  onSelectNode,
  onAddFile,
  onRemoveItem,
  onRenameItem,
  onRefreshVault,
  onOpenWorkspace,
  onClose,
}) => {
  const [notesOpen, setNotesOpen] = useState(!!initialNoteSearch);
  const [noteLayout, setNoteLayout] = useState<"both" | "note">(initialNoteSearch ? "note" : "both");
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(true);
  const [isToolsOpen, setIsToolsOpen] = useState(false);
  const toolsPanelId = useId();
  const toolsMenuRef = useRef<HTMLDivElement | null>(null);
  const toolsPanelRef = useRef<HTMLDivElement | null>(null);
  const toolsButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousDrawerOpenRef = useRef(isDrawerOpen);
  const expandDrawerButtonRef = useRef<HTMLButtonElement | null>(null);
  const collapseDrawerButtonRef = useRef<HTMLButtonElement | null>(null);
  const [drawerWidth, setDrawerWidth] = useState<number>(() => {
    const saved = localStorage.getItem(DRAWER_WIDTH_STORAGE_KEY);
    if (saved) {
      const parsed = parseInt(saved, 10);
      if (!isNaN(parsed) && parsed >= MIN_DRAWER_WIDTH && parsed <= MAX_DRAWER_WIDTH) {
        return parsed;
      }
    }
    return DEFAULT_DRAWER_WIDTH;
  });
  const [isResizing, setIsResizing] = useState<boolean>(false);
  const drawerRef = useRef<HTMLElement | null>(null);
  const liveDrawerWidthRef = useRef<number>(drawerWidth);
  const drawerResizeRafRef = useRef<number | null>(null);
  const drawerResizeCleanupRef = useRef<(() => void) | null>(null);

  const [noteRatio, setNoteRatio] = useState<number>(readCompanionNoteRatio);
  const [isDraggingNoteSplit, setIsDraggingNoteSplit] = useState<boolean>(false);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const liveNoteRatioRef = useRef<number>(noteRatio);
  const noteSplitRafRef = useRef<number | null>(null);
  const noteSplitCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => { liveDrawerWidthRef.current = drawerWidth; }, [drawerWidth]);
  useEffect(() => { liveNoteRatioRef.current = noteRatio; }, [noteRatio]);
  useEffect(() => () => {
    drawerResizeCleanupRef.current?.();
    noteSplitCleanupRef.current?.();
  }, []);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState<number>(0);
  const [sourceReloadVersion, setSourceReloadVersion] = useState(0);
  const [currentPage, setCurrentPage] = useState<number>(initialPage || 1);
  const [zoom, setZoom] = useState<number>(1.0);
  const [isFitWidth, setIsFitWidth] = useState<boolean>(false);
  const [isContinuousScroll, setIsContinuousScroll] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<DocumentViewMode>(() => {
    const saved = localStorage.getItem("syllex_pdf_view_mode") as DocumentViewMode;
    return VIEW_MODE_ORDER.includes(saved) ? saved : "original";
  });
  const [loading, setLoading] = useState<boolean>(true);
  const [loadingMessage, setLoadingMessage] = useState<string>("Loading document...");
  const [error, setError] = useErrorState();
  const [, setProgressError] = useErrorState();
  const [filterToast, setFilterToast] = useState<string | null>(null);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [highlightEnabled, setHighlightEnabled] = useState(false);
  const [readingRulerEnabled, setReadingRulerEnabled] = useState(false);
  const [readingRulerSettingsOpen, setReadingRulerSettingsOpen] = useState(false);
  const readingRulerSettingsId = useId();
  useEffect(() => { if (!isToolsOpen) setReadingRulerSettingsOpen(false); }, [isToolsOpen]);
  const [readingRulerDragMode, setReadingRulerDragMode] = useState(false);
  const [readingRulerHeight, setReadingRulerHeight] = useState(48);
  const [readingRulerColor, setReadingRulerColor] = useState("#ffc444");
  const [readingRulerOpacity, setReadingRulerOpacity] = useState(33);
  const [erasingHighlights, setErasingHighlights] = useState(false);
  const [highlightColor, setHighlightColor] = useState<HighlightColor>(() => {
    const saved = localStorage.getItem(HIGHLIGHT_COLOR_STORAGE_KEY);
    return HIGHLIGHT_COLORS.find((color) => color.id === saved)?.id ?? "gold";
  });
  const [, setHighlightError] = useErrorState();
  const [highlightToast, setHighlightToast] = useState<{ kind: "saved" | "erased"; highlight: Highlight } | null>(null);
  const [selectedHighlightId, setSelectedHighlightId] = useState<string | null>(null);
  const [focusHighlight, setFocusHighlight] = useState<HighlightFocus | null>(null);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentDraft, setCommentDraft] = useState("");
  const [commentSaving, setCommentSaving] = useState(false);
  const selectedHighlight = highlights.find((item) => item.id === selectedHighlightId);

  useEffect(() => { setCommentDraft(selectedHighlight?.comment ?? ""); }, [selectedHighlightId, selectedHighlight?.comment]);

  // In-PDF Text Search state
  const [isSearchOpen, setIsSearchOpen] = useState<boolean>(!!initialSearchQuery);
  const [searchQuery, setSearchQuery] = useState<string>(initialSearchQuery || "");
  const [docPageTexts, setDocPageTexts] = useState<PdfPageText[]>([]);
  const [isExtractingText, setIsExtractingText] = useState<boolean>(false);
  const [currentMatchIdx, setCurrentMatchIdx] = useState<number>(0);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const highlightToastTimerRef = useRef<number | null>(null);
  const deletingHighlightIdsRef = useRef(new Set<string>());
  const undoPendingRef = useRef(false);
  const documentKeyRef = useRef(`${vaultRoot}\0${node.relative_path}`);
  const progressWritesRef = useRef<Promise<void>>(Promise.resolve());
  documentKeyRef.current = `${vaultRoot}\0${node.relative_path}`;
  const readingAreaRef = useRef<HTMLElement | null>(null);
  const wheelAccumulatorRef = useRef<number>(0);
  const wheelTimerRef = useRef<number | null>(null);
  const pageFlipCooldownRef = useRef<number>(0);
  const pageFlipAccumulatorRef = useRef<number>(0);
  const pageFlipTimerRef = useRef<number | null>(null);

  // Live refs so wheel handlers can read current state without stale closures
  const isContinuousScrollRef = useRef(isContinuousScroll);
  const currentPageRef = useRef(currentPage);
  const numPagesRef = useRef(numPages);
  isContinuousScrollRef.current = isContinuousScroll;
  currentPageRef.current = currentPage;
  numPagesRef.current = numPages;

  const storageKey = `syllex_progress_${node.relative_path}`;

  useEffect(() => {
    if (previousDrawerOpenRef.current === isDrawerOpen) return;
    previousDrawerOpenRef.current = isDrawerOpen;
    (isDrawerOpen ? collapseDrawerButtonRef : expandDrawerButtonRef).current?.focus();
  }, [isDrawerOpen]);

  useEffect(() => {
    if (!isToolsOpen) return;
    toolsPanelRef.current?.querySelector<HTMLElement>("button:not(:disabled), select")?.focus();
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !toolsMenuRef.current?.contains(event.target)) {
        setIsToolsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setIsToolsOpen(false);
        toolsButtonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isToolsOpen]);

  useEffect(() => {
    if (!highlightEnabled) setErasingHighlights(false);
  }, [highlightEnabled]);

  useEffect(() => {
    let active = true;
    setHighlights([]);
    setSelectedHighlightId(null);
    setCommentsOpen(false);
    setFocusHighlight(null);
    setHighlightError(null);
    setHighlightToast(null);
    setHighlightEnabled(false);
    setErasingHighlights(false);
    if (highlightToastTimerRef.current) window.clearTimeout(highlightToastTimerRef.current);
    invoke<Highlight[]>("list_highlights", { vaultRoot, relativePath: node.relative_path })
      .then((items) => {
        if (active) setHighlights((current) => {
          const loadedIds = new Set(items.map((item) => item.id));
          return [...items, ...current.filter((item) => !loadedIds.has(item.id))];
        });
      })
      .catch((error: unknown) => { if (active) setHighlightError(toUserFacingError(error, "load highlights")); });
    return () => { active = false; };
  }, [vaultRoot, node.relative_path]);

  function showHighlightToast(kind: "saved" | "erased", highlight: Highlight) {
    if (highlightToastTimerRef.current) window.clearTimeout(highlightToastTimerRef.current);
    setHighlightToast({ kind, highlight });
    highlightToastTimerRef.current = window.setTimeout(() => setHighlightToast(null), 6000);
  }

  function clearHighlightToast() {
    if (highlightToastTimerRef.current) window.clearTimeout(highlightToastTimerRef.current);
    setHighlightToast(null);
  }

  async function handleCreateHighlight(pageNumber: number, rects: HighlightRect[]) {
    const documentKey = documentKeyRef.current;
    const highlight: Highlight = { id: crypto.randomUUID(), page_number: pageNumber, color: highlightColor, rects };
    try {
      await invoke("save_highlight", { vaultRoot, relativePath: node.relative_path, highlight });
      if (documentKeyRef.current === documentKey) {
        setHighlights((current) => [...current, highlight]);
        setHighlightError(null);
        showHighlightToast("saved", highlight);
      }
    } catch (error) {
      if (documentKeyRef.current === documentKey) setHighlightError(toUserFacingError(error, "save this highlight"));
    }
  }

  async function handleDeleteHighlight(id: string, showUndo = true) {
    if (deletingHighlightIdsRef.current.has(id)) return;
    const highlight = highlights.find((item) => item.id === id);
    if (!highlight) return;
    deletingHighlightIdsRef.current.add(id);
    const documentKey = documentKeyRef.current;
    try {
      await invoke("delete_highlight", { vaultRoot, relativePath: node.relative_path, id });
      if (documentKeyRef.current === documentKey) {
        setHighlights((current) => current.filter((item) => item.id !== id));
        setSelectedHighlightId((current) => current === id ? null : current);
        setFocusHighlight((current) => current?.id === id ? null : current);
        if (showUndo) showHighlightToast("erased", highlight);
        else clearHighlightToast();
        setHighlightError(null);
      }
    } catch (error) {
      if (documentKeyRef.current === documentKey) setHighlightError(toUserFacingError(error, "remove this highlight"));
    } finally {
      deletingHighlightIdsRef.current.delete(id);
    }
  }

  async function handleUndoHighlight() {
    if (!highlightToast || undoPendingRef.current) return;
    undoPendingRef.current = true;
    const documentKey = documentKeyRef.current;
    try {
      if (highlightToast.kind === "saved") {
        await handleDeleteHighlight(highlightToast.highlight.id, false);
        return;
      }
      await invoke("save_highlight", { vaultRoot, relativePath: node.relative_path, highlight: highlightToast.highlight });
      if (documentKeyRef.current === documentKey) {
        setHighlights((current) => [...current, highlightToast.highlight]);
        setHighlightError(null);
        clearHighlightToast();
      }
    } catch (error) {
      if (documentKeyRef.current === documentKey) setHighlightError(toUserFacingError(error, "restore this highlight"));
    } finally {
      undoPendingRef.current = false;
    }
  }

  function handleChooseHighlightColor(color: HighlightColor) {
    setHighlightColor(color);
    setErasingHighlights(false);
    localStorage.setItem(HIGHLIGHT_COLOR_STORAGE_KEY, color);
  }

  async function saveComment(comment: string | null) {
    if (!selectedHighlight || commentSaving) return;
    const id = selectedHighlight.id;
    setCommentSaving(true);
    try {
      await invoke("set_highlight_comment", { vaultRoot, relativePath: node.relative_path, id,
        expectedComment: selectedHighlight.comment ?? null, comment });
      setHighlights((current) => current.map((item) => item.id === id
        ? { ...item, comment: comment ?? undefined } : item));
      setCommentDraft(comment ?? "");
      setHighlightError(null);
    } catch (cause: unknown) {
      setHighlightError(toUserFacingError(cause, "save this highlight comment"));
    } finally {
      setCommentSaving(false);
    }
  }

  async function reloadComments() {
    try {
      const items = await invoke<Highlight[]>("list_highlights", { vaultRoot, relativePath: node.relative_path });
      setHighlights(items);
      setCommentDraft(items.find((item) => item.id === selectedHighlightId)?.comment ?? "");
      setHighlightError(null);
    } catch (cause: unknown) {
      setHighlightError(toUserFacingError(cause, "reload highlight comments"));
    }
  }

  function triggerFilterToast(mode: DocumentViewMode) {
    const label = VIEW_MODE_LABELS[mode] || mode;
    setFilterToast(label);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setFilterToast(null);
    }, 1800);
  }

  function handleSelectViewMode(mode: DocumentViewMode) {
    setViewMode(mode);
    localStorage.setItem("syllex_pdf_view_mode", mode);
    triggerFilterToast(mode);
  }

  function cycleViewMode() {
    setViewMode((prev) => {
      const idx = VIEW_MODE_ORDER.indexOf(prev);
      const nextIdx = (idx + 1) % VIEW_MODE_ORDER.length;
      const nextMode = VIEW_MODE_ORDER[nextIdx];
      localStorage.setItem("syllex_pdf_view_mode", nextMode);
      triggerFilterToast(nextMode);
      return nextMode;
    });
  }

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (highlightToastTimerRef.current) {
        window.clearTimeout(highlightToastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let isMounted = true;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    setLoading(true);
    setError(null);
    setPdfDoc(null);
    setNumPages(0);
    setDocPageTexts([]);
    setIsExtractingText(false);
    if (initialPage) {
      setCurrentPage(initialPage);
    } else {
      setCurrentPage(1);
    }

    async function loadPdf() {
      try {
        const isPpt =
          node.relative_path.toLowerCase().endsWith(".ppt") ||
          node.relative_path.toLowerCase().endsWith(".pptx");

        let fileBytes: number[];
        if (isPpt) {
          setLoadingMessage("Converting presentation slides via LibreOffice...");
          fileBytes = await invoke<number[]>("convert_ppt_to_pdf", {
            vaultRoot,
            relativePath: node.relative_path,
          });
        } else {
          setLoadingMessage("Loading PDF document...");
          fileBytes = await invoke<number[]>("read_module_bytes", {
            vaultRoot,
            relativePath: node.relative_path,
          });
        }

        const uint8Array = new Uint8Array(fileBytes);
        loadingTask = pdfjsLib.getDocument(getPdfDocumentParams(uint8Array));
        const doc = await loadingTask.promise;

        if (isMounted) {
          let targetPage = initialPage || 1;
          try {
            const savedPage = await invoke<number | null>("get_reading_progress", {
              vaultRoot,
              relativePath: node.relative_path,
            });
            if (savedPage && savedPage > 0) {
              if (!initialPage) targetPage = savedPage;
            } else if (localStorage.getItem(LEGACY_PROGRESS_VAULT_KEY) === vaultRoot) {
              const legacyPage = Number(localStorage.getItem(storageKey));
              if (Number.isSafeInteger(legacyPage) && legacyPage > 0) {
                if (!initialPage) targetPage = legacyPage;
                await invoke("save_reading_progress", { vaultRoot, relativePath: node.relative_path, page: legacyPage });
                localStorage.removeItem(storageKey);
              }
            }
            if (savedPage && localStorage.getItem(LEGACY_PROGRESS_VAULT_KEY) === vaultRoot) {
              localStorage.removeItem(storageKey);
            }
          } catch (err: unknown) {
            if (isMounted) setProgressError(toUserFacingError(err, "restore your reading position"));
          }
          if (!isMounted) return;
          setPdfDoc(doc);
          setNumPages(doc.numPages);
          setCurrentPage(Math.min(Math.max(targetPage, 1), doc.numPages));
          setLoading(false);

          // Asynchronously extract text for instant search
          setIsExtractingText(true);
          extractLoadedPdfDocText(doc)
            .then((extracted) => {
              if (isMounted) {
                setDocPageTexts(extracted);
                setIsExtractingText(false);
              }
            })
            .catch(() => {
              if (isMounted) setIsExtractingText(false);
            });
        }
      } catch (err: unknown) {
        if (isMounted) {
          setError(toUserFacingError(err, "open this document"));
          setLoading(false);
        }
      }
    }

    loadPdf();

    return () => {
      isMounted = false;

      if (loadingTask) {
        void loadingTask.destroy();
      }
    };
  }, [vaultRoot, node.relative_path, sourceReloadVersion]);

  // Compute search matches
  const searchMatches = useMemo<PdfSearchMatch[]>(() => {
    if (!searchQuery.trim() || docPageTexts.length === 0) return [];
    return searchInDocPages(docPageTexts, searchQuery);
  }, [searchQuery, docPageTexts]);

  // Jump to match when index changes
  const jumpToMatch = useCallback((idx: number) => {
    if (searchMatches.length === 0 || idx < 0 || idx >= searchMatches.length) return;
    const match = searchMatches[idx];
    setCurrentMatchIdx(idx);

    setCurrentPage(match.pageNum);
  }, [searchMatches]);

  // Reset match index when query changes
  useEffect(() => {
    if (searchMatches.length > 0) {
      // Find closest match to current page if possible
      let bestIdx = 0;
      const exactMatchIdx = initialMatchIndex === undefined ? -1 : searchMatches.findIndex((m) => m.pageNum === initialPage && m.matchIndex === initialMatchIndex);
      const pageMatchIdx = exactMatchIdx >= 0 ? exactMatchIdx : searchMatches.findIndex((m) => m.pageNum >= currentPage);
      if (pageMatchIdx !== -1) bestIdx = pageMatchIdx;
      jumpToMatch(bestIdx);
    } else {
      setCurrentMatchIdx(0);
    }
  }, [searchMatches]);

  function handleNextMatch() {
    if (searchMatches.length === 0) return;
    const nextIdx = (currentMatchIdx + 1) % searchMatches.length;
    jumpToMatch(nextIdx);
  }

  function handlePrevMatch() {
    if (searchMatches.length === 0) return;
    const prevIdx = (currentMatchIdx - 1 + searchMatches.length) % searchMatches.length;
    jumpToMatch(prevIdx);
  }

  function handleToggleSearch() {
    if (!isSearchOpen) setHighlightEnabled(false);
    setIsSearchOpen((prev) => {
      const next = !prev;
      if (next) {
        setTimeout(() => searchInputRef.current?.focus(), 50);
      }
      return next;
    });
  }

  function handlePrevPage() {
    if (currentPage > 1) {
      setCurrentPage((prev) => prev - 1);
    }
  }

  function handleNextPage() {
    if (currentPage < numPages) {
      setCurrentPage((prev) => prev + 1);
    }
  }

  const handleZoomIn = useCallback(() => {
    setIsFitWidth(false);
    setZoom((prev) => {
      const next = Math.floor(prev * 10 + 1.0001) / 10;
      return Math.min(MAX_ZOOM, Math.max(prev + 0.05, next));
    });
  }, []);

  const handleZoomOut = useCallback(() => {
    setIsFitWidth(false);
    setZoom((prev) => {
      const prevStep = Math.ceil(prev * 10 - 1.0001) / 10;
      return Math.max(MIN_ZOOM, Math.min(prev - 0.05, prevStep));
    });
  }, []);

  const handleWheelZoomIn = useCallback(() => {
    setIsFitWidth(false);
    setZoom((prev) => {
      const next = Math.floor(prev * 20 + 1.0001) / 20;
      return Math.min(MAX_ZOOM, Math.max(prev + 0.01, next));
    });
  }, []);

  const handleWheelZoomOut = useCallback(() => {
    setIsFitWidth(false);
    setZoom((prev) => {
      const prevStep = Math.ceil(prev * 20 - 1.0001) / 20;
      return Math.max(MIN_ZOOM, Math.min(prev - 0.01, prevStep));
    });
  }, []);

  const handleToggleFitWidth = useCallback(() => {
    setIsFitWidth((prev) => {
      if (prev) {
        setZoom(1.0);
        return false;
      }
      return true;
    });
  }, []);

  const handleSelectZoom = useCallback((e: React.ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    if (val === "fit-width") {
      setIsFitWidth(true);
    } else {
      const parsed = parseInt(val, 10);
      if (!isNaN(parsed)) {
        setIsFitWidth(false);
        setZoom(parsed / 100);
      }
    }
  }, []);

  // Prevent browser window zoom on Ctrl+Wheel in the desktop application
  useEffect(() => {
    const handlePreventWebviewZoom = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
      }
    };
    window.addEventListener("wheel", handlePreventWebviewZoom, { passive: false });
    return () => {
      window.removeEventListener("wheel", handlePreventWebviewZoom);
    };
  }, []);

  // Handle Ctrl+Scroll (zoom) and plain Scroll (page-flip in single-page mode)
  useEffect(() => {
    const readingArea = readingAreaRef.current;
    if (!readingArea) return;

    const handleWheel = (e: WheelEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest(".pdfjs-viewer-shell")) {
        pageFlipAccumulatorRef.current = 0;
        return;
      }

      if (e.ctrlKey || e.metaKey) {
        // ── Ctrl + wheel → zoom ───────────────────────────────────────────
        e.preventDefault();
        e.stopPropagation();

        let delta = e.deltaY;
        if (e.deltaMode === 1) delta *= 33;
        else if (e.deltaMode === 2) delta *= 100;

        wheelAccumulatorRef.current += delta;

        if (wheelTimerRef.current) window.clearTimeout(wheelTimerRef.current);
        wheelTimerRef.current = window.setTimeout(() => {
          wheelAccumulatorRef.current = 0;
        }, 200);

        const ZOOM_THRESHOLD = 35;
        if (Math.abs(wheelAccumulatorRef.current) >= ZOOM_THRESHOLD) {
          const isZoomIn = wheelAccumulatorRef.current < 0;
          wheelAccumulatorRef.current = 0;
          if (isZoomIn) {
            handleWheelZoomIn();
          } else {
            handleWheelZoomOut();
          }
        }
      } else if (!isContinuousScrollRef.current) {
        // ── Plain wheel in single-page mode → page flip ───────────────────
        // Only flip pages when the current page fits within the vertical
        // viewport. If the page overflows vertically, let the wheel scroll
        // within the page without jumping to the next/previous page.
        if (!canWheelFlipSinglePage(e.target)) {
          pageFlipAccumulatorRef.current = 0;
          return;
        }

        let delta = e.deltaY;
        if (e.deltaMode === 1) delta *= 33;
        else if (e.deltaMode === 2) delta *= 500;

        pageFlipAccumulatorRef.current += delta;

        // Reset accumulator if the user pauses scrolling
        if (pageFlipTimerRef.current) window.clearTimeout(pageFlipTimerRef.current);
        pageFlipTimerRef.current = window.setTimeout(() => {
          pageFlipAccumulatorRef.current = 0;
        }, 400);

        const PAGE_FLIP_THRESHOLD = 80; // px of scroll to trigger a page turn
        const now = Date.now();
        const COOLDOWN_MS = 350; // minimum ms between consecutive page flips

        if (Math.abs(pageFlipAccumulatorRef.current) >= PAGE_FLIP_THRESHOLD) {
          const goForward = pageFlipAccumulatorRef.current > 0;
          pageFlipAccumulatorRef.current = 0;

          if (now - pageFlipCooldownRef.current >= COOLDOWN_MS) {
            pageFlipCooldownRef.current = now;
            if (goForward && currentPageRef.current < numPagesRef.current) {
              setCurrentPage((p) => p + 1);
            } else if (!goForward && currentPageRef.current > 1) {
              setCurrentPage((p) => p - 1);
            }
          }
        }
      }
    };

    readingArea.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      readingArea.removeEventListener("wheel", handleWheel);
      if (wheelTimerRef.current) window.clearTimeout(wheelTimerRef.current);
      if (pageFlipTimerRef.current) window.clearTimeout(pageFlipTimerRef.current);
    };
  }, [handleWheelZoomIn, handleWheelZoomOut]);

  // Global keyboard shortcuts within viewer
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.target instanceof HTMLElement && e.target.closest(".companion-note-panel")) return;
      const isCtrlOrMeta = e.ctrlKey || e.metaKey;

      // Handle Ctrl + (+/=), Ctrl + (-/_), Ctrl + 0 (Fit Width)
      if (isCtrlOrMeta) {
        if (e.key === "+" || e.key === "=" || e.code === "Equal" || e.code === "NumpadAdd") {
          e.preventDefault();
          handleZoomIn();
          return;
        }
        if (e.key === "-" || e.key === "_" || e.code === "Minus" || e.code === "NumpadSubtract") {
          e.preventDefault();
          handleZoomOut();
          return;
        }
        if (e.key === "0" || e.code === "Digit0" || e.code === "Numpad0") {
          e.preventDefault();
          handleToggleFitWidth();
          return;
        }
      }

      // Ctrl+F / Cmd+F: open search
      if (isCtrlOrMeta && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setHighlightEnabled(false);
        setIsSearchOpen(true);
        setTimeout(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }, 50);
        return;
      }

      // If search input is focused, don't hijack arrow keys or single-key navigation
      if (document.activeElement === searchInputRef.current) {
        if (e.key === "Escape") {
          setIsSearchOpen(false);
        }
        return;
      }

      if (e.target instanceof HTMLElement &&
        e.target.closest(".toolbar-tools-panel, .tree-menu-panel")) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLElement && e.target.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === "ArrowLeft") {
        handlePrevPage();
      } else if (e.key === "ArrowRight") {
        handleNextPage();
      } else if (e.key === "+" || e.key === "=" || e.code === "NumpadAdd") {
        handleZoomIn();
      } else if (e.key === "-" || e.key === "_" || e.code === "NumpadSubtract") {
        handleZoomOut();
      } else if (e.key.toLowerCase() === "d") {
        cycleViewMode();
      } else if (e.key.toLowerCase() === "t") {
        onUpdateSettings({ ...settings, pageSidebarVisible: !settings.pageSidebarVisible });
      } else if (e.key.toLowerCase() === "h" && pdfDoc && !error) {
        setIsSearchOpen(false);
        setHighlightEnabled((current) => !current);
      } else if (e.key === "Escape") {
        if (isSearchOpen) {
          setIsSearchOpen(false);
        } else if (highlightEnabled) {
          setHighlightEnabled(false);
        } else {
          onClose();
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [currentPage, numPages, zoom, isSearchOpen, highlightEnabled, pdfDoc, error, settings, onUpdateSettings, handleZoomIn, handleZoomOut, handleToggleFitWidth, onClose]);

  const clampDrawerWidth = useCallback((width: number) => {
    return Math.round(
      Math.max(
        MIN_DRAWER_WIDTH,
        Math.min(width, Math.min(MAX_DRAWER_WIDTH, Math.max(MIN_DRAWER_WIDTH, window.innerWidth - 300)))
      )
    );
  }, []);

  const persistDrawerWidth = useCallback((width: number) => {
    const clamped = clampDrawerWidth(width);
    setDrawerWidth(clamped);
    liveDrawerWidthRef.current = clamped;
    try { localStorage.setItem(DRAWER_WIDTH_STORAGE_KEY, String(clamped)); } catch { /* ignore */ }
  }, [clampDrawerWidth]);

  const handlePointerDownResize = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handleEl = e.currentTarget;
    const pointerId = e.pointerId;
    try { handleEl.setPointerCapture(pointerId); } catch { /* ignore */ }

    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    setIsResizing(true);

    const startX = e.clientX;
    const startWidth = liveDrawerWidthRef.current;
    let pendingClientX: number | null = null;

    const applyWidth = () => {
      drawerResizeRafRef.current = null;
      if (pendingClientX === null) return;
      const calculatedWidth = clampDrawerWidth(startWidth + (pendingClientX - startX));
      liveDrawerWidthRef.current = calculatedWidth;
      if (drawerRef.current) {
        drawerRef.current.style.width = `${calculatedWidth}px`;
      }
    };

    const handlePointerMove = (moveEvent: PointerEvent) => {
      pendingClientX = moveEvent.clientX;
      if (drawerResizeRafRef.current === null) {
        drawerResizeRafRef.current = window.requestAnimationFrame(applyWidth);
      }
    };

    const cleanup = () => {
      handleEl.removeEventListener("pointermove", handlePointerMove);
      handleEl.removeEventListener("pointerup", handlePointerUp);
      handleEl.removeEventListener("pointercancel", handlePointerUp);
      window.removeEventListener("pointerup", handlePointerUp);
      if (drawerResizeRafRef.current !== null) {
        window.cancelAnimationFrame(drawerResizeRafRef.current);
        drawerResizeRafRef.current = null;
      }
      try {
        if (handleEl.hasPointerCapture(pointerId)) {
          handleEl.releasePointerCapture(pointerId);
        }
      } catch { /* ignore */ }
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      setIsResizing(false);
      drawerResizeCleanupRef.current = null;
    };

    const handlePointerUp = () => {
      if (drawerResizeRafRef.current !== null) {
        window.cancelAnimationFrame(drawerResizeRafRef.current);
        applyWidth();
      }
      cleanup();
      persistDrawerWidth(liveDrawerWidthRef.current);
    };

    drawerResizeCleanupRef.current = cleanup;
    handleEl.addEventListener("pointermove", handlePointerMove);
    handleEl.addEventListener("pointerup", handlePointerUp);
    handleEl.addEventListener("pointercancel", handlePointerUp);
    window.addEventListener("pointerup", handlePointerUp);
  }, [clampDrawerWidth, persistDrawerWidth]);

  const handleDrawerResizeKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 32 : 16;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      persistDrawerWidth(drawerWidth - step);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      persistDrawerWidth(drawerWidth + step);
    } else if (e.key === "Home") {
      e.preventDefault();
      persistDrawerWidth(MIN_DRAWER_WIDTH);
    } else if (e.key === "End") {
      e.preventDefault();
      persistDrawerWidth(MAX_DRAWER_WIDTH);
    } else if (e.key === "Enter" || e.key === "0") {
      e.preventDefault();
      persistDrawerWidth(DEFAULT_DRAWER_WIDTH);
    }
  }, [drawerWidth, persistDrawerWidth]);

  const persistNoteRatio = useCallback((ratio: number) => {
    const clamped = clampCompanionNoteRatio(ratio);
    setNoteRatio(clamped);
    liveNoteRatioRef.current = clamped;
    try { localStorage.setItem(COMPANION_NOTE_RATIO_KEY, String(clamped)); } catch { /* ignore */ }
  }, []);

  const handleNoteSplitPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const container = splitContainerRef.current;
    if (!container) return;
    e.preventDefault();
    const handleEl = e.currentTarget;
    const pointerId = e.pointerId;
    try { handleEl.setPointerCapture(pointerId); } catch { /* ignore */ }

    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    setIsDraggingNoteSplit(true);

    let pendingClientX: number | null = null;
    const applyRatio = () => {
      noteSplitRafRef.current = null;
      if (pendingClientX === null) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const rightPct = ((rect.right - pendingClientX) / rect.width) * 100;
      const clamped = clampCompanionNoteRatio(rightPct);
      liveNoteRatioRef.current = clamped;
      container.style.setProperty("--companion-note-ratio", `${clamped}%`);
      container.style.setProperty("--companion-doc-ratio", `${100 - clamped}%`);
    };

    const handlePointerMove = (moveEvent: PointerEvent) => {
      pendingClientX = moveEvent.clientX;
      if (noteSplitRafRef.current === null) {
        noteSplitRafRef.current = window.requestAnimationFrame(applyRatio);
      }
    };

    const cleanup = () => {
      handleEl.removeEventListener("pointermove", handlePointerMove);
      handleEl.removeEventListener("pointerup", handlePointerUp);
      handleEl.removeEventListener("pointercancel", handlePointerUp);
      window.removeEventListener("pointerup", handlePointerUp);
      if (noteSplitRafRef.current !== null) {
        window.cancelAnimationFrame(noteSplitRafRef.current);
        noteSplitRafRef.current = null;
      }
      try {
        if (handleEl.hasPointerCapture(pointerId)) {
          handleEl.releasePointerCapture(pointerId);
        }
      } catch { /* ignore */ }
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      setIsDraggingNoteSplit(false);
      noteSplitCleanupRef.current = null;
    };

    const handlePointerUp = () => {
      if (noteSplitRafRef.current !== null) {
        window.cancelAnimationFrame(noteSplitRafRef.current);
        applyRatio();
      }
      cleanup();
      persistNoteRatio(liveNoteRatioRef.current);
    };

    noteSplitCleanupRef.current = cleanup;
    handleEl.addEventListener("pointermove", handlePointerMove);
    handleEl.addEventListener("pointerup", handlePointerUp);
    handleEl.addEventListener("pointercancel", handlePointerUp);
    window.addEventListener("pointerup", handlePointerUp);
  }, [persistNoteRatio]);

  const handleNoteSplitKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 5 : 2;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      persistNoteRatio(noteRatio + step);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      persistNoteRatio(noteRatio - step);
    } else if (e.key === "Home") {
      e.preventDefault();
      persistNoteRatio(MIN_COMPANION_NOTE_RATIO);
    } else if (e.key === "End") {
      e.preventDefault();
      persistNoteRatio(MAX_COMPANION_NOTE_RATIO);
    } else if (e.key === "Enter" || e.key === "0") {
      e.preventDefault();
      persistNoteRatio(DEFAULT_COMPANION_NOTE_RATIO);
    }
  }, [noteRatio, persistNoteRatio]);

  const activeMatch = searchMatches[currentMatchIdx];

  return (
    <div className={`pdf-viewer-overlay ${isDrawerOpen ? "drawer-open" : "drawer-closed"}${isResizing || isDraggingNoteSplit ? " is-resizing" : ""}`}>
      <aside
        ref={drawerRef}
        className={`pdf-drawer ${isResizing ? "is-resizing" : ""}`}
        aria-label="Vault Explorer"
        aria-hidden={!isDrawerOpen}
        inert={!isDrawerOpen}
        style={{
          width: `${drawerWidth}px`,
          marginLeft: isDrawerOpen ? "0px" : `calc(0px - min(${drawerWidth}px, 45vw))`,
          transition: isResizing ? "none" : undefined,
        }}
      >
        <div className="drawer-header">
          <h3>
            <FolderIcon size={16} />
            <span>Vault files</span>
          </h3>
          <div className="drawer-header-actions">
            {onRefreshVault && (
              <button
                type="button"
                onClick={onRefreshVault}
                className="drawer-toggle-btn"
                title="Refresh vault directory"
                aria-label="Refresh vault directory"
              >
                <RefreshIcon size={14} />
              </button>
            )}
            <button
              type="button"
              ref={collapseDrawerButtonRef}
              onClick={() => setIsDrawerOpen(false)}
              className="drawer-toggle-btn"
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
            >
              <SidebarToggleIcon size={20} />
            </button>
          </div>
        </div>
        <div className="drawer-tree-container">
          <FileTree
            nodes={allNodes}
            activePath={node.relative_path}
            compact
            onSelectFile={onSelectNode}
            onAddFile={onAddFile}
            onRemoveItem={onRemoveItem}
            onRenameItem={onRenameItem || (() => {})}
          />
        </div>
        {isDrawerOpen && (
          <div
            className="pdf-drawer-resizer"
            onPointerDown={handlePointerDownResize}
            onDoubleClick={() => persistDrawerWidth(DEFAULT_DRAWER_WIDTH)}
            onKeyDown={handleDrawerResizeKeyDown}
            tabIndex={0}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            aria-valuemin={MIN_DRAWER_WIDTH}
            aria-valuemax={MAX_DRAWER_WIDTH}
            aria-valuenow={Math.round(drawerWidth)}
            title="Drag to resize sidebar (double-click to reset)"
          />
        )}
      </aside>

      <div className={`pdf-main-area note-layout-${notesOpen ? noteLayout : "document"}`}>
        <header className="pdf-viewer-toolbar">
          <div className="toolbar-left">
            {!isDrawerOpen && (
              <button
                type="button"
                ref={expandDrawerButtonRef}
                onClick={() => setIsDrawerOpen(true)}
                className="toolbar-btn expand-btn"
                title="Expand sidebar"
              >
                <SidebarToggleIcon size={14} /> <span>Files</span>
              </button>
            )}
            <button type="button" onClick={onClose} className="toolbar-btn toolbar-icon-action back-btn" title="Back to library (Esc)" aria-label="Back to library">
              <ChevronLeftIcon size={16} />
            </button>
            <button type="button" onClick={() => onOpenWorkspace(currentPage)} className="toolbar-btn toolbar-icon-action" title="Add to Workspace" aria-label="Add to Workspace">
              <DuplicateIcon size={16} />
            </button>
            <OpenOriginalButton relativePath={node.relative_path} className="toolbar-btn toolbar-icon-action" iconOnly />
            <button
              type="button"
              className={`toolbar-btn toolbar-icon-action${notesOpen ? " active" : ""}`}
              title={notesOpen ? "Close Notes" : "Open Notes"}
              aria-label={notesOpen ? "Close Notes" : "Open Notes"}
              aria-pressed={notesOpen}
              onClick={() => {
                if (notesOpen) {
                  setNotesOpen(false);
                  setNoteLayout("both");
                } else {
                  setNotesOpen(true);
                  setNoteLayout("both");
                  if (window.innerWidth <= 1000) setIsDrawerOpen(false);
                }
              }}
            >
              <PencilIcon size={16} />
            </button>
            <span className="doc-title" title={node.name}>{node.name}</span>
            <button
              type="button"
              onClick={() => setIsContinuousScroll((prev) => !prev)}
              className={`toolbar-btn toolbar-icon-action scroll-toggle-btn ${isContinuousScroll ? "active" : ""}`}
              title={isContinuousScroll ? "Continuous scroll; switch to single page" : "Single page; switch to continuous scroll"}
              aria-label={isContinuousScroll ? "Switch to single-page view" : "Switch to continuous scroll"}
              aria-pressed={isContinuousScroll}
            >
              {isContinuousScroll ? <ContinuousModeIcon size={16} /> : <PageModeIcon size={16} />}
            </button>
          </div>

          <div className="toolbar-main-controls">
          <div className="toolbar-center">
            {!isContinuousScroll ? (
              <div className="toolbar-control-group page-controls">
                <button
                  type="button"
                  onClick={handlePrevPage}
                  disabled={currentPage <= 1}
                  className="toolbar-icon-btn"
                  title="Previous Page (Left Arrow)"
                  aria-label="Previous page"
                >
                  <ChevronLeftIcon size={14} />
                </button>
                <span className="page-indicator">
                  Page <strong>{currentPage}</strong> of <strong>{numPages || 1}</strong>
                </span>
                <button
                  type="button"
                  onClick={handleNextPage}
                  disabled={currentPage >= numPages}
                  className="toolbar-icon-btn"
                  title="Next Page (Right Arrow)"
                  aria-label="Next page"
                >
                  <ChevronRightIcon size={14} />
                </button>
              </div>
            ) : (
              <div className="toolbar-control-group page-controls">
                <span className="page-indicator">
                  <strong>{numPages}</strong> {numPages === 1 ? "Page" : "Pages"} (Continuous)
                </span>
              </div>
            )}

          </div>

          <div className="toolbar-right" ref={toolsMenuRef} onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setIsToolsOpen(false);
          }}>
            {settings.showReadingFilterIndicator && (
              <button
                type="button"
                className={`reader-filter-indicator mode-${viewMode}`}
                onClick={cycleViewMode}
                title={`${VIEW_MODE_LABELS[viewMode]} · Press D to cycle reading filters`}
                aria-label={`Reading filter: ${VIEW_MODE_LABELS[viewMode]}. Press D to cycle filters`}
                aria-keyshortcuts="D"
              >
                <span className="reader-filter-caption" aria-hidden="true">Filter</span>
                <span>{VIEW_MODE_SHORT_LABELS[viewMode]}</span>
              </button>
            )}
            <button type="button" ref={toolsButtonRef} className="toolbar-btn tools-toggle-btn"
              aria-label="Reader tools" aria-expanded={isToolsOpen}
              aria-controls={isToolsOpen ? toolsPanelId : undefined}
              onClick={() => setIsToolsOpen((open) => !open)}>
              Reader Tools <ChevronDownIcon size={14} />
            </button>
            {isToolsOpen && <div id={toolsPanelId} ref={toolsPanelRef} className="toolbar-tools-panel"
              role="group" aria-label="Reader tools">
              <button type="button" className="toolbar-menu-item"
                title="Toggle page previews (T)" aria-pressed={settings.pageSidebarVisible}
                onClick={() => onUpdateSettings({ ...settings, pageSidebarVisible: !settings.pageSidebarVisible })}>
                <PageModeIcon size={16} /><span>Page previews</span>
                {settings.pageSidebarVisible && <CheckIcon size={15} className="toolbar-menu-trailing" />}
              </button>
              <div className="reading-ruler-tool-row">
                <button type="button" className={`toolbar-menu-item ${readingRulerEnabled ? "active" : ""}`}
                  title="Toggle reading ruler" aria-pressed={readingRulerEnabled}
                  disabled={loading || !!error || !pdfDoc}
                  onClick={() => { setReadingRulerEnabled((enabled) => !enabled); setReadingRulerSettingsOpen(false); }}>
                  <ReadingRulerIcon size={16} /><span>Reading ruler</span>
                </button>
                <button type="button" className="toolbar-menu-icon-button reading-ruler-settings-btn"
                  aria-label="Customize reading ruler" title="Customize reading ruler"
                  aria-expanded={readingRulerSettingsOpen} aria-controls={readingRulerSettingsId}
                  disabled={loading || !!error || !pdfDoc}
                  onClick={() => setReadingRulerSettingsOpen((open) => !open)}><SettingsIcon size={15} /></button>
              </div>
              {readingRulerSettingsOpen && <div className="toolbar-tools-submenu" id={readingRulerSettingsId} role="group" aria-label="Reading ruler settings"><ReadingRulerSettings
                dragMode={readingRulerDragMode} onDragModeChange={setReadingRulerDragMode}
                height={readingRulerHeight} onHeightChange={setReadingRulerHeight}
                color={readingRulerColor} onColorChange={setReadingRulerColor}
                opacity={readingRulerOpacity} onOpacityChange={setReadingRulerOpacity} /></div>}
              <button type="button" className={`toolbar-menu-item ${highlightEnabled ? "active" : ""}`}
                title="Toggle highlight tool (H)" aria-label={erasingHighlights ? "Highlight eraser (H)" : `Highlight with ${highlightColor} (H)`}
                aria-keyshortcuts="H" aria-pressed={highlightEnabled} disabled={loading || !!error || !pdfDoc}
                onClick={() => { setIsSearchOpen(false); setHighlightEnabled((current) => !current); }}>
                {erasingHighlights ? <EraserIcon size={14} /> : <HighlighterIcon size={16} />}
                <span>{erasingHighlights ? "Eraser" : "Highlight"}</span>
                {!erasingHighlights && <span className="highlighter-color-chip toolbar-menu-trailing" aria-hidden="true"
                  style={{ backgroundColor: HIGHLIGHT_COLORS.find((color) => color.id === highlightColor)?.swatch }} />}
              </button>
              {selectedHighlightId && <button type="button" className="toolbar-menu-item" onClick={() => { void handleDeleteHighlight(selectedHighlightId); }}>
                <CloseIcon size={16} /><span>Remove highlight</span>
              </button>}
              <button type="button" className="toolbar-menu-item" aria-expanded={commentsOpen} aria-controls="pdf-highlight-comments"
                onClick={() => setCommentsOpen((open) => !open)} disabled={!highlights.length}>
                <PencilIcon size={16} /><span>Comments</span>
              </button>
              <button type="button" onClick={handleToggleSearch}
                className={`toolbar-menu-item ${isSearchOpen ? "active" : ""}`}
                title="Find in document (Ctrl+F)" aria-pressed={isSearchOpen}>
                <SearchIcon size={16} /><span>Find in document</span>
              </button>

              <label className="toolbar-menu-field" htmlFor="view-mode-select"
                title="Select reading filter (Shortcut: Press 'D' to cycle)">
                <MoonIcon size={16} /><span>Reading filter</span>
                <select id="view-mode-select" value={viewMode}
                  onChange={(e) => handleSelectViewMode(e.target.value as DocumentViewMode)}
                  className={`view-mode-select mode-${viewMode}`}>
                  <option value="original">Original</option>
                  <option value="fast-dark">Fast Dark</option>
                  <option value="sepia">Warm Sepia</option>
                  <option value="dark-sepia">Midnight Sepia</option>
                  <option value="grayscale">Grayscale</option>
                  <option value="high-contrast-dark">High Contrast</option>
                  <option value="ocean-dark">Ocean Dark</option>
                </select>
              </label>

              <button type="button" onClick={handleToggleFitWidth}
                className={`toolbar-menu-item ${isFitWidth ? "active" : ""}`}
                title="Fit to width (Ctrl+0)" aria-pressed={isFitWidth}>
                <FitWidthIcon size={16} /><span>Fit to width</span>
                {isFitWidth && <CheckIcon size={15} className="toolbar-menu-trailing" />}
              </button>

              <div className="toolbar-menu-field toolbar-menu-zoom-field">
                <ExpandIcon size={16} /><span>Zoom</span>
                <button type="button" className="toolbar-menu-step" onClick={handleZoomOut}
                  disabled={zoom <= MIN_ZOOM} title="Zoom out" aria-label="Zoom out">−</button>
                <select value={isFitWidth ? "fit-width" : String(Math.round(zoom * 100))}
                  onChange={handleSelectZoom} className="zoom-select" aria-label="Zoom level"
                  title="Zoom percentage (presets)">
                  {isFitWidth ? <option value="fit-width">Fit</option> : <option value="fit-width">Fit width</option>}
                  {!isFitWidth && !PRESET_ZOOMS.includes(Math.round(zoom * 100)) && (
                    <option value={String(Math.round(zoom * 100))}>{Math.round(zoom * 100)}%</option>
                  )}
                  <option value="50">50%</option><option value="75">75%</option><option value="90">90%</option>
                  <option value="100">100%</option><option value="110">110%</option><option value="125">125%</option>
                  <option value="150">150%</option><option value="175">175%</option><option value="200">200%</option>
                  <option value="250">250%</option><option value="300">300%</option><option value="400">400%</option>
                </select>
                <button type="button" className="toolbar-menu-step" onClick={handleZoomIn}
                  disabled={zoom >= MAX_ZOOM} title="Zoom in" aria-label="Zoom in">+</button>
              </div>
            </div>}
          </div>
          </div>
        </header>

        {highlightEnabled && !loading && !error && pdfDoc && (
          <div className="pdf-highlight-palette" role="group" aria-label="Highlighter controls">
            <div className="pdf-highlight-palette-copy">
              <span className="pdf-highlight-palette-title">Highlight</span>
              <span className="pdf-highlight-palette-hint">
                {erasingHighlights ? "Click a highlight to erase it" : "Drag over text or any page area"} · Esc to finish
              </span>
            </div>
            <div className="pdf-highlight-swatches" role="group" aria-label="Choose highlight color or eraser">
              {HIGHLIGHT_COLORS.map((color) => (
                <button key={color.id} type="button" className="pdf-highlight-swatch"
                  title={color.label}
                  aria-label={`${color.label} highlight`} aria-pressed={!erasingHighlights && highlightColor === color.id}
                  onClick={() => handleChooseHighlightColor(color.id)}>
                  <span className="pdf-highlight-swatch-color" style={{ backgroundColor: color.swatch }} aria-hidden="true" />
                </button>
              ))}
              <button type="button" className="pdf-highlight-eraser" title="Erase a highlight"
                aria-label="Erase highlights" aria-pressed={erasingHighlights}
                onClick={() => setErasingHighlights(true)}><EraserIcon size={14} /></button>
            </div>
            <button type="button" className="pdf-highlight-done" title="Done" aria-label="Done highlighting"
              onClick={() => setHighlightEnabled(false)}><CheckIcon size={16} /></button>
          </div>
        )}

        {/* Floating In-PDF Search Bar */}
        {isSearchOpen && (
          <div className="pdf-search-bar" role="search">
            <div className="search-input-field-wrapper">
              <SearchIcon size={14} className="search-field-icon" />
              <input
                ref={searchInputRef}
                type="text"
                className="pdf-search-input"
                aria-label="Find in document"
                placeholder="Find in document... (Enter / Shift+Enter)"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (e.shiftKey) {
                      handlePrevMatch();
                    } else {
                      handleNextMatch();
                    }
                  }
                }}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="search-clear-btn"
                  onClick={() => setSearchQuery("")}
                  title="Clear query"
                  aria-label="Clear search query"
                >
                  <CloseIcon size={12} />
                </button>
              )}
            </div>

            <div className="search-counter-badge">
              {isExtractingText ? (
                "Indexing..."
              ) : searchMatches.length > 0 ? (
                `${currentMatchIdx + 1} of ${searchMatches.length}`
              ) : searchQuery.trim() ? (
                "0 matches"
              ) : (
                "Ready"
              )}
            </div>

            <div className="search-nav-btn-group">
              <button
                type="button"
                className="search-nav-btn"
                disabled={searchMatches.length === 0}
                onClick={handlePrevMatch}
                title="Previous match (Shift+Enter)"
                aria-label="Previous search match"
              >
                <ChevronUpIcon size={13} />
              </button>
              <button
                type="button"
                className="search-nav-btn"
                disabled={searchMatches.length === 0}
                onClick={handleNextMatch}
                title="Next match (Enter)"
                aria-label="Next search match"
              >
                <ChevronDownIcon size={13} />
              </button>
            </div>

            <button
              type="button"
              className="search-close-btn"
              onClick={() => setIsSearchOpen(false)}
              title="Close search (Esc)"
              aria-label="Close search"
            >
              <CloseIcon size={14} />
            </button>
          </div>
        )}

        {commentsOpen && <section id="pdf-highlight-comments" className="pdf-highlight-comments" aria-label="Highlight comments">
          <label>Highlight
            <select value={selectedHighlightId ?? ""} disabled={commentSaving} onChange={(event) => {
              const item = highlights.find((highlight) => highlight.id === event.target.value);
              setSelectedHighlightId(item?.id ?? null);
              if (item) setFocusHighlight({ id: item.id, pageNumber: item.page_number, sequence: Date.now() });
            }}>
              <option value="">Choose a highlight</option>
              {highlights.map((item, index) => <option key={item.id} value={item.id}>
                Page {item.page_number}, highlight {index + 1}{item.comment ? " — commented" : ""}
              </option>)}
            </select>
          </label>
          {selectedHighlight && <div className="pdf-highlight-comment-editor">
            <label>Comment on page {selectedHighlight.page_number}
              <textarea value={commentDraft} maxLength={4000} rows={3}
                onChange={(event) => setCommentDraft(event.target.value)} placeholder="Add a plain-text comment" />
            </label>
            <button type="button" disabled={commentSaving || !commentDraft.trim() || commentDraft === (selectedHighlight.comment ?? "")}
              onClick={() => { void saveComment(commentDraft); }}>Save comment</button>
            {selectedHighlight.comment && <button type="button" disabled={commentSaving}
              onClick={() => { void saveComment(null); }}>Remove comment</button>}
            <button type="button" disabled={commentSaving} onClick={() => { void reloadComments(); }}>Reload comments</button>
          </div>}
          <button
            type="button"
            className="pdf-highlight-comments-close"
            aria-label="Close highlight comments"
            title="Close comments"
            onClick={() => setCommentsOpen(false)}
          >
            <CloseIcon size={14} />
          </button>
        </section>}
        {notesOpen && <nav className="companion-layout-controls" aria-label="Reader layout">
          {(["both", "note"] as const).map((layout) => <button key={layout} type="button"
            aria-pressed={noteLayout === layout} onClick={() => setNoteLayout(layout)}>
            {layout === "both" ? "Document + Note" : "Note only"}
          </button>)}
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
        <main
          ref={readingAreaRef}
          aria-label="Document reader"
          className={`pdf-viewer-body ${!loading && !error && pdfDoc ? "has-document" : ""}`}
        >
          {filterToast && (
            <div className="filter-toast-tooltip" role="status" aria-live="polite">
              <span className="toast-filter-name">Reading Filter: <strong>{filterToast}</strong></span>
              <span className="toast-shortcut-badge">Press 'D' to cycle</span>
            </div>
          )}
          {highlightToast && (
            <div className="pdf-highlight-toast" role="status" aria-live="polite">
              <span>Highlight {highlightToast.kind === "saved" ? "saved" : "erased"}</span>
              <button type="button" onClick={() => { void handleUndoHighlight(); }}>Undo</button>
            </div>
          )}

          {/* Active Search Match Snippet Pill */}
          {isSearchOpen && activeMatch && (
            <div className="pdf-active-match-pill" role="status" aria-live="polite">
              <span className="match-pill-badge">Match on Page {activeMatch.pageNum}</span>
              <span className="match-pill-text">{activeMatch.snippet}</span>
            </div>
          )}

          {loading && <div className="pdf-loading">{loadingMessage}</div>}

          {error && (
            <div className="pdf-error">
              <p>Document unavailable.</p>
              <p className="subtext">{error}</p>
              <div className="pdf-error-actions">
                <button type="button" className="toolbar-btn" onClick={() => setSourceReloadVersion((value) => value + 1)}>Retry</button>
                <OpenOriginalButton relativePath={node.relative_path} />
              </div>
            </div>
          )}

          {!loading && !error && pdfDoc && (
            <>
            {settings.pageSidebarVisible && (
              <PdfPageSidebar pdfDoc={pdfDoc} currentPage={currentPage} highlights={highlights}
                width={settings.pageSidebarWidth} scale={settings.thumbnailScale} dock={settings.pageSidebarDock} viewMode={viewMode}
                selectedHighlightId={selectedHighlightId} onPageSelect={setCurrentPage}
                onHighlightSelect={(focus) => { setSelectedHighlightId(focus.id); setFocusHighlight(focus); setCommentsOpen(true); }} />
            )}
            <PdfJsViewer
              pdfDoc={pdfDoc}
              currentPage={currentPage}
              zoom={zoom}
              isFitWidth={isFitWidth}
              continuous={isContinuousScroll}
              viewMode={viewMode}
              highlights={highlights}
              highlightEnabled={highlightEnabled}
              erasingHighlights={erasingHighlights}
              highlightColor={highlightColor}
              onCreateHighlight={(pageNumber, rects) => { void handleCreateHighlight(pageNumber, rects); }}
              onEraseHighlight={(id) => { void handleDeleteHighlight(id); }}
              focusHighlight={focusHighlight}
              searchHit={isSearchOpen && activeMatch ? { ...activeMatch, text: searchQuery.trim() } : null}
              sidebarVisible={settings.pageSidebarVisible}
              sidebarWidth={settings.pageSidebarWidth}
              sidebarDock={settings.pageSidebarDock}
              readingRulerEnabled={readingRulerEnabled}
              readingRulerDragMode={readingRulerDragMode}
              readingRulerHeight={readingRulerHeight}
              readingRulerColor={readingRulerColor}
              readingRulerOpacity={readingRulerOpacity}
              onPageChange={(pageNumber) => {
                setCurrentPage(pageNumber);
                progressWritesRef.current = progressWritesRef.current
                  .catch(() => {})
                  .then(() => invoke<void>("save_reading_progress", {
                    vaultRoot,
                    relativePath: node.relative_path,
                    page: pageNumber,
                  }))
                  .then(() => setProgressError(null))
                  .catch((err: unknown) => setProgressError(toUserFacingError(err, "save your reading position")));
              }}
              onScaleChange={(scale) => setZoom(scale)}
            />
            </>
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
            className={`companion-split-resizer${isDraggingNoteSplit ? " is-dragging" : ""}`}
            onPointerDown={handleNoteSplitPointerDown}
            onDoubleClick={() => persistNoteRatio(DEFAULT_COMPANION_NOTE_RATIO)}
            onKeyDown={handleNoteSplitKeyDown}
          />
        )}
        {notesOpen && <CompanionNote module={node.relative_path} vaultRoot={vaultRoot} initialSearch={initialNoteSearch} currentPage={!loading && pdfDoc ? currentPage : undefined}
          onClose={() => { setNotesOpen(false); setNoteLayout("both"); }}
          onNavigatePage={(page) => {
            if (loading || !pdfDoc) return "The document is still loading. Try the link again when it is ready.";
            if (page < 1 || page > numPages) return `Page ${page} is outside this document (1–${numPages}). The link was not changed.`;
            setCurrentPage(page);
            if (noteLayout === "note") setNoteLayout("both");
            return null;
          }}
          onReloadSource={() => setSourceReloadVersion((value) => value + 1)} />}
        </div>
      </div>
    </div>
  );
};
