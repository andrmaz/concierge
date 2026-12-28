import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { createAssistant } from "./banking.ts";
import { publishExperiment, withLangfuse } from "./langfuse.ts";

vi.mock("./banking.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./banking.ts")>()),
  createAssistant: vi.fn(() => vi.fn()),
}));
vi.mock("./langfuse.ts", () => ({
  withLangfuse: vi.fn((run: () => Promise<unknown>) => run()),
  publishExperiment: vi.fn(async () => ({ cases: [], experimentId: "test", runName: "stub" })),
}));

const { argv, exitCode } = process;

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  process.argv = argv;
  process.exitCode = exitCode;
  vi.restoreAllMocks();
  vi.doUnmock("./mastra.ts");
  vi.doUnmock("./evaluation.ts");
  vi.doUnmock("node:fs/promises");
});

async function evaluate(...flags: string[]) {
  process.argv = [...argv.slice(0, 2), "evaluate", ...flags];
  await import("./cli.ts");
}

it.each([{ flags: [] }, { flags: ["--publish"] }])(
  "rejects a blank report before execution with $flags",
  async ({ flags }) => {
    await evaluate(...flags, "--report", "  ");
    expect(console.error).toHaveBeenCalledWith("--report requires a file path.");
    expect(process.exitCode).toBe(1);
    expect(createAssistant).not.toHaveBeenCalled();
    expect(withLangfuse).not.toHaveBeenCalled();
    expect(publishExperiment).not.toHaveBeenCalled();
  },
);

it("writes the failed experiment report before exiting with an error", async () => {
  const dir = await mkdtemp(join(tmpdir(), "concierge-"));
  try {
    const path = join(dir, "report.json");
    await evaluate("--publish", "--report", path);
    expect(process.exitCode).toBe(1);
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual({
      metadata: expect.objectContaining({ mode: "fixture" }),
      results: [],
      failures: expect.arrayContaining([expect.stringContaining("missing result")]),
      experiment: { id: "test", name: "stub" },
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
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
      runEvaluation: async (
        _scenarios: unknown,
        _assistant: unknown,
        _judge: unknown,
        publishRun?: (runCase: () => Promise<unknown>) => Promise<unknown>,
      ) => ({
        results: [],
        failures: [],
        publication: await publishRun?.(async () => ({})),
      }),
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

    await evaluate(
      "--mode",
      "model",
      "--action-first",
      "--report",
      "/tmp/concierge-report.json",
      ...(publish ? ["--publish"] : []),
    );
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
    vi.doUnmock("./langfuse.ts");
  },
);
