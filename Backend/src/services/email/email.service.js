import nodemailer from "nodemailer";
import dotenv from "dotenv";

dotenv.config();

const EMAIL_CONFIG_MISSING = "EMAIL_CONFIG_MISSING";
const EMAIL_SEND_FAILED = "EMAIL_SEND_FAILED";
const BREVO_API_URL = "https://api.brevo.com/v3/smtp/email";
const EMAIL_TIMEOUT_MS = 10000;

let cachedSmtpKey = null;
let cachedTransporter = null;

function createConfigError(message) {
  const error = new Error(message);
  error.code = EMAIL_CONFIG_MISSING;
  return error;
}

function createSendError(cause) {
  const error = new Error("Failed to send email");
  error.code = EMAIL_SEND_FAILED;
  error.cause = cause;
  return error;
}

function getSmtpTransporter(user, pass) {
  const key = `${user}:${pass}`;
  if (!cachedTransporter || cachedSmtpKey !== key) {
    cachedSmtpKey = key;
    cachedTransporter = nodemailer.createTransport({
      service: "gmail",
      auth: { user, pass },
    });
  }
  return cachedTransporter;
}

function resolveProvider() {
  const explicit = process.env.EMAIL_PROVIDER?.trim().toLowerCase();
  if (explicit) return explicit;
  if (process.env.BREVO_API_KEY?.trim()) return "brevo";
  return "smtp";
}

async function sendViaBrevo({ to, subject, text, html, apiKey, fromEmail }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), EMAIL_TIMEOUT_MS);

  const payload = {
    sender: { name: "LegalEase Support", email: fromEmail },
    to: [{ email: to }],
    subject,
  };
  if (html) payload.htmlContent = html;
  if (text) payload.textContent = text;

  try {
    const response = await fetch(BREVO_API_URL, {
      method: "POST",
      headers: {
        "api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errorBody = await response.json().catch(() => null);
      const detail = errorBody?.message || response.statusText || "Brevo API error";
      throw new Error(`Brevo API error (${response.status}): ${detail}`);
    }

    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function sendViaSmtp({ to, subject, text, html, user, pass }) {
  const transporter = getSmtpTransporter(user, pass);
  return transporter.sendMail({
    from: `"LegalEase Support" <${user}>`,
    to,
    subject,
    text,
    html,
  });
}

export const sendEmail = async ({ to, subject, text, html }) => {
  const provider = resolveProvider();

  if (provider === "brevo") {
    const apiKey = process.env.BREVO_API_KEY?.trim();
    const fromEmail = (process.env.EMAIL_FROM || process.env.EMAIL_USER)?.trim();

    if (!apiKey || !fromEmail) {
      throw createConfigError("Email service is not configured");
    }

    try {
      return await sendViaBrevo({ to, subject, text, html, apiKey, fromEmail });
    } catch (error) {
      console.error("Error sending email via Brevo:", error.message);
      throw createSendError(error);
    }
  }

  if (provider === "smtp") {
    const user = process.env.EMAIL_USER?.trim();
    const pass = process.env.EMAIL_PASS?.trim();

    if (!user || !pass) {
      throw createConfigError("Email service is not configured");
    }

    try {
      return await sendViaSmtp({ to, subject, text, html, user, pass });
    } catch (error) {
      console.error("Error sending email:", error);
      throw createSendError(error);
    }
  }

  throw createConfigError(`Unsupported EMAIL_PROVIDER: ${provider}`);
};
