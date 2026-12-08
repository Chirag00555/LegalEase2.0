/**
 * RagChunk – one passage extracted from a legal source.
 *
 * Fields:
 *  sourceId     – ref to RagSource
 *  text         – the passage text
 *  citation     – structured reference: { part, article, clause, schedule, raw }
 *  chunkIndex   – order within the source
 *  embedding    – dense float vector (dimension depends on provider)
 *  flagged      – true if the passage contains uncertain/unreadable text
 *  flagReason   – human-readable reason for flag
 *  approved     – only chunks from approved sources and not flagged are searchable
 */
import mongoose from "mongoose";

const CitationSchema = new mongoose.Schema(
  {
    part: { type: String, default: null },
    article: { type: String, default: null },
    clause: { type: String, default: null },
    schedule: { type: String, default: null },
    raw: { type: String, default: null }, // e.g. "Part III, Article 19(1)"
  },
  { _id: false }
);

const RagChunkSchema = new mongoose.Schema(
  {
    sourceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "RagSource",
      required: true,
      index: true,
    },
    text: { type: String, required: true },
    citation: { type: CitationSchema, default: () => ({}) },
    chunkIndex: { type: Number, required: true },
    embedding: { type: [Number], default: [] },
    embeddingProvider: { type: String, default: null },
    embeddingModel: { type: String, default: null },
    embeddingDimension: { type: Number, default: null },
    flagged: { type: Boolean, default: false },
    flagReason: { type: String, default: null },
  },
  { timestamps: true }
);

// Composite indexes for fast chunk queries and cache-version checks.
RagChunkSchema.index({ sourceId: 1, flagged: 1, chunkIndex: 1 });
RagChunkSchema.index({ sourceId: 1, flagged: 1, updatedAt: -1 });

const RagChunk =
  mongoose.models.RagChunk || mongoose.model("RagChunk", RagChunkSchema);

export default RagChunk;
