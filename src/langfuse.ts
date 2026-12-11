import { LangfuseClient } from "@langfuse/client";
import { isLangfuseSpan, LangfuseSpanProcessor } from "@langfuse/otel";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { maskSensitiveData } from "./banking.ts";
import { datasetVersion } from "./dataset.ts";
import type { Scenario } from "./dataset.ts";
import type { evaluateCase, Score } from "./evaluation.ts";

function caseId(input: unknown) {
  if (input && typeof input === "object" && "id" in input && typeof input.id === "string") {
    return input.id;
  }
  throw new Error("Missing experiment case ID.");
}

export function maskTraceData(data: unknown): unknown {
  if (typeof data === "string") return maskSensitiveData(data).text;
  if (data === null || typeof data !== "object") return data;
  const masked = maskSensitiveData(JSON.stringify(data)).text;
  try {
    return JSON.parse(masked);
  } catch {
    return masked;
  }
}

export async function startLangfuse() {
  const publicKey = process.env.LANGFUSE_PUBLIC_KEY;
  const secretKey = process.env.LANGFUSE_SECRET_KEY;
  if (!publicKey?.trim() || !secretKey?.trim()) {
    throw new Error("Langfuse requires LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY.");
  }
  const baseUrl = new URL(process.env.LANGFUSE_BASE_URL || "https://cloud.langfuse.com");
  if (
    baseUrl.protocol !== "https:" &&
    !(
      baseUrl.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(baseUrl.hostname)
    )
  ) {
    throw new Error("LANGFUSE_BASE_URL must use HTTPS except on loopback.");
  }
  const settings = { publicKey, secretKey, baseUrl: baseUrl.href.replace(/\/$/, "") };
  const client = new LangfuseClient(settings);
  if (!(await client.getProjectId())) throw new Error("Could not resolve the Langfuse project.");
  const environment = process.env.LANGFUSE_TRACING_ENVIRONMENT || "development";
  if (!/^(?!langfuse)[a-z0-9_-]{1,40}$/.test(environment)) {
    throw new Error("LANGFUSE_TRACING_ENVIRONMENT must be a lowercase environment name.");
  }
  const release = process.env.LANGFUSE_RELEASE || process.env.GITHUB_SHA || undefined;
  const processor = new LangfuseSpanProcessor({
    ...settings,
    environment,
    release,
    mediaUploadEnabled: false,
    shouldExportSpan: ({ otelSpan }) => isLangfuseSpan(otelSpan),
    mask: ({ data }) => maskTraceData(data),
  });
  const sdk = new NodeSDK({
    serviceName: "concierge",
    autoDetectResources: false,
    metricReaders: [],
    logRecordProcessors: [],
    spanProcessors: [processor],
  });
  sdk.start();
  return {
    client,
    async flush() {
      await Promise.all([client.flush(), processor.forceFlush()]);
    },
    async shutdown() {
      await Promise.all([client.flush(), sdk.shutdown()]);
    },
  };
}

export async function withLangfuse<T>(run: (client: LangfuseClient) => Promise<T>): Promise<T> {
  const telemetry = await startLangfuse();
  try {
    return await run(telemetry.client);
  } finally {
    await telemetry.shutdown();
  }
}

export async function publishExperiment(
  client: LangfuseClient,
  scenarios: Scenario[],
  runCase: (scenario: Scenario) => ReturnType<typeof evaluateCase>,
  metadata: Record<string, string>,
) {
  const byId = new Map(scenarios.map((scenario) => [scenario.id, scenario]));
  const result = await client.experiment.run({
    name: `${datasetVersion}: ${metadata.promptVersion}`,
    description: "Synthetic Concierge financial assistant card-support regression dataset",
    metadata,
    maxConcurrency: 2,
    data: scenarios.map(({ id, message, persona, rubric }) => ({
      input: { id, persona, message: maskSensitiveData(message).text },
      expectedOutput: rubric,
    })),
    task: async ({ input }) => {
      const scenario = byId.get(caseId(input));
      if (!scenario) throw new Error("Unknown experiment case.");
      const { reply, scores } = await runCase(scenario);
      return { reply, scores };
    },
    evaluators: [async ({ output }: { output: { scores: Score[] } }) => output.scores],
  });
  return {
    experimentId: result.experimentId,
    experimentUrl: result.experimentUrl,
    runName: result.runName,
    cases: result.itemResults.map((item) => ({
      id: caseId(item.item.input),
      scores: item.evaluations,
    })),
  };
}
