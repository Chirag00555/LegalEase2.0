/**
 * Retrieval service — finds the most relevant approved RAG chunks for a query.
 *
 * Strategy: MongoDB Atlas Vector Search (`$vectorSearch`) on index `rag_chunks_vector`
 * over the `RagChunk` collection using 3,072-dimensional Gemini embeddings from
 * `getEmbedding(query)`. Only chunks belonging to sources with `approvalStatus: "approved"`
 * and `flagged: false` are eligible.
 *
 * Returns up to TOP_K chunks sorted by descending similarity score.
 * Returns an empty array if no approved sources exist or no chunk meets MIN_SCORE.
 */

import { getEmbedding, getEmbeddingConfig } from "./embed.service.js";
import RagChunk from "../../models/rag/RagChunk.model.js";
import RagSource from "../../models/rag/RagSource.model.js";

export const VECTOR_INDEX_NAME = process.env.RAG_VECTOR_INDEX || "rag_chunks_vector";

const parsedTopK = parseInt(process.env.RAG_TOP_K ?? "5", 10);
const TOP_K = Number.isFinite(parsedTopK) && parsedTopK > 0 ? parsedTopK : 5;

const parsedMinScore = parseFloat(process.env.RAG_MIN_SCORE ?? "0.60");
const MIN_SCORE = Number.isFinite(parsedMinScore) ? parsedMinScore : 0.6;

const parsedCandidates = parseInt(
  process.env.RAG_NUM_CANDIDATES ?? String(Math.max(TOP_K * 20, 100)),
  10
);
const NUM_CANDIDATES =
  Number.isFinite(parsedCandidates) && parsedCandidates >= TOP_K
    ? parsedCandidates
    : Math.max(TOP_K * 20, 100);

// Kept for backward compatibility with callers/tests; retrieval queries Atlas live.
export function clearRetrievalCache() {}

// ── cosine similarity helper (retained for unit tests & offline utilities) ───

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) {
    throw new Error("Embeddings must be arrays.");
  }
  if (a.length !== b.length) {
    throw new Error(
      `Vector dimension mismatch: expected ${b.length} dimensions, got ${a.length}.`
    );
  }
  if (a.length === 0) return 0;

  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot   += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

function assertCompatibleMetadata(record, activeConfig, queryDim, label = "chunk") {
  if (record.embeddingProvider && record.embeddingProvider !== activeConfig.provider) {
    throw new Error(
      `Embedding provider mismatch: ${label} uses "${record.embeddingProvider}" but active provider is "${activeConfig.provider}". Re-embed chunks before querying.`
    );
  }
  if (record.embeddingModel && record.embeddingModel !== activeConfig.model) {
    throw new Error(
      `Embedding model mismatch: ${label} uses "${record.embeddingModel}" but active model is "${activeConfig.model}". Re-embed chunks before querying.`
    );
  }
  if (record.embeddingDimension && record.embeddingDimension !== queryDim) {
    throw new Error(
      `Embedding dimension mismatch: ${label} metadata specifies ${record.embeddingDimension} dimensions, query has ${queryDim}. Re-embed chunks before querying.`
    );
  }
  if (Array.isArray(record.embedding) && record.embedding.length !== queryDim) {
    throw new Error(
      `Embedding dimension mismatch: ${label} vector has ${record.embedding.length} dimensions, query has ${queryDim}. Re-embed chunks before querying.`
    );
  }
}

// ── public API ────────────────────────────────────────────────────────────────

/**
 * Retrieve the most relevant approved passages for a natural-language query
 * using MongoDB Atlas Vector Search (`rag_chunks_vector`).
 *
 * @param {string} query  – the user's question
 * @returns {Promise<Array<{text, citation, score, sourceName}>>}
 *   Empty array means "insufficient approved material".
 */
export async function retrieveRelevantChunks(query) {
  // 1. Get approved source IDs first so unapproved corpora are never searched
  //    and we avoid embedding queries unnecessarily when nothing is approved.
  const approvedSources = await RagSource.find(
    { approvalStatus: "approved" },
    {
      _id: 1,
      name: 1,
      embeddingProvider: 1,
      embeddingModel: 1,
      embeddingDimension: 1,
    }
  ).lean();

  if (approvedSources.length === 0) {
    return [];
  }

  const approvedIds = approvedSources.map((s) => s._id);
  const approvedIdSet = new Set(approvedIds.map((id) => id.toString()));
  const sourceNameMap = Object.fromEntries(
    approvedSources.map((s) => [s._id.toString(), s.name])
  );

  // 2. Embed the query via getEmbedding (3,072-dim Gemini embeddings by default)
  //    and verify active dimension/source compatibility.
  const activeConfig = getEmbeddingConfig();
  const queryVec = await getEmbedding(query);

  if (!Array.isArray(queryVec) || queryVec.length === 0) {
    throw new Error("Invalid empty query embedding vector.");
  }
  if (activeConfig.dimension && queryVec.length !== activeConfig.dimension) {
    throw new Error(
      `Query embedding dimension mismatch: expected ${activeConfig.dimension} dimensions for ${activeConfig.model}, got ${queryVec.length}.`
    );
  }

  for (const source of approvedSources) {
    assertCompatibleMetadata(source, activeConfig, queryVec.length, "source");
  }

  // 3. Query Atlas Vector Search index `rag_chunks_vector` on RagChunk with
  //    pre-filtering for approved RagSource IDs and `flagged: false`.
  const pipeline = [
    {
      $vectorSearch: {
        index: VECTOR_INDEX_NAME,
        path: "embedding",
        queryVector: queryVec,
        numCandidates: NUM_CANDIDATES,
        limit: TOP_K,
        filter: {
          sourceId: { $in: approvedIds },
          flagged: false,
        },
      },
    },
    {
      $project: {
        _id: 1,
        text: 1,
        citation: 1,
        sourceId: 1,
        flagged: 1,
        embeddingProvider: 1,
        embeddingModel: 1,
        embeddingDimension: 1,
        score: { $meta: "vectorSearchScore" },
      },
    },
  ];

  const candidates = await RagChunk.aggregate(pipeline);
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return [];
  }

  // 4. Verify embedding metadata compatibility, enforce legal-safety filters
  //    as defense in depth, apply MIN_SCORE threshold, and preserve result shape.
  const results = [];
  for (const chunk of candidates) {
    assertCompatibleMetadata(chunk, activeConfig, queryVec.length, "chunk");

    const sourceIdStr = chunk.sourceId?.toString?.() ?? String(chunk.sourceId ?? "");
    if (!approvedIdSet.has(sourceIdStr) || chunk.flagged === true) {
      continue;
    }

    const score = typeof chunk.score === "number" ? chunk.score : 0;
    if (score < MIN_SCORE || typeof chunk.text !== "string" || !chunk.text) {
      continue;
    }

    results.push({
      text: chunk.text,
      citation: chunk.citation,
      sourceName: sourceNameMap[sourceIdStr] ?? "Unknown source",
      score,
    });
  }

  return results.sort((a, b) => b.score - a.score).slice(0, TOP_K);
}

export { cosineSimilarity };
