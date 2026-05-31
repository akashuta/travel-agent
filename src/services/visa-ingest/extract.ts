import type { RawRow } from './types.js';

const MAX_ROWS = 250;
const MAX_CELLS = 8;
const MAX_CELL_LEN = 500;

const WIKITABLE_RE = /<table[^>]*class="[^"]*wikitable[^"]*"[^>]*>([\s\S]*?)<\/table>/gi;
const TR_RE = /<tr[\s\S]*?<\/tr>/gi;
const HEADER_CELL_RE = /<th[^>]*>([\s\S]*?)<\/th>/gi;
const DATA_CELL_RE = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
const FIRST_LINK_RE = /<a[^>]*>([\s\S]*?)<\/a>/i;
const SUP_RE = /<sup\b[^>]*>[\s\S]*?<\/sup>/gi;
const TAG_RE = /<[^>]*>/g;
const FOOTNOTE_RE = /\[\s*[\w-]+\s*\]/g;
const ENTITY_RE = /&(?:#x?[0-9a-f]+|[a-z]+);/gi;
const WS_RE = /\s+/g;

const decodeBasicEntities = (s: string): string =>
  s
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(ENTITY_RE, ' ');

const stripText = (html: string): string =>
  decodeBasicEntities(html.replace(SUP_RE, ' ').replace(TAG_RE, ' '))
    .replace(FOOTNOTE_RE, ' ')
    .replace(WS_RE, ' ')
    .trim();

const cap = (s: string): string => (s.length > MAX_CELL_LEN ? s.slice(0, MAX_CELL_LEN) : s);

const trMatches = (tableInner: string): readonly string[] =>
  tableInner.match(TR_RE) ?? [];

const headerTexts = (tr: string): readonly string[] =>
  Array.from(tr.matchAll(HEADER_CELL_RE), (m) => stripText(m[1] ?? ''));

const cellTexts = (tr: string): readonly string[] =>
  Array.from(tr.matchAll(DATA_CELL_RE), (m) => cap(stripText(m[1] ?? ''))).slice(0, MAX_CELLS);

const isHeaderRow = (tr: string): boolean => /<th[^>]*>/i.test(tr) && !/<td[^>]*>/i.test(tr);

const isVisaHeader = (cells: readonly string[]): boolean => {
  const joined = cells.join(' | ').toLowerCase();
  return joined.includes('country') && (joined.includes('visa') || joined.includes('entry requirement'));
};

const firstWikitable = (html: string): string | null => {
  for (const match of html.matchAll(WIKITABLE_RE)) {
    const inner = match[1] ?? '';
    const headerRow = trMatches(inner).find(isHeaderRow);
    if (headerRow && isVisaHeader(headerTexts(headerRow))) return inner;
  }
  return null;
};

const destinationName = (firstCellHtml: string): string => {
  const linkMatch = FIRST_LINK_RE.exec(firstCellHtml);
  const inner = linkMatch?.[1] ?? firstCellHtml;
  return cap(stripText(inner));
};

const toRow = (tr: string, sourceUrl: string): RawRow | null => {
  const cellHtmls = Array.from(tr.matchAll(DATA_CELL_RE)).map((m) => m[1] ?? '');
  if (cellHtmls.length === 0) return null;
  const name = destinationName(cellHtmls[0] ?? '');
  if (name.length === 0) return null;
  const rawCells = cellTexts(tr);
  return { destinationName: name, rawCells, sourceUrl };
};

export const extractWikitableRows = (html: string, sourceUrl: string): readonly RawRow[] => {
  const inner = firstWikitable(html);
  if (!inner) return [];
  const rows = trMatches(inner)
    .filter((tr) => !isHeaderRow(tr))
    .map((tr) => toRow(tr, sourceUrl))
    .filter((r): r is RawRow => r !== null);
  return rows.slice(0, MAX_ROWS);
};
