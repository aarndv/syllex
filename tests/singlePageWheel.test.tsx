import { describe, expect, it } from "vitest";
import { canWheelFlipSinglePage } from "../src/utils/singlePageWheel";

function createViewerDom(clientHeight: number, scrollHeight: number) {
  const shell = document.createElement("div");
  shell.className = "pdfjs-viewer-shell";
  const container = document.createElement("div");
  container.className = "pdfjs-viewer-container";
  const page = document.createElement("div");
  page.className = "page";
  Object.defineProperty(container, "clientHeight", { configurable: true, value: clientHeight });
  Object.defineProperty(container, "scrollHeight", { configurable: true, value: scrollHeight });
  container.appendChild(page);
  shell.appendChild(container);
  return { shell, container, page };
}

describe("canWheelFlipSinglePage", () => {
  it("returns false for targets outside a PDF.js viewer shell", () => {
    const outside = document.createElement("div");
    expect(canWheelFlipSinglePage(outside)).toBe(false);
    expect(canWheelFlipSinglePage(null)).toBe(false);
  });

  it("allows wheel page turns when the page fits vertically in the viewport", () => {
    const { page } = createViewerDom(700, 700);
    expect(canWheelFlipSinglePage(page)).toBe(true);
  });

  it("allows 1px subpixel rounding tolerance", () => {
    const { page } = createViewerDom(700, 701);
    expect(canWheelFlipSinglePage(page)).toBe(true);
  });

  it("blocks wheel page turns when the page extends beyond the vertical viewport", () => {
    const { page } = createViewerDom(700, 960);
    expect(canWheelFlipSinglePage(page)).toBe(false);
  });
});
