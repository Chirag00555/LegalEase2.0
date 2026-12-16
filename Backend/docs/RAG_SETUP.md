# RAG Setup Guide — Constitution of India

## Overview

This guide walks you through activating the RAG (retrieval-augmented generation) feature so the LegalEase chatbot answers questions using retrieved passages from the Constitution of India instead of relying solely on the AI's training data.

> [!IMPORTANT]
> The PDF at `Backend/assets/The Indian Constitution.pdf` has **not** been verified against an official government source. The passages will NOT be searchable until a human reviewer explicitly approves the source (Step 4). This is by design.

---

## Credentials You Must Provide

### 1. `GOOGLE_AI_API_KEY` (for embeddings)

The embedding step converts text to 3072-dimensional vectors using Google's `gemini-embedding-001` model via the Generative Language `v1` REST API (free tier; overridable with `GOOGLE_EMBEDDING_MODEL`).

1. Go to [https://aistudio.google.com/app/apikey](https://aistudio.google.com/app/apikey)
2. Click **Create API key**
3. Add to `Backend/.env`:
   ```
   GOOGLE_AI_API_KEY=AIza...your_key_here
   EMBEDDING_PROVIDER=google
   GOOGLE_EMBEDDING_MODEL=gemini-embedding-001
   ```

> [!NOTE]
> This key is **different** from your Groq API key. The Groq SDK does not provide embeddings.

### 2. `GROQ_API_KEY` (for chatbot answer generation)

The chatbot generates answers from retrieved passages using Groq's `openai/gpt-oss-20b` model (configured in `src/services/ai/chatbot.service.js`). Add `GROQ_API_KEY` to `Backend/.env` from [https://console.groq.com/keys](https://console.groq.com/keys).

### 3. `MONGO_URI` — already set in your `.env`

---

## Step-by-Step Activation

Run all commands from the `Backend/` directory.

### Step 1 — Ingest the PDF

```powershell
npm run rag:ingest
```

**What happens:** Reads the PDF, computes its SHA-256 fingerprint, extracts text via `pdf-parse`, saves `assets/constitution_extracted.txt`, and creates a `rag_sources` document in MongoDB with `approvalStatus: "pending"`.

**Review:** Open `assets/constitution_extracted.txt` and check the extracted text looks readable. Flag pages that look garbled.

---

### Step 2 — Chunk the text

```powershell
npm run rag:chunk
```

**What happens:** Splits the extracted text into Article/Part/Schedule-aware passages, stores them as `rag_chunks` in MongoDB. Flagged (short/garbled) passages are stored but excluded from search.

The script prints how many chunks were flagged for review — inspect these before proceeding.

To export all flagged passages into a CSV spreadsheet (`assets/flagged_passages_review.csv`) for side-by-side comparison with the PDF (read-only; does not unflag or approve anything):
```powershell
npm run rag:export-flagged
```

---

### Step 3 — Embed the chunks

```powershell
npm run rag:embed
```

**What happens:** Sends un-flagged passages in batches of 50 to Google's `gemini-embedding-001` `batchEmbedContents` API (`v1`, 3072 dimensions) with automatic `429` retry-delay handling, and stores the resulting vectors plus `embeddingProvider`, `embeddingModel`, and `embeddingDimension` metadata in MongoDB. The script is **idempotent** — it skips chunks that already have matching embeddings for the active provider/model/dimension.

To force re-embedding of all un-flagged chunks (e.g., when migrating older records that lack embedding metadata or switching `GOOGLE_EMBEDDING_MODEL`):
```powershell
node --env-file=.env scripts/rag/03_embed.js --force
```

> [!TIP]
> The free Google AI tier has rate limits. If you hit a 429 error, re-run the script — it skips already-embedded chunks.

---

### Step 4 — Approve the source (human gate)

After reviewing the extracted text and chunk output, run:

```powershell
npm run rag:approve
# OR with your name:
node --env-file=.env scripts/rag/04_approve.js approve --reviewer "Your Name"
```

**This is the only step that makes the passages searchable.** Approval is blocked if any eligible (un-flagged) chunks lack embeddings or if zero eligible chunks exist. Until approval, the chatbot returns an "insufficient material" message for all constitutional questions.

To check current status at any time:
```powershell
npm run rag:status
```

To reject (e.g., poor extraction quality):
```powershell
node --env-file=.env scripts/rag/04_approve.js reject --reviewer "Name" --reason "Too many garbled pages"
```

---

## Running Tests

```powershell
npm run test:rag
```

Expected: **all unit & regression tests pass (51 tests, 0 fail).** Tests run deterministically offline (no MongoDB or live API calls) and cover intent classification/routing, chunking/citations against a Constitution PDF excerpt fixture, embeddings (`mockEmbed` & `getEmbeddingConfig`), cosine similarity & vector/model/provider mismatch rejection, retrieval cache invalidation, approval readiness blocking, oversized context construction, insufficient-evidence behavior, and flagged-passage CSV export.

---

## Environment Variables Reference

Add to `Backend/.env`:

```env
# Chat, case analysis & intent classifier LLM (Groq — model: openai/gpt-oss-20b)
GROQ_API_KEY=gsk_...
GROQ_MODEL=openai/gpt-oss-20b
GROQ_CLASSIFIER_MODEL=openai/gpt-oss-20b
GROQ_TIMEOUT_MS=15000
GROQ_CLASSIFIER_TIMEOUT_MS=8000

# Embeddings (required for RAG)
GOOGLE_AI_API_KEY=AIza...
EMBEDDING_PROVIDER=google                  # or "mock" for offline tests
GOOGLE_EMBEDDING_MODEL=gemini-embedding-001

# Optional tuning
RAG_TOP_K=5                                # max passages returned per query
RAG_MIN_SCORE=0.60                         # minimum cosine similarity to include a passage
```

---

## Architecture

```
User question
     │
     ▼
intentClassifier.service.js      ← Groq Chat Completions (splits mixed parts; fast-path for standalone greetings/info)
     │
     ▼
intentRouter.service.js
  │  greeting / assistant_info   → fixed concise reply (no embedding)
  │  out-of-scope / unclear      → scope refusal or clarification (no embedding)
  │  constitution_question       → retrieveRelevantChunks() (retrieval.service.js)
  │                                  │  if no passages → "insufficient material" (no AI call)
  │                                  │  if passages found → Groq LLM (openai/gpt-oss-20b) + citations
     │
     ▼
Chatbot.jsx
  │  renders AI answer (and any separate notes for mixed prompts)
  └─ renders collapsible "📜 Sources" citation block
```

---

## Official Source Note

The PDF used is an unverified copy. The official English text of the Constitution of India is available from:

- **Ministry of Law and Justice**: [https://legislative.gov.in/constitution-of-india/](https://legislative.gov.in/constitution-of-india/)

For production use, download directly from that source, verify the SHA-256 checksum matches what `rag:ingest` stores, then approve.

---

## Dependencies & Existing Records Migration

### Upload Dependencies
- `Backend/package.json` pins `"cloudinary": "^1.41.3"` alongside `"multer-storage-cloudinary": "^4.0.0"` and `"multer": "^2.0.2"` so `npm ci` resolves cleanly without `--legacy-peer-deps` or `--force` (matching `multer-storage-cloudinary@4`'s `"cloudinary": "^1.21.0"` peer requirement).

### Existing MongoDB Records (Embedding Metadata)
- `RagSource` and `RagChunk` store `embeddingProvider`, `embeddingModel`, and `embeddingDimension`.
- **Legacy records without metadata**: Existing chunks that lack `embeddingProvider` / `embeddingModel` / `embeddingDimension` remain queryable only if their vector length matches the active query embedding dimension (3072 for `gemini-embedding-001`). Any dimension, provider, or model mismatch is rejected with an error instead of silently returning `0`.
- **Re-embedding / backfilling metadata**: Run `npm run rag:embed` (which automatically detects chunks missing `embeddingProvider`/`embeddingModel`/`embeddingDimension` or matching a different model) or `node --env-file=.env scripts/rag/03_embed.js --force`, then verify readiness with `npm run rag:status`.

---

## Limitations (v1)

- Only the Constitution of India is included. Other Acts, court judgments, and state laws are not covered.
- In-memory cosine search — suitable for ≤5 000 chunks. For larger corpora, replace with Atlas Vector Search or Pinecone.
- Flagged/garbled passages are excluded from search but not removed from the database.
