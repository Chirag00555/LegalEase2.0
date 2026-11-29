import { useState, useRef, useEffect } from "react";
import { sendMessage } from "../services/chatbot.api";

/**
 * Citations block — renders the Constitution passages that backed the AI answer.
 * Clearly distinguishes retrieved legal text from the AI's explanation.
 */
function CitationsBlock({ citations }) {
  const [open, setOpen] = useState(false);
  if (!citations || citations.length === 0) return null;

  return (
    <div className="mt-2 border border-blue-200 rounded-lg bg-blue-50 text-xs">
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full text-left px-3 py-2 font-medium text-blue-700 hover:bg-blue-100 rounded-lg transition-colors flex justify-between items-center"
      >
        <span>📜 Sources — Constitution of India ({citations.length} passage{citations.length !== 1 ? "s" : ""})</span>
        <span>{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <ul className="px-3 pb-3 space-y-2">
          {citations.map((c, i) => (
            <li key={i} className="bg-white border border-blue-200 rounded p-2 text-blue-900">
              <div className="font-semibold">
                {c.raw ?? c.sourceName ?? "Constitution of India"}
              </div>
              {c.excerpt && (
                <blockquote className="mt-1 pl-2 border-l-2 border-blue-300 text-gray-700 whitespace-pre-wrap">
                  {c.excerpt}
                </blockquote>
              )}
            </li>
          ))}
          <li className="text-gray-500 italic pt-1">
            Retrieved source text above is separate from the AI explanation. Verify critical provisions against an official government source before relying on them legally.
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
      text: "Hello 👋 I'm your AI Legal Assistant. I answer questions about the Constitution of India using retrieved passages. How can I help you today?",
      citations: [],
    },
  ]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const messagesEndRef = useRef(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  const handleSend = async () => {
    if (!input.trim() || isLoading) return;

    const userMessage = input.trim();
    setInput("");

    setMessages((prev) => [...prev, { sender: "user", text: userMessage, citations: [] }]);
    setIsLoading(true);

    try {
      const response = await sendMessage(userMessage);

      setMessages((prev) => [
        ...prev,
        {
          sender: "ai",
          text: response.reply,
          citations: response.citations ?? [],
          ragStatus: response.ragStatus,
        },
      ]);
    } catch (error) {
      console.error("Chat error:", error);

      let errorMessage = "Sorry, I encountered an error. Please try again.";
      if (error.response?.status === 401) {
        errorMessage = "Please login to use the chatbot.";
      } else if (error.response?.data?.message) {
        errorMessage = error.response.data.message;
      }

      setMessages((prev) => [
        ...prev,
        { sender: "ai", text: errorMessage, citations: [] },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <section className="px-6 py-8">
      <div className="max-w-4xl mx-auto">

        {/* Page Title */}
        <h1 className="text-2xl font-semibold text-primary mb-1">
          AI Legal Assistant
        </h1>
        <p className="text-xs text-gray-500 mb-4">
          Answers are grounded in retrieved passages from the Constitution of India.
          Always verify with an official government source or qualified lawyer.
        </p>

        {/* Chat Box */}
        <div className="flex flex-col h-[72vh] border border-borderColor rounded-xl bg-white shadow-sm">

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-6 space-y-4">
            {messages.map((msg, index) => (
              <div
                key={index}
                className={`flex ${msg.sender === "user" ? "justify-end" : "justify-start"}`}
              >
                <div className={`max-w-[80%]`}>
                  <div
                    className={`px-4 py-3 rounded-lg text-sm whitespace-pre-wrap ${
                      msg.sender === "user"
                        ? "bg-primary text-white"
                        : "bg-light text-gray-700 border border-borderColor"
                    }`}
                  >
                    {msg.text}
                  </div>
                  {/* Citations appear below AI messages only */}
                  {msg.sender === "ai" && (
                    <CitationsBlock citations={msg.citations} />
                  )}
                </div>
              </div>
            ))}

            {/* Loading indicator */}
            {isLoading && (
              <div className="flex justify-start">
                <div className="max-w-[75%] px-4 py-3 rounded-lg text-sm bg-light text-gray-700 border border-borderColor">
                  <div className="flex gap-1">
                    <span className="w-2 h-2 bg-gray-400 rounded-full animate-bounce"></span>
                    <span className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: "0.1s" }}></span>
                    <span className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: "0.2s" }}></span>
                  </div>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Input Area */}
          <div className="border-t border-borderColor p-4 flex gap-3">
            <input
              type="text"
              placeholder="Ask about the Constitution of India…"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSend()}
              disabled={isLoading}
              maxLength={2000}
              className="flex-1 px-4 py-2 rounded-lg border border-borderColor focus:outline-none focus:ring-2 focus:ring-primary disabled:bg-gray-100 disabled:cursor-not-allowed"
            />
            <button
              onClick={handleSend}
              disabled={isLoading || !input.trim()}
              className="px-5 py-2 rounded-lg bg-primary text-white font-medium hover:bg-primary-dull transition-colors disabled:bg-gray-300 disabled:cursor-not-allowed"
            >
              {isLoading ? "Sending…" : "Send"}
            </button>
          </div>

        </div>
      </div>
    </section>
  );
};

export default Chatbot;
