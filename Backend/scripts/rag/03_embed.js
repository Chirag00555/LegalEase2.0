#!/usr/bin/env node
/**
 * scripts/rag/03_embed.js
 *
 * STEP 3 — Compute and store embeddings for all un-flagged chunks.
 *
 * Usage:
 *   node --env-file=.env scripts/rag/03_embed.js
 *
 * Environment variables required:
 *   MONGO_URI           – MongoDB connection string
 *   EMBEDDING_PROVIDER  – "google" (default) or "mock"
 *   GOOGLE_AI_API_KEY   – required when EMBEDDING_PROVIDER=google
 *
 * Notes:
 *   - Flagged chunks are skipped (they will not be used in search anyway).
 *   - Chunks that already have a non-empty embedding are skipped (idempotent).
 *   - Google's free tier has a rate limit; the script adds a small delay.
 */

import mongoose from "mongoose";
import dotenv from "dotenv";
import RagSource from "../../src/models/rag/RagSource.model.js";
import RagChunk from "../../src/models/rag/RagChunk.model.js";
import { getEmbeddingsBatch } from "../../src/services/rag/embed.service.js";

dotenv.config();

const SOURCE_NAME = "Constitution of India (English)";
const BATCH_SIZE  = 50;
const DELAY_MS    = 500; // pacing between batches

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function parseRetryMs(message, attempt) {
  const match = message?.match(/retry in\s+([\d.]+)s/i);
  if (match) {
    return Math.ceil(parseFloat(match[1]) * 1000) + 2000;
  }
  return 15000 * attempt;
}

async function embedBatchWithRetry(texts, maxRetries = 6) {
  let attempt = 0;
  while (true) {
    try {
      return await getEmbeddingsBatch(texts);
    } catch (err) {
      attempt++;
      if (attempt > maxRetries) throw err;
      const waitMs = err.status === 429 ? parseRetryMs(err.message, attempt) : 3000 * attempt;
      console.warn(`\nRate limit / transient error (${err.status ?? "err"}). Waiting ${Math.round(waitMs / 1000)}s before retry ${attempt}/${maxRetries}…`);
      await sleep(waitMs);
    }
  }
}

async function main() {
  console.log("Connecting to MongoDB …");
  await mongoose.connect(process.env.MONGO_URI);

  const source = await RagSource.findOne({ name: SOURCE_NAME });
  if (!source) {
    console.error(`Source "${SOURCE_NAME}" not found. Run 01_ingest.js first.`);
    await mongoose.disconnect();
    process.exit(1);
  }

  const provider = process.env.EMBEDDING_PROVIDER || "google";
  console.log(`Embedding provider: ${provider}`);

  // Find un-flagged chunks that need embeddings.
  const chunks = await RagChunk.find(
    {
      sourceId: source._id,
      flagged: false,
      $or: [{ embedding: { $exists: false } }, { embedding: { $size: 0 } }],
    },
    { _id: 1, text: 1, chunkIndex: 1 }
  )
    .sort({ chunkIndex: 1 })
    .lean();

  console.log(`Chunks to embed: ${chunks.length}`);
  if (chunks.length === 0) {
    console.log("Nothing to do.");
    await mongoose.disconnect();
    return;
  }

  let done = 0;
  let errors = 0;

  for (let i = 0; i < chunks.length; i += BATCH_SIZE) {
    const batch = chunks.slice(i, i + BATCH_SIZE);
    try {
      const vectors = await embedBatchWithRetry(batch.map((c) => c.text));
      const ops = batch.map((chunk, idx) => ({
        updateOne: {
          filter: { _id: chunk._id },
          update: { $set: { embedding: vectors[idx] } },
        },
      }));
      await RagChunk.bulkWrite(ops);
      done += batch.length;
      console.log(`  Embedded ${done}/${chunks.length}`);
      if (i + BATCH_SIZE < chunks.length) {
        await sleep(DELAY_MS);
      }
    } catch (err) {
      errors += batch.length;
      console.error(
        `\nFailed batch starting at chunk #${batch[0].chunkIndex}: ${err.message}`
      );
    }
  }

  console.log(`\n✅  Embedded ${done} chunks. Errors: ${errors}`);
  if (errors > 0) {
    console.log(
      "   Re-run this script to retry failed chunks (skips already-embedded ones)."
    );
  } else {
    console.log(
      "   Next: node --env-file=.env scripts/rag/04_approve.js approve"
    );
  }

  await mongoose.disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
