import chatWithGroq from "../../services/ai/chatbot.service.js";
import { retrieveRelevantChunks } from "../../services/rag/retrieval.service.js";

// Max characters of retrieved context to include in the prompt.
const MAX_CONTEXT_CHARS = 3000;

/**
 * Format retrieved chunks into a compact context block for the prompt.
 * Returns { contextBlock, citations } where:
 *   contextBlock – string to embed in the system prompt
 *   citations    – array of { raw, part, article, clause, schedule, sourceName }
 */
export function buildContext(chunks) {
  if (!chunks.length) return { contextBlock: null, citations: [] };

  let chars = 0;
  const used = [];

  for (const c of chunks) {
    if (!c?.text) continue;
    if (chars + c.text.length > MAX_CONTEXT_CHARS) {
      // Skip oversized chunk so smaller eligible passages behind it are preserved.
      continue;
    }
    used.push(c);
    chars += c.text.length;
  }

  // If every retrieved chunk individually exceeded MAX_CONTEXT_CHARS, include a
  // bounded excerpt of the top-ranked chunk rather than discarding all evidence.
  if (used.length === 0) {
    const firstValid = chunks.find((c) => typeof c?.text === "string" && c.text.length > 0);
    if (!firstValid) return { contextBlock: null, citations: [] };
    used.push({
      ...firstValid,
      text: firstValid.text.slice(0, MAX_CONTEXT_CHARS),
    });
  }

  const contextBlock = used
    .map((c, i) => {
      const ref = c.citation?.raw ?? "Constitution of India";
      return `[${i + 1}] ${ref}\n${c.text}`;
    })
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

export const chatWithAI = async (req, res) => {
  try {
    const { message } = req.body;

    if (!message || typeof message !== "string" || message.trim() === "") {
      return res.status(400).json({ success: false, message: "Message is required." });
    }

    // Reject suspiciously large payloads before any AI call.
    if (message.length > 2000) {
      return res.status(400).json({ success: false, message: "Message too long (max 2000 characters)." });
    }

    const userQuestion = message.trim();

    // ── RAG retrieval ───────────────────────────────────────────────────────
    let chunks = [];
    let ragError = null;

    try {
      chunks = await retrieveRelevantChunks(userQuestion);
    } catch (err) {
      // RAG failure should not crash the whole chatbot request,
      // but we log it and fall back to the no-context path.
      console.error("RAG retrieval error:", err.message);
      ragError = err.message;
    }

    const { contextBlock, citations } = buildContext(chunks);

    // ── Prompt construction ─────────────────────────────────────────────────
    let systemPrompt;

    if (contextBlock) {
      systemPrompt = `You are LegalEase AI Assistant, an Indian law explainer.
Use ONLY the passages below to answer the user's question.
Explain clearly in plain language. Do not give direct legal advice.
If the passages do not fully answer the question, say so honestly.

RETRIEVED PASSAGES FROM THE CONSTITUTION OF INDIA:
${contextBlock}

Rules:
- Base your answer on the passages above, not on general knowledge.
- Cite the relevant Article/Part when you refer to a passage, e.g. "(Article 19)".
- Do NOT invent provisions not present in the passages.
- If the matter is serious, suggest consulting a qualified lawyer.`;
    } else {
      // No approved passages found — honest refusal.
      const refusalReason = ragError
        ? "An internal error prevented retrieval of legal passages."
        : "No relevant approved passages were found in the available legal material (Constitution of India).";

      return res.status(200).json({
        success:    true,
        reply:
          "I couldn't find relevant passages in the approved legal material (Constitution of India) " +
          "to answer your question reliably.\n\n" +
          "My current knowledge base covers only the Constitution of India. " +
          "Questions about other Acts, court judgments, state laws, or general legal procedures " +
          "are outside what I can answer from verified sources right now.\n\n" +
          "Please consult a qualified lawyer for authoritative advice.",
        citations:   [],
        ragStatus:   "no_passages",
        ragNote:     refusalReason,
      });
    }

    const aiResponse = await chatWithGroq([
      { role: "system",  content: systemPrompt },
      { role: "user",    content: userQuestion },
    ]);

    return res.status(200).json({
      success:   true,
      reply:     aiResponse,
      citations,
      ragStatus: "retrieved",
    });

  } catch (error) {
    console.error("Chatbot Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to get AI response. Please try again.",
    });
  }
};
