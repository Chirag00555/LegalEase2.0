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

import { getEmbedding, getEmbeddingConfig } from "./embed.service.js";
import RagChunk from "../../models/rag/RagChunk.model.js";
import RagSource from "../../models/rag/RagSource.model.js";

const TOP_K = parseInt(process.env.RAG_TOP_K ?? "5", 10);
const MIN_SCORE = parseFloat(process.env.RAG_MIN_SCORE ?? "0.60");

// Lightweight in-memory cache keyed by both approved sources' state and
// eligible chunks' metadata (_id / updatedAt / embedding metadata) so chunk
// rebuilds or re-embeddings invalidate the cache even when RagSource stays unchanged.
let cachedKey = null;
let cachedChunks = [];

export function clearRetrievalCache() {
  cachedKey = null;
  cachedChunks = [];
}

// ── cosine similarity ─────────────────────────────────────────────────────────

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

function assertCompatibleChunkEmbedding(chunk, activeConfig, queryDim) {
  if (chunk.embeddingProvider && chunk.embeddingProvider !== activeConfig.provider) {
    throw new Error(
      `Embedding provider mismatch: chunk uses "${chunk.embeddingProvider}" but active provider is "${activeConfig.provider}". Re-embed chunks before querying.`
    );
  }
  if (chunk.embeddingModel && chunk.embeddingModel !== activeConfig.model) {
    throw new Error(
      `Embedding model mismatch: chunk uses "${chunk.embeddingModel}" but active model is "${activeConfig.model}". Re-embed chunks before querying.`
    );
  }
  if (chunk.embeddingDimension && chunk.embeddingDimension !== queryDim) {
    throw new Error(
      `Embedding dimension mismatch: chunk metadata specifies ${chunk.embeddingDimension} dimensions, query has ${queryDim}. Re-embed chunks before querying.`
    );
  }
  if (!Array.isArray(chunk.embedding) || chunk.embedding.length !== queryDim) {
    throw new Error(
      `Embedding dimension mismatch: chunk vector has ${chunk.embedding?.length ?? 0} dimensions, query has ${queryDim}. Re-embed chunks before querying.`
    );
  }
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
    {
      _id: 1,
      name: 1,
      updatedAt: 1,
      textChecksum: 1,
      embeddingProvider: 1,
      embeddingModel: 1,
      embeddingDimension: 1,
    }
  ).lean();

  if (approvedSources.length === 0) {
    clearRetrievalCache();
    return [];
  }

  const approvedIds = approvedSources.map((s) => s._id);
  const sourceNameMap = Object.fromEntries(
    approvedSources.map((s) => [s._id.toString(), s.name])
  );
  const sourceSig = approvedSources
    .map(
      (s) =>
        `${s._id}:${s.textChecksum ?? ""}:${s.updatedAt?.getTime?.() ?? s.updatedAt ?? ""}:${s.embeddingProvider ?? ""}:${s.embeddingModel ?? ""}:${s.embeddingDimension ?? ""}`
    )
    .sort()
    .join("|");

  const eligibleFilter = {
    sourceId: { $in: approvedIds },
    flagged: false,
    "embedding.0": { $exists: true },
  };

  // 2. Check lightweight chunk metadata first so rebuilds / re-embeddings
  //    always invalidate cachedChunks even if RagSource metadata is unchanged.
  const metaRows = await RagChunk.find(eligibleFilter, {
    _id: 1,
    updatedAt: 1,
    embeddingProvider: 1,
    embeddingModel: 1,
    embeddingDimension: 1,
  }).lean();

  if (metaRows.length === 0) {
    clearRetrievalCache();
    return [];
  }

  const chunkSig = metaRows
    .map(
      (c, idx) =>
        `${c._id ?? idx}:${c.updatedAt?.getTime?.() ?? c.updatedAt ?? ""}:${c.embeddingProvider ?? ""}:${c.embeddingModel ?? ""}:${c.embeddingDimension ?? ""}`
    )
    .sort()
    .join(",");
  const nextCacheKey = `${sourceSig}||${metaRows.length}||${chunkSig}`;

  if (cachedKey !== nextCacheKey) {
    cachedChunks = await RagChunk.find(eligibleFilter, {
      text: 1,
      citation: 1,
      sourceId: 1,
      embedding: 1,
      embeddingProvider: 1,
      embeddingModel: 1,
      embeddingDimension: 1,
    }).lean();
    cachedKey = nextCacheKey;
  }

  if (cachedChunks.length === 0) return [];

  // 3. Embed the query and verify compatibility with stored vectors.
  const activeConfig = getEmbeddingConfig();
  const queryVec = await getEmbedding(query);

  // 4. Score every chunk after verifying provider/model/dimension compatibility.
  const scored = cachedChunks
    .map((chunk) => {
      assertCompatibleChunkEmbedding(chunk, activeConfig, queryVec.length);
      return {
        text: chunk.text,
        citation: chunk.citation,
        sourceName: sourceNameMap[chunk.sourceId.toString()] ?? "Unknown source",
        score: cosineSimilarity(queryVec, chunk.embedding),
      };
    })
    .filter((c) => c.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP_K);

  return scored;
}

export { cosineSimilarity };
