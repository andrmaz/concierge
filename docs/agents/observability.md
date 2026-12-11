# Observability

Read before changing tracing, spans, or Langfuse configuration. Use the [Langfuse skill](../../.agents/skills/langfuse/SKILL.md) for general practice; the rules below are specific to this repository.

## Enabling export

- Studio exports traces only with `LANGFUSE_ENABLED=true`. The CLI exports only with `--publish`.
- `LANGFUSE_TRACING_ENVIRONMENT` sets the environment (`development` by default, `staging` for Platform, `ci` in GitHub Actions). `LANGFUSE_RELEASE` is optional.

## Trace shape

- One `answer-message` agent observation per turn, with masked input and output.
- Typed children: `mask-and-route-input` (guardrail), `retrieve-policy` (retriever), and `generate-response` (generation). The judge records `evaluate-response` generations.
- Every generation records role-labeled messages, the upstream model ID, and token usage.
- Studio sets the memory thread ID as `sessionId`, so a thread appears as one Langfuse session.

## Verifying changes

Cover trace shape with the stubbed receivers in `src/studio.test.ts` and `src/langfuse.test.ts`. The Langfuse skill also requires a live check: with user authorization ([root rules](../../AGENTS.md)), send one synthetic Studio message and fetch its trace with `npx @langfuse/cli --env .env api observations list --trace-id <id>`.
