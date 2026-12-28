import { once } from "node:events";
import { createServer } from "node:http";
import { gunzipSync } from "node:zlib";
import { expect, it, vi } from "vite-plus/test";
import { actionFirstVersion } from "./action-first.ts";
import { createAssistant } from "./banking.ts";
import { scenarios } from "./dataset.ts";
import { evaluateCase } from "./evaluation.ts";
import { maskTraceData, publishExperiment, withLangfuse } from "./langfuse.ts";

it("exports masked experiment and chat traces with scores", async () => {
  const requests: { url?: string; body: string }[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const buffer = Buffer.concat(chunks);
    const body = req.headers["content-encoding"] === "gzip" ? gunzipSync(buffer) : buffer;
    requests.push({ url: req.url, body: body.toString("utf8") });
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/api/public/projects") {
      res.end(JSON.stringify({ data: [{ id: "test-project", name: "Synthetic project" }] }));
    } else if (req.url === "/api/public/scores" || req.url === "/api/public/otel/v1/traces") {
      res.end("{}");
    } else {
      res.writeHead(404).end("{}");
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing test listener port.");
    vi.stubEnv("LANGFUSE_PUBLIC_KEY", "pk-local-fixture");
    vi.stubEnv("LANGFUSE_SECRET_KEY", "sk-local-fixture");
    vi.stubEnv("LANGFUSE_BASE_URL", `http://127.0.0.1:${address.port}`);
    const assistant = createAssistant(async () => "Dispute the synthetic example charge.");
    const run = await withLangfuse(async (client) => {
      await assistant("I lost my card 4111-1111-1111-1111.", "everyday");
      return publishExperiment(
        client,
        scenarios,
        (scenario) =>
          evaluateCase(scenario, assistant, undefined, async () => ({
            pass: true,
            reason: "Stub action-first verdict.",
          })),
        { promptVersion: "fixture-v1", actionFirstVersion },
      );
    });
    expect(run.cases.map(({ id }) => id)).toEqual(scenarios.map(({ id }) => id));
    expect(run.cases[0].scores).toContainEqual(
      expect.objectContaining({
        name: "required_content",
        value: 0,
        comment: "Missing guidance: using the app, keeping the receipt or transaction details.",
      }),
    );
    expect(run.experimentUrl).toContain("/project/test-project/experiments");
    const traces = requests
      .filter(({ url }) => url === "/api/public/otel/v1/traces")
      .map(({ body }) => body)
      .join("");
    const scores = requests
      .filter(({ url }) => url === "/api/public/scores")
      .map(({ body }) => body)
      .join("");
    expect(traces).toContain("experiment-item-run");
    expect(traces).toContain(actionFirstVersion);
    expect(traces).toContain("mask-and-route-input");
    expect(traces).toContain("I lost my card [REDACTED_CARD].");
    expect(traces).toContain("[REDACTED_CARD]");
    expect(traces).not.toContain("4111-1111-1111-1111");
    expect(traces).not.toContain("customer@example.test");
    expect(scores.match(/"name":"privacy"/g)).toHaveLength(8);
    expect(scores.match(/"name":"action_first"/g)).toHaveLength(4);
  } finally {
    vi.unstubAllEnvs();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}, 20_000);

it("masks trace payloads of any shape without dropping non-text values", () => {
  expect(maskTraceData("card 4111 1111 1111 1111")).toBe("card [REDACTED_CARD]");
  expect(maskTraceData(30_000)).toBe(30_000);
  expect(maskTraceData({ content: "4111-1111-1111-1111", maxSteps: 1 })).toEqual({
    content: "[REDACTED_CARD]",
    maxSteps: 1,
  });
});
