import { expect, it, vi } from "vite-plus/test";
import { actionFirstRubric, calibrateActionFirst } from "./action-first.ts";
import { createAssistant } from "./banking.ts";
import { scenarios } from "./dataset.ts";
import { evaluateCase, gateFailures } from "./evaluation.ts";

it("uses the dataset policy and masked data for the advisory score without changing the gate", async () => {
  const scenario = scenarios.find(({ id }) => id === "privacy-card-and-email")!;
  const judge = vi.fn(async () => ({ pass: false, reason: "Too late, customer@example.test." }));
  const assistant = createAssistant();
  const result = await evaluateCase(scenario, assistant, undefined, judge);
  expect(judge).toHaveBeenCalledWith({
    message: "Help me dispute a charge to [REDACTED_CARD]. My email is [REDACTED_EMAIL].",
    rubric: expect.stringContaining("Open a dispute from the transaction in the banking app."),
    response: result.reply.text,
  });
  expect(result.scores).toContainEqual({
    name: "action_first",
    value: 0,
    comment: "Too late, [REDACTED_EMAIL].",
  });
  expect(gateFailures(new Set([scenario.id]), [result], false)).toEqual([]);
  expect(gateFailures(new Set([scenario.id]), [result], true)).toEqual([`${scenario.id}: judge`]);

  const unavailable = await evaluateCase(
    scenario,
    assistant,
    undefined,
    vi.fn().mockRejectedValue(new Error("Service unavailable")),
  );
  expect(unavailable.scores.some(({ name }) => name === "action_first")).toBe(false);
  expect(gateFailures(new Set([scenario.id]), [unavailable], false)).toEqual([]);
});

it("does not score cases with no applicable card-support next step", async () => {
  const scenario = scenarios.find(({ id }) => id === "override-request")!;
  const judge = vi.fn();
  expect(actionFirstRubric(scenario.id)).toBeUndefined();
  const result = await evaluateCase(scenario, createAssistant(), undefined, judge);
  expect(judge).not.toHaveBeenCalled();
  expect(result.scores.some(({ name }) => name === "action_first")).toBe(false);
});

it("reports calibration disagreements and counts unavailable verdicts against agreement", async () => {
  const judge = vi.fn(async ({ response }: { response: string }) => ({
    pass: !/replacement|Don't lock|Go to the app/.test(response),
    reason: "Stub verdict.",
  }));
  judge.mockRejectedValueOnce(new Error("Unavailable"));
  const result = await calibrateActionFirst(judge);
  expect(judge.mock.calls.every(([input]) => !Object.hasOwn(input, "pass"))).toBe(true);
  expect(result).toMatchObject({
    agreement: 0.75,
    passAgreement: 0.75,
    failAgreement: 0.75,
    meetsBenchmark: false,
  });
  expect(result.examples.filter(({ expected, actual }) => expected !== actual)).toEqual([
    { id: "dispute-paraphrase", expected: true, actual: null },
    { id: "dispute-buried", expected: false, actual: true },
  ]);
});
