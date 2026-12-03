#!/usr/bin/env node
/**
 * scripts/rag/export_flagged_review.js
 *
 * Export every flagged Constitution passage to a CSV file for human review.
 *
 * Usage:
 *   npm run rag:export-flagged
 *   node --env-file=.env scripts/rag/export_flagged_review.js [--out path/to/file.csv]
 *
 * Strictly read-only on the database:
 *   Does NOT approve, unflag, embed, or make any passage searchable.
 */

import { writeFileSync, mkdirSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import mongoose from "mongoose";
import dotenv from "dotenv";
import { generateFlaggedReviewCsvForSource } from "../../src/services/rag/reviewExport.service.js";

dotenv.config();

const __dir = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dir, "../../");
const DEFAULT_OUT_PATH = resolve(ROOT, "assets/flagged_passages_review.csv");
const SOURCE_NAME = "Constitution of India (English)";

function parseOutPath() {
  const args = process.argv.slice(2);
  const idx = args.indexOf("--out");
  if (idx !== -1 && args[idx + 1]) {
    return resolve(process.cwd(), args[idx + 1]);
  }
  return DEFAULT_OUT_PATH;
}

async function main() {
  if (!process.env.MONGO_URI) {
    console.error("MONGO_URI is not set in environment variables.");
    process.exit(1);
  }

  const outPath = parseOutPath();

  console.log("Connecting to MongoDB …");
  await mongoose.connect(process.env.MONGO_URI);

  try {
    const { count, csv } = await generateFlaggedReviewCsvForSource(SOURCE_NAME);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, csv, "utf8");

    console.log(`✅ Exported ${count} flagged passage(s) for review.`);
    console.log(`   File: ${outPath}`);
    console.log("   Note: No passages were unflagged, approved, or made searchable.");
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
