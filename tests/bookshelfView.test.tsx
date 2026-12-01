import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BookshelfView } from "../src/components/BookshelfView";
import type { VaultNode } from "../src/types/vault";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("../src/utils/pdfThumbnail", () => ({ getModuleCoverThumbnail: vi.fn().mockResolvedValue(null) }));

const pdf: VaultNode = {
  name: "Lecture.pdf",
  relative_path: "Lecture.pdf",
  node_type: { File: "Pdf" },
  children: [],
};

let observers: Array<{ callback: IntersectionObserverCallback }> = [];

beforeEach(() => {
  observers = [];
  vi.stubGlobal("IntersectionObserver", class {
    callback: IntersectionObserverCallback;
    constructor(callback: IntersectionObserverCallback) {
      this.callback = callback;
      observers.push(this);
    }
    observe() {}
    disconnect() {}
  });
  invoke.mockImplementation((command: string) => Promise.resolve(command === "get_folder_orders" ? {} : null));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function showBook() {
  for (const observer of observers) {
    observer.callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
  }
}

function renderShelf(node = pdf) {
  const onSelectFile = vi.fn();
  const onAddToWorkspace = vi.fn();
  render(<BookshelfView nodes={[node]} vaultRoot="/vault" onSelectFile={onSelectFile}
    onAddToWorkspace={onAddToWorkspace} onAddFile={vi.fn()} onRemoveItem={vi.fn()}
    onRenameItem={vi.fn()} />);
  return { onSelectFile, onAddToWorkspace };
}

test("keyboard opens a book and reaches its actions", async () => {
  const user = userEvent.setup();
  const { onSelectFile, onAddToWorkspace } = renderShelf();
  const open = screen.getByRole("button", { name: /Open Lecture.pdf, PDF module/ });
  open.focus();
  expect(document.activeElement).toBe(open);
  await user.keyboard("{Enter}");
  await user.keyboard(" ");
  expect(onSelectFile).toHaveBeenCalledTimes(2);
  expect(onSelectFile).toHaveBeenCalledWith(pdf);
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add Lecture.pdf to workspace" }));
  await user.keyboard("{Enter}");
  expect(onAddToWorkspace).toHaveBeenCalledWith(pdf);
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change display name for Lecture.pdf" }));
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Hide Lecture.pdf from library" }));
});

test("Quick Search reveals and focuses a nested course", async () => {
  const nested: VaultNode = { name: "Seminar", relative_path: "Course/Seminar", node_type: "Folder", children: [pdf] };
  const root: VaultNode = { name: "Course", relative_path: "Course", node_type: "Folder", children: [nested] };
  render(<BookshelfView nodes={[root]} vaultRoot="/vault" revealFolder={{ path: "Course/Seminar" }}
    onSelectFile={vi.fn()} onAddToWorkspace={vi.fn()} onAddFile={vi.fn()} onRemoveItem={vi.fn()} onRenameItem={vi.fn()} />);
  const target = screen.getByRole("button", { name: "Seminar" });
  await waitFor(() => expect(document.activeElement).toBe(target));
  expect(screen.getByRole("button", { name: "Course" }).getAttribute("aria-expanded")).toBe("true");
});

test("reading position updates the book's accessible name", async () => {
  invoke.mockImplementation((command: string) => Promise.resolve(command === "get_folder_orders" ? {} : 12));
  renderShelf();
  expect(screen.getByRole("button", { name: /reading position loading/ })).toBeTruthy();
  showBook();
  await waitFor(() => expect(screen.getByRole("button", { name: /last read on page 12/ })).toBeTruthy());
  expect(invoke).toHaveBeenCalledWith("get_reading_progress", { vaultRoot: "/vault", relativePath: "Lecture.pdf" });
});

test("unread and unavailable positions have distinct labels", async () => {
  renderShelf();
  showBook();
  await waitFor(() => expect(screen.getByRole("button", { name: /not started/ })).toBeTruthy());
  cleanup();
  observers = [];
  invoke.mockImplementation((command: string) => command === "get_folder_orders" ? Promise.resolve({}) : Promise.reject(new Error("offline")));
  renderShelf();
  showBook();
  await waitFor(() => expect(screen.getByRole("button", { name: /reading position unavailable/ })).toBeTruthy());
});

test("Markdown books explain that position is untracked", () => {
  renderShelf({ ...pdf, name: "Notes.md", relative_path: "Notes.md", node_type: { File: "Md" } });
  expect(screen.getByRole("button", { name: /reading position not tracked/ })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Add Notes.md to workspace/ })).toBeNull();
});
