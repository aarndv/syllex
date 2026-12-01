import type { VaultNode } from "../types/vault";

export interface CatalogItem {
  node: VaultNode;
  parentPath: string;
}

export interface RankedCatalogItem extends CatalogItem {
  matchType: "filename" | "folder" | "type";
  score: number;
}

function normalized(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().trim();
}

function editDistanceWithinTwo(a: string, b: string): number | null {
  if (Math.abs(a.length - b.length) > 2) return null;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let row = 1; row <= a.length; row++) {
    const current = [row];
    let rowMinimum = current[0];
    for (let column = 1; column <= b.length; column++) {
      current[column] = Math.min(
        current[column - 1] + 1,
        previous[column] + 1,
        previous[column - 1] + (a[row - 1] === b[column - 1] ? 0 : 1),
      );
      rowMinimum = Math.min(rowMinimum, current[column]);
    }
    if (rowMinimum > 2) return null;
    previous = current;
  }
  return previous[b.length] <= 2 ? previous[b.length] : null;
}

function fuzzyScore(query: string, text: string): number | null {
  if (query.length < 3) return null;
  const words = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const maxEdits = query.length >= 5 ? 2 : 1;
  let best: number | null = null;
  for (const word of words) {
    const candidates = [word, word.slice(0, query.length)];
    for (const candidate of candidates) {
      const distance = editDistanceWithinTwo(query, candidate);
      if (distance !== null && distance <= maxEdits) {
        const score = distance * 10 + Math.abs(word.length - query.length);
        best = best === null ? score : Math.min(best, score);
      }
    }
  }
  return best;
}

/** Exact title, title prefix, title substring, path, fuzzy title/path, then file type. */
export function rankCatalogItems(items: CatalogItem[], rawQuery: string, limit = 20): RankedCatalogItem[] {
  const query = normalized(rawQuery);
  if (!query) return items.slice(0, limit).map((item) => ({ ...item, matchType: "filename", score: 0 }));

  const ranked: RankedCatalogItem[] = [];
  for (const item of items) {
    const title = normalized(item.node.name);
    const stem = item.node.node_type === "Folder" ? title : title.replace(/\.[^.]+$/, "");
    const path = normalized(item.parentPath === "Vault Root" ? "" : item.parentPath);
    const type = item.node.node_type === "Folder" ? "folder" : normalized(item.node.node_type.File);
    let score: number | null = null;
    let matchType: RankedCatalogItem["matchType"] = "filename";

    if (stem === query || title === query) score = 0;
    else if (stem.startsWith(query) || title.startsWith(query)) score = 100 + stem.length;
    else if (title.includes(query)) score = 200 + title.indexOf(query);
    else if (path.split(" > ").some((part) => part === query)) { score = 300; matchType = "folder"; }
    else if (path.includes(query)) { score = 400 + path.indexOf(query); matchType = "folder"; }
    else {
      const titleFuzzy = fuzzyScore(query, stem);
      const pathFuzzy = fuzzyScore(query, path);
      if (titleFuzzy !== null) score = 500 + titleFuzzy;
      else if (pathFuzzy !== null) { score = 600 + pathFuzzy; matchType = "folder"; }
      else if (type.includes(query)) { score = 700; matchType = "type"; }
    }
    if (score !== null) ranked.push({ ...item, matchType, score });
  }
  return ranked.sort((a, b) => a.score - b.score || a.node.name.localeCompare(b.node.name) || a.node.relative_path.localeCompare(b.node.relative_path)).slice(0, limit);
}
