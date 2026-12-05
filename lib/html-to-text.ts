const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  ndash: "-",
  mdash: "-",
  bull: "-",
  hellip: "...",
};

const KNOWN_HTML_TAG_PATTERN =
  /<\/?(?:a|abbr|address|article|aside|b|blockquote|body|br|button|caption|cite|code|col|colgroup|dd|del|details|dfn|div|dl|dt|em|fieldset|figcaption|figure|footer|form|h[1-6]|head|header|hr|html|i|iframe|img|input|ins|kbd|label|legend|li|link|main|mark|meta|nav|noscript|ol|option|p|pre|q|s|samp|script|section|select|small|span|strong|style|sub|summary|sup|svg|table|tbody|td|textarea|tfoot|th|thead|time|title|tr|u|ul|var)\b[^>]*>/i;

const ENCODED_KNOWN_HTML_TAG_PATTERN =
  /&lt;\/?(?:a|abbr|address|article|aside|b|blockquote|body|br|button|caption|cite|code|col|colgroup|dd|del|details|dfn|div|dl|dt|em|fieldset|figcaption|figure|footer|form|h[1-6]|head|header|hr|html|i|iframe|img|input|ins|kbd|label|legend|li|link|main|mark|meta|nav|noscript|ol|option|p|pre|q|s|samp|script|section|select|small|span|strong|style|sub|summary|sup|svg|table|tbody|td|textarea|tfoot|th|thead|time|title|tr|u|ul|var)\b/i;

function decodeCodePoint(raw: string, radix: number): string {
  const codePoint = Number.parseInt(raw, radix);
  return codePoint >= 0 && codePoint <= 0x10ffff
    ? String.fromCodePoint(codePoint)
    : " ";
}

export function decodeHtmlEntities(value: string): string {
  return value.replace(
    /&(?:#(\d+)|#x([a-f\d]+)|([a-z]+));/gi,
    (match, dec?: string, hex?: string, named?: string) => {
      if (dec) return decodeCodePoint(dec, 10);
      if (hex) return decodeCodePoint(hex, 16);
      if (named) {
        const mapped = NAMED_ENTITIES[named.toLowerCase()];
        if (mapped !== undefined) return mapped;
      }
      return match;
    },
  );
}

function stripHtmlMarkup(value: string, preserveNewlines: boolean): string {
  let result = value
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(
      /<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi,
      " ",
    );

  if (preserveNewlines) {
    result = result
      .replace(/<\s*br\s*\/?>/gi, "\n")
      .replace(/<\s*hr\s*\/?>/gi, "\n\n")
      .replace(/(?:\s*<\/p>)*\s*<\/li>\s*(?=<\s*li\b)/gi, "")
      .replace(/(?:\s*<\/p>)*\s*<\/li>/gi, "\n")
      .replace(/<\s*li\b[^>]*>(?:\s*<\s*p\b[^>]*>)*/gi, "\n- ")
      .replace(/<\s*h[1-6]\b[^>]*>/gi, "\n\n")
      .replace(/<\s*(?:p|section|article|blockquote|pre|ul|ol)\b[^>]*>/gi, "\n")
      .replace(/<\s*(?:div|tr|dt|dd|header|footer|main)\b[^>]*>/gi, "\n")
      .replace(/<\/(?:h[1-6]|p|section|article|blockquote|pre|ul|ol)>/gi, "\n\n")
      .replace(/<\/(?:div|tr|dt|dd|header|footer|main)>/gi, "\n")
      .replace(/<\/?(?:td|th)\b[^>]*>/gi, " ");
  } else {
    result = result
      .replace(/<\s*br\s*\/?>/gi, " ")
      .replace(
        /<\/?(?:p|div|li|h[1-6]|section|article|blockquote|pre|ul|ol|tr|td|th|dt|dd|header|footer|main|hr)\b[^>]*>/gi,
        " ",
      );
  }

  return result.replace(/<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s[^>]*)?\/?>/g, "");
}

function normalizeWhitespace(value: string, preserveNewlines: boolean): string {
  if (!preserveNewlines) {
    return value.replace(/\s+/g, " ").trim();
  }

  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface HtmlToPlainTextOptions {
  preserveNewlines?: boolean;
}

/**
 * Deterministic, zero-dependency HTML-to-plain-text parser.
 * Handles raw HTML as well as single- and double-entity-encoded HTML
 * (common in Greenhouse / Lever / Workable JSON-LD and board APIs).
 */
export function htmlToPlainText(
  value: string,
  options: HtmlToPlainTextOptions = {},
): string {
  const preserveNewlines = options.preserveNewlines ?? false;
  let text = value;

  if (KNOWN_HTML_TAG_PATTERN.test(text)) {
    text = stripHtmlMarkup(text, preserveNewlines);
  }

  // Decode entity-encoded HTML (up to 2 passes for double-encoded payloads)
  // while avoiding stripping plain-text angle brackets like `Array<string>` or `a < b`.
  for (let pass = 0; pass < 2; pass += 1) {
    const hadEncodedHtml = ENCODED_KNOWN_HTML_TAG_PATTERN.test(text);
    text = decodeHtmlEntities(text);

    if (hadEncodedHtml && KNOWN_HTML_TAG_PATTERN.test(text)) {
      text = stripHtmlMarkup(text, preserveNewlines);
      // Decode any entities that were double-encoded inside the stripped markup
      // (e.g. `&amp;nbsp;` -> `&nbsp;` -> ` `).
      text = decodeHtmlEntities(text);
    }

    if (!ENCODED_KNOWN_HTML_TAG_PATTERN.test(text)) {
      break;
    }
  }

  return normalizeWhitespace(text, preserveNewlines);
}
