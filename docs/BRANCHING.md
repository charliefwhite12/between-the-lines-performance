# Branches and versions

## Branches

| Pattern | Purpose | Deploys to |
|---|---|---|
| `main` | What is live. Changes only by merge. | Production (between-the-lines-performance.vercel.app) |
| `feature/<name>` | Work in progress, merged into `main` when done. | Vercel preview link |
| `variant/<name>` | An alternative version kept for reference or a possible fork. Not merged unless chosen. | Vercel preview link |
| `import/<version>-<name>` | One-time imports of existing code. Deleted after merge. | Vercel preview link |

## Versions

- Every release to production gets an annotated tag on `main`: `v1.0`, `v1.1`, `v1.2`, …
- Minor bump (`v1.2` → `v1.3`): new pages, features or content.
- Major bump (`v1` → `v2`): a redesign or a change to how the site is built.
- Each tag gets an entry in `CHANGELOG.md` that names the branch it came from.

## Seeing what forked from what

- GitHub → Insights → Network shows every branch and where it split from `main`.
- `git log --oneline --graph --all --decorate` shows the same view locally.
- `git tag -n` lists each version with its one-line description.
