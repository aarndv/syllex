const PAGE_LINK = /^syllex:page\/([1-9][0-9]*)$/;

export function pageLinkNumber(href: string | undefined): number | null {
  const match = href?.match(PAGE_LINK);
  if (!match) return null;
  const page = Number(match[1]);
  return Number.isSafeInteger(page) ? page : null;
}

export function pageLinkHref(page: number): string | null {
  return Number.isSafeInteger(page) && page > 0 ? `syllex:page/${page}` : null;
}

export function safeCompanionLink(href: string | undefined): string | null {
  return pageLinkNumber(href) !== null ? href! : safeMarkdownLink(href);
}

/** Only explicit web/mail links and in-document anchors are clickable. */
export function safeMarkdownLink(href: string | undefined): string | null {
  if (!href) return null;
  if (href.startsWith("#")) return href;
  try {
    const url = new URL(href);
    return ["https:", "http:", "mailto:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
