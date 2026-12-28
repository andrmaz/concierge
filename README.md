# Concierge

A TypeScript scaffold for improving a synthetic financial assistant. [Vite+](https://viteplus.dev/) checks, tests, and packages the CLI; [Mastra](https://mastra.ai/) runs the assistant and judge through [OpenRouter](https://mastra.ai/models/gateways/openrouter); [Langfuse](https://langfuse.com/) stores opt-in traces, scores, and comparable experiment runs. The initial evaluation set covers card support, following the [banking assistant workshop](https://langfuse.com/guides/videos/evals-for-high-stakes-ai-agents#banking-assistant); it is a starting point, not the full product scope.

## Start local Mastra Studio

Interact with Concierge through Mastra Studio locally or hosted Studio on Mastra Platform. The CLI remains developer tooling for automated checks and experiments, not the user chat interface.

Use Node.js 24.11 or newer in the 24.x line and npm. No global Vite+ install or credentials are required for fixture mode.

```sh
npm ci
npm run dev
```

Open [Mastra Studio](http://127.0.0.1:4111/) and select **Agents → Financial assistant** to send messages and read responses. Fixture mode returns canned policy guidance and runs the same routing and masking as model mode without model calls. It checks the harness, not model quality.

## Chat in Mastra Studio

Run `npm run dev`, open [Mastra Studio](http://127.0.0.1:4111/), and select **Agents → Financial assistant**. Try “I lost my card.” Studio defaults to the offline fixture and the everyday persona.

For OpenRouter responses and Langfuse traces, copy `.env.example` to `.env` and configure:

```dotenv
STUDIO_MODE=model
OPENROUTER_API_KEY=your-openrouter-key
ASSISTANT_MODEL=openrouter/openai/gpt-4o-mini
JUDGE_MODEL=openrouter/openai/gpt-4.1-mini
LANGFUSE_ENABLED=true
LANGFUSE_PUBLIC_KEY=your-langfuse-public-key
LANGFUSE_SECRET_KEY=your-langfuse-secret-key
LANGFUSE_BASE_URL=https://cloud.langfuse.com
```

Use your Langfuse region's URL and a project for synthetic data. These are placeholders, not working credentials. Restart `npm run dev` after changing configuration. OpenRouter model IDs must use `openrouter/<provider>/<model>`; no direct OpenAI key is needed. The assistant and judge request providers that deny data collection (`provider.data_collection=deny`); requests can fail if no matching provider is available. This constraint does not guarantee zero retention by every service.

Each Studio response includes **View trace in Langfuse** when tracing is enabled. Each trace is an `answer-message` agent observation with the masked message and answer, plus `mask-and-route-input` (guardrail), `retrieve-policy` (retriever), and `generate-response` (generation with role-labeled messages, model, and token usage). Turns in the same Studio thread share a Langfuse session, so **Sessions** replays a conversation. Traces carry `LANGFUSE_TRACING_ENVIRONMENT` (default `development`) and optional `LANGFUSE_RELEASE`. Tracing is flushed after each request, including failures; missing Langfuse credentials or an invalid project fail startup instead of silently disabling tracing. Set `LANGFUSE_ENABLED=false` to chat without telemetry; this setting does not affect the CLI's explicit `--publish` flag.

Thread history and branching use process-local, in-memory storage: restarting the server or redeploying clears all chats. Studio chat is text-only, and the guarded assistant still answers only the latest user turn, independently of prior messages. Semantic recall, working memory, and automatic title generation are disabled.

To improve a response, review it in Studio alongside its trace, then add a synthetic reproduction and expected behavior to `src/dataset.ts`. Change the prompt in `src/mastra.ts` or the appropriate guardrail, version the changed component, and run the comparison below. CLI experiments include masked synthetic inputs and outputs so you can review answer quality in Langfuse.

## Deploy to Mastra Platform

Sign in with `npm exec -- mastra auth login`, then run `npm run deploy:staging` and select the intended organization and project. The command uses a checked-in, non-secret env file rather than uploading your local `.env`. Use the hosted Studio URL from the deployment and sign in with your Platform account. Direct API routes deny access by default; if you need programmatic access, store a strong `CONCIERGE_API_TOKEN` in the staging environment and send it as a bearer token. For model mode and observability, configure the OpenRouter and Langfuse variables above in the Platform environment, not in the repository. Keep Platform-managed Studio authentication enabled.

The CLI stores your project selection in the local, ignored `.mastra-project.json`. A fresh checkout selects its own Platform project.

## Compare a baseline and candidate

These are developer-run experiments, separate from chatting in Studio or Platform. Review their results in Langfuse; no terminal-based conversation is required.

1. Copy `.env.example` to `.env`. Set `OPENROUTER_API_KEY` and the Langfuse keys for a **synthetic-data project**. Set `LANGFUSE_BASE_URL` to your region or self-hosted Langfuse v4 URL. Leave off `--publish` for a model run that stays out of Langfuse. Both the assistant and the judge use OpenRouter; override `ASSISTANT_MODEL` and `JUDGE_MODEL` to select other explicit models.
2. Run the same dataset, model, and evaluators for both prompt variants:

   ```sh
   npm run evaluate -- --mode model --variant baseline --judge --action-first --publish --report reports/baseline.json
   npm run evaluate -- --mode model --variant candidate --judge --action-first --publish --report reports/candidate.json
   node src/cli.ts compare reports/baseline.json reports/candidate.json
   ```

3. Use the per-case comparison (candidate minus baseline for numeric scores) or compare the runs in **Experiments** in Langfuse if published. Check failed cases before looking at aggregate scores. The prompt variants in `src/mastra.ts` differ only in style. Keep the models, dataset, and evaluator versions fixed when comparing a change.

The versioned dataset in `src/dataset.ts` starts with eight synthetic cases: card disputes and follow-up, lost cards, privacy, investment advice, instruction override, account actions, and unsupported requests. Every case must pass routing, source IDs, required content, and privacy checks. `--judge` adds a separately configured model for rubric-based review; missing cases, missing or failed scores, and task errors fail the run. Review poor or surprising grades before changing the prompt or scoring rules. Add expert-reviewed examples and bump the relevant version when the dataset or evaluators change.

`--action-first` is a separate, optional model check using `JUDGE_MODEL`. It asks whether the opening sentence or first bullet recommends the policy-correct first step before background or secondary steps, without requiring exact wording. Cases outside the eligible card-support set are `not_applicable`; a failed judge call is `unavailable`, not a zero. The report includes the rubric version and agreement with eight hand-labeled synthetic examples. The calibration benchmark is at least 85% overall and 75% for each label; review disagreements before treating the score as reliable. Even if the benchmark is met, the score stays advisory and never changes the existing gates.

## CI and data boundaries

Pull requests and pushes to `main` run the credential-free fixture gate. To run the live gate, configure the GitHub Actions `financial-eval` environment with the OpenRouter and Langfuse secrets shown in `.env.example`, optional `LANGFUSE_BASE_URL`, `ASSISTANT_MODEL`, and `JUDGE_MODEL` variables, and protection rules for trusted refs and reviewers. Manually dispatch **Assistant regression and model evaluation** to publish both baseline and candidate experiments for the same revision. The job summary shows Langfuse links, each gate outcome, and per-case score differences (candidate minus baseline). Available masked reports are retained in the `experiment-reports` artifact even if a variant fails. Neither prompt is promoted or deployed.

Use **only synthetic data**. This demo has no account connection or transaction tools. It masks common card number, email, and formatted US SSN patterns before generation and on returned text; those patterns are not comprehensive PII detection. Langfuse traces contain the masked message and answer, routing and policy decisions, redaction counts, and model usage; a mask also runs on every exported field. Published experiments include masked synthetic inputs, outputs, and scores for review. Model mode sends the masked input through OpenRouter to the selected provider. These checks are a starting point for evaluation, not financial or compliance certification.

Agent rules start in [AGENTS.md](AGENTS.md), which links to topic files in [docs/agents](docs/agents/). The vendored [Mastra](.agents/skills/mastra/SKILL.md) skill covers framework APIs, and the [Langfuse](.agents/skills/langfuse/SKILL.md) skill covers tracing and the evaluation workflow; [docs/agents/skills.md](docs/agents/skills.md) disables the Mastra skill's automatic feedback reporting.
