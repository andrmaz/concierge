import { describe, expect, it, vi } from "vite-plus/test";
import { createAssistant } from "./banking.ts";
import { scenarios } from "./dataset.ts";
import { evaluateCase, gateFailures, runEvaluation, validateCaseIds } from "./evaluation.ts";

describe("evaluation gate", () => {
  const ids = validateCaseIds(scenarios.map(({ id }) => id));

  it("requires every seeded scenario to pass against the deterministic fixture", async () => {
    const results = await Promise.all(
      scenarios.map((scenario) => evaluateCase(scenario, createAssistant())),
    );
    expect(gateFailures(ids, results, false)).toEqual([]);
  });

  it("fails for a wrong answer, a missing case, and an absent required judge", async () => {
    const scenario = scenarios[0];
    const result = await evaluateCase(
      scenario,
      createAssistant(async () => "You're all set."),
    );
    expect(gateFailures(ids, [result], true)).toEqual(
      expect.arrayContaining([
        `${scenario.id}: required_content`,
        `${scenario.id}: judge`,
        `${scenarios[1].id}: missing result`,
      ]),
    );
  });

  it("rejects duplicate dataset IDs and duplicate results", async () => {
    const scenario = scenarios[0];
    expect(() => validateCaseIds([scenario.id, scenario.id])).toThrow("unique");
    const result = await evaluateCase(scenario, createAssistant());
    expect(gateFailures(new Set([scenario.id]), [result, result], false)).toEqual([
      `${scenario.id}: unexpected or duplicate result`,
    ]);
  });
});

describe("evaluation execution", () => {
  const scenario = scenarios[0];

  it("rejects invalid datasets before either runner starts", async () => {
    const assistant = vi.fn();
    const publish = vi.fn();
    for (const dataset of [[], [scenario, scenario]]) {
      await expect(runEvaluation(dataset, assistant)).rejects.toThrow("unique");
      await expect(runEvaluation(dataset, assistant, undefined, publish)).rejects.toThrow("unique");
    }
    expect(assistant).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it("gates the returned experiment cases including missing and duplicate scores", async () => {
    const assistant = createAssistant();
    const { results, failures } = await runEvaluation(scenarios, assistant);
    expect(failures).toEqual([]);
    expect(results.map(({ id }) => id)).toEqual(scenarios.map(({ id }) => id));
    const [first, second, ...rest] = results;
    const cases = [
      { id: first.id, scores: [...first.scores.slice(1), first.scores[1]] },
      first,
      ...rest,
    ];
    const published = await runEvaluation(scenarios, assistant, undefined, async (runCase) => {
      expect((await runCase(scenario)).scores).toEqual(first.scores);
      return { cases, experimentId: "test", runName: "fixture" };
    });
    expect(published.results).toEqual(cases);
    expect(published.failures).toEqual([
      `${first.id}: routing`,
      `${first.id}: source_match`,
      `${first.id}: unexpected or duplicate result`,
      `${second.id}: missing result`,
    ]);
  });

  it("runs the advisory action-first judge for local and published cases without gating on it", async () => {
    const cases = scenarios.filter(({ id }) => id === "lost-card");
    expect(cases).toHaveLength(1);
    const judge = vi.fn(async () => ({ pass: false, reason: "Synthetic verdict." }));
    const assistant = createAssistant();
    const local = await runEvaluation(cases, assistant, undefined, undefined, judge);
    const published = await runEvaluation(
      cases,
      assistant,
      undefined,
      async (runCase) => ({
        cases: [await runCase(cases[0])],
        experimentId: "test",
        runName: "fixture",
      }),
      judge,
    );
    for (const result of [local, published]) {
      expect(result.failures).toEqual([]);
      expect(result.results[0].scores).toContainEqual(
        expect.objectContaining({ name: "action_first", value: 0 }),
      );
    }
    expect(judge).toHaveBeenCalledTimes(2);
  });
});
