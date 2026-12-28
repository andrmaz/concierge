import { afterEach, expect, it, vi } from "vite-plus/test";

const originalArgv = process.argv;

afterEach(() => {
  process.argv = originalArgv;
  vi.restoreAllMocks();
  vi.resetModules();
  vi.doUnmock("./mastra.ts");
  vi.doUnmock("./langfuse.ts");
  vi.doUnmock("./evaluation.ts");
  vi.doUnmock("node:fs/promises");
});

it.each([true, false])(
  "calibrates before telemetry shutdown when publish is %s",
  async (publish) => {
    let active = false;
    const activeDuringJudge: boolean[] = [];
    const judge = vi.fn(async () => {
      activeDuringJudge.push(active);
      return { pass: true, reason: "Synthetic verdict." };
    });
    const writeFile = vi.fn(async (_path: string, _content: string) => {});
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.doMock("node:fs/promises", () => ({ mkdir: vi.fn(), writeFile }));
    vi.doMock("./mastra.ts", () => ({
      configuredModel: () => "openrouter/test/model",
      createModelResponder: () => vi.fn(),
      createJudge: () => judge,
      promptVersions: { baseline: { id: "baseline-test" } },
      judgeVersion: "judge-test",
    }));
    vi.doMock("./evaluation.ts", () => ({
      evaluatorVersion: "test",
      validateCaseIds: (ids: string[]) => new Set(ids),
      gateFailures: () => [],
      evaluateCase: async (scenario: { id: string }) => ({ id: scenario.id, scores: [] }),
    }));
    vi.doMock("./langfuse.ts", () => ({
      withLangfuse: async (run: (client: object) => Promise<unknown>) => {
        active = true;
        try {
          return await run({});
        } finally {
          active = false;
        }
      },
      publishExperiment: async () => ({ cases: [], experimentId: "synthetic" }),
    }));

    process.argv = [
      "node",
      "cli.ts",
      "evaluate",
      "--mode",
      "model",
      "--action-first",
      "--report",
      "/tmp/concierge-report.json",
      ...(publish ? ["--publish"] : []),
    ];
    await import("./cli.ts");
    await vi.waitFor(() => expect(writeFile).toHaveBeenCalledOnce());
    expect(error).not.toHaveBeenCalled();
    expect(judge).toHaveBeenCalledTimes(8);
    expect(activeDuringJudge).toEqual(Array(8).fill(publish));
    expect(active).toBe(false);
    expect(
      log.mock.calls.some(([line]) => String(line).includes("calibration labels matched")),
    ).toBe(true);
    const report = JSON.parse(String(writeFile.mock.calls[0][1]));
    expect(report.calibration.examples).toHaveLength(8);
  },
);

it("reports only the missing guidance for a partial answer and fails the gate", async () => {
  const writeFile = vi.fn(async (_path: string, _content: string) => {});
  vi.doMock("node:fs/promises", () => ({ mkdir: vi.fn(), writeFile }));
  vi.doMock("./mastra.ts", () => ({
    configuredModel: () => "openrouter/test/model",
    createJudge: () => async () => ({ pass: false, reason: "Synthetic judge detail." }),
    judgeVersion: "judge-test",
    createModelResponder: () => async () => "Dispute the synthetic example charge.",
    promptVersions: { baseline: { id: "baseline-test" } },
  }));
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const previousExitCode = process.exitCode;
  try {
    process.argv = [
      "node",
      "cli.ts",
      "evaluate",
      "--mode",
      "model",
      "--judge",
      "--report",
      "report.json",
    ];
    await import("./cli.ts");
    await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
    expect(error.mock.calls[0][0]).toContain("Evaluation gate failed");
    expect(process.exitCode).toBe(1);
    const comment = "Missing guidance: using the app, keeping the receipt or transaction details.";
    expect(log).toHaveBeenCalledWith(
      `dispute-unfamiliar-charge: routing=1 source_match=1 required_content=0 (${comment}) privacy=1 judge=0`,
    );
    const report = JSON.parse(writeFile.mock.calls[0][1]);
    expect(report.results[0].scores).toContainEqual({
      name: "required_content",
      value: 0,
      comment,
    });
  } finally {
    process.exitCode = previousExitCode;
  }
});
