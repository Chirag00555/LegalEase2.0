/**
 * Approval service — enforces readiness checks before a legal source can be
 * marked "approved" for RAG search.
 *
 * Rules:
 *   - Unreviewed or unapproved sources are never searchable.
 *   - Approval is blocked if there are 0 eligible (unflagged) chunks or if any
 *     eligible chunk lacks an embedding.
 */

import RagSource from "../../models/rag/RagSource.model.js";
import RagChunk from "../../models/rag/RagChunk.model.js";

function unembeddedFilter(sourceId) {
  return {
    sourceId,
    flagged: false,
    $or: [{ embedding: { $exists: false } }, { embedding: { $size: 0 } }],
  };
}

export async function getSourceStatus(sourceName) {
  const source = await RagSource.findOne({ name: sourceName });
  if (!source) {
    throw new Error(`Source "${sourceName}" not found. Run 01_ingest.js first.`);
  }

  const totalChunks = await RagChunk.countDocuments({ sourceId: source._id });
  const flaggedChunks = await RagChunk.countDocuments({
    sourceId: source._id,
    flagged: true,
  });
  const eligibleChunks = await RagChunk.countDocuments({
    sourceId: source._id,
    flagged: false,
  });
  const unembeddedChunks = await RagChunk.countDocuments(
    unembeddedFilter(source._id)
  );
  const embeddedChunks = Math.max(0, eligibleChunks - unembeddedChunks);

  const readyForApproval = eligibleChunks > 0 && unembeddedChunks === 0;
  const readyForSearch =
    source.approvalStatus === "approved" && readyForApproval;

  return {
    source,
    totalChunks,
    flaggedChunks,
    eligibleChunks,
    embeddedChunks,
    unembeddedChunks,
    readyForApproval,
    readyForSearch,
  };
}

export async function approveSource(sourceName, { reviewer = "admin-script" } = {}) {
  const source = await RagSource.findOne({ name: sourceName });
  if (!source) {
    throw new Error(`Source "${sourceName}" not found. Run 01_ingest.js first.`);
  }

  const eligibleChunks = await RagChunk.countDocuments({
    sourceId: source._id,
    flagged: false,
  });
  if (eligibleChunks === 0) {
    throw new Error(
      `Cannot approve "${sourceName}": no eligible (unflagged) chunks exist. Run 02_chunk.js and 03_embed.js first.`
    );
  }

  const unembeddedChunks = await RagChunk.countDocuments(
    unembeddedFilter(source._id)
  );
  if (unembeddedChunks > 0) {
    throw new Error(
      `Cannot approve "${sourceName}": ${unembeddedChunks} of ${eligibleChunks} eligible chunk(s) lack embeddings. Run 03_embed.js before approving.`
    );
  }

  const approvedAt = new Date();
  await RagSource.updateOne(
    { _id: source._id },
    {
      approvalStatus: "approved",
      approvedBy: reviewer,
      approvedAt,
      notes:
        (source.notes ? source.notes + "\n" : "") +
        `Approved by ${reviewer} at ${approvedAt.toISOString()}. ` +
        "Reviewer confirms text has been inspected.",
    }
  );

  return { sourceId: source._id.toString(), reviewer, approvedAt, eligibleChunks };
}

export async function rejectSource(
  sourceName,
  { reviewer = "admin-script", reason = null } = {}
) {
  const source = await RagSource.findOne({ name: sourceName });
  if (!source) {
    throw new Error(`Source "${sourceName}" not found. Run 01_ingest.js first.`);
  }

  const rejectedAt = new Date();
  await RagSource.updateOne(
    { _id: source._id },
    {
      approvalStatus: "rejected",
      approvedBy: reviewer,
      approvedAt: rejectedAt,
      notes:
        (source.notes ? source.notes + "\n" : "") +
        `Rejected by ${reviewer}: ${reason ?? "no reason given"}.`,
    }
  );

  return { sourceId: source._id.toString(), reviewer, reason, rejectedAt };
}
