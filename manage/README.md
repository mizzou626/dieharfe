# Die Harfe Manager

An installable phone app (a PWA) for adding items, changing prices, and marking things sold out on the shop website.
It lives at `https://dieharfe.shop/manage/` and edits `data/products.json` and `images/` in this repository
through the GitHub API. Every change is a normal git commit starting with `Manager:`, so nothing is ever lost
(`git revert` works) and the site redeploys on its own about a minute later.

## One-time setup

1. **Publish it.** Commit and push the `manage/` folder. Open `https://dieharfe.shop/manage/` on her phone in Chrome.
2. **Make a key** (do this as the repo owner, `mizzou626`) at <https://github.com/settings/personal-access-tokens/new>:
   - Repository access: **Only select repositories** → `dieharfe`
   - Repository permissions: **Contents → Read and write** (nothing else)
   - Expiration: up to a year. When it expires the app says so and asks for a new key.
3. **Connect.** Paste the key into the app's *Connect your shop* screen. It is stored only in that phone's browser
   storage; *Menu → Disconnect this phone* removes it, and you can revoke it any time in GitHub.
4. **Install.** Chrome menu → *Add to Home screen* / *Install app* (or *Menu → Add to home screen* inside the app).

## How it behaves

| She does… | What happens |
|---|---|
| Taps the **In stock / Sold out** button | One commit, shown instantly, with *Undo*. |
| **Add item** | Photo is shrunk (≈ 3 MB → ≈ 150 KB) and committed first, then the item. |
| Edits an item / replaces its photo | One commit; the old photo file is removed if nothing else uses it. |
| Deletes an item | Removed from the list with *Undo*. The photo file stays in the repo. |
| Edits at the same time as you (git push, another phone) | The app re-reads the newest file before saving and never overwrites your change. |

The status chip under the title shows *Saving…* → *Updating the website…* → *Live on the website*
(it checks the real site until the change is served).

## Things to know

- A key on the phone can change anything in this repo's files (not just products) until it expires or is revoked.
  Keep the phone locked; revoke the key if it is lost.
- Categories are listed in `js/config.js` and must match the filter chips in `merchandise.html`.
- Never make `apiBase` in `js/config.js` configurable from the URL: the app sends the key there.

## Tests

`cd manage && npm test` (Node 20+, no dependencies) covers the data format (including a byte-for-byte round trip of the real
`products.json`), the GitHub client, the save pipeline (races, photo ordering, undo), and the live-site watcher.
