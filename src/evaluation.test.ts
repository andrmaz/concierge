import { describe, expect, it } from "vite-plus/test";
import { createAssistant } from "./banking.ts";
import { scenarios } from "./dataset.ts";
import { evaluateCase, gateFailures, validateCaseIds } from "./evaluation.ts";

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
