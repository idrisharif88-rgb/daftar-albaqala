# daftar-albaqala — Phase history (moved verbatim from CLAUDE.md on 2026-11-25)

> Full write-up of every phase. CLAUDE.md keeps only the summary + live warnings.
> Newest phases are at the END.

## Status — DONE
- [x] Frontend scaffolded (default Ionic starter; no app code yet).
- [x] DB schema designed + committed (`server/db/schema.sql`).
- [x] Server MySQL recovered + fully upgraded to clean 8.0.46.
- [x] `daftar_db` + `daftar_user` created; schema loaded (tables `users`, `customers`,
      `transactions` exist).
- [x] Git deploy pipeline working (private repo + server deploy key + clone at
      `/opt/daftar-albaqala`).
- [x] Backend skeleton written: `server/` with a `GET /health` endpoint.
- [x] **Phase 2 DONE — backend live on public HTTPS.** `.env` created on server (DB_PASSWORD set);
      `npm install` done; runs under **pm2** as `daftar-api` (via tsx interpreter — `pm2 start
      src/index.ts --interpreter ./node_modules/.bin/tsx`; no `tsc` build, the droplet stalled on
      it), autostarts on boot (`pm2 startup` → systemd `pm2-root.service`, `pm2 save`). nginx
      reverse proxy at `/etc/nginx/sites-available/shopbook.shahed.uk` → `localhost:3002`;
      Let's Encrypt SSL via certbot. **Public URL: `https://shopbook.shahed.uk/health`** returns ok.
      DNS: Cloudflare A record `shopbook` → 167.71.34.80 (set grey/DNS-only for certbot; can flip
      to orange/proxied after).

- [x] **Phase 3 DONE — auth live.** mysql2 pool (`src/db.ts`), bcryptjs hashing, JWT (`jsonwebtoken`).
      Endpoints: `POST /auth/register`, `POST /auth/login` (`src/routes/auth.ts`), `requireAuth`
      JWT-verify middleware (`src/middleware/auth.ts`, sets `req.userId`), protected `GET /me`.
      `JWT_SECRET` set on server (`openssl rand -hex 32`). Verified end-to-end on
      `https://shopbook.shahed.uk`. NOTE: `daftar_user` MySQL password was reset to match
      `.env` (`DB_PASSWORD`) — it leaked into a chat, so **rotate it** (low priority).
      **UPDATE (Phase 6, 2026-06-27): login identity is PHONE, not email** (Yemen is phone-first).
      `users.email` → `users.phone` (`VARCHAR(32)`, unique `uq_users_phone`); register/login take
      `phone` (normalized to digits, strips spaces/`-`/leading `+`; must be 6–20 digits). ⚠️ The
      **production `daftar_db` still has the old `email` column** — needs an `ALTER`/reload on the
      droplet before deploying this (no real users yet, so low-risk).

## Status — NEXT (Phase 4: customers + transactions CRUD)
- [x] **Customers DONE.** `src/routes/customers.ts` mounted at `/customers` behind `requireAuth`.
      GET (list, excludes soft-deleted) / POST (create, app-layer phone-uniqueness) / PUT
      (update, last-write-wins by `updated_at`) / DELETE (soft-delete tombstone). Every query
      filtered by `req.userId`. Verified live on `https://shopbook.shahed.uk`.
- [x] **Transactions DONE.** `src/routes/transactions.ts` mounted at `/transactions` behind
      `requireAuth`. POST (append-only create: validates type debt/payment, positive amount,
      and that the customer belongs to this owner & is active) / GET `?customer_id=` (list,
      newest first). No update/delete — corrections are reversing entries. Filtered by
      `req.userId`. Verified live on `https://shopbook.shahed.uk`. **Phase 4 complete.**

> ⚠️ **Server RAM is tight (1GB).** On 2026-06-24 it thrashed to load ~22 / OOM
> (MySQL+Ghost+2 node apps + an `appstreamcli` update spike), which froze DNS + all requests;
> a reboot recovered it. **RESOLVED 2026-06-25: a 2GB swap file was added** to absorb spikes.
> When debugging "empty response"/hangs here, still check `free -h; uptime` first.

> ⚠️ **Outage 2026-07-31 — nginx down 6h, API unreachable ("internet disconnected" in the APK).**
> **Not RAM, not the app, not Ghost.** nginx was restarted ~06:09 UTC (unattended-upgrades, likely)
> and its config test failed: `[emerg] host not found in upstream "ap.ghost.org" in
> /etc/nginx/sites-enabled/167.71.34.80.conf:20`. nginx resolves upstream hostnames **once, at
> parse time**, so a DNS blip lasting seconds invalidated the whole config — and systemd's default
> is to try once and give up, so the outage outlived its cause by 6 hours. The hostname is correct
> and Ghost's config was never edited; DNS recovered on its own. **Fix = `sudo systemctl start
> nginx`** (it read the same unchanged file and resolved fine).
> **Hardened:** `/etc/systemd/system/nginx.service.d/retry.conf` (drop-in, survives package
> updates) — `Restart=on-failure`, `RestartSec=30`, `StartLimitIntervalSec=0` (no give-up cap),
> `After=network-online.target`. A repeat now self-heals in ~30s. Verify with
> `systemctl show nginx -p Restart -p RestartUSec` (note: `RestartUSec`, not `RestartSec` —
> `systemctl show` prints **nothing** for an unknown property name rather than erroring).
> **Triage order for "app can't reach the server":** `curl https://shopbook.shahed.uk/health` from
> anywhere first — it separates server-down from phone/network in one step; if the TCP connect
> times out while DNS resolves, nginx is down (`systemctl status nginx`), not the API.
> **Still open:** (1) no monitoring — the outage was discovered hours later, from the app, so an
> external uptime check on `/health` is the real gap; (2) `runSync()` reports a dead server as
> «لا يوجد اتصال بالإنترنت», which points the owner at the phone instead of the server —
> distinguishing "connect failed" from "device offline" would have saved the whole hunt;
> (3) the droplet has pending kernel updates / needs a reboot (37d uptime as of this date).

## Status — DONE (Phase 5: sync + subscription enforcement) ✅
- [x] **`POST /sync/push` DONE.** `src/routes/sync.ts` mounted at `/sync` behind `requireAuth`.
      Body `{ customers:[...], transactions:[...] }`. Customers = upsert by UUID, last-write-wins
      by `updated_at`; transactions = append-only insert-if-new. Cross-owner UUIDs rejected (not
      applied). Whole batch in one DB transaction; returns per-table counts. Verified live on
      `https://shopbook.shahed.uk` (insert then idempotent re-apply).
- [x] **`GET /sync/pull?since=` DONE.** Returns customers (incl. soft-deleted tombstones) with
      `updated_at >= since` + transactions with `created_at >= since`, plus a `synced_at` the
      client stores as its next `since`. `>=` (not `>`) so same-second rows aren't dropped; the
      boundary overlap is harmless (client applies idempotently). Verified live.
- [x] **Subscription enforcement DONE.** `src/middleware/requireSubscription.ts` gates `/sync`
      (`requireAuth, requireSubscription, syncRouter` in `app.ts`): refuses with **402** unless
      `subscription_status='active'` AND not past `subscription_expires_at` (null expiry = no
      expiry). Cloud sync is the paid feature; the server is the enforcement point. Tests:
      `src/test/sync.subscription.test.ts` (5 cases). **Phase 5 complete.**

### Automated tests (sync)
- `server/src/test/` — integration tests for `/sync/push` + `/sync/pull` + subscription gate
  + settings + items + item groups (**62 cases**) using
  Node's built-in test runner + `supertest`, driving the real Express app (`src/app.ts`, split
  out of `index.ts` so it has no `listen()`). Run with **`npm test`** in `server/`.
- They hit a **real MySQL** `daftar_test` DB — **never** production `daftar_db` (a guard refuses
  to run unless `DB_NAME === 'daftar_test'`). Creds come from `server/.env.test` (git-ignored;
  template `.env.test.example`). Each test wipes + reseeds two tenants, so isolation is real.
- Coverage: last-write-wins (stale skip / newer overwrite), idempotent re-push, append-only
  (no dup transactions), tenant isolation (cross-owner UUID rejected on both tables), input
  validation, pull delta `since` filter, tombstones included, 401/400 paths,
  subscription gate (active allowed; none/expired/past-expiry → 402; future-expiry allowed),
  and (Phase 8) per-row accept/reject, clock skew, keyset paging incl. tied timestamps,
  contact role + transaction currency; (Phase 10) settings allowlist + per-key LWW + whole-set
  pull, and items LWW/tombstones/tenant isolation/`v1`→`v2` cursor upgrade;
  (Phase 11) item_groups LWW/tombstones/tenant isolation/oversized `lines_json`/`v2`→`v3` cursor
  upgrade.
  ⚠️ A test that builds a cursor by hand must read the clock from **MySQL** (`SELECT NOW(3)`),
  not from Node — `DATETIME` carries no timezone and the driver reads it back through the
  connection's, so a Node-built "one minute from now" can still be in the column's past.
- **One-time test-DB setup** (owner, on droplet `sudo mysql -u root -p`):
  `CREATE DATABASE daftar_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;` then
  `GRANT SELECT,INSERT,UPDATE,DELETE ON daftar_test.* TO 'daftar_user'@'localhost';` then load
  schema as root: `sudo mysql -u root -p daftar_test < server/db/schema.sql`. Then
  `cp server/.env.test.example server/.env.test` and set `DB_PASSWORD` (= the one in `.env`).

## Status — IN PROGRESS (Phase 6: Frontend — the phone app)
The whole backend (auth, customers, transactions, sync, subscription gate) is live and tested.
Now build the actual app the shopkeeper uses. Offline-first: it must work with no network and
sync when one returns (see Architecture — local SQLite INTEGER minor units, UUID PKs).
- [x] **Local SQLite DONE.** `@capacitor-community/sqlite` (v8.1). Data layer in `src/data/`:
      `schema.ts` (customers + transactions mirror, money INTEGER minor units, ISO-text timestamps,
      per-row `synced` dirty-flag; `app_meta` k/v for the sync cursor), `db.ts` (init + web/native
      handling + `persist()`), `money.ts` (`toMinor`/`fromMinor`/`formatMinor`), `customers.ts`
      (CRUD + soft-delete + app-layer phone-uniqueness), `transactions.ts` (append-only add, list,
      running balance), `uuid.ts` (UUID v4 — `crypto.randomUUID` is undefined over plain-HTTP LAN,
      so falls back to `getRandomValues`). Verified end-to-end on a real phone (debt−payment balance).
      **Web-platform gotchas solved (so the browser dev loop keeps working):** render must not block
      on DB init; `optimizeDeps.exclude: ['jeep-sqlite']` (Vite mangles its Stencil chunks);
      **pin `sql.js` to 1.11.0** to match jeep-sqlite's bundled glue (a mismatched wasm hangs
      `open()` silently); `public/assets/sql-wasm.wasm` is copied from node_modules by the
      `copy-sql-wasm` predev/prebuild script (git-ignored). On a real Android build, native SQLite
      is used and none of the jeep/wasm path runs.
- [x] **Auth UI DONE.** Login/register screen (`src/pages/Login.tsx`, Arabic/RTL, **phone** + password,
      tel keypad). `src/lib/`: `api.ts` (fetch wrapper + typed `ApiError`, incl. the 402 case),
      `auth.tsx` (`AuthProvider`/`useAuth`, JWT state), `storage.ts` (token in localStorage — will
      move to `@capacitor/preferences` with the data layer), `config.ts` (`API_BASE`). `App.tsx`
      auth-guarded routes (`/login` ↔ `/home`). `index.html` set `lang="ar" dir="rtl"`. Dev: Vite
      proxies `/api` → `localhost:3002` (no CORS); device builds use `VITE_API_BASE` (full https URL).
      Tested in desktop + phone Chrome over LAN (`npm run dev -- --host`). TODO: still handle the
      402 visibly (show a "subscribe" prompt) once sync is wired.
- [x] **Customer list DONE.** `src/pages/Home.tsx` now lists active customers
      (`listCustomers()`) with running balances (`getBalance()`, minor units →
      `formatMinor`), colored by direction (positive=owes shop/red "عليه",
      negative=shop owes/green "له", zero="مسدد"). Searchbar filters by name/phone.
      "Add customer" FAB opens an `IonModal` form (name/phone/note) → `createCustomer()`
      (app-layer phone-uniqueness errors surfaced in Arabic). Reloads on
      `useIonViewWillEnter` so balances refresh after the detail screen. Rows are
      not yet tappable — `routerLink` to `/customers/:id` lands with the detail slice.
- [x] **Customer detail DONE.** `src/pages/CustomerDetail.tsx` at route `/customers/:id`
      (registered in `App.tsx`, auth-guarded; reads id via `useParams` since the children-render
      auth pattern doesn't inject route props). Shows a balance summary + transaction history
      (`listTransactions()`, newest first, debt=red / payment=green) and add-debt / add-payment
      buttons → modal (`addTransaction()`, amount entered in major units → `toMinor()`,
      append-only — a correction is a reversing entry, never an edit). Reloads on
      `useIonViewWillEnter`. Home rows are now tappable (`button` + `routerLink` restored).
- [x] **Settings DONE** (manual sync button deferred to the sync slice). `src/pages/Settings.tsx`
      at `/settings` (gear icon in Home header) — store name, currency, language, saved locally in
      `app_meta` via `src/data/settings.ts` (`getSettings`/`saveSettings`). Store name feeds the
      customer notifications below.
- [x] **Customer notifications DONE.** When a debt/payment is recorded, the customer is notified
      **from the grocer's own phone/number**. `src/lib/notify.ts`: `buildMessage` (Arabic: store +
      debt/payment amount + new balance, with the grocer's note folded in on its own line
      `ملاحظة من <store>: …`), `toIntlDigits` (prepends Yemen CC `967`), `sendSms` (auto, no tap —
      **Android-only** via cordova-sms-plugin `window.sms`, no-op on web), `openWhatsApp` (wa.me
      deep link, pre-fills text — WhatsApp can't auto-send, grocer taps send). In `CustomerDetail`
      after save: one combined SMS auto-sends, then an olive action sheet offers «إرسال عبر واتساب»
      / «إلغاء»; cancel — including the **back button / backdrop** — routes through a confirm alert.
      ⚠️ **SUPERSEDED 2026-08-24 (Phase 12): the SMS no longer auto-sends and there is no
      `cordova-sms-plugin` and no `SEND_SMS` permission.** Both channels are a tap now — see the
      Phase 12 section.
- [x] **Sync DONE.** `src/data/sync.ts` (`runSync()`): pushes dirty rows (`synced = 0`) via
      `/sync/push`, marks them clean, then pulls deltas via `/sync/pull?since=<cursor>` and applies
      them (customers LWW by `updated_at`, transactions insert-if-new), advancing the cursor stored
      in `app_meta` (`sync_since`). Idempotent + single-flight (concurrent calls share one run);
      never throws — returns `{status: ok|offline|subscription|error}`. **Money crosses the wire in
      MAJOR units** (server DECIMAL) but is stored locally in INTEGER minor units → `fromMinor` on
      push, `toMinor` on pull. Repo sync helpers added to `customers.ts` / `transactions.ts`
      (`getDirty*`, `mark*Synced`, `applyServer*`). Wire shapes/typed calls in `lib/api.ts`
      (`syncPush`/`syncPull`). **Manual button** «مزامنة الآن» on Settings (toasts the status, incl.
      the **402** subscription case). **Auto-sync** via `<AutoSync>` in `App.tsx`: runs on app open
      (when authenticated) and on the `online` event. **Phase 6 complete.**

> **Phase 6 COMPLETE** (Local SQLite ✓, Auth UI ✓, Customer list ✓, Customer detail ✓, Settings ✓,
> Sync ✓; + a customer-notifications feature). The shopkeeper app now works fully offline and syncs.

## Status — DONE (first Android APK, verified on a real device against the droplet) ✅ (2026-06-29)
- [x] **Android platform added** (`@capacitor/android`, `android/` committed; build artifacts
      git-ignored). Build via Android Studio (`npx cap open android` → Build APK) — **Android Studio
      here is a snap**, so cap can't find it by default: launch `/snap/bin/android-studio <proj>/android`
      or set `CAPACITOR_ANDROID_STUDIO_PATH=/snap/bin/android-studio`. (CLI alt: `cd android &&
      ANDROID_HOME=$HOME/Android/Sdk ./gradlew assembleDebug`; local JDK is 25 — may need 17/21 for CLI.)
- [x] ~~**Auto-SMS prerequisites done:** `cordova-sms-plugin` installed; `SEND_SMS` permission.~~
      **REVERSED 2026-08-24 (Phase 12)** — both were removed for Play compliance. Do not re-add.
- [x] **Device build points at the droplet:** `.env.production` sets `VITE_API_BASE=https://shopbook.shahed.uk`
      (the APK has no Vite proxy). **Dev** now also targets the droplet — `vite.config.ts` proxy
      `target` was switched from `localhost:3002` to `https://shopbook.shahed.uk` (revert to localhost
      to use the local backend again).
- [x] **CORS fix — CapacitorHttp enabled** (`capacitor.config.ts`): the native WebView calls the
      droplet cross-origin; the server has **no CORS middleware**, so without this register/login/sync
      fail. CapacitorHttp routes fetch/XHR through native HTTP, bypassing CORS. (If you ever drop
      CapacitorHttp, add `cors()` on the server instead.)
- [x] **Verified on the real phone → real server:** registered + logged in on the device, added
      customers + debts/payments, and **/sync pushed them to the droplet `daftar_db`** (amounts stored
      correctly as DECIMAL major units). WhatsApp + SMS confirmed sending. **Droplet `daftar_db` was
      reloaded fresh** from `server/db/schema.sql` (now phone-based, old `email` column gone).

## Status — DONE (Phase 6.5: device-feedback round, all verified on the real phone) ✅ (2026-06-30)
Seven fixes/features from owner testing, each built + device-tested one at a time:
- [x] **Per-user local data (the old KNOWN BUG, FIXED).** `src/data/owner.ts` `ensureLocalOwner(userId,
      storeName)` records the owning `user_id` in `app_meta`; on a user switch it wipes local
      `customers` / `transactions` / `app_meta` so a new account never shows the previous grocer's
      data, then re-seeds store name. Called in `auth.tsx` login + register, **awaited before
      `setAuthed(true)`** so AutoSync pulls into a clean store. (Caveat: a switch discards unsynced
      local rows — fine for one-grocer-per-phone.)
- [x] **Block data entry until activated.** `src/data/account.ts` mirrors the server's subscription
      gate into a local flag (`account_active` in `app_meta`): a successful sync ⇒ active, a **402**
      ⇒ blocked; **default = blocked**. Add-customer FAB + add-debt/payment refuse with the Arabic
      prompt «حسابك غير مفعّل. تواصل مع المالك لتفعيل حسابك.» until activation. Owner activates on the
      droplet (`UPDATE daftar_db.users SET subscription_status='active' WHERE …;`) then a sync unblocks.
- [x] **Android hardware back, all screens + overlays.** `HardwareBack` handler in `App.tsx`
      (`useIonRouter`, `ionBackButton` priority 10): dismisses the topmost **visible** overlay (select
      popover / modal / alert) first — found by real rendered size, not DOM presence, which fixed a
      popover left orphaned after navigating — else navigates back.
- [x] **Double-tap back to exit at the root.** At home/login, first back toasts «اضغط مرة أخرى
      للخروج»; a second press within 2s calls `CapacitorApp.exitApp()` (`@capacitor/app`).
- [x] **Pick phone from contacts.** ⚠️ **SUPERSEDED 2026-08-24 (Phase 14): the plugin and BOTH
      contacts permissions are gone** — Android's own picker is used instead. Original:
      `@capacitor-community/contacts` (7.2.0; built for Cap 7 but syncs/works on Cap 8) +
      `READ_CONTACTS`. `src/lib/contacts.ts` opens the native picker (Android
      only; web no-op) → fills name + first phone in the add-customer modal («اختيار من جهات الاتصال»).
- [x] **Sync-success toast polished.** «تمت المزامنة» now a checkmark icon on a dark-green
      `.toast-sync-ok` (Home + Settings).
- [x] **Per-customer PDF statement.** `src/lib/pdf.ts`: export button on `CustomerDetail` → action
      sheet (اليوم / هذا الشهر / كل الحركات) → builds an Arabic/RTL HTML statement, snapshots it with
      **html2canvas** and embeds the image in a multi-page A4 **jsPDF** (sidesteps jsPDF's broken
      Arabic shaping — image-based, not selectable text). Native writes to `Directory.Cache` + system
      **Share** sheet; web downloads. Deps: `jspdf`, `html2canvas`, `@capacitor/filesystem`,
      `@capacitor/share`.

## Status — DONE (Phase 6.6: device-feedback round 2, all verified on the real phone) ✅ (2026-07-01)
Five owner-reported items, each built + device-tested against the droplet:
- [x] **Cross-account data leak FIXED.** `ensureLocalOwner` (`src/data/owner.ts`) wiped the previous
      grocer's store with a **single-line `;`-joined** `DELETE` batch. The Android SQLite plugin
      splits a batch on `";\n"`, so the whole line was one statement and `execSQL` ran only the FIRST
      — transactions were deleted (balances → 0) but **customers survived**, leaking account A's
      customers into account B. Fix: each `DELETE` on its own line. (Worked in the browser because
      web sql.js runs multi-statement strings — a web-vs-native divergence.)
- [x] **Contacts picker FIXED + relabelled.** The `@capacitor-community/contacts` permission alias
      `"contacts"` bundles **READ + WRITE**, and `getPermissionState` grants only when BOTH are
      declared. The manifest had only `READ_CONTACTS`, so the alias was permanently denied and
      `pickContact` bailed before opening. Fix: added **`WRITE_CONTACTS`** (unused, but required by
      the alias). Button label shortened «اختيار من جهات الاتصال» → «جهات الاتصال».
- [x] **In-app activation requests.** ⚠️ **SUPERSEDED by commit `b9b4394`** — the server endpoint
      `POST /account/request-activation` (`server/src/routes/account.ts`) and its tests
      (`server/src/test/account.test.ts`) were **removed**. The «طلب التفعيل» button on Settings now
      just **opens WhatsApp to the owner** with a pre-filled message; no server call, no API client
      method. The original design is kept below for history — the `users` columns still exist:
      it stamped `users.activation_requested_at` + `activation_message`, mounted behind `requireAuth`
      but **NOT** `requireSubscription` (an inactive account is the one that must reach it).
      **Migration was required** (DDL — `daftar_user` is DML-only, run as root on the droplet):
      `ALTER TABLE daftar_db.users ADD COLUMN activation_requested_at DATETIME NULL, ADD COLUMN activation_message VARCHAR(255) NULL;`
      Owner lists pending: `SELECT phone, store_name, activation_requested_at, activation_message FROM
      users WHERE subscription_status<>'active' AND activation_requested_at IS NOT NULL;` **(migration applied on droplet ✓)**
- [x] **PDF statement → WhatsApp.** Export now hands the PDF to WhatsApp **with the file attached**;
      the grocer picks which customer to send to. (WhatsApp's public API can't pre-select a chat AND
      attach a file — the `api.whatsapp.com/send?phone=` link is text-only — so we guarantee the
      attachment; owner chose this over the flaky `jid` trick.) `src/lib/pdf.ts` calls
      **cordova-plugin-x-socialsharing** `shareViaWhatsApp` with a `df:…;base64` PDF, falling back to
      the system share sheet if WhatsApp isn't installed. Added a **`<queries>`** entry for
      `com.whatsapp`(`.w4b`) so the `ACTION_SEND` intent resolves on Android 11+. ⚠️ The plugin's
      **FileProvider + `sharing_paths.xml`** live in the **regenerated (git-ignored)
      `capacitor-cordova-android-plugins` module** — so **`npx cap sync android` MUST run before every
      APK build** or the share crashes / the fix is absent. (Don't re-declare that provider in the app
      manifest — duplicate authority breaks the merge.)
- [x] "activation gate block" item — owner confirmed already working; no change.

> **Network note (login latency):** the phone APK login takes ~3–4s and that's ACCEPTED (not a bug).
> Cause: RTT to the droplet is ~376ms and each login opens a **cold** TLS connection (~3–4 round
> trips). Chrome feels instant only because it **reuses** a warm connection. Server is fine (TLS 1.3
> + HTTP/2, load ~0). A separate **"minutes / can't connect"** failure the owner once saw is a
> DIFFERENT mode — either the **1GB droplet briefly overloading** (check `free -h; uptime`) or a
> **network blip** (login/sync have **no request timeout**, so a flaky link hangs instead of failing
> fast). Possible future polish: add a ~15s fetch timeout so it errors cleanly. Cloudflare-proxy
> (orange-cloud) to cut RTT was attempted but never took effect.

## Status — IN PROGRESS (Phase 8: multi-currency, roles, sync hardening, Excel)
Owner-requested round (2026-07-29). Built, typechecks clean, **not yet device-tested**.

- [x] **Local schema migrations.** `src/data/migrations.ts` — numbered migrations applied on init,
      versioned by SQLite's `PRAGMA user_version` (NOT `app_meta`, which `ensureLocalOwner` wipes on
      an account switch). `schema.ts` is now the BASELINE only; never add columns there.
- [x] **Multi-currency (YER / SAR / USD / GOLD in grams).** `src/data/currencies.ts` = registry +
      conversion + formatting; `src/data/rates.ts` = owner-set YER rates in `app_meta`, stamped with
      `rates_updated_at` and flagged stale after 7 days. **The native currency is the debt of
      record** — a 100 SAR debt stays 100 SAR; the YER figure is a reference recomputed at today's
      rate. So a balance is a LIST (`getBalances` / `getBalancesByCustomer`), not a number. Rates are
      per-device and deliberately NOT synced. Messages spell out both — «100 ر.س (≈ 14,000 ريال سعر
      الصرف 140)».
- [x] **Contact roles (عميل / مورد / شريك).** `src/data/roles.ts` — `customers.role` column; role
      picker on add, filter tabs on Home (shown only in a mixed book), and per-role wording for the
      two directions (a supplier's entries read «بضاعة بالأجل» / «سداد له», not «دين»). The ledger
      maths is unchanged: `debt` = +, `payment` = −.
- [x] **Sync data-loss fixes** (the important part):
      - **Per-row acknowledgement.** `/sync/push` now returns `{accepted:[id], rejected:[{id,reason}]}`
        per table. The client marks clean **only** what the server named. Previously it marked
        everything clean on a 200 and the reply was only counts — a rejected row was lost forever
        while the app said «تمت المزامنة».
      - **Server-stamped delta clock.** New `server_updated_at DATETIME(3)` on both tables; `/sync/pull`
        filters on it instead of the phone-supplied `created_at`/`updated_at`. A device with a wrong
        clock used to write rows dated in the past that no other device would ever pull.
      - **Keyset cursor + paging.** The cursor is `(server_updated_at, id)` per table, encoded as one
        opaque string, with `has_more`. A timestamp-only cursor stalls forever when more rows share a
        millisecond than fit in a page — exactly what a migration produces.
      - **Chunked push** (200 rows) + `express.json({limit:'2mb'})`; the default 100 KB cap made a
        long offline backlog fail permanently with a 413.
      - Contacts are pushed and acknowledged **before** their transactions.
- [x] **Sync warning indicator.** Yellow triangle + black «!» in the Home header whenever the last run
      wasn't clean (`getSyncHealth` / `needsAttention`, persisted in `app_meta`); tap = retry.
      `src/components/SyncWarning.tsx` (inline SVG — ionicons' `warning` knocks the mark out in the
      background colour). New `partial` outcome = synced, but the server refused some rows.
- [x] **Excel export.** `src/lib/excel.ts` via **`write-excel-file`** (browser build; exceljs needs
      Node polyfills in a WebView). Three RTL sheets — ملخص الجهات / الحركات / الإجماليات — frozen
      headers, column widths, real numeric + date cells (so Excel can sum and sort), colour-coded.
      Button on Settings. Both exporters (pdf, excel) are now **dynamically imported** to keep jspdf +
      html2canvas + the xlsx writer out of the startup bundle.
- [x] **Unification:** `src/data/meta.ts` (one copy of the app_meta get/set that settings, sync,
      account and owner each had); `server/src/domain.ts` (valid currencies/roles/types shared by the
      sync and transactions routes); `BalanceSummary` + `roles.ts` own all balance wording/colour.
      Settings' old global `currency` field is **gone** (each transaction carries its own).
      `getBalancesByCustomer` replaces the Home list's per-contact N+1.

> ⚠️ **MIGRATIONS REQUIRED before this runs anywhere with an existing DB** (DDL — `daftar_user` is
> DML-only, so run as root). Local dev + test:
> `sudo bash server/db/local-reset.sh` (drops + reloads both local DBs from `schema.sql`).
> Droplet: `sudo mysql -u root -p daftar_db < server/db/migrations/001_currency_role_sync_clock.sql`.
> Phones migrate themselves on next launch via `migrations.ts`.

> ✅ **Phase 8 COMPLETE + device-verified (2026-07-29).** Server tests 34/34; migration 001 applied
> to the droplet `daftar_db`; deployed (`git pull` + `pm2 restart daftar-api`). All 8 device tests
> passed on the real phone: existing data survived the local migration (`PRAGMA user_version`),
> rates persist, a SAR debt stays SAR next to a YER one with a labelled approximate total, roles +
> filter tabs work, sync landed `role`/`currency` on the server unconverted, Excel gives real
> numeric cells with a separate currency column, PDF → WhatsApp shares with the file attached, and
> the SMS/WhatsApp message spells out both currencies with the rate used.

### Phase 8 — two known gaps → **both CLOSED in Phase 9 below** (2026-07-30)
(A contact's role couldn't be changed after creation; `buildMessage` ignored the role.)

> **Who actually uses this (2026-07-29):** the grocer it was built for never adopted it. The owner
> now uses it **inverted** — to track what *he* owes his own grocer, Khawlah, and his wife —
> recording goods-on-credit as `payment` so the balance runs in his favour. So the counterparty is
> usually a **creditor**, not a customer; the `supplier` role models this correctly. Don't assume a
> grocer→customer direction in new wording. This is why the `buildMessage` gap above matters.

## Status — DONE + DEVICE-VERIFIED (Phase 9: role vocabulary + the message) ✅ (2026-07-30)
Owner-specified round. 18 frontend unit tests pass. **All device tests passed on the real
tablet against the droplet.** No server change and NO migration — the stored role codes are
untouched (`customer` / `supplier` / `partner`); only the Arabic they render as changed.

- [x] **Role wording redefined** (`src/data/roles.ts`, the single source):
      `customer` → «زبون», `supplier` → «صاحب متجر» (a shop the owner buys FROM),
      `partner` → «شريك». Entry names: زبون + صاحب متجر both use «تسجيل دين» / «تسديد دفعة»
      (mirrored sign — for a صاحب متجر «تسجيل دين» is the stored `payment`); شريك uses
      «أخذت منه» / «دفعت له».
- [x] **Two vocabularies, kept apart.** `directionLabel` = owner-facing (buttons, history, PDF,
      Excel); **`contactDirectionLabel`** = what the recipient reads, so a شريك is told
      «أخذت منك», not «أخذت منه». Mixing them up is how a message says the wrong person owes.
- [x] **Colour + button order now follow the role, not the raw type** (`isGrowthEntry`,
      `orderedTypes`, `directionColor`). A `debt`-typed row is NOT always the red one: against a
      صاحب متجر the debt-growing entry is the `payment`. Applied on CustomerDetail, the PDF rows,
      and the Excel الحركات sheet. The PDF totals table also names its two columns per role (a
      column headed «إجمالي الديون» over the `debt` rows reported the exact opposite for a
      supplier); the whole-book Excel الإجماليات sheet can't do that across mixed roles, so it
      reports «إجمالي الزيادة (+)» / «إجمالي النقص (−)» with a footnote.
- [x] **Message rewritten to the owner's layout** (`buildMessage`, `src/lib/notify.ts`) — one fact
      per line: sender name / the entry in its own currency / `≈ YER (سعر الصرف …)` / blank /
      balance per currency (native line, then its `≈ YER` line) / «رصيدك الآن: <total> ريال عليك|لك»
      / **the same total in Arabic words**. A lone riyal balance skips the per-currency block (the
      total line already says it); a lone foreign balance skips its own `≈` line. With no rate set
      there is no honest total, so the per-currency lines stand under a «رصيدك الآن:» heading and
      no words line; a partially-convertible total is marked «(عدا ما لم يُحدَّد سعره)».
- [x] **تفقيط — `src/lib/tafqeet.ts`** (new): Arabic number→words with the real grammar (ألف /
      ألفان / ثلاثة آلاف / أربعة وثلاثون ألفاً, and the construct form before the counted noun —
      «أربعة وثلاثون ألف ريال», «مئتا ألف ريال», «ألفا ريال»). Only the YER total is spelled out.
      Unit-tested (`tafqeet.test.ts`, 8 cases).
- [x] **Contact edit screen** (Phase 8 gap #1): pencil in the CustomerDetail header → modal for
      name / phone / note / **role**, calling the existing `updateCustomer`.
      ⚠️ **Built but GATED OFF in the shopkeeper build** (owner's call, 2026-07-30): the three
      fields each rewrite history other people rely on — the phone is who past notifications went
      to, and flipping the role renames «تسجيل دين» ↔ «تسديد دفعة» across the whole history at
      once. It belongs to a planned **owner build** (`VITE_OWNER_BUILD=1` → `FEATURES.editContacts`
      in `src/config.ts`) that will also carry account activation and granting access, so a change
      happens only after the owner hears the reason. Meanwhile roles are changed by SQL on the
      droplet — and the statement MUST bump `updated_at=UTC_TIMESTAMP()` or the phone discards the
      pulled row as stale (`server_updated_at` bumps itself, it is `ON UPDATE CURRENT_TIMESTAMP`).
- [x] **`ownerName` setting** — the message's first line is the store name, falling back to the
      owner's own name (the app is also used for personal debts, and a message must be signed by
      something). `messageSender(settings)` is the one helper; used by notifications, the PDF
      statement, the Excel export and the activation request.
- [x] **Tests:** `src/lib/notify.test.ts` (10 cases, whole-message assertions incl. the
      صاحب متجر and شريك wording) + `src/lib/tafqeet.test.ts` (8). Run with `npx vitest run src/lib`
      (`npm run test.unit` also picks up the server's node:test files, which vitest can't run —
      use `cd server && npm test` for those).

### Phase 9 follow-ups, same day, all device-verified
- [x] **Currencies named IN FULL in anything that leaves the phone** (`messageAr` + `formatAmountFull`,
      `src/data/currencies.ts`): «ريال يمني» / «ريال سعودي» / «دولار أمريكي» / «جرام ذهب». «ريال»
      alone is fine on a screen that also shows «ر.س» — the reader can tap through — but in an SMS
      showing two kinds of riyal there is nothing to disambiguate them. Screens/tables keep
      `shortAr`, where row width is the constraint.
- [x] **Role tabs legible on the green header** (`src/theme/variables.css`): Ionic's segment is
      near-black text on a white pill, i.e. unreadable on the brand bar AND the selected tab turns
      dark exactly when you look at it. Labels are now always white + bold; selection is an
      underline (drawn transparent on every tab so text doesn't shift), no pills, no boxes.
- [x] **PDF export is fast now** — `src/lib/pdf.ts` **draws each page onto a canvas** with
      fillText/fillRect instead of building HTML and snapshotting it. html2canvas was the whole
      cost: per page it cloned the DOM, re-parsed every stylesheet and re-laid-out the document.
      Seconds per page → milliseconds. **html2canvas is uninstalled**; the lazy PDF chunk went
      592 KB → 389 KB. One canvas is reused across pages; 24 rows/page instead of 16. Output is
      still a bitmap **on purpose** — jsPDF can't shape Arabic, so letting the WebView draw the
      text is what keeps the Arabic joined and in order. (A true text PDF needs an embedded Arabic
      TTF + a shaping engine — a separate project, and one that risks broken Arabic on a document
      people treat as official.)
- [x] **Statement timestamps** use a fixed `2026-07-30 18:47` form. `toLocaleString('ar')` returns
      Arabic-Indic digits wrapped in direction marks, which canvas re-resolves against the
      surrounding run — inside a table cell day/month/time came out shuffled. Matches the Excel
      export's date column.

## Status — DONE (Phase 10: settings sync, price list, invoices, Bluetooth printing) ✅ (2026-08-17)
Owner round of 2026-08-16/17. Committed (`f80b581` + follow-ups), deployed to the droplet, and
device-verified except the printer (no hardware yet). **Server tests 52/52**, frontend 18/18.

- [x] **Account settings sync (the old reverted Phase 10, rebuilt).** `user_settings(user_id, key,
      value, updated_at, server_updated_at)` — migration `002_user_settings.sql`, applied to the
      droplet ✓. `/sync/push` merges last-write-wins per key in **one** `ON DUPLICATE KEY UPDATE`
      (atomic; a read-then-write races the owner's other device). `/sync/pull` returns the **whole
      set every time**, deliberately outside the keyset cursor — a dozen short strings, so nothing
      to page and a device that missed one repairs itself. What may travel is an **allowlist on
      both sides** (`server/src/domain.ts` ↔ `src/data/settingsSync.ts`): store_name, owner_name,
      language, rate_SAR/USD/GOLD, rates_updated_at. `app_meta` also holds the sync cursor and the
      activation flag; syncing a cursor would have one phone rewind another's, and activation is
      the server's verdict to issue. Client: `app_meta.updated_at` (local migration 2), stamped by
      `setMetaRaw`; a value ARRIVING from the server keeps the server's timestamp, or a stale value
      would win its next argument. Verified live — `owner_name`/`store_name` land in the droplet.
      ⚠️ **Timestamps are compared as instants, not strings** (`millis()`): the phone writes
      `toISOString()` while a MySQL DATETIME comes back as «2026-07-30 10:00:00».
- [x] **`ensureLocalOwner` no longer seeds `store_name`** (`src/data/owner.ts`). It used to write
      `users.store_name` (typed once at registration) into `app_meta` on every login — i.e. BEFORE
      the first pull, so the registration value always beat the synced one and an owner who cleared
      the field got «مركز أبو الليث» back on the next sign-in. The setting is the only source now.
      A fresh install simply has no store name and `messageSender` falls back to the owner's name.
- [x] **Per-contact price list.** `items` table (local migration 3 + server migration
      `003_items.sql`, applied ✓) and `src/data/items.ts`. Separate list per contact, on purpose:
      the same word costs a different amount at two shops. Name + price (INTEGER minor units) +
      currency + note; soft-delete; syncs like contacts (upsert by UUID, LWW, tombstones). An item
      is REFUSED unless its contact belongs to the pusher — a valid FK to another tenant's contact
      is still a leak. Screen: `src/pages/Items.tsx` at `/customers/:id/items`.
      **NOT inventory** — nothing counts stock; the owner is the one buying.
- [x] **Invoices.** `src/pages/Invoice.tsx` at `/customers/:id/invoice`: search the shop's list,
      tap ±, running total pinned at the bottom. Records **ONE** entry for the basket (append-only
      stays honest — eight rows would need eight reversing entries to fix one mistake); the item
      breakdown lives in the note and on the receipt. One currency per invoice. Two buttons, both
      labelled from the role: **«تسجيل دين»** saves + runs the ordinary SMS/WhatsApp notice, and
      **«تسجيل دين وطباعة»** saves + prints (the paper IS the notice, so no SMS).
- [x] **Items/invoice shown only for `supplier`** (صاحب متجر). A زبون or شريك has debts, not a
      catalogue.
- [x] **Bluetooth receipt printing.** `src/lib/receipt.ts` (draw + ESC/POS) + `src/lib/print.ts`
      (transport). 80mm = **576 dots**, must be a multiple of 8 (`GS v 0` packs 8 px per byte).
      The receipt is a **BITMAP**: cheap ESC/POS printers have no Arabic character set, and the
      ones that do print letters unjoined and reversed — so the WebView draws it, same reasoning as
      the PDF. Raster goes down in **bands** (128 rows) because their input buffer is a few KB.
      Transport is Bluetooth **CLASSIC (SPP)** via `cordova-plugin-bluetooth-serial`, NOT BLE —
      BLE plugins cannot talk to these printers at all, which is the usual way this is built wrong.
      `write` means "handed to the OS", not "printed", so the socket is held ~1.2s before
      disconnecting or a long receipt is cut off mid-page. Printer chosen once in Settings from
      Android's **paired** devices (pairing itself needs Android's own PIN dialog).
      Manifest: `BLUETOOTH`/`BLUETOOTH_ADMIN` (`maxSdkVersion=30`) **plus** `BLUETOOTH_CONNECT`
      (runtime, API 31+) — declaring only the old pair makes the paired list silently empty on any
      modern phone. ⚠️ **Never device-tested — the owner has no printer yet.**
- [x] **Shared notifier.** `src/lib/useContactNotifier.tsx` — the SMS + WhatsApp offer + cancel
      confirmation, lifted out of `CustomerDetail` so the invoice tells the contact the same thing.
- [x] **Instant sync.** `runSync()` fires after every transaction, contact create/edit, item
      change and settings save — **fire-and-forget**, so the save never waits on a ~400ms RTT.
- [x] **Book totals bar.** `src/components/BookTotals.tsx`, pinned under the contact list:
      لك / عليك / الصافي, **YER only**, foreign amounts converted at today's rates and a note when
      a rate is missing. Each contact is netted FIRST, then classified. Follows the role tab; the
      search box deliberately does NOT scope it (a total that changes as you type is not a total).
- [x] **PDF:** «صاحب الكشف: …» line in the header; a **«فترة محددة»** option with two date pickers
      (both ends inclusive, compared as LOCAL calendar days); and the shared file is finally named
      «كشف-<contact>-<date>.pdf» — the WhatsApp path had a hardcoded `statement.pdf`, so every
      statement ever sent arrived under the same name.
- [x] **تفقيط writes مائة** (not مئة): مائة / مائتان / ثلاثمائة… and «مائتا ألف».
- [x] **Sync cursor is `v2`** — `(server_updated_at, id)` per table, now three tables. `decodeCursor`
      still accepts `v1` and a bare ISO timestamp; a v1 client starts items from ZERO rather than
      inheriting the contacts' position, or the whole price list would never be delivered.

> ⚠️ **Play Store blockers, found 2026-08-17.** (1) **`SEND_SMS`** — ✅ **FIXED 2026-08-24, see
> Phase 12.** The rest are still open (owner deferred):
> (2) **Paid activation outside Play** — cloud sync is sold and activated manually over WhatsApp;
> Play requires Play Billing for digital purchases and forbids steering users to outside payment.
> Play billing is unavailable in Yemen, so the defensible position is that the app sells nothing
> (no prices, no "subscribe" wording in-app). (3) `WRITE_CONTACTS` declared but never used — ✅ **FIXED
> 2026-08-24, see Phase 14**: both contacts permissions removed. (4) Data Safety requires an
> **account-deletion** route; there is no delete-account endpoint. (5) Play needs a signed **AAB**
> and demo login credentials whose account is `subscription_status='active'`.

> ⚠️ **Local build toolchain (2026-08-17):** Android Studio is a **snap** and auto-updates its
> bundled JDK. Rev 236 carried JDK 21, rev 241 carries **JDK 25**, which Gradle 8.14.3 rejects.
> The Gradle JDK is stored **per project** (`android/.gradle/config.properties`), and this project
> pointed at rev **232**, since garbage-collected → invalid path → fell back to JDK 25 → sync
> failed. Fixed by installing `openjdk-21-jdk` (`/usr/lib/jvm/java-21-openjdk-amd64`, apt-owned so
> snap cannot move it) and setting it as the Gradle JDK. The other project (`quran-fives-react`)
> still points at a surviving snap revision and will break the same way when it is cleaned up.

## Status — DONE (Phase 11: invoice review, invoice-shaped message, groups) ✅ (2026-08-24)
Owner round of 2026-08-24 (three items). Typechecks + builds clean; server tests and the
frontend unit tests pass. **Not yet device-tested.**

- [x] **The invoice is reviewed before it is recorded.** `src/pages/Invoice.tsx`: the footer's
      two record buttons are gone; it now carries one **«مراجعة الفاتورة»**. That opens a sheet
      showing the basket as the owner's paper invoice lays it out — الصنف | السعر | الكمية |
      الإجمالي with a total row — where quantities are still editable (± on each row), plus
      «تفريغ الفاتورة» and «حفظ كمجموعة». Two choices: **«تأكيد»** or **«إلغاء»**, and إلغاء
      closes the sheet WITHOUT emptying the basket (cancelling a confirmation must not destroy
      the thing being confirmed). تأكيد opens the second step, which is where the original two
      buttons now live: **«تسجيل دين»** / **«تسجيل دين وطباعة»** (named from the role), plus
      «رجوع». WHY: the picking screen cannot show the basket, so eight taps down a long list
      produced a total with nothing to check it against — and the entry that follows is
      append-only, correctable only by a reversing entry made in front of the other person.
- [x] **Invoice numbers.** `src/data/invoiceNumber.ts` — a running counter in `app_meta`
      (`invoice_seq`), consumed only when the basket is actually recorded (a number burnt by an
      abandoned invoice is a missing page in a numbered book). The number leads the entry's note
      («فاتورة رقم 12: جبن ×3، …»), heads the printed receipt, and opens the message. It is
      deliberately **not synced** — it counts what this phone issued, the way a paper book counts
      what that book issued, so it is a reference and never an identity (the UUID is).
- [x] **The message IS the invoice** (`buildMessage`, `src/lib/notify.ts`, + `InvoiceInfo`
      threaded through `useContactNotifier`). A basket gets its own layout, not a paragraph
      bolted onto the single-entry message — the owner drew it from his paper book and revised
      it twice on the device (final, 2026-08-24):
      ```
      🧾 فاتورة رقم 12
      📅 الاثنين 2026-08-24 — 06:47 م
      الزبون: إدريس                    ← the SENDER, named by what he is to the reader
      ━━━━━━━━━━━━
      1) جبن
         العدد 3 × 800 = 2,400 ريال
                                       ← (blank between items)
      2) سكر
         العدد 2 × 500 = 1,000 ريال
      ━━━━━━━━━━━━
      إجمالي الفاتورة: 3,400 ريال يمني  ← full currency name, once
      الدفع: آجل (دين)
      ━━━━━━━━━━━━
      💰 الرصيد الحالي: 3,400 ريال يمني
      ثلاثة آلاف وأربعمائة ريال
      (لكم عندنا)
      ```
      Three things that are not obvious:
      - **The third line names the SENDER, and its label is the MIRROR of the contact's role**
        (`senderLabelAr`, roles.ts): writing to a صاحب متجر the owner is «الزبون»; writing to a
        زبون he is «المتجر»; to a شريك, «الشريك». An invoice states which side of the counter
        issued it, and this book is used from both sides. Getting it backwards puts the wrong
        name against the wrong side of the deal.
      - **The closing direction is a phrase on its own line** — «(لكم عندنا)» / «(عليكم لنا)»
        (`contactBalancePhrase`), not a word tacked onto the amount: on a document handed across
        a counter it has to read as a statement of account, not a demand.
      - **Nothing is aligned into columns, and nothing tries to be.** «جبن» and «معكرونة» are
        different widths in a proportional font, so padding gives a staggered edge rather than a
        table; the quantity line carries its own label instead. The date is written out by hand
        («الاثنين 2026-08-24 — 06:47 م») because `toLocaleString('ar')` returns Arabic-Indic
        digits wrapped in direction marks, which survive a screen but not an SMS gateway. The
        PRINTED receipt does have real columns — it is drawn on a canvas, where the font and the
        direction are ours to fix (`src/lib/receipt.ts`).
      The entry's note is not repeated in an invoice message — it holds the same breakdown.
      Single entries keep the Phase 9 layout, untouched. Whole-message tests in `notify.test.ts`.
- [x] **Deleting a صنف is findable.** The swipe action was already there and invisible — nothing
      on screen said so, and an owner who cannot find it concludes the app will not allow it. The
      open item's form now also carries a plain **«حذف الصنف»** button (`src/pages/Items.tsx`).
      Both paths go through the same confirm + `deleteItem` (soft-delete, syncs as a tombstone).
- [x] **Groups — a saved basket per contact.** `src/data/itemGroups.ts` + `item_groups` (local
      migration 4, server migration `004_item_groups.sql`). Chips above the price list apply one
      («الطلب الأسبوعي» → the whole basket in one tap); a bookmarks button in the header opens
      the manage sheet (apply / swipe-delete / save the current basket under a name). Applying
      ADDS to the basket rather than replacing it, and reports what it had to skip — an item
      deleted from the price list since, or one whose currency no longer matches this invoice.
      Membership is stored as **JSON text in one column**, `lines_json`
      (`[{"item_id":…,"qty":…}]` — NOT called `lines`: MySQL reserves that word and the CREATE
      fails outright): the ids
      only travel together, and a child table would add a second synced entity with its own
      tombstones and its own way to arrive half-applied. The server stores that text without
      reading inside it — it checks only the owner, the contact, and the size (a TEXT truncation
      turns a long basket into broken JSON, not a shorter one).
      **Sync cursor is now `v3`** (four tables); `v2`, `v1` and a bare ISO timestamp still decode,
      each starting the tables they never knew about from zero.
- [x] **Bug found in passing: `ensureLocalOwner` never wiped `items`.** An account switch dropped
      the previous grocer's contacts and transactions but left their price list — the same class
      of leak as the Phase 6.6 one. `items` and `item_groups` are now in the wipe (`src/data/
      owner.ts`), each `DELETE` on its own line as that file's note requires.

> ⚠️ **MIGRATION REQUIRED before this runs against an existing DB** (DDL — `daftar_user` is
> DML-only, so run as root). Droplet:
> `sudo mysql -u root -p daftar_db < server/db/migrations/004_item_groups.sql`
> Local dev + test: the same file against `daftar_db` AND `daftar_test` (or
> `sudo bash server/db/local-reset.sh` to reload both from `schema.sql`).
> Phones migrate themselves on next launch via `migrations.ts` (`user_version` 4).

## Status — DONE (Phase 12: SMS by intent, not by permission) ✅ (2026-08-24)
Closes Play Store blocker (1). Frontend + manifest only — no server change, no migration.
Tests 20/20. **Not yet device-tested.**

- [x] **`SEND_SMS` is gone, and must not come back.** Google Play restricts that permission to
      apps whose core purpose is messaging — the phone's default SMS handler — and this is a
      ledger. There is no declaration form that changes the answer, so holding it made the app
      unpublishable. `cordova-sms-plugin` is uninstalled with it.
- [x] **The notice now opens the user's own messaging app, pre-filled** (`openSms`,
      `src/lib/notify.ts`): an `sms:<number>?body=<text>` URI handed to the OS, which Capacitor's
      WebView turns into an intent. **No permission at all.** `<queries>` entries for
      `SENDTO`/`smsto` and `VIEW`/`sms` were added to the manifest — Android 11+ package
      visibility, or the intent will not resolve.
      🧩 Server concept: **capability vs delegation.** Asking for `SEND_SMS` is asking to HOLD the
      power to message anyone, silently, forever. Firing an intent DELEGATES the act to a
      component the user controls — same outcome, power never held. It is the same principle as
      `daftar_user` having DML but not DDL on the droplet.
- [x] **Both channels are a tap now, so the sheet offers both.** The old flow auto-sent the SMS
      and then asked only about WhatsApp. `useContactNotifier` now presents «إرسال عبر واتساب» /
      «إرسال برسالة نصية» / «إلغاء», and cancelling — including via the back button or the
      backdrop — still routes through the confirm alert.
- ⚠️ **What was lost:** one extra tap per notice, no background sending, and no delivery
      confirmation. Also: the grocer now leaves the app to send, so a notice interrupted halfway
      is simply not sent — the entry is already recorded either way.

## Status — DONE (Phase 13: no notice, no entry) ✅ (2026-08-24)
Two device-reported items from the same session. Frontend only. Tests 20/20. **Not yet
device-tested.**

- [x] **An entry is written only once the notice is on its way.** The owner built a 50-riyal
      invoice, backed out before choosing a channel, and found the debt recorded on the server
      anyway — unannounced, and impossible to remove, the ledger being append-only. His rule:
      **no notice, no debt.** So `useContactNotifier` now takes a `commit` callback and owns the
      decision: choosing WhatsApp or SMS commits and then opens the channel; cancelling commits
      nothing and the screen keeps what was typed, ready to retry.
      - The commit runs BEFORE the channel opens — opening WhatsApp or the messaging app leaves
        this app, and Android may stop it in the background, so the write must already be durable.
      - Two paths still record immediately, and must: **record + print** (the paper IS the
        notice) and a contact with notifications off or **no phone number** (there is no notice
        to wait for, and holding the debt hostage to a message that was never going to be sent
        would lose it).
      - The message quotes a balance the ledger does not have yet, so `projectBalances`
        (`src/data/transactions.ts`) folds the pending entry into the current balances instead of
        reading them back after a write.
      - The cancel confirmation now says what cancelling costs: «إلغاء الإشعار يلغي الحركة أيضاً».
      - ⚠️ **The limit:** the app can tell that the channel was OPENED with the message filled
        in, never that the person pressed send inside WhatsApp or the SMS app. Nothing can.
- [x] **The invoice number survives a reinstall.** It lived only in `app_meta`, which a reinstall
      wipes — the owner reinstalled and the book restarted at 1 beside entries already numbered
      up to 12. The next number is now the higher of the stored counter and **the highest number
      already written into an entry's note**, which comes back with the entries on the next sync
      (`src/data/invoiceNumber.ts`). The counter is now a cache in front of the ledger's answer.
      Still not synced as a setting: a number must be handed out BEFORE it is used, and sync
      happens after, so two phones issuing offline could never agree. It is a reference; the
      UUID is the identity.
      The number is `peek`ed for the message and only consumed inside `commit`, so an invoice
      abandoned at the send sheet leaves no gap.

## Status — DONE (Phase 14: contacts by picker, not by permission) ✅ (2026-08-24)
Closes Play Store blocker (3), and removes the disclosure/Data-Safety burden that came with it.
Android + frontend only. **Not yet device-tested.**

- [x] **`READ_CONTACTS` and `WRITE_CONTACTS` are gone, and must not come back.** READ_CONTACTS
      means "read the whole address book, at any time", and Play prices it accordingly: a
      prominent in-app disclosure, a privacy-policy section and a Data Safety declaration — all
      to fill in two fields on a form. WRITE_CONTACTS was never used at all; it was there only
      because `@capacitor-community/contacts` bundles READ+WRITE under one permission alias and
      the alias is denied unless both are declared (the Phase 6.6 fix). The plugin is uninstalled
      — it injects the permission into the merged manifest whatever the app manifest says.
- [x] **Android's own picker instead** — `android/app/src/main/java/com/shopbookidris/app/
      ContactPickerPlugin.java`, a small Capacitor plugin: `ACTION_PICK` on `Phone.CONTENT_URI`,
      the result read back through the one-shot URI grant Android attaches to the chosen row.
      **No permission, and no permission dialog ever shown.**
      - `Phone.CONTENT_URI`, not `Contacts.CONTENT_URI`: it lists one entry per NUMBER, so a
        contact with three numbers lets the owner say which one instead of the app taking the
        first — which is what the old code did.
      - Registered in `MainActivity.onCreate` **before `super.onCreate`** (the bridge is built
        there). A plugin living in the app module is not auto-discovered; only installed
        packages are.
      - Web side: `src/lib/contacts.ts` now uses `registerPlugin('ContactPicker')`. Cancelling
        returns null, and so does any failure — the manual fields still work, so this must never
        raise a dialog the owner has to dismiss.
      🧩 Server concept: least privilege. Holding READ_CONTACTS is holding a key to the whole
      address book because you need one row from it. The picker is the difference between
      granting SELECT on a table and being handed a single row — the same reason `daftar_user`
      has DML but not DDL on the droplet.
- [x] **Verified against the MERGED manifest, not the source one.** `./gradlew assembleDebug` +
      `processReleaseManifest`, then grepping
      `app/build/intermediates/merged_manifests/*/AndroidManifest.xml` for
      `uses-permission.*CONTACTS` → no matches in either variant. That is the check that matters:
      a plugin can inject a permission the app's own manifest never mentions. ⚠️ Those merged
      manifests are build artifacts and go STALE — the release one still showed the old
      permission until it was regenerated. Rebuild before believing a grep.

> ⚠️ **Other permissions the merged manifest still carries, all injected by plugins, none
> declared by us — Play reviewers will ask** (found while verifying the above, NOT yet
> addressed): `ACCESS_COARSE_LOCATION` (cordova-plugin-bluetooth-serial, for discovery — we only
> use the paired list), `READ_EXTERNAL_STORAGE` + `WRITE_EXTERNAL_STORAGE`
> (cordova-plugin-x-socialsharing), `USE_BIOMETRIC` + `USE_FINGERPRINT`
> (@capacitor-community/sqlite's encryption support, unused), `VIBRATE` (@capacitor/haptics).
> Each can be stripped with `tools:node="remove"` in the app manifest if the feature that needs
> it is genuinely unused — verify against the merged manifest afterwards, and test the printer
> and the WhatsApp share, the two that might actually need theirs.

## Status — DONE (Phase 15: the SMS fits in an SMS) ✅ (2026-09-07)
Owner-reported: a 9-item invoice arrived as an **MMS**, which he will not send — the recipient
needs data switched on to fetch one, it can land as an unreadable attachment, and it costs more.
He was deleting the message by hand, character by character, until his phone's counter flipped
back to SMS: the date, his own name, every label, the تفقيط line, «الدفع: آجل». Frontend only —
no server change, no migration. Tests 27/27, build clean. **Not yet device-tested.**

- [x] **The budget is measured, not guessed.** Arabic falls outside GSM-7, so an SMS is encoded
      **UCS-2: 70 characters alone, 67 per part** once chained. His phone converts above **seven
      parts**, and the message he pared down by hand came to **468** characters — one under
      7 × 67 = **469**. `SMS_BUDGET = 469` in `src/lib/notify.ts`.
- [x] **A compact layout, for SMS only** (`buildSmsMessage`). WhatsApp and the printed receipt
      still get the full invoice from `buildMessage` — WhatsApp has no length limit, and paying
      for brevity there would be paying for nothing. The compact one drops the three `━━━` rules
      (36 characters), the emoji, the blank line between items, and the per-currency ≈-in-riyals
      lines; each item becomes **one** line, `1) بطاطس نعمان أبو 50: 4×50 = 200`, with the
      currency named once on the total instead of on every row. The owner's real 9-item invoice:
      **625 characters (10 parts) → 401 (6 parts)**.
- [x] **A trim ladder, in the order the owner cut things himself.** It sheds one thing at a time
      and stops the moment the message fits, so a short invoice keeps everything: date → sender
      line → تفقيط → and only then the item list. What he KEPT is what the ladder protects: every
      item, the total, the balance. At the last level it still keeps as many items as the budget
      holds and closes with «و7 أصناف أخرى» rather than collapsing to a bare total — a reader who
      can check most of the invoice against what he received is better served than one handed a
      number. 12 items fit untouched; 20 items list 13 and name the rest.
- [x] **A single entry is left alone** — it was never near the limit — except that an overlong
      **note** is truncated with «…» rather than letting the phone decide where the message ends.
- [x] `useContactNotifier` builds **both** texts up front and picks by channel, because the
      channel is chosen after the message is built and the sheet can be reopened.
- ⚠️ **The limit:** 469 is HIS phone's threshold. Another phone may convert earlier; there is no
      way to ask Android what the setting is. If a different device turns out to convert at 4 or 5
      parts, lower the constant — everything else follows from it.

## Status — DONE (Phase 16: Arabic name, English digits, a count) ✅ (2026-09-07)
Three owner items from the same session. Frontend + Android resources only — no server change,
no migration. Tests 35/35, build clean. **Not yet device-tested.**

- [x] **The launcher says «دفتر البقالة».** `android/app/src/main/res/values/strings.xml`
      (`app_name` + `title_activity_main`), which is what `android:label` in the manifest already
      points at. `appName` in `capacitor.config.ts` was changed to match, but that value only
      SEEDS a new native project — it does not rename an existing one, so editing it alone would
      have changed nothing on the phone. The package id (`com.shopbookidris.app`) is untouched:
      it is the app's identity to Android and to Play, and changing it makes a different app.
- [x] **Numbers are Latin, wherever they are typed** (`src/lib/digits.ts`). An Arabic keyboard
      produces ٠١٢٣, and `Number('١٢٣')` is NaN — as it is to MySQL, to the spreadsheet and to
      the SMS gateway. `toLatinDigits` converts both the Arabic-Indic (U+0660–0669) and the
      Persian/Urdu (U+06F0–06F9) shapes; `numericInput` also takes ٫ and «,» as the decimal point
      and drops everything else as it is typed; `phoneInput` does the same for a number.
      Applied to the amount (CustomerDetail), the item price (Items), the exchange rates
      (Settings) and every phone field (Home, CustomerDetail, Login).
      ⚠️ **The money fields had to stop being `type="number"`.** A number input SANITISES what it
      cannot parse: «١٢٣» left the field empty, so there was nothing for the app to convert. They
      are `type="text"` with `inputmode="decimal"` now — same numeric keypad, but the characters
      actually arrive. Display was already Latin (`formatMinor` formats with `en-US`).
- [x] **The price list says how big it is** — «عدد الأصناف: 47» at the top of `Items.tsx`, and
      «النتائج: 3 من 47 صنف» while a search is running, so the number never quietly changes
      meaning under the same label. It counts ROWS, not stock: this is a price list, not
      inventory (nothing in the app knows how many of anything is on a shelf).

## Status — DONE (Phase 17: «إشعار حركة» — the single entry as a document) ✅ (2026-09-07)
The owner compared the two things he sends the same shop: the invoice built from the price list
reads as a document, and the **payment he then makes against it** read as a text message. A شريك
had only the bare four-line form at all. What makes the invoice formal is not the item lines — it
is the **head, the sections and the closing**, and a single entry can have all three without
pretending to be an invoice. Frontend only — no server change, no migration. Tests 45/45, build
clean. **Not yet device-tested.**

- [x] **A third layout, `notice` in `buildMessage`** (`src/lib/notify.ts`):
      ```
      🧾 إشعار حركة رقم 5
      📅 الاثنين 2026-09-07 — 02:47 م
      الشريك: إدريس أحمد          ← the SENDER, named by what he is to the reader
      ━━━━━━━━━━━━
      أخذت منك: 5,000 ريال يمني    ← ≈-in-riyals line follows when it isn't riyals
      ━━━━━━━━━━━━
      ملاحظة: كيس دقيق             ← the section is absent when there is no note
      ━━━━━━━━━━━━
      💰 الرصيد الحالي: 20,000 ريال يمني
      عشرون ألف ريال
      (لكم عندنا)
      ```
      It is **«إشعار حركة», not «فاتورة»** — an invoice is a demand for payment for goods, and
      between شركاء, or from a buyer to his shop, this is a confirmation of a movement. The wrong
      word at the top changes what the document IS. Balance block and wording are the invoice's
      own (`invoiceBalance`, `contactDirectionLabel`), so the two documents cannot drift apart.
- [x] **Which roles send one: `usesMovementNotice` (roles.ts) — صاحب متجر and شريك.** Both
      directions each: paying the shop AND taking goods on credit outside the invoice screen. The
      invoice message itself is UNTOUCHED — the owner likes it. **زبون is deliberately left out**
      until that side of the book is in use; he would rather shape its wording than guess at it.
- [x] **Its own number series** (`src/data/docNumber.ts`, which replaces `invoiceNumber.ts` and
      now holds BOTH series). «إشعار رقم 5» and «فاتورة رقم 47» count separately: they are
      different documents, and one shared counter would leave each series full of gaps — a gap in
      a numbered book looks like a missing page. Same survival mechanism as the invoice number:
      the next number is the higher of the `app_meta` counter and the highest one already written
      into an entry's note, so a reinstall (which wipes `app_meta` but not the entries, since
      those sync back) does not restart the series.
- [x] **The number is in the LEDGER, not only in the message** — `noticeNote()` writes
      «إشعار رقم 5: كيس دقيق» into the entry's note, exactly as an invoice does. That is what the
      counter reads back after a reinstall, and what the two sides point at when they ask which
      payment is meant. ⚠️ **Consequence, accepted by the owner:** those notes now show that
      prefix in the history, the PDF statement and the Excel export.
- [x] **Peeked for the message, consumed in `commit`** (Phase 13's rule) — backing out of the send
      sheet burns no number. Note that an entry recorded with notifications OFF still takes a
      number: it belongs to the document, not to the channel, which is what the invoice already
      does.
- [x] **SMS form of it too** (`compactNotice`), or we would have built something that arrives as
      an MMS. ~135–150 characters against the 469 budget; only an overlong note trims.

## Status — DONE (Phase 18: show-password + print on ANY printer) ✅ (2026-10-01)
Owner round of 2026-10-01 (the «مراقب البقالة» admin app was discussed and **deferred**).
Frontend + one native plugin — no server change, no migration, **no new permission**. Tests
42/42, `assembleDebug` clean. **Not yet device-tested — owner asked to test before merging.**

- [x] **Eye on the password field** (`Login.tsx`, Ionic's `IonInputPasswordToggle`), login and
      register alike. (This Ionic version has no `showLabel`/`hideLabel` props — don't add them.)
- [x] **Printing through Android's own print dialog** — `SystemPrintPlugin.java` (registered in
      `MainActivity`) + `src/lib/systemPrint.ts`. The app hands over a finished PDF; `PrintManager`
      shows the system dialog where the owner picks ANY printer the phone reaches (his HP LaserJet
      over WiFi via Mopria/HP's print service, «Save as PDF», …), copies and paper. A file per job
      in the cache dir, deleted in the adapter's `onFinish`. `print()` resolves when the dialog is
      SHOWN — whether paper came out is never reported to the app.
- [x] **Two printer kinds, chosen ONCE in Settings** (`src/lib/print.ts`, `PrintTarget =
      'thermal' | 'system'`, per-device `print_mode` in `app_meta`, NOT synced). Settings →
      «اختيار الطابعة» → «طابعة عادية (واي فاي)» / «طابعة حرارية (بلوتوث)» (the latter goes on to
      the paired-device list, and the device NAME is saved too for display), with «الطابعة الحالية:
      …» shown under the button. «تسجيل دين وطباعة» prints to that choice with no question;
      `readyPrintTarget()` runs BEFORE the entry is recorded, so a printer that is not set up stops
      the act instead of leaving a debt with no receipt. The Bluetooth ESC/POS path stays (a BT
      thermal printer usually does NOT appear in Android's dialog without its maker's app). No
      `print_mode` yet → a phone with a saved thermal printer keeps it, else the system dialog.
      The statement always prints via the system dialog (it is an A4 document).
- [x] **The receipt on A4 keeps its REAL size — 72mm wide**, top-centred (owner's call: he cuts it
      out with scissors; do not enlarge it). A long receipt continues onto further pages, cut on a
      fully white pixel row so no line of text is sliced (`sliceAtBlankRows`). Verified in Chromium:
      3 items → 1 page, 80 items → 2 pages, cut cleanly between rows.
- [x] **Statement can be printed too.** After choosing the period, CustomerDetail asks
      «إرسال عبر واتساب / طباعة» (Android only; web still downloads). `pdf.ts` split into
      `buildStatement` + `exportCustomerStatement` / `printCustomerStatement` — same document both ways.
- ⚠️ **Ionic overlay trap (cost a device-test round):** `useIonActionSheet` / `useIonAlert` keep
      ONE overlay per hook instance, and `present()` **silently returns** while the previous one is
      still animating out (`@ionic/react` `useController`: `if (overlayRef.current) return;`). So a
      sheet opened from another sheet's handler on the SAME hook never appears — the statement's
      «إرسال / طباعة» did exactly that and the export button did nothing. Use a SECOND hook
      instance (`presentDeliverySheet`), or defer like `useContactNotifier` does. Reproduced and the
      fix proven in Chromium with a throwaway harness.

### Phase 18 follow-up — a receipt you can read (2026-10-01)
Owner printed one on the HP: the store name, the column heads and the total (all bold) read fine,
everything else (regular weight, 20–24px) was too faint. **Not yet device-tested.**
- [x] **Every line of the receipt is bold** (`text()` in `src/lib/receipt.ts` always draws 700;
      the `bold` option is gone) and the small sizes went up (body 22→26, words/footer 20→24,
      total 28→32). A thermal head prints one bit per dot, where a thin stroke breaks up — bold is
      the weight that survives both printers. Line heights grew to match (`LINE_H` 38, `ROW_H` 42).
- [x] **Ordinary printer = 1.5× size, 108mm wide on A4** (`SYSTEM_SCALE = 1.5` in print.ts),
      drawn at that RESOLUTION (`renderReceipt(o, scale)` + `ctx.scale`, canvas sized with
      `Math.ceil`) so the letters stay sharp instead of being an enlarged 576-dot image. Owner
      tried 72mm (too small to read) and 2× / 144mm (too big) on paper and chose 1.5×. **Thermal
      stays exactly `PAPER_DOTS`** — never scaled.
- [x] **Item names shrink to fit, THEN wrap** (`fitName`): 26px down to `ITEM_MIN_SIZE` 21, a
      point at a time; only a name too long even at 21 gets a second line (between words). Owner's
      call: «بطاطس نعمان أبو 50» stays on one line in slightly smaller letters — wrapping it was
      rejected.

## Status — DONE (Phase 19: «تسجيل دين وطباعة» notifies first, prints the SMS) (2026-10-02)
Owner-reported: he recorded a 400-riyal invoice with «تسجيل دين وطباعة», it printed, and the shop
never heard of the debt — that path treated the paper as the notice, but he prints at HOME.
Agreed with the owner step by step (he asked to be consulted before every change). Frontend only.
Tests 44/44. **Not yet device-tested.**
- [x] **Both record buttons go through the same send sheet** (`save` in `src/pages/Invoice.tsx`):
      WhatsApp / SMS, entry written only when a channel is chosen (Phase 13's «no notice, no debt»
      now holds on the print path too). Cancel → nothing recorded, nothing printed.
- [x] **Then «طباعة الفاتورة؟» — «طباعة» / «لا»**, presented after the notifier resolves, so it
      waits in the app while WhatsApp/SMS is open and the owner finds it on coming back (no
      split-screen needed — owner asked, and it was not built). The printer check
      (`readyPrintTarget`) now runs at print time; a print failure is an alert that says the entry
      is recorded and the notice sent.
- [x] **The paper = the usual column receipt + the SMS's balance block.** A first build printed
      the SMS text itself (`buildPrintedInvoice`), from a misreading of two contradicting owner
      messages; he tested it and chose «old layout plus the balance». `printedBalanceLines` (notify.ts,
      = `compactBalance` with words) feeds `ReceiptOptions.balanceLines`, drawn under the total
      between dashed rules: «الرصيد: …» / words / «(لكم عندنا)». Balance is read back AFTER the commit
      (not projected). Test: the lines are word-for-word the end of the SMS.
      ⚠️ Lesson: when two owner instructions conflict, ASK which one — don't pick the later one.

## Status — LIVE (Phase 20: «مراقب البقالة» — the Watcher, slice 1) (2026-10-03)
The owner's own Android app over EVERY account (all grocers, whatever role their contacts
are). Built in small slices on purpose. **Slice 1 = admin login + list all accounts + activate /
suspend.** Server tests: 12 new (`admin.test.ts`) pass. **Deployed 2026-10-04** (PR #5 merged,
migration 005 applied, admin `.env` lines set, `pm2 restart`); owner logged in from the laptop
browser against the droplet and saw every account. **APK built + installed on the owner's phone
2026-10-04, working** (binoculars «ناظور» launcher icon, darker green so it isn't confused with
the shop app). ⚠️ **Note 9 black-input bug** (old WebView paints a FOCUSED transparent input as
a black box): fixed with solid opaque input CSS incl. `-webkit-text-fill-color`
(`watcher/src/theme/watcher.css`) + `windowSoftInputMode="adjustPan"`; also carries
`@capacitor/keyboard`. Apply the same if it ever shows in the shop app. These Watcher-only
follow-ups (keyboard, icon, input fix) were merged to master 2026-10-04 (PR #6).
⚠️ The laptop's local `daftar_db` was missing Phase 8+ columns — reset with `local-reset.sh` on
2026-10-04 (local test data erased). The droplet had a hand-made untracked
`server/public/delete-account.html` that blocked `git pull`; moved to `/root/delete-account.html.bak`.
- **`watcher/`** — a separate Ionic/React/Capacitor app (appId `com.shopbookidris.watcher`, so it
  installs beside the shopkeeper app), same green/white theme + Tajawal. **Online-only**: no
  SQLite, it holds no copy of anyone's book. Own `npm install`; `npm run dev` (proxies `/api` to
  the droplet; `WATCHER_API_TARGET=http://localhost:3002 npm run dev` for a local backend);
  APK: `npm run build && npx cap sync android`, then Android Studio on `watcher/android`.
- **Admin login = three locks**: phone + an ADMIN password (not the shop password) + a 6-digit
  **authenticator (TOTP) code**. All of it lives in `server/.env` (`ADMIN_PHONE`,
  `ADMIN_PASSWORD_HASH`, `ADMIN_TOTP_SECRET`, `ADMIN_JWT_SECRET`) — never in the DB, so an SQL
  injection elsewhere cannot mint an admin. Generate with `npx tsx scripts/admin-setup.ts`. Missing
  config → `/admin` answers 503. TOTP is hand-written (`server/src/admin/totp.ts`, RFC 6238,
  ±1 step drift, a used code is refused). 10 failed logins in 15 min → **everyone** locked out 15 min
  (behind nginx every request is 127.0.0.1, so per-IP would be global anyway).
- **Admin token** signed with `ADMIN_JWT_SECRET` (must differ from `JWT_SECRET`, ≥32 chars),
  `role:'admin'`, **12h**. A shopkeeper token can't open `/admin`; an admin token can't pass
  `requireAuth`. Both tested.
- **Every admin CHANGE needs a fresh authenticator code** (`requireAdminCode`, applied to
  `status` change, contact edit/delete, entry delete/reverse). The code rides in the request body
  (`code`) and is checked against `ADMIN_TOTP_SECRET` with the SAME single-use replay counter as
  login — one code, one thing (a code used to log in cannot authorise a change, and a code used for
  one change cannot authorise another). Wrong/reused → **403** (deliberately not 401, so the Watcher
  doesn't auto-logout on a mistyped code); 10 failures lock everyone out 15 min. The shared state
  lives in `server/src/admin/totpGate.ts`; the Watcher prompts for the code via `useAdminCode`
  (an `IonModal`, not an alert, so it can't collide with the confirm alert).
- ⚠️ `/admin/*` are the **only routes NOT filtered by user_id** — by design. Keep every new admin
  route behind `requireAdmin` (it is applied router-wide after `/login` in `routes/admin.ts`).
- **`suspended`** status (migration `005_suspended.sql`): login → 403 «هذا الحساب موقوف»;
  sync → 402 (requireSubscription refuses anything not `active`); `/customers` + `/transactions`
  → 403 (`requireNotSuspended`), since an old 30-day token still exists. Data is kept. Activating
  clears `subscription_expires_at`.
- Endpoints: `POST /admin/login`, `GET /admin/users` (with contact/transaction counts + last
  activity), `POST /admin/users/:id/status {active|suspended}`.
- **Next slices (owner's plan):** open an account → its contacts + entries; then edit/delete
  contacts and cancel entries (as reversing entries — the ledger stays append-only).

> ✅ **Deployed** (kept for the next server) — slice 1 deploy steps:
> 1. `cd /opt/daftar-albaqala && git pull`
> 2. `sudo mysql -u root -p daftar_db < server/db/migrations/005_suspended.sql`
> 3. `cd server && npx tsx scripts/admin-setup.ts` → append the 4 lines to `server/.env`, add the
>    key to the authenticator app
> 4. `pm2 restart daftar-api --update-env`

## Status — BUILT (Phase 21: Watcher slice 2 — open a book, correct it) (2026-10-20)
Server tests 87/87 (8 new in `admin.book.test.ts`), shop unit tests 43/43. **Not yet device-tested.**
- [x] **Watcher:** «فتح الدفتر» on each account → `Book.tsx` (contacts, balance per currency,
      entry count) → `Contact.tsx` (entries newest first, each with its full id). Per entry:
      **«حذف»** (delete outright) or **«عكس»** (opposite entry, same amount, note
      «إلغاء حركة سابقة (<first 8 of id>)»). Header: edit contact (name/phone/note/role) + delete.
- [x] **Entries can now be deleted — by the OWNER only, from the Watcher.** The shopkeeper's own
      book stays append-only. Migration `006_transaction_delete.sql` adds `transactions.deleted_at`
      and gives `server_updated_at` `ON UPDATE`, so a deletion moves forward in the delta cursor.
      A tombstone, not a DELETE: only a row that still exists can tell the phones to drop it.
- [x] **Tombstones go only to clients that ask** (`/sync/pull?tombstones=1`). An older shop app
      ignores `deleted_at`, so a fresh install of it would insert the deleted entry as LIVE. The
      new shop app asks and drops its copy (`removeServerTransaction`). ⚠️ **On an old app a
      deleted entry stays on the phone** — the owner's rule: delete by id for updated users,
      «عكس» for everyone else. Re-pushing a deleted id is acknowledged and does NOT resurrect it.
- [x] Admin contact edits stamp `updated_at = UTC_TIMESTAMP()` (else the phone's LWW discards
      them); app-layer phone uniqueness is enforced there too (409). Every admin book query
      matches the contact/entry against the account in the URL — a mismatched id is a 404.
- Deleted entries are left out of `GET /transactions`, the admin counts and every balance.

> ⚠️ **MIGRATION REQUIRED:** droplet `sudo mysql -u root -p daftar_db < server/db/migrations/006_transaction_delete.sql`
> (applied locally to `daftar_test` + `daftar_db` ✓). Then `git pull` + `pm2 restart daftar-api`.
> The shop app must be rebuilt (`npm run build && npx cap sync android`) for 1.4 to carry it.

> ▶ **RESUME HERE:** deploy + device-test Phase 21 (delete on Watcher → entry gone from an updated
> shop app after sync; «عكس» on an old one). Watcher APK build:
> `cd watcher && npm run build && npx cap sync android`, Android Studio on `watcher/android`,
> Gradle JDK = java-21-openjdk (JDK 25 is rejected). Then: device-test Phase 19 (record+print → send sheet → back → «طباعة الفاتورة؟» →
> paper = columns + balance), then the bold 1.5× receipt (HP + later thermal), then Phase 18 round 2 (owner confirmed the password eye and invoice
> printing on the HP; still to confirm: statement → «طباعة», and Settings → «اختيار الطابعة» with
> both kinds), then Phase 15 (send a long invoice by SMS and confirm the phone's
> counter says SMS, not MMS), Phase 16 (the Arabic launcher name, typing an amount on the
> Arabic keyboard, the أصناف count) and Phase 17 (a payment to صاحب متجر and an entry against a
> شريك, both channels, and that the number keeps counting), then Phase 11 (invoice review → تأكيد → record/print, the itemised
> message on a real phone, deleting a صنف, and groups incl. a second-device sync of one), then
> the Play Store items above (SMS permission first — it changes code), or
> Phase 7 (WhatsApp OTP). The owner build (`VITE_OWNER_BUILD=1`) is the other open thread: contact
> editing lives behind it, and account activation + granting access are meant to join it.
> The **printer is untested** — first real 80mm unit is the next verification.
>
> To test sync, the user's `subscription_status` must be `active` in the droplet `daftar_db`
> (`sudo mysql -u root -p -e "UPDATE daftar_db.users SET subscription_status='active';"`) or sync returns 402.
>
> **Live data note (2026-08-17):** the book holds Majed - Shop (`supplier`) and خوله (`partner`)
> plus a «تجربة» contact kept for testing; the two APK test numbers (735716727, 737383692) were
> soft-deleted by SQL on 2026-08-16, and «عبد الرحمن الناشري» was moved to 775589040 the same way.
> There is **no delete button in the app**; `softDeleteCustomer` exists in `src/data/customers.ts`
> but nothing calls it. Any hand-written SQL on `customers` MUST bump `updated_at=UTC_TIMESTAMP()`
> or the phone discards the pulled row as stale.


## Status — PLANNED (Phase 7: phone verification via WhatsApp OTP)
**Decided 2026-06-27 (owner):** verify the phone at registration so only the real owner of a
number can make an account — via **WhatsApp OTP, NOT SMS** (WhatsApp penetration in Yemen is far
higher; carrier SMS deliverability via global gateways is poor/pricey). **Deferred** until the
core app works — the subscription gate already neutralizes fake accounts (server refuses sync
until the owner manually activates, so an unverified account is inert).
- Pre-req: **prove WhatsApp OTP actually delivers to a real Yemeni number** before building, and
  pick a provider — WhatsApp Business API needs a verified Meta business + an approved
  *authentication* message template (via Meta Cloud API directly, or Twilio/360dialog).
- Shape (small): `users.phone_verified` flag + a `verification_codes` table (phone, code_hash,
  expires_at, attempts); `POST /auth/request-otp` + `POST /auth/verify-otp`; **rate-limit** the
  request endpoint hard (OTP endpoints get abused to burn credit / spam numbers).

## Conventions & constraints
- **Keep this file current.** After every phase or notable change, add/refresh its section here (re-scan the
  code if needed to get it right) — the owner asked for this explicitly. Memory notes are not a substitute.
- Work **only** in this repo. Do **NOT** touch the owner's other project `quran-fives-react`.
- The **owner runs all server commands** (SSH/MySQL/nginx/systemd) via the DigitalOcean web
  console; the assistant has no direct server access — always give exact, copy-pasteable commands,
  one logical step at a time, and explain new concepts simply.
- **Secrets** live only in `server/.env` on the server (git-ignored). Never commit real passwords.
- **Every** database query MUST filter by `user_id`.
- Build in **vertical slices**: each step is verified working on the real server before moving on.

## Status — BUILT (Phase 22: Google Cloud live + device prefs sync) (2026-10-25)
- **Google Cloud project created** (owner's Gmail, External, published, scope `drive.appdata`,
  branding → GitHub Pages privacy URL). Web client ID in `.env.production`; Android client =
  `com.shopbookidris.app`, **three** Android clients (2026-10-25): `daftar-android-debug` (laptop
  `~/.android/debug.keystore`), `daftar-android-release` (upload key `~/keys/Shopbook/Shopbook.jks`)
  and `daftar-android-play` (Play App Signing key — Play Console → سلامة التطبيق → توقيع التطبيق).
  Phones installed from Play carry Google's key, not ours — without the Play client, sign-in fails
  there. Drive backup verified on the phone (debug build).
- **Accent colour, display size, fingerprint lock and the updates notebook now sync with the
  account** (`src/lib/prefKeys.ts`, `src/data/devicePrefs.ts`): still read from localStorage
  (pre-paint), mirrored into `app_meta` under keys `ui_accent`/`ui_scale`/`biometric`/
  `updates_notebook` and carried by the settings sync. Unsynced local values are seeded at the
  epoch so they never beat a real edit elsewhere; the notebook seeds only into the owner's
  account. Notebook = whole-value last-write-wins (no per-note merge).
- ⚠️ **MIGRATION 009 REQUIRED** before deploying (`user_settings.value` → MEDIUMTEXT):
  `sudo mysql -u root -p daftar_db < server/db/migrations/009_long_settings.sql`, then
  `git pull` + `pm2 restart daftar-api`, THEN ship the APK (an old server refuses the new keys).
  Applied locally to `daftar_test` ✓. Server tests 103/103, frontend 58/58.

## Status — BUILT (Phase 23: two apps from one codebase — «دفتر المقاول») (2026-10-26)
Branch `two-builds`. Not yet device-tested, server change not yet deployed.
- **Flavors.** `src/flavors/` holds what differs per app: name, tagline, contact roles + their
  wording, default role, which roles get a price list (`catalogRoles`) and «إشعار حركة»
  (`noticeRoles`). Picked at BUILD time by `VITE_FLAVOR` (unset = grocery). Everything else is
  shared. Android: `productFlavors` `grocery` (`com.shopbookidris.app`, unchanged) and
  `contractor` (`com.shopbookidris.contractor`, own versionCode); name override in
  `android/app/src/contractor/res/values/strings.xml`. Android Studio now shows variants
  (`groceryRelease` / `contractorRelease`) — pick one in Build Variants.
- **Build:** `npm run android:grocery` / `npm run android:contractor` (web bundle + `cap sync` +
  move into that app's own `src/<flavor>/assets`), then assemble any variant. Browser dev:
  `npm run dev:contractor`.
- **Contractor roles:** `worker` عامل, `client` جهة (the institution paying the contractor),
  `broker` وسيط, `materials` محل مواد (price list + invoices). Role codes are unique per app —
  that is what keeps one account's two books apart: `listCustomers` (and the Excel export)
  show only this build's roles; the rest stay in SQLite and keep syncing. Every build KNOWS
  all roles (`roleDef`), so the other app's contacts are never rewritten.
- ⚠️ **Deploy the server first** (`server/src/domain.ts` VALID_ROLES gained the 4 codes; no
  migration — `role` is VARCHAR). An old server rewrites unknown roles to `customer`, which
  would move contractor contacts into the grocery book. Old grocery APKs (≤1.9) do the same
  locally if one account is used in both apps.
- **Opening scene (contractor):** `public/splash/loader.html` — a wheel loader (شيول, safety
  orange `#FF6F00` on `#2B2B2B`) scoops sand, turns, dumps it into a truck; pure CSS, 6 s. ONE
  file, two players: Android's `NativeSplash` loads it into its own WebView when
  `R.bool.scene_splash` is true (contractor `res/values/flavor.xml`), the browser's
  `SplashIntro` shows it in an iframe (`FLAVOR.scene`). Launch window + Android 12 splash use
  `@color/splashBackground` (green / dark grey per flavor); `vite.config.ts` swaps index.html's
  green boot placeholder and name for the contractor build. Every «دفتر البقالة» in the UI now
  reads `FLAVOR.appName`.
- **Colour (contractor):** fixed accent `loader` — orange `#FF6F00` (dark text on it, 7:1),
  charcoal header/status bar `#2B2B2B` (`variables.css`, `appearance.tsx`). `FLAVOR.accents`
  decides what a build offers; one entry hides Settings' «لون التطبيق». Android `colorPrimary*`
  overridden in `src/contractor/res/values/colors.xml`; `capacitor.config.ts` picks the WebView
  background from `VITE_FLAVOR` (so `android:contractor` runs `cap sync` with it set).
- **Fixed in passing:** the web intro never closed under `npm run dev` (React StrictMode ran
  its effect twice; the second run skipped the timers). Dev only — APKs were unaffected.
- **Round 2 (2026-10-26, device-tested on the Note 9):**
  - **Two books, kept apart everywhere:** phone uniqueness, invoice/notice numbers
    (`docNumber.ts`), the Drive backup file (`FLAVOR.driveBackupFile`) and the store/owner
    name (`FLAVOR.nameKeys` → `contractor_store_name` / `contractor_owner_name`, on the server
    allowlist too — **deploy the server before the app**). Display size, fingerprint lock and
    rates stay shared on purpose.
  - **Contractor wording:** contact-facing labels + `balanceSentence` per role
    («المقاول مدين لك بـ … من أجرك»), the same in WhatsApp, SMS and the printed receipt.
  - **Icon:** front-view loader, bucket raised with sand (contractor `res/`).
  - **Speed:** a contact's history, the price list and the invoice draw 50 rows at a time
    (`IonInfiniteScroll`); invoice rows are memoised. Cause was rendering — 422 rows on one
    contact — not memory or the DB.
  - **Sync:** after `online`, retries at 3/8/20 s (Android reports online before DNS works).
  - **Watcher:** knows the contractor roles; each account's book has a tab per app; export
    is per tab.
  - **Google:** Android OAuth client `daftar-contractor-debug` created (debug SHA-1). Release +
    Play clients still needed before publishing.
  - ⚠️ Lesson: a new package id needs its OWN Google OAuth client, and anything keyed by the
    Google project (Drive appDataFolder) or the account (synced settings) is shared between
    the apps unless given its own key.
- **Each app's web screens in its own Android folder (2026-10-26):** `npm run android:<flavor>`
  now ends with `scripts/flavor-assets.sh`, which moves what `cap sync` put in the shared
  `src/main/assets` into `src/<flavor>/assets` with a `flavor.txt` label. `app/build.gradle`
  refuses a variant whose folder is missing or mislabelled, or while a stray copy sits in
  `main/assets`. WHY: a contractorDebug run from Android Studio after a grocery sync installed
  «دفتر المقاول» with the grocery screens inside. Now both variants can be built in one go.
  Sync each app once (`npm run android:grocery` + `npm run android:contractor`), then build any
  variant from Android Studio.
- **Activation per app (2026-10-26, migration 010):** one login (phone + password) works in
  both apps, but each app is activated on its own. Every request carries `X-App` (`FLAVOR.id`,
  `src/lib/api.ts`); `requireSubscription` reads `subscription_status` for grocery (or no
  header — older builds) and `users.contractor_status` for contractor. `suspended` still blocks
  the whole account in both. Watcher: «تفعيل المقاول» per account
  (`POST /admin/users/:id/status {app:'contractor', status:'active'|'none'}`).
  ⚠️ After deploying, every account — the owner's too — starts NOT activated for the contractor
  app until switched on in the Watcher.
- **Auto-sync heartbeat:** the `online` event never fired after airplane mode on the Note 9;
  while the last run was `offline`/`error`, AutoSync retries every 15 s with the app visible.
- **Still to do for the contractor app:** release + Play Google OAuth clients, signing/versioning
  for release, a Play listing, and the owner's review of the role wording in `src/flavors/contractor.ts`.

## Status — BUILT (Phase 24: Settings reorganised) (2026-11-01)
Frontend only, no migration. Checked in Electron at phone width; **not yet device-tested**.
- **Order:** activation notice (inactive accounts only, moved from the bottom) → «الحساب» →
  «المظهر والأمان» → rates (fields unchanged; an API is not planned, none carries Sana'a rates)
  → «المزامنة» (server sync only) → «النسخ الاحتياطي» (Excel + Drive + request-a-copy;
  `BackupSection` takes the Excel row as a child — split 2026-11-03) →
  «الطباعة» → «حول التطبيق» → «حذف الحساب».
- **No «حفظ» button.** Names and rates save 1s after typing stops and on leaving the screen.
  Only what changed is written: `saveRates` stamps `rates_updated_at`, so saving untouched rates
  would hide that they are stale.
- **`language` and `default_role` settings removed.** New-contact «الصفة» starts empty and «حفظ»
  stays disabled until it is chosen, because a shopkeeper cannot change a role afterwards.
  `FLAVOR.defaultRole` / `DEFAULT_ROLE` remain only as the fallback for an unknown stored role.

## Status — BUILT (Phase 25: Drive backup safety, from the «خماسيات» spec) (2026-11-03)
Branch `settings-split-sync`. Frontend only. Tests 71/71. **Not yet device-tested.**
- **Settings split:** «المزامنة» (server sync) and «النسخ الاحتياطي» (Excel + Drive + request a copy).
  Drive rows show only when `users.drive_backup=1` AND the build has `VITE_GOOGLE_WEB_CLIENT_ID`
  — `npm run dev` has no ID, so Drive is **always hidden in the browser dev loop** (cost a long hunt).
- **Summary read from the file** (`src/data/backupSummary.ts`, pure, tested): «في Drive: 12 جهة، 340 حركة …».
- **An empty phone never overwrites a backup:** the daily backup skips it (`isLocalBookEmpty`);
  «نسخ الآن» asks first (استعادة / استبدالها).
- **Sign-out unlinks Google** (`forgetDriveBackup`, 3 s cap) and clears the cached Drive flag.
- **Restore offered once per account** when the book is empty and Drive holds one (silent token only).

> 🧹 **Droplet tidy-up 2026-11-03:** MySQL `performance_schema=OFF`
> (`/etc/mysql/mysql.conf.d/zz-lowmem.cnf`) — swap 977→578 MB. Disk 13→9.8 GB used (journal
> vacuumed to 200 MB, npm cache cleared, `/opt/daftar-api` deleted). Measured: ~790 bytes per
> transaction row on the server. Docker runs the owner's Amnezia VPN — keep it.
> Ghost restarted weekly by cron (`/etc/cron.d/ghost-restart`, Fri 00:00 UTC) — its Node heap creeps
> up (~200 MB after 5 weeks); a restart freed ~80 MB RAM + ~230 MB swap.

## Status — BUILT (Phase 26: Watcher — delete an account, rename a store) (2026-11-05)
Server tests 115/115 (5 new, `admin.account.test.ts`). No migration. **Not deployed, not device-tested.**
- `DELETE /admin/users/:id {code, confirm_phone}` — the same hard delete as the shop app's own
  «حذف الحساب», now one helper `server/src/account/erase.ts` (`eraseAccount`) used by both. The
  phone number must be typed back (Watcher + server check it), plus a fresh authenticator code.
- `POST /admin/users/:id/store-name {code, store_name, app?}` — writes the SYNCED setting
  (`store_name` / `contractor_store_name`) with `updated_at = UTC_TIMESTAMP()` so it wins the
  phone's LWW; the grocery name is mirrored into `users.store_name`. `GET /admin/users` now lists
  the synced names. Watcher: «تغيير الاسم» (asks which book if both are used) + «حذف الحساب».
- Owner's queue after this (2026-11-05): sync on/off switch (free = phone + Drive), import a
  user's book file into the Watcher, launcher name «Shopbook | فليكتب».

## Status — BUILT (Phase 27: server sync on/off — free = phone + Drive) (2026-11-05)
Server 116/116, app 71/71. No migration. **Not deployed, not device-tested.**
- **Recording is never blocked any more.** The `isAccountActive` gate is gone from Home, CustomerDetail,
  Invoice and Items. `subscription_status` now means **server sync on/off**, nothing else.
  Settings shows a calm note (`INACTIVE_MESSAGE`, no price wording) instead of a wall.
- **Free accounts don't ping the server after every entry:** `runSync()` skips the network for an hour
  after a 402 (`sync_last_refused_at`); app open, the manual button and the Home retry pass `force`.
  `needsAttention` ignores `subscription`, so no warning triangle for a free account.
- **Drive is on for every account without sync** (`GET /me` → `drive_backup = flag OR not active`).
  The user still has to tap «نسخ الآن» once to link Google; the daily backup runs after that.
- **Watcher:** «تفعيل المزامنة» (→ active) / «إيقاف المزامنة» (→ `none`, new SETTABLE value; app keeps
  working) / «إيقاف» (suspended, locked out — unchanged). Badge for `none` reads «بدون مزامنة».
- ⚠️ Play build ≤2 still blocks recording for unsynced accounts until users update.

## Status — REMOVED (Phase 28: a user's book as a file → the Watcher) (built + removed 2026-11-05)
> ⚠️ **Removed the same day** (branch `remove-book-file`): a file copy can only be read, never
> corrected. Replaced by **support sync** — the owner switches «تفعيل المزامنة» on for that user,
> fixes the book in the Watcher, then «إيقاف المزامنة». Nothing below exists any more.
Frontend only (shop app + Watcher), no server change. **Not device-tested.**
- Shop app: «إرسال دفتري للدعم» in «النسخ الاحتياطي» — `bookFileForSupport()` (driveBackup.ts) builds the
  SAME JSON as the Drive backup and sends it with `shareFileViaWhatsApp` (`daftar-<date>.json`).
  For a free account (no server sync) this is the only way the owner can see its book.
- Watcher: file icon in the Accounts header → `/file` (`pages/BookFile.tsx`, `lib/bookFile.ts`):
  pick the file, see contacts + balances (minor units ÷100), tap one for its entries; a tab per book.
  **Read-only, on purpose** — corrections are made on the user's phone; the file never reaches the server.

## Status — BUILT (Phase 29: grocery app renamed) (2026-11-05)
- Inside the app + Play listing: **«Shopbook | فليكتب»** (`FLAVOR.appName`, `index.html` title,
  `capacitor.config.ts`). Launcher/home-screen label: **«فليكتب»** (`main/res/values/strings.xml`,
  `apple-mobile-web-app-title`). `vite.config.ts` swaps both forms for «دفتر المقاول» in the contractor build.
  Package id and `driveBackupFile` untouched (identity + existing backups).
- **Fixed 2026-11-05:** `GET /me` now chooses the sync switch by `X-App` (`appOf`), so a contractor book
  without sync gets Drive even when the grocery book syncs. Watcher delete dialog hint now reads
  «اكتب الرقم هنا» — the old placeholder showed the number itself and looked already filled in.

## Status — BUILT (Phase 30: Home's round button = sync OR Drive) (2026-11-05)
- `src/lib/useDriveBackup.tsx` — Drive save/restore + the empty-phone guard in ONE hook, used by Settings'
  `BackupSection` and Home. Google step cancelled / no account → «أضف حساب جوجل لحفظ بياناتك وحساباتك».
- Home's round button: label always «تحديث» (2026-11-05: «نسخ احتياطي» overflowed the circle). It runs
  sync or Drive with no toggle. The ACTION is decided by the server at tap time: `runSync({force})`; a 402 (or an
  `error` on an account already known to be free) → Drive backup. `offline` stays the offline message.
## Status — BUILT (Phase 31: Watcher sets a shopkeeper's password) (2026-11-05)
- `POST /admin/users/:id/password {code, password}` — 6–128 chars, bcrypt cost 10. Length is checked
  BEFORE `requireAdminCode`, so a short password never spends the single-use code. The phone stays signed
  in (the JWT isn't tied to the password). Watcher: «كلمة المرور» per account → `confirm-input` dialog
  (shares the delete dialog's box style, green title + ring). Server tests 119/119.

## Status — BUILT + DEPLOYED (Phase 32: POS section, inside this app) (2026-11-08)
A bakery client's idea: sell by scanning printed barcodes. Built as a **section of this app**
(not a flavor — no new Play listing / OAuth), PRs #37–#40, all merged; server migrations 011 + 012
applied on the droplet; owner verified rows reach the server.
- **Who sees it:** `posAccess` = `POS_ENABLED` (build switch: `npm run dev` or **`VITE_POS=1`** — a
  normal `npm run android:grocery` build has NO POS) AND (owner phone OR `users.pos_enabled`, set
  per account in the Watcher). Bottom bar (icons only): الديون / نقطة البيع (card icon); POS tabs
  اليوم / بيع / السجل / المنتجات. Code in `src/features/pos/`; icons in ONE registry (`icons.ts`)
  + `IconButton`, every icon-only control labelled.
- **Data (local, add-only):** `pos_products`, `pos_baked`, `pos_sales`, `pos_day_lock` (local
  migrations 6–10). Money INTEGER minor units; `day` = LOCAL calendar day text. A sale keeps the
  price it was made at. Corrections are opposite rows (qty −1), never edits.
- **Barcodes:** EAN-13, prefix **2** (in-store range, can't clash with a factory code), real check
  digit, issued once per product and NEVER changed (printed labels depend on it); unique per user.
  Labels: browser print, or a **PDF** (Android print dialog / share to WhatsApp). Scan = Google's
  code scanner (ML Kit) — **no CAMERA permission**. Continuous scan, tap-to-sell, checkout beep.
- **Day flow:** «المخزون اليومي» (baked via +/−, hides products with nothing today) → ✓ submit =
  quantities locked (selling continues; baked can never go below sold; «تعديل» reopens, counted
  and shown in السجل). One-year retention prompt (keep / delete older), never automatic.
- **Sync:** its OWN endpoint `/pos-sync` (`server/src/routes/posSync.ts`), apart from `/sync`:
  auth + active server sync + `users.pos_enabled`; products & day locks LWW, baked/sales add-only,
  per-row acks, tenant isolation, keyset pull on the server clock. Phone: `posSync.ts` +
  `PosAutoSync` (open, online, ~3 s after a change). The round button on «اليوم» = server sync,
  else Google Drive backup (the Drive file includes the POS tables). Account switch WIPES POS rows.
- **Non-daily stock (2026-11-10, branch `pos-erase-today`):** `pos_products.daily` (local migration 11,
  server migration **013**, default 1). A `daily=0` product (vinegar, honey, ghee) keeps a running stock
  across days: stock = all `pos_baked` − all `pos_sales`; shown always on «اليوم» under «المخزون الدائم»;
  the day lock, submit totals and «مسح قائمة اليوم» ignore it; `addBaked` refuses stock below sold over
  all days. Toggle «يُخبز كل يوم» on the product form; the flag syncs (LWW) and rides the export/import.
  ⚠️ **MIGRATION 013 REQUIRED** (root): local `daftar_test` + `daftar_db`, then the droplet, BEFORE the app.
  Not device-tested. Still open from the updates notebook: cashier/admin/adder roles + notes; sync consent.
- **POS staff — slice 1, SERVER only (2026-11-10, branch `pos-staff`, migration 014):** `pos_staff`
  (owner_id, name, phone, role admin|cashier|adder, bcrypt hash, token_version, disabled_at). Owner-only
  `/pos-staff` (GET/POST/PATCH; no DELETE — disable instead). Staff login `POST /auth/staff/login` → token
  `{typ:'staff', sub:staffId, tv}`; **`requireAuth` refuses any token with a `typ`**, so a staff token opens
  ONLY `/pos-sync` (via `requirePosActor`, which sets `req.userId` = the OWNER and re-checks the staff row,
  `token_version`, disabled and owner-suspended on every request). Write rights per table in ONE place,
  `server/src/pos/staffRoles.ts` (cashier = sales; adder = baked; admin = all); refused rows come back
  `forbidden`. Pull is open to every role (the app hides what a role should not see). Role/password/disable
  change bumps `token_version` → signed out at once. Phone is unique across owners AND staff. Staff login
  throttled per phone (10 fails / 15 min, `auth/loginThrottle.ts`). **Fixed in passing:** `eraseAccount`
  never deleted the POS tables (FK would have failed the delete). Next: slice 2 (app: staff login + screens
  by role + owner's staff screen), slice 3 (notes).
- **POS staff — slice 2: developer switch + permissions + app (2026-11-10, branch `pos-staff-permissions`,
  migration 015):** `users.pos_staff_enabled` (Watcher «حسابات الموظفين», under «نقطة البيع» in «المزيد»;
  default OFF → `/pos-staff`, staff login and every staff token of that shop answer 403; staff are kept).
  `pos_staff.permissions` = JSON list from ONE registry, `server/src/pos/permissions.ts` (mirrored for the UI
  in `src/features/pos/permissions.ts`): sell, add_stock, see_stock, see_reports, manage_products,
  submit_day, manage_staff. Role = preset only. Server enforces the four write permissions + manage_staff;
  **see_stock / see_reports are UI-only** (pull returns all POS data to every member). Permissions are read
  per request (change applies at once, no sign-out); password/disable bump `token_version`. A member with
  manage_staff can grant only what they hold, can't edit themselves or anyone holding more.
  `GET /auth/staff/me` refreshes permissions on launch (401/403 → signed out). App: «دخول موظف» on Login
  (POS builds only); a staff session has no ledger (every ledger route → their first POS tab, AutoSync
  off), tabs from `posTabsFor()` (router uses the same list), «حسابي» page (`/pos/account`) with logout;
  owner/manager «الموظفون» page (`/pos/staff`, online only). Local store for staff keyed `staff:<id>`.
- **Staff sign-out guard (2026-11-10):** «حسابي» → «تسجيل الخروج» syncs first and REFUSES while any POS row
  is unsynced (`countUnsyncedPos`) — the next sign-in wipes the local store.
- **Notes + sync consent (2026-11-10, branch `notes-and-sync-consent`, migration 016):**
  - **Sync consent:** Watcher «تفعيل المزامنة» now only ASKS (`users.sync_consent` → `pending` unless already
    `approved`). `requireSubscription` also requires `sync_consent='approved'` (else 402, so the app behaves
    as a free account). The shopkeeper answers in the app (`SyncConsentPrompt` at launch: موافق / رفض /
    لاحقاً; Settings «المزامنة» row to answer later or WITHDRAW) → `POST /account/sync-consent`
    (owner token only). Accounts already syncing were backfilled `approved`. Watcher badges:
    «بانتظار موافقته» / «رفض المزامنة». Test helper `seedUser` makes active users `approved`.
  - **POS notes:** Watcher switch «الملاحظات» (`users.pos_notes_enabled`, under «نقطة البيع») + permission
    `notes` (in the cashier and adder presets). `pos_notes` (server + local migration 12): add-only, text never
    edited, only the OWNER tombstones; the AUTHOR is set by the server from the token. Travels in `/pos-sync`
    (cursor now `p2`, `p1` still read; notes cursor frozen for an actor without notes so a later grant
    still receives old notes). Tab `/pos/notes` (`NotesPage`). In the Drive backup and the account wipe.
- **Watcher:** per-account «مفعّل / موقوف» button (allow/block use of the app); everything else
  (مزامنة الخادم, نقطة البيع, Drive, المقاول, name, password, delete) in the «المزيد» sheet; all
  Watcher text bold. Server tests 133/133, app tests 110/110.
- **Test copy:** `android/app/build.gradle` has a `postest` build type (installs beside the real
  app). Trial copy for the client = the debug APK built with `VITE_POS=1`; he registers, owner
  switches on «نقطة البيع» + «مزامنة الخادم» in the Watcher, then sends him the product list with
  the copy/import icons (codes + prices + today's baked travel; sales history is deliberately not sent).
- ⚠️ **Before any Play release:** rebuild with `npm run android:grocery` (no `VITE_POS`), or the
  POS-enabled bundle ships. Known gaps: the labels/report PDFs are bitmaps (Arabic shaping); Drive
  file grows with sales history; «تعديل» (reopen a submitted day) kept — owner once said "delete the
  button, no need" but never confirmed which; don't remove it without a clear yes.

## Status — BUILT (Phase 33: debt limit + automatic SMS reminders) (2026-11-10)
Branch `debt-limit-reminders`. App tests 134/134; server migration **017** + `sync.limits.test.ts`.
**Not deployed, not device-tested.**
- **Debt limit per contact** (`customers.debt_limit`, riyal minor units locally / DECIMAL on the
  server; local migration 13). Set from the contact screen (speedometer icon → «حد الدين والتذكير»),
  open to the shopkeeper (unlike contact edit). `src/data/debtLimit.ts` checks the balance AFTER
  the entry in riyals (foreign at today's rate; no rate = not counted): ≥80% → warning «متابعة»;
  over → refused unless «السماح هذه المرة». Only entries that RAISE the debt are checked.
  `useLimitGuard` runs before the notifier in CustomerDetail and Invoice.
- **Automatic SMS reminders** — `reminder_days` (3/7/14/30) + `reminder_consent` per contact. No
  consent = no reminder (the form refuses an interval without the tick). Fields sync with the
  contact; an OLDER app's push (no fields) keeps the stored values on the server.
- ⚠️ **Sending exists ONLY in the `direct` build type** (`./gradlew assembleGroceryDirect`,
  installed by hand, NEVER to Play): `android/app/src/direct/` holds the `SEND_SMS` manifest,
  `AutoSmsPlugin.java` and `ReminderWorker.java` (WorkManager, every 3 h, 09–21 only, ≤20 per run,
  from the owner's SIM). MainActivity registers the plugin by class name, so main compiles without
  it. `app/build.gradle` FAILS any non-direct variant whose merged manifest has SEND_SMS.
  JS: `src/data/reminders.ts` writes the outbox (who, interval, finished text with today's
  balance) after every entry / limit edit / sync / app start / wipe (`kickReminders`); the native
  side keeps `since`/`last` per contact (first reminder one interval after entering the outbox;
  paying up resets it; switching on resets waiting intervals — no burst). Settings
  «التذكير التلقائي» (`AutoReminderSection`) shows a disclosure BEFORE Android's permission dialog.
  Text: «تذكير من <المتجر>: / رصيدك المستحق: … / نرجو التكرم بالسداد… / رسالة آلية من تطبيق فليكتب
  دون تدخل من أحد.» (2 SMS parts).
- Direct build = debug-signed, same package id as the grocery app (replaces a debug install;
  cannot update over a Play install).
- ⚠️ **MIGRATION 017 REQUIRED** (root): local `daftar_test` + `daftar_db`, then droplet, then
  `git pull` + `pm2 restart daftar-api`.

## Status — BUILT (Phase 34: the owner's report per cashier) (2026-11-10)
Branch `staff-report` (on top of `debt-limit-reminders`). Server migration **018** +
`staffReport.test.ts`. **Not deployed, not device-tested.**
- `pos_sales.staff_id` — the seller, stamped by the SERVER from the token on `/pos-sync/push`
  (NULL = owner, or a sale older than 018 — those appear in no report).
- `pos_staff_sessions` — a row per staff sign-in (`/auth/staff/login`); `POST /auth/staff/logout`
  closes the latest open one. The app calls it from «حسابي» → خروج (best effort; the logout guard
  already requires being online). No sign-out = «لم يخرج».
- `GET /pos-staff/:id/report?from&to` — **shop owner only, and only when the developer switched
  `users.pos_report_enabled` on** (Watcher «تقرير الموظفين (لصاحب المتجر)», under «حسابات الموظفين»);
  any staff token → 403, even admin/manager. `GET /pos-staff` returns `report_enabled` for the icon.
  One builder, `server/src/pos/staffReport.ts`. Sessions with ±1 day margin (the app sorts them into
  LOCAL days); sales grouped by `day`.
- **The developer always sees it:** `GET /admin/users/:id/staff` + `/admin/users/:id/staff/:sid/report`;
  Watcher «المزيد» → «عرض تقارير الموظفين» → `watcher/src/pages/StaffReports.tsx`.
  Switch: `POST /admin/users/:id/pos-report {enabled, code}`.
- App: «الموظفون» → chart icon per member (owner, switch on) → `/pos/staff/:id/report`
  (`StaffReportPage`): اليوم / أمس / 7 أيام / هذا الشهر; per day: دخول/خروج times, pieces sold, amount.
- ⚠️ **MIGRATION 018 REQUIRED** after 017 (root): local `daftar_test` + `daftar_db`, then droplet.

## Status — BUILT (Phase 35: the owner's test-notes round) (2026-11-10)
Branch `test-notes-round`. Server migration **019**; server 183/183, app 134/134. Local migration 14.
Discussed 3 at a time, each confirmed by the owner (memory: «Confirmed plans to build»).
- **Permanent stock at 0** is hidden from «المخزون الدائم»; the «+» picker offers it again.
- **Cashier with nothing to sell:** «لا توجد كميات للبيع. تواصل مع مُدخل الكميات أو المدير.»
- **Staff phone already in the book** (customer / partner / shop owner, last 9 digits,
  `findContactByPhone`): a WARNING with «متابعة / إلغاء» — not a block.
- **Refresh:** `src/features/pos/PosRefresh.tsx` — header icon (بيع / المنتجات / الملاحظات) +
  pull-down on all four POS screens: `refreshAccess()` (auth.tsx, re-reads /me or /auth/staff/me →
  staff permissions + tabs apply at once) + `runPosSync()` + redraw.
- **Sync after each sale: instant**, background (`requestPosSync`: runs now, or one queued run if
  a sync is in flight). The 3 s debounce is gone.
- **Staff login lock:** 4 wrong passwords in a row → 423, refused even with the right password,
  until the owner sets a new one (`pos_staff.failed_logins` / `locked_at`; a right password resets
  the count). Login: «تم قفل الحساب بسبب محاولات دخول خاطئة متكررة. تواصل مع صاحب المتجر.»;
  «الموظفون» shows «مقفل».
- **Notes: edit / delete / share.** Author or owner edits and deletes (server: `forbidden` for anyone
  else); edit = LWW on `pos_notes.edited_at`; «(معدّلة)»; share = system share sheet.
- **Developer sees all notes:** `GET /admin/users/:id/notes`, Watcher «المزيد» → «عرض الملاحظات»
  (`watcher/src/pages/ShopNotes.tsx`).
- **Sync approval asked at once, for every user (both apps):** `refreshAccess` runs on app resume
  and every minute, so `SyncConsentPrompt` appears as soon as the Watcher asks. Switching sync OFF
  (once neither app syncs) resets `sync_consent` to `none`, so the next switch-on asks again.
- ⚠️ **MIGRATION 019 REQUIRED** (root): local `daftar_test` ✓ + `daftar_db`, then droplet.
- Still open: «تذكير فليكتب» as a separate app (decided, not built — then remove the `direct`
  build from فليكتب); debt-limit failure to test on the device; re-test PDF tests 26–36.

- **Fix (2026-11-10, branch `limit-direction-fix`): the debt limit was silent for صاحب متجر.** Its
  «تسجيل دين» is stored as a `payment` (balance goes DOWN), and the check only measured "balance up".
  `checkDebtLimit` now measures in the direction the entry pushes (`sign = debt ? +1 : −1`); tested.

## Status — BUILT (Phase 36: round-2 fixes + requests) (2026-11-10)
Branch `round2-fixes`. Server migration **020** (`020_manager_pin_chat.sql`). App tests 136/136.
- **Fix — sync request not asked (test 19):** an old "yes" carried over, so switching sync on for
  an account that once approved never asked. Now off → on ALWAYS sets `pending`, except while the
  account's OTHER app still syncs on that yes (`consentOnChange(self, other)` in routes/admin.ts).
- **Fix — staff add after the warning (test 9):** a number already used by one of this shop's staff
  is reported before the book warning, and every save refusal is shown in a message box (it used to
  be a line at the foot of the form).
- **«نفد» → icon** `ICONS.empty` (empty tray, red, labelled «نفد»).
- **«اليوم» big number = what is LEFT** (drops with each sale); the line under it is «مباع N».
- **«الموظفون»:** refresh icon + pull-down.
- **«رمز المدير»:** owner sets **6 digits** (refused: all one digit, a run like 123456/654321, the tail of his own phone) — follow-up branch `manager-pin-6`; **3 wrong tries lock «تراجع» on that phone for 5 min** (localStorage). Owner sets in «الموظفون» (`PUT /pos-staff/manager-pin`); stored as
  `users.pos_manager_pin` = `s1:salt:sha256(salt+pin)` (`server/src/pos/managerPin.ts`), handed to
  staff phones in staff login / `/auth/staff/me`; «تراجع» on «بيع» by STAFF asks for it and checks it
  OFFLINE (`src/features/pos/managerPin.ts`, WebCrypto). Not set → staff cannot undo. Owner not asked.
  UI-level gate only (the opposite sale row is still in every report).
- **Chat owner ↔ each staff member** (`/pos-chat`, `server/src/routes/posChat.ts`; table
  `pos_messages`): text only, online, private (a member sees only `me`, the owner all of his; scoped by
  owner_id). Tab «المحادثة» (`/pos/chat`, `ChatPage.tsx`): owner = list with unread counts → a thread;
  member = their thread. Open thread re-read every 4 s and marked read; tab badge from
  `/pos-chat/unread` every 20 s (`chat.ts`). No push notifications (owner's choice).
- **Watcher:** feature icons per account card (`watcher/src/components/FeatureIcons.tsx`,
  `accountFeatures()`): sync / Drive / POS / staff / notes / report / contractor; green on, grey
  off (dashed), amber waiting, red refused; tap = legend in words.
- ⚠️ **MIGRATION 020 REQUIRED** (root): local `daftar_test` + `daftar_db`, then droplet.

## Status — BUILT (Phase 37: sync starts with a request) (2026-11-10)
Branch `sync-request-flow`. No migration. Server 189/189.
- **Watcher, sync OFF:** the row reads «إرسال طلب» / «بانتظار الرد» / «وافق ✓ — فعّل» / «رفض ✗».
  «إرسال طلب» = `POST /admin/users/:id/sync-request` (no authenticator code) → `sync_consent='pending'`.
  Only after «وافق» does the row switch sync on (authenticator code, `status: active`).
- **Server:** `status: active` (grocery or contractor) is refused **409 'user has not agreed to sync'**
  unless `sync_consent='approved'` — checked BEFORE `requireAdminCode`, so the code is not spent.
  Activation no longer sets 'pending'. Switching OFF (once neither app syncs) resets consent to 'none'.
- **App:** `SyncConsentPrompt` = «طلب مزامنة» / «مزامنة دفترك مع الخادم؟» with two round buttons on
  one line, red ✕ and green ✓ (`ion-alert.consent-ask`); back/outside = later (asked again).
- **Watcher feature icons:** on = solid dark green with a white mark, off = grey, amber = waiting for
  the user, red = refused (the sync icon shows the answer even while sync is off).

## Status — BUILT (Phase 38: live line + round-3 fixes) (2026-11-10)
Branch `live-and-round3`. No migration. Server 193/193, app 137/137.
- **Live line (server-sent events):** `server/src/live/hub.ts` + `routes/events.ts`. The app trades its
  token for a one-time 30 s ticket (`POST /events/ticket`; Watcher `POST /admin/events/ticket`), then
  opens `GET /events?ticket=…` (CORS `*`, `X-Accel-Buffering: no`, heartbeat 25 s — no nginx change).
  In-memory, one process; an event only means "look again". Events: `sync-request` + `access` →
  channel `user:<id>`; `consent` → channel `admin`. Clients: `src/lib/live.ts` (auth.tsx, owner only),
  `watcher/src/lib/live.ts` (Accounts → toast + reload). Reconnect after 5 s with a fresh ticket.
- **Sync request** = small top notification (`ion-toast.consent-toast`): «🔄 مزامنة دفترك مع الخادم؟»
  red ✕ / green ✓. Shown whenever pending and again on each live `sync-request` (fixes test 21:
  it was asked once per launch).
- **Staff number may belong to an OWNER account** (test 9): `phoneTaken` checks `pos_staff` only;
  register checks `users` only. Staff login (`دخول موظف`) and owner login are separate paths.
- **∅ icon** for sold out (custom SVG data URL in `icons.ts` — raw markup after `;utf8,`).
- **«رمز المدير»:** ✏️ set/change, 📤 share (type it → saved → share sheet; the only moment it is
  known), 🗑️ `DELETE /pos-staff/manager-pin`.
- **«تأكيد كل بيعة ✓ / ✕»** on «بيع» (default ON, localStorage `daftar.pos.confirm-sale`): every scan
  and tap waits for green ✓ / red ✕ (`ion-alert.mark-ask`) before the sale is recorded
  (`findByScan` looks the code up without selling).

## Status — BUILT (Phase 39: short Watcher texts + live chat) (2026-11-10)
Branch `short-texts-live-chat`. No migration. Server 194/194.
- **Watcher confirms shortened** to one line each (sync off, POS, staff, notes, report, Drive,
  contractor, suspend, allow, rename, password). The delete-account warning stays full on purpose.
- **Live chat:** `POST /pos-chat/:id/messages` and `/read` publish `chat` to `user:<owner>` and
  `staff:<staff_id>`. Staff take a ticket at `POST /events/staff-ticket` (requirePosActor). The app
  opens the live line for owner AND staff (auth.tsx); `chat` → `CHAT_EVENT` → the open thread, the
  thread list and the tab badge reload at once. Fallback timers slowed: thread 30 s, badge 60 s.

## Status — LIVE (Phase 40: «تفعيل المزامنة مباشرة») (2026-11-11)
Branch `sync-direct-enable`. No migration. Server 197/197.
- The Play app (≤2.1) has no consent prompt, so a sync request can never be answered there.
- `POST /admin/users/:id/status {status:'active', direct:true, code}` skips the 409 consent check
  and sets `sync_consent='approved'` (so a newer app won't ask either). Works with `app:'contractor'`.
  Still needs a fresh authenticator code. The request flow is unchanged.
- Watcher «المزيد» → «تفعيل المزامنة مباشرة ⚡» (shown while sync is off, grocery book).

## Status — LIVE (Phase 41: «عدة أجهزة» — one account, several phones) (2026-11-11)
PRs #55 + #56. Server migration **021**, local migration 15. Server 200/200, app 82/82.
**Deployed (021 on droplet) + device-tested on phone + tablet.** The prompt can be skipped
(«لاحقاً» / back / outside → asks again next launch); 📱 icon on the Watcher feature row. For a grocer + his son sharing one login on two phones.
- Watcher «المزيد» → «عدة أجهزة 📱📱» (`users.multi_device`, `POST /admin/users/:id/multi-device`,
  authenticator code). `/me` returns `multi_device`; the app keeps it in localStorage.
- On: each phone asks once «من يستخدم هذا الهاتف؟» → name + last 3 digits of that person's number
  (`src/data/deviceUser.ts`, app_meta, per phone, not synced; `DeviceUserPrompt`). Settings «الحساب»
  → «مستخدم هذا الهاتف» edits the name; the 3 digits lock once an entry carries them.
- Every entry stores `transactions.recorded_by = «الاسم · 727»` (synced; NULL from older apps) →
  shown in the history (👤), PDF (with the note), Excel («سجّلها», only when present), Watcher.
- Invoice/notice numbers become «727-12»: per-phone counter `invoice_seq_<code>`; the ledger scan
  counts only its own prefix, and plain numbers ignore prefixed ones (`docNumber.ts`, `DocNo`).
- Sync stays as it is (on app open, after each entry). Same rights on both phones.
- ⚠️ **MIGRATION 021 REQUIRED** (root): droplet `sudo mysql -u root -p daftar_db < server/db/migrations/021_multi_device.sql`
  → `git pull` → `pm2 restart daftar-api`, THEN the app (Play update needed for both phones).

## Status — RELEASE 2.2 (code 13) for Google Play (2026-11-12)
- **POS ships on Play from 2.2** (owner's decision): built with `VITE_POS=1 npm run android:grocery`.
  Safe because each account sees POS only after the Watcher switch (`users.pos_enabled`); the server
  gates sync/staff/chat. (Overrides the Phase 32 «no POS on Play» note.)
- **R8 on** (`minifyEnabled true`, `proguard-android-optimize.txt`) — Play flagged DEX obfuscation 1%.
  Keep rules in `android/app/proguard-rules.pro` keep the Capacitor bridge + every plugin package
  (found by name/reflection). Shrunk build device-tested: contact picker, PDF→WhatsApp, print, Drive,
  fingerprint, sync, POS scan ✅. A new plugin = add its package to the keep rules + retest.
- Edge-to-edge (Android 15) warning left for later.

## Status — BUILT (Phase 42: phone verification, invoice quick-add, welcome) (2026-11-20)
Branch `verify-welcome-invoice`. Server migration **022**. Server 215/215, app 140/140. **Not deployed, not device-tested.**
- **Phone verification.** New accounts start unverified (`users.phone_verified_at` NULL); every account
  older than 022 is backfilled as verified. Watcher → «إرسال رمز التحقق» on the card (or «المزيد» →
  «رمز التحقق») → `POST /admin/users/:id/verification-code` → server makes a 6-digit code
  (`crypto.randomInt`), stores only `sha256(userId:code)`, 10 min, 5 wrong tries spend it
  (`server/src/account/phoneVerification.ts`). The Watcher shows it ONCE (`VerificationModal`) and opens
  WhatsApp / SMS on the developer's phone pre-filled (wording approved 2026-11-20, `watcher/src/lib/verification.ts`;
  the Watcher got its own trimmed `OutboundPlugin.java` + `<queries>`). The user types it: Home banner /
  Settings «الحساب» → `VerifyPhoneModal` → `POST /account/verify-phone`. Live events: `registered` +
  `verified` → Watcher toast + reload.
- **Only server sync waits for it** (owner's choice): the book works as before. `status: active` (either
  app) → **409 'phone not verified'**, checked before the authenticator code. «تفعيل مباشر» (`direct`)
  skips it — the Play app ≤2.2 has no code screen. Activate/suspend = the existing card buttons.
- **«+ صنف جديد» inside the invoice** (`QuickAddItem`): header «+», or «إضافة «…» كصنف» when a search
  finds nothing. Saves to the price list and adds qty 1; the basket stays. Currency locked to the
  invoice's once it has lines.
- **Welcome on Home** (`WelcomeCard`, `data/welcome.ts`): always on, nothing to set (owner, 2026-11-20):
  badge with the initial + «صباح/مساء الخير، <name> 👋» + store-name pill. CSS class `.greet` — NOT
  `.welcome`, which is the sign-in page (the clash broke that page once).
- **Account activation, separate from sync (migration 023, owner's choice B):** `users.activated_at` —
  the developer approves the account (`POST /admin/users/:id/activation {active, code}`, needs a verified
  number; off also stops sync in both apps + resets consent). New accounts start NULL; all older ones were
  backfilled. Order to sync: verified (022) → activated (023) → user's yes → sync on; `status: active`
  answers 409 'phone not verified' / 'account not activated'. «تفعيل مباشر» skips all and stamps activation.
  `/me` + `/admin/users` carry `activated`.
- **Watcher card:** icons — ✓ green «مفعّل» / grey ○ «غير مفعّل» / ⦸ red «موقوف» / amber shield =
  unverified. Filters + counts the same three. Main button: «تفعيل» (code first if unverified) · «مفعّل»
  (tap = suspend) · «موقوف · سماح». «المزيد»: sync row (refused until activated), «إلغاء التفعيل»,
  «إيقاف الحساب» for a not-activated one.
  The code goes by SMS in the SAME full wording as WhatsApp (owner found the short SMS too terse).
- **Shop logo (migration 024):** `users.brand_logo` (small data URL) + `brand_logo_at`. Watcher «المزيد» →
  «شعار المتجر» (`LogoModal`: pick → shrunk to ≤256 px JPEG in the Watcher → preview → code) →
  `POST /admin/users/:id/logo {logo|null, code}` (PNG/JPEG/WebP data URL ≤300 KB). `/me` carries only
  `brand_logo_at`; the app fetches `GET /account/logo` when it changes and caches it in localStorage
  (`src/lib/brandLogo.ts`, cleared on sign-out). Home's `WelcomeCard` shows it instead of the letter.
  First use: «أضواء العالم» for 771436613 (cropped file `~/Downloads/logo-adwaa-alalam.png`).
- **Intro picture after sign-in (migration 025):** `users.brand_intro` + `brand_intro_at`, a second
  slot («صورة الترحيب», ≤720 px, ≤800 KB) on the same endpoint with `kind: 'intro'`
  (`GET /account/logo?kind=intro`). `BrandIntro` plays it full-screen ONCE after `login()` (a
  sessionStorage mark, valid 8 s while the picture downloads; no intro picture → plays the logo; a picture BUILT INTO the app per phone wins (`FIXED_INTROS` in `src/config.ts`, assets in `public/brand/`; 771436613 = أضواء العالم); exactly 3 s on screen counted from when it appears (fade 2.6→3.0 s); waits for the fingerprint lock to lift (accounts without the lock: right after sign-in). A fixed-intro account already signed in at update time sees it ONCE on the first open (`daftar.fixed-intro-seen`, per phone) (it once played hidden behind it, `lib/gateState.ts`); never on app restart — owner: it would
  waste time): grows in + pulse, light sweep, greeting rises, fades out by 2.5 s; tap skips. Approved from
  the artifact preview 2026-11-20 with the shop's WHOLE card; the small logo stays beside the greeting.
- **Watcher:** tap a status icon → a toast with its name.
- ⚠️ **MIGRATIONS 022–025 REQUIRED** (root): local `daftar_test` + `daftar_db`, then droplet, then
  `git pull` + `pm2 restart daftar-api`, THEN the apps (Watcher APK + shop app).
- Price: discussed, not decided (options: free / sync $2 / shop $5, yearly). No price wording in-app (Play).

## Status — RELEASE 2.3 (code 15) for Google Play (2026-11-20)
- Carries Phase 42 (PR #59): phone verification, account activation separate from sync, invoice
  quick-add, welcome greeting, shop logo + intro, fixed intro for 771436613. Built with
  `VITE_POS=1 npm run android:grocery` + `bundleGroceryRelease`, signed with the upload key.
- Droplet: migrations 022–025 applied; runs `master`.
- Code 15: Play flagged `android.hardware.screen.portrait` as required (ML Kit's scanner activity is
  portrait-only) → declared `required="false"` in the app manifest. Signed AABs land in
  `~/Documents/99-Inbox/From-Downloads/` (Downloads is auto-tidied).

## Status — PLANNED (Phase 43: «دفتر النادي» — gym-club section) (decided 2026-11-17, saved 2026-11-20)
Source: `~/Downloads/daftar-alnadi.pdf` (owner's decisions). **Not built. Nothing starts before the owner says «ابدأ».**
- **Idea.** A PAID section inside this app (like POS, Phase 32 — not a flavor). Subscriber = a contact
  with role «مشترك». Package = price list. Subscription = a debt entry. Payment (full / partial / daily /
  weekly) = a payment entry. Remaining = the balance. Notices, PDF and Excel are reused.
  New: start + end date, package type (monthly / weekly / daily), list of expired + about-to-expire,
  «تجديد» button with a confirm dialog (NO automatic renewal).
- **Account type** (grocery / club) lives on the server; default «بقالة» for every existing account;
  only the owner changes it, from the Watcher. A club owner does NOT see the grocery book or POS unless
  the owner enables them. Existing grocery users see no change.
- **Sign-up.** Welcome screen + «حساب جديد» unchanged; under them a small link «هل تدير ناديًا رياضيًا؟»
  opens the club path: phone + password + club name + owner name → «حسابك بانتظار التفعيل» (no prices,
  no payment pointer). Blocking applies to clubs only; grocery stays free (Phase 27).
  Number check + activation = **reuse Phase 42** (verification code + `activated_at`), do not rebuild.
  Watcher: account-type badge + change type + POS control. Route each user to their section by the
  server's account type.
- **Distribution + subscription cards.** Play promo codes are capped (~500 / 3 months, shared) → normal
  Play link + manual activation. Cards: a code for a fixed period (week / month / year), generated in a
  batch from the Watcher, printed as a card or QR sticker, typed into a neutral «كود اشتراك» screen.
  Play: no prices, no pointer to paying outside; «App access» says honestly the developer activates
  accounts; a demo account is supplied; neutral waiting text with no contact number.
- **Identity.** Own colours, icon, opening scene, «مرحبًا كابتن <الاسم>» then the club name. First logo
  draft (hexagon + dumbbell) REJECTED — redo bolder. Logo = ONE replaceable file.
- **Review notes (2026-11-20):**
  - Keep subscription periods in their OWN table (`club_subscriptions`: contact, package, start, end,
    linked debt entry id) — don't add date columns to the shared ledger.
  - Account type = `users.account_type` VARCHAR default 'grocery' (server migration 026), carried by
    `/me` + `/admin/users`, like `pos_enabled`. Every query filters by `user_id`.
  - Card codes: store only a hash (like Phase 42), single use, expiry, wrong-try limit, rate limit.
  - ⚠️ Play risk: a code that unlocks a paid in-app feature bought outside Play may fall under Play's
    payments policy — check before release.
  - The 1–2 day estimate is optimistic; plan for small verified slices.
- **Build order (small slices, each verified before the next):**
  1. Account type: migration 026 + `/me` → Watcher badge + change type → app routes by type.
  2. Club sign-up path: welcome link → club form → waiting screen (reuses Phase 42 activation).
  3. Subscribers + packages: role «مشترك» → packages (monthly/weekly/daily) → subscription with dates.
  4. Payments + renewal: payments on a subscription → expired / about-to-expire list → «تجديد» + confirm.
  5. ~~Subscription cards~~ — DROPPED by the owner (2026-11-21): not needed.
  6. Identity: colours + welcome «كابتن» → opening scene → new logo file.
- **Step 3 BUILT (2026-11-20, migration 027 + local migration 16):** subscriber = contact role `member`
  (known everywhere via `CLUB_ROLES` in roles.ts, offered by no build's picker; server VALID_ROLES too).
  Packages = synced setting `club_packages` (JSON, `features/club/packages.ts`, 20 KB limit server-side).
  Subscription = a DEBT entry for its price + a row in `club_subscriptions` (package, days, list_price,
  price ≤ list_price = per-subscriber DISCOUNT, start/end LOCAL days, transaction_id), synced like items,
  sync cursor **v4** (v3 still decodes, subscriptions from zero); pull sends DATEs as text. Screens:
  `ClubHome` (tabs ساري/قارب/منتهي, 3 totals, chip per member, + member), `ClubMember` (/club/members/:id:
  dates, days-left bar, owed, «اشتراك جديد» with editable price + discount line, «تسجيل دفعة» partial
  allowed, history), `ClubPackages` (/club/packages). End date = start + days − 1 (inclusive); «قارب» =
  ≤3 days. Subscription + payment go through `useContactNotifier` (WhatsApp/SMS, «no notice, no entry»; the
  message note = `subscriptionNote()`, same words as the ledger entry). Dates shown as one plain line.
  - SYNC AUDIT 2026-11-21: everything the club writes syncs — members (customers, role `member` in server
    VALID_ROLES), their entries (transactions), `club_subscriptions` (own table, cursor v4), packages
    (setting `club_packages`, also in the Drive backup via settings). Round-trip test in `sync.club.test.ts`.
    Gap fixed: the club page had no manual sync / warning — now the round «تحديث» button (as in the book) +
    pull-to-refresh (sync, or Drive for a free
    account) + the ⚠️ `SyncWarning` in its header. Deliberately NOT synced (both sections): doc counters,
    the phone's user (multi-device), reminders outbox, printer choice, sync cursor.
  - DONE 2026-11-21 (item 9, Watcher): `GET /admin/users/:id/club` (live subscriptions, dates as text,
    read-only) + a «النادي» tab in `Book.tsx` (shown when the account has subscribers; a club-only book opens
    on it): package · price (+ discount) · ▲ start ▼ end · status · balance. Watcher role `member` = «مشترك»,
    its own book (`isClubRole`), not offered as a grocery role.
  - DONE 2026-11-21 (item 8, identity): `ClubIntro` — a REAL 3 s gym clip for every club
    (`public/brand/club-intro.mp4`, Pexels 5319754, free licence, no credit needed; muted, 4 s, 312 KB —
    lengthened from 3 s; the clock starts on the video's first played frame, `onPlaying`) with
    «دفتر النادي» only; the personal «مرحباً كابتن <name> 💪» comes after, on the club home
    (`WelcomeCard captain`). Once after sign-in + once on the first open after the update
    (`daftar.club-intro-seen`); waits for the fingerprint lock; a club with its own picture gets BrandIntro.
  - DONE 2026-11-21 (item 6): «تجديد» + «تذكير» (`useClubActions`): rows in «قارب»/«منتهي» show both; renew =
    confirm (same package + price, ▲/▼ dates from `nextStart`) → send sheet → recorded; «تعديل السعر» opens
    the card's form via `?renew=1`. Reminder = message only (`reminderMessage`: «اشتراكك ينتهي في …» /
    «انتهى اشتراكك في …»), own WhatsApp/SMS sheet, nothing recorded; also on the card when soon/expired.
  - DONE 2026-11-21: «جهات الاتصال» in «مشترك جديد»; club's OWN messages (`features/club/messages.ts`,
    approved wording: «اشتراكك ساري حتى …» / «دفعت … المتبقي … ينتهي اشتراكك في …», SMS = same without
    emoji) via `useContactNotifier`'s new `compose` hook; calm design from the approved preview — the
    book's dark green (`--app-bar`) for header/buttons/➕/▲, grey ▼, status + days as plain text, rows with
    dividers, dates «20 ديسمبر 2026» (`arabicDate`), every colour a theme token (night mode), sheets
    `.club-sheet` on the page surface (no white slab).
- Working rules: short replies, no building before «ابدأ», ask when instructions conflict.
- **DECIDED (owner, 2026-11-20, replaces the club link of step 2):** sign-up is ONE general path for
  everyone — no «هل تدير ناديًا رياضيًا؟» link. The developer asks each new user who they are during
  verification (Phase 42) and sets the section in the Watcher («نوع الحساب»). The signed-out Welcome
  becomes general; today's grocery Welcome content (cart, tiles) is MOVED, not deleted, into a grocer
  tour shown after sign-in to grocery accounts (club gets its own later).
- **BUILT (2026-11-20): general Welcome + tour per type** — exactly the approved preview. `Welcome.tsx`:
  book mark, «دفتر حساباتك مع عملائك…», 3 benefits, sign-in / new account, contact icons (`.wl*` CSS,
  line icons in `components/LineIcon.tsx`). `features/tour/`: `tours.ts` = ALL words/icons/colours per
  type (grocery green, club navy + orange), `AppTour.tsx` = full-screen once per account after sign-in,
  waits for the fingerprint lock, the shop intro (`gateState.setIntroPlaying`) and the first sync; «ابدأ» /
  «تخطٍّ» set the SYNCED key `ui_tour_<type>` (server allowlist too — deploy server first). (The Settings
  replay row was removed by the owner on 2026-11-21.)
- ~~REMINDER: generalise the signed-out Welcome screen~~ (done above)
- **Opening screen = the app icon (owner's choice, 2026-11-20; device-verified):** the 🛒 basket and its
  3.6 s animation are gone. `drawable/splash_app_icon.xml` (launcher icon cropped to Android 12's splash
  circle, 160dp) is used by `launch_green.xml`, the system splash (`windowSplashScreenAnimatedIcon`) and
  `NativeSplash.build()` (icon + «فليكتب | Shopbook» at the bottom, SHOW_MS 600, leaves once the page
  painted); browser copy in `SplashIntro.tsx` + `index.html`. Contractor keeps its scene (its own
  transparent `splash_app_icon`). `vite.config.ts` regex for the contractor boot placeholder updated. (`src/pages/Welcome.tsx`) —
  today it is all grocery (🛒 cart icon, «سجّل الديون والمدفوعات، واطبع الفواتير», grocery tiles), so a
  club owner reads it as «not for me». Make the icon, tagline and tiles neutral (shops + clubs), then
  the «هل تدير ناديًا رياضيًا؟» link of step 2 sits under it. Discuss wording with the owner first.
- **Progress (2026-11-20):** Step 1c DONE: `/me` → `account_type` kept in localStorage (`daftar.account-type`, auth `isClub`); a club account opens `/club` (`features/club/ClubHome.tsx`, placeholder «قريباً») and every grocery route redirects there; Settings shared; router key includes the type (Watcher can switch it live). Not device-tested. Step 1b (Watcher: «نادي» badge + «المزيد» → «نوع الحساب») DONE, not device-tested. Step 1a (server) DONE + committed on `club-step1` (server 217/217); local daftar_db rebuilt from schema.sql. Original note:
  tests NOT run: migration `026_account_type.sql` (+ schema.sql), `POST /admin/users/:id/account-type
  {type, code}` (`ACCOUNT_TYPES` in `routes/admin.ts`), `account_type` in `/me` + `/admin/users`, 2 tests in
  `admin.account.test.ts`. `tsc` passes. Next: owner applies 026 to local `daftar_test` + `daftar_db` →
  `npm test` → Step 1b (Watcher badge + change type) → 1c (app routes by type).

## Status — RELEASE 2.4 (code 16) prepared (2026-11-21)
- Club additions the same day: «اشتراك جديد» sheet redesigned (package cards, one big price field + its
  discount, start date, ▲/▼ summary, one button); delete a subscriber (🗑 on the card →
  `components/DangerConfirm.tsx`, a centred card: red «حذف» / green «إبقاء»; soft-delete, entries kept);
  round «تحديث» on the club page. The GROCERY book still has no delete button (owner's earlier rule —
  only via the Watcher).
- A subscriber deleted in the app is NOT erased on the server (owner): the tombstone syncs, and
  `/admin/users/:id/customers` still returns deleted `member` rows with `deleted_at` → the Watcher shows
  them grey «حذفه المستخدم», not openable. «جولة في التطبيق» removed from Settings (owner); the tour still
  shows once per account. Exchange rates hidden on a club account. «إيقاف المزامنة مع الخادم» kept.
- Club completeness pass (2026-11-21): Settings Excel export = the club's subscribers on a club account
  (`exportWorkbook({club})` → `listMembers`); Settings wording «اسم النادي» / «إشعار المشتركين» and the
  printing section hidden for clubs; ✏️ edit a subscriber (`updateMember`, name/phone + contacts picker,
  unique among members); 📄 PDF statement per subscriber (the book's `exportCustomerStatement`).
- Carries Phase 43 (club section, items 1–9 except the dropped subscription cards) on top of 2.3 (15).
- Privacy policy (`docs/privacy.html`, AR + EN, dated 21 Nov 2026): club data, the verification code,
  shop logo / welcome picture, and the developer's new powers (code, activation, account type, pictures,
  club view).
- Watcher: each feature icon names ITSELF on tap (a small black bubble right above that icon, 1.8 s), and a «دفتر النادي» icon was added.
- Droplet already has migrations 026 + 027. Build with `VITE_POS=1 npm run android:grocery`.

## Status — BUILT (Phase 44: Watcher times) (2026-11-25)
Branch `watcher-times`. Server migration **028** (`users.last_seen_at DATETIME(3)`). Not deployed, not device-tested.
- **Account card** (all accounts, unverified too): «التسجيل» / «آخر حركة» / «آخر نشاط», each date + time
  (`dateTime`, Latin digits, phone's local time).
  - «آخر حركة» = newest LIVE transaction's `occurred_at` (`last_transaction_at` in `GET /admin/users`).
  - «آخر نشاط» = `users.last_seen_at`: stamped by `requireAuth`, by the OWNER path of `requirePosActor`
    and by `POST /auth/login` (`server/src/account/lastSeen.ts`, fire-and-forget, ≤1 write/min/account —
    memory map + SQL guard). Staff requests do not count. Old apps count too (any signed-in request).
    NULL («—») until the account is seen after 028. The old `last_activity_at` is still returned, not shown.
- **Contact screen:** each entry also shows «وصلت الخادم: …» (`server_updated_at`).
- Test: `admin.account.test.ts` «list: last seen + newest transaction time».
- ⚠️ **MIGRATION 028 REQUIRED** (root): local `daftar_test` + `daftar_db`, then droplet, then
  `git pull` + `pm2 restart daftar-api`, then the Watcher APK.

## Status — BUILT (Phase 45: payment-bar card, ▼/▲ triangles, Watcher night) (2026-11-28)
Branch `totals-arrows` (PR #63). No migration. Every look was picked from a mockup first (Design canvas
«Totals & Arrows Mockup»): arrows «D», card «3», icons «3». Device-installed (groceryDebug + Watcher debug).
- **Triangles, not arrows** (owner, after 3 rounds): rounded filled triangle. **▼ red = an entry that GROWS
  the debt, ▲ green = one that settles it** — by the role's `growsType` (`isGrowthEntry`), so a صاحب متجر's
  stored 'payment' that grows the debt is ▼. Icons only: no words beside them (label kept as aria-label).
  `src/components/MoneyArrow.tsx` + `watcher/src/components/MoneyArrow.tsx` (same drawing, prop `grows`).
- **Contact screen card = «payment bar»** (`src/components/EntryTotals.tsx`, Watcher `components/Totals.tsx`):
  per currency → what is still owed, big (red; green if over-paid; «مسدد» at zero) · a bar of the paid share ·
  ▲ paid · % · ▼ owed. «الرصيد الحالي» + role label removed. Several currencies → one small «≈ … ريال»
  at today's rates. Totals = `totalsOf(txns)` (whole history); Watcher = server `totals`.
- **NOT on the contact lists** (owner): Home and the Watcher's Book stay as they were.
- **Icon-only buttons** on the Daftar contact screen: دين / تسديد = ▼ / ▲ on red / green; فاتورة = 🛒
  `cartOutline`, الأصناف = ▦ `gridOutline` (aria-labels keep the words).
- **History row fix** (seen on حبيبي خوله's entries): the note sat beside the amount; a long note — or
  the never-wrapping «≈ … سعر الصرف» line — squeezed it into 2-letter lines. Now: top = triangle ·
  amount / ≈ / date (one line, no seconds) · plain 🖨️ 📎; note + 👤 on full-width lines below. Watcher
  entries: same top line (triangle · amount over date), note full width, `overflow-wrap: anywhere`.
- **Server:** `totals: [{currency, debt, payment}]` on `GET /admin/users/:id/customers` and
  `…/customers/:cid` (live entries; additive). Watcher on an old server shows the old «الرصيد» line.
- **Watcher night follows the phone:** `main.tsx` toggles `.ion-palette-dark` from `prefers-color-scheme`
  (live); `dark.class.css`; old «force light» rule removed; shop app's dark palette; header stays #1b5e20;
  night overrides for watcher.css's fixed colours (Note 9 input fix keeps a SOLID dark background).
- **Tests:** `transactions.test.ts` (totalsOf), `components/EntryTotals.test.tsx` (card for customer /
  supplier / settled / over-paid / empty, triangle direction), `data/watcherRoles.test.ts` (Watcher's role
  words + direction match the flavors — fails if the copy drifts), `admin.book.test.ts` (server totals).
- Gotcha: the first install was built with plain `vite build` → **no POS** in it. Always
  `VITE_POS=1 npm run android:grocery`. Android Studio's ▶️ had silently installed nothing — check
  `adb shell dumpsys package com.shopbookidris.app | grep lastUpdateTime`.
- Deploy: server (`git pull` + `pm2 restart daftar-api`) → Watcher APK → shop app.

## Status — BUILT (Phase 46: verification code fix + Watcher WhatsApp) (2026-12-03)
- **Bug:** users got «الرمز غير صحيح». The code was sent as `482 915`; in an Arabic (RTL) message
  a space between two numbers swaps them → the user saw `915 482`. Tested in a browser
  (space ❌; no space / dash / LRM / LRI ✅). Fix: the message sends `482915`; the Watcher's own
  screen keeps `482 915` (shown LTR, correct).
- **WhatsApp icon** (green) on every account card → opens a chat with that user. Not activated
  AND unverified → the 5-step activation invite is typed in (`ACTIVATION_INVITE`); otherwise empty.
- Watcher only — no server or shop-app change. Device-tested by the owner.

## Status — BUILT (Phase 47: «نسيت كلمة المرور») (2026-12-03)
- **Why:** a user forgot his password; the only way was the Watcher setting one the developer
  knows (the password should be the user's secret).
- **Flow:** login screen «نسيت كلمة المرور؟» → phone → «اطلب الرمز» (`POST /auth/forgot-password`,
  same answer for any number) → Watcher gets 🔑 on the card + a toast (live event `reset_requested`)
  → tap 🔑 (or «المزيد» → «رمز استعادة كلمة المرور») → `POST /admin/users/:id/reset-code` → code
  sent by WhatsApp (no space) → user types code + new password ×2 → `POST /auth/reset-password`
  → signed in. Live event `password_reset` tells the Watcher.
- **Rules:** same as the verification code (022): hash only, 10 min, 5 tries. Hash salted with
  `reset:` so a verification code is never a reset code. Separate columns (migration **029**).
  Staff logins don't get the link (the shop owner resets theirs).
- **Not done:** other phones stay signed in after a reset (owner tokens carry no version);
  no «تغيير كلمة المرور» in Settings yet.
- Tests: `server/src/test/passwordReset.test.ts` (8). Deploy: migration 029 → server → Watcher → app.

## Status — BUILT (Phase 48: new accounts locked until verified + activated) (2026-12-03)
- **Owner's decision (2026-12-03), replacing 2026-11-20's «the book works before verification»:**
  a new account cannot use the app until its number is confirmed with the WhatsApp code AND the
  developer activated it — so the number is really the user's, not someone else's.
- **App:** `AccountLock` replaces the whole router while `accountGate` ≠ `open`:
  `verify` (code box) → `activate` («بانتظار تفعيل حسابك», spinner) → `open` (+ toast
  «تم تفعيل حسابك»). Both screens: 🟢 «تواصل معنا» (WhatsApp to `OWNER_PHONE`) + logout.
  Gate = `/me`'s `phone_verified` + `activated` (`gateOf`), stored in localStorage
  (`daftar.account-gate`) so an offline launch stays locked; missing = open (old installs,
  older server). Register sets `verify` at once; login reads `/me` before the book shows.
  Opens via the existing live `access` event (verify + activation already publish it).
- **Watcher:** «إلغاء التفعيل» now warns that it locks the app on the user's phone.
- No server change (`/me` already sent `activated`). Old accounts: all verified + activated (022/023).
- Browser-tested against the local server: register → screen 1 → code → screen 2 → activate → book.
- ⚠️ The dev proxy (`vite.config.ts`) points at the LIVE server — a browser test there creates real
  accounts. Test account `799555123` «بقالة التجربة» was created on production by mistake → delete it.

## Status — BUILT (Phase 49: security pass) (2026-12-08)
- **Why:** the owner's CS 3305 papers (sessions, passwords, XSS, headers); same pass as Fives
  (quran-fives-react PR #67). Plan: `docs/SECURITY-PLAN.md`. Owner: «do all, idle timeout 30 days»;
  sign-up → option **B** (verify-first).
- **1 🔑 Passwords:** one rule (`server/src/auth/password.ts`, app `src/lib/password.ts`, Watcher
  inline): 8+ chars, a digit and a symbol (`\p{Nd}`, `[^\p{L}\p{N}]` — Arabic counts). Used by
  register, reset, Watcher set, staff set. **Login never checks it** → old passwords work.
- **2 🛡️ Sign-up hides taken numbers:** `POST /auth/register` (needs `flow:'code'`) → always
  `202 {pending:true}`, bcrypt on both paths; only a NEW number gets an account (+ Watcher ring).
  App shows `SignupCode` → the developer sends the verify code by WhatsApp (as before, from the
  Watcher) → `POST /auth/register/confirm {phone,password,code}` → token (verified, still waits
  for activation). Every confirm failure = the same `400 wrong code`; password checked first, so a
  stranger can't burn the owner's 5 tries. Old apps (no `flow`) → `426 «حدّث التطبيق…»` for any
  number. Leaving the code screen: log in → AccountLock asks the code as before.
  - Known edge: a stranger who registers someone's number first squats it (no code reaches him);
    the real owner's confirm then fails → the developer fixes it in the Watcher (password / delete).
- **3 ⚡ Revocable tokens:** migration **030** `users.token_version`; owner tokens carry `tv`
  (`server/src/auth/tokens.ts`), checked in `requireAuth` + `requirePosActor` (one indexed SELECT).
  No `tv` (pre-030) = 0 → nobody signed out by the deploy. Bumped on reset-by-code and Watcher set.
  App: owner `/me` 401 → logout (the local book stays). A deleted account's token now gets 401 (was 404).
- **4 ⏳ Sliding 30 days:** token older than 1 day → fresh one in `X-Renewed-Token` (owners + staff);
  `api.ts` stores it if the session didn't change mid-request. Used daily → never expires.
- **5 🖥️ Headers:** `middleware/securityHeaders.ts` — HSTS, nosniff, X-Frame DENY, no-referrer,
  CSP `default-src 'none'` (HTML pages: + inline style); `x-powered-by` off.
- **6 🔍 Checked, no change:** token in localStorage (fine in the APK; note if ever a website);
  barcode SVG = JsBarcode via DOM, EAN-13 digits; SQL table/column names from fixed maps.
- Tests: `server/src/test/security.test.ts` (13) + old tests moved to the new password rule.
- **7 🔒 Owner login (2026-12-12):** `/auth/login` had no guess limit and skipped bcrypt for an
  unknown phone (~1 ms vs ~70 ms → which numbers exist). Now `ownerLoginThrottle` (10 wrong per phone
  / 15 min → 429; the app already shows it) and `DUMMY_HASH`, like staff login. +3 tests. Server only.
- Deploy: migration 030 (root) → `git pull` + `pm2 restart daftar-api` → Watcher → APK.
  ⚠️ Until the new APK ships, the Play app can't create accounts (426 → «حدّث التطبيق»).

## Error log (2026-12-12)
- **App** (`src/lib/errorLog.ts`, started in `main.tsx`): crashes, unhandled promises and sync failures
  (`src/data/sync.ts`) queued in `daftar.error-queue-v1` (50 max, same error within a minute counted once),
  posted to `POST /errors` with a random install id (`daftar.install-id-v1`), app version (`__APP_VERSION__`
  from build.gradle), device from the WebView user agent, flavor. Offline failures are not logged.
- **Server** (`routes/errorLog.ts`, `errors/errorStore.ts`): no sign-in needed; the shop comes only from a
  verified owner token. `data/errors/YYYY-MM-DD.jsonl` (`ERRORS_DIR`), 90 days. 20 items a request, 200 a
  device an hour, 3000 total an hour. Tokens, passwords and 7+ digit numbers scrubbed on both sides.
- **Watcher** «سجل الأخطاء» (🐞 in the accounts header, `pages/ErrorLog.tsx`): grouped by kind + message,
  devices under each, 1/7/30/90 days, «امسح الكل» needs the authenticator code.
- ⚠️ Before the APK reaches Play: privacy policy + data-safety («Crash logs», «Diagnostics»).

## Status — BUILT (Phase 50: «العُهد» — custody / hawala section) (2026-12-13)
People abroad (3–7) leave money with the shop owner in **Kenya / Somalia**; each one says «give Ali X,
Mohammed Y» until his money runs out. Plan approved as the «العُهد» artifact. Branch `feat/ohda`.
- **Roles** `trustee` (صاحب عهدة) · `recipient` (مستلم) · `tenant` (مستأجر), in `ALL_ROLES` but not in the
  ledger pickers (like the club roles). Server `VALID_ROLES` + Watcher labels (`isOhdaRole`).
- **Ledger link:** transfer/rent = `payment` on the trustee, payout = `debt` → the trustee's balance stays
  the normal ledger balance; held = −balance; positive balance = «عليه لي» (paid beyond his money,
  covered by the other عُهد; his notice says «عليك لنا … (ملتزم بالسداد)»).
- **`ohda_entries`** (server migration **031**, local **v17**), append-only, synced (push after
  transactions; cursor **v5**, old cursors start ohda from zero). Kinds: transfer, rent, payout (needs
  `counterpart_id`, `on_order` = بتعليمات المرسل / بطلب المستلم), loan, repay (no ledger row, `batch_id`).
- **Loan from the pool** (`features/ohda/math.ts`, largest-remainder in cents): split by what each still
  holds; a trustee at 0 drops out; more than the whole pool → everyone gives all, the extra by held →
  shown as «عليّ له … فوق عهدته» / pool «عليّ لأصحاب العُهد». Repay splits by what each lent.
- **Notices** (no notice, no entry): payout → receipt to the recipient + notice to the trustee (second
  sheet hook); rent → receipt to the tenant (names no one's money) + trustee; transfer → trustee.
  Trustee notices can be switched off: Settings «إشعار صاحب العهدة بكل حركة» (`ohda_notify_trustee`).
  Section switch «قسم العُهد» (`ohda_enabled`, default off). Both synced settings.
- **Screens** `/ohda` (tabs, currency, pool, KPIs, loan sheet with live split), `/ohda/trustee/:id`,
  `/ohda/person/:id`. Section bar shows the wallet button when the section is on.
- **Web / iPhone:** `toIntlDigits` keeps `+…` and `00…` numbers (Kenya/Somalia got 967 before);
  SMS on web = `sms:` link that opens Messages pre-filled (user taps Send). Contact picker + Bluetooth
  stay Android only. Hosting at falyaktub.shahed.uk not done yet.
- Tests: `sync.ohda.test.ts` (5), `math.test.ts` (11, 500-case property), `messages.test.ts` (4),
  notify (+intl). Server 261/261, app 184/184. Browser-tested headless (Playwright, 390×844): people,
  transfers, payouts, below 0, rent, loan / repay / over-borrow, archive, settings.
- ⏳ Not yet: deploy (031 as root → pull → restart), device test (Note 9 + iPhone), web hosting.

## Status — BUILT (Phase 50.1: «العُهد» test notes + Watcher control) (2026-12-13)
Device test on the Note 9 (2.7 (19), 13 tests) passed; the owner's 4 notes fixed:
1. **Messages** rewritten (`features/ohda/messages.ts`): a title line (إيصال استلام / إشعار صرف من عهدتك /
   إشعار إيداع في عهدتك / إيصال استلام إيجار), then المبلغ / المستلم / بناءً على / البيان / التاريخ, then
   «الرصيد المتبقي في عهدتك» or «عليك لنا … (ملتزم بالسداد)».
2. **«أنا (صاحب المحل)»** is the first receiver in صرف (owner chose option B over a 3rd tag button):
   an ordinary recipient row with the owner's own number (`ensureSelfRecipient`, made on first use).
   No receipt to himself; the sender's notice reads «المستلم: صاحب المحل (سلفة)».
3. **Two notices in a row** now say who each is for: «إشعار إلى علي (المستلم)» then «إشعار إلى أحمد
   (صاحب العهدة)» (`useContactNotifier` takes an optional `header`).
4. **«إشعارات العُهد» off = nobody is told** (sender, receiver, tenant); the move is just written.
   Same synced key `ohda_notify_trustee`, field renamed `notify`.

**Watcher control** (asked after the test):
- Migration **032**: `users.ohda_enabled` (default 0) + `ohda_entries.deleted_at` (tombstone).
- `/me` → `ohda_enabled`; the app shows the Settings switch and the 👛 section only when allowed
  (`ohdaAllowed` in auth; the developer's own number always). ⚠️ Accounts that already turned it on
  lose it until switched on in the Watcher.
- Admin: `POST /users/:id/ohda` (switch), `GET /users/:id/ohda` (people + live moves),
  `DELETE /users/:id/ohda/:eid` (a move + its ledger entry; a loan/repay takes its whole batch),
  `POST /users/:id/ohda/wipe` (code + number typed back: all moves, the ohda contacts' entries, the
  contacts; grocery book untouched). All behind a fresh authenticator code.
- Pull carries `deleted_at` on ohda rows; the phone deletes its copy (`applyServerOhda(e, deleted)`).
- Watcher: account sheet → «قسم العُهد 👛» switch + «عرض العُهد وحذف بياناتها» → `pages/Ohda.tsx`
  (standings, moves with 🗑️, people, «مسح كل بيانات العُهد»).
- Tests: `admin.ohda.test.ts` (5). Server 266/266, app 185/185.
- Deploy: 032 as root → pull + build + restart → Watcher APK → app APK. Then switch it on for your account.

## Status — CODE READY (Phase 51: web version for iPhone — falyaktub.shahed.uk) (2026-12-13)
- **`npm run build:web`** = `VITE_API_BASE=/api VITE_POS=1 npm run build`: the browser calls `/api` on its
  own domain (the server has no CORS), so nginx must pass `/api/` → `127.0.0.1:3002`.
- **Offline:** `scripts/sw.template.js` → `dist/sw.js` (vite plugin `serviceWorker()` fills in the
  build's files + a version hash). App files cache-first, pages network-first with the cached shell
  offline, `/api` never touched. Legacy chunks and videos are not precached. Registered by
  `src/lib/serviceWorker.ts` only on web production builds. Tested: headless Chromium reloads `/home`
  offline. 🐞 First try failed silently: the placeholders also appeared in the template's comment,
  so `.replace` filled the comment, not the code.
- **iPhone:** real `manifest.json` (name, RTL, green, 192/512 icons from `play-assets/app-icon-512.png`),
  `apple-touch-icon` 180, `apple-mobile-web-app-capable`, `theme-color`.
- **Hidden on web:** contacts buttons (`contactPickerAvailable()`, Android only); Bluetooth/system print
  were already Android-only. SMS = `sms:` link (Phase 50).
- ⏳ Hosting not done: DNS `falyaktub` → droplet, build, nginx site, certbot. Drive on web needs
  `https://falyaktub.shahed.uk` added as an authorized JS origin of the Web OAuth client.
- ⚠️ On iPhone the app must be **added to the Home Screen**, or Safari may delete its local data after
  7 days unused.
- **LIVE 2026-12-13**: DNS `falyaktub` (grey), `/var/www/falyaktub`, nginx site (SPA + `/api/` proxy, buffering
  off), certbot. The first nginx paste never saved, so certbot attached itself to `default`; it was cleaned
  out by line numbers (backup `/root/default.nginx.bak`). Update after a merge: `git pull && npm ci &&
  npm run build:web && rsync -a --delete dist/ /var/www/falyaktub/`.
- **Drive on web**: no popup (an iPhone home-screen app keeps its storage apart from Safari). The app goes
  to Google itself (implicit flow, `drive.appdata`) and comes back to `/`; `finishWebSignIn()` in
  main.tsx keeps the token, checks `state`, and restores the address before the router runs. Google Cloud
  `daftar-web`: JS origin + redirect URI `https://falyaktub.shahed.uk/`. Token ~1 h, no silent renewal.
- **Updates on web**: the browser checks for a new `sw.js` when the app returns to the screen, every 30 min,
  after each sync, and on Settings → «تحقق من التحديث». A new version → bar «نسخة جديدة من التطبيق متاحة —
  تحديث» (`components/UpdateBar.tsx`). Contacts: the browser Contact Picker is used where it exists
  (Chrome on Android); iPhone/desktop have none → button hidden.

## Status — CODE READY (Phase 52: «العُهد» reports, amounts in words, loan notes) (2026-12-17)
- **«تقرير»** button on the section page (whole section) and on every sender / receiver / tenant page.
  Routes `/ohda/report` and `/ohda/report/:id`. Filters: currency; الكل / هذا الشهر / الشهر الماضي / من – إلى.
- **One document, two drawings:** `report.ts` (pure, tested) turns moves into a `ReportDoc`; the screen
  (`OhdaReport.tsx`) and the PDF (`reportPdf.ts`) both draw it, so paper always equals the screen.
- **`ohdaMovements()` starts from the ledger**, not from `ohda_entries`: a correction with no ohda row still
  counts, so a report closes on the balance the sender's page shows. Loans never move a balance.
- The whole-section report ends with how the cash is reached: مجموع العُهد − عليهم لك − سلف عليك.
- **Print / send:** Android = print dialog / WhatsApp. Web = `lib/webPdf.ts`: an iPhone gets its share sheet
  («طباعة» and WhatsApp are in it), a computer opens or downloads the PDF. ⚠️ iPhone opens that sheet only
  straight from a tap, so the PDF is built as soon as the report shows, before the tap.
- `pdfPages.ts`: each page becomes a JPEG and frees its bitmap at once (a long report ran to 9 MB a page).
- **Amounts in words:** `components/AmountInput.tsx` (ohda sheets so far): under the field, the digits grouped and
  coloured by place (three colours: hundreds, thousands, hundred-thousands; `lib/amountDigits.ts`) and the amount
  in plain words in its own currency, fraction included (`amountInWords`).
- **Loan notes:** a note on «أخذت سلفة» / «سداد السلفة», and «إضافة / تعديل الملاحظة» on old ones in the sender's
  history. The ONLY editable field in `ohda_entries` (amount and date never change); the whole batch shares it.
  On the wire '' = clear it, missing = no change. No migration. ⚠️ Deploy the SERVER before the app: an old
  server accepts the row and ignores the note, so the phone would think it was saved.
- **Where a سداد went (52.1, from the owner's own book):** he repaid قايد 200,000 into his hand, but «سداد السلفة»
  meant «back in the drawer», so the app expected 190,000 he did not have. The sheet now asks, with no default:
  «رجع إلى الدرج» (`repay`, split over all) or «سلّمته لصاحبه» (`repayTo`: one sender, a repay + a payout to himself
  in one transaction, `math.handedOver`). A payout to the sender himself has counterpart_id = trustee_id; صرف offers
  «… نفسه (صاحب العهدة)» too, which is how an OLD repayment is corrected.
- **52.2:** a payout to the sender himself asks its own reason, with no default: «طلبها بنفسه» or «سداد سلفة سابقة»
  (a repayment once recorded as «back in the drawer»). Same `on_order` column (1 / 0), read through
  `payoutReason()` when counterpart_id = trustee_id; no migration. The owner refused hiding the choice.
  `components/NoteInput.tsx` (growing textarea)
  replaces every one-line note field: an iPhone could not slide back to the start of a long note.
- **Drawer never below 0:** `poolView` splits the gap into `pocket` (paid for those who owe) and `overLent`.
- Reports show loans taken / repaid / left. The PDF date is in words: an iPhone's canvas ignores the direction
  marks and reordered «2026-12-17» (the POS day report still has that line).
- **Renamed** «النقد الموجود عندك للعُهد» → «المفروض في الدرج الآن» (he could not tell what the old name meant).
- **iPhone tabs:** the white square over the selected tab (club + ohda headers) is gone — in ios mode the
  segment indicator is a full box, not Android's thin line.
- Checked in Chromium (ios mode, real SQLite, sample data). ⏳ Not yet on a real iPhone or the Note 9.

## Status — CODE READY (Phase 53: security log) (2026-12-28)
- **Why:** locks existed (login throttle, admin TOTP), but nothing recorded an attempt, so an attack was invisible.
- `security/classify.ts` decides what is worth a line; `security/securityLog.ts` (middleware, before the JSON parser)
  writes it after the answer has left. Recorded: wrong passwords, admin-door attempts, forged tokens, lockouts,
  unknown addresses, and sensitive successes (new account, password change, account deletion, staff and Watcher changes).
- **Not recorded:** ordinary sync, 402, 5xx (error log), and a 401 for a token we signed that has only run out.
- 2,000 lines an hour at most, so a flood cannot fill the droplet's disk. 90 days, then deleted. No clear button.
- Watcher: 🛡 in the accounts toolbar → `/security`; the same event on the same account within 30 min is one row ×n.
- `log/dayLog.ts` is the JSONL store, now shared with the error log.

## Status — CODE READY (Phase 54: honest sync status) (2026-12-28)
- **Why:** any request with no answer was «لا يوجد اتصال», so a server fault sent shopkeepers to their router.
- `src/lib/serverDown.ts`: 502/503/504 = ours. No answer at all → ask one other machine (our own page on GitHub
  Pages, HEAD, no-cors, 5 s, only after a failure); it answers = `server`, it does not = `offline`.
- `server/src/health.ts`: `/health` runs `SELECT 1` (cached 5 s, 2 s limit) and answers 503 when MySQL is away; any
  route that meets a dead MySQL answers 503 instead of 500. `"status":"ok"` is unchanged for the release console.
- The heartbeat in App.tsx retries `server` too, and a known-free account still gets its Drive backup.
- Works with an old server: only the MySQL case needs the new one.
- `connectionProblem(err)` gives every other page the same honest sentence: chat, staff, staff report, sign-in,
  verification, password reset, account deletion. New online pages use it; never write «لا يوجد اتصال» by hand.

- Follow-up (2026-12-29): `request()` in `src/lib/api.ts` fails at once when `navigator.onLine` is false; airplane mode used to wait up to 15 s.
- Second follow-up: an always-on VPN keeps `navigator.onLine` true in airplane mode, so Android is asked for a real (non-VPN) network
  (`NetworkStatePlugin.java`, `src/lib/network.ts`).
