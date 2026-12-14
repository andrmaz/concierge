---
name: verify
description: Use before you say that a change is done, before a commit, and before you open a pull request. Runs the tests, fallow audit and fallow mutation, and reports the evidence.
---

# Verify

Run each step in order. When a step fails, fix the cause, then start again at step 1.

1. Run the type check: `npm run check`.
2. Run the tests: `npm test`.
3. Run `fallow audit --format json --quiet --explain`.
   - When `verdict` is `fail`, fix each finding with `"introduced": true`.
   - Do not skip a test, remove an assertion, or add a suppression to make a check pass.
4. When the change adds logic, run `fallow mutation --max-mutants 50 --format json --quiet`.
   - For each `survived` mutant, write a test that fails on that mutant.

When one step fails three times, stop. Report the step, the error, and what you tried.

## Report

- The command of each step and its result.
- The audit verdict and each diff-risk finding.
- The mutation score, and each `survived` mutant without a new test.
- Each step that you did not run, and the reason.
