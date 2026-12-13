# Notes for Claude chats working on Revantage KC

## Save Netlify credits: push once, at the end

Every push to `main` starts a Netlify build, and the owner has limited build credits.

- Do not push after every small fix. Commit locally as you go.
- Push **once**, when the whole task is finished and `npm test` passes.
- Before you start, and again right before you push, run `git pull --rebase origin main`. Another chat may be working on the site at the same time.
- If a change only touches notes or docs (`*.md`) and nothing on the website, add `[skip netlify]` to the commit message so no build runs.
- If the owner asks for something to go live right away, push then. Say that it will use a build.

## Other rules

- The repository is public. Never commit keys, passwords or other secrets. They belong only in Netlify environment variables.
- Never ask the owner to paste a key or password into the chat.
- Run tests with `npm test`.
