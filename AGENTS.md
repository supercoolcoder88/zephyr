zephyr is an early-stage agent orchestration tool currently only supporting claude code via Claude Agent SDK and Claude subscription.

# Coding rules

## Ask first
Stop and ask before: adding a dependency, changing a schema or public API,
changing user-facing behaviour or making any architectural choice. When unsure if something counts, ask.

## Scope
- Make the smallest change that fully solves the task. No speculative features.
- Don't refactor, rename, or reformat code outside the task.
- Existing project conventions override these rules.

## Code
- Optimise for readability; fewer lines is a goal, not at the cost of clarity.
- Keep abstractions thin. No interfaces/classes until there's a second real use. Don't extract single-use functions unless they name a meaningful step.
- Split by domain, not by size.
- Prefer the standard library. Don't guess APIs; check source or docs.
- Never swallow errors.

## Comments
- Only explain *why*, at non-obvious points. Single-line. No commented-out code.

## Tests
- Behaviour-driven. Prefer end-to-end tests for user-facing behaviour.
- Unit tests only for tricky edge cases or where e2e is too costly.
- Test behaviour, not implementation. Don't mock what you can run.
- Never weaken or delete a test to make it pass.

## Done means
- Build, tests, and linter pass. If you couldn't run them, say so.
- Summarise what changed and anything you were unsure about.
- Don't commit or push unless asked.

# Glossary

- **Thread**: a Claude session in a workspace, shown as one chat in the sidebar.
- **Subthread**: a subagent spawned inside a thread, listed under the turn that started it and opened in a popup.

# Styling

Before changing any UI, styling, or components, read `STYLES.md` and follow it. You don't need it for non-UI work.

Components that you create should be intentional and practical. Bad designs include the following:

- Using unnecessary subheadings under major titles that provide commentary about the title
- Random pills and excessive labels scattered across the screen
