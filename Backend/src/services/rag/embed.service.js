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

const DEFAULT_GOOGLE_EMBED_MODEL = "gemini-embedding-001";
const MOCK_EMBED_MODEL = "mock-char-3072";
const KNOWN_MODEL_DIMENSIONS = {
  "gemini-embedding-001": 3072,
  "gemini-embedding-2": 3072,
  [MOCK_EMBED_MODEL]: 3072,
};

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

function validateEmbeddingVector(values, label) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error(`Invalid empty embedding returned for ${label}.`);
  }
  return values;
}

/**
 * Return metadata describing the currently configured embedding provider/model.
 * @returns {{ provider: string, model: string, dimension: number | null }}
 */
export function getEmbeddingConfig() {
  const provider = (process.env.EMBEDDING_PROVIDER || "google").trim().toLowerCase();

  if (provider === "google") {
    const model = (process.env.GOOGLE_EMBEDDING_MODEL || DEFAULT_GOOGLE_EMBED_MODEL).trim();
    return {
      provider,
      model,
      dimension: KNOWN_MODEL_DIMENSIONS[model] ?? null,
    };
  }

  if (provider === "mock") {
    return {
      provider,
      model: MOCK_EMBED_MODEL,
      dimension: KNOWN_MODEL_DIMENSIONS[MOCK_EMBED_MODEL],
    };
  }

  throw new Error(
    `Unknown EMBEDDING_PROVIDER "${provider}". Supported: google, mock`
  );
}

// ── provider implementations ─────────────────────────────────────────────────

async function googleEmbed(text, model) {
  const apiKey = process.env.GOOGLE_AI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GOOGLE_AI_API_KEY is not set. Add it to .env to use Google embeddings."
    );
  }

  const url = `https://generativelanguage.googleapis.com/v1/models/${model}:embedContent`;
  const response = await fetch(`${url}?key=${apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: `models/${model}`,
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
  return validateEmbeddingVector(data?.embedding?.values, model);
}

async function googleEmbedBatch(texts, model) {
  const apiKey = process.env.GOOGLE_AI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GOOGLE_AI_API_KEY is not set. Add it to .env to use Google embeddings."
    );
  }

  const url = `https://generativelanguage.googleapis.com/v1/models/${model}:batchEmbedContents`;
  const response = await fetch(`${url}?key=${apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requests: texts.map((text) => ({
        model: `models/${model}`,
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
  return (data?.embeddings || []).map((e, i) =>
    validateEmbeddingVector(e?.values, `${model}[${i}]`)
  );
}

// ── public API ────────────────────────────────────────────────────────────────

/**
 * Returns a float[] embedding for the given text.
 * @param {string} text
 * @returns {Promise<number[]>}
 */
export async function getEmbedding(text) {
  const { provider, model } = getEmbeddingConfig();

  if (provider === "google") {
    return googleEmbed(text, model);
  }
  return mockEmbed(text);
}

/**
 * Returns an array of float[] embeddings for multiple texts in one batch.
 * @param {string[]} texts
 * @returns {Promise<number[][]>}
 */
export async function getEmbeddingsBatch(texts) {
  if (!texts.length) return [];
  const { provider, model } = getEmbeddingConfig();

  if (provider === "google") {
    return googleEmbedBatch(texts, model);
  }
  return texts.map((t) => mockEmbed(t));
}

export { mockEmbed };
