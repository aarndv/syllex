import { useErrorState } from "./utils/errorNotifications";
import {
  useState,
  useEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { VaultScanResult, VaultNode } from "./types/vault";
import { FileTree } from "./components/FileTree";
import { BookshelfView } from "./components/BookshelfView";
import { PdfViewer } from "./components/PdfViewer";
import { MarkdownViewer } from "./components/MarkdownViewer";
import { UnlinkedNotes } from "./components/UnlinkedNotes";
import { MultiDocumentWorkspace } from "./components/MultiDocumentWorkspace";
import { DashboardHeader } from "./components/DashboardHeader";
import { VaultManagerModal } from "./components/VaultManagerModal";
import { SettingsModal, AppSettings, DEFAULT_SETTINGS } from "./components/SettingsModal";
import { SidebarAcademicWidget } from "./components/SidebarAcademicWidget";
import { SidebarTodoList } from "./components/SidebarTodoList";
import { SidebarCountersWidget } from "./components/SidebarCountersWidget";
import { QuickSearchModal, type StudyHit } from "./components/QuickSearchModal";
import { invalidatePdfIndex, reconcilePdfIndex } from "./utils/pdfSearch";
import { ConfirmDeleteModal, UndoToast } from "./components/ConfirmDeleteModal";
import { RenameModal } from "./components/RenameModal";
import { FlashcardsView } from "./components/FlashcardsView";
import { LandingPad } from "./components/LandingPad";
import { SyllexLogo } from "./components/SyllexLogo";
import { toUserFacingError } from "./utils/userFacingError";
import { splitPane, type WorkspaceSide } from "./utils/workspaceLayout";
import { EMPTY_WORKSPACE, type WorkspaceState } from "./types/workspace";
import { HIGHLIGHT_COLORS } from "./types/highlight";
import {
  PlusIcon,
  FolderIcon,
  FileIcon,
  SwitchIcon,
  CloseIcon,
  SettingsIcon,
  ShelfIcon,
  TreeListIcon,
  RefreshIcon,
  SearchIcon,
  SidebarToggleIcon,
  ClockIcon,
  BookIcon,
  NoteIcon,
} from "./components/Icons";
import "./App.css";

const VAULT_STORAGE_KEY = "syllex_selected_vault_path";
const LEGACY_PROGRESS_VAULT_KEY = "syllex_legacy_progress_vault_path";
const DEFAULT_VAULTS_ROOT_KEY = "syllex_default_vaults_root_path";
const SETTINGS_STORAGE_KEY = "syllex_app_settings";
const SIDEBAR_HIDDEN_STORAGE_KEY = "syllex_sidebar_hidden";
const SIDEBAR_WIDTH_STORAGE_KEY = "syllex_sidebar_width";
const DEFAULT_SIDEBAR_WIDTH = 300;
const MIN_SIDEBAR_WIDTH = 220;
const MAX_SIDEBAR_WIDTH = 480;

function clampSidebarWidth(width: number): number {
  return Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, Math.round(width)));
}

function App({ startInVault = false }: { startInVault?: boolean }) {
  const [hasEntered, setHasEntered] = useState<boolean>(startInVault);
  const [vaultPath, setVaultPath] = useState<string | null>(null);
  const [defaultVaultsRoot, setDefaultVaultsRoot] = useState<string | null>(null);

  const [scanResult, setScanResult] = useState<VaultScanResult | null>(null);
  const [vaultScanFailed, setVaultScanFailed] = useState(false);
  const [activeNode, setActiveNode] = useState<VaultNode | null>(null);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [unlinkedNotesOpen, setUnlinkedNotesOpen] = useState(false);
  const [unlinkedSearchTarget, setUnlinkedSearchTarget] = useState<{ id: string; query: string; offset: number } | null>(null);
  const [workspaceState, setWorkspaceState] = useState<WorkspaceState>(EMPTY_WORKSPACE);
  const [workspaceCompactMode, setWorkspaceCompactMode] = useState(true);
  const [loading, setLoading] = useState<boolean>(false);
  const [, setError] = useErrorState();
  const [isPlusMenuOpen, setIsPlusMenuOpen] = useState<boolean>(false);
  const [isVaultManagerOpen, setIsVaultManagerOpen] = useState<boolean>(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [isSearchOpen, setIsSearchOpen] = useState<boolean>(false);
  const [quickSearchQuery, setQuickSearchQuery] = useState("");
  const [searchFolderTarget, setSearchFolderTarget] = useState<{ path: string } | null>(null);
  const [noteSearchTarget, setNoteSearchTarget] = useState<{ offset: number; query: string } | null>(null);
  const [cardSearchTarget, setCardSearchTarget] = useState<{ deckId: string; cardId: string } | null>(null);
  const [isSidebarHidden, setIsSidebarHidden] = useState<boolean>(() => {
    return localStorage.getItem(SIDEBAR_HIDDEN_STORAGE_KEY) === "true";
  });
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY));
    return Number.isFinite(saved) && saved >= MIN_SIDEBAR_WIDTH ? clampSidebarWidth(saved) : DEFAULT_SIDEBAR_WIDTH;
  });

  const [pendingDelete, setPendingDelete] = useState<{
    relativePath: string;
    isFolder: boolean;
    name: string;
  } | null>(null);
  const [pendingRename, setPendingRename] = useState<{
    relativePath: string;
    isFolder: boolean;
    currentName: string;
  } | null>(null);
  const [undoStash, setUndoStash] = useState<{
    relativePath: string;
    vaultRoot: string;
    name: string;
    timerId: number;
  } | null>(null);
  const [activeViewMode, setActiveViewMode] = useState<"bookshelf" | "tree" | "flashcards">("bookshelf");
  const [showHiddenItems, setShowHiddenItems] = useState(false);
  const scanRequestRef = useRef(0);
  const activeNodeRef = useRef<VaultNode | null>(null);
  const [changedFile, setChangedFile] = useState<string | null>(null);
  const [readerVersion, setReaderVersion] = useState(0);
  const mainContentRef = useRef<HTMLElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const plusMenuRef = useRef<HTMLDivElement>(null);
  const sidebarDragRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    latestWidth: number;
    rafId: number | null;
  } | null>(null);

  useEffect(() => { activeNodeRef.current = activeNode; }, [activeNode]);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    let unlistenError: (() => void) | undefined;
    if (!vaultPath) { void invoke("watch_selected_vault").catch(() => {}); return; }
    void listen<string>("vault-watch-error", (event) => { if (!cancelled) setError(event.payload); }).then((dispose) => { if (cancelled) dispose(); else unlistenError = dispose; });
    void listen<{ root: string; paths: string[] }>("vault-files-changed", (event) => {
      if (event.payload.root !== vaultPath) return;
      invalidatePdfIndex(vaultPath, event.payload.paths);
      const active = activeNodeRef.current?.relative_path.replace(/\\/g, "/");
      if (active && event.payload.paths.some((path) => path.replace(/\\/g, "/") === active)) setChangedFile(active);
      void scanVault(vaultPath, true);
    }).then((dispose) => {
      if (cancelled) { dispose(); return; }
      unlisten = dispose;
      return invoke("watch_selected_vault");
    }).catch((err) => { if (!cancelled) setError(toUserFacingError(err, "watch this vault; use Refresh to update it manually")); });
    return () => { cancelled = true; unlisten?.(); unlistenError?.(); };
  }, [vaultPath]);

  useEffect(() => {
    if (!isPlusMenuOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (plusMenuRef.current && !plusMenuRef.current.contains(e.target as Node)) {
        setIsPlusMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsPlusMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [isPlusMenuOpen]);


  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, []);

  useEffect(() => {
    return () => {
      scanRequestRef.current++;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (undoStash) {
        window.clearTimeout(undoStash.timerId);
      }
    };
  }, [undoStash]);


  const [settings, setSettings] = useState<AppSettings>(() => {
    const saved = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as Partial<AppSettings> | null;
        const restored = { ...DEFAULT_SETTINGS, ...(parsed && typeof parsed === "object" ? parsed : {}) };
        if ((restored.fontStyle as string) === "serif") {
          restored.fontStyle = "sans";
        }
        if (restored.yearProgressGreeting === "{percent}% of the year complete — keep going!") {
          restored.yearProgressGreeting = "";
        }
        if (parsed?.pageSidebarLayoutVersion !== 2) {
          const previousWidth = parsed?.pageSidebarWidth;
          restored.pageSidebarWidth = previousWidth === 170 || previousWidth === 220
            ? DEFAULT_SETTINGS.pageSidebarWidth
            : Math.max(100, Math.min(220, Number(previousWidth) || DEFAULT_SETTINGS.pageSidebarWidth));
          restored.pageSidebarLayoutVersion = 2;
        }
        return restored;
      } catch {
        return DEFAULT_SETTINGS;
      }
    }
    return DEFAULT_SETTINGS;
  });

  useEffect(() => {
    function applyTheme() {
      let effectiveTheme: "dark" | "light" = "dark";
      if (settings.theme === "system") {
        effectiveTheme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
      } else {
        effectiveTheme = settings.theme;
      }
      document.documentElement.setAttribute("data-theme", effectiveTheme);
    }

    applyTheme();
    document.documentElement.setAttribute("data-font-style", settings.fontStyle);
    document.documentElement.setAttribute("data-font-size", settings.fontSize);
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));

    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => applyTheme();
    mediaQuery.addEventListener("change", listener);
    return () => mediaQuery.removeEventListener("change", listener);
  }, [settings]);

  useEffect(() => {
    localStorage.setItem(SIDEBAR_HIDDEN_STORAGE_KEY, String(isSidebarHidden));
  }, [isSidebarHidden]);

  useEffect(() => {
    let mounted = true;
    async function restoreVault() {
      const legacyPath = localStorage.getItem(VAULT_STORAGE_KEY);
      try {
        const storedPath = await invoke<string | null>("get_selected_vault");
        if (!mounted) return;
        if (storedPath) {
          if (legacyPath === storedPath) {
            localStorage.setItem(LEGACY_PROGRESS_VAULT_KEY, storedPath);
            localStorage.removeItem(VAULT_STORAGE_KEY);
          }
          setVaultPath(storedPath);
          void scanVault(storedPath);
        } else if (legacyPath) {
          const canonicalPath = await invoke<string>("set_selected_vault", { path: legacyPath });
          if (!mounted) return;
          localStorage.setItem(LEGACY_PROGRESS_VAULT_KEY, canonicalPath);
          localStorage.removeItem(VAULT_STORAGE_KEY);
          setVaultPath(canonicalPath);
          void scanVault(canonicalPath);
        }
      } catch (err: unknown) {
        if (mounted) setError(toUserFacingError(err, "restore your vault"));
      }
    }
    void restoreVault();
    const savedDefaultRoot = localStorage.getItem(DEFAULT_VAULTS_ROOT_KEY);
    if (savedDefaultRoot) {
      setDefaultVaultsRoot(savedDefaultRoot);
    }
    return () => { mounted = false; };
  }, []);

  async function scanVault(path: string, silent = false) {
    const requestId = ++scanRequestRef.current;
    if (!silent) { setLoading(true); setError(null); }
    try {
      const res = await invoke<VaultScanResult>("scan_vault", { path });
      if (requestId === scanRequestRef.current) {
        reconcilePdfIndex(path, res.root_nodes);
        setScanResult(res);
        setVaultScanFailed(false);
      }
    } catch (err: unknown) {
      if (requestId === scanRequestRef.current) {
        setError(toUserFacingError(err, "scan this vault"));
        if (!silent) {
          setScanResult(null);
          setVaultScanFailed(true);
        }
      }
    } finally {
      if (requestId === scanRequestRef.current) {
        setLoading(false);
      }
    }
  }

  async function handleClearVault() {
    try {
      await invoke("set_selected_vault", { path: null });
      scanRequestRef.current++;
      localStorage.removeItem(VAULT_STORAGE_KEY);
      setVaultPath(null);
      setNoteSearchTarget(null);
      setCardSearchTarget(null);
      setUnlinkedSearchTarget(null);
      setScanResult(null);
      setVaultScanFailed(false);
      setSearchFolderTarget(null);
      setActiveNode(null);
      setWorkspaceOpen(false);
      setWorkspaceState(EMPTY_WORKSPACE);
      setError(null);
    } catch (err: unknown) {
      setError(toUserFacingError(err, "close this vault"));
    }
  }

  async function handleAddModule(targetFolderRelPath?: string) {
    if (!vaultPath) return;
    try {
      const selected = await open({
        directory: false,
        multiple: false,
        title: "Select Module File to Copy into Vault",
        filters: [
          {
            name: "Course Modules",
            extensions: ["pdf", "ppt", "pptx", "md"],
          },
        ],
      });

      if (selected && typeof selected === "string") {
        await invoke("add_module_to_vault", {
          vaultRoot: vaultPath,
          targetCourseRelPath: targetFolderRelPath || null,
          sourceFilePath: selected,
        });
        await scanVault(vaultPath);
      }
    } catch (err: unknown) {
      setError(toUserFacingError(err, "add this module"));
    }
  }

  async function handleCreateFolder() {
    if (!vaultPath) return;
    const folderName = window.prompt("Enter new folder name (e.g. CS101 or CS101/Lectures):");
    if (!folderName || !folderName.trim()) return;

    try {
      await invoke("create_folder", {
        vaultRoot: vaultPath,
        relativePath: folderName.trim(),
      });
      await scanVault(vaultPath);
    } catch (err: unknown) {
      setError(toUserFacingError(err, "create this folder"));
    }
  }

  function handleRemoveItem(relativePath: string, isFolder: boolean) {
    if (!vaultPath) return;
    function findName(nodes: VaultNode[]): string | undefined {
      for (const node of nodes) {
        if (node.relative_path === relativePath) return node.name;
        const child = findName(node.children);
        if (child) return child;
      }
      return undefined;
    }
    const name = findName(scanResult?.root_nodes || []) || relativePath.split(/[\\/]/).pop() || relativePath;
    setPendingDelete({ relativePath, isFolder, name });
  }

  async function handleConfirmDelete() {
    if (!pendingDelete || !vaultPath) return;
    const { relativePath, name } = pendingDelete;
    const currentVault = vaultPath;
    try {
      await invoke("set_item_hidden", { vaultRoot: currentVault, relativePath, hidden: true });
      setPendingDelete(null);
      if (activeNode?.relative_path === relativePath || activeNode?.relative_path.startsWith(`${relativePath}/`) || activeNode?.relative_path.startsWith(`${relativePath}\\`)) {
        setActiveNode(null);
      }
      if (undoStash) window.clearTimeout(undoStash.timerId);
      await scanVault(currentVault);
      const timerId = window.setTimeout(() => {
        setUndoStash((current) => current?.timerId === timerId ? null : current);
      }, 6000);
      setUndoStash({ relativePath, vaultRoot: currentVault, name, timerId });
    } catch (err: unknown) {
      setPendingDelete(null);
      setError(toUserFacingError(err, "hide this item"));
    }
  }

  async function handleUndoDelete() {
    if (!undoStash) return;
    const { relativePath, vaultRoot: originalVault, timerId } = undoStash;
    window.clearTimeout(timerId);
    setUndoStash(null);
    try {
      await invoke("set_item_hidden", { vaultRoot: originalVault, relativePath, hidden: false });
      if (vaultPath === originalVault) await scanVault(originalVault);
    } catch (err: unknown) {
      setError(toUserFacingError(err, "restore this item"));
    }
  }

  function handleDismissUndoToast() {
    if (!undoStash) return;
    window.clearTimeout(undoStash.timerId);
    setUndoStash(null);
  }

  async function handleRestoreHidden(relativePath: string) {
    if (!vaultPath) return;
    try {
      await invoke("set_item_hidden", { vaultRoot: vaultPath, relativePath, hidden: false });
      await scanVault(vaultPath);
    } catch (err: unknown) {
      setError(toUserFacingError(err, "restore this item"));
    }
  }

  function handleRenameItem(relativePath: string, isFolder: boolean, currentName: string) {
    if (!vaultPath) return;
    setPendingRename({ relativePath, isFolder, currentName });
  }

  async function handleConfirmRename(displayName: string) {
    if (!pendingRename || !vaultPath) return;
    const { relativePath } = pendingRename;
    await invoke("set_item_display_name", {
      vaultRoot: vaultPath,
      relativePath,
      displayName,
    });
    if (activeNode?.relative_path === relativePath) {
      setActiveNode((previous) => previous ? { ...previous, name: displayName } : null);
    }
    setPendingRename(null);
    await scanVault(vaultPath);
  }


  const [initialPdfState, setInitialPdfState] = useState<{
    page?: number;
    query?: string;
    matchIndex?: number;
  } | null>(null);

  function handleSelectFileNode(
    node: VaultNode,
    targetPage?: number,
    initialSearchQuery?: string,
    matchIndex?: number
  ) {
    const isFile = typeof node.node_type === "object" && "File" in node.node_type;
    if (!isFile) return;

    const fileType = (node.node_type as { File: string }).File;
    if (fileType === "Pdf" || fileType === "Ppt" || fileType === "Pptx" || fileType === "Md") {
      setNoteSearchTarget(null);
      setWorkspaceOpen(false);
      if (targetPage && activeNode?.relative_path === node.relative_path) setReaderVersion((version) => version + 1);
      setActiveNode(node);
      setInitialPdfState({ page: targetPage, query: initialSearchQuery, matchIndex });
    } else {
      setError(`Viewing ${fileType} files is coming in later milestones.`);
    }
  }

  function handleAddToWorkspace(node: VaultNode, targetId?: string | null, side: WorkspaceSide = "right", page = 1) {
    if (node.node_type === "Folder" || node.node_type.File === "Md") {
      setError("Workspace reading is available for PDFs and presentations.");
      return;
    }
    const id = crypto.randomUUID();
    const savedHighlightColor = localStorage.getItem("syllex_highlight_color");
    const highlightColor = HIGHLIGHT_COLORS.find((color) => color.id === savedHighlightColor)?.id ?? "gold";
    setWorkspaceState((previous) => ({
      layout: splitPane(previous.layout, targetId ?? previous.selectedPaneId, id, side),
      panes: { ...previous.panes, [id]: { id, node, page, zoom: 1, fitWidth: false, fitHeight: true, continuous: false,
        viewMode: "original", highlightEnabled: false, erasingHighlights: false, highlightColor } },
      selectedPaneId: id,
    }));
    setActiveNode(null);
    setWorkspaceOpen(true);
  }

  const vaultStats = useMemo(() => {
    if (!scanResult) return { courses: 0, files: 0 };
    let courses = 0;
    let files = 0;

    function traverse(nodes: VaultNode[], isRootLevel: boolean) {
      for (const node of nodes) {
        if (node.node_type === "Folder") {
          if (isRootLevel) courses++;
          traverse(node.children, false);
        } else {
          files++;
        }
      }
    }

    traverse(scanResult.root_nodes, true);
    return { courses, files };
  }, [scanResult]);

  function handleSetDefaultVaultsRoot(path: string) {
    setDefaultVaultsRoot(path);
    localStorage.setItem(DEFAULT_VAULTS_ROOT_KEY, path);
  }

  async function handleSelectVaultPath(path: string) {
    try {
      const canonicalPath = await invoke<string>("set_selected_vault", { path });
      invalidatePdfIndex();
      scanRequestRef.current++;
      setVaultPath(canonicalPath);
      setNoteSearchTarget(null);
      setCardSearchTarget(null);
      setUnlinkedSearchTarget(null);
      setScanResult(null);
      setVaultScanFailed(false);
      setSearchFolderTarget(null);
      setActiveNode(null);
      setWorkspaceOpen(false);
      setWorkspaceState(EMPTY_WORKSPACE);
      localStorage.removeItem(VAULT_STORAGE_KEY);
      void scanVault(canonicalPath);
    } catch (err: unknown) {
      setError(toUserFacingError(err, "select this vault"));
      throw err;
    }
  }

  useEffect(() => {
    const workspaceEl = workspaceRef.current;
    if (!workspaceEl) return;

    const handleNativeWheel = (event: WheelEvent) => {
      const mainContent = mainContentRef.current;
      if (!mainContent || mainContent.contains(event.target as Node)) return;

      const target = event.target;
      if (target instanceof Element && target.closest(".app-sidebar")) return;

      event.preventDefault();
      mainContent.scrollBy({ top: event.deltaY, left: event.deltaX });
    };

    workspaceEl.addEventListener("wheel", handleNativeWheel, { passive: false });
    return () => {
      workspaceEl.removeEventListener("wheel", handleNativeWheel);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (sidebarDragRef.current?.rafId != null) {
        window.cancelAnimationFrame(sidebarDragRef.current.rafId);
      }
      sidebarDragRef.current = null;
      document.body.classList.remove("is-resizing-sidebar");
    };
  }, []);

  function commitSidebarWidth(width: number) {
    const clamped = clampSidebarWidth(width);
    setSidebarWidth(clamped);
    localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(clamped));
    workspaceRef.current?.style.setProperty("--sidebar-width", `${clamped}px`);
  }

  function handleSidebarResizePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    const target = event.currentTarget;
    target.setPointerCapture?.(event.pointerId);
    sidebarDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: sidebarWidth,
      latestWidth: sidebarWidth,
      rafId: null,
    };
    document.body.classList.add("is-resizing-sidebar");
    workspaceRef.current?.classList.add("is-resizing-sidebar");
  }

  function handleSidebarResizePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = sidebarDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag.latestWidth = clampSidebarWidth(drag.startWidth + (event.clientX - drag.startX));
    if (drag.rafId == null) {
      drag.rafId = window.requestAnimationFrame(() => {
        if (!sidebarDragRef.current) return;
        workspaceRef.current?.style.setProperty("--sidebar-width", `${sidebarDragRef.current.latestWidth}px`);
        sidebarDragRef.current.rafId = null;
      });
    }
  }

  function finishSidebarResize(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = sidebarDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.rafId != null) {
      window.cancelAnimationFrame(drag.rafId);
    }
    const finalWidth = drag.latestWidth;
    sidebarDragRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    document.body.classList.remove("is-resizing-sidebar");
    workspaceRef.current?.classList.remove("is-resizing-sidebar");
    commitSidebarWidth(finalWidth);
  }

  function handleSidebarResizeKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      commitSidebarWidth(sidebarWidth - 16);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      commitSidebarWidth(sidebarWidth + 16);
    } else if (event.key === "Home") {
      event.preventDefault();
      commitSidebarWidth(MIN_SIDEBAR_WIDTH);
    } else if (event.key === "End") {
      event.preventDefault();
      commitSidebarWidth(MAX_SIDEBAR_WIDTH);
    }
  }

  return (
    <div className="app-layout">
      {isSettingsOpen && (
        <SettingsModal
          settings={settings}
          vaultPath={vaultPath}
          defaultVaultsRoot={defaultVaultsRoot}
          onUpdateSettings={setSettings}
          onSetDefaultVaultsRoot={handleSetDefaultVaultsRoot}
          onClose={() => setIsSettingsOpen(false)}
        />
      )}
      {unlinkedNotesOpen && scanResult && <UnlinkedNotes nodes={scanResult.root_nodes} initialHit={unlinkedSearchTarget} onClose={() => { setUnlinkedNotesOpen(false); setUnlinkedSearchTarget(null); }} />}

      {isVaultManagerOpen && (
        <VaultManagerModal
          currentVaultPath={vaultPath}
          defaultVaultsRoot={defaultVaultsRoot}
          onSelectVaultPath={handleSelectVaultPath}
          onSetDefaultVaultsRoot={handleSetDefaultVaultsRoot}
          onClose={() => setIsVaultManagerOpen(false)}
        />
      )}

      {activeNode && vaultPath && scanResult && activeNode.node_type !== "Folder" && activeNode.node_type.File === "Md" && (
        <MarkdownViewer key={`${activeNode.relative_path}:${readerVersion}`} node={activeNode} vaultRoot={vaultPath} initialNoteSearch={noteSearchTarget} onClose={() => { setActiveNode(null); setNoteSearchTarget(null); }} />
      )}

      {activeNode && vaultPath && scanResult && activeNode.node_type !== "Folder" && activeNode.node_type.File !== "Md" && (
        <PdfViewer
          key={`${activeNode.relative_path}:${readerVersion}`}
          settings={settings}
          onUpdateSettings={setSettings}
          vaultRoot={vaultPath}
          node={activeNode}
          allNodes={scanResult.root_nodes}
          initialPage={initialPdfState?.page}
          initialSearchQuery={initialPdfState?.query}
          initialMatchIndex={initialPdfState?.matchIndex}
          initialNoteSearch={noteSearchTarget}
          onSelectNode={(n) => handleSelectFileNode(n)}
          onAddFile={handleAddModule}
          onRemoveItem={handleRemoveItem}
          onRenameItem={handleRenameItem}
          onRefreshVault={() => scanVault(vaultPath)}
          onOpenWorkspace={(page) => handleAddToWorkspace(activeNode, undefined, "right", page)}
          onClose={() => {
            setActiveNode(null);
            setNoteSearchTarget(null);
            setInitialPdfState(null);
          }}
        />
      )}

      {workspaceOpen && vaultPath && scanResult && (
        <MultiDocumentWorkspace
          vaultRoot={vaultPath}
          allNodes={scanResult.root_nodes}
          state={workspaceState}
          onChange={setWorkspaceState}
          compactMode={workspaceCompactMode}
          onToggleCompactMode={() => setWorkspaceCompactMode((compact) => !compact)}
          onAddNode={handleAddToWorkspace}
          onOpenSingle={(node, page) => handleSelectFileNode(node, page)}
          onClose={() => setWorkspaceOpen(false)}
        />
      )}

      <QuickSearchModal
        key={vaultPath ?? "no-vault"}
        isOpen={isSearchOpen}
        initialQuery={quickSearchQuery}
        onClose={() => setIsSearchOpen(false)}
        rootNodes={!loading && scanResult?.root_path === vaultPath ? scanResult.root_nodes : []}
        vaultRoot={vaultPath || ""}
        vaultStatus={!vaultPath ? "unselected" : loading ? "loading" : scanResult?.root_path === vaultPath ? "ready" : "unavailable"}
        onSelectResult={(item) => {
          setIsSearchOpen(false);
          if (item.node.node_type !== "Folder") {
            handleSelectFileNode(item.node, item.targetPage, item.searchQuery, item.matchIndex);
          } else {
            setWorkspaceOpen(false);
            setActiveNode(null);
            setActiveViewMode("bookshelf");
            setSearchFolderTarget({ path: item.node.relative_path });
          }
        }}
        onSelectStudyHit={(hit: StudyHit, query) => {
          setIsSearchOpen(false);
          if (hit.source_type === "note" && hit.module) {
            const find = (nodes: VaultNode[]): VaultNode | undefined => {
              for (const node of nodes) {
                if (node.relative_path.replace(/\\/g, "/") === hit.module && node.node_type !== "Folder") return node;
                const child = find(node.children);
                if (child) return child;
              }
              return undefined;
            };
            const node = find(scanResult?.root_nodes || []);
            if (node) {
              setWorkspaceOpen(false);
              setActiveViewMode("bookshelf");
              setNoteSearchTarget({ offset: hit.offset ?? 0, query });
              setActiveNode(node);
              setReaderVersion((value) => value + 1);
            } else {
              if (hit.note_id) setUnlinkedSearchTarget({ id: hit.note_id, query, offset: hit.offset ?? 0 });
              setUnlinkedNotesOpen(true);
            }
          } else if (hit.deck_id && hit.card_id) {
            setActiveNode(null);
            setWorkspaceOpen(false);
            setCardSearchTarget({ deckId: hit.deck_id, cardId: hit.card_id });
            setActiveViewMode("flashcards");
          }
        }}
      />


      <ConfirmDeleteModal
        isOpen={!!pendingDelete}
        itemName={pendingDelete?.name || ""}
        isFolder={pendingDelete?.isFolder || false}
        onConfirm={handleConfirmDelete}
        onCancel={() => setPendingDelete(null)}
      />

      <RenameModal
        isOpen={!!pendingRename}
        isFolder={pendingRename?.isFolder || false}
        currentName={pendingRename?.currentName || ""}
        onConfirm={handleConfirmRename}
        onCancel={() => setPendingRename(null)}
      />

      {undoStash && (
        <UndoToast
          itemName={undoStash.name}
          onUndo={handleUndoDelete}
          onDismiss={handleDismissUndoToast}
        />
      )}

      {!hasEntered && (
        <LandingPad
          onEnter={() => setHasEntered(true)}
          vaultPath={vaultPath}
          vaultUnavailable={vaultScanFailed}
          courseCount={vaultStats.courses}
          fileCount={vaultStats.files}
          onOpenVaultManager={() => setIsVaultManagerOpen(true)}
          onOpenSettings={() => setIsSettingsOpen(true)}
        />
      )}

      <header className={`app-header ${isSidebarHidden ? "with-clock" : ""}`}>
        <div className="header-left-group">
          <button
            type="button"
            className="header-title-btn"
            onClick={() => setHasEntered(false)}
            title="Syllex — Return to Landing Pad"
            aria-label="Syllex — Return to Landing Pad"
          >
            <SyllexLogo />
          </button>
        </div>


        {isSidebarHidden && <HeaderClock />}

        <div className="header-actions-group">
          <div className="vault-actions">
            <div className="plus-menu-wrapper" ref={plusMenuRef}>
              <button
                type="button"
                onClick={() => setIsPlusMenuOpen((prev) => !prev)}
                className="icon-btn primary-icon-btn"
                title={isPlusMenuOpen ? undefined : "Create vault, new folder, or add module"}
                aria-label="Create vault, new folder, or add module"
                aria-haspopup="true"
                aria-expanded={isPlusMenuOpen}
              >
                <PlusIcon size={16} />
              </button>
              {isPlusMenuOpen && (
                <div className="plus-dropdown">
                  <button
                    type="button"
                    onClick={() => {
                      setIsPlusMenuOpen(false);
                      setIsVaultManagerOpen(true);
                    }}
                  >
                    <PlusIcon size={14} /> Create / Manage Vaults
                  </button>
                  {vaultPath && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setIsPlusMenuOpen(false);
                          handleCreateFolder();
                        }}
                      >
                        <FolderIcon size={14} /> New Folder
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsPlusMenuOpen(false);
                          handleAddModule();
                        }}
                      >
                        <FileIcon size={14} /> Add Module
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {vaultPath && (
              <button
                type="button"
                onClick={() => scanVault(vaultPath)}
                className="icon-btn secondary-icon-btn"
                title="Refresh Vault Files"
                aria-label="Refresh Vault Files"
              >
                <RefreshIcon size={16} />
              </button>
            )}

            {vaultPath && scanResult && (
              <button
                type="button"
                className="icon-btn secondary-icon-btn"
                title="Unlinked Notes"
                aria-label="Unlinked Notes"
                onClick={() => setUnlinkedNotesOpen(true)}
              >
                <NoteIcon size={16} />
              </button>
            )}

            {vaultPath && (
              <button
                type="button"
                onClick={() => setIsVaultManagerOpen(true)}
                className="icon-btn secondary-icon-btn"
                title="Switch / Manage Vaults"
                aria-label="Switch / Manage Vaults"
              >
                <SwitchIcon size={16} />
              </button>
            )}

            {vaultPath && (
              <button
                type="button"
                onClick={handleClearVault}
                className="icon-btn secondary-icon-btn"
                title="Close Vault"
                aria-label="Close Vault"
              >
                <CloseIcon size={16} />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setIsSettingsOpen(true)}
            className="icon-btn secondary-icon-btn"
            title="Open Settings"
            aria-label="Open Settings"
          >
            <SettingsIcon size={18} />
          </button>
        </div>
      </header>

      {(scanResult || isSidebarHidden) && (
        <nav className="app-subheader" aria-label={scanResult ? "Study views" : "Sidebar controls"}>
          {isSidebarHidden && (
            <button
              type="button"
              className="app-subheader-sidebar-toggle no-hover-highlight"
              onClick={() => setIsSidebarHidden(false)}
              title="Show Sidebar"
              aria-label="Show Sidebar"
            >
              <SidebarToggleIcon size={16} />
            </button>
          )}
          {scanResult && <>
          <button
            type="button"
            className={`app-subheader-tab ${workspaceOpen ? "active" : ""}`}
            aria-current={workspaceOpen ? "page" : undefined}
            onClick={() => setWorkspaceOpen(true)}
          >
            <ShelfIcon size={15} />
            <span>Workspace{workspaceState.layout ? ` (${Object.keys(workspaceState.panes).length})` : ""}</span>
          </button>
          <button
            type="button"
            className={`app-subheader-tab ${!workspaceOpen && activeViewMode === "flashcards" ? "active" : ""}`}
            aria-current={!workspaceOpen && activeViewMode === "flashcards" ? "page" : undefined}
            onClick={() => { setWorkspaceOpen(false); setActiveNode(null); setActiveViewMode("flashcards"); }}
          >
            <BookIcon size={15} />
            <span>Flashcards</span>
          </button>
          <form
            className="app-subheader-search"
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              setIsSearchOpen(true);
            }}
          >
            <input
              type="search"
              aria-label="Search vault and study materials"
              placeholder="Search…"
              value={quickSearchQuery}
              onChange={(event) => setQuickSearchQuery(event.target.value)}
              autoComplete="off"
            />
            <button type="submit" title="Search (Ctrl+K)" aria-label="Search">
              <SearchIcon size={15} />
            </button>
          </form>
          </>}
        </nav>
      )}

      <div
        ref={workspaceRef}
        className="app-workspace"
        style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties}
      >
        {!isSidebarHidden && (
          <>
            <aside className="app-sidebar is-opening">
              <div className="sidebar-header">
                <SidebarAcademicWidget onToggleSidebar={() => setIsSidebarHidden(true)} />
              </div>
              <div className="sidebar-content">
                <SidebarCountersWidget />
                <SidebarTodoList />
              </div>
            </aside>
            <div
              role="separator"
              tabIndex={0}
              className="sidebar-resize-handle"
              aria-orientation="vertical"
              aria-label="Resize sidebar"
              aria-valuemin={MIN_SIDEBAR_WIDTH}
              aria-valuemax={MAX_SIDEBAR_WIDTH}
              aria-valuenow={sidebarWidth}
              title="Drag to resize sidebar (double-click to reset)"
              onPointerDown={handleSidebarResizePointerDown}
              onPointerMove={handleSidebarResizePointerMove}
              onPointerUp={finishSidebarResize}
              onPointerCancel={finishSidebarResize}
              onDoubleClick={() => commitSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
              onKeyDown={handleSidebarResizeKeyDown}
            />
          </>
        )}

        <main
          ref={mainContentRef}
          className={`app-main-content ${isSidebarHidden ? "sidebar-collapsed" : ""}`}
        >
          {changedFile && <div className="scan-warning file-changed-notice" role="status"><p>File changed outside Syllex: {changedFile}. The open reader stays as it is until you reload.</p><button type="button" onClick={() => { setReaderVersion((value) => value + 1); setChangedFile(null); if (vaultPath) void scanVault(vaultPath); }}>Reload file</button><button type="button" onClick={() => setChangedFile(null)}>Dismiss</button></div>}

          {!vaultPath && !loading && (
            <>
              <DashboardHeader settings={settings} />
              <div className="empty-state no-vault-empty-state">
                <h2>No Vault Selected</h2>
                <p>Create a new vault or select an existing local course folder to get started.</p>
                <button type="button" onClick={() => setIsVaultManagerOpen(true)} className="primary-btn large">
                  Open Vault Manager
                </button>
              </div>
            </>
          )}

          {vaultPath && vaultScanFailed && !loading && (
            <div className="empty-state" role="status">
              <h2>Vault Unavailable</h2>
              <p>The saved course folder could not be opened. Choose its new location or select another vault.</p>
              <button type="button" onClick={() => setIsVaultManagerOpen(true)} className="primary-btn large">
                Open Vault Manager
              </button>
            </div>
          )}

          {loading && (
            <div className="loading-state" role="status" aria-live="polite">
              <span className="loading-spinner" aria-hidden="true" />
              <p>Scanning vault directory tree…</p>
            </div>
          )}

          {scanResult && !loading && (
            <div className="vault-view">
              {scanResult.warnings.length > 0 && (
                <div className="scan-warning" role="status">
                  <p><strong>Vault warnings:</strong> {scanResult.warnings.slice(0, 3).join("; ")}{scanResult.warnings.length > 3 ? `; and ${scanResult.warnings.length - 3} more` : ""}</p>
                </div>
              )}
              <DashboardHeader settings={settings} />

              <div className="view-mode-toolbar-blueprint">
                <span className="tree-card-vault-path" title={scanResult.root_path}>
                  <span className="path-icon">
                    <FolderIcon size={14} />
                  </span>
                  <span className="path-text">{scanResult.root_path}</span>
                </span>

                <div className="view-toggle-button-group">
                  <button
                    type="button"
                    className={`toggle-mode-btn ${activeViewMode === "bookshelf" ? "active" : ""}`}
                    aria-pressed={activeViewMode === "bookshelf"}
                    onClick={() => setActiveViewMode("bookshelf")}
                    title="Bookshelf View"
                  >
                    <ShelfIcon size={14} /> Bookshelves
                  </button>
                  <button
                    type="button"
                    className={`toggle-mode-btn ${activeViewMode === "tree" ? "active" : ""}`}
                    aria-pressed={activeViewMode === "tree"}
                    onClick={() => setActiveViewMode("tree")}
                    title="Tree Explorer View"
                  >
                    <TreeListIcon size={14} /> Explorer Tree
                  </button>
                </div>
              </div>

              {activeViewMode === "flashcards" && vaultPath && <FlashcardsView vaultRoot={vaultPath} nodes={scanResult.root_nodes} searchTarget={cardSearchTarget} />}

              {activeViewMode !== "flashcards" && scanResult.hidden_items.length > 0 && (
                <div className="hidden-items-panel">
                  <button type="button" className="secondary-btn" onClick={() => setShowHiddenItems((shown) => !shown)}
                    aria-expanded={showHiddenItems}>
                    {showHiddenItems ? "Hide list" : "Manage hidden items"} ({scanResult.hidden_items.length})
                  </button>
                  {showHiddenItems && (
                    <ul>
                      {scanResult.hidden_items.map((item) => (
                        <li key={item.relative_path}>
                          <span>{item.is_folder ? "Folder" : "Module"}: {item.name} <small>({item.relative_path})</small></span>
                          <button type="button" className="secondary-btn"
                            onClick={() => { void handleRestoreHidden(item.relative_path); }}>
                            Restore
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {activeViewMode === "flashcards" ? null : scanResult.root_nodes.length === 0 ? (
                <div className="empty-state">
                  <p>{scanResult.hidden_items.length > 0 ? "No visible files or folders. Restore a hidden item above or add a module." : "No files or folders found in this vault."}</p>
                  <button type="button" onClick={() => handleAddModule()} className="primary-btn">
                    Add First Module
                  </button>
                </div>
              ) : activeViewMode === "bookshelf" ? (
                <BookshelfView
                  nodes={scanResult.root_nodes}
                  revealFolder={searchFolderTarget}
                  vaultRoot={vaultPath || ""}
                  onSelectFile={handleSelectFileNode}
                  onAddToWorkspace={handleAddToWorkspace}
                  onAddFile={handleAddModule}
                  onRemoveItem={handleRemoveItem}
                  onRenameItem={handleRenameItem}
                />
              ) : (
                <div className="tree-explorer-card">
                  <div className="tree-card-body">
                    <FileTree
                      nodes={scanResult.root_nodes}
                      activePath={activeNode?.relative_path}
                      onSelectFile={handleSelectFileNode}
                      onAddToWorkspace={handleAddToWorkspace}
                      onAddFile={handleAddModule}
                      onRemoveItem={handleRemoveItem}
                      onRenameItem={handleRenameItem}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

function HeaderClock() {
  const [currentTime, setCurrentTime] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(new Date()), 5000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="header-clock-pill" title="Current Time">
      <ClockIcon size={15} />
      <span className="header-clock-digits">
        {currentTime.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
      </span>
    </div>
  );
}

export default App;
