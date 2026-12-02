import { afterEach, expect, test, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QuickSearchModal } from "../src/components/QuickSearchModal";
import { rankCatalogItems } from "../src/utils/catalogSearch";
import type { VaultNode } from "../src/types/vault";

const searchVaultPdfs = vi.hoisted(() => vi.fn().mockResolvedValue([]));
const searchStudyData = vi.hoisted(() => vi.fn().mockResolvedValue({ hits: [], skipped_notes: 0, cards_error: null, notes_error: null }));
vi.mock("../src/utils/pdfSearch", () => ({ searchVaultPdfs }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: searchStudyData }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));

const file = (name: string, path = name): VaultNode => ({ name, relative_path: path, node_type: { File: "Pdf" }, children: [] });
const course: VaultNode = {
  name: "Calculus", relative_path: "Calculus", node_type: "Folder",
  children: [file("Lecture One.pdf", "Calculus/Lecture One.pdf")],
};

afterEach(() => { cleanup(); vi.clearAllMocks(); });

test("exact titles lead prefix, path, and misspelled title matches", () => {
  const items = [
    { node: file("Calculus Guide.pdf"), parentPath: "Vault Root" },
    { node: file("Calculs.pdf"), parentPath: "Vault Root" },
    { node: file("Reading.pdf", "Calculus/Reading.pdf"), parentPath: "Calculus" },
    { node: course, parentPath: "Vault Root" },
  ];
  expect(rankCatalogItems(items, "calculus").map((result) => result.node.name)).toEqual([
    "Calculus", "Calculus Guide.pdf", "Reading.pdf", "Calculs.pdf",
  ]);
  expect(rankCatalogItems(items, "calclus").some((result) => result.node.name === "Calculus")).toBe(true);
  expect(rankCatalogItems(items, "lect").length).toBe(0);
});

test("results are buttons and keyboard and pointer activate the same module", async () => {
  const user = userEvent.setup();
  const onSelectResult = vi.fn();
  render(<QuickSearchModal isOpen onClose={vi.fn()} rootNodes={[course]} vaultRoot="/vault" vaultStatus="ready" onSelectResult={onSelectResult} onSelectStudyHit={vi.fn()} />);
  const input = screen.getByRole("textbox", { name: "Search your vault" });
  await user.type(input, "lecture");
  const result = screen.getByRole("button", { name: /Lecture One.pdf/ });
  input.focus();
  await user.keyboard("{ArrowDown}");
  expect(document.activeElement).toBe(result);
  await user.keyboard("{Enter}");
  expect(onSelectResult).toHaveBeenCalledWith(expect.objectContaining({ node: course.children[0] }));
  await user.click(result);
  expect(onSelectResult).toHaveBeenCalledTimes(2);
  expect(onSelectResult.mock.calls[0][0].node).toBe(onSelectResult.mock.calls[1][0].node);
  expect(result.textContent).toContain("Calculus");
});

test("query change, focus, and arrow navigation follow the current result order", async () => {
  const user = userEvent.setup();
  const onSelectResult = vi.fn();
  render(<QuickSearchModal isOpen onClose={vi.fn()} rootNodes={[course, file("Lecturer.pdf")]} vaultRoot="/vault" vaultStatus="ready" onSelectResult={onSelectResult} onSelectStudyHit={vi.fn()} />);
  const input = screen.getByRole("textbox", { name: "Search your vault" });
  await user.type(input, "lect");
  input.focus();
  await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
  expect(onSelectResult).toHaveBeenCalledWith(expect.objectContaining({ node: course.children[0] }));
});

test("replacement vault results remove old modules from the dialog", async () => {
  const user = userEvent.setup();
  const onSelectResult = vi.fn();
  const props = { isOpen: true, onClose: vi.fn(), vaultRoot: "/vault", vaultStatus: "ready" as const, onSelectResult, onSelectStudyHit: vi.fn() };
  const view = render(<QuickSearchModal {...props} rootNodes={[course]} />);
  await user.type(screen.getByRole("textbox", { name: "Search your vault" }), "lecture");
  expect(screen.getByRole("button", { name: /Lecture One.pdf/ })).toBeTruthy();
  view.rerender(<QuickSearchModal {...props} rootNodes={[file("Lab.pdf")]} />);
  expect(screen.queryByRole("button", { name: /Lecture One.pdf/ })).toBeNull();
  await waitFor(() => expect(screen.getByRole("status").textContent).toContain("No matching results"));
});

test("keyboard navigation opens a study result after async search", async () => {
  const user = userEvent.setup();
  const onSelectStudyHit = vi.fn();
  const hit = { source_type: "card_front", title: "Biology", snippet: "Mitosis begins", score: 90,
    module: null, note_id: null, offset: null, deck_id: "deck", card_id: "card" };
  searchStudyData.mockResolvedValue({ hits: [hit], skipped_notes: 0, cards_error: null, notes_error: null });
  render(<QuickSearchModal isOpen onClose={vi.fn()} rootNodes={[]} vaultRoot="/vault" vaultStatus="ready"
    onSelectResult={vi.fn()} onSelectStudyHit={onSelectStudyHit} />);
  const input = screen.getByRole("textbox", { name: "Search your vault" });
  await user.type(input, "mitosis");
  const result = await screen.findByRole("button", { name: /Biology/ });
  input.focus();
  await user.keyboard("{ArrowDown}{Enter}");
  expect(document.activeElement).toBe(result);
  expect(onSelectStudyHit).toHaveBeenCalledWith(hit, "mitosis");
});

test("empty, inaccessible, and unselected vaults have distinct states and do no PDF work", async () => {
  const onSelectResult = vi.fn();
  const props = { isOpen: true, onClose: vi.fn(), rootNodes: [], vaultRoot: "/vault", onSelectResult, onSelectStudyHit: vi.fn() };
  const view = render(<QuickSearchModal {...props} vaultStatus="ready" />);
  expect(screen.getByRole("status").textContent).toContain("no visible courses or modules");
  view.rerender(<QuickSearchModal {...props} vaultStatus="unavailable" />);
  expect(screen.getByRole("status").textContent).toContain("unavailable");
  view.rerender(<QuickSearchModal {...props} vaultRoot="" vaultStatus="unselected" />);
  expect(screen.getByRole("status").textContent).toContain("Choose a vault");
  await waitFor(() => expect(searchVaultPdfs).not.toHaveBeenCalled());
});
