import type { ModuleFileType, VaultNode, VaultScanResult } from "../types/vault";

const ROOT = "/Browser Demo Vault";
const LIBRARY = "Study Materials";
const BIOLOGY = `${LIBRARY}/Biology 101`;
const MATHEMATICS = `${LIBRARY}/Mathematics 204`;
const HISTORY = `${LIBRARY}/History 310`;
const encoder = new TextEncoder();

interface PdfPageSpec {
  heading: string;
  lines: string[];
}

function buildPdfBytes(pages: PdfPageSpec[], width: number, height: number): number[] {
  const escapePdfText = (text: string) => text.replace(/[\\()]/g, "\\$&");
  const firstPageObjectId = 3;
  const fontObjectId = firstPageObjectId + pages.length * 2;
  const pageObjectIds = pages.map((_, index) => firstPageObjectId + index * 2);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`,
  ];

  pages.forEach((page, index) => {
    const pageObjectId = pageObjectIds[index];
    const contentObjectId = pageObjectId + 1;
    const textLines = [
      "BT",
      "/F1 22 Tf",
      `72 ${height - 72} Td`,
      `(${escapePdfText(page.heading)}) Tj`,
      "/F1 12 Tf",
      ...page.lines.flatMap((line) => ["0 -30 Td", `(${escapePdfText(line)}) Tj`]),
      "ET",
      `BT /F1 10 Tf 72 40 Td (Page ${index + 1} of ${pages.length}) Tj ET`,
    ].join("\n");
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 ${fontObjectId} 0 R >> >> /Contents ${contentObjectId} 0 R >>`,
      `<< /Length ${encoder.encode(textLines).length} >>\nstream\n${textLines}\nendstream`,
    );
  });
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(encoder.encode(pdf).length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = encoder.encode(pdf).length;
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  pdf += offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Array.from(encoder.encode(pdf));
}

function makePdf(title: string, course: string): number[] {
  return buildPdfBytes([
    {
      heading: title,
      lines: [course, "This sample document has three pages.", "Use the reader toolbar to move between pages."],
    },
    {
      heading: "Key ideas",
      lines: [`Review the core concepts from ${course}.`, `Notice how each idea connects to ${title}.`, "Add highlights or notes as you read."],
    },
    {
      heading: "Review prompts",
      lines: ["What is the central takeaway?", "Which detail would you like to revisit?", "Can you summarize the topic in one sentence?"],
    },
  ], 612, 792);
}

function makeSlidePdf(title: string, course: string, format: "PPT" | "PPTX"): number[] {
  return buildPdfBytes([
    {
      heading: title,
      lines: [`${course} (${format} slide deck preview)`, "Slide 1: Overview and learning objectives.", "Switch between single-page and continuous view to browse slides."],
    },
    {
      heading: "Core Concepts",
      lines: [`Main frameworks covered in ${title}.`, "Compare definitions, diagrams, and worked examples.", "Open Companion Notes to jot down lecture takeaways."],
    },
    {
      heading: "Discussion & Recap",
      lines: ["Summarize the three most important points from this deck.", "Flag any slide you want to turn into flashcards.", "Review before the next seminar."],
    },
  ], 792, 594);
}

const documents = new Map<string, number[]>();
const markdownDocuments = new Map<string, string>();

function file(folder: string, name: string, course: string): VaultNode {
  const relativePath = folder ? `${folder}/${name}` : name;
  const bytes = makePdf(name.slice(0, -4), course);
  documents.set(relativePath, bytes);
  return {
    name,
    relative_path: relativePath,
    node_type: { File: "Pdf" },
    size_bytes: bytes.length,
    children: [],
  };
}

function presentationFile(folder: string, name: string, course: string, type: Extract<ModuleFileType, "Ppt" | "Pptx">): VaultNode {
  const relativePath = folder ? `${folder}/${name}` : name;
  const title = name.replace(/\.pptx?$/i, "");
  const bytes = makeSlidePdf(title, course, type === "Ppt" ? "PPT" : "PPTX");
  documents.set(relativePath, bytes);
  return {
    name,
    relative_path: relativePath,
    node_type: { File: type },
    size_bytes: bytes.length,
    children: [],
  };
}

function markdownFile(folder: string, name: string, content: string): VaultNode {
  const relativePath = folder ? `${folder}/${name}` : name;
  markdownDocuments.set(relativePath, content);
  return {
    name,
    relative_path: relativePath,
    node_type: { File: "Md" },
    size_bytes: encoder.encode(content).length,
    children: [],
  };
}

function folder(parent: string, name: string, children: VaultNode[]): VaultNode {
  return {
    name,
    relative_path: parent ? `${parent}/${name}` : name,
    node_type: "Folder",
    children,
  };
}

const scan: VaultScanResult = {
  root_path: ROOT,
  root_nodes: [
    folder("", LIBRARY, [
      file(LIBRARY, "Welcome to the Demo.pdf", "Browser-only sample vault"),
      presentationFile(LIBRARY, "Orientation Deck.pptx", "Browser-only sample vault", "Pptx"),
      markdownFile(
        LIBRARY,
        "Study Guide.md",
        [
          "# Syllex Browser Demo Study Guide",
          "",
          "Welcome to the sample vault! It includes examples of every supported study format:",
          "",
          "| Format | Extension | Use Case |",
          "| --- | --- | --- |",
          "| PDF | `.pdf` | Textbooks, syllabi, and problem sets |",
          "| PowerPoint | `.pptx` / `.ppt` | Lecture slide decks |",
          "| Markdown | `.md` | Formula sheets, lab notes, and summaries |",
          "",
          "## Quick Tips",
          "- Open **Workspace** to read PDFs and presentations side by side.",
          "- Use **Companion Notes** on any module to record takeaways.",
          "- Toggle **Explorer Tree** or **Bookshelves** to browse your vault.",
        ].join("\n"),
      ),
      folder(LIBRARY, "Biology 101", [
        file(BIOLOGY, "Course Outline.pdf", "Biology 101"),
        markdownFile(
          BIOLOGY,
          "Lab Safety Notes.md",
          [
            "# Biology 101 — Lab Safety Notes",
            "",
            "> Always wear goggles and lab coats when handling stains or live cultures.",
            "",
            "## Pre-Lab Checklist",
            "- [x] Review microscope focusing procedure",
            "- [x] Label all prepared slides clearly",
            "- [ ] Log observations in your lab notebook",
          ].join("\n"),
        ),
        folder(BIOLOGY, "Lectures", [
          file(`${BIOLOGY}/Lectures`, "Cells and Tissues.pdf", "Biology 101"),
          presentationFile(`${BIOLOGY}/Lectures`, "Cell Division Slides.pptx", "Biology 101", "Pptx"),
          file(`${BIOLOGY}/Lectures`, "Genetics Basics.pdf", "Biology 101"),
          presentationFile(`${BIOLOGY}/Lectures`, "Mendelian Inheritance.ppt", "Biology 101", "Ppt"),
        ]),
      ]),
      folder(LIBRARY, "Mathematics 204", [
        file(MATHEMATICS, "Syllabus.pdf", "Mathematics 204"),
        markdownFile(
          MATHEMATICS,
          "Formula Sheet.md",
          [
            "# Mathematics 204 — Formula Sheet",
            "",
            "## Differentiation Rules",
            "- Power rule: `d/dx (x^n) = n * x^(n - 1)`",
            "- Product rule: `(fg)' = f'g + fg'`",
            "- Chain rule: `d/dx f(g(x)) = f'(g(x)) * g'(x)`",
            "",
            "## Fundamental Theorem of Calculus",
            "If `F'(x) = f(x)` on `[a, b]`, then the definite integral from `a` to `b` equals `F(b) - F(a)`.",
          ].join("\n"),
        ),
        folder(MATHEMATICS, "Problem Sets", [
          file(`${MATHEMATICS}/Problem Sets`, "Limits Practice.pdf", "Mathematics 204"),
          file(`${MATHEMATICS}/Problem Sets`, "Derivatives Practice.pdf", "Mathematics 204"),
          presentationFile(`${MATHEMATICS}/Problem Sets`, "Integration Walkthrough.pptx", "Mathematics 204", "Pptx"),
        ]),
      ]),
      folder(LIBRARY, "History 310", [
        file(HISTORY, "Reading List.pdf", "History 310"),
        presentationFile(HISTORY, "Timeline Overview.ppt", "History 310", "Ppt"),
        folder(HISTORY, "Primary Sources", [
          file(`${HISTORY}/Primary Sources`, "Archive Notes.pdf", "History 310"),
          markdownFile(
            `${HISTORY}/Primary Sources`,
            "Treaty Summary.md",
            [
              "# Primary Source — Treaty Summary",
              "",
              "## Context",
              "Drafted following regional trade negotiations, establishing shared maritime access and customs duties.",
              "",
              "## Questions for Seminar",
              "1. Which signatory gained the most leverage from Article IV?",
              "2. How did local merchants respond in the following decade?",
            ].join("\n"),
          ),
        ]),
      ]),
    ]),
  ],
  warnings: [],
  hidden_items: [],
};

export function installBrowserMockVault() {
  const readingProgress = new Map<string, number>();
  const notes = new Map<string, { id: string; module: string; content: string; revision: string }>();
  try {
    for (const note of JSON.parse(localStorage.getItem("syllex_demo_notes") || "[]")) notes.set(note.module, note);
  } catch { /* Ignore malformed demo notes. */ }
  const keepNotes = () => localStorage.setItem("syllex_demo_notes", JSON.stringify([...notes.values()]));
  let savedFolderOrders: Record<string, string[]> = {};
  try {
    savedFolderOrders = JSON.parse(localStorage.getItem("syllex_demo_folder_orders") || "{}");
  } catch {
    // Ignore malformed browser demo data.
  }
  const folderOrders = new Map<string, string[]>(Object.entries(savedFolderOrders));
  Object.assign(window, {
    __TAURI_INTERNALS__: {
      async invoke(command: string, args: Record<string, unknown> = {}): Promise<unknown> {
        const path = String(args.relativePath ?? "");
        switch (command) {
          case "get_selected_vault":
          case "set_selected_vault":
            return args.path === null ? null : ROOT;
          case "scan_vault":
            return scan;
          case "get_folder_orders":
            return Object.fromEntries(folderOrders);
          case "save_folder_order":
            folderOrders.set(String(args.parentPath ?? ""), args.folderPaths as string[]);
            localStorage.setItem("syllex_demo_folder_orders", JSON.stringify(Object.fromEntries(folderOrders)));
            return null;
          case "list_subvaults":
            return [{ name: "Browser Demo Vault", path: ROOT, file_count: documents.size + markdownDocuments.size }];
          case "read_module_bytes":
          case "convert_ppt_to_pdf": {
            const bytes = documents.get(path);
            if (!bytes) throw new Error(`Demo document not found: ${path}`);
            return bytes;
          }
          case "read_markdown_module": {
            const content = markdownDocuments.get(path);
            if (content === undefined) throw new Error(`Demo markdown module not found: ${path}`);
            return { content };
          }
          case "get_reading_progress":
            return readingProgress.get(path) ?? null;
          case "save_reading_progress":
            readingProgress.set(path, Number(args.page) || 1);
            return null;
          case "open_companion_note": {
            const module = String(args.module ?? "");
            if (!documents.has(module) && !markdownDocuments.has(module)) throw new Error("Demo module not found");
            let note = notes.get(module);
            if (!note) { note = { id: module, module, content: "", revision: "0" }; notes.set(module, note); keepNotes(); }
            return { ...note };
          }
          case "save_companion_note": {
            const note = [...notes.values()].find((item) => item.id === args.id);
            if (!note || note.revision !== args.expectedRevision) throw new Error("CONFLICT: Demo note changed");
            note.content = String(args.content ?? ""); note.revision = String(Number(note.revision) + 1); keepNotes();
            return note.revision;
          }
          case "list_unlinked_notes": return [];
          case "save_companion_recovery": return "Browser demo recovery copy";
          case "list_highlights":
            return [];
          case "save_highlight":
          case "delete_highlight":
            return null;
          default:
            throw new Error(`The browser demo vault is read-only (${command}).`);
        }
      },
    },
  });
}
