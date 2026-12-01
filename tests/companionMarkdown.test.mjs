import test from "node:test";
import assert from "node:assert/strict";
import StarterKit from "@tiptap/starter-kit";
import { MarkdownManager } from "@tiptap/markdown";
import { safeEditorDocument } from "../src/utils/companionMarkdown.ts";

const manager = new MarkdownManager({ extensions: [StarterKit] });

test("companion editor preserves ordinary Markdown structure across modes", () => {
  const source = "# Heading\n\nA [reference](https://example.com) and **bold** text.\n\n- first\n- second\n";
  const rendered = manager.parse(source);
  const result = manager.serialize(rendered);
  const restored = manager.parse(result);
  assert.deepEqual(restored, rendered);
  assert.match(result, /# Heading/);
  assert.match(result, /\[reference\]\(https:\/\/example\.com\)/);
  assert.match(result, /- first/);
});

test("formatted note parsing drops unsafe links and external images", () => {
  const document = safeEditorDocument("[bad](javascript:alert(1)) and [good](https://example.com)\n\n<img src=\"https://evil.test/a\">");
  const content = document.content?.[0]?.content ?? [];
  assert.equal(content[0]?.marks?.length ?? 0, 0);
  assert.equal(content[2]?.marks?.[0]?.attrs?.href, "https://example.com");
  assert.equal(document.content?.[1]?.content?.[0]?.text, '<img src="https://evil.test/a">');
});
