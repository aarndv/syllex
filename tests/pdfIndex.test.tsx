import { beforeEach, expect, test, vi } from "vitest";
import type { VaultNode } from "../src/types/vault";

const invoke = vi.hoisted(() => vi.fn());
const getDocument = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("../src/utils/pdfInit", () => ({
  pdfjsLib: { getDocument },
  getPdfDocumentParams: (data: Uint8Array) => ({ data }),
}));

import { extractPdfText, invalidatePdfIndex, reconcilePdfIndex, searchInDocPages } from "../src/utils/pdfSearch";
import { mapTextHit } from "../src/utils/pdfHitMapping";

const node: VaultNode = { name: "a.pdf", relative_path: "a.pdf", node_type: { File: "Pdf" },
  size_bytes: 5, modified_ms: 1, children: [] };

beforeEach(() => {
  invalidatePdfIndex();
  invoke.mockResolvedValue([1, 2, 3]);
  getDocument.mockImplementation(() => ({ promise: Promise.resolve({ numPages: 1,
    getPage: async () => ({ getTextContent: async () => ({ items: [{ str: "alpha" }, { str: "beta alpha" }] }) }),
  }), destroy: async () => {} }));
});

test("reuses extracted text until metadata or watcher invalidates it", async () => {
  await extractPdfText("/vault", node);
  await extractPdfText("/vault", node);
  expect(invoke).toHaveBeenCalledTimes(1);
  reconcilePdfIndex("/vault", [{ ...node, modified_ms: 2 }]);
  await extractPdfText("/vault", { ...node, modified_ms: 2 });
  expect(invoke).toHaveBeenCalledTimes(2);
  invalidatePdfIndex("/vault", ["a.pdf"]);
  await extractPdfText("/vault", { ...node, modified_ms: 2 });
  expect(invoke).toHaveBeenCalledTimes(3);
});

test("maps a repeated cross-item hit onto rendered text items", () => {
  const pages = [{ pageNum: 3, text: "alpha beta alpha" }];
  const matches = searchInDocPages(pages, "alpha");
  expect(matches.map((match) => match.matchIndex)).toEqual([0, 11]);
  expect(mapTextHit(["alpha", "beta alpha"], matches[1].matchIndex, 5))
    .toEqual([{ item: 1, start: 5, end: 10 }]);
  expect(mapTextHit(["alpha", "beta alpha"], 3, 5))
    .toEqual([{ item: 0, start: 3, end: 5 }, { item: 1, start: 0, end: 2 }]);
});

test("cancelled extraction does not populate the index", async () => {
  const controller = new AbortController();
  controller.abort();
  expect(await extractPdfText("/vault", node, controller.signal)).toEqual([]);
  expect(invoke).not.toHaveBeenCalled();
});
