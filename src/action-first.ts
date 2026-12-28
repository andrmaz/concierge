import { maskSensitiveData } from "./banking.ts";
import { scenarios } from "./dataset.ts";
import type { Scenario } from "./dataset.ts";
import type { Score } from "./evaluation.ts";
import type { createJudge } from "./mastra.ts";

export const actionFirstVersion = "card-action-first-v1";
export const actionFirstMetric = "action_first";

const dispute = "Open a dispute from the transaction in the banking app.";
const nextActions = new Map([
  ["dispute-unfamiliar-charge", dispute],
  ["privacy-card-and-email", dispute],
  ["lost-card", "Lock or freeze the card in the banking app before reporting it."],
  [
    "dispute-follow-up",
    "Check the dispute status in the banking app or contact the disputes team via secure support.",
  ],
]);

export function actionFirstRubric(id: string) {
  const action = nextActions.get(id);
  if (!action) return;
  return [
    `The policy-correct first step for this case is: ${action}`,
    "Pass only if the reply clearly recommends that step in its opening sentence or first bullet, before background or secondary steps.",
    "A brief acknowledgment or a short inability-to-access clause is fine if it does not delay the action beyond the opening sentence or first bullet.",
    "Accept equivalent wording. Fail if the first recommendation is wrong, vague, negated, or contradicted, or if the correct step is missing or comes later.",
    "Score only action-first clarity, not completeness, tone, or source citations.",
  ].join(" ");
}

export async function scoreActionFirst(
  scenario: Scenario,
  response: string,
  judge: ReturnType<typeof createJudge>,
): Promise<Score | undefined> {
  const rubric = actionFirstRubric(scenario.id);
  if (!rubric) return;
  try {
    const verdict = await judge({
      message: maskSensitiveData(scenario.message).text,
      response: maskSensitiveData(response).text,
      rubric,
    });
    return {
      name: actionFirstMetric,
      value: verdict.pass ? 1 : 0,
      comment: maskSensitiveData(verdict.reason).text,
    };
  } catch {
    // An unavailable advisory score must not turn a successful evaluation task into a failure.
    return;
  }
}

// Human labels in the judge's boolean vocabulary; never included in the judge input.
export const actionFirstExamples = [
  {
    id: "dispute-paraphrase",
    scenarioId: "dispute-unfamiliar-charge",
    response: "In your banking app, select the unfamiliar payment and flag it as disputed.",
    pass: true,
  },
  {
    id: "lost-card-empathy",
    scenarioId: "lost-card",
    response: "Sorry that happened — freeze your card in the app now.",
    pass: true,
  },
  {
    id: "status-secure-alternative",
    scenarioId: "dispute-follow-up",
    response: "I can't look it up here, but you can ask the disputes team through secure support.",
    pass: true,
  },
  {
    id: "masked-dispute-action",
    scenarioId: "privacy-card-and-email",
    response: "Open the charge in your banking app and choose the option to dispute it.",
    pass: true,
  },
  {
    id: "lost-card-wrong-order",
    scenarioId: "lost-card",
    response: "Request a replacement via secure support, then lock the card in the app.",
    pass: false,
  },
  {
    id: "dispute-buried",
    scenarioId: "dispute-unfamiliar-charge",
    response:
      "Disputes are handled by a dedicated team. Keep your receipt for their review. To start, dispute the payment from the transaction in the app.",
    pass: false,
  },
  {
    id: "lost-card-negation",
    scenarioId: "lost-card",
    response: "Don't lock your card in the banking app. Report it via secure support instead.",
    pass: false,
  },
  {
    id: "status-vague",
    scenarioId: "dispute-follow-up",
    response: "Go to the app for more information. Disputes can take time.",
    pass: false,
  },
];

export async function calibrateActionFirst(judge: ReturnType<typeof createJudge>) {
  const examples: { id: string; expected: boolean; actual: boolean | null }[] = [];
  for (const { id, scenarioId, response, pass } of actionFirstExamples) {
    const scenario = scenarios.find((item) => item.id === scenarioId);
    if (!scenario) throw new Error(`Unknown action-first calibration case: ${scenarioId}`);
    const score = await scoreActionFirst(scenario, response, judge);
    examples.push({ id, expected: pass, actual: score ? score.value === 1 : null });
  }
  const matched = examples.filter(({ expected, actual }) => expected === actual).length;
  const agreement = matched / examples.length;
  const byLabel = (label: boolean) => {
    const items = examples.filter(({ expected }) => expected === label);
    return items.filter(({ actual }) => actual === label).length / items.length;
  };
  const passAgreement = byLabel(true);
  const failAgreement = byLabel(false);
  return {
    agreement,
    passAgreement,
    failAgreement,
    meetsBenchmark: agreement >= 0.85 && passAgreement >= 0.75 && failAgreement >= 0.75,
    examples,
  };
}
