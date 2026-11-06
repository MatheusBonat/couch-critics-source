# Couch Critics: backup to GitHub

Couch Critics can save a copy of everything your community rated to a **private GitHub repository that you own**, once a day, on its own. If the app is ever reinstalled or its data is lost, you can bring everything back with one click. This guide is for community admins.

The backup is **off by default**. Nothing leaves your community until an admin sets it up.

---

## What is saved, and what is not

| Saved | Not saved |
|---|---|
| Titles, scores, comments, reactions | The API keys (TMDB, OMDb, IGDB) |
| Seasons, episodes and episode scores | The GitHub token itself |
| "Want to watch / watching / watched" | Who the app admins are |
| Party Nights, votes and answers | Cover images (they are downloaded again) |
| Which optional categories are on | |

The copy is one text file (`backups/<community id>.json`) with one record per line. It holds the members' ratings and comments together with their Root user IDs, so **the repository must stay private**. Couch Critics checks this every time and refuses to save to a public repository.

---

## Set it up (about 5 minutes)

1. On github.com, create a **new repository** and choose **Private**. It can be empty: no README needed. Any name works, for example `neo-suun-backup`.
2. Open <https://github.com/settings/personal-access-tokens/new> (Settings, Developer settings, Fine-grained tokens, Generate new token).
3. Give the token a name and pick an expiry. GitHub allows up to 1 year: **set a reminder to replace it before it expires**.
4. Under **Repository access**, choose **Only select repositories** and tick **only the backup repository**.
5. Under **Repository permissions**, set **Contents** to **Read and write**. Leave everything else as it is.
6. Click **Generate token** and copy the text (it starts with `github_pat_`).
7. In Couch Critics, open **Settings**, find **Backup to GitHub**, type the repository as `owner/name` (pasting the GitHub address also works), paste the token, and click **Save and back up now**.

Do not post the token in a chat or a screenshot. Once saved it is never shown again.

The app checks the repository, then makes the first backup right away. When it works the status says **On** and shows the time of the last backup. After that the app backs up once a day. The file on GitHub is only updated when something changed, so quiet days add nothing.

---

## If something goes wrong

The Settings screen shows what happened and what to do:

| Message | What it means |
|---|---|
| GitHub did not accept the token | The token is wrong, expired or revoked. Create a new one (steps 2 to 6) and paste it. |
| GitHub could not find the repository, or the token is not allowed to write to it | Check the name, and that the token was created for **this** repository with **Contents: Read and write**. |
| This repository is public | Make it private: on GitHub open the repository, Settings, Danger Zone, Change visibility. |
| The repository was renamed or moved | Type the new name in the repository field. |
| The data in the app is much smaller than the copy on GitHub | The app kept the good copy and did **not** replace it (this protects you if the data was lost). If you lost data: delete the few titles that were added after the loss so the app is empty, then use **Restore**. If the data is smaller on purpose, press **Replace the backup anyway** and confirm. |
| GitHub is limiting requests / could not reach GitHub | Nothing to do: the app tries again later (about 1 hour after a failure). |

If no backup has worked for a day and a half, the status turns to **Needs attention**. You can always press **Back up now**.

---

## Restore

If the app lost its data (for example it was removed and installed again), set the backup up again with the same repository and a token, then use **Restore from backup** in the same section. The button only appears while the app is **empty**: restoring on top of existing data could attach ratings to the wrong titles, so it is not allowed. Restoring brings back everything that is in the file, for all members, and cannot be undone.

If a member adds a title before you restore, the app is no longer empty. The backup does **not** overwrite the good copy in that case (it notices the data is much smaller and keeps the copy), so delete those few titles first and then restore.

The restore reads the file of **this community** (`backups/<community id>.json`). A backup made by another community is not used.

---

## Turn it off

Press **Turn off backup**. The repository address and the token are deleted from the app. The files already on GitHub stay there.

---

## Privacy notes

- **Git keeps history.** Every day the file changes, GitHub keeps the old version too. If a member asks you to delete something, deleting it in the app does not remove it from the earlier versions on GitHub. To really erase it, delete the repository (or rewrite its history) and start a new one.
- **The token only reaches that one repository**, with the one permission it needs. If you ever suspect it leaked, delete it on GitHub (Settings, Developer settings) and create a new one.
- Anyone you add as a collaborator to the repository can read the backup. Keep the repository to yourself.
- Couch Critics sends the file straight from the app's server to GitHub. The developer of the app never receives it.
