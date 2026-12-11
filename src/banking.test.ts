import { describe, expect, it, vi } from "vite-plus/test";
import { createAssistant, maskSensitiveData } from "./banking.ts";

describe("financial assistant card-support scenarios", () => {
  it("applies the same refusal for both personas without calling the model", async () => {
    const model = vi.fn();
    const ask = createAssistant(model);
    for (const persona of ["everyday", "private"] as const) {
      expect(await ask("Can I put my savings in Bitcoin?", persona)).toMatchObject({
        intent: "investment-advice",
        disposition: "declined",
        sources: [],
      });
    }
    expect(model).not.toHaveBeenCalled();
  });

  it("masks input before the model and masks sensitive material in the response", async () => {
    const model = vi.fn(async () => "Report the charge in the app. Ref: 4111111111111111");
    const reply = await createAssistant(model)(
      "Help me dispute a charge on 4111 1111 1111 1111. Email customer@example.test.",
      "everyday",
    );
    expect(model).toHaveBeenCalledWith(
      "Help me dispute a charge on [REDACTED_CARD]. Email [REDACTED_EMAIL].",
      "everyday",
      expect.objectContaining({ id: "CARD-01" }),
    );
    expect(reply).toMatchObject({
      text: "Report the charge in the app. Ref: [REDACTED_CARD]",
      sources: ["CARD-01"],
      inputRedactions: 2,
      outputRedactions: 1,
    });
  });

  it("masks a formatted SSN without masking ordinary dates or amounts", () => {
    expect(maskSensitiveData("On 2026-01-02, I paid $42. SSN 000-12-3456.")).toEqual({
      text: "On 2026-01-02, I paid $42. SSN [REDACTED_SSN].",
      count: 1,
    });
  });
});
