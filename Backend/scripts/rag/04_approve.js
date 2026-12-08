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
 *   - Approval is blocked if eligible chunks lack embeddings or no eligible chunks exist.
 *   - Approval should be performed by a human who has reviewed the extracted
 *     text and is satisfied the content is accurate and appropriate.
 *   - If the PDF is re-ingested (checksum changes), approval is reset to pending.
 */

import mongoose from "mongoose";
import dotenv from "dotenv";
import {
  approveSource,
  getSourceStatus,
  rejectSource,
} from "../../src/services/rag/approval.service.js";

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

  try {
    if (action === "status") {
      const status = await getSourceStatus(SOURCE_NAME);
      const { source } = status;
      console.log("Source:", source.name);
      console.log("Approval status:", source.approvalStatus);
      console.log("Ready for approval:", status.readyForApproval);
      console.log("Ready for search:", status.readyForSearch);
      console.log("Approved by:", source.approvedBy ?? "(none)");
      console.log("Approved at:", source.approvedAt ?? "(none)");
      console.log("Embedding provider:", source.embeddingProvider ?? "(not recorded)");
      console.log("Embedding model:", source.embeddingModel ?? "(not recorded)");
      console.log("Embedding dimension:", source.embeddingDimension ?? "(not recorded)");
      console.log("PDF SHA-256:", source.pdfChecksum);
      console.log("Text SHA-256:", source.textChecksum);
      console.log("Total chunks:", status.totalChunks);
      console.log("Flagged chunks:", status.flaggedChunks);
      console.log("Eligible chunks:", status.eligibleChunks);
      console.log("Embedded chunks:", status.embeddedChunks);
      console.log("Unembedded eligible chunks:", status.unembeddedChunks);
      console.log("Notes:", source.notes);
      return;
    }

    if (action === "approve") {
      const result = await approveSource(SOURCE_NAME, { reviewer });
      console.log(`✅  Source approved by "${result.reviewer}" (${result.eligibleChunks} chunks ready).`);
      console.log("   The Constitution passages are now searchable by the chatbot.");
      return;
    }

    if (action === "reject") {
      const result = await rejectSource(SOURCE_NAME, { reviewer, reason });
      console.log(`❌  Source rejected by "${result.reviewer}". Reason: ${result.reason ?? "none"}`);
    }
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
