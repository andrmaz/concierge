import { expect, it } from "vite-plus/test";
import { compareReports } from "./compare-reports.ts";
import { datasetVersion, scenarios } from "./dataset.ts";
import { codeMetrics, evaluatorVersion } from "./evaluation.ts";

function report(variant: string) {
  return {
    metadata: {
      datasetVersion,
      evaluatorVersion,
      mode: "model",
      model: "fixture-assistant",
      judgeModel: "fixture-judge",
      judgeVersion: "fixture-judge-v1",
      gitRevision: "fixture-revision",
      promptVersion: variant,
    },
    results: scenarios.map(({ id }) => ({
      id,
      scores: [...codeMetrics, "judge"].map((name) => ({ name, value: 1 })),
    })),
    failures: [],
    experiment: { url: `https://langfuse.example/runs/${variant}` },
  };
}

const firstCase = scenarios[0].id;

it("pairs scores by case ID and metric name, regardless of report order", () => {
  const candidate = report("candidate");
  candidate.results.reverse().forEach(({ scores }) => scores.reverse());
  const { pass, summary } = compareReports(report("baseline"), candidate);
  expect(pass).toBe(true);
  expect(summary).toContain(
    "Baseline:** gate **PASS**; Langfuse: <https://langfuse.example/runs/baseline>",
  );
  expect(summary).toContain(
    "Candidate:** gate **PASS**; Langfuse: <https://langfuse.example/runs/candidate>",
  );
  expect(summary).toContain(`| ${firstCase} | routing | 1 | 1 | 0 |`);
});

it("reports a regression and fails the gate even if the report does not list failures", () => {
  const candidate = report("candidate");
  candidate.results[0].scores[0].value = 0;
  const { pass, summary } = compareReports(report("baseline"), candidate);
  expect(pass).toBe(false);
  expect(summary).toContain("Candidate:** gate **FAIL**");
  expect(summary).toContain(`| ${firstCase} | routing | 1 | 0 | -1 |`);
});

it.each(["missing result", "duplicate result", "missing score", "duplicate score"])(
  "fails for a %s without discarding the other variant's evidence",
  (problem) => {
    const baseline = report("baseline");
    const result = baseline.results[0];
    if (problem === "missing result") baseline.results.shift();
    if (problem === "duplicate result") baseline.results.push(result);
    if (problem === "missing score") result.scores.shift();
    if (problem === "duplicate score") result.scores.push(result.scores[0]);
    const { pass, summary } = compareReports(baseline, report("candidate"));
    expect(pass).toBe(false);
    expect(summary).toContain("Baseline:** gate **FAIL**");
    expect(summary).toContain("Candidate:** gate **PASS**");
    expect(summary).toContain(`| ${firstCase} | routing | — | 1 | — |`);
  },
);

it("continues reporting when one run did not produce a report", () => {
  const { pass, summary } = compareReports(undefined, report("candidate"));
  expect(pass).toBe(false);
  expect(summary).toContain("Baseline:** gate unavailable; report missing or invalid.");
  expect(summary).toContain("<https://langfuse.example/runs/candidate>");
  expect(summary).toContain(`| ${firstCase} | routing | — | 1 | — |`);
});

it("rejects mismatched configuration without publishing misleading deltas", () => {
  const candidate = report("candidate");
  candidate.metadata.judgeModel = "another-fixture-judge";
  candidate.metadata.gitRevision = "another-revision";
  const { pass, summary } = compareReports(report("baseline"), candidate);
  expect(pass).toBe(false);
  expect(summary).toContain("Shared configuration differs: judgeModel, gitRevision.");
  expect(summary).toContain(`| ${firstCase} | routing | 1 | 1 | — |`);
});
