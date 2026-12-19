/**
 * Review export service — formats flagged RAG passages as RFC-4180 CSV
 * (with UTF-8 BOM for clean opening in Excel / LibreOffice / Google Sheets).
 *
 * Strictly read-only: never approves, unflags, or modifies any source or chunk.
 */

import RagSource from "../../models/rag/RagSource.model.js";
import RagChunk from "../../models/rag/RagChunk.model.js";

const CSV_HEADERS = [
  "Passage Number",
  "Part / Article / Schedule Label",
  "Part",
  "Article",
  "Clause",
  "Schedule",
  "Flag Reason",
  "Exact Extracted Text",
];

/**
 * Escape a single cell according to RFC 4180.
 * Preserves exact characters (including newlines) without altering the text.
 */
export function escapeCsvCell(value) {
  const str = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Build a UTF-8 BOM CSV string from an array of flagged chunk objects.
 *
 * @param {Array<{chunkIndex: number, citation?: object, flagReason?: string, text: string}>} flaggedChunks
 * @returns {string}
 */
export function buildFlaggedReviewCsv(flaggedChunks) {
  const rows = [CSV_HEADERS.map(escapeCsvCell).join(",")];

  for (const chunk of flaggedChunks) {
    const citation = chunk.citation || {};
    const row = [
      chunk.chunkIndex,
      citation.raw ?? "",
      citation.part ?? "",
      citation.article ?? "",
      citation.clause ?? "",
      citation.schedule ?? "",
      chunk.flagReason ?? "",
      chunk.text ?? "",
    ];
    rows.push(row.map(escapeCsvCell).join(","));
  }

  // Prepend UTF-8 BOM so Excel opens Unicode (em-dashes, quotes, etc.) properly.
  return `\uFEFF${rows.join("\r\n")}\r\n`;
}

/**
 * Fetch all flagged chunks for a source from MongoDB (read-only) and format as CSV.
 *
 * @param {string} sourceName
 * @returns {Promise<{ sourceId: string, count: number, csv: string }>}
 */
export async function generateFlaggedReviewCsvForSource(sourceName) {
  const source = await RagSource.findOne({ name: sourceName }, { _id: 1 }).lean();
  if (!source) {
    throw new Error(`Source "${sourceName}" not found. Run 01_ingest.js and 02_chunk.js first.`);
  }

  const flaggedChunks = await RagChunk.find(
    { sourceId: source._id, flagged: true },
    { chunkIndex: 1, citation: 1, flagReason: 1, text: 1, _id: 0 }
  )
    .sort({ chunkIndex: 1 })
    .lean();

  return {
    sourceId: source._id.toString(),
    count: flaggedChunks.length,
    csv: buildFlaggedReviewCsv(flaggedChunks),
  };
}
