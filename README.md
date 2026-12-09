# Родинне дерево (family tree PWA)

Installable phone app for the family. Static files in `app/` (GitHub Pages), data in Supabase (free plan).

```
app/            the site: index.html (UI + app code), data.js (pure data logic), config.js, sw.js, manifest, icons,
                vendor/supabase-2.120.0.js (pinned copy from npm, checked against its npm checksum)
supabase/       schema.sql – tables, Row Level Security, private photo bucket, keep-alive function
tests/          data.test.js (node or tests/test.html), mock-supabase.js (dev only, never deploy)
tools/          make-icons.ps1 – redraws the icons
.github/        deploy.yml (test + Pages on push to main), keepalive.yml (ping every 3 days)
```

## One-time setup

### 1. Supabase (dashboard, your browser)
1. **SQL Editor → New query**: paste `supabase/schema.sql`, replace the two example emails with yours and mom's (lowercase), **Run**.
2. **Authentication → Sign In / Providers**: Email on. Turn **off** "Allow new users to sign up" (only invited people can get in).
3. **Authentication → Users → Invite user**: invite each family email (the same ones as in the SQL).
4. **Authentication → URL Configuration**: Site URL = your Pages address, e.g. `https://<github-user>.github.io/family-tree/`.
   Add the same under Redirect URLs, plus `http://127.0.0.1:8765/app/` for local testing.
5. **Authentication → Emails → Magic Link** template: add the code line, so sign-in works inside the installed app
   (on iPhone a link opens Safari, not the app):
   `<p>Код для входу: <b>{{ .Token }}</b></p>`
6. **Project Settings → API Keys**: copy the **publishable** key (`sb_publishable_…`) into `app/config.js`.
   Never use the secret / service_role key anywhere in this project.

Free plan limits to know: the built-in mailer sends only a few emails per hour; the project pauses after 7 days idle (keep-alive below); no automatic backups (use "Зберегти копію").

### 2. GitHub
1. Create an empty repo (e.g. `family-tree`), then in `D:\family-tree`:
   `git add -A`, `git commit -m "Family tree PWA"`, `git remote add origin <repo url>`, `git push -u origin main`.
2. Repo **Settings → Pages → Source: GitHub Actions**. The `deploy` workflow tests and publishes `app/`.
3. **Actions → keepalive → Run workflow** once to check it prints `1`.
   GitHub turns off scheduled workflows after 60 days without commits; it emails first, and one click re-enables it.

### 3. Move the old prototype data (once)
The prototype kept data in the browser where you opened the file, which the new site cannot see. In that browser:
open `family-tree-prototype.html`, press F12 → Console, paste:
```js
a=document.createElement('a');a.href=URL.createObjectURL(new Blob([localStorage.getItem('famtree-proto-v1')]));a.download='prototype.json';a.click()
```
Then in the new app (signed in): **Відновити** → pick `prototype.json`. Photos are uploaded to the private bucket.

### 4. Install on the phone
Open the Pages address → sign in with the emailed code → Chrome (Android): menu → *Add to Home screen / Install*;
Safari (iPhone): Share → *Add to Home Screen*. Sign in once more inside the installed app (it has its own storage on iPhone).

## Run locally
```
cd D:\family-tree
python -m http.server 8765 --bind 127.0.0.1
```
App: http://127.0.0.1:8765/app/ · Tests: http://127.0.0.1:8765/tests/test.html (or `node tests/data.test.js`).

## How the data works
- The app keeps the whole tree in memory and a copy in localStorage (opens offline).
- Every change is diffed against the last synced copy (`FamData.diff`) and only the difference is sent. Offline changes are sent when the connection comes back.
- Person ids are made on the phone from the time, so two phones never clash.
- Photos are cropped to 480×480 JPEG on the phone, stored as `photos/<id>-<time>.jpg`, shown through 12-hour signed links. Replaced photos are deleted.
- Backups (`Зберегти копію`) contain everything, photos included, as one JSON file. Keep them somewhere safe (Google Drive etc.).
