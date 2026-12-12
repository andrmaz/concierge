---
name: conventional-commits
description: Draft, review, or create Git commit messages using Conventional Commits 1.0.0. Use when asked to write or check a commit message, commit staged changes, split changes into logical commits, or draft a squash commit message in conventional format.
---

# Conventional Commits

## Workflow

1. Inspect `git status --short` and `git diff --cached` for a staged commit. If nothing is staged, inspect the relevant unstaged diff and untracked files separately. For a squash message, inspect the net diff against the intended base.
2. Identify the main change and its effect on consumers. Suggest separate commits for independent changes when practical. Do not stage unrelated changes or split staging without authorization.
3. Choose the type, optional scope, and any breaking-change marker. Add a body for non-obvious intent and footers for relevant references, migration instructions, or required trailers.
4. If asked to draft or review, return the message or findings without changing Git state. If asked to commit, verify the staged diff matches the intended message before committing. Do not amend, rewrite, or push history unless explicitly asked.

## Message format

```text
<type>[optional scope][!]: <short description>

[optional body]

[optional footer(s)]
```

- Use `feat` for a new feature and `fix` for a bug fix. Follow repository conventions for other types such as `docs`, `test`, `refactor`, and `chore`. When present, write the scope as a noun naming a codebase section in parentheses, such as `fix(parser)`.
- Put a colon and space before the description. Summarize what changed; prefer an imperative verb unless the repository specifies a different style. Separate the body and footer block from the preceding text with blank lines. Use the body to explain why, not to list files.
- Mark a breaking API change of any type with `!` immediately before the colon or with an uppercase `BREAKING CHANGE: <description>` footer (`BREAKING-CHANGE` is equivalent). If using only `!`, describe the break in the subject. If adding a footer, tell consumers what changed and how to migrate when possible.
- Format other footers as `Token: value` or `Token #value`. Use hyphens instead of spaces in tokens, except for `BREAKING CHANGE`. Multiline values end at the next valid footer. Preserve required repository trailers.
- Prefer lowercase types for consistency. When reviewing for spec compliance, do not reject other casing except on the reserved breaking-change footer token, which must be uppercase.
- In SemVer terms, `fix` maps to patch, `feat` to minor, and a breaking change to major. Other types have no implied bump unless breaking. Follow repository tooling for release and revert behavior; the spec does not define revert semantics.

## Examples

```text
fix(billing): preserve cents when exporting refunds
```

```text
feat(api)!: require an explicit currency for transfers

Stop inferring the currency from the sender's account.

BREAKING CHANGE: Include `currency` in every transfer request.
Refs: #42
```

Source: [Conventional Commits 1.0.0 specification](https://www.conventionalcommits.org/en/v1.0.0/#specification).
