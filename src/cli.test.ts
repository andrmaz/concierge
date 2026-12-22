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
