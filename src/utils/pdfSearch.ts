import { pdfjsLib, getPdfDocumentParams } from "./pdfInit";
import { invoke } from "@tauri-apps/api/core";
import { VaultNode } from "../types/vault";

export interface PdfPageText {
  pageNum: number;
  text: string;
}

export interface PdfSearchMatch {
  pageNum: number;
  matchIndex: number;
  snippet: string;
}

export interface MultiPdfSearchResult {
  node: VaultNode;
  parentPath: string;
  pageNum: number;
  matchIndex: number;
  snippet: string;
  matchCount: number;
}

// Disposable device-local index, bounded by retained UTF-16 text size.
interface IndexedDocument { revision: string; pages: PdfPageText[]; chars: number }
const pdfTextCache = new Map<string, IndexedDocument>();
const MAX_CACHED_TEXT_CHARS = 4_000_000;
let cachedChars = 0;
let indexGeneration = 0;
const PDF_SEARCH_CONCURRENCY = 3;

export function documentRevision(node: VaultNode): string {
  return `${node.size_bytes ?? "unknown"}:${node.modified_ms ?? "unknown"}`;
}

export function invalidatePdfIndex(vaultRoot?: string, paths?: string[]): void {
  indexGeneration++;
  for (const [key, entry] of pdfTextCache) {
    if (vaultRoot && !key.startsWith(`${vaultRoot}\0`)) continue;
    if (paths && !paths.some((path) => key === `${vaultRoot}\0${path.replace(/\\/g, "/")}`)) continue;
    cachedChars -= entry.chars;
    pdfTextCache.delete(key);
  }
}

export function reconcilePdfIndex(vaultRoot: string, nodes: VaultNode[]): void {
  indexGeneration++;
  const revisions = new Map<string, string>();
  const visit = (items: VaultNode[]) => {
    for (const node of items) {
      if (node.node_type === "Folder") visit(node.children);
      else if (node.node_type.File !== "Md") revisions.set(`${vaultRoot}\0${node.relative_path.replace(/\\/g, "/")}`, documentRevision(node));
    }
  };
  visit(nodes);
  for (const [key, entry] of pdfTextCache) {
    if (key.startsWith(`${vaultRoot}\0`) && revisions.get(key) !== entry.revision) {
      cachedChars -= entry.chars;
      pdfTextCache.delete(key);
    }
  }
}

function getCachedPdfText(cacheKey: string, revision: string): PdfPageText[] | undefined {
  const entry = pdfTextCache.get(cacheKey);
  if (!entry) return undefined;
  if (entry.revision !== revision) {
    cachedChars -= entry.chars;
    pdfTextCache.delete(cacheKey);
    return undefined;
  }
  pdfTextCache.delete(cacheKey);
  pdfTextCache.set(cacheKey, entry);
  return entry.pages;
}

function cachePdfText(cacheKey: string, revision: string, pages: PdfPageText[]): void {
  const chars = pages.reduce((total, page) => total + page.text.length, 0);
  if (chars > MAX_CACHED_TEXT_CHARS) return;
  const previous = pdfTextCache.get(cacheKey);
  if (previous) cachedChars -= previous.chars;
  pdfTextCache.delete(cacheKey);
  while (cachedChars + chars > MAX_CACHED_TEXT_CHARS && pdfTextCache.size) {
    const oldestKey = pdfTextCache.keys().next().value!;
    cachedChars -= pdfTextCache.get(oldestKey)!.chars;
    pdfTextCache.delete(oldestKey);
  }
  pdfTextCache.set(cacheKey, { revision, pages, chars });
  cachedChars += chars;
}

/**
 * Extract text from all pages of a PDF document
 */
export async function extractPdfText(
  vaultRoot: string,
  node: VaultNode,
  signal?: AbortSignal
): Promise<PdfPageText[]> {
  const relativePath = node.relative_path;
  const cacheKey = `${vaultRoot}\0${relativePath.replace(/\\/g, "/")}`;
  const revision = documentRevision(node);
  const cachedPages = getCachedPdfText(cacheKey, revision);
  if (cachedPages) {
    return cachedPages;
  }
  if (signal?.aborted) return [];
  const generation = indexGeneration;

  const isPpt =
    relativePath.toLowerCase().endsWith(".ppt") ||
    relativePath.toLowerCase().endsWith(".pptx");

  let fileBytes: number[];
  if (isPpt) {
    fileBytes = await invoke<number[]>("convert_ppt_to_pdf", {
      vaultRoot,
      relativePath,
    });
  } else {
    fileBytes = await invoke<number[]>("read_module_bytes", {
      vaultRoot,
      relativePath,
    });
  }
  if (signal?.aborted || generation !== indexGeneration) return [];

  const uint8Array = new Uint8Array(fileBytes);
  const loadingTask = pdfjsLib.getDocument(getPdfDocumentParams(uint8Array));
  try {
    const doc = await loadingTask.promise;
    const pages: PdfPageText[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      if (signal?.aborted || generation !== indexGeneration) return [];
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const text = content.items
        .map((item: any) => ("str" in item ? item.str : ""))
        .join(" ");
      pages.push({ pageNum: i, text });
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }

    if (!signal?.aborted && generation === indexGeneration) cachePdfText(cacheKey, revision, pages);
    return pages;
  } finally {
    try {
      await loadingTask.destroy();
    } catch {
      // Preserve the original document error if PDF.js cleanup also fails.
    }
  }
}

/**
 * Extract text directly from an already loaded PDFDocumentProxy
 */
export async function extractLoadedPdfDocText(
  doc: pdfjsLib.PDFDocumentProxy
): Promise<PdfPageText[]> {
  const pages: PdfPageText[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const text = content.items
      .map((item: any) => ("str" in item ? item.str : ""))
      .join(" ");
    pages.push({ pageNum: i, text });
  }

  return pages;
}

/**
 * Generate a nice contextual snippet around a matched keyword
 */
export function createSnippet(
  fullText: string,
  matchIdx: number,
  matchLength: number,
  contextRadius: number = 45
): string {
  const start = Math.max(0, matchIdx - contextRadius);
  const end = Math.min(fullText.length, matchIdx + matchLength + contextRadius);

  let snippet = fullText.substring(start, end).replace(/\s+/g, " ");
  if (start > 0) snippet = "..." + snippet;
  if (end < fullText.length) snippet = snippet + "...";
  return snippet;
}

/**
 * Search inside a list of page texts for a single document
 */
export function searchInDocPages(
  pages: PdfPageText[],
  query: string
): PdfSearchMatch[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const matches: PdfSearchMatch[] = [];

  for (const page of pages) {
    const lowerText = page.text.toLowerCase();
    let idx = 0;
    while ((idx = lowerText.indexOf(q, idx)) !== -1) {
      const snippet = createSnippet(page.text, idx, q.length);
      matches.push({
        pageNum: page.pageNum,
        matchIndex: idx,
        snippet,
      });
      idx += q.length;
    }
  }

  return matches;
}

/**
 * Search text across multiple PDF documents in the vault
 */
export async function searchVaultPdfs(
  vaultRoot: string,
  pdfNodes: { node: VaultNode; parentPath: string }[],
  query: string,
  maxResults: number = 30,
  signal?: AbortSignal,
  onProgress?: (results: MultiPdfSearchResult[]) => void
): Promise<MultiPdfSearchResult[]> {
  const q = query.trim().toLowerCase();
  if (!q || q.length < 2) return [];

  async function searchDocument(
    item: { node: VaultNode; parentPath: string }
  ): Promise<MultiPdfSearchResult[]> {
    try {
      const pages = await extractPdfText(vaultRoot, item.node, signal);
      if (signal?.aborted) return [];

      return searchInDocPages(pages, q).slice(0, maxResults).map((match) => ({
        node: item.node,
        parentPath: item.parentPath,
        pageNum: match.pageNum,
        matchIndex: match.matchIndex,
        snippet: match.snippet,
        matchCount: 1,
      }));
    } catch {
      // A single unreadable document must not prevent results from other modules.
      return [];
    }
  }

  const results: MultiPdfSearchResult[] = [];
  for (let start = 0; start < pdfNodes.length && results.length < maxResults; start += PDF_SEARCH_CONCURRENCY) {
    if (signal?.aborted) return [];

    const batch = pdfNodes.slice(start, start + PDF_SEARCH_CONCURRENCY);
    const batchResults = await Promise.all(batch.map(searchDocument));
    for (const documentResults of batchResults) {
      results.push(...documentResults);
      if (results.length >= maxResults) break;
    }
    if (!signal?.aborted) onProgress?.(results.slice(0, maxResults));
  }

  return signal?.aborted ? [] : results.slice(0, maxResults);
}
