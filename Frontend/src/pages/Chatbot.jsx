import { useState, useRef, useEffect, useCallback } from "react";
import { sendMessage } from "../services/chatbot.api";
import AssistantMarkdown from "../components/AssistantMarkdown";

const MAX_INPUT_CHARS = 2000;
const MAX_TEXTAREA_HEIGHT_PX = 144;

const STARTER_SUGGESTIONS = [
  "What rights does Article 21 protect?",
  "Explain freedom of speech under Article 19",
  "What are the Fundamental Duties in Part IVA?",
];

/**
 * Collapsible sources block rendered only when the backend supplies retrieved citations.
 * Clearly separates retrieved Constitution passages from the assistant's explanation.
 */
function CitationsBlock({ citations }) {
  const [open, setOpen] = useState(false);
  if (!citations || citations.length === 0) return null;

  return (
    <div className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50/70 text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left font-medium text-emerald-900 transition-colors hover:bg-emerald-100/70 focus:outline-none focus:ring-2 focus:ring-emerald-600"
      >
        <span>
          Sources — Constitution of India ({citations.length} passage
          {citations.length !== 1 ? "s" : ""})
        </span>
        <span aria-hidden="true" className="text-[11px] text-emerald-700">
          {open ? "Hide" : "View"}
        </span>
      </button>

      {open && (
        <ul className="space-y-2 px-3 pb-3">
          {citations.map((c, i) => (
            <li
              key={i}
              className="rounded border border-emerald-200 bg-white p-2.5 text-gray-800"
            >
              <div className="font-semibold text-emerald-950">
                {c.raw ?? c.sourceName ?? "Constitution of India"}
              </div>
              {c.excerpt && (
                <blockquote className="mt-1.5 border-l-2 border-emerald-400 pl-2.5 text-gray-700 whitespace-pre-wrap leading-relaxed">
                  {c.excerpt}
                </blockquote>
              )}
            </li>
          ))}
          <li className="pt-0.5 text-[11px] text-gray-600 italic">
            Retrieved source excerpts are shown separately from the explanation. Verify critical
            provisions against an official government publication.
          </li>
        </ul>
      )}
    </div>
  );
}

const Chatbot = () => {
  const [messages, setMessages] = useState([
    {
      sender: "ai",
      text: "Hello. I am the LegalEase AI Assistant. I can help explain provisions of the Constitution of India in plain language. Ask a question or pick one of the suggestions below to get started.",
      citations: [],
    },
  ]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [hasUnreadReply, setHasUnreadReply] = useState(false);

  const scrollContainerRef = useRef(null);
  const textareaRef = useRef(null);
  const shouldForceScrollRef = useRef(false);

  const scrollToBottom = useCallback((behavior = "smooth") => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    setHasUnreadReply(false);
  }, []);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 80;
    setIsNearBottom(nearBottom);
    if (nearBottom) {
      setHasUnreadReply(false);
    }
  };

  useEffect(() => {
    if (shouldForceScrollRef.current || isNearBottom) {
      shouldForceScrollRef.current = false;
      scrollToBottom("smooth");
    } else if (messages.length > 1) {
      setHasUnreadReply(true);
    }
  }, [messages, isLoading, isNearBottom, scrollToBottom]);

  // Auto-resize multiline textarea within a comfortable height bound.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT_PX)}px`;
  }, [input]);

  const submitQuestion = async (rawText) => {
    const userMessage = rawText.trim();
    if (!userMessage || isLoading) return;

    setInput("");
    shouldForceScrollRef.current = true;
    setMessages((prev) => [
      ...prev,
      { sender: "user", text: userMessage, citations: [] },
    ]);
    setIsLoading(true);

    try {
      const response = await sendMessage(userMessage);
      const replyText =
        typeof response?.reply === "string" && response.reply.trim()
          ? response.reply
          : "I was unable to produce a response right now. Please try asking again.";

      setMessages((prev) => [
        ...prev,
        {
          sender: "ai",
          text: replyText,
          citations: Array.isArray(response?.citations) ? response.citations : [],
          ragStatus: response?.ragStatus,
        },
      ]);
    } catch (error) {
      let friendlyError =
        "I couldn't reach the assistant right now. Please try again in a moment.";

      if (error.response?.status === 401) {
        friendlyError = "Please log in to continue using the AI Legal Assistant.";
      } else if (
        error.response?.status === 400 &&
        typeof error.response?.data?.message === "string"
      ) {
        friendlyError = error.response.data.message;
      }

      setMessages((prev) => [
        ...prev,
        {
          sender: "ai",
          text: friendlyError,
          citations: [],
          isError: true,
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSend = () => {
    submitQuestion(input);
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSend();
    }
  };

  const showEmptySuggestions = messages.length === 1 && !isLoading;

  return (
    <section className="px-3 py-4 sm:px-6 sm:py-8">
      <div className="mx-auto max-w-4xl">
        {/* Header & General Legal Information Notice */}
        <header className="mb-4">
          <h1 className="text-xl font-semibold text-gray-900 sm:text-2xl">
            AI Legal Assistant
          </h1>
          <p className="mt-1 text-xs leading-relaxed text-gray-600 sm:text-sm">
            Provides general legal information about the Constitution of India. This is not legal
            advice, does not create a lawyer-client relationship, and is not a substitute for
            consulting a qualified lawyer.
          </p>
        </header>

        {/* Chat Container */}
        <div className="relative flex h-[calc(100dvh-13.5rem)] min-h-[420px] max-h-[760px] flex-col rounded-xl border border-borderColor bg-white shadow-sm">
          {/* Messages List */}
          <div
            ref={scrollContainerRef}
            onScroll={handleScroll}
            className="flex-1 space-y-4 overflow-y-auto p-3.5 sm:p-6"
          >
            {messages.map((msg, index) => {
              const isUser = msg.sender === "user";
              return (
                <div
                  key={index}
                  className={`flex ${isUser ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[92%] sm:max-w-[78%] ${
                      isUser ? "items-end" : "items-start"
                    }`}
                  >
                    <div
                      className={`mb-1 text-[11px] font-medium ${
                        isUser ? "text-right text-gray-500" : "text-left text-gray-500"
                      }`}
                    >
                      {isUser ? "You" : "LegalEase Assistant"}
                    </div>

                    {isUser ? (
                      <div className="rounded-2xl rounded-tr-sm bg-emerald-700 px-4 py-2.5 text-sm leading-relaxed text-white whitespace-pre-wrap break-words shadow-xs">
                        {msg.text}
                      </div>
                    ) : (
                      <div
                        className={`rounded-2xl rounded-tl-sm border px-4 py-3 shadow-xs ${
                          msg.isError
                            ? "border-amber-200 bg-amber-50/70 text-gray-800"
                            : "border-gray-200 bg-gray-50/60 text-gray-800"
                        }`}
                      >
                        <AssistantMarkdown content={msg.text} />
                      </div>
                    )}

                    {!isUser && <CitationsBlock citations={msg.citations} />}
                  </div>
                </div>
              );
            })}

            {/* Concise empty-state suggestions before first question */}
            {showEmptySuggestions && (
              <div className="pt-1">
                <p className="mb-2 text-xs font-medium text-gray-500">
                  Suggested questions
                </p>
                <div className="flex flex-wrap gap-2">
                  {STARTER_SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => submitQuestion(suggestion)}
                      className="rounded-lg border border-borderColor bg-light px-3 py-1.5 text-left text-xs font-medium text-emerald-900 transition-colors hover:bg-emerald-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Accessible loading indicator */}
            {isLoading && (
              <div className="flex justify-start">
                <div
                  role="status"
                  aria-live="polite"
                  className="inline-flex items-center gap-2.5 rounded-2xl rounded-tl-sm border border-gray-200 bg-gray-50/60 px-4 py-3 text-sm text-gray-700"
                >
                  <span
                    aria-hidden="true"
                    className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-emerald-600 border-t-transparent"
                  />
                  <span>Preparing an answer…</span>
                </div>
              </div>
            )}
          </div>

          {/* Jump to latest pill when user scrolled up during a reply */}
          {hasUnreadReply && !isNearBottom && (
            <div className="pointer-events-none absolute inset-x-0 bottom-24 flex justify-center">
              <button
                type="button"
                onClick={() => scrollToBottom("smooth")}
                className="pointer-events-auto rounded-full border border-emerald-200 bg-white px-3 py-1 text-xs font-medium text-emerald-800 shadow-sm transition-colors hover:bg-emerald-50 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                Jump to latest
              </button>
            </div>
          )}

          {/* Input Area */}
          <div className="border-t border-gray-200 bg-white p-3 sm:p-4 rounded-b-xl">
            <label htmlFor="chatbot-question-input" className="sr-only">
              Ask a question about the Constitution of India
            </label>
            <div className="flex items-end gap-2 sm:gap-3">
              <textarea
                id="chatbot-question-input"
                ref={textareaRef}
                rows={1}
                placeholder="Ask a question about the Constitution of India…"
                aria-label="Ask a question about the Constitution of India"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                disabled={isLoading}
                maxLength={MAX_INPUT_CHARS}
                className="max-h-36 min-h-[42px] flex-1 resize-none rounded-lg border border-gray-300 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-gray-900 placeholder:text-gray-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 disabled:cursor-not-allowed disabled:bg-gray-100"
              />
              <button
                type="button"
                onClick={handleSend}
                disabled={isLoading || !input.trim()}
                aria-label="Send message"
                className="shrink-0 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-emerald-800 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:ring-offset-1 disabled:cursor-not-allowed disabled:bg-gray-300 disabled:text-gray-500 sm:px-5"
              >
                {isLoading ? "Sending…" : "Send"}
              </button>
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[11px] text-gray-500">
              <span>Press Enter to send, Shift+Enter for a new line</span>
              {input.length > MAX_INPUT_CHARS * 0.8 && (
                <span>
                  {input.length}/{MAX_INPUT_CHARS}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

export default Chatbot;
