/**
 * chunk.js — splits extracted Constitution text into Article-aware passages.
 *
 * Splitting strategy
 * ──────────────────
 * The Constitution text has clear heading patterns:
 *   PART I  /  PART XII etc.
 *   ARTICLE 1  /  Article 19  /  19.  etc.
 *   SCHEDULE (FIRST SCHEDULE … TWELFTH SCHEDULE)
 *
 * We walk through lines, detecting heading boundaries and accumulating text.
 * When an accumulation exceeds MAX_CHARS we emit it even if no heading boundary
 * is found (safeguard). Each emitted chunk carries its last-seen citation context.
 *
 * Uncertain/unreadable passages are flagged when they:
 *   - Contain long runs of replacement chars (░ □ ▯ ?)
 *   - Are shorter than MIN_CHARS (likely a garbled fragment)
 *   - Contain obvious OCR noise patterns
 */

const MAX_CHARS = 1500; // hard cap per chunk (keeps AI context concise)
const MIN_CHARS = 60;   // flag chunks shorter than this

// ── heading patterns ──────────────────────────────────────────────────────────
const PART_RE     = /^\s*PART\s+((?:[IVXLCDM]+)|(?:\w+))\b/i;
const ARTICLE_RE  = /^\s*(?:ARTICLE|Art\.?)\s+(\d+[A-Z]?)\b/i;
const NUM_ART_RE  = /^\s*(\d{1,3}[A-Z]?)\.(?!\s*(?:Ins\.|Subs\.|Omitted|Rep\.|Added|See\b|Cf\.|Cl\.|Cls\.|Sub-clause|Sub-clauses|The\s+words|In\s+art))\s+/i;
const CLAUSE_RE   = /^\s*\((\d+|[a-z])\)\s+/;         // "(1) …" or "(a) …" sub-clause
const SCHEDULE_RE = /^\s*(FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH|ELEVENTH|TWELFTH)\s+SCHEDULE\b/i;

// ── noise detection ───────────────────────────────────────────────────────────
const NOISE_RE = /[░□▯]{3,}|\?{5,}|[\u{FFFD}]{3,}|(?:à¤|à¥){3,}/u;

function detectHeading(line, currentSchedule) {
  let m;
  if ((m = line.match(SCHEDULE_RE)))                     return { type: "schedule", value: m[1].toUpperCase() };
  if ((m = line.match(PART_RE)))                         return { type: "part",     value: m[1].toUpperCase() };
  if ((m = line.match(ARTICLE_RE)))                      return { type: "article",  value: m[1] };
  if (!currentSchedule && (m = line.match(NUM_ART_RE)))  return { type: "article",  value: m[1] };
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

  let currentPart     = null;
  let currentArticle  = null;
  let currentClause   = null;
  let currentSchedule = null;
  let buffer          = [];
  let bufferLen       = 0;

  function flush() {
    const text = buffer.join("\n").trim();
    buffer = [];
    bufferLen = 0;
    if (!text) return;

    const citation = {
      part:     currentPart,
      article:  currentArticle,
      clause:   currentClause,
      schedule: currentSchedule,
      raw:      buildRaw({ part: currentPart, article: currentArticle, clause: currentClause, schedule: currentSchedule }),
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

  for (const line of lines) {
    const heading = detectHeading(line, currentSchedule);

    if (heading) {
      // Emit whatever we've accumulated so far before switching heading context.
      flush();

      if (heading.type === "schedule") {
        currentSchedule = heading.value;
        currentPart     = null;
        currentArticle  = null;
        currentClause   = null;
      } else if (heading.type === "part") {
        currentSchedule = null;
        currentPart     = heading.value;
        currentArticle  = null;
        currentClause   = null;
      } else if (heading.type === "article") {
        currentArticle  = heading.value;
        currentClause   = null;
      }
    }

    // Track numeric clauses inside an article, only splitting when the buffer
    // would exceed MAX_CHARS so short articles stay whole as one useful passage.
    const clauseMatch = line.match(CLAUSE_RE);
    if (clauseMatch && currentArticle) {
      if (bufferLen + line.length > MAX_CHARS && buffer.length > 0) {
        flush();
      }
      if (buffer.length === 0 && /^\d+$/.test(clauseMatch[1])) {
        currentClause = clauseMatch[1];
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
