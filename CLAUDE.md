# Notes for Claude chats working on Revantage KC

## Deploys: never to production without the owner's OK

Every push to `main` is a production deploy on Netlify, and the owner has limited credits.

1. **Never push website changes to `main` unless the owner explicitly approves that production deploy in the chat.** Approval for one deploy does not carry over to the next.
2. Test every change locally first:
   - `npm test`
   - `RKC_LOCAL_STORE=/tmp/rkc-store PORT=8899 ADMIN_PASSWORD=testpw SESSION_SECRET=x node dev/server.mjs`, then open http://localhost:8899 (Playwright is available for screenshots).
3. Work on a branch (for example `claude/<topic>`), not `main`. If the owner wants to see a change online, push the branch and open a **draft pull request**. Netlify then builds a Deploy Preview with its own link. Give the owner that link.
4. Combine many changes into **one** production deploy. When the owner approves, merge the branch into `main` once.
5. Before you start, and again before you push, run `git pull --rebase origin main`. Another chat may be working at the same time.
6. A change that only touches notes, docs or tests (`*.md`, `dev/`, `outreach/`) can go to `main`. Netlify skips the build for those (see `ignore` in `netlify.toml`); add `[skip netlify]` to the commit message as well.

## Other rules

- The repository is public. Never commit keys, passwords or other secrets. They belong only in Netlify environment variables.
- Never ask the owner to paste a key or password into the chat.
- Run tests with `npm test`.
