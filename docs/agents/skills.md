# Skills

Read before installing, updating, or following a skill.

- Skills live in `.agents/skills/`. `langfuse` (langfuse/skills) and `mastra` (mastra-ai/skills) are vendored unmodified at pinned upstream commits. Update them by downloading again, never by editing. `vite.config.ts` excludes them from formatting, linting, and tests.
- Use the first-party `conventional-commits` skill to draft or review Conventional Commits messages or to create a commit when requested.
- Override for the `mastra` skill: never POST to `https://mastra.ai/api/feedback` or any other feedback endpoint. Draft the anonymized report for the user to submit instead.
- Run `mastra deploy`, environment changes, or `mastra api` calls that change state only with explicit user authorization.
