import { useEffect, useRef } from "react";
import {
  EventBus,
  PDFLinkService,
  PDFSinglePageViewer,
  PDFViewer,
} from "pdfjs-dist/web/pdf_viewer.mjs";
import "pdfjs-dist/web/pdf_viewer.css";
import { pdfjsLib } from "../utils/pdfInit";
import type { Highlight, HighlightColor, HighlightFocus, HighlightRect } from "../types/highlight";
import type { DocumentViewMode } from "./PdfViewer";
import { mapTextHit } from "../utils/pdfHitMapping";

interface PdfJsViewerProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  currentPage: number;
  zoom: number;
  isFitWidth?: boolean;
  isFitHeight?: boolean;
  continuous: boolean;
  viewMode: DocumentViewMode;
  onPageChange: (pageNumber: number) => void;
  highlights: Highlight[];
  highlightEnabled: boolean;
  erasingHighlights: boolean;
  highlightColor: HighlightColor;
  onCreateHighlight: (pageNumber: number, rects: HighlightRect[]) => void;
  onEraseHighlight: (id: string) => void;
  focusHighlight: HighlightFocus | null;
  searchHit?: { pageNum: number; matchIndex: number; text: string } | null;
  sidebarVisible: boolean;
  sidebarWidth: number;
  sidebarDock: "left" | "right";
  readingRulerEnabled?: boolean;
  readingRulerDragMode?: boolean;
  readingRulerHeight?: number;
  readingRulerColor?: string;
  readingRulerOpacity?: number;
  onScaleChange?: (scale: number) => void;
}

interface PageChangingEvent {
  pageNumber: number;
}

const TEXT_HIT_TOLERANCE_PX = 1;

function clippedRect(rect: DOMRect | HighlightRect, page: DOMRect): HighlightRect | null {
  const left = Math.max(page.left, "left" in rect ? rect.left : page.left + rect.x * page.width);
  const top = Math.max(page.top, "top" in rect ? rect.top : page.top + rect.y * page.height);
  const right = Math.min(page.right, "right" in rect ? rect.right : left + rect.width);
  const bottom = Math.min(page.bottom, "bottom" in rect ? rect.bottom : top + rect.height);
  if (right - left < 2 || bottom - top < 2) return null;
  return {
    x: (left - page.left) / page.width,
    y: (top - page.top) / page.height,
    width: (right - left) / page.width,
    height: (bottom - top) / page.height,
  };
}

function startsOnTextGlyph(target: Element, x: number, y: number): boolean {
  const textLayer = target.closest(".textLayer");
  if (!textLayer) return false;
  const caretRange = document.caretRangeFromPoint?.(x, y);
  const caretPosition = caretRange ? null : document.caretPositionFromPoint?.(x, y);
  const node = caretRange?.startContainer ?? caretPosition?.offsetNode;
  const offset = caretRange?.startOffset ?? caretPosition?.offset;
  if (!(node instanceof Text) || offset === undefined || !textLayer.contains(node)
    || node.parentElement?.closest('[role="img"]')) return false;

  const range = document.createRange();
  for (const index of [offset - 1, offset]) {
    if (index < 0 || index >= node.length || /\s/.test(node.data[index])) continue;
    range.setStart(node, index);
    range.setEnd(node, index + 1);
    for (const rect of range.getClientRects()) {
      if (x >= rect.left - TEXT_HIT_TOLERANCE_PX && x <= rect.right + TEXT_HIT_TOLERANCE_PX
        && y >= rect.top - TEXT_HIT_TOLERANCE_PX && y <= rect.bottom + TEXT_HIT_TOLERANCE_PX) {
        return true;
      }
    }
  }
  return false;
}

interface ScaleChangingEvent {
  scale: number;
  presetValue?: string;
}

/**
 * Thin React adapter around PDF.js's maintained viewer implementation.
 * PDF.js owns its rendering queue, page-view cache, cancellation, and DOM.
 */
export function PdfJsViewer({
  pdfDoc,
  currentPage,
  zoom,
  isFitWidth = false,
  isFitHeight = false,
  continuous,
  viewMode,
  onPageChange,
  highlights,
  highlightEnabled,
  erasingHighlights,
  highlightColor,
  onCreateHighlight,
  onEraseHighlight,
  focusHighlight,
  searchHit,
  sidebarVisible,
  sidebarWidth,
  sidebarDock,
  readingRulerEnabled = false,
  readingRulerDragMode = false,
  readingRulerHeight = 48,
  readingRulerColor = "#ffc444",
  readingRulerOpacity = 33,
  onScaleChange,
}: PdfJsViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rulerRef = useRef<HTMLDivElement | null>(null);
  const rulerYRef = useRef<number>(200);
  const rulerDragRef = useRef<{ pointerId: number; offset: number; shellTop: number; shellHeight: number } | null>(null);
  const viewerElementRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<PDFViewer | null>(null);
  const currentPageRef = useRef(currentPage);
  const zoomRef = useRef(zoom);
  const isFitWidthRef = useRef(isFitWidth);
  const isFitHeightRef = useRef(isFitHeight);
  const onPageChangeRef = useRef(onPageChange);
  const highlightsRef = useRef(highlights);
  const createHighlightRef = useRef(onCreateHighlight);
  const eraseHighlightRef = useRef(onEraseHighlight);
  const highlightEnabledRef = useRef(highlightEnabled);
  const erasingHighlightsRef = useRef(erasingHighlights);
  const highlightColorRef = useRef(highlightColor);
  const focusHighlightRef = useRef(focusHighlight);
  const searchHitRef = useRef(searchHit);
  const scrolledSearchHitRef = useRef("");
  const onScaleChangeRef = useRef(onScaleChange);

  currentPageRef.current = currentPage;
  zoomRef.current = zoom;
  isFitWidthRef.current = isFitWidth;
  isFitHeightRef.current = isFitHeight;
  onPageChangeRef.current = onPageChange;
  highlightsRef.current = highlights;
  createHighlightRef.current = onCreateHighlight;
  eraseHighlightRef.current = onEraseHighlight;
  highlightEnabledRef.current = highlightEnabled;
  erasingHighlightsRef.current = erasingHighlights;
  highlightColorRef.current = highlightColor;
  focusHighlightRef.current = focusHighlight;
  searchHitRef.current = searchHit;
  onScaleChangeRef.current = onScaleChange;

  const renderOverlays = () => {
    const element = viewerElementRef.current;
    if (!element) return;
    const highlightsByPage = new Map<number, Highlight[]>();
    for (const highlight of highlightsRef.current) {
      const pageHighlights = highlightsByPage.get(highlight.page_number);
      if (pageHighlights) pageHighlights.push(highlight);
      else highlightsByPage.set(highlight.page_number, [highlight]);
    }
    for (const page of element.querySelectorAll<HTMLElement>(".page[data-page-number]")) {
      let layer = page.querySelector<HTMLElement>(".syllex-highlight-layer");
      if (!layer) {
        layer = document.createElement("div");
        layer.className = "syllex-highlight-layer";
        page.appendChild(layer);
      }
      const pageNumber = Number(page.dataset.pageNumber);
      const fragments = (highlightsByPage.get(pageNumber) ?? [])
        .flatMap((item) => item.rects.map((rect) => {
          const mark = document.createElement("span");
          mark.className = `syllex-highlight color-${item.color}${focusHighlightRef.current?.id === item.id ? " focused" : ""}`;
          mark.dataset.highlightId = item.id;
          mark.style.left = `${rect.x * 100}%`;
          mark.style.top = `${rect.y * 100}%`;
          mark.style.width = `${rect.width * 100}%`;
          mark.style.height = `${rect.height * 100}%`;
          return mark;
        }));
      layer.replaceChildren(...fragments);
    }
  };

  const renderSearchHit = () => {
    const viewerElement = viewerElementRef.current;
    viewerElement?.querySelectorAll(".syllex-search-hit-layer").forEach((layer) => layer.remove());
    const hit = searchHitRef.current;
    if (!viewerElement || !hit) { scrolledSearchHitRef.current = ""; return false; }
    const page = viewerElement.querySelector<HTMLElement>(`.page[data-page-number="${hit.pageNum}"]`);
    const textLayer = page?.querySelector<HTMLElement>(".textLayer");
    if (!page || !textLayer) return false;
    const spans = [...textLayer.querySelectorAll<HTMLElement>(":scope > span")].filter((span) => !span.closest('[role="img"]'));
    const segments = mapTextHit(spans.map((span) => span.textContent ?? ""), hit.matchIndex, hit.text.length);
    if (!segments.length) return false;
    const first = spans[segments[0].item]?.firstChild;
    const lastSegment = segments[segments.length - 1];
    const last = spans[lastSegment.item]?.firstChild;
    if (!(first instanceof Text) || !(last instanceof Text)) return false;
    const range = document.createRange();
    range.setStart(first, Math.min(segments[0].start, first.length));
    range.setEnd(last, Math.min(lastSegment.end, last.length));
    if (range.toString().replace(/\s+/g, "").toLocaleLowerCase() !== hit.text.replace(/\s+/g, "").toLocaleLowerCase()) return false;
    const pageRect = page.getBoundingClientRect();
    const layer = document.createElement("div");
    layer.className = "syllex-search-hit-layer";
    for (const rect of range.getClientRects()) {
      const clipped = clippedRect(rect, pageRect);
      if (!clipped) continue;
      const mark = document.createElement("span");
      mark.className = "syllex-search-hit";
      mark.style.left = `${clipped.x * 100}%`;
      mark.style.top = `${clipped.y * 100}%`;
      mark.style.width = `${clipped.width * 100}%`;
      mark.style.height = `${clipped.height * 100}%`;
      layer.appendChild(mark);
    }
    if (!layer.childElementCount) return false;
    page.appendChild(layer);
    const hitKey = `${hit.pageNum}:${hit.matchIndex}:${hit.text}`;
    if (scrolledSearchHitRef.current !== hitKey) {
      layer.firstElementChild?.scrollIntoView({ block: "center", inline: "nearest" });
      scrolledSearchHitRef.current = hitKey;
    }
    return true;
  };

  useEffect(() => {
    renderOverlays();
  }, [highlights, focusHighlight]);

  useEffect(() => {
    const container = containerRef.current;
    const viewerElement = viewerElementRef.current;
    if (!container || !viewerElement) return;

    const eventBus = new EventBus();
    const linkService = new PDFLinkService({ eventBus });
    const Viewer = continuous ? PDFViewer : PDFSinglePageViewer;
    const viewer = new Viewer({
      container,
      viewer: viewerElement,
      eventBus,
      linkService,
      removePageBorders: true,
      maxCanvasPixels: 32 * 1024 * 1024,
      enableDetailCanvas: true,
    });

    viewerRef.current = viewer;
    linkService.setViewer(viewer);

    const handlePagesInit = () => {
      if (isFitHeightRef.current) {
        viewer.currentScaleValue = "page-height";
      } else if (isFitWidthRef.current) {
        viewer.currentScaleValue = "page-width";
      } else {
        viewer.currentScale = zoomRef.current;
      }
      viewer.currentPageNumber = Math.min(
        Math.max(currentPageRef.current, 1),
        pdfDoc.numPages,
      );
    };
    const handlePageChanging = ({ pageNumber }: PageChangingEvent) => {
      onPageChangeRef.current(pageNumber);
      requestAnimationFrame(renderOverlays);
    };
    const handlePageRendered = () => { renderOverlays(); renderSearchHit(); };
    const handleTextLayerRendered = () => { renderSearchHit(); };
    const observer = new MutationObserver((records) => {
      if (records.some((record) =>
        [...record.addedNodes].some((node) => node instanceof Element && (node.matches(".page") || !!node.querySelector(".page")))
        || [...record.removedNodes].some((node) => node instanceof Element && (node.matches(".page, .syllex-highlight-layer") || !!node.querySelector(".page")))
      )) renderOverlays();
    });
    observer.observe(viewerElement, { childList: true, subtree: true });

    const handleScaleChanging = ({ scale }: ScaleChangingEvent) => {
      if (typeof scale === "number" && !isNaN(scale) && scale > 0) {
        onScaleChangeRef.current?.(scale);
      }
    };

    eventBus.on("pagesinit", handlePagesInit);
    eventBus.on("pagechanging", handlePageChanging);
    eventBus.on("pagerendered", handlePageRendered);
    eventBus.on("textlayerrendered", handleTextLayerRendered);
    eventBus.on("scalechanging", handleScaleChanging);
    viewer.setDocument(pdfDoc);
    linkService.setDocument(pdfDoc);

    let resizeTimer: number | null = null;
    const resizeObserver = new ResizeObserver(() => {
      if ((isFitWidthRef.current || isFitHeightRef.current) && viewerRef.current?.pdfDocument) {
        if (resizeTimer) cancelAnimationFrame(resizeTimer);
        resizeTimer = requestAnimationFrame(() => {
          if (viewerRef.current?.pdfDocument && (isFitWidthRef.current || isFitHeightRef.current)) {
            viewerRef.current.currentScaleValue = isFitHeightRef.current ? "page-height" : "page-width";
          }
        });
      }
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      if (resizeTimer) cancelAnimationFrame(resizeTimer);
      eventBus.off("pagesinit", handlePagesInit);
      eventBus.off("pagechanging", handlePageChanging);
      eventBus.off("pagerendered", handlePageRendered);
      eventBus.off("textlayerrendered", handleTextLayerRendered);
      observer.disconnect();
      eventBus.off("scalechanging", handleScaleChanging);
      viewer.cleanup();
      viewer.setDocument(null as unknown as pdfjsLib.PDFDocumentProxy);
      linkService.setDocument(null);
      viewerElement.replaceChildren();
      if (viewerRef.current === viewer) viewerRef.current = null;
    };
  }, [continuous, pdfDoc]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer?.pdfDocument) return;
    if (!searchHit) {
      renderSearchHit();
      return;
    }
    viewer.currentPageNumber = searchHit.pageNum;
    viewer.scrollPageIntoView({ pageNumber: searchHit.pageNum });
    let frame = 0;
    let attempts = 0;
    const focus = () => {
      if (!renderSearchHit() && ++attempts < 90) frame = requestAnimationFrame(focus);
    };
    frame = requestAnimationFrame(focus);
    return () => cancelAnimationFrame(frame);
  }, [searchHit?.pageNum, searchHit?.matchIndex, searchHit?.text, continuous, pdfDoc]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer?.pdfDocument) return;

    if (isFitHeight) {
      if (viewer.currentScaleValue !== "page-height") {
        viewer.currentScaleValue = "page-height";
      }
    } else if (isFitWidth) {
      if (viewer.currentScaleValue !== "page-width") {
        viewer.currentScaleValue = "page-width";
      }
    } else {
      if (viewer.currentScaleValue === "page-width" || viewer.currentScaleValue === "page-height" || viewer.currentScale !== zoom) {
        viewer.currentScale = zoom;
      }
    }
  }, [zoom, isFitWidth, isFitHeight]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (
      viewer?.pdfDocument &&
      currentPage >= 1 &&
      currentPage <= pdfDoc.numPages &&
      viewer.currentPageNumber !== currentPage
    ) {
      viewer.currentPageNumber = currentPage;
    }
  }, [currentPage, pdfDoc.numPages]);

  useEffect(() => {
    if (!focusHighlight) return;
    const viewer = viewerRef.current;
    if (!viewer?.pdfDocument) return;
    viewer.currentPageNumber = focusHighlight.pageNumber;
    viewer.scrollPageIntoView({ pageNumber: focusHighlight.pageNumber });
    let frame = 0;
    let attempts = 0;
    const focus = () => {
      renderOverlays();
      const target = [...(viewerElementRef.current?.querySelectorAll<HTMLElement>(".syllex-highlight") || [])]
        .find((element) => element.dataset.highlightId === focusHighlight.id);
      if (target) {
        const prefersReducedMotion = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        target.scrollIntoView({ block: "center", inline: "nearest", behavior: prefersReducedMotion ? "auto" : "smooth" });
      } else if (++attempts < 60) {
        frame = requestAnimationFrame(focus);
      }
    };
    frame = requestAnimationFrame(focus);
    return () => cancelAnimationFrame(frame);
  }, [focusHighlight]);

  useEffect(() => {
    const element = viewerElementRef.current;
    if (!element) return;
    let drag: { page: HTMLElement; pageNumber: number; startX: number; startY: number; pointerId: number; textStart: boolean } | null = null;
    let draft: HTMLElement | null = null;

    const onDown = (event: PointerEvent) => {
      if (!highlightEnabledRef.current || event.button !== 0 || !(event.target instanceof Element)) return;
      const page = event.target.closest<HTMLElement>(".page[data-page-number]");
      if (!page || !element.contains(page)) return;
      if (erasingHighlightsRef.current) {
        event.preventDefault();
        event.stopPropagation();
        const pageRect = page.getBoundingClientRect();
        const x = (event.clientX - pageRect.left) / pageRect.width;
        const y = (event.clientY - pageRect.top) / pageRect.height;
        const highlight = [...highlightsRef.current].reverse().find((item) =>
          item.page_number === Number(page.dataset.pageNumber) && item.rects.some((rect) =>
            x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height));
        if (highlight) eraseHighlightRef.current(highlight.id);
        return;
      }
      const selection = window.getSelection();
      selection?.removeAllRanges();
      drag = { page, pageNumber: Number(page.dataset.pageNumber), startX: event.clientX, startY: event.clientY,
        pointerId: event.pointerId, textStart: startsOnTextGlyph(event.target, event.clientX, event.clientY) };
      if (!drag.textStart) event.preventDefault();
    };
    const onMove = (event: PointerEvent) => {
      if (!drag || drag.pointerId !== event.pointerId || drag.textStart) return;
      const pageRect = drag.page.getBoundingClientRect();
      const box = clippedRect(new DOMRect(Math.min(drag.startX, event.clientX), Math.min(drag.startY, event.clientY),
        Math.abs(event.clientX - drag.startX), Math.abs(event.clientY - drag.startY)), pageRect);
      if (!draft) {
        draft = document.createElement("span");
        draft.className = `syllex-highlight-draft color-${highlightColorRef.current}`;
        drag.page.querySelector(".syllex-highlight-layer")?.appendChild(draft);
      }
      if (draft && box) {
        draft.style.left = `${box.x * 100}%`;
        draft.style.top = `${box.y * 100}%`;
        draft.style.width = `${box.width * 100}%`;
        draft.style.height = `${box.height * 100}%`;
      }
    };
    const onUp = (event: PointerEvent) => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      const { page, pageNumber, startX, startY, textStart } = drag;
      drag = null;
      draft?.remove();
      draft = null;
      const pageRect = page.getBoundingClientRect();
      const selection = window.getSelection();
      let rects: HighlightRect[] = [];
      if (textStart && selection && !selection.isCollapsed && selection.rangeCount > 0 && page.contains(selection.anchorNode)) {
        rects = [...selection.getRangeAt(0).getClientRects()]
          .map((rect) => clippedRect(rect, pageRect))
          .filter((rect): rect is HighlightRect => rect !== null)
          .slice(0, 128);
      }
      if (rects.length === 0) {
        const box = clippedRect(new DOMRect(Math.min(startX, event.clientX), Math.min(startY, event.clientY),
          Math.abs(event.clientX - startX), Math.abs(event.clientY - startY)), pageRect);
        if (box) rects = [box];
      }
      selection?.removeAllRanges();
      if (rects.length) createHighlightRef.current(pageNumber, rects);
    };
    const onCancel = () => { drag = null; draft?.remove(); draft = null; };
    const onClick = (event: MouseEvent) => {
      if (highlightEnabledRef.current && event.target instanceof Element && event.target.closest(".page")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    element.addEventListener("pointerdown", onDown, true);
    element.addEventListener("click", onClick, true);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      element.removeEventListener("pointerdown", onDown, true);
      element.removeEventListener("click", onClick, true);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      onCancel();
    };
  }, []);

  const setRulerY = (nextY: number, shellHeight?: number) => {
    const ruler = rulerRef.current;
    if (!ruler) return;
    const height = shellHeight ?? ruler.parentElement?.clientHeight ?? 0;
    const minY = 14;
    const maxY = Math.max(minY, height - 14);
    const clamped = Math.max(minY, Math.min(maxY, nextY));
    rulerYRef.current = clamped;
    ruler.style.transform = `translate3d(0, ${clamped}px, 0)`;
  };

  useEffect(() => {
    if (!readingRulerEnabled) return;
    const ruler = rulerRef.current;
    const shell = ruler?.parentElement;
    if (!ruler || !shell) return;
    setRulerY(Math.round(shell.clientHeight * 0.45), shell.clientHeight);
  }, [readingRulerEnabled]);

  return (
    <div className={`pdfjs-viewer-shell mode-${viewMode} ${highlightEnabled ? (erasingHighlights ? "highlight-eraser-active" : "highlight-tool-active") : ""}`}
      style={sidebarVisible ? { [sidebarDock]: `${sidebarWidth}px` } : undefined}>
      <div ref={containerRef} className="pdfjs-viewer-container"
        onPointerMove={readingRulerEnabled && !readingRulerDragMode ? (event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          setRulerY(event.clientY - rect.top, rect.height);
        } : undefined}>
        <div ref={viewerElementRef} className="pdfViewer" />
      </div>
      {readingRulerEnabled && <div ref={rulerRef} className="pdf-reading-ruler"
        style={{ height: readingRulerHeight, backgroundColor: `${readingRulerColor}${Math.round(readingRulerOpacity * 255 / 100).toString(16).padStart(2, "0")}`, borderTopColor: readingRulerColor, transform: `translate3d(0, ${rulerYRef.current}px, 0)` }}>
        {readingRulerDragMode && <button type="button" className="pdf-reading-ruler-handle"
          aria-label="Move reading ruler. Drag or use arrow keys (Shift for larger steps)"
          title="Drag to move ruler (Arrow keys / Shift+Arrow)"
          onPointerDown={(event) => {
            const ruler = rulerRef.current;
            const shell = ruler?.parentElement;
            if (!ruler || !shell) return;
            event.preventDefault();
            const shellRect = shell.getBoundingClientRect();
            const rulerRect = ruler.getBoundingClientRect();
            rulerDragRef.current = {
              pointerId: event.pointerId,
              offset: event.clientY - rulerRect.top,
              shellTop: shellRect.top,
              shellHeight: shellRect.height,
            };
            try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* ignore */ }
          }}
          onPointerMove={(event) => {
            const drag = rulerDragRef.current;
            if (!drag || drag.pointerId !== event.pointerId) return;
            setRulerY(event.clientY - drag.shellTop - drag.offset, drag.shellHeight);
          }}
          onPointerUp={(event) => {
            if (rulerDragRef.current?.pointerId === event.pointerId) {
              try {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
              } catch { /* ignore */ }
              rulerDragRef.current = null;
            }
          }}
          onPointerCancel={(event) => {
            if (rulerDragRef.current?.pointerId === event.pointerId) {
              try {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
              } catch { /* ignore */ }
              rulerDragRef.current = null;
            }
          }}
          onKeyDown={(event) => {
            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
            event.preventDefault();
            const step = event.shiftKey ? 32 : 8;
            setRulerY(rulerYRef.current + (event.key === "ArrowUp" ? -step : step));
          }}>↕</button>}
      </div>}
    </div>
  );
}
