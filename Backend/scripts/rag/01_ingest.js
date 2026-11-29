#!/usr/bin/env node
/**
 * scripts/rag/01_ingest.js
 *
 * STEP 1 — Extract text from the Constitution PDF and create a RagSource record.
 *
 * Usage:
 *   node --env-file=.env scripts/rag/01_ingest.js
 *
 * What it does:
 *   1. Reads the PDF, computes its SHA-256 checksum.
 *   2. Extracts plain text with pdf-parse.
 *   3. Computes SHA-256 of the extracted text.
 *   4. Creates (or updates) a RagSource document in MongoDB with
 *      approvalStatus = "pending" (a human must approve before chunks are searchable).
 *   5. Saves extracted text to a local .txt file for human review.
 *
 * The source is NOT marked approved here. Run 04_approve.js after reviewing.
 */

import { readFileSync, writeFileSync, existsSync } from "fs";
import { createHash } from "crypto";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import mongoose from "mongoose";
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const pdfParse = require("pdf-parse"); // v1.1.1 — exports a default function directly
import dotenv from "dotenv";
import RagSource from "../../src/models/rag/RagSource.model.js";

dotenv.config();

const __dir = dirname(fileURLToPath(import.meta.url));
const ROOT  = resolve(__dir, "../../");

const PDF_PATH       = resolve(ROOT, "assets/The Indian Constitution.pdf");
const TEXT_OUT_PATH  = resolve(ROOT, "assets/constitution_extracted.txt");

const SOURCE_META = {
  name:        "Constitution of India (English)",
  officialUrl: null, // Not yet independently verified against an official government URL.
  edition:     null, // Edition/version not confirmed from PDF metadata.
  downloadedAt: new Date().toISOString(),
  notes:
    "PDF loaded from local asset. Official status NOT verified. " +
    "Requires human review and explicit approval before use in search. " +
    "Official source: https://legislative.gov.in/constitution-of-india/",
};

async function sha256File(path) {
  const buf = readFileSync(path);
  return createHash("sha256").update(buf).digest("hex");
}

function sha256Text(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

async function main() {
  if (!existsSync(PDF_PATH)) {
    console.error(`PDF not found: ${PDF_PATH}`);
    console.error(
      "Place the PDF at Backend/assets/The Indian Constitution.pdf and re-run."
    );
    process.exit(1);
  }

  console.log("Connecting to MongoDB …");
  await mongoose.connect(process.env.MONGO_URI);

  console.log(`Reading PDF: ${PDF_PATH}`);
  const pdfBuffer   = readFileSync(PDF_PATH);
  const pdfChecksum = createHash("sha256").update(pdfBuffer).digest("hex");
  console.log(`PDF SHA-256: ${pdfChecksum}`);

  console.log("Extracting text …");
  const parsed      = await pdfParse(pdfBuffer);
  const fullText    = parsed.text;
  const textChecksum = sha256Text(fullText);
  console.log(`Text SHA-256: ${textChecksum}`);
  console.log(`Pages extracted: ${parsed.numpages}`);
  console.log(`Characters extracted: ${fullText.length}`);

  // Save for human review.
  writeFileSync(TEXT_OUT_PATH, fullText, "utf8");
  console.log(`Extracted text saved to: ${TEXT_OUT_PATH}`);

  // Upsert source record.
  const existing = await RagSource.findOne({ name: SOURCE_META.name });
  if (existing) {
    if (
      existing.pdfChecksum === pdfChecksum &&
      existing.textChecksum === textChecksum
    ) {
      console.log(
        "Source record already exists with the same checksums — no update needed."
      );
    } else {
      await RagSource.updateOne(
        { _id: existing._id },
        {
          ...SOURCE_META,
          pdfChecksum,
          textChecksum,
          approvalStatus: "pending", // reset approval when PDF changes
          approvedBy: null,
          approvedAt: null,
        }
      );
      console.log(
        "Source record updated (checksums changed, approval reset to pending)."
      );
    }
  } else {
    await RagSource.create({ ...SOURCE_META, pdfChecksum, textChecksum });
    console.log("Source record created with status: pending.");
  }

  console.log(
    "\n✅  Ingest complete.\n" +
    "   Next steps:\n" +
    "   1. Review the extracted text at: " + TEXT_OUT_PATH + "\n" +
    "   2. Run: node --env-file=.env scripts/rag/02_chunk.js\n" +
    "   3. Run: node --env-file=.env scripts/rag/03_embed.js\n" +
    "   4. Run: node --env-file=.env scripts/rag/04_approve.js approve\n"
  );

  await mongoose.disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
