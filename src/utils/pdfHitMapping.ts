export interface TextHitSegment { item: number; start: number; end: number }

// PDF.js text content is joined with one separator for search. Map that offset
// back to its text items, which PDF.js renders as ordered text-layer spans.
export function mapTextHit(items: string[], offset: number, length: number): TextHitSegment[] {
  if (!Number.isSafeInteger(offset) || offset < 0 || length <= 0) return [];
  const segments: TextHitSegment[] = [];
  let position = 0;
  for (let item = 0; item < items.length; item++) {
    const start = Math.max(0, offset - position);
    const end = Math.min(items[item].length, offset + length - position);
    if (end > start) segments.push({ item, start, end });
    position += items[item].length + 1;
    if (position >= offset + length) break;
  }
  return segments;
}
