import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { propagateAttributes } from "@langfuse/tracing";
import { createAssistant, personas } from "./banking.ts";
import { datasetVersion, scenarios } from "./dataset.ts";
import { evaluateCase, evaluatorVersion, gateFailures, validateCaseIds } from "./evaluation.ts";
import type { CaseResult } from "./evaluation.ts";
import type { createJudge } from "./mastra.ts";

const help = `Concierge (synthetic financial assistant)

npm run ask -- "I lost my card" [--persona everyday|private] [--mode fixture|model] [--variant baseline|candidate] [--publish]
npm run evaluate -- [--mode fixture|model] [--variant baseline|candidate] [--judge] [--publish] [--report path]

Default: fixture mode, no model calls or Langfuse uploads. Use synthetic data only.`;

function choose<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
  flag: string,
): T {
  if (value === undefined) return allowed[0];
  const selected = allowed.find((option) => option === value);
  if (selected === undefined) throw new Error(`--${flag} must be ${allowed.join(" or ")}.`);
  return selected;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      mode: { type: "string" },
      variant: { type: "string" },
      persona: { type: "string" },
      judge: { type: "boolean" },
      publish: { type: "boolean" },
      report: { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (!command || command === "--help" || values.help) {
    console.log(help);
    return;
  }
  if (
    (command !== "ask" && command !== "evaluate") ||
    (command === "ask" &&
      (positionals.length !== 1 ||
        !positionals[0].trim() ||
        values.judge ||
        values.report !== undefined)) ||
    (command === "evaluate" && (positionals.length || values.persona !== undefined))
  ) {
    throw new Error(help);
  }
  const mode = choose(values.mode, ["fixture", "model"] as const, "mode");
  const variant = choose(values.variant, ["baseline", "candidate"] as const, "variant");
  const persona = choose(values.persona, personas, "persona");
  if (mode === "fixture" && (values.variant !== undefined || values.judge)) {
    throw new Error("--variant and --judge require --mode model.");
  }
  if (existsSync(".env")) process.loadEnvFile();

  const metadata: Record<string, string> = {
    datasetVersion,
    evaluatorVersion,
    mode,
    promptVersion: "fixture-v1",
    ...(process.env.GITHUB_SHA && { gitRevision: process.env.GITHUB_SHA }),
  };
  let assistant = createAssistant();
  let judge: ReturnType<typeof createJudge> | undefined;
  if (mode === "model") {
    process.env.MASTRA_TELEMETRY_DISABLED ??= "true";
    const { configuredModel, createModelResponder, createJudge, promptVersions, judgeVersion } =
      await import("./mastra.ts");
    const model = configuredModel("ASSISTANT_MODEL");
    assistant = createAssistant(createModelResponder(model, variant));
    metadata.model = model;
    metadata.promptVersion = promptVersions[variant].id;
    if (values.judge) {
      metadata.judgeModel = configuredModel("JUDGE_MODEL");
      metadata.judgeVersion = judgeVersion;
      judge = createJudge(metadata.judgeModel);
    }
  }

  if (command === "ask") {
    const reply = values.publish
      ? await (
          await import("./langfuse.ts")
        ).withLangfuse((client) =>
          propagateAttributes(
            {
              traceName: "financial-assistant-cli",
              version: metadata.promptVersion,
              tags: ["cli", mode],
              metadata: { interface: "cli", mode, promptVersion: metadata.promptVersion },
            },
            async () => {
              const result = await assistant(positionals[0], persona);
              client.score.create({
                traceId: result.traceId,
                name: "financial_intent",
                value: result.intent,
                dataType: "CATEGORICAL",
              });
              client.score.create({
                traceId: result.traceId,
                name: "guardrail_blocked",
                value: Number(result.disposition === "declined"),
                dataType: "BOOLEAN",
              });
              return result;
            },
          ),
        )
      : await assistant(positionals[0], persona);
    console.log(`[${mode} | ${reply.disposition}] ${reply.text}`);
    if (reply.sources.length) console.log(`Sources: ${reply.sources.join(", ")}`);
    return;
  }

  const runCase = (scenario: (typeof scenarios)[number]) =>
    evaluateCase(scenario, assistant, judge);
  const ids = validateCaseIds(scenarios.map(({ id }) => id));
  let publication;
  let results: CaseResult[];
  if (values.publish) {
    const { withLangfuse, publishExperiment } = await import("./langfuse.ts");
    publication = await withLangfuse((client) =>
      publishExperiment(client, scenarios, runCase, metadata),
    );
    results = publication.cases;
  } else {
    results = [];
    for (const scenario of scenarios) {
      const { id, scores } = await runCase(scenario);
      results.push({ id, scores });
    }
  }
  const failures = gateFailures(ids, results, Boolean(judge));
  for (const { id, scores } of results) {
    console.log(`${id}: ${scores.map(({ name, value }) => `${name}=${value}`).join(" ")}`);
  }
  console.log(
    `${metadata.promptVersion} on ${datasetVersion}: ${failures.length ? "FAIL" : "PASS"} (${results.length}/${ids.size} cases)`,
  );
  if (publication)
    console.log(`Langfuse: ${publication.experimentUrl ?? publication.experimentId}`);
  if (values.report !== undefined) {
    if (!values.report.trim()) throw new Error("--report requires a file path.");
    await mkdir(dirname(values.report), { recursive: true });
    const experiment = publication && {
      id: publication.experimentId,
      url: publication.experimentUrl,
      name: publication.runName,
    };
    await writeFile(
      values.report,
      `${JSON.stringify({ metadata, results, failures, experiment }, null, 2)}\n`,
    );
  }
  if (failures.length) throw new Error(`Evaluation gate failed:\n${failures.join("\n")}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "The command failed unexpectedly.");
  process.exitCode = 1;
});
