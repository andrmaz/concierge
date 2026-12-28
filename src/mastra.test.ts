import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { createAssistant } from "./banking.ts";

beforeEach(() => {
  vi.stubEnv("LANGFUSE_ENABLED", "false");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("uses the grounded candidate prompt and validates the judge response", async () => {
  vi.stubEnv("OPENROUTER_API_KEY", "synthetic-only");
  vi.stubEnv("MASTRA_TELEMETRY_DISABLED", "true");
  const generated = "Lock the card in the app and report it via secure support.";
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    const request = JSON.parse(String(init.body));
    const isJudge = request.model === "openai/gpt-4.1-mini";
    expect(request.provider).toMatchObject({ data_collection: "deny" });
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer synthetic-only");
    if (isJudge) {
      expect(JSON.stringify(request.messages)).toContain("one-sentence");
      if (JSON.stringify(request.messages).includes("action-first clarity")) {
        expect(JSON.stringify(request.messages)).not.toContain("professional and useful");
      }
    } else {
      expect(JSON.stringify(request.messages)).toContain("demo financial assistant");
      expect(JSON.stringify(request.messages)).toContain("Policy CARD-02");
      expect(JSON.stringify(request.messages)).toContain("Lead with the next action");
      expect(JSON.stringify(request.messages)).toContain("[REDACTED_CARD]");
      expect(JSON.stringify(request.messages)).not.toContain("4111111111111111");
    }
    return Response.json({
      id: "chat_demo",
      object: "chat.completion",
      created: 1,
      model: request.model,
      choices: [
        {
          index: 0,
          finish_reason: "stop",
          message: {
            role: "assistant",
            content: isJudge
              ? JSON.stringify({ pass: true, reason: "Follows the test policy." })
              : generated,
          },
        },
      ],
      usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
    });
  });
  vi.stubGlobal("fetch", fetch);
  const { createModelResponder, createJudge } = await import("./mastra.ts");
  const assistant = createAssistant(
    createModelResponder("openrouter/openai/gpt-4o-mini", "candidate"),
  );
  const reply = await assistant("I lost my card 4111111111111111", "everyday");
  expect(reply).toMatchObject({ text: generated, sources: ["CARD-02"] });
  await expect(
    createJudge("openrouter/openai/gpt-4.1-mini")({
      message: "I lost my card",
      rubric: "Explain how to lock and report the card.",
      response: reply.text,
    }),
  ).resolves.toEqual({ pass: true, reason: "Follows the test policy." });
  await expect(
    createJudge(
      "openrouter/openai/gpt-4.1-mini",
      "action-first",
    )({
      message: "I lost my card",
      rubric: "Lead with locking the card.",
      response: reply.text,
    }),
  ).resolves.toMatchObject({ pass: true });
  expect(JSON.stringify(fetch.mock.calls[2])).toContain("action-first clarity");
  expect(fetch).toHaveBeenCalledTimes(3);
}, 20_000);

it("configures both model roles for OpenRouter and rejects missing credentials or direct providers", async () => {
  const { configuredModel } = await import("./mastra.ts");
  vi.stubEnv("ASSISTANT_MODEL", undefined);
  vi.stubEnv("JUDGE_MODEL", undefined);
  vi.stubEnv("OPENROUTER_API_KEY", undefined);
  expect(() => configuredModel("ASSISTANT_MODEL")).toThrow("OPENROUTER_API_KEY");
  vi.stubEnv("OPENROUTER_API_KEY", "synthetic-only");
  expect(configuredModel("ASSISTANT_MODEL")).toBe("openrouter/openai/gpt-4o-mini");
  expect(configuredModel("JUDGE_MODEL")).toBe("openrouter/openai/gpt-4.1-mini");
  vi.stubEnv("ASSISTANT_MODEL", "openai/gpt-4o-mini");
  expect(() => configuredModel("ASSISTANT_MODEL")).toThrow("openrouter/<provider>/<model>");
  vi.stubEnv("ASSISTANT_MODEL", "openrouter/anthropic/claude-sonnet-4.5");
  expect(configuredModel("ASSISTANT_MODEL")).toBe("openrouter/anthropic/claude-sonnet-4.5");
});

it("streams a fixture reply for the latest Studio user turn through shared routing", async () => {
  vi.resetModules();
  vi.stubEnv("STUDIO_MODE", undefined);
  vi.stubEnv("MASTRA_TELEMETRY_DISABLED", "true");
  const { mastra } = await import("./mastra/index.ts");
  const stream = await mastra.getAgent("financialAssistant").stream([
    { role: "user", content: "I don't recognize a charge. What do I do?" },
    { role: "assistant", content: "Open a dispute in the banking app. Source: CARD-01" },
    { role: "user", content: "I lost my card." },
  ]);
  let text = "";
  for await (const chunk of stream.textStream) text += chunk;

  expect(text).toContain("Lock the card in the banking app.");
  expect(text).toContain("Source: CARD-02");
  expect(text).not.toContain("CARD-01");
});

it("supports Studio branch history without persisting threads across server instances", async () => {
  vi.resetModules();
  vi.stubEnv("STUDIO_MODE", "fixture");
  vi.stubEnv("MASTRA_TELEMETRY_DISABLED", "true");
  const { mastra } = await import("./mastra/index.ts");
  const agent = mastra.getAgent("financialAssistant");
  const memory = await agent.getMemory();
  if (!memory) throw new Error("Studio requires memory for thread history.");
  const thread = await memory.createThread({ resourceId: "studio-test" });
  const stream = await agent.stream("I lost my card.", {
    memory: { thread: thread.id, resource: "studio-test" },
  });
  let text = "";
  for await (const chunk of stream.textStream) text += chunk;
  expect(text).toContain("Source: CARD-02");
  await expect(memory.getBranchHistory({ threadId: thread.id })).resolves.toMatchObject({
    history: [{ thread: { id: thread.id }, branch: null }],
  });

  vi.resetModules();
  const fresh = await import("./mastra/index.ts");
  const freshMemory = await fresh.mastra.getAgent("financialAssistant").getMemory();
  if (!freshMemory) throw new Error("Studio requires memory for thread history.");
  await expect(freshMemory.getThreadById({ threadId: thread.id })).resolves.toBeNull();
});

it.each([undefined, "synthetic-only"])(
  "requires an explicitly configured bearer token in hosted mode (%s)",
  async (token) => {
    vi.resetModules();
    vi.stubEnv("STUDIO_MODE", "fixture");
    vi.stubEnv("MASTRA_TELEMETRY_DISABLED", "true");
    vi.stubEnv("CONCIERGE_HOSTED", "true");
    vi.stubEnv("CONCIERGE_API_TOKEN", token);
    const { mastra } = await import("./mastra/index.ts");
    const auth = mastra.getServer()?.auth;
    if (!auth || !("authenticateToken" in auth) || typeof auth.authenticateToken !== "function") {
      throw new Error("Hosted Mastra API must have an auth provider.");
    }

    const request = new Request("http://127.0.0.1/api/agents");
    await expect(auth.authenticateToken("constructor", request)).resolves.toBeNull();
    const user = await auth.authenticateToken("synthetic-only", request);
    if (token) {
      expect(user).toMatchObject({ id: "concierge-api" });
    } else {
      expect(user).toBeNull();
    }
  },
);
