/**
 * chunk.service.js — splits extracted Constitution text into Article-aware passages.
 *
 * Splitting & cleanup policy
 * ──────────────────────────
 * 1. PDF artifact cleanup (`cleanPdfLines`):
 *    - Strips running page headers (`<N> THE CONSTITUTION OF INDIA` + `(Part ...)` /
 *      `(<Ordinal> Schedule)`), blank-bounded standalone PDF page numbers (`1`–`500`),
 *      isolated superscript footnote markers (`1`, `2`, ``) preceding `[...]` / `* * *`,
 *      without removing numbered Articles, clauses, or Schedule items.
 * 2. Headings & boundaries:
 *    - Keeps Part/Chapter/section headings attached to the first Article of that Part
 *      instead of emitting heading-only chunks, while flushing at Part/Schedule/Appendix
 *      boundaries so context never leaks across sections. Source text is not rewritten.
 * 3. Bounded chunking & safe splits:
 *    - Targets `TARGET_MAX_CHARS` (1500) with a `HARD_MAX_CHARS` (2200) overflow ceiling
 *      so chunks remain well within the chatbot's `MAX_CONTEXT_CHARS` (3000) window
 *      and split at sentence, clause, or word boundaries instead of mid-phrase.
 *    - Assigns `citation.clause` only when the chunk corresponds to a single numeric
 *      clause (multi-clause or un-claused Article chunks keep `clause: null`).
 * 4. Editorial amendment footnotes:
 *    - Separated from constitutional provisions into distinct chunks labeled with
 *      `isNote: true`, `citation.raw` suffixed ` (Amendment Note)`, `flagged: true`, and
 *      `flagReason: AMENDMENT_NOTE_FLAG_REASON` so they are excluded from retrieval while
 *      preserved with an explicit audit reason (and the source PDF/text stay untouched).
 */

export const TARGET_MAX_CHARS = 1500; // preferred ceiling before seeking a safe boundary
export const HARD_MAX_CHARS = 2200;   // strict upper bound (< chatbot MAX_CONTEXT_CHARS = 3000)
const MIN_CHARS = 60;                 // flag chunks shorter than this

export const AMENDMENT_NOTE_FLAG_REASON =
  "Editorial amendment note excluded from provision retrieval; preserved for audit.";

export const VALID_PART_NUMERALS = [
  "I", "II", "III", "IV", "IVA", "V", "VI", "VII", "VIII",
  "IX", "IXA", "IXB", "X", "XI", "XII", "XIII", "XIV", "XIVA",
  "XV", "XVI", "XVII", "XVIII", "XIX", "XX", "XXI", "XXII",
  "XXIII", "XXIV", "XXV",
];

const PART_NUMERAL_GROUP = VALID_PART_NUMERALS.join("|");

// ── heading patterns ──────────────────────────────────────────────────────────
const PART_RE = new RegExp(`^\\s*\\[?PART\\s+(${PART_NUMERAL_GROUP})\\]?\\s*$`);
const ARTICLE_RE = /^\s*\[?ARTICLE\s+(\d{1,3}[A-Z]{0,2})\]?\s*$/;
const NUMBERED_ARTICLE_START_RE = /^\s*\[?(\d(?:\s?\d){0,2}(?:\s?[A-Z]){0,2})\s*\.(?:\s+(.*))?$/;
const CLAUSE_RE = /^\s*\((\d+|[a-z])\)\s+/;
const NUMERIC_CLAUSE_LINE_RE = /^\s*\((\d+)\)\s+/;
const INLINE_ARTICLE_CLAUSE_RE = /(?:\.|\]|\))\s*(?:—|––|\.-)\s*\((\d+)\)\s/;
const SCHEDULE_RE = /^\s*\[?(FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH|ELEVENTH|TWELFTH)\s+SCHEDULE\]?\s*$/i;
const CONTENTS_START_RE = /^\s*CONTENTS\s*$/;
const BODY_PREAMBLE_RE = /^\s*WE,\s+THE\s+PEOPLE\s+OF\s+INDIA\b/;
const APPENDIX_START_RE = /^\s*APPENDIX\s+(?:I|II|III)\b/;

// Marginal-note separators used after Constitution Article titles.
const MARGINAL_DASH_RE = /(?:\.|\]|\))\s*(?:—|––)|\.-/;
// Footnote/amendment body cues that can appear in multi-line amendment notes.
const FOOTNOTE_BODY_RE =
  /\b(?:w\.e\.f\.|ibid\.|notifn\.|omitted\s+by|ins\.\s+by|subs\.\s+by|added\s+by|repealed\s+by|re-lettered|words\s+and\s+letters)\b/i;

// ── PDF header/footer/superscript cleanup patterns ────────────────────────────
const RUNNING_HEADER_WITH_PAGE_RE = /^\s*\d{1,3}\s+THE CONSTITUTION OF INDIA\s*$/;
const RUNNING_HEADER_BARE_RE = /^\s*THE CONSTITUTION OF INDIA\s*$/;
const RUNNING_SUBHEADER_RE =
  /^\s*\((?:Part\s+[IVX]+[A-B]?\.?\s*[—–-][^)]*|(?:First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth|Ninth|Tenth|Eleventh|Twelfth)\s+Schedule|Appendix\s+[IVX]+(?:\s*[—–-][^)]*)?)\)\s*$/i;
const STANDALONE_INT_RE = /^\s*\d{1,3}\s*$/;
const PUA_ASTERISK_RE = /^\s*\uF02A+\d{0,2}\s*$/;

// ── editorial amendment footnote patterns ─────────────────────────────────────
const NUMBERED_FOOTNOTE_START_RE = /^\s*\d{1,2}\.\s*(.*)$/;
const NUMBERED_FOOTNOTE_LEAD_RE =
  /^(?:Ins\.|Subs\.|Added|Omitted|Rep\.|Repealed|Re-?numbered|Re-?lettered|Substituted|Inserted|Cl\.|Cls\.|Sub-clause|Sub-heading|Heading|Art\.|Arts\.|The\s+(?:words|word|letter|letters|figures|figure|brackets|entries|entry|proviso|Explanation|marginal\s+heading|first|second|third|fourth|fifth|article|clause)|(?:First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth|Ninth|Tenth|Eleventh|Twelfth)\s+Schedule\s+(?:added|omitted|ins\.|subs\.)|Section|Entry|See\s+|For\s+|Earlier|Original|Paragraph|Para\.|In\s+(?:cl\.|sub-clause|its\s+application|art\.|para|entry)|Word|Letter|Figure|Proviso|Explanation|This\s+(?:article|clause|Schedule))/i;
const FOOTNOTE_CITATION_SIGNAL_RE =
  /\b(?:Amendment\)|Amendment\s+Act|Act,?\s*\d{4}|w\.e\.f\.|ibid\.|notifn\.|s\.\s*\d+|ss\.\s*\d+|art\.\s*\d+|arts\.\s*\d+|cl\.\s*\(\d+|with\s+retrospective\s+effect|omitted\s+by|ins\.\s+by|subs\.\s+by|added\s+by|repealed\s+by|split-line\s+footnote)\b/i;
const ORPHAN_FOOTNOTE_TAIL_RE =
  /^\s*(?:(?:s\.|ss\.|art\.|arts\.|cl\.|cls\.|sch\.)\s*\d*[^a-zA-Z]*\(?w\.e\.f\.\s*[\d-]+\)?|w\.e\.f\.\s*[\d-]+\)?)[.;]?\s*$/i;
const ASTERISK_FOOTNOTE_RE =
  /^\s*[*]\s*(?:Cl\.|Cls\.|Omitted\s+by|Ins\.\s+by|Subs\.\s+by|Added\s+by|See\s+|Not\s+in\s+force|In\s+its\s+application)\b/i;

// ── boundary & noise detection ────────────────────────────────────────────────
const SENTENCE_END_RE = /[.?!]["”'\])]*\s*$/;
const SECONDARY_BOUNDARY_RE = /[;:]["”'\])]*\s*$/;
const CHAPTER_HEADING_RE = /^\s*CHAPTER\s+[IVXLCDM]+\b/i;
const ALL_CAPS_HEADING_RE = /^[A-Z][A-Z\s,.'’&-]{2,88}$/;
const SMALL_HEADING_WORDS = new Set([
  "a", "an", "and", "as", "at", "between", "by", "certain", "for", "from",
  "in", "into", "its", "of", "on", "or", "other", "relating", "respect",
  "such", "the", "to", "under", "with",
]);
const NOISE_RE = /[░□▯]{3,}|\?{5,}|[\u{FFFD}]{3,}|(?:à¤|à¥){3,}/u;

function isSectionOrChapterHeading(line) {
  const t = line.trim();
  if (!t || t.length > 90) return false;
  if (CHAPTER_HEADING_RE.test(t) || PART_RE.test(t)) return true;
  if (!/^[A-Z]/.test(t)) return false;
  if (/[0-9[\]()""“”'']/.test(t)) return false;
  if (/[.;:?!,\])—–*]$/.test(t)) return false;
  if (ALL_CAPS_HEADING_RE.test(t)) return true;

  const words = t.split(/\s+/);
  if (words.length > 10) return false;
  return words.every((word, idx) => {
    const clean = word.replace(/^[-'’]+|[-'’,&]+$/g, "");
    if (!clean) return true;
    if (/^[A-Z]/.test(clean)) return true;
    return idx > 0 && SMALL_HEADING_WORDS.has(clean.toLowerCase());
  });
}

/**
 * Separate trailing Constitution Chapter/topic subheadings (e.g.
 * `Right to Constitutional Remedies` or `CHAPTER V.—THE HIGH COURTS IN THE STATES`)
 * from the tail of `buffer` so they attach to the upcoming Article instead of
 * emitting a heading-only chunk or polluting the previous Article.
 */
function splitTrailingHeadingEntries(buffer) {
  let firstHeadingIdx = -1;
  let seenNonBlank = false;

  for (let idx = buffer.length - 1; idx >= 0; idx--) {
    const text = buffer[idx].text;
    if (text.trim() === "") continue;
    if (!isSectionOrChapterHeading(text)) break;
    firstHeadingIdx = idx;
    seenNonBlank = true;
  }

  if (!seenNonBlank || firstHeadingIdx === -1) {
    return { prefix: buffer, carried: [] };
  }

  // Only carry headings forward when preceded by start-of-buffer or a completed
  // sentence/bracket/asterisk boundary so wrapped lowercase/clause prose never shifts.
  let prevNonBlankIdx = -1;
  for (let idx = firstHeadingIdx - 1; idx >= 0; idx--) {
    if (buffer[idx].text.trim() !== "") {
      prevNonBlankIdx = idx;
      break;
    }
  }
  if (prevNonBlankIdx !== -1) {
    const prevTrimmed = buffer[prevNonBlankIdx].text.trimEnd();
    const prevEndsCleanly =
      buffer[prevNonBlankIdx].endsSentence || /[.\]*)]\s*$/.test(prevTrimmed);
    if (!prevEndsCleanly) {
      return { prefix: buffer, carried: [] };
    }
  }

  const rawCarried = buffer.slice(firstHeadingIdx);
  const firstCarriedNonBlank = rawCarried.findIndex((e) => e.text.trim() !== "");
  const carried =
    firstCarriedNonBlank === -1
      ? []
      : rawCarried.slice(firstCarriedNonBlank).map((e) => ({
          ...e,
          openedClause: null,
          clauseBeforeLine: null,
        }));

  const carriedLen = carried.reduce((sum, e) => sum + e.text.length + 1, 0);
  if (carried.length === 0 || carriedLen >= HARD_MAX_CHARS / 2) {
    return { prefix: buffer, carried: [] };
  }

  return { prefix: buffer.slice(0, firstHeadingIdx), carried };
}

function findNextNonEmptyIndex(lines, startIdx) {
  for (let j = startIdx; j < lines.length; j++) {
    if (lines[j].trim() !== "") return j;
  }
  return -1;
}

function findPrevNonEmptyIndex(lines, startIdx) {
  for (let j = startIdx; j >= 0; j--) {
    if (lines[j].trim() !== "") return j;
  }
  return -1;
}

/**
 * Strip unmistakable PDF pagination/header/superscript artifacts before chunking.
 * Keeps numbered Articles, clauses, Schedule entries, and ordinary numbers intact.
 *
 * @param {string[]} lines
 * @returns {string[]}
 */
export function cleanPdfLines(lines) {
  const removed = new Array(lines.length).fill(false);

  // Pass 1: running page headers, Wingdings footnote glyphs, and parenthetical subheaders.
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    if (PUA_ASTERISK_RE.test(trimmed)) {
      removed[i] = true;
      continue;
    }

    if (RUNNING_HEADER_WITH_PAGE_RE.test(trimmed)) {
      removed[i] = true;
      const nextIdx = findNextNonEmptyIndex(lines, i + 1);
      if (nextIdx !== -1 && nextIdx <= i + 2 && RUNNING_SUBHEADER_RE.test(lines[nextIdx])) {
        removed[nextIdx] = true;
      }
      continue;
    }

    if (RUNNING_HEADER_BARE_RE.test(trimmed)) {
      const nextIdx = findNextNonEmptyIndex(lines, i + 1);
      if (nextIdx !== -1 && nextIdx <= i + 2 && RUNNING_SUBHEADER_RE.test(lines[nextIdx])) {
        removed[i] = true;
        removed[nextIdx] = true;
      }
      continue;
    }

    if (RUNNING_SUBHEADER_RE.test(trimmed)) {
      const prevRawBlank = i === 0 || lines[i - 1].trim() === "";
      const nextRawBlank = i === lines.length - 1 || lines[i + 1].trim() === "";
      if (prevRawBlank || nextRawBlank || removed[i - 1]) {
        removed[i] = true;
      }
    }
  }

  // Pass 2: standalone PDF page numbers & isolated superscript footnote markers.
  for (let i = 0; i < lines.length; i++) {
    if (removed[i]) continue;
    const trimmed = lines[i].trim();
    if (!STANDALONE_INT_RE.test(trimmed)) continue;

    const num = parseInt(trimmed, 10);
    if (num < 1 || num > 500) continue;

    const nextIdx = findNextNonEmptyIndex(lines, i + 1);
    const nextNonEmpty = nextIdx !== -1 ? lines[nextIdx].trim() : "";

    // Preserve split ordinal tokens such as "10\nth".
    if (/^(?:st|nd|rd|th)\b/i.test(nextNonEmpty)) continue;

    const prevIdx = findPrevNonEmptyIndex(lines, i - 1);
    const prevNonEmpty = prevIdx !== -1 ? lines[prevIdx].trim() : "";

    // Isolated superscript marker (1..30) preceding bracketed amendment text, `* * *`,
    // or a headed numbered provision (`32A. [...]`, `31D. [...]`, etc.).
    const precedesSuperscriptTarget =
      /^\[/.test(nextNonEmpty) ||
      /^\*\s*\*/.test(nextNonEmpty) ||
      (nextIdx !== -1 &&
        (prevNonEmpty === "" || /[.\])]$/.test(prevNonEmpty)) &&
        matchNumberedArticleHeading(lines, nextIdx) !== null);

    if (num <= 30 && precedesSuperscriptTarget) {
      removed[i] = true;
      continue;
    }

    const prevBlankOrRemoved =
      i === 0 || lines[i - 1].trim() === "" || removed[i - 1];
    const nextBlankOrRemoved =
      i === lines.length - 1 || lines[i + 1].trim() === "" || removed[i + 1];

    const prevLooksLikeFootnoteEnd =
      /(?:w\.e\.f\.|ibid\.|Amendment\)|Act,\s*\d{4})[^.\n]*[.)]\s*$/i.test(prevNonEmpty) ||
      ORPHAN_FOOTNOTE_TAIL_RE.test(prevNonEmpty);

    // Standalone PDF page number or EOF isolated superscript after a page break.
    if (
      (prevBlankOrRemoved || prevLooksLikeFootnoteEnd) &&
      (nextBlankOrRemoved ||
        RUNNING_HEADER_WITH_PAGE_RE.test(nextNonEmpty) ||
        RUNNING_SUBHEADER_RE.test(nextNonEmpty))
    ) {
      removed[i] = true;
    }
  }

  return lines.filter((_, idx) => !removed[idx]);
}

/**
 * Determine whether line `idx` begins a plausible numbered Constitution Article
 * heading (e.g. `21. Protection of life...—`, `[21A. Right to education.—`,
 * `300A. Persons not to be deprived...—`, or split-line `368.\n1\n[Power...].—`).
 * Rejects numbered footnotes (`2. Ins. by...`, `1. Subs. by...`, `3. Omitted...`)
 * and multi-line footnote fragments without relying on an exhaustive exclusion list.
 */
function matchNumberedArticleHeading(lines, idx) {
  const match = lines[idx].match(NUMBERED_ARTICLE_START_RE);
  if (!match) return null;

  const id = match[1].replace(/\s+/g, "");
  const numericPart = parseInt(id, 10);
  if (numericPart < 1 || numericPart > 395) return null;

  let titleBuf = (match[2] || "").trim();

  // Look ahead across up to 4 non-empty lines if the marginal-note separator is
  // wrapped across lines (e.g., `368.\n1\n[Power of Parliament...].—`).
  if (!MARGINAL_DASH_RE.test(titleBuf)) {
    for (let j = idx + 1; j < lines.length && j <= idx + 4 && titleBuf.length < 180; j++) {
      const nextLine = lines[j].trim();
      if (!nextLine) break;
      // Skip a standalone superscript footnote marker line immediately after the number.
      if (/^\d{1,2}$/.test(nextLine) && !titleBuf) continue;
      titleBuf = titleBuf ? `${titleBuf} ${nextLine}` : nextLine;
      if (MARGINAL_DASH_RE.test(titleBuf)) break;
    }
  }

  const dashIdx = titleBuf.search(MARGINAL_DASH_RE);
  if (dashIdx <= 0 || dashIdx > 160) return null;

  const titlePrefix = titleBuf.slice(0, dashIdx).trim();
  // Real Article titles start with an uppercase letter (optionally preceded by `[`)
  // and do not contain amendment-note citation text before the marginal dash.
  if (!/^\[?[A-Z]/.test(titlePrefix)) return null;
  if (FOOTNOTE_BODY_RE.test(titlePrefix)) return null;

  return id;
}

function detectHeading(lines, idx, state) {
  const line = lines[idx];
  let m;

  if (CONTENTS_START_RE.test(line)) {
    return { type: "contents_start" };
  }
  if (state.inContents) {
    if (BODY_PREAMBLE_RE.test(line)) {
      return { type: "contents_end" };
    }
    return null;
  }

  if (APPENDIX_START_RE.test(line)) {
    return { type: "appendix_start" };
  }
  if (state.inAppendix) {
    return null;
  }

  if ((m = line.match(SCHEDULE_RE))) {
    return { type: "schedule", value: m[1].toUpperCase() };
  }

  if ((m = line.match(PART_RE))) {
    // Sixth Schedule's Tribal Areas table uses `PART I`, `PART II`, etc.
    // Keep those scoped to the Sixth Schedule rather than resetting to Part I.
    if (state.currentSchedule === "SIXTH") return null;
    return { type: "part", value: m[1] };
  }

  if (state.currentSchedule) {
    return null;
  }

  if ((m = line.match(ARTICLE_RE))) {
    return { type: "article", value: m[1] };
  }

  const numberedArticleId = matchNumberedArticleHeading(lines, idx);
  if (numberedArticleId) {
    return { type: "article", value: numberedArticleId };
  }

  return null;
}

function buildRaw({ part, article, clause, schedule }) {
  const parts = [];
  if (schedule) parts.push(`${schedule} Schedule`);
  if (part)     parts.push(`Part ${part}`);
  if (article)  parts.push(`Article ${article}`);
  if (clause)   parts.push(`cl. (${clause})`);
  return parts.join(", ") || null;
}

function isNoisy(text) {
  return NOISE_RE.test(text);
}

/**
 * Determine whether `idx` starts a bottom-of-page editorial amendment footnote block
 * (e.g. `1. Ins. by...`, `1. Eleventh Schedule added by...`, or an orphaned `s. 4 (w.e.f. ...).` tail).
 */
function isFootnoteStart(lines, idx, state) {
  if (state.inContents || state.inAppendix) return false;
  if (matchNumberedArticleHeading(lines, idx)) return false;

  const line = lines[idx];
  if (ORPHAN_FOOTNOTE_TAIL_RE.test(line)) return true;
  if (ASTERISK_FOOTNOTE_RE.test(line)) return true;

  const numMatch = line.match(NUMBERED_FOOTNOTE_START_RE);
  if (!numMatch || line.trim().startsWith("[")) return false;

  let combined = numMatch[1].trim();
  for (let j = idx + 1; j < lines.length && j <= idx + 4; j++) {
    const nextTrimmed = lines[j].trim();
    if (!nextTrimmed) break;
    if (PART_RE.test(nextTrimmed) || SCHEDULE_RE.test(nextTrimmed)) break;
    combined = combined ? `${combined} ${nextTrimmed}` : nextTrimmed;
  }

  if (!NUMBERED_FOOTNOTE_LEAD_RE.test(combined)) return false;
  return FOOTNOTE_CITATION_SIGNAL_RE.test(combined);
}

function consumeFootnoteBlock(lines, startIdx, state) {
  const block = [lines[startIdx]];
  let endIdx = startIdx;

  for (let j = startIdx + 1; j < lines.length; j++) {
    const line = lines[j];
    const trimmed = line.trim();
    if (!trimmed) break;
    if (detectHeading(lines, j, state)) break;
    if (NUMERIC_CLAUSE_LINE_RE.test(line)) break;
    block.push(line);
    endIdx = j;
  }

  return { noteText: block.join("\n").trim(), endIdx };
}

/**
 * Split a single unbroken overlong string (> hardMax) on sentence, clause, or
 * whitespace boundaries so no chunk breaks mid-word.
 */
function splitOverlongSegment(text, hardMax) {
  const parts = [];
  let remaining = text.trim();

  while (remaining.length > hardMax) {
    const window = remaining.slice(0, hardMax);
    let splitAt = -1;

    // Prefer sentence terminators after MIN_CHARS, then secondary punctuation, then whitespace.
    const sentenceMatches = [...window.matchAll(/[.?!]["”'\])]*(?=\s|$)/g)];
    if (sentenceMatches.length > 0) {
      const last = sentenceMatches[sentenceMatches.length - 1];
      if (last.index >= MIN_CHARS) {
        splitAt = last.index + last[0].length;
      }
    }

    if (splitAt === -1) {
      const secondaryMatches = [...window.matchAll(/[;:]["”'\])]*(?=\s|$)/g)];
      if (secondaryMatches.length > 0) {
        const last = secondaryMatches[secondaryMatches.length - 1];
        if (last.index >= MIN_CHARS) {
          splitAt = last.index + last[0].length;
        }
      }
    }

    if (splitAt === -1) {
      const lastSpace = window.lastIndexOf(" ");
      splitAt = lastSpace > 0 ? lastSpace : hardMax;
    }

    parts.push(remaining.slice(0, splitAt).trim());
    remaining = remaining.slice(splitAt).trim();
  }

  if (remaining) {
    parts.push(remaining);
  }
  return parts;
}

/**
 * Assign `citation.clause` only when the emitted chunk maps cleanly to a single numeric clause.
 */
function computeChunkClause(entries, state) {
  if (!state.currentArticle || state.currentSchedule) return null;

  const openedClauses = [];
  for (const entry of entries) {
    if (entry.openedClause && !openedClauses.includes(entry.openedClause)) {
      openedClauses.push(entry.openedClause);
    }
  }

  if (openedClauses.length >= 2) return null;

  if (openedClauses.length === 1) {
    const targetClause = openedClauses[0];
    for (const entry of entries) {
      if (entry.openedClause === targetClause) break;
      if (
        entry.text.trim() !== "" &&
        entry.clauseBeforeLine !== null &&
        entry.clauseBeforeLine !== targetClause
      ) {
        return null;
      }
    }
    return targetClause;
  }

  // Continuation chunk with no newly opened clause: assign only if all text continues one clause.
  let continuedClause = null;
  for (const entry of entries) {
    if (entry.text.trim() === "") continue;
    if (!entry.clauseBeforeLine) return null;
    if (continuedClause === null) {
      continuedClause = entry.clauseBeforeLine;
    } else if (continuedClause !== entry.clauseBeforeLine) {
      return null;
    }
  }
  return continuedClause;
}

/**
 * Find the safest line index <= buffer.length - 1 to split `buffer` before adding
 * an overflow line, preferring sentence boundaries, then secondary boundaries (`;`, `:`),
 * then clause starts or blank lines.
 */
function findSafeBufferSplitIndex(buffer) {
  let minJoin = MIN_CHARS;

  for (let pass = 0; pass < 3; pass++) {
    let runningLen = 0;
    let bestIdx = -1;
    let candidateLen = 0;

    for (let k = 0; k < buffer.length - 1; k++) {
      runningLen += buffer[k].text.length + 1;
      if (runningLen < minJoin) continue;

      const entry = buffer[k];
      const nextEntry = buffer[k + 1];
      const isGood =
        pass === 0
          ? entry.endsSentence
          : pass === 1
            ? entry.endsSecondary || (nextEntry && CLAUSE_RE.test(nextEntry.text))
            : entry.text.trim() === "" || !/[-\u2010]$/.test(entry.text.trimEnd());

      if (isGood && runningLen <= HARD_MAX_CHARS) {
        bestIdx = k;
        candidateLen = runningLen;
      }
    }

    if (bestIdx !== -1 && candidateLen >= minJoin) {
      return bestIdx;
    }
    minJoin = 1;
  }

  return buffer.length - 1;
}

/**
 * Split full extracted text into an array of passage objects.
 *
 * @param {string} fullText
 * @returns {Array<{text, citation, chunkIndex, flagged, flagReason, isNote?: boolean}>}
 */
export function chunkConstitutionText(fullText) {
  const rawLines = fullText.split(/\r?\n/);
  const lines = cleanPdfLines(rawLines);
  const chunks = [];

  const state = {
    inContents:      false,
    inAppendix:      false,
    currentPart:     null,
    currentArticle:  null,
    currentSchedule: null,
  };

  let activeClause = null;
  let articleStartLineIdx = -1;
  let buffer = [];
  let bufferLen = 0;

  function recomputeBufferLen() {
    bufferLen = buffer.reduce((sum, entry) => sum + entry.text.length + 1, 0);
  }

  function emitProvisionEntries(entries) {
    const text = entries.map((e) => e.text).join("\n").trim();
    if (!text) return;

    const clause = computeChunkClause(entries, state);
    const citation = {
      part:     state.currentPart,
      article:  state.currentArticle,
      clause,
      schedule: state.currentSchedule,
      raw:      buildRaw({
        part:     state.currentPart,
        article:  state.currentArticle,
        clause,
        schedule: state.currentSchedule,
      }),
    };

    let flagged    = false;
    let flagReason = null;

    if (text.length < MIN_CHARS) {
      flagged    = true;
      flagReason = "Passage too short — possible extraction artefact.";
    } else if (isNoisy(text)) {
      flagged    = true;
      flagReason = "Passage contains unreadable characters — needs human review.";
    }

    chunks.push({
      text,
      citation,
      chunkIndex: chunks.length,
      flagged,
      flagReason,
    });
  }

  function flushAll() {
    if (buffer.length === 0) return;
    const entries = buffer;
    buffer = [];
    bufferLen = 0;
    emitProvisionEntries(entries);
  }

  function emitNoteChunk(noteText) {
    if (!noteText) return;
    const baseRaw = buildRaw({
      part:     state.currentPart,
      article:  state.currentArticle,
      clause:   null,
      schedule: state.currentSchedule,
    });

    chunks.push({
      text: noteText,
      citation: {
        part:     state.currentPart,
        article:  state.currentArticle,
        clause:   null,
        schedule: state.currentSchedule,
        raw:      baseRaw ? `${baseRaw} (Amendment Note)` : "Amendment Note",
      },
      chunkIndex: chunks.length,
      flagged:    true,
      isNote:     true,
      flagReason: AMENDMENT_NOTE_FLAG_REASON,
    });
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const heading = detectHeading(lines, i, state);

    if (heading) {
      // Keep leading Part headings or immediately preceding Chapter/topic subheadings
      // attached as context for the upcoming Article rather than emitting heading-only chunks.
      const keepPartHeadingWithFirstArticle =
        heading.type === "article" &&
        state.currentPart !== null &&
        state.currentArticle === null &&
        state.currentSchedule === null &&
        !state.inContents &&
        !state.inAppendix &&
        buffer.length > 0 &&
        bufferLen < HARD_MAX_CHARS / 2;

      if (keepPartHeadingWithFirstArticle) {
        // Carry buffer forward as-is to the first Article of this Part.
      } else if (
        heading.type === "article" &&
        state.currentArticle !== null &&
        state.currentSchedule === null &&
        !state.inContents &&
        !state.inAppendix &&
        buffer.length > 0
      ) {
        const { prefix, carried } = splitTrailingHeadingEntries(buffer);
        buffer = [];
        bufferLen = 0;
        if (prefix.length > 0) {
          emitProvisionEntries(prefix);
        }
        if (carried.length > 0) {
          buffer = carried;
          recomputeBufferLen();
        }
      } else {
        flushAll();
      }

      if (heading.type === "contents_start") {
        state.inContents      = true;
        state.currentSchedule = null;
        state.currentPart     = null;
        state.currentArticle  = null;
        activeClause          = null;
      } else if (heading.type === "contents_end") {
        state.inContents = false;
      } else if (heading.type === "appendix_start") {
        state.inAppendix      = true;
        state.currentSchedule = null;
        state.currentPart     = null;
        state.currentArticle  = null;
        activeClause          = null;
      } else if (heading.type === "schedule") {
        state.currentSchedule = heading.value;
        state.currentPart     = null;
        state.currentArticle  = null;
        activeClause          = null;
      } else if (heading.type === "part") {
        state.currentSchedule = null;
        state.currentPart     = heading.value;
        state.currentArticle  = null;
        activeClause          = null;
      } else if (heading.type === "article") {
        state.currentArticle  = heading.value;
        activeClause          = null;
        articleStartLineIdx   = i;
      }
    } else if (isFootnoteStart(lines, i, state)) {
      const { noteText, endIdx } = consumeFootnoteBlock(lines, i, state);
      flushAll();
      for (const notePart of splitOverlongSegment(noteText, HARD_MAX_CHARS)) {
        emitNoteChunk(notePart);
      }
      i = endIdx;
      continue;
    }

    // Determine whether this line opens a numeric clause inside an Article.
    let openedClause = null;
    if (state.currentArticle && !state.currentSchedule) {
      const lineClauseMatch = line.match(NUMERIC_CLAUSE_LINE_RE);
      if (lineClauseMatch) {
        openedClause = lineClauseMatch[1];
      } else if (heading?.type === "article" || (i - articleStartLineIdx >= 0 && i - articleStartLineIdx <= 3 && activeClause === null)) {
        const inlineClauseMatch = line.match(INLINE_ARTICLE_CLAUSE_RE);
        if (inlineClauseMatch) {
          openedClause = inlineClauseMatch[1];
        }
      }
    }

    // Split cleanly before a new clause line when past TARGET_MAX_CHARS and prior text ends cleanly.
    const clauseMatch = line.match(CLAUSE_RE);
    if (clauseMatch && state.currentArticle && buffer.length > 0 && bufferLen >= 300) {
      const lastEntry = [...buffer].reverse().find((e) => e.text.trim() !== "");
      const priorEndsCleanly =
        lastEntry &&
        (lastEntry.endsSentence ||
          lastEntry.endsSecondary ||
          /[:—]\s*$/.test(lastEntry.text.trimEnd()));

      if (
        bufferLen + line.length + 1 > TARGET_MAX_CHARS &&
        (priorEndsCleanly || bufferLen + line.length + 1 > HARD_MAX_CHARS)
      ) {
        flushAll();
      }
    }

    // Handle a single line exceeding HARD_MAX_CHARS by splitting at sentence/word boundaries.
    if (line.length > HARD_MAX_CHARS) {
      flushAll();
      const clauseBeforeLine = activeClause;
      if (openedClause) activeClause = openedClause;
      const segments = splitOverlongSegment(line, HARD_MAX_CHARS);
      segments.forEach((seg, idx) => {
        emitProvisionEntries([
          {
            text:             seg,
            endsSentence:     SENTENCE_END_RE.test(seg),
            endsSecondary:    SECONDARY_BOUNDARY_RE.test(seg),
            openedClause:     idx === 0 ? openedClause : null,
            clauseBeforeLine: idx === 0 ? clauseBeforeLine : (openedClause || clauseBeforeLine),
          },
        ]);
      });
      continue;
    }

    // Enforce HARD_MAX_CHARS ceiling by backtracking to the best safe sentence/clause split.
    while (buffer.length > 0 && bufferLen + line.length + 1 > HARD_MAX_CHARS) {
      const splitIdx = findSafeBufferSplitIndex(buffer);
      const head = buffer.slice(0, splitIdx + 1);
      buffer = buffer.slice(splitIdx + 1);
      recomputeBufferLen();
      emitProvisionEntries(head);
    }

    const clauseBeforeLine = activeClause;
    if (openedClause) {
      activeClause = openedClause;
    }

    const endsSentence = SENTENCE_END_RE.test(line);
    const endsSecondary = SECONDARY_BOUNDARY_RE.test(line);

    buffer.push({
      text: line,
      endsSentence,
      endsSecondary,
      openedClause,
      clauseBeforeLine,
    });
    bufferLen += line.length + 1;

    // When past TARGET_MAX_CHARS, flush only at a safe sentence (or late secondary) boundary.
    if (
      (bufferLen >= TARGET_MAX_CHARS && endsSentence) ||
      (bufferLen >= TARGET_MAX_CHARS + 350 && endsSecondary)
    ) {
      flushAll();
    }
  }

  flushAll(); // remainder

  // Single-chunk Articles (not split across clauses) do not need a redundant `cl. (1)` suffix.
  const articleCounts = new Map();
  for (const ch of chunks) {
    if (!ch.isNote && ch.citation.article && !ch.citation.schedule) {
      const key = `${ch.citation.part || ""}:${ch.citation.article}`;
      articleCounts.set(key, (articleCounts.get(key) || 0) + 1);
    }
  }
  for (const ch of chunks) {
    if (!ch.isNote && ch.citation.clause === "1" && ch.citation.article && !ch.citation.schedule) {
      const key = `${ch.citation.part || ""}:${ch.citation.article}`;
      if (articleCounts.get(key) === 1) {
        ch.citation.clause = null;
        ch.citation.raw = buildRaw(ch.citation);
      }
    }
  }

  return chunks;
}
