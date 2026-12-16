import { buildContext, routeChatMessage } from "../../services/rag/intentRouter.service.js";

export { buildContext };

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
    const result = await routeChatMessage(userQuestion);

    return res.status(200).json({
      success: true,
      ...result,
    });
  } catch (error) {
    console.error("Chatbot Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Failed to get AI response. Please try again.",
    });
  }
};
