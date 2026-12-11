import type {
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3FinishReason,
  LanguageModelV3StreamPart,
  LanguageModelV3Usage,
} from "@ai-sdk/provider";
import { Mastra } from "@mastra/core";
import { Agent } from "@mastra/core/agent";
import type { RequestContext } from "@mastra/core/request-context";
import { SimpleAuth } from "@mastra/core/server";
import { InMemoryStore } from "@mastra/core/storage";
import { Memory } from "@mastra/memory";
import { propagateAttributes } from "@langfuse/tracing";
import { createAssistant } from "../banking.ts";
import { configuredModel, createModelResponder, promptVersions } from "../mastra.ts";

process.env.MASTRA_TELEMETRY_DISABLED ??= "true";

const mode = process.env.STUDIO_MODE || "fixture";
if (mode !== "fixture" && mode !== "model") {
  throw new Error("STUDIO_MODE must be fixture or model.");
}
const ask = createAssistant(
  mode === "model"
    ? createModelResponder(configuredModel("ASSISTANT_MODEL"), "baseline")
    : undefined,
);
const tracing = process.env.LANGFUSE_ENABLED || "false";
if (tracing !== "true" && tracing !== "false") {
  throw new Error("LANGFUSE_ENABLED must be true or false.");
}
const telemetry =
  tracing === "true" ? await (await import("../langfuse.ts")).startLangfuse() : undefined;
if (telemetry) process.once("beforeExit", () => telemetry.shutdown());

const promptVersion = mode === "model" ? promptVersions.baseline.id : "fixture-v1";

async function respond({ prompt }: LanguageModelV3CallOptions, sessionId?: string) {
  const userTurn = prompt.findLast((message) => message.role === "user");
  const text = userTurn?.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
  if (!text?.trim()) return "Send a text message about a card dispute or a lost card.";
  try {
    const reply = await propagateAttributes(
      {
        traceName: "financial-assistant-chat",
        sessionId: sessionId?.slice(0, 200),
        version: promptVersion,
        tags: ["mastra-studio", mode],
        metadata: { interface: "mastra-studio", mode, promptVersion },
      },
      () => ask(text, "everyday"),
    );
    const traceUrl = telemetry ? await telemetry.client.getTraceUrl(reply.traceId) : undefined;
    const source = reply.sources.length ? `\n\nSource: ${reply.sources.join(", ")}` : "";
    const trace = traceUrl ? `\n\n[View trace in Langfuse](${traceUrl})` : "";
    return `${reply.text}${source}${trace}`;
  } finally {
    if (telemetry) await telemetry.flush();
  }
}
const finishReason: LanguageModelV3FinishReason = { unified: "stop", raw: undefined };
const usage: LanguageModelV3Usage = {
  inputTokens: {
    total: undefined,
    noCache: undefined,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: undefined, text: undefined, reasoning: undefined },
};

// Mastra adds the memory thread after resolving the model, so read it when the call runs.
function threadId(requestContext: RequestContext) {
  const memory = requestContext.get("MastraMemory") as { thread?: { id?: unknown } } | undefined;
  return typeof memory?.thread?.id === "string" ? memory.thread.id : undefined;
}

// Keep Studio's chat transport separate from the shared assistant's routing and provider call.
const studioAdapter = (requestContext: RequestContext): LanguageModelV3 => ({
  specificationVersion: "v3",
  provider: "concierge",
  modelId: mode,
  supportedUrls: {},
  async doGenerate(options) {
    return {
      content: [{ type: "text", text: await respond(options, threadId(requestContext)) }],
      finishReason,
      usage,
      warnings: [],
    };
  },
  async doStream(options) {
    const text = await respond(options, threadId(requestContext));
    return {
      stream: new ReadableStream<LanguageModelV3StreamPart>({
        start(controller) {
          controller.enqueue({ type: "stream-start", warnings: [] });
          controller.enqueue({ type: "text-start", id: "reply" });
          controller.enqueue({ type: "text-delta", id: "reply", delta: text });
          controller.enqueue({ type: "text-end", id: "reply" });
          controller.enqueue({ type: "finish", finishReason, usage });
          controller.close();
        },
      }),
    };
  },
});

const financialAssistant = new Agent({
  id: "financial-assistant",
  name: "Financial assistant",
  description: `Synthetic financial assistant; initial scenarios cover card support (${mode} mode).`,
  instructions: "Concierge delegates each text message to the guarded financial assistant.",
  model: ({ requestContext }) => studioAdapter(requestContext),
  memory: new Memory({
    options: {
      lastMessages: 10,
      semanticRecall: false,
      workingMemory: { enabled: false },
      generateTitle: false,
    },
  }),
});

const hosted = process.env.CONCIERGE_HOSTED === "true" || process.env.NODE_ENV === "production";
const apiTokens: Record<string, { id: string; name: string }> = Object.create(null);
const apiToken = process.env.CONCIERGE_API_TOKEN?.trim();
if (apiToken) apiTokens[apiToken] = { id: "concierge-api", name: "Concierge API" };

export const mastra = new Mastra({
  storage: new InMemoryStore({ id: "concierge-studio" }),
  agents: { financialAssistant },
  server: hosted
    ? { host: "0.0.0.0", auth: new SimpleAuth({ tokens: apiTokens }) }
    : { host: "127.0.0.1" },
});
