#!/usr/bin/env node
/**
 * scripts/rag/02_chunk.js
 *
 * STEP 2 — Split extracted text into Article-aware passages and store in MongoDB.
 *
 * Usage:
 *   node --env-file=.env scripts/rag/02_chunk.js
 *
 * Requirements:
 *   - 01_ingest.js must have been run first (source record + extracted text file).
 *   - Source does NOT need to be approved yet — chunks are stored pending approval.
 *
 * Re-running this script clears and replaces all existing chunks for the source.
 */

import { readFileSync, existsSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import mongoose from "mongoose";
import dotenv from "dotenv";
import RagSource from "../../src/models/rag/RagSource.model.js";
import RagChunk from "../../src/models/rag/RagChunk.model.js";
import { chunkConstitutionText } from "../../src/services/rag/chunk.service.js";

dotenv.config();

const __dir     = dirname(fileURLToPath(import.meta.url));
const ROOT      = resolve(__dir, "../../");
const TEXT_PATH = resolve(ROOT, "assets/constitution_extracted.txt");
const SOURCE_NAME = "Constitution of India (English)";

async function main() {
  if (!existsSync(TEXT_PATH)) {
    console.error(`Extracted text not found: ${TEXT_PATH}`);
    console.error("Run 01_ingest.js first.");
    process.exit(1);
  }

  console.log("Connecting to MongoDB …");
  await mongoose.connect(process.env.MONGO_URI);

  const source = await RagSource.findOne({ name: SOURCE_NAME });
  if (!source) {
    console.error(`Source "${SOURCE_NAME}" not found. Run 01_ingest.js first.`);
    await mongoose.disconnect();
    process.exit(1);
  }

  console.log(`Found source: ${source._id}`);
  console.log("Reading extracted text …");
  const fullText = readFileSync(TEXT_PATH, "utf8");

  console.log("Chunking …");
  const rawChunks = chunkConstitutionText(fullText);
  console.log(`Total chunks: ${rawChunks.length}`);
  const flagged = rawChunks.filter((c) => c.flagged);
  console.log(`Flagged for review: ${flagged.length}`);

  // Clear old chunks for this source.
  const deleted = await RagChunk.deleteMany({ sourceId: source._id });
  console.log(`Cleared ${deleted.deletedCount} existing chunks.`);

  // Bulk-insert new chunks.
  const docs = rawChunks.map((c) => ({ ...c, sourceId: source._id }));
  await RagChunk.insertMany(docs, { ordered: false });
  console.log(`Inserted ${docs.length} chunks.`);

  if (flagged.length > 0) {
    console.log(
      "\n⚠️  Flagged chunks (review before approving source):"
    );
    flagged.slice(0, 10).forEach((c) => {
      console.log(
        `  chunk #${c.chunkIndex} [${c.citation.raw ?? "no citation"}]: ${c.flagReason}`
      );
    });
    if (flagged.length > 10)
      console.log(`  … and ${flagged.length - 10} more.`);
  }

  console.log(
    "\n✅  Chunking complete.\n" +
    "   Next: node --env-file=.env scripts/rag/03_embed.js"
  );
  await mongoose.disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
