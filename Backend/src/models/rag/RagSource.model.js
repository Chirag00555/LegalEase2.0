/**
 * RagSource – one document per legal source approved for RAG.
 *
 * Fields:
 *  name           – human-readable title (e.g. "Constitution of India (English)")
 *  officialUrl    – verified government link, if confirmed
 *  edition        – edition / version / year string if known
 *  downloadedAt   – ISO date string of when the PDF was downloaded
 *  pdfChecksum    – SHA-256 hex of the original PDF bytes
 *  textChecksum   – SHA-256 hex of the full extracted text
 *  approvalStatus – "pending" | "approved" | "rejected"
 *  approvedBy     – who approved (admin note)
 *  approvedAt     – timestamp
 *  notes          – any reviewer notes (uncertainty flags, etc.)
 */
import mongoose from "mongoose";

const RagSourceSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true },
    officialUrl: { type: String, default: null },
    edition: { type: String, default: null },
    downloadedAt: { type: String, default: null },
    pdfChecksum: { type: String, required: true },
    textChecksum: { type: String, required: true },
    approvalStatus: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
    },
    approvedBy: { type: String, default: null },
    approvedAt: { type: Date, default: null },
    embeddingProvider: { type: String, default: null },
    embeddingModel: { type: String, default: null },
    embeddingDimension: { type: Number, default: null },
    notes: { type: String, default: null },
  },
  { timestamps: true }
);

const RagSource =
  mongoose.models.RagSource || mongoose.model("RagSource", RagSourceSchema);

export default RagSource;
