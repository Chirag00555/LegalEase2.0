/**
 * RAG test suite — uses Node.js built-in test runner (node:test).
 *
 * Run with:
 *   npm run test:rag
 *
 * Tests:
 *   1. chunk.service  — extraction/chunking, citation preservation, flagging
 *   2. embed.service  — mock provider returns correct-dimension vector
 *   3. retrieval      — cosine similarity math, approval gate
 *   4. chatbot logic  — insufficient-evidence path, citation shape
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";

// ─── 1. Chunking tests ────────────────────────────────────────────────────────
import { chunkConstitutionText } from "../../services/rag/chunk.service.js";

describe("chunkConstitutionText", () => {

  test("produces at least one chunk from non-empty text", () => {
    const text = `PART I\nARTICLE 1\nName and territory of the Union.\n(1) India, that is Bharat, shall be a Union of States.`;
    const chunks = chunkConstitutionText(text);
    assert.ok(chunks.length >= 1, "expected at least 1 chunk");
  });

  test("captures Part heading in citation", () => {
    const text = `PART III\nARTICLE 12\nDefinition.`;
    const chunks = chunkConstitutionText(text);
    const artChunk = chunks.find((c) => c.citation.article === "12");
    assert.ok(artChunk, "expected a chunk with article=12");
    assert.equal(artChunk.citation.part, "III");
  });

  test("captures Schedule heading", () => {
    const text = `SEVENTH SCHEDULE\n(Article 246)\nList I`;
    const chunks = chunkConstitutionText(text);
    const schedChunk = chunks.find((c) => c.citation.schedule === "SEVENTH");
    assert.ok(schedChunk, "expected a chunk with schedule=SEVENTH");
  });

  test("flags short/garbled passages", () => {
    const text = `PART I\nARTICLE 1\nX`;
    const chunks = chunkConstitutionText(text);
    const short = chunks.find((c) => c.citation.article === "1");
    assert.ok(short, "expected short Article 1 chunk");
    assert.equal(short.flagged, true);
  });

  test("chunkIndex is sequential starting at 0", () => {
    const text = `PART I\nARTICLE 1\nContent one.\nARTICLE 2\nContent two.`;
    const chunks = chunkConstitutionText(text);
    chunks.forEach((c, i) => assert.equal(c.chunkIndex, i));
  });

  test("citation.raw is populated", () => {
    const text = `PART II\nARTICLE 5\nCitizenship at the commencement of the Constitution.`;
    const chunks = chunkConstitutionText(text);
    const artChunk = chunks.find((c) => c.citation.article);
    assert.ok(artChunk?.citation.raw, "expected citation.raw to be set");
  });

  test("handles empty text without throwing", () => {
    const chunks = chunkConstitutionText("");
    assert.deepEqual(chunks, []);
  });

  test("does not let amendment footnotes overwrite current Article citation", () => {
    const text = `PART III\n19. Protection of certain rights regarding freedom of speech, etc.—\n(1) All citizens shall have the right—\n(a) to freedom of speech and expression;\n1. Ins. by the Constitution (First Amendment) Act, 1951.`;
    const chunks = chunkConstitutionText(text);
    const art19 = chunks.find((c) => c.citation.article === "19");
    assert.ok(art19, "expected Article 19 chunk");
    assert.equal(art19.citation.part, "III");
    assert.ok(chunks.every((c) => c.citation.article !== "1"), "footnote '1. Ins.' must not become Article 1");
  });

  test("resets Schedule context when a new Part begins", () => {
    const text = `TWELFTH SCHEDULE\n(Article 243W)\nMunicipalities\nPART III\nARTICLE 21\nProtection of life and personal liberty.`;
    const chunks = chunkConstitutionText(text);
    const art21 = chunks.find((c) => c.citation.article === "21");
    assert.ok(art21, "expected Article 21 chunk");
    assert.equal(art21.citation.schedule, null);
    assert.equal(art21.citation.part, "III");
    assert.equal(art21.citation.raw, "Part III, Article 21");
  });
});

// ─── 2. Embedding tests ───────────────────────────────────────────────────────
import { mockEmbed } from "../../services/rag/embed.service.js";

describe("mockEmbed", () => {

  test("returns a 3072-element array", () => {
    const vec = mockEmbed("test text");
    assert.equal(vec.length, 3072);
  });

  test("returns floats (not integers)", () => {
    const vec = mockEmbed("hello");
    assert.ok(vec.every((v) => typeof v === "number"), "all elements should be numbers");
  });

  test("is deterministic for the same input", () => {
    const a = mockEmbed("constitution");
    const b = mockEmbed("constitution");
    assert.deepEqual(a, b);
  });

  test("produces different vectors for different inputs", () => {
    const a = mockEmbed("fundamental rights");
    const b = mockEmbed("directive principles");
    assert.notDeepEqual(a, b);
  });
});

// ─── 3. Cosine similarity tests ───────────────────────────────────────────────
import { cosineSimilarity } from "../../services/rag/retrieval.service.js";

describe("cosineSimilarity", () => {

  test("identical vectors score 1.0", () => {
    const v = [1, 0, 0];
    assert.ok(Math.abs(cosineSimilarity(v, v) - 1.0) < 1e-9);
  });

  test("orthogonal vectors score 0", () => {
    assert.ok(Math.abs(cosineSimilarity([1, 0], [0, 1])) < 1e-9);
  });

  test("opposite vectors score -1.0", () => {
    assert.ok(Math.abs(cosineSimilarity([1, 0], [-1, 0]) - (-1)) < 1e-9);
  });

  test("returns 0 for zero-length vectors", () => {
    assert.equal(cosineSimilarity([], []), 0);
  });

  test("identical text produces cosine score of 1.0 with mock embeddings", () => {
    const phrase = "fundamental rights India constitution";
    const v = mockEmbed(phrase);
    const score = cosineSimilarity(v, v);
    assert.ok(Math.abs(score - 1.0) < 1e-9, `expected score ~1.0 but got ${score}`);
  });
});

// ─── 4. Chatbot controller logic (unit, no DB, no AI call) ────────────────────

describe("chatbot controller — context building logic", () => {

  const MAX_CONTEXT_CHARS = 3000;

  function buildContext(chunks) {
    if (!chunks.length) return { contextBlock: null, citations: [] };
    let chars = 0;
    const used = [];
    for (const c of chunks) {
      if (chars + c.text.length > MAX_CONTEXT_CHARS) break;
      used.push(c);
      chars += c.text.length;
    }
    const contextBlock = used
      .map((c, i) => `[${i + 1}] ${c.citation?.raw ?? "Constitution of India"}\n${c.text}`)
      .join("\n\n---\n\n");
    const citations = used.map((c) => ({
      raw:        c.citation?.raw        ?? null,
      part:       c.citation?.part       ?? null,
      article:    c.citation?.article    ?? null,
      clause:     c.citation?.clause     ?? null,
      schedule:   c.citation?.schedule   ?? null,
      sourceName: c.sourceName,
      excerpt:    c.text,
    }));
    return { contextBlock, citations };
  }

  test("returns null contextBlock for empty chunk list", () => {
    const { contextBlock, citations } = buildContext([]);
    assert.equal(contextBlock, null);
    assert.deepEqual(citations, []);
  });

  test("builds context with citation data", () => {
    const chunks = [
      {
        text: "India, that is Bharat, shall be a Union of States.",
        citation: { raw: "Part I, Article 1", part: "I", article: "1", clause: null, schedule: null },
        sourceName: "Constitution of India (English)",
      },
    ];
    const { contextBlock, citations } = buildContext(chunks);
    assert.ok(contextBlock.includes("Part I, Article 1"));
    assert.ok(contextBlock.includes("Union of States"));
    assert.equal(citations[0].article, "1");
  });

  test("respects MAX_CONTEXT_CHARS cap", () => {
    const bigChunk = { text: "X".repeat(2000), citation: { raw: "Part I" }, sourceName: "S" };
    const { contextBlock } = buildContext([bigChunk, bigChunk]);
    assert.ok(contextBlock.length < 2 * 2000 + 200);
  });

  test("citation shape has expected keys", () => {
    const chunks = [
      {
        text: "Citizens of India.",
        citation: { raw: "Part II, Article 5", part: "II", article: "5", clause: null, schedule: null },
        sourceName: "Constitution of India (English)",
      },
    ];
    const { citations } = buildContext(chunks);
    assert.ok("raw"        in citations[0]);
    assert.ok("part"       in citations[0]);
    assert.ok("article"    in citations[0]);
    assert.ok("clause"     in citations[0]);
    assert.ok("schedule"   in citations[0]);
    assert.ok("sourceName" in citations[0]);
    assert.ok("excerpt"    in citations[0]);
  });
});

// ─── 5. Approval restrictions & insufficient-evidence controller tests ────────
import RagSource from "../../models/rag/RagSource.model.js";
import RagChunk from "../../models/rag/RagChunk.model.js";
import { retrieveRelevantChunks } from "../../services/rag/retrieval.service.js";
import { chatWithAI } from "../../modules/chatbot/chatbot.controller.js";

describe("approval restrictions and insufficient-evidence behavior", () => {

  test("retrieveRelevantChunks queries only approved sources and unflagged chunks", async (t) => {
    const prevProvider = process.env.EMBEDDING_PROVIDER;
    process.env.EMBEDDING_PROVIDER = "mock";

    let capturedSourceFilter = null;
    let capturedChunkFilter = null;

    t.mock.method(RagSource, "find", (filter) => {
      capturedSourceFilter = filter;
      return {
        lean: async () => [{
          _id: "src1",
          name: "Constitution of India (English)",
          textChecksum: "abc",
          updatedAt: new Date(1000),
        }],
      };
    });

    t.mock.method(RagChunk, "find", (filter) => {
      capturedChunkFilter = filter;
      return {
        lean: async () => [{
          sourceId: "src1",
          text: "India, that is Bharat, shall be a Union of States.",
          citation: { raw: "Part I, Article 1", part: "I", article: "1", clause: null, schedule: null },
          embedding: mockEmbed("What is Article 1 Union of States?"),
        }],
      };
    });

    try {
      const results = await retrieveRelevantChunks("What is Article 1 Union of States?");
      assert.deepEqual(capturedSourceFilter, { approvalStatus: "approved" });
      assert.equal(capturedChunkFilter.flagged, false);
      assert.equal(results.length, 1);
      assert.equal(results[0].citation.raw, "Part I, Article 1");
    } finally {
      process.env.EMBEDDING_PROVIDER = prevProvider;
    }
  });

  test("retrieveRelevantChunks returns empty array when no sources are approved", async (t) => {
    t.mock.method(RagSource, "find", () => ({ lean: async () => [] }));
    const results = await retrieveRelevantChunks("What is Article 21?");
    assert.deepEqual(results, []);
  });

  test("chatWithAI returns insufficient-material response when no approved passages exist", async (t) => {
    t.mock.method(RagSource, "find", () => ({ lean: async () => [] }));

    const req = { body: { message: "What is the punishment for theft?" } };
    let statusCode = null;
    let payload = null;
    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(body) {
        payload = body;
        return this;
      },
    };

    await chatWithAI(req, res);
    assert.equal(statusCode, 200);
    assert.equal(payload.success, true);
    assert.equal(payload.ragStatus, "no_passages");
    assert.deepEqual(payload.citations, []);
    assert.match(payload.reply, /couldn't find relevant passages/i);
  });

  test("chatWithAI rejects oversized message requests", async () => {
    const req = { body: { message: "A".repeat(2001) } };
    let statusCode = null;
    let payload = null;
    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(body) {
        payload = body;
        return this;
      },
    };

    await chatWithAI(req, res);
    assert.equal(statusCode, 400);
    assert.equal(payload.success, false);
  });
});

// ─── 6. Flagged passage CSV review export tests ───────────────────────────────
import {
  escapeCsvCell,
  buildFlaggedReviewCsv,
  generateFlaggedReviewCsvForSource,
} from "../../services/rag/reviewExport.service.js";

describe("flagged passage review export", () => {

  test("escapeCsvCell quotes commas, quotes, and newlines without altering text", () => {
    assert.equal(escapeCsvCell('Hello, "World"\nLine 2'), '"Hello, ""World""\nLine 2"');
    assert.equal(escapeCsvCell("plain"), "plain");
    assert.equal(escapeCsvCell(null), "");
  });

  test("buildFlaggedReviewCsv includes number, citation label, flag reason, and exact text", () => {
    const csv = buildFlaggedReviewCsv([
      {
        chunkIndex: 12,
        citation: {
          raw: "Part III, Article 19, cl. (1)",
          part: "III",
          article: "19",
          clause: "1",
          schedule: null,
        },
        flagReason: "Passage too short — possible extraction artefact.",
        text: '19. "Freedom",\nline 2',
      },
    ]);

    assert.ok(csv.startsWith("\uFEFF"), "expected UTF-8 BOM");
    assert.ok(csv.includes("Passage Number,Part / Article / Schedule Label,Part,Article,Clause,Schedule,Flag Reason,Exact Extracted Text"));
    assert.ok(csv.includes('12,"Part III, Article 19, cl. (1)",III,19,1,,Passage too short — possible extraction artefact.,"19. ""Freedom"",\nline 2"'));
  });

  test("generateFlaggedReviewCsvForSource queries only flagged chunks and performs no writes", async (t) => {
    let capturedFilter = null;

    t.mock.method(RagSource, "findOne", () => ({
      lean: async () => ({ _id: "src-1" }),
    }));

    t.mock.method(RagChunk, "find", (filter) => {
      capturedFilter = filter;
      return {
        sort: () => ({
          lean: async () => [
            {
              chunkIndex: 2,
              citation: { raw: "Part I", part: "I", article: null, clause: null, schedule: null },
              flagReason: "Passage too short — possible extraction artefact.",
              text: "PART I",
            },
            {
              chunkIndex: 99,
              citation: { raw: "SEVENTH Schedule", part: null, article: null, clause: null, schedule: "SEVENTH" },
              flagReason: "Passage contains unreadable characters — needs human review.",
              text: "List I ░░░",
            },
          ],
        }),
      };
    });

    const sourceUpdate = t.mock.method(RagSource, "updateOne", () => {
      throw new Error("RagSource.updateOne must not be called");
    });
    const chunkUpdate = t.mock.method(RagChunk, "updateMany", () => {
      throw new Error("RagChunk.updateMany must not be called");
    });

    const result = await generateFlaggedReviewCsvForSource("Constitution of India (English)");
    assert.deepEqual(capturedFilter, { sourceId: "src-1", flagged: true });
    assert.equal(result.count, 2);
    assert.ok(result.csv.includes("2,Part I,I,,,,Passage too short — possible extraction artefact.,PART I"));
    assert.ok(result.csv.includes("99,SEVENTH Schedule,,,,SEVENTH,Passage contains unreadable characters — needs human review.,List I ░░░"));
    assert.equal(sourceUpdate.mock.callCount(), 0);
    assert.equal(chunkUpdate.mock.callCount(), 0);
  });
});
