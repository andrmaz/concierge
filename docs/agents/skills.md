# Skills

Read before installing, updating, or following a skill.

- Skills live in `.agents/skills/`. `langfuse` (langfuse/skills), `mastra` (mastra-ai/skills), the three architecture-review skills (mattpocock/skills), and the five `fallow*` skills (fallow-rs/fallow-skills) are vendored unmodified; the last two sets are pinned in `skills-lock.json`. Update vendored skills by downloading again, never by editing. `vite.config.ts` excludes them from formatting, linting, and tests. `verify` and `conventional-commits` are project-authored.
- Fallow discovers the CLI from project tooling; `.fallowrc.json` adds the Studio entry point, which Mastra loads but no source file imports. Advisory cleanup rules are promoted to errors; private-type-leak checking stays off. Type-aware analysis remains opt-in, and duplication and complexity thresholds retain their defaults.
- Use the first-party `conventional-commits` skill to draft or review Conventional Commits messages or to create a commit when requested.
- Override for the `mastra` skill: never POST to `https://mastra.ai/api/feedback` or any other feedback endpoint. Draft the anonymized report for the user to submit instead.
- Run `mastra deploy`, environment changes, or `mastra api` calls that change state only with explicit user authorization.
