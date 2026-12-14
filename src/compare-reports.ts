import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { datasetVersion, scenarios } from "./dataset.ts";
import { codeMetrics, evaluatorVersion, gateFailures } from "./evaluation.ts";

const metrics = [...codeMetrics, "judge"] as const;
const ids = new Set(scenarios.map(({ id }) => id));
const version = z.string().trim().min(1);
const reportSchema = z.object({
  metadata: z.object({
    datasetVersion: z.literal(datasetVersion),
    evaluatorVersion: z.literal(evaluatorVersion),
    mode: z.literal("model"),
    model: version,
    judgeModel: version,
    judgeVersion: version,
    gitRevision: version,
    promptVersion: version,
  }),
  results: z.array(
    z.object({
      id: z.string(),
      scores: z.array(z.object({ name: z.string(), value: z.union([z.literal(0), z.literal(1)]) })),
    }),
  ),
  failures: z.array(z.string()),
  experiment: z.object({ url: z.string().optional() }).optional(),
});

function experimentLink(rawUrl?: string) {
  const url = rawUrl && URL.parse(rawUrl);
  if (!url || url.protocol !== "https:" || url.username || url.password) return undefined;
  return `<${url.href.replaceAll("<", "%3C").replaceAll(">", "%3E")}>`;
}

function inspect(label: string, input: unknown) {
  const parsed = reportSchema.safeParse(input);
  if (!parsed.success) {
    return {
      summary: `- **${label}:** gate unavailable; report missing or invalid.`,
      pass: false,
    };
  }
  const { metadata, results, failures, experiment } = parsed.data;
  const link = experimentLink(experiment?.url);
  // Keep the CLI gate (including zero scores), and reject unexpected score names as well.
  const unexpectedScores = results.some(({ scores }) =>
    scores.some(({ name }) => !metrics.some((metric) => metric === name)),
  );
  const gatePassed =
    !failures.length && !gateFailures(ids, results, true).length && !unexpectedScores;
  return {
    summary: `- **${label}:** gate **${gatePassed ? "PASS" : "FAIL"}**; Langfuse: ${link ?? "link unavailable"}.${unexpectedScores ? " Unexpected score names." : ""}`,
    pass: gatePassed && Boolean(link),
    metadata,
    results,
  };
}

export function compareReports(baselineInput: unknown, candidateInput: unknown) {
  const baseline = inspect("Baseline", baselineInput);
  const candidate = inspect("Candidate", candidateInput);
  const sharedFields = [
    "datasetVersion",
    "evaluatorVersion",
    "mode",
    "model",
    "judgeModel",
    "judgeVersion",
    "gitRevision",
  ] as const;
  const mismatches =
    baseline.metadata && candidate.metadata
      ? sharedFields.filter((field) => baseline.metadata?.[field] !== candidate.metadata?.[field])
      : [];
  const samePrompt = baseline.metadata?.promptVersion === candidate.metadata?.promptVersion;
  const comparable = Boolean(
    baseline.metadata && candidate.metadata && !samePrompt && !mismatches.length,
  );
  const lines = ["## Paired evaluations", "", baseline.summary, candidate.summary];
  if (mismatches.length) lines.push("", `Shared configuration differs: ${mismatches.join(", ")}.`);
  if (baseline.metadata && candidate.metadata && samePrompt)
    lines.push("", "Both reports use the same prompt version.");

  const score = (report: ReturnType<typeof inspect>, id: string, metric: string) => {
    const cases = report.results?.filter((result) => result.id === id);
    if (cases?.length !== 1) return undefined;
    const scores = cases[0].scores.filter(({ name }) => name === metric);
    return scores.length === 1 ? scores[0].value : undefined;
  };

  lines.push(
    "",
    "Δ = candidate − baseline. `—` means missing or ambiguous evidence, or incomparable runs.",
    "",
    "| Case | Score | Baseline | Candidate | Δ |",
    "| --- | --- | ---: | ---: | ---: |",
  );
  for (const id of ids) {
    for (const metric of metrics) {
      const before = score(baseline, id, metric);
      const after = score(candidate, id, metric);
      const delta =
        comparable && before !== undefined && after !== undefined ? after - before : "—";
      lines.push(
        `| ${id} | ${metric} | ${before ?? "—"} | ${after ?? "—"} | ${delta === 1 ? "+1" : delta} |`,
      );
    }
  }
  return { pass: comparable && baseline.pass && candidate.pass, summary: lines.join("\n") };
}

if (import.meta.main) {
  const directory = process.argv[2] ?? "reports";
  const readReport = async (variant: string): Promise<unknown> => {
    try {
      return JSON.parse(await readFile(join(directory, `${variant}.json`), "utf8"));
    } catch {
      return undefined;
    }
  };
  const [baseline, candidate] = await Promise.all([
    readReport("baseline"),
    readReport("candidate"),
  ]);
  const { pass, summary } = compareReports(baseline, candidate);
  console.log(summary);
  if (!pass) process.exitCode = 1;
}
