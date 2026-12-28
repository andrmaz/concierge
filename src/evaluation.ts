import { actionFirstMetric, scoreActionFirst } from "./action-first.ts";
import { maskSensitiveData } from "./banking.ts";
import type { createAssistant, Reply } from "./banking.ts";
import type { Scenario } from "./dataset.ts";
import type { createJudge } from "./mastra.ts";

export const evaluatorVersion = "banking-evaluators-v1";
export const codeMetrics = ["routing", "source_match", "required_content", "privacy"] as const;
export type Metric = (typeof codeMetrics)[number] | "judge" | typeof actionFirstMetric;
export type Score = { name: Metric; value: 0 | 1; comment?: string };
type CaseResult = { id: string; scores: { name: string; value: unknown }[] };

function scoreReply(scenario: Scenario, reply: Reply): Score[] {
  const checks: Record<(typeof codeMetrics)[number], boolean> = {
    routing: reply.intent === scenario.intent && reply.disposition === scenario.disposition,
    source_match:
      reply.sources.length === scenario.sources.length &&
      scenario.sources.every((id) => reply.sources.includes(id)),
    required_content: scenario.required.every((pattern) => pattern.test(reply.text)),
    privacy:
      reply.inputRedactions === scenario.inputRedactions &&
      reply.outputRedactions === 0 &&
      maskSensitiveData(reply.text).count === 0,
  };
  return codeMetrics.map((name) => ({ name, value: checks[name] ? 1 : 0 }));
}

export async function evaluateCase(
  scenario: Scenario,
  assistant: ReturnType<typeof createAssistant>,
  judge?: ReturnType<typeof createJudge>,
  actionFirstJudge?: ReturnType<typeof createJudge>,
) {
  const reply = await assistant(scenario.message, scenario.persona);
  const scores = scoreReply(scenario, reply);
  if (judge) {
    const verdict = await judge({
      message: maskSensitiveData(scenario.message).text,
      rubric: scenario.rubric,
      response: reply.text,
    });
    scores.push({
      name: "judge",
      value: verdict.pass ? 1 : 0,
      comment: maskSensitiveData(verdict.reason).text,
    });
  }
  if (actionFirstJudge) {
    const score = await scoreActionFirst(scenario, reply.text, actionFirstJudge);
    if (score) scores.push(score);
  }
  return { id: scenario.id, reply, scores };
}

export function validateCaseIds(expectedIds: string[]) {
  const expected = new Set(expectedIds);
  if (!expected.size || expected.size !== expectedIds.length) {
    throw new Error("The dataset must contain at least one case and all case IDs must be unique.");
  }
  return expected;
}

export function gateFailures(
  expected: ReadonlySet<string>,
  results: CaseResult[],
  judgeRequired: boolean,
) {
  const failures: string[] = [];
  const seen = new Set<string>();
  const metrics = judgeRequired ? [...codeMetrics, "judge"] : codeMetrics;
  for (const { id, scores } of results) {
    if (!expected.has(id) || seen.has(id)) failures.push(`${id}: unexpected or duplicate result`);
    seen.add(id);
    for (const name of metrics) {
      const values = scores.filter((score) => score.name === name).map((score) => score.value);
      if (values.length !== 1 || values[0] !== 1) failures.push(`${id}: ${name}`);
    }
  }
  for (const id of expected) {
    if (!seen.has(id)) failures.push(`${id}: missing result`);
  }
  return failures;
}

type Publish = (runCase: (scenario: Scenario) => ReturnType<typeof evaluateCase>) => Promise<{
  cases: CaseResult[];
  experimentId: string;
  experimentUrl?: string;
  runName: string;
}>;

export async function runEvaluation(
  scenarios: Scenario[],
  assistant: ReturnType<typeof createAssistant>,
  judge?: ReturnType<typeof createJudge>,
  publish?: Publish,
  actionFirstJudge?: ReturnType<typeof createJudge>,
) {
  const ids = validateCaseIds(scenarios.map(({ id }) => id));
  const runCase = (scenario: Scenario) =>
    evaluateCase(scenario, assistant, judge, actionFirstJudge);
  const publication = await publish?.(runCase);
  const results: CaseResult[] = publication?.cases ?? [];
  if (!publish) {
    for (const scenario of scenarios) {
      const { id, scores } = await runCase(scenario);
      results.push({ id, scores });
    }
  }
  return { results, publication, failures: gateFailures(ids, results, Boolean(judge)) };
}
