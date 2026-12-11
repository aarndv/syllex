/**
 * Returns true only when a wheel event originates inside a PDF.js viewer shell
 * whose scroll container does not overflow vertically.
 * When the rendered page extends beyond the vertical viewport in single-page
 * mode, wheel scrolling should only scroll within the page instead of flipping
 * to the next or previous page.
 */
export function canWheelFlipSinglePage(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const shell = target.closest(".pdfjs-viewer-shell");
  if (!shell) return false;
  const container = shell.querySelector<HTMLElement>(".pdfjs-viewer-container");
  if (!container) return true;
  return container.scrollHeight <= container.clientHeight + 1;
}
