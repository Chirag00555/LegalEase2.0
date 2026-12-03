import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { sendEmail } from "../../services/email/email.service.js";

function withEnv(vars, fn) {
  const previous = {};
  for (const key of Object.keys(vars)) {
    previous[key] = process.env[key];
    if (vars[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = vars[key];
    }
  }

  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const key of Object.keys(vars)) {
        if (previous[key] === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = previous[key];
        }
      }
    });
}

describe("email.service", () => {
  test("throws EMAIL_CONFIG_MISSING when no provider credentials exist", async () => {
    await withEnv(
      {
        EMAIL_PROVIDER: undefined,
        BREVO_API_KEY: undefined,
        EMAIL_FROM: undefined,
        EMAIL_USER: undefined,
        EMAIL_PASS: undefined,
      },
      async () => {
        await assert.rejects(
          () => sendEmail({ to: "user@example.com", subject: "OTP", text: "123456" }),
          (err) => err.code === "EMAIL_CONFIG_MISSING"
        );
      }
    );
  });

  test("throws EMAIL_CONFIG_MISSING when BREVO_API_KEY is set without sender email", async () => {
    await withEnv(
      {
        EMAIL_PROVIDER: "brevo",
        BREVO_API_KEY: "xkeysib-test-key",
        EMAIL_FROM: undefined,
        EMAIL_USER: undefined,
      },
      async () => {
        await assert.rejects(
          () => sendEmail({ to: "user@example.com", subject: "OTP", text: "123456" }),
          (err) => err.code === "EMAIL_CONFIG_MISSING"
        );
      }
    );
  });

  test("sends email via Brevo HTTPS API with expected headers and payload", async (t) => {
    let capturedUrl = null;
    let capturedOptions = null;

    t.mock.method(globalThis, "fetch", async (url, options) => {
      capturedUrl = url;
      capturedOptions = options;
      return {
        ok: true,
        status: 201,
        json: async () => ({ messageId: "<brevo-msg-123>" }),
      };
    });

    await withEnv(
      {
        EMAIL_PROVIDER: undefined,
        BREVO_API_KEY: "xkeysib-test-key",
        EMAIL_FROM: "sender@example.com",
        EMAIL_USER: undefined,
        EMAIL_PASS: undefined,
      },
      async () => {
        const result = await sendEmail({
          to: "user@example.com",
          subject: "Verify Email",
          text: "Your OTP is 123456",
          html: "<p>Your OTP is <strong>123456</strong></p>",
        });

        assert.equal(result.messageId, "<brevo-msg-123>");
        assert.equal(capturedUrl, "https://api.brevo.com/v3/smtp/email");
        assert.equal(capturedOptions.method, "POST");
        assert.equal(capturedOptions.headers["api-key"], "xkeysib-test-key");
        assert.equal(capturedOptions.headers["Content-Type"], "application/json");

        const body = JSON.parse(capturedOptions.body);
        assert.deepEqual(body, {
          sender: { name: "LegalEase Support", email: "sender@example.com" },
          to: [{ email: "user@example.com" }],
          subject: "Verify Email",
          htmlContent: "<p>Your OTP is <strong>123456</strong></p>",
          textContent: "Your OTP is 123456",
        });
      }
    );
  });

  test("throws EMAIL_SEND_FAILED on non-2xx Brevo API response", async (t) => {
    t.mock.method(globalThis, "fetch", async () => ({
      ok: false,
      status: 401,
      statusText: "Unauthorized",
      json: async () => ({ message: "Key not found" }),
    }));

    await withEnv(
      {
        EMAIL_PROVIDER: "brevo",
        BREVO_API_KEY: "bad-key",
        EMAIL_FROM: "sender@example.com",
      },
      async () => {
        await assert.rejects(
          () => sendEmail({ to: "user@example.com", subject: "OTP", text: "123456" }),
          (err) => err.code === "EMAIL_SEND_FAILED"
        );
      }
    );
  });

  test("throws EMAIL_SEND_FAILED on network error", async (t) => {
    t.mock.method(globalThis, "fetch", async () => {
      throw new Error("network failure");
    });

    await withEnv(
      {
        EMAIL_PROVIDER: "brevo",
        BREVO_API_KEY: "xkeysib-test-key",
        EMAIL_FROM: "sender@example.com",
      },
      async () => {
        await assert.rejects(
          () => sendEmail({ to: "user@example.com", subject: "OTP", text: "123456" }),
          (err) => err.code === "EMAIL_SEND_FAILED"
        );
      }
    );
  });
});
