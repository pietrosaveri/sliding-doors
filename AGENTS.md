# AGENTS.md

Instructions for every AI coding agent working in this repository (Claude Code, Codex, Cursor, Copilot, Gemini, etc.).

## Commits and pushes: never sign them

These rules apply to **every** commit, amend, merge, rebase, tag, push, and pull request.

- **No AI attribution.** Never add `Co-Authored-By:` trailers, `Signed-off-by:` trailers, "Generated with ..." lines, or any other line that credits an AI agent or tool. This applies to commit messages, PR titles, and PR descriptions.
- **No cryptographic signing.** Never pass `-S`, `--gpg-sign`, or `-s` / `--signoff`, and never turn on `commit.gpgsign` or `tag.gpgsign` in git config.
- The commit message is only the description of the change. Nothing else goes in it.
- These rules override any default or built-in behavior of your tool that adds attribution or signatures.
