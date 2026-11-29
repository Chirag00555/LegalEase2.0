/**
 * Retrieval service — finds the most relevant approved RAG chunks for a query.
 *
 * Strategy: cosine similarity between query embedding and stored chunk embeddings.
 * Only chunks belonging to sources with approvalStatus "approved" and not flagged
 * are eligible.
 *
 * Returns up to TOP_K chunks sorted by descending similarity score.
 * Returns an empty array if the similarity of every chunk is below MIN_SCORE.
 */

import { getEmbedding } from "./embed.service.js";
import RagChunk from "../../models/rag/RagChunk.model.js";
import RagSource from "../../models/rag/RagSource.model.js";

const TOP_K = parseInt(process.env.RAG_TOP_K ?? "5", 10);
const MIN_SCORE = parseFloat(process.env.RAG_MIN_SCORE ?? "0.60");

// Lightweight in-memory cache keyed by approved sources' state so we don't
// re-download thousands of 3072-float vectors on every question, while still
// immediately reflecting any approval/rejection changes.
let cachedKey = null;
let cachedChunks = [];

// ── cosine similarity ─────────────────────────────────────────────────────────

function cosineSimilarity(a, b) {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot   += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

// ── public API ────────────────────────────────────────────────────────────────

/**
 * Retrieve the most relevant approved passages for a natural-language query.
 *
 * @param {string} query  – the user's question
 * @returns {Promise<Array<{text, citation, score, sourceName}>>}
 *   Empty array means "insufficient approved material".
 */
export async function retrieveRelevantChunks(query) {
  // 1. Get approved source IDs.
  const approvedSources = await RagSource.find(
    { approvalStatus: "approved" },
    { _id: 1, name: 1, updatedAt: 1, textChecksum: 1 }
  ).lean();

  if (approvedSources.length === 0) {
    cachedKey = null;
    cachedChunks = [];
    return [];
  }

  const approvedIds = approvedSources.map((s) => s._id);
  const sourceNameMap = Object.fromEntries(
    approvedSources.map((s) => [s._id.toString(), s.name])
  );
  const nextCacheKey = approvedSources
    .map((s) => `${s._id}:${s.textChecksum}:${s.updatedAt?.getTime?.() ?? ""}`)
    .sort()
    .join("|");

  // 2. Load all non-flagged, embedded chunks from approved sources.
  //    This is an in-memory cosine search — acceptable for <5 000 chunks.
  //    Replace with a vector DB (Pinecone, Atlas Vector Search, etc.) at scale.
  if (cachedKey !== nextCacheKey) {
    cachedChunks = await RagChunk.find(
      { sourceId: { $in: approvedIds }, flagged: false, "embedding.0": { $exists: true } },
      { text: 1, citation: 1, sourceId: 1, embedding: 1 }
    ).lean();
    cachedKey = nextCacheKey;
  }

  if (cachedChunks.length === 0) return [];

  // 3. Embed the query.
  const queryVec = await getEmbedding(query);

  // 4. Score every chunk.
  const scored = cachedChunks
    .map((chunk) => ({
      text: chunk.text,
      citation: chunk.citation,
      sourceName: sourceNameMap[chunk.sourceId.toString()] ?? "Unknown source",
      score: cosineSimilarity(queryVec, chunk.embedding),
    }))
    .filter((c) => c.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP_K);

  return scored;
}

export { cosineSimilarity };
