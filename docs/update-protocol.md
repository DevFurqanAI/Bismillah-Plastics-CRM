# Reviewed ZIP updates
1. Local repository is authoritative. Before a change, commit a clean baseline (`git status`, review, commit).
2. If AI Studio is used, supply only relevant sanitized source and bounded requirements; never upload .env, tokens, database backups, live records or private keys.
3. Send its export and current local package-lock.json plus relevant changed source to the reviewer. The reviewer checks diffs, business rules, dependencies, security, migrations, and tests before delivering a ZIP.
4. Each update archive uses paths relative to the repository root and includes only added/changed files plus a change manifest. No outer version folder, node_modules, .git, .env, database backups or generated output. Renames/deletions cannot be accomplished by extraction: list exact manual removal steps and require confirmation. No silent destructive migrations.
5. Extract into the existing root, review `git diff` and `git status`, perform documented install/migration steps, then run checks and smoke tests. Commit only after successful verification. If failure, preserve logs and revert the specific update after safeguarding uncommitted work.
6. For dependency changes, include a validated lockfile if available; otherwise say to run npm install and send the resulting lockfile for review. Unchanged dependencies: npm ci using the committed lockfile.
