import StarterKit from "@tiptap/starter-kit";
import { MarkdownManager } from "@tiptap/markdown";
import { safeCompanionLink } from "./markdownSafety.ts";

export const companionEditorExtensions = StarterKit.configure({
  link: { openOnClick: false, isAllowedUri: (url) => Boolean(safeCompanionLink(url)) },
});
const manager = new MarkdownManager({ extensions: [companionEditorExtensions] });

/** Parse only the editor's supported nodes, removing unsafe link marks. */
export function safeEditorDocument(source: string) {
  const document = manager.parse(source);
  function clean(node: typeof document) {
    if (node.marks) node.marks = node.marks.filter((mark) => mark.type !== "link" || Boolean(safeCompanionLink(String(mark.attrs?.href ?? ""))));
    node.content?.forEach(clean);
  }
  clean(document);
  return document;
}

