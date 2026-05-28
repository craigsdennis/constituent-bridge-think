import { Think } from "@cloudflare/think";
import { createWorkersAI } from "workers-ai-provider";
import { callable, getAgentByName, routeAgentEmail, routeAgentRequest } from "agents";
import { createSecureReplyEmailResolver, isAutoReplyEmail, type AgentEmail } from "agents/email";
import { tool, type LanguageModel, type ToolSet, type UIMessage } from "ai";
import PostalMime from "postal-mime";
import { z } from "zod";
import type { BridgeThreadState, CaseAnalysis, ComplaintInput, DemoEmailInput } from "./shared";

type EnvWithOptionalSecrets = Env & { EMAIL_SECRET?: string };

const EMPTY_STATE: BridgeThreadState = {
  source: "paste",
  status: "empty",
  subject: "New constituent message",
  constituentEmail: "",
  originalText: "",
  receivedAt: null,
  updatedAt: null,
  mepName: "MEP",
  mepNativeLanguage: "Polish",
  analysis: null
};

const analysisSchema = z.object({
  detectedLanguage: z.string().describe("The original language, for example French or Portuguese."),
  translatedText: z.string().describe("Faithful translation into the MEP's native language."),
  summary: z.string().describe("Short summary in the MEP's native language."),
  mainRequest: z.string().describe("The concrete request or desired action."),
  urgency: z.enum(["low", "medium", "high"]),
  suggestedTone: z.string().describe("Recommended response tone."),
  draftReply: z.string().describe("Draft reply written in the constituent's original language."),
  draftReplyMepLanguage: z.string().describe("The same draft reply translated into the MEP's native language.")
});

function nowIso() {
  return new Date().toISOString();
}

function makeMessageId(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`;
}

function formatComplaintForModel(state: BridgeThreadState) {
  const lines = [
    "A new constituent complaint has arrived.",
    `Source: ${state.source}`,
    `MEP: ${state.mepName}`,
    `MEP native language: ${state.mepNativeLanguage}`,
    `Constituent email: ${state.constituentEmail || "unknown"}`,
    `Subject: ${state.subject}`,
    "",
    "Original constituent message:",
    state.originalText
  ];

  return lines.join("\n");
}

function makeUserMessage(text: string): UIMessage {
  return {
    id: makeMessageId("complaint"),
    role: "user",
    parts: [{ type: "text", text }]
  } as UIMessage;
}

async function sha256Slug(value: string) {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)]
    .slice(0, 12)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function threadIdForEmail(message: Pick<ForwardableEmailMessage, "from" | "to" | "headers">) {
  const messageId = message.headers.get("message-id") ?? message.headers.get("date") ?? crypto.randomUUID();
  return `email-${await sha256Slug(`${message.to}:${message.from}:${messageId}`)}`;
}

function createRawEmail(input: Pick<DemoEmailInput, "from" | "to" | "subject" | "body"> & { to: string }) {
  const messageId = `<demo-${crypto.randomUUID()}@constituent-bridge.local>`;
  const raw = [
    `From: ${input.from}`,
    `To: ${input.to}`,
    `Subject: ${input.subject}`,
    `Message-ID: ${messageId}`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "",
    input.body
  ].join("\r\n");

  return { messageId, raw };
}

function streamFromString(value: string) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(value));
      controller.close();
    }
  });
}

export class ConstituentBridgeAgent extends Think<Env, BridgeThreadState> {
  initialState: BridgeThreadState = EMPTY_STATE;
  override maxSteps = 6;

  getModel(): LanguageModel {
    return createWorkersAI({ binding: this.env.AI })("@cf/moonshotai/kimi-k2.6", {
      sessionAffinity: this.sessionAffinity
    });
  }

  getSystemPrompt() {
    const mepName = this.state.mepName || this.env.MEP_NAME || "the MEP";
    const nativeLanguage = this.state.mepNativeLanguage || this.env.MEP_NATIVE_LANGUAGE || "Polish";

    return `You are Constituent Bridge, a multilingual inbox assistant for Members of the European Parliament.

Demo context:
- The MEP is ${mepName}.
- The MEP's native working language is ${nativeLanguage}.
- EU constituents may write in any of the 24 official EU languages.

For each new constituent complaint:
1. Detect the constituent's original language.
2. Translate the original text into ${nativeLanguage} for the MEP.
3. Summarize the main request and urgency in ${nativeLanguage}.
4. Draft a respectful, practical reply in the constituent's original language.
5. Translate that draft reply into ${nativeLanguage} for the MEP.
6. Call record_case_analysis with the translation, summary, main request, urgency, tone, constituent-language draft reply, and ${nativeLanguage} draft reply before your final answer.

Do not claim a reply was sent. This is an MEP staff drafting tool. Free-form follow-up chat is allowed: answer staff questions, refine the draft, change tone, or explain the analysis. When staff ask to change, shorten, warm up, formalize, or otherwise revise the reply, call record_case_analysis again and update both draftReply and draftReplyMepLanguage together.`;
  }

  getTools(): ToolSet {
    return {
      record_case_analysis: tool({
        description: "Store the current constituent case analysis for the smart inbox UI.",
        inputSchema: analysisSchema,
        execute: async (analysis: CaseAnalysis) => {
          this.setState({
            ...this.state,
            status: "ready",
            analysis,
            updatedAt: nowIso()
          });

          return { recorded: true };
        }
      })
    };
  }

  @callable()
  async ingestComplaint(input: ComplaintInput) {
    const nextState: BridgeThreadState = {
      ...this.state,
      source: input.source,
      status: "processing",
      subject: input.subject?.trim() || "Constituent complaint",
      constituentEmail: input.constituentEmail?.trim() || "",
      originalText: input.text.trim(),
      receivedAt: this.state.receivedAt ?? nowIso(),
      updatedAt: nowIso(),
      mepName: input.mepName?.trim() || this.env.MEP_NAME || this.state.mepName,
      mepNativeLanguage: input.mepNativeLanguage?.trim() || this.env.MEP_NATIVE_LANGUAGE || this.state.mepNativeLanguage,
      analysis: null
    };

    this.setState(nextState);
    await this.saveMessages((messages) => [...messages, makeUserMessage(formatComplaintForModel(nextState))]);

    return nextState;
  }

  async onEmail(email: AgentEmail) {
    const raw = await email.getRaw();
    const parsed = await PostalMime.parse(raw);

    if (isAutoReplyEmail(parsed.headers)) {
      console.log(JSON.stringify({ message: "skipping auto-reply email", from: email.from, to: email.to }));
      return;
    }

    const body = parsed.text?.trim() || parsed.html?.replace(/<[^>]*>/g, " ").trim() || "";
    if (!body) {
      email.setReject("No readable email body found");
      return;
    }

    await this.ingestComplaint({
      source: "email",
      subject: parsed.subject || email.headers.get("subject") || "Email from constituent",
      constituentEmail: parsed.from?.address || email.from,
      mepName: email.headers.get("x-bridge-mep-name") || undefined,
      mepNativeLanguage: email.headers.get("x-bridge-mep-native-language") || undefined,
      text: body
    });
  }
}

async function routeBridgeEmail(email: ForwardableEmailMessage, env: Env, agentIdOverride?: string) {
  const emailSecret = (env as EnvWithOptionalSecrets).EMAIL_SECRET;

  await routeAgentEmail(email, env, {
    resolver: async (message) => {
      if (emailSecret) {
        const secureResolver = createSecureReplyEmailResolver(emailSecret, {
          maxAge: 7 * 24 * 60 * 60,
          onInvalidSignature: (invalidEmail, reason) => {
            console.warn(JSON.stringify({ message: "invalid signed email route", from: invalidEmail.from, reason }));
          }
        });
        const signedRoute = await secureResolver(message, env);
        if (signedRoute) return signedRoute;
      }

      return {
        agentName: "ConstituentBridgeAgent",
        agentId: agentIdOverride || (await threadIdForEmail(message))
      };
    },
    onNoRoute: (message) => message.setReject("Unable to route this message")
  });
}

async function ingestComplaintForThread(env: Env, threadId: string, input: ComplaintInput) {
  const agent = await getAgentByName(env.ConstituentBridgeAgent, threadId);
  await agent.ingestComplaint(input);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const agentResponse = await routeAgentRequest(request, env);
    if (agentResponse) return agentResponse;

    const url = new URL(request.url);

    if (url.pathname === "/api/demo-email" && request.method === "POST") {
      const input = (await request.json()) as DemoEmailInput;
      if (!input.from || !input.subject || !input.body) {
        return Response.json({ error: "from, subject, and body are required" }, { status: 400 });
      }

      const to = input.to || env.DEMO_INBOX_ADDRESS;
      const { messageId, raw } = createRawEmail({ ...input, to });
      const threadId = input.threadId || (await threadIdForEmail({
        from: input.from,
        to,
        headers: new Headers({
          subject: input.subject,
          "message-id": messageId
        })
      }));

      await routeBridgeEmail(
        {
          from: input.from,
          to,
          headers: new Headers({
            subject: input.subject,
            "message-id": messageId,
            "x-bridge-mep-name": input.mepName || "",
            "x-bridge-mep-native-language": input.mepNativeLanguage || ""
          }),
          raw: streamFromString(raw),
          rawSize: raw.length,
          setReject(reason: string) {
            throw new Error(reason);
          },
          forward() {
            return Promise.resolve({} as EmailSendResult);
          },
          reply() {
            return Promise.resolve({} as EmailSendResult);
          }
        } as ForwardableEmailMessage,
        env,
        threadId
      );

      return Response.json({ threadId });
    }

    if (url.pathname === "/api/ingest" && request.method === "POST") {
      const payload = (await request.json()) as { threadId?: string; input?: ComplaintInput };
      if (!payload.threadId || !payload.input?.text) {
        return Response.json({ error: "threadId and input.text are required" }, { status: 400 });
      }

      await ingestComplaintForThread(env, payload.threadId, payload.input);
      return Response.json({ threadId: payload.threadId });
    }

    if (url.pathname === "/api/config") {
      return Response.json({
        mepName: env.MEP_NAME,
        mepNativeLanguage: env.MEP_NATIVE_LANGUAGE,
        demoInboxAddress: env.DEMO_INBOX_ADDRESS
      });
    }

    return env.ASSETS.fetch(request);
  },

  async email(message: ForwardableEmailMessage, env: Env): Promise<void> {
    await routeBridgeEmail(message, env);
  }
} satisfies ExportedHandler<Env>;
