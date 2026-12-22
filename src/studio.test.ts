import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { gunzipSync } from "node:zlib";
import { expect, it } from "vite-plus/test";

it("traces Studio chats as one masked Langfuse session per thread", async () => {
  const requests: { url?: string; body: string }[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const buffer = Buffer.concat(chunks);
    const body = req.headers["content-encoding"] === "gzip" ? gunzipSync(buffer) : buffer;
    requests.push({ url: req.url, body: body.toString("utf8") });
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/api/public/projects") {
      res.end(JSON.stringify({ data: [{ id: "studio-project", name: "Synthetic project" }] }));
    } else if (req.url === "/api/public/otel/v1/traces") {
      res.end("{}");
    } else if (req.url === "/openrouter") {
      const request = JSON.parse(body.toString("utf8"));
      res.end(
        JSON.stringify({
          id: "chat_studio",
          object: "chat.completion",
          created: 1,
          model: request.model,
          choices: [
            {
              index: 0,
              finish_reason: "stop",
              message: {
                role: "assistant",
                content:
                  "Lock the card in the app, report it through secure support, and request a replacement. SYNTHETIC_OUTPUT",
              },
            },
          ],
          usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
        }),
      );
    } else {
      res.writeHead(404).end("{}");
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing test listener port.");
    const origin = `http://127.0.0.1:${address.port}`;
    const script = `
      const fetchReal = globalThis.fetch;
      globalThis.fetch = (input, options) => {
        const url = new URL(input instanceof Request ? input.url : input);
        if (url.href === "https://openrouter.ai/api/v1/chat/completions") {
          return fetchReal(${JSON.stringify(`${origin}/openrouter`)}, options);
        }
        if (url.origin !== ${JSON.stringify(origin)}) throw new Error("Unmocked network target.");
        return fetchReal(input, options);
      };
      const { mastra } = await import("./src/mastra/index.ts");
      for (let i = 0; i < 2; i++) {
        const stream = await mastra.getAgent("financialAssistant").stream(
          "I lost my card 4111-1111-1111-1111. SYNTHETIC_INPUT",
          { memory: { thread: "studio-thread-a", resource: "studio-user" } }
        );
        let text = "";
        for await (const chunk of stream.textStream) text += chunk;
        console.log(JSON.stringify({ text }));
      }
      await mastra.shutdown();
    `;
    const result = await promisify(execFile)(
      process.execPath,
      ["--input-type=module", "-e", script],
      {
        // Cold Mastra and OpenTelemetry imports take ~20 s alone and longer under parallel test files.
        timeout: 90_000,
        env: {
          ...process.env,
          STUDIO_MODE: "model",
          ASSISTANT_MODEL: "openrouter/openai/gpt-4o-mini",
          OPENROUTER_API_KEY: "synthetic-only",
          LANGFUSE_ENABLED: "true",
          LANGFUSE_PUBLIC_KEY: "pk-local-fixture",
          LANGFUSE_SECRET_KEY: "sk-local-fixture",
          LANGFUSE_BASE_URL: origin,
          MASTRA_TELEMETRY_DISABLED: "true",
        },
      },
    );
    expect(result.stdout.match(/View trace in Langfuse/g)).toHaveLength(2);
    expect(result.stdout).toContain(`${origin}/project/studio-project/traces/`);
    expect(result.stdout).toContain("Source: CARD-02");
    const generations = requests.filter(({ url }) => url === "/openrouter");
    expect(generations).toHaveLength(2);
    expect(generations[0].body).toContain("[REDACTED_CARD]");
    expect(generations[0].body).not.toContain("4111-1111-1111-1111");
    const traces = requests
      .filter(({ url }) => url === "/api/public/otel/v1/traces")
      .map(({ body }) => body)
      .join("");
    for (const name of [
      "financial-assistant-chat",
      "answer-message",
      "mask-and-route-input",
      "retrieve-policy",
      "generate-response",
    ]) {
      expect(traces).toContain(`"${name}"`);
    }
    expect(traces.match(/"studio-thread-a"/g)?.length).toBeGreaterThanOrEqual(2);
    expect(traces).toContain('"langfuse.environment"');
    expect(traces).toContain('"development"');
    expect(traces).toContain("financial-baseline-v1");
    expect(traces).toContain("openai/gpt-4o-mini");
    expect(traces).toContain("I lost my card [REDACTED_CARD]. SYNTHETIC_INPUT");
    expect(traces).toContain("SYNTHETIC_OUTPUT");
    expect(traces).toContain('\\"role\\":\\"assistant\\"');
    expect(traces).not.toContain("4111-1111-1111-1111");
    expect(traces).not.toContain("studio-chat");
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}, 120_000);
