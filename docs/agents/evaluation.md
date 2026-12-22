# Evaluation

Read before changing prompts, models, guardrails, test cases, scorers, or experiments. Use the [Langfuse skill](../../.agents/skills/langfuse/SKILL.md) for the improvement workflow (error analysis, datasets, evals, judge calibration); this file maps it onto this repository.

## Where things live

- **Dataset:** `src/dataset.ts` is the source of truth, versioned by `datasetVersion`. Add reviewed failures as synthetic cases with stable IDs and expected behavior, not exact prose. Experiments upload masked copies; don't edit cases only in Langfuse.
- **Evaluators:** the deterministic scores in `src/evaluation.ts` (`evaluatorVersion`) decide pass or fail. The LLM judge in `src/mastra.ts` (`judgeVersion`) is optional and advisory, not ground truth.
- **Action-first:** `src/action-first.ts` defines the eligible cases, policy-correct first steps, and hand-labeled calibration examples. Bump `actionFirstVersion` when these or the action-first judge instructions change. Use the same version and judge model for both variants; `action_first` never participates in the gate.
- **Prompts:** `promptVersions` in `src/mastra.ts`. Change the ID whenever the prompt changes.

## Rules

- Change one variable per comparison, and keep the dataset and evaluator versions fixed while comparing.
- Failed tasks, missing or duplicate cases, and missing required scores are failures, never passes.
- Keep failing cases. Change a quality threshold only with the reason stated in the commit or pull request.
- `npm run evaluate` (fixture mode) checks routing, scoring, and masking only. It is not evidence of model quality.
- Live baseline/candidate experiments follow `README.md` and need user authorization.
