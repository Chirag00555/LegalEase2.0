#!/usr/bin/env node
/**
 * scripts/rag/04_approve.js
 *
 * STEP 4 — Admin gate: approve or reject the Constitution source.
 *
 * Usage:
 *   node --env-file=.env scripts/rag/04_approve.js approve  [--reviewer "Name"]
 *   node --env-file=.env scripts/rag/04_approve.js reject   [--reviewer "Name"] [--reason "text"]
 *   node --env-file=.env scripts/rag/04_approve.js status
 *
 * Rules:
 *   - Only approved sources are searchable at runtime.
 *   - Approval should be performed by a human who has reviewed the extracted
 *     text and is satisfied the content is accurate and appropriate.
 *   - If the PDF is re-ingested (checksum changes), approval is reset to pending.
 */

import mongoose from "mongoose";
import dotenv from "dotenv";
import RagSource from "../../src/models/rag/RagSource.model.js";
import RagChunk from "../../src/models/rag/RagChunk.model.js";

dotenv.config();

const SOURCE_NAME = "Constitution of India (English)";

function parseArgs() {
  const args = process.argv.slice(2);
  const action = args[0];
  const reviewer = args.includes("--reviewer")
    ? args[args.indexOf("--reviewer") + 1]
    : "admin-script";
  const reason = args.includes("--reason")
    ? args[args.indexOf("--reason") + 1]
    : null;
  return { action, reviewer, reason };
}

async function main() {
  const { action, reviewer, reason } = parseArgs();

  if (!["approve", "reject", "status"].includes(action)) {
    console.error("Usage: 04_approve.js <approve|reject|status> [--reviewer NAME] [--reason TEXT]");
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGO_URI);

  const source = await RagSource.findOne({ name: SOURCE_NAME });
  if (!source) {
    console.error(`Source "${SOURCE_NAME}" not found. Run 01_ingest.js first.`);
    await mongoose.disconnect();
    process.exit(1);
  }

  if (action === "status") {
    const totalChunks   = await RagChunk.countDocuments({ sourceId: source._id });
    const flaggedChunks = await RagChunk.countDocuments({ sourceId: source._id, flagged: true });
    const readyChunks   = await RagChunk.countDocuments({ sourceId: source._id, flagged: false, "embedding.0": { $exists: true } });
    console.log("Source:", source.name);
    console.log("Approval status:", source.approvalStatus);
    console.log("Approved by:", source.approvedBy ?? "(none)");
    console.log("Approved at:", source.approvedAt ?? "(none)");
    console.log("PDF SHA-256:", source.pdfChecksum);
    console.log("Text SHA-256:", source.textChecksum);
    console.log("Total chunks:", totalChunks);
    console.log("Flagged chunks:", flaggedChunks);
    console.log("Chunks with embeddings (ready for search):", readyChunks);
    console.log("Notes:", source.notes);
    await mongoose.disconnect();
    return;
  }

  if (action === "approve") {
    // Warn if any chunks are still un-embedded.
    const unembedded = await RagChunk.countDocuments({
      sourceId: source._id,
      flagged: false,
      $or: [{ embedding: { $exists: false } }, { embedding: { $size: 0 } }],
    });
    if (unembedded > 0) {
      console.warn(
        `⚠️  ${unembedded} chunk(s) have no embedding yet. Run 03_embed.js before approving for best results.`
      );
    }

    await RagSource.updateOne(
      { _id: source._id },
      {
        approvalStatus: "approved",
        approvedBy: reviewer,
        approvedAt: new Date(),
        notes:
          (source.notes ? source.notes + "\n" : "") +
          `Approved by ${reviewer} at ${new Date().toISOString()}. ` +
          "Reviewer confirms text has been inspected.",
      }
    );
    console.log(`✅  Source approved by "${reviewer}".`);
    console.log("   The Constitution passages are now searchable by the chatbot.");
  }

  if (action === "reject") {
    await RagSource.updateOne(
      { _id: source._id },
      {
        approvalStatus: "rejected",
        approvedBy: reviewer,
        approvedAt: new Date(),
        notes:
          (source.notes ? source.notes + "\n" : "") +
          `Rejected by ${reviewer}: ${reason ?? "no reason given"}.`,
      }
    );
    console.log(`❌  Source rejected by "${reviewer}". Reason: ${reason ?? "none"}`);
  }

  await mongoose.disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
