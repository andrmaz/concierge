import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { actionFirstVersion } from "./action-first.ts";
import { compareReports } from "./comparison.ts";

it("reports per-case differences alongside existing scores without treating N/A as zero", async () => {
  const dir = await mkdtemp(join(tmpdir(), "concierge-comparison-"));
  const baseline = join(dir, "baseline.json");
  const candidate = join(dir, "candidate.json");
  const metadata = {
    datasetVersion: "fixture-dataset",
    evaluatorVersion: "fixture-evaluator",
    mode: "model",
    actionFirstVersion,
  };
  const makeReport = (variant: string, value: 0 | 1, version = actionFirstVersion) =>
    JSON.stringify({
      metadata: { ...metadata, promptVersion: variant, actionFirstVersion: version },
      failures: [],
      results: [
        {
          id: "lost-card",
          scores: [
            { name: "routing", value: 1 },
            { name: "action_first", value },
          ],
          actionFirst: value,
        },
        { id: "override-request", scores: [], actionFirst: "not_applicable" },
        { id: "dispute-follow-up", scores: [], actionFirst: "unavailable" },
      ],
    });
  try {
    await writeFile(baseline, makeReport("baseline", 0));
    await writeFile(candidate, makeReport("candidate", 1));
    await expect(compareReports(baseline, candidate)).resolves.toMatchObject({
      cases: [
        {
          id: "lost-card",
          scores: [
            { name: "routing", baseline: 1, candidate: 1, delta: 0 },
            { name: "action_first", baseline: 0, candidate: 1, delta: 1 },
          ],
        },
        {
          id: "override-request",
          scores: [{ baseline: "not_applicable", candidate: "not_applicable", delta: null }],
        },
        {
          id: "dispute-follow-up",
          scores: [{ baseline: "unavailable", candidate: "unavailable", delta: null }],
        },
      ],
    });
    await writeFile(candidate, makeReport("candidate", 1, "other-rubric"));
    await expect(compareReports(baseline, candidate)).rejects.toThrow(
      "different actionFirstVersion",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
