/**
 * chunk.service.js — splits extracted Constitution text into Article-aware passages.
 *
 * Splitting strategy
 * ──────────────────
 * Recognizes Constitution structure without mislabeling prose, footnotes,
 * Table-of-Contents lines, Schedule sub-parts, or Appendix agreements:
 *   - Parts: uppercase `PART` + valid Constitution numeral (I–XXV, including IVA/IXA/IXB/XIVA)
 *   - Schedules: FIRST SCHEDULE … TWELFTH SCHEDULE (with optional leading `[`)
 *   - Articles: explicit `ARTICLE <num>` headings or numbered Constitution Articles
 *     (1–395 with optional letter suffix) that have a plausible title + marginal-note
 *     dash (`.—`, `.––`, `].—`, `.-`), including headings split across lines
 *   - Appendices (APPENDIX I–III) and Table of Contents (`CONTENTS`) are isolated
 *     so their internal numbered clauses/tables do not emit Constitution citations
 */

const MAX_CHARS = 1500; // hard cap per chunk (keeps AI context concise)
const MIN_CHARS = 60;   // flag chunks shorter than this

export const VALID_PART_NUMERALS = [
  "I", "II", "III", "IV", "IVA", "V", "VI", "VII", "VIII",
  "IX", "IXA", "IXB", "X", "XI", "XII", "XIII", "XIV", "XIVA",
  "XV", "XVI", "XVII", "XVIII", "XIX", "XX", "XXI", "XXII",
  "XXIII", "XXIV", "XXV",
];

const PART_NUMERAL_GROUP = VALID_PART_NUMERALS.join("|");

// ── heading patterns ──────────────────────────────────────────────────────────
const PART_RE = new RegExp(`^\\s*\\[?PART\\s+(${PART_NUMERAL_GROUP})\\]?\\s*$`);
const ARTICLE_RE = /^\s*\[?ARTICLE\s+(\d{1,3}[A-Z]?)\]?\s*$/;
const NUMBERED_ARTICLE_START_RE = /^\s*\[?(\d{1,3}[A-Z]?)\.(?:\s+(.*))?$/;
const CLAUSE_RE = /^\s*\((\d+|[a-z])\)\s+/;
const SCHEDULE_RE = /^\s*\[?(FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH|ELEVENTH|TWELFTH)\s+SCHEDULE\]?\s*$/i;
const CONTENTS_START_RE = /^\s*CONTENTS\s*$/;
const BODY_PREAMBLE_RE = /^\s*WE,\s+THE\s+PEOPLE\s+OF\s+INDIA\b/;
const APPENDIX_START_RE = /^\s*APPENDIX\s+(?:I|II|III)\b/;

// Marginal-note separators used after Constitution Article titles.
const MARGINAL_DASH_RE = /(?:\.|\]|\))\s*(?:—|––)|\.-/;
// Footnote/amendment body cues that can appear in multi-line amendment notes.
const FOOTNOTE_BODY_RE =
  /\b(?:w\.e\.f\.|ibid\.|notifn\.|omitted\s+by|ins\.\s+by|subs\.\s+by|added\s+by|repealed\s+by|re-lettered|words\s+and\s+letters)\b/i;

// ── noise detection ───────────────────────────────────────────────────────────
const NOISE_RE = /[░□▯]{3,}|\?{5,}|[\u{FFFD}]{3,}|(?:à¤|à¥){3,}/u;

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

  const id = match[1];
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
 * Split full extracted text into an array of passage objects.
 *
 * @param {string} fullText
 * @returns {Array<{text, citation, chunkIndex, flagged, flagReason}>}
 */
export function chunkConstitutionText(fullText) {
  const lines = fullText.split(/\r?\n/);
  const chunks = [];

  const state = {
    inContents:      false,
    inAppendix:      false,
    currentPart:     null,
    currentArticle:  null,
    currentClause:   null,
    currentSchedule: null,
  };
  let buffer    = [];
  let bufferLen = 0;

  function flush() {
    const text = buffer.join("\n").trim();
    buffer = [];
    bufferLen = 0;
    if (!text) return;

    const citation = {
      part:     state.currentPart,
      article:  state.currentArticle,
      clause:   state.currentClause,
      schedule: state.currentSchedule,
      raw:      buildRaw({
        part:     state.currentPart,
        article:  state.currentArticle,
        clause:   state.currentClause,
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

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const heading = detectHeading(lines, i, state);

    if (heading) {
      // Emit whatever we've accumulated so far before switching heading context.
      flush();

      if (heading.type === "contents_start") {
        state.inContents      = true;
        state.currentSchedule = null;
        state.currentPart     = null;
        state.currentArticle  = null;
        state.currentClause   = null;
      } else if (heading.type === "contents_end") {
        state.inContents = false;
      } else if (heading.type === "appendix_start") {
        state.inAppendix      = true;
        state.currentSchedule = null;
        state.currentPart     = null;
        state.currentArticle  = null;
        state.currentClause   = null;
      } else if (heading.type === "schedule") {
        state.currentSchedule = heading.value;
        state.currentPart     = null;
        state.currentArticle  = null;
        state.currentClause   = null;
      } else if (heading.type === "part") {
        state.currentSchedule = null;
        state.currentPart     = heading.value;
        state.currentArticle  = null;
        state.currentClause   = null;
      } else if (heading.type === "article") {
        state.currentArticle  = heading.value;
        state.currentClause   = null;
      }
    }

    // Track numeric clauses inside an article, only splitting when the buffer
    // would exceed MAX_CHARS so short articles stay whole as one useful passage.
    const clauseMatch = line.match(CLAUSE_RE);
    if (clauseMatch && state.currentArticle) {
      if (bufferLen + line.length > MAX_CHARS && buffer.length > 0) {
        flush();
      }
      if (buffer.length === 0 && /^\d+$/.test(clauseMatch[1])) {
        state.currentClause = clauseMatch[1];
      }
    }

    buffer.push(line);
    bufferLen += line.length + 1;

    // Hard-cap: emit if buffer exceeds MAX_CHARS.
    if (bufferLen > MAX_CHARS) {
      flush();
    }
  }

  flush(); // remainder
  return chunks;
}
