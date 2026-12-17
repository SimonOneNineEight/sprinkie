# TestFlight release runbook

The path from this repo to a TestFlight link a friend can tap. Steps marked
**Simon** need his accounts; everything else is agent-runnable once those
exist.

The plan below was ratified 2026-09-29 in a grilling session. The app is
Sprinkie as of #55 and the repo as of #56. See "Names that stay daily-wlog" for
the four that a search still finds, and why.

## Two rings, in order

**Internal (#16).** Simon and the PM, as App Store Connect users. No Beta App
Review, so a build installs minutes after processing. Build 1 carries marketing
version `0.9.0`, cut from `main` plus #52 and #53. Its build *number* is not
pinned here: EAS holds it remotely and `autoIncrement` moves it on every
attempt, including ones that fail before building, so it was already past 1
before the first real build. See "Build config" for what is chosen by hand.

**External (#61) — superseded 2026-12-02.** It was going to be a shareable
link for people without an App Store Connect login. ADR-0011 replaced it with a
quiet public launch (#162): the App Store, Taiwan and the US only, EU off, no
promotion, free. Its gates are in "Still open before the public launch" below.

Build 1 is also the vehicle for #49, the round-2 regression pass: both testers
walk `manual-tests.md` on the TestFlight build rather than waiting for a green
pass before cutting one. Build 1 is expected to be rough. The point is to
exercise distribution early, on two devices and two OS versions.

Tell the PM to skip the year view. #51 replaces that surface outright.

## One-time setup

1. **The app name is final (#55).** This gates everything Apple. The bundle
   identifier is permanent from the first upload, so no App ID may be
   registered until the name has settled.
2. **Apple Developer Program (#59) — done 2026-10-05.** **Individual**
   enrollment on Simon's existing personal Apple ID. Organization enrollment was
   rejected: it needs a legal entity and a D-U-N-S number for weeks of lead
   time, and an Individual account can still invite App Store Connect users,
   which is all the PM needs. What exists now:

   | | |
   | --- | --- |
   | Team id | `8CQBP36BAC` |
   | App ID | `com.simononenineeight.sprinkie`, explicit, **Sign In with Apple** ticked |
   | App record | Sprinkie, primary language zh-Hant |
   | App Store Connect app id | `6819454740` (in `eas.json` → `submit.production`) |
   | PM | invited as **App Manager**, which is TestFlight access without user management |

   Sign In with Apple is the only capability the App ID carries, and the only
   one the app needs: `expo-apple-authentication` is the sole dependency that
   maps to one. Google sign-in works through a URL scheme and photo access
   through a privacy string, both `Info.plist`, neither a capability. The
   capability had to exist **before** `usesAppleSignIn` was flipped to `true` in
   `app.json` — the other order writes an entitlement no profile accepts (#52).
   Capabilities stay editable afterwards, and EAS regenerates profiles on the
   next build, so adding one later costs a rebuild and nothing else.

   One identifier is left over from before the rename:
   `com.simononenineeight.dailywlog`, auto-created by Xcode (the `XC` prefix).
   Nothing uses it.

   **Not declared, on purpose:** EU trader status. It gates *submission* for
   EU distribution, and the public launch (#162) ships to Taiwan and the US
   only, with EU availability turned off (ADR-0011). Declare it before adding
   any EU territory.
3. **Simon — hosted Supabase project** (supabase.com, free tier). Do not paste
   keys into the repo or the chat; they go into EAS/hosting secret stores in
   step 5. Its data is durable from the PM's first Entry — forward migrations
   only, no destructive migration, ever (ADR-0007). Display name set to Sprinkie
   on 2026-10-06, which closed #56. It had to be done in the dashboard
   (Project Settings → General) because the CLI has no rename subcommand. The
   ref `tebfjmsmnhfeapbzytxy` never changes and is what every connection
   string uses, so the name is cosmetic.
4. **API host: Cloud Run** (superseded the home box, live by 2026-09-11):
   service `daily-wlog-api`, project `daily-wlog-198`, region us-west1.
   Env rides the revision: `SUPABASE_JWKS_URL` / `SUPABASE_STORAGE_URL`
   as plain vars, `DATABASE_URL` / `SUPABASE_SECRET_KEY` from Secret
   Manager (`database-url`, `supabase-secret-key`). Per-release deploy:

   ```sh
   gcloud run deploy daily-wlog-api --source api --region us-west1
   ```

   The purge runs as the Cloud Run Job `daily-wlog-purge` (Cloud Scheduler
   `daily-wlog-purge-daily`, 03:00 Asia/Taipei) from the same image, pinned
   by digest, so the deploy above does **not** update it. Point the job at the
   new image after **every** API deploy: it builds from most of `api/`
   (authadmin, config, storage, `gen/dbgen`, not just `cmd/purge` and
   `internal/purge`), so judging which changes reach it is how it goes stale. Besides the
   service's env, it needs `SUPABASE_AUTH_URL` to delete sign-in accounts
   (#163) and refuses to start without it:

   ```sh
   IMAGE=$(gcloud run services describe daily-wlog-api --region us-west1 \
     --format='value(spec.template.spec.containers[0].image)')
   gcloud run jobs update daily-wlog-purge --region us-west1 --image "$IMAGE" \
     --update-env-vars SUPABASE_AUTH_URL=https://tebfjmsmnhfeapbzytxy.supabase.co/auth/v1
   gcloud run jobs execute daily-wlog-purge --region us-west1 --wait
   ```

   Gotchas: health lives at `/health` (Google's front end swallows
   `/healthz`), and `DATABASE_URL` must use Supabase's session pooler
   (direct db hosts are IPv6-only). Schema changes ship separately with
   `supabase db push` before the deploy.

   <details><summary>Former host: Simon's home Linux box (ratified
   2026-08-21 for the TestFlight phase; kept as fallback runbook)</summary>

   deploy/home/ has everything. One-time setup on the box:

   ```sh
   sudo useradd --system --no-create-home sprinkie
   sudo mkdir -p /opt/sprinkie /etc/sprinkie
   sudo cp deploy/home/sprinkie-*.service deploy/home/sprinkie-purge.timer /etc/systemd/system/
   sudo cp deploy/home/api.env.example /etc/sprinkie/api.env
   sudo chmod 600 /etc/sprinkie/api.env   # then fill in the real values
   sudo systemctl daemon-reload
   sudo systemctl enable --now sprinkie-purge.timer
   # Public HTTPS without opening router ports:
   curl -fsSL https://tailscale.com/install.sh | sh
   sudo tailscale up
   sudo tailscale funnel --bg 8080          # note the https://…ts.net URL
   ```

   Then from the Mac: `DEPLOY_HOST=user@homebox deploy/home/deploy.sh`
   (cross-compiles api + purge, ships them, restarts the service). The
   ts.net URL becomes `EXPO_PUBLIC_API_URL`.

   </details>

   Gotchas baked into api.env.example: use the **session pooler**
   connection string (direct db.<ref> hosts are IPv6-only, and pgx needs
   session mode), and the project must be **migrated to JWT signing keys**
   (Project Settings → JWT Keys) or every token verification 401s.

   **The Postgres log is permanently full of errors, and that is correct.**
   Roughly 112 an hour, one every ~32 seconds:

   ```
   ERROR  schema "pg_pgrst_no_exposed_schemas" does not exist
   ```

   That name is the sentinel Supabase uses when **no schemas are exposed to
   PostgREST**. Supabase runs PostgREST whether or not anything uses it, and
   it reloads its schema cache on a timer; with nothing exposed it looks for
   that placeholder, fails, and logs. Forever.

   Nothing is wrong. This app reaches Supabase for **auth only** —
   `supabase.auth.getSession` and `onAuthStateChange`, no `.from()` and no
   `.rpc()` anywhere. Data goes through the Go API over pgx as the service
   role, and every table carries RLS enabled with **no policies**, which is
   deny-all for everyone the service role is not. Exposing no schemas is the
   posture that matches.

   Do **not** silence it by adding `public` back under Project Settings → API.
   That switches on a REST API over the tables to serve a client that does not
   exist. Deny-all RLS means anon would read nothing, so it is not quite
   dangerous, but it is surface for no gain.

   The real cost is that the raw log cannot be used to spot a genuine problem:
   anything true would be buried in the noise. Judge database health from the
   API's own logs instead.

   To read the Postgres log without the noise, open the saved query
   **Postgres + edge, minus PostgREST noise** (Logs → `>_` → saved queries).
   It is the generated logs query with one extra condition:
   `AND event_message NOT LIKE '%pg_pgrst_no_exposed_schemas%'`.
5. **Wire secrets (#57).**
   - Hosted Supabase: apply `supabase/migrations/` via `supabase link` +
     `supabase db push`. On a fresh project, first create the `photos`
     bucket under Storage → New bucket with the values in
     `[storage.buckets.photos]` of `supabase/config.toml` (private, 10MiB,
     image/jpeg).
   - Then run `deploy/check-photos-bucket.sh`, on every release pass and not
     only the first. It reads the hosted bucket and fails unless it matches
     `config.toml`: `db push` does not carry bucket settings, and with photo
     bytes going straight to Storage (ADR-0002) the bucket is the only limit
     on an upload's size. It needs `supabase login`, and it uses the link in
     the main checkout, so a `supabase link` made inside a worktree is not
     seen. It last passed on 2026-10-07 (#54).
   - API host: the four env vars above, from the hosted project's settings.
   - EAS: **done in #57.** The project is `@simon198tw/sprinkie` and its five
     `EXPO_PUBLIC_*` variables live in the `production` and `preview`
     environments. The set is every variable the app reads, not a shorter list:
     #57's criteria named only the Supabase pair and the API URL, and a build
     carrying just those three ships `undefined` Google client IDs and a
     sign-in screen where neither provider works. Check
     `grep -rn EXPO_PUBLIC_ apps/mobile/src` against `pnpm dlx eas-cli@latest env:list production`
     whenever either changes.
   - The App Store Connect app id goes into the production submit profile once
     the app record from step 2 exists.
6. **Auth providers** (Supabase dashboard → Authentication). Google: the OAuth
   client ids tracked on closed #4. Apple: add the **bundle identifier to the
   provider's Client IDs list** — that is all the native `signInWithIdToken`
   flow needs. The Services ID and `.p8` key belong to the web redirect flow,
   which this app does not use; do not generate one.

   **Still to do for #52:** `com.simononenineeight.sprinkie` is not yet in that
   Client IDs list. The App ID now carries the capability and `app.json` asks
   for it, so a build will offer the Apple button and Supabase will reject the
   token until this is set. Dashboard-only, so no agent can do it.
7. **Publish the legal documents (#60), before any build reaches a phone.**
   `設定 → 隱私權政策 / 服務條款` already ship and already point at
   `simononenineeight.github.io/sprinkie`, so until the site exists those two
   rows open a 404. Two steps, in order:
   - **Simon**: create the privacy contact address and replace the
     `PRIVACY_CONTACT_EMAIL` placeholder in `site/`. `deploy/publish-site.sh`
     refuses to publish while it is there, which is deliberate — a policy naming
     an address nobody reads is worse than no policy.
   - `sh deploy/publish-site.sh`, then enable GitHub Pages on the `gh-pages`
     branch once. The privacy policy URL also goes into the App Store Connect
     app record from step 2.

## Build config

- **Version.** Semantic Versioning, major.minor.patch (#149): **minor** for
  new features, **patch** for fixes, whether they ship in a build or over the
  air; **major** stays `0` through the beta, and `1.0.0` is the App Store
  launch. Bump `expo.version` in the PR that ships the change. The production
  profile auto-increments the build number, so only this version is ever set
  by hand.
  - **Bump on every publish.** 設定 shows the running update's version and
    publish time (#147), so a skipped bump still leaves updates told apart, but
    the version stops saying what is in them.
  - **After launch** every App Store release needs a higher version than the
    last one Apple released.
  - **TestFlight shows the build's version, 設定 the running code's.** After a
    `0.11.1` update to a `0.11.0` build the two differ; 設定 is the truth.
    This works because the fingerprint leaves the version out (#154).
- **Export compliance.** ADR-0004 confirms there is no client-side encryption,
  only TLS, which is exempt — so `app.json` declares
  `ITSAppUsesNonExemptEncryption: false`. Without it every single upload stops
  and asks the encryption question by hand. **This declaration expires with
  ADR-0004.** That ADR returns E2EE to the table before public launch, and the
  day client-side encryption ships, `false` becomes an untrue answer to Apple —
  so whoever implements E2EE flips this and answers the export questions
  properly, rather than inheriting a declaration that was true when written.
- **New entitlements need an Apple session.** A change that adds a capability
  (Push Notifications for `expo-notifications`, Sign in with Apple, …) changes
  the provisioning profile, and EAS can only regenerate it with an Apple ID
  login; the App Store Connect API key a non-interactive build uses cannot.
  Builds 6 and 7 (`0.10.0`) failed at signing for this, and Apple answered
  `403 … A required agreement is missing or has expired` until the updated
  program agreement was accepted. So: accept any pending agreement at
  developer.apple.com, then run the production build in a real Terminal (not
  Claude Code's `!`, which has no TTY) and log in to Apple. Answer **No** to
  "set up Push Notifications for your project?" (an APNs key, for remote push;
  the Reminder is local) and yes to syncing capabilities and regenerating the
  profile.
- **OTA updates (#57).** `expo-updates` is installed and each build profile
  carries a channel, so a JS-only fix reaches testers with `pnpm publish:update`
  (from `apps/mobile`) instead of a new TestFlight build and another Beta App
  Review —
  which works because the `production` channel points at the `production`
  branch; a channel aimed at no branch delivers nothing, silently.
  Two constraints that bite if you forget them:
  - **`runtimeVersion` is `{"policy": "fingerprint"}`** (since `0.10.0`,
    #149; `0.9.0` builds were on `appVersion`). An update reaches only builds
    whose native code hashes the same, whatever the version says. `eas update`
    computes the hash on the Mac that publishes, so if it differs from the
    build's, the update lands on no phone and nothing errors.
    `apps/mobile/fingerprint.config.js` (#154) keeps out of the hash what is
    not native: `expo.version`, the `package.json` scripts, and a local
    prebuilt `ios/` or `android/`. Without it each version bump and each new
    script needed a build: 0.11.0 and #151's `publish:update` script both cut
    build 8 off. A change to that file changes the hash itself, so it ships
    in a build. `pnpm
    publish:update` compares this checkout with the latest finished
    production build first and refuses, listing the native sources that
    differ, before `eas update` runs (#151). Publish from the main checkout:
    a worktree that borrows its `node_modules` through a symlink hashes every
    native path differently and is always refused.
  - **Native changes never travel over the air.** A new dependency with native
    code, a permission, or anything in `app.json` that lands in `Info.plist`
    needs a fresh build. The fingerprint now keeps such an update off old
    builds, where `appVersion` let it through: on 2026-11-14 an update from
    `main` would have handed build 5 JS that imports `expo-notifications`, a
    module it does not have, and crashed it on launch. An update ships all of
    `main`, not just the ticket, so a refusal can name a change from an
    earlier ticket; it means a build is due.

  **What a round trip looks like** (first one, #65, 2026-10-06). The update
  "The year view becomes a ribbon" was published with the command above and
  appeared in `eas update:list --branch production` as one group on runtime
  `0.9.0`. On the TestFlight build, the app was opened, left in the foreground
  for about two minutes, then force-quit and reopened, and the reopened app
  showed the ribbon. That matches `expo-updates`' default: the launch that
  finds an update downloads it in the background and keeps running the JS it
  started with, and the next cold launch runs the new bundle. The two minutes
  is an upper bound, not a measurement; nobody watched for the download to
  finish.

  **Ask the tester to read 設定.** Since #147 the line under 關於 shows the
  running update's publish time, in the phone's own time with its offset
  (`版本 0.11.0 · 11月20日 23:05 (GMT+8) 更新`), or only `版本 0.10.0` while the
  build runs its own code. Backgrounding the app and returning to it is not a
  launch, so after a publish, tell testers to open the app, wait a minute,
  force-quit, reopen, and read that line back; convert its offset to match it
  against the publish.

## Per-release

Walk `manual-tests.md` on a device before a build: the whole document, the
**[API]** cases included. Post the run as a comment on the release issue,
naming the build and the Cloud Run revision it tested.

After any `gcloud run deploy`, run the smoke run instead of walking the
**[API]** cases by hand (#108):

```sh
git switch main && git pull --ff-only
cd apps/mobile
SMOKE_EMAIL=… SMOKE_PASSWORD=… pnpm smoke:api
```

Run it from an up-to-date `main`: the `/health` check compares the deployed
schema with the newest file in the local `supabase/migrations/`, so a branch
carrying a migration that was never pushed fails it.

It signs in as the dedicated **smoke User** through the hosted API, prints the
revision that answered, and gives one PASS or FAIL line per check with the
response that proved it; any FAIL exits non-zero. Each check is a request an
older revision would answer 2xx while doing nothing, so a FAIL usually means
the revision predates a feature, or `supabase db push` was skipped (the
`/health` check compares the applied schema with the newest file in
`supabase/migrations/`). Paste the run on the release issue.

The smoke User is an email account signed up in the app for this alone, never
the standing test User and never a real Journal (ADR-0007). Its email must
contain "smoke" (e.g. `you+smoke@…`): before any request that writes, the
script refuses any other account, then any account holding an Entry it did
not make (it looks from 2000 to next year), and it deletes everything it made
before and after the checks, so a run that died halfway is cleaned up by
rerunning it. Its own Entries live in the year 2000, which keeps them clear of
anything real.

**Build 1 is the exception** — its pass runs on the TestFlight build itself, by
both testers, because the distribution path is as untested as the app is.

```sh
cd apps/mobile
pnpm dlx eas-cli@latest build --platform ios --profile production
pnpm dlx eas-cli@latest submit --platform ios
```

`eas-cli` is deliberately not a dependency and not installed globally:
`pnpm dlx` fetches it per run, so there is nothing to keep current and
nothing that can drift from what EAS expects. Every `eas …` elsewhere in
this document runs the same way.

Then App Store Connect → TestFlight. Internal testers (up to 100, no review)
first. There is no external group (ADR-0011): the next audience is the App
Store itself, through #162.

## Names that stay daily-wlog

Five entries below are **not** part of the rename, and a repo-wide search will
always find them. The list covers every old name still *in use*, and is meant to
be exhaustive: if a search turns up a live one it does not cover, that is a real
gap. It does not cover prose that names daily-wlog in order to talk about it —
this section, `GLOSSARY.md`'s **Wordmark** entry, the leftover-app warning in
`install-on-phone`, the recovery note in `supabase/config.toml`. The first three
entries are console-only strings; nobody on the team reads them daily.

- **GCP project id `daily-wlog-198`** — project ids cannot be renamed, only
  recreated, which would mean new Secret Manager secrets, re-linked billing,
  and a redeploy.
- **The Supabase project ref** — immutable, and it lives in the project URL.
  Only the ref. The project's *display name* does become Sprinkie, by hand in
  the dashboard; step 3 carries it.
- **Cloud Run service `daily-wlog-api`** — its name is in the URL, so renaming
  it means a new `EXPO_PUBLIC_API_URL` and another build.
- **The design system's id and global** — `daily-wlog-design-system-afe7e188-…`
  in the artboard's asset paths, and `DailyWlogDesignSystem_afe7e1` in the
  artboard and in `design/screens/*.jsx`. Both are handles into the Claude
  Design prototype project, whose `_ds/` tree is deliberately not duplicated
  here, so rewriting them in the repo stops the artboard and the UI kit
  resolving their design system. Changing them for real starts on the design
  side: renaming the design system there regenerates the id and the global, and
  a re-pull brings them in. That is #62, which also takes the artboard's
  filename. Most of `design/` is pulled, so the re-pull overwrites whatever is
  here — which is why its **titles and prose** were renamed anyway (a re-pull
  merely redoes them, and until then the repo would read two names) while the
  **filename** was not (renaming it now leaves a second file sitting beside the
  regenerated one). `window.WLOG` in `design/screens/` is left alone for the
  stronger reason: the harness that reads it was never pulled into this repo, so
  nothing here can prove a rename didn't break it.
- **The two Claude Design project names** — `"daily-wlog Design System"` and
  `"Daily-wlog iOS prototype"`, quoted in `design/README.md` and
  `design/canvas/README.md`. Those quotes name projects that still carry the old
  name upstream, so they are accurate as written and go stale the moment #62
  renames them. Same ticket, same re-pull.

This is deliberate (#56). Do not file it as unfinished rename work. Only the
design-side entries are expected to change, and #62 owns them.

## Already in the repo

- `apps/mobile/eas.json` — development / preview / production profiles, each
  with an update channel. The Expo project id and owner landed with #57; the
  App Store Connect app id is still missing and cannot exist until the app
  record does (step 2). The `development` profile also asks for a dev client
  (`developmentClient: true`) while `expo-dev-client` is not installed, so that
  one profile cannot build — left alone deliberately, since devices go through
  `deploy/sideload.sh` and nothing uses it.
- `apps/mobile/app.json` — bundle id `com.simononenineeight.sprinkie` (#55,
  and permanent from the first upload), light-only UI, zh_TW region,
  camera/photo permission copy, placeholder icon
  (the app's + mark; #58 replaces it). Apple sign-in is declared **off**
  (`usesAppleSignIn: false`) while #52 is open, even though the sign-in screen
  offers the button.
- `api/cmd/purge` — the 30-day account purge binary for step 4's schedule.

## App Store privacy questionnaire (answer truthfully)

Data collected, linked to identity:
- **User content**: journal entries (opaque blobs server-side, never parsed —
  ADR-0004), photos. Purpose: app functionality. Not used for tracking, not
  shared with third parties.
- **Identifiers / contact info**: account id and email (via Apple, Google or
  email-and-password sign-in through Supabase Auth). Purpose: app
  functionality.
- **Usage data → Product interaction**, linked to identity, purpose
  **Analytics** (#170): which Onboarding pages a User saw, where they tapped
  略過, whether page 4 ended in a save or 稍後再寫, when, and the phone's
  time-zone offset from UTC. Stored in our own Supabase (`onboarding_events`), never shared,
  removed by the purge. Read only through `api/analytics/onboarding-funnel.sql`.
- No analytics SDK, no advertising, no tracking (in Apple's sense: nothing
  is combined with other companies' data). Sentry collects crash
  data (not linked to identity beyond what a crash trace carries).
- Account deletion: in-app (設定 → 刪除帳號), 30-day grace, then permanent
  purge, the Supabase Auth user included (#163) — App Store guideline
  5.1.1(v) satisfied.

#60 turned these answers into the published privacy policy, in `site/privacy/`.
Nothing in that document may contradict this list — change one and change the
other. Two things the policy states that this list does not, both deliberate and
both true: entry content is **not** end-to-end encrypted (ADR-0004 defers it, so
the policy says the operator could technically read the database rather than
implying otherwise), and data is processed in the United States.

The documents publish with `deploy/publish-site.sh`, which pushes `site/` to the
`gh-pages` branch — the legal pages and nothing else, so the runbook and the ADRs
never become a website. Each exists in zh-Hant and, under `site/en/`, in English
(#162); the app opens the pair matching its App Language, from the string
catalogs. App Store Connect takes one URL per listing localization:

| | zh-Hant | English (U.S.) |
| --- | --- | --- |
| Privacy policy | <https://simononenineeight.github.io/sprinkie/privacy/> | <https://simononenineeight.github.io/sprinkie/en/privacy/> |
| Support URL | <https://simononenineeight.github.io/sprinkie/> | <https://simononenineeight.github.io/sprinkie/en/> |

Publish the site before any build or update that links to `site/en/` reaches a
phone, or an English user's 設定 links land on a 404.

## Still open before the public launch (#162)

- The rest of #49 walked on a device; #49, #42, #158 and #16 closed.
- #163: the purge deletes the sign-in account too, deployed to the purge job,
  before the site is published.
- The legal pages and support page (zh-Hant revised, English added) approved by
  Simon and the PM, then published.
- #170: the `onboarding_events` migration and the API deployed, and the
  policy sentence approved with the rest of the legal pages, before the
  `1.0.0` build. An app that sends before the API knows the route only
  loses those events; it never shows an error.
- A `1.0.0` build on both phones.
- The App Store listing in zh-Hant and English (U.S.): screenshots, age rating,
  App Privacy answers from the list above, price Free, Taiwan + US, manual
  release.

**Not gates**, recorded so nobody re-adds them: the English sign-off pass (#37),
which follows the launch over the air (ADR-0011); the second half of the motion
pass (#38 — press states shipped in `theme/press.tsx`, but the 150ms selection,
240ms content-swap and 300ms screen-push token timings are unimplemented, so
route changes are instant cuts); and VoiceOver month stepping (#18, closed).
