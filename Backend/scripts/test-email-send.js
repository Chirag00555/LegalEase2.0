import dotenv from "dotenv";
import { sendEmail } from "../src/services/email/email.service.js";

dotenv.config();

const recipient = (process.env.EMAIL_FROM || process.env.EMAIL_USER)?.trim();
const provider = process.env.EMAIL_PROVIDER?.trim() || (process.env.BREVO_API_KEY ? "brevo" : "smtp");

console.log("Testing Email Sending...");
console.log("Provider:", provider);
console.log("Recipient:", recipient || "(not set)");

const sendTestEmail = async () => {
  if (!recipient) {
    console.error("Set EMAIL_FROM or EMAIL_USER in .env before running this script.");
    process.exit(1);
  }

  try {
    console.log("Attempting to send mail...");
    const info = await sendEmail({
      to: recipient,
      subject: "Test Email from LegalEase Scripts",
      text: "This is a test email to verify email delivery configuration.",
      html: "<p>This is a test email to verify email delivery configuration.</p>",
    });
    console.log("Email sent successfully!");
    console.log("Response:", info?.messageId || JSON.stringify(info));
  } catch (error) {
    console.error("FAILED to send email.");
    console.error(error?.cause?.message || error.message);
    process.exit(1);
  }
};

sendTestEmail();
