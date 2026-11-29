/**
 * Embedding service — converts text into a dense float vector.
 *
 * Provider is selected by EMBEDDING_PROVIDER env var:
 *   "google"  (default) — uses Gemini embedding REST API v1 (gemini-embedding-001, 3072-dim, free tier)
 *   "mock"              — returns a deterministic pseudo-embedding (tests / offline)
 *
 * To add a new provider, implement getEmbedding(text) / getEmbeddingsBatch(texts) below.
 *
 * API keys:
 *   google  → GOOGLE_AI_API_KEY (do NOT use the Groq key)
 */

// ── helpers ──────────────────────────────────────────────────────────────────

/**
 * Simple 3072-dim mock embedding: maps each char code to a normalised float.
 * Deterministic for the same input — good enough for unit tests.
 * Dimension matches gemini-embedding-001 (3072).
 */
function mockEmbed(text) {
  const DIM = 3072;
  const vec = new Array(DIM).fill(0);
  for (let i = 0; i < text.length; i++) {
    vec[i % DIM] += text.charCodeAt(i);
  }
  // L2-normalise
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => v / norm);
}

// ── provider implementations ─────────────────────────────────────────────────

/**
 * Google embedding via direct REST API (v1).
 * Uses gemini-embedding-001 — 3072 dimensions, available on the free tier.
 * We bypass the @google/generative-ai SDK here because the installed version
 * (0.24.1) hardcodes the deprecated v1beta endpoint which no longer supports
 * embedContent for newer models.
 */
const GOOGLE_EMBED_MODEL = process.env.GOOGLE_EMBEDDING_MODEL || "gemini-embedding-001";
const GOOGLE_EMBED_URL   = `https://generativelanguage.googleapis.com/v1/models/${GOOGLE_EMBED_MODEL}:embedContent`;
const GOOGLE_BATCH_URL   = `https://generativelanguage.googleapis.com/v1/models/${GOOGLE_EMBED_MODEL}:batchEmbedContents`;

async function googleEmbed(text) {
  const apiKey = process.env.GOOGLE_AI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GOOGLE_AI_API_KEY is not set. Add it to .env to use Google embeddings."
    );
  }

  const response = await fetch(`${GOOGLE_EMBED_URL}?key=${apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: `models/${GOOGLE_EMBED_MODEL}`,
      content: { parts: [{ text }] },
    }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(
      `Google Embedding API error ${response.status}: ${err?.error?.message ?? response.statusText}`
    );
  }

  const data = await response.json();
  return data.embedding.values; // float[] (3072-dim)
}

async function googleEmbedBatch(texts) {
  const apiKey = process.env.GOOGLE_AI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GOOGLE_AI_API_KEY is not set. Add it to .env to use Google embeddings."
    );
  }

  const response = await fetch(`${GOOGLE_BATCH_URL}?key=${apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requests: texts.map((text) => ({
        model: `models/${GOOGLE_EMBED_MODEL}`,
        content: { parts: [{ text }] },
      })),
    }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    const error = new Error(
      `Google Batch Embedding API error ${response.status}: ${err?.error?.message ?? response.statusText}`
    );
    error.status = response.status;
    throw error;
  }

  const data = await response.json();
  return data.embeddings.map((e) => e.values);
}

// ── public API ────────────────────────────────────────────────────────────────

/**
 * Returns a float[] embedding for the given text.
 * @param {string} text
 * @returns {Promise<number[]>}
 */
export async function getEmbedding(text) {
  const provider = (process.env.EMBEDDING_PROVIDER || "google").toLowerCase();

  switch (provider) {
    case "google":
      return googleEmbed(text);
    case "mock":
      return mockEmbed(text);
    default:
      throw new Error(
        `Unknown EMBEDDING_PROVIDER "${provider}". Supported: google, mock`
      );
  }
}

/**
 * Returns an array of float[] embeddings for multiple texts in one batch.
 * @param {string[]} texts
 * @returns {Promise<number[][]>}
 */
export async function getEmbeddingsBatch(texts) {
  if (!texts.length) return [];
  const provider = (process.env.EMBEDDING_PROVIDER || "google").toLowerCase();

  switch (provider) {
    case "google":
      return googleEmbedBatch(texts);
    case "mock":
      return texts.map((t) => mockEmbed(t));
    default:
      throw new Error(
        `Unknown EMBEDDING_PROVIDER "${provider}". Supported: google, mock`
      );
  }
}

export { mockEmbed };
