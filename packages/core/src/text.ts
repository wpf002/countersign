import type { Citation } from "./types.js";

export interface Sentence {
  start: number;
  end: number;
  text: string;
  /** heading of the section this sentence sits in, e.g. "9. Limitation of Liability" */
  heading: string;
  /** top-level heading (for subsections like 9.2) */
  parentHeading: string;
  /** the sentence is only a heading line, e.g. "10. Governing Law" */
  isHeading: boolean;
}

export interface Heading {
  start: number;
  /** set for headings that occupy their own line: offset just past the line */
  lineEnd: number | null;
  number: string | null;
  title: string;
  level: number;
}

const ABBREV = /(?:\b(?:e\.g|i\.e|U\.S|Inc|Ltd|Co|Corp|No|Sec|Art|vs|etc|LLC|Mr|Ms|Dr|St)\.)$/i;

const STANDALONE_HEADING =
  /^[ \t]*(?:(?:section|article)\s+)?(\d+(?:\.\d+)*)\.?[ \t]+([A-Z][A-Za-z ,&\-/()']{2,80}?)\.?[ \t]*$/i;
const INLINE_HEADING = /^[ \t]*(?:(?:section|article)\s+)?(\d+(?:\.\d+)*)\.?[ \t]+([A-Z][A-Za-z ,&\-/']{2,60}?)\.[ \t]+\S/;
const CAPS_HEADING = /^[ \t]*([A-Z][A-Z &,\-/]{3,60})[ \t]*$/;

export function findHeadings(text: string): Heading[] {
  const out: Heading[] = [];
  let offset = 0;
  for (const line of text.split("\n")) {
    let m = line.match(STANDALONE_HEADING);
    if (m && m[2] && m[2].split(/\s+/).length <= 8) {
      out.push({ start: offset, lineEnd: offset + line.length + 1, number: m[1] ?? null, title: m[2].trim(), level: (m[1] ?? "").split(".").length });
    } else if ((m = line.match(INLINE_HEADING)) && m[2] && m[2].split(/\s+/).length <= 7) {
      out.push({ start: offset, lineEnd: null, number: m[1] ?? null, title: m[2].trim(), level: (m[1] ?? "").split(".").length });
    } else if ((m = line.match(CAPS_HEADING)) && m[1] && m[1].trim().split(/\s+/).length <= 8) {
      out.push({ start: offset, lineEnd: offset + line.length + 1, number: null, title: titleCase(m[1].trim()), level: 1 });
    }
    offset += line.length + 1;
  }
  return out;
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

function headingLabel(h: Heading | undefined): string {
  if (!h) return "";
  return h.number ? `${h.number}. ${h.title}` : h.title;
}

/**
 * Sentence splitter that keeps character offsets into the original text, so every
 * finding can cite the exact source span. Handles wrapped lines from PDF extraction.
 */
export function splitSentences(text: string): Sentence[] {
  const headings = findHeadings(text);
  const headingStarts = new Set(headings.map((h) => h.start));
  const breaks: number[] = [0, ...headings.flatMap((h) => (h.lineEnd !== null ? [Math.min(h.lineEnd, text.length)] : []))];

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "\n") {
      // paragraph break, or next line begins a heading / list item
      const next = i + 1;
      if (text[next] === "\n" || headingStarts.has(next) || /^[ \t]*(?:\(?[a-z0-9]{1,3}\)|\d+(?:\.\d+)*\.)\s/i.test(text.slice(next, next + 8))) {
        breaks.push(next);
      }
      continue;
    }
    if (ch === "." || ch === "!" || ch === "?") {
      const after = text.slice(i + 1, i + 4);
      if (!/^\s+["'(“A-Z0-9]/.test(after)) continue;
      const before = text.slice(Math.max(0, i - 6), i + 1);
      if (ABBREV.test(before)) continue;
      // "9. Limitation" style list numbers at line start are headings, not sentence ends
      const lineStart = text.lastIndexOf("\n", i) + 1;
      if (/^[ \t]*(?:(?:section|article)\s+)?\d+(?:\.\d+)*$/i.test(text.slice(lineStart, i))) continue;
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j]!)) j++;
      breaks.push(j);
    }
  }
  breaks.push(text.length);

  const uniq = [...new Set(breaks)].sort((a, b) => a - b);
  const sentences: Sentence[] = [];
  let hIdx = -1;
  let parent: Heading | undefined;
  for (let k = 0; k < uniq.length - 1; k++) {
    let start = uniq[k]!;
    let end = uniq[k + 1]!;
    while (start < end && /\s/.test(text[start]!)) start++;
    while (end > start && /\s/.test(text[end - 1]!)) end--;
    if (end - start < 2) continue;
    while (hIdx + 1 < headings.length && headings[hIdx + 1]!.start <= start) {
      hIdx++;
      if (headings[hIdx]!.level <= 1) parent = headings[hIdx];
    }
    const current = headings[hIdx];
    const body = text.slice(start, end).replace(/\s+/g, " ");
    const isHeading = !!current && current.start <= start && body.replace(/\.$/, "").length <= headingLabel(current).length + 1;
    sentences.push({
      isHeading,
      start,
      end,
      text: text.slice(start, end).replace(/\s+/g, " "),
      heading: headingLabel(current),
      parentHeading: headingLabel(parent ?? current),
    });
  }
  return sentences;
}

export function cite(s: Sentence, text: string): Citation {
  const quote = text.slice(s.start, s.end);
  return { start: s.start, end: s.end, quote: quote.length > 600 ? quote.slice(0, 597) + "..." : quote };
}

const WORD_NUMBERS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fourteen: 14, fifteen: 15, eighteen: 18, twenty: 20, "twenty-four": 24,
  thirty: 30, "thirty-six": 36, forty: 40, "forty-eight": 48, "forty-five": 45, sixty: 60,
  "seventy-two": 72, ninety: 90, "one hundred twenty": 120, "one hundred eighty": 180,
};

export function parseNumberToken(tok: string): number | null {
  const t = tok.toLowerCase().trim();
  if (/^\d+(?:\.\d+)?$/.test(t)) return Number(t);
  return WORD_NUMBERS[t] ?? null;
}

/** Finds "<n> (<n>) <unit>" quantities, e.g. "seventy-two (72) hours", "30 days". */
export function quantities(s: string, unit: RegExp): number[] {
  const re = new RegExp(
    String.raw`\b([a-z]+(?:-[a-z]+)?|\d+(?:\.\d+)?)\s*(?:\((\d+(?:\.\d+)?)\)\s*)?(?:business\s+|calendar\s+)?` + unit.source,
    "gi",
  );
  const out: number[] = [];
  for (const m of s.matchAll(re)) {
    const n = m[2] ? Number(m[2]) : parseNumberToken(m[1] ?? "");
    if (n !== null && !Number.isNaN(n)) out.push(n);
  }
  return out;
}

/** Dollar amounts in USD; handles "$5,000,000", "$5 million", "$250k". */
export function dollars(s: string): number[] {
  const out: number[] = [];
  for (const m of s.matchAll(/(?:US)?\$\s?([\d,]+(?:\.\d+)?)\s*(million|m\b|thousand|k\b)?/gi)) {
    let n = Number((m[1] ?? "").replace(/,/g, ""));
    const mult = (m[2] ?? "").toLowerCase();
    if (mult === "million" || mult === "m") n *= 1_000_000;
    if (mult === "thousand" || mult === "k") n *= 1_000;
    if (!Number.isNaN(n)) out.push(n);
  }
  return out;
}
