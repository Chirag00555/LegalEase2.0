import Groq from "groq-sdk";

const DEFAULT_GROQ_MODEL = "openai/gpt-oss-20b";
const DEFAULT_CHAT_TIMEOUT_MS = 15000;

export function getGroqModel() {
  return (process.env.GROQ_MODEL || DEFAULT_GROQ_MODEL).trim();
}

export function getGroqClassifierModel() {
  return (process.env.GROQ_CLASSIFIER_MODEL || getGroqModel()).trim();
}

export function createGroqClient({ timeoutMs = DEFAULT_CHAT_TIMEOUT_MS, maxRetries = 0, fetch } = {}) {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("GROQ_API_KEY is not defined in environment variables.");
  }

  return new Groq({
    apiKey,
    timeout: timeoutMs,
    maxRetries,
    fetch: fetch ?? ((...args) => globalThis.fetch(...args)),
  });
}

export const chatWithGroq = async (messages, options = {}) => {
  const {
    model = getGroqModel(),
    temperature = 0.5,
    max_tokens = 1024,
    response_format,
    timeoutMs = parseInt(process.env.GROQ_TIMEOUT_MS ?? `${DEFAULT_CHAT_TIMEOUT_MS}`, 10),
    fetch,
    signal,
  } = options;

  const groq = createGroqClient({ timeoutMs, fetch });

  try {
    const completion = await groq.chat.completions.create(
      {
        model,
        messages,
        temperature,
        max_tokens,
        ...(response_format ? { response_format } : {}),
      },
      signal ? { signal } : undefined
    );

    return completion.choices[0]?.message?.content || "";
  } catch (error) {
    console.error("Chatbot Groq Error:", error.message);
    throw error;
  }
};

export default chatWithGroq;
