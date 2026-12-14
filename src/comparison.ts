import { readFile } from "node:fs/promises";
import { z } from "zod";
import { actionFirstMetric } from "./action-first.ts";
import { validateCaseIds } from "./evaluation.ts";

const binary = z.union([z.literal(0), z.literal(1)]);
const report = z.object({
  metadata: z.object({
    datasetVersion: z.string(),
    evaluatorVersion: z.string(),
    mode: z.string(),
    promptVersion: z.string(),
    model: z.string().optional(),
    judgeVersion: z.string().optional(),
    judgeModel: z.string().optional(),
    actionFirstVersion: z.string().optional(),
    actionFirstModel: z.string().optional(),
  }),
  results: z.array(
    z.object({
      id: z.string(),
      scores: z.array(z.object({ name: z.string(), value: binary })),
      actionFirst: z
        .union([binary, z.literal("not_applicable"), z.literal("unavailable")])
        .optional(),
    }),
  ),
  failures: z.array(z.string()),
});

export async function compareReports(baselinePath: string, candidatePath: string) {
  const load = async (path: string) => report.parse(JSON.parse(await readFile(path, "utf8")));
  const [baseline, candidate] = await Promise.all([load(baselinePath), load(candidatePath)]);
  for (const key of [
    "datasetVersion",
    "evaluatorVersion",
    "mode",
    "model",
    "judgeVersion",
    "judgeModel",
    "actionFirstVersion",
    "actionFirstModel",
  ] as const) {
    if (baseline.metadata[key] !== candidate.metadata[key]) {
      throw new Error(`Reports use different ${key} settings.`);
    }
  }
  const ids = validateCaseIds(baseline.results.map(({ id }) => id));
  const candidateIds = validateCaseIds(candidate.results.map(({ id }) => id));
  if (candidateIds.size !== ids.size || ![...ids].every((id) => candidateIds.has(id))) {
    throw new Error("Reports must contain the same case IDs.");
  }
  const metrics = ({ scores, actionFirst }: (typeof baseline.results)[number]) => {
    if (new Set(scores.map(({ name }) => name)).size !== scores.length) {
      throw new Error("Reports must not contain duplicate scores for a case.");
    }
    return new Map<string, 0 | 1 | "not_applicable" | "unavailable">([
      ...scores.map(({ name, value }) => [name, value] as const),
      ...(actionFirst === undefined ? [] : [[actionFirstMetric, actionFirst] as const]),
    ]);
  };
  const candidates = new Map(candidate.results.map((item) => [item.id, metrics(item)]));
  return {
    baseline: { metadata: baseline.metadata, failures: baseline.failures },
    candidate: { metadata: candidate.metadata, failures: candidate.failures },
    cases: baseline.results.map((item) => {
      const before = metrics(item);
      const after = candidates.get(item.id)!;
      return {
        id: item.id,
        scores: [...new Set([...before.keys(), ...after.keys()])].map((name) => {
          const baseline = before.get(name) ?? null;
          const candidate = after.get(name) ?? null;
          return {
            name,
            baseline,
            candidate,
            delta:
              typeof baseline === "number" && typeof candidate === "number"
                ? candidate - baseline
                : null,
          };
        }),
      };
    }),
  };
}
