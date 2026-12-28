# Architecture

Read before changing routing, prompts, the Studio agent, or the CLI.

## Scope

Card-support scenarios are the initial evaluation set, not the full product scope. Concierge has no account access, transactions, or model-selected sources; adding any of them requires an explicit design change.

## Code map

- `src/banking.ts`: policy routing, source IDs, refusals, PII masking, and the `createAssistant` pipeline shared by the CLI and Studio.
- `src/mastra.ts`: OpenRouter model configuration, versioned prompts, model responder, and rubric judge.
- `src/mastra/index.ts`: Studio and Mastra Platform entry point. It wraps the shared pipeline in a custom model adapter.
- `src/dataset.ts`, `src/evaluation.ts`, `src/langfuse.ts`: synthetic cases, fail-closed scoring, and Langfuse tracing and experiments.
- `src/cli.ts`: developer CLI for checks and experiments.
- `.github/workflows/assistant-evaluation.yml`: credential-free regression checks and a manually dispatched live model evaluation.

## Rules

- Route by policy before any model call, regardless of persona, prompt variant, or interface.
- The assistant acts only on the latest user message.
- Studio needs agent memory for thread history and branching. Keep it process-local (`InMemoryStore`, cleared on restart), with semantic recall, working memory, and generated titles off. Storing anything across restarts requires a design change.
- Users talk to Concierge through Mastra Studio, locally or on Mastra Platform. Don't present CLI chat as the normal workflow; the CLI is for developer checks and experiments.
- Model mode uses OpenRouter for both the assistant and the judge, with model IDs in the form `openrouter/<provider>/<model>`.
