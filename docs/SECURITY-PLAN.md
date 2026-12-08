# Security plan — Daftar (2026-12-08)

From the owner's CS 3305 papers (sessions, passwords, XSS, headers). Fives got the same
pass in quran-fives-react PR #67 (live). Owner approved: **do all, idle timeout 30 days.**

Rules for the session doing this:
- Read `CLAUDE.md` first. One branch, one PR. Merge only when the owner asks.
- Baseline first: `cd server && npm test` (local MySQL, `daftar_test`) before any change.
- Every route change gets an integration test in `server/src/test/`.
- New column = new migration (`server/db/migrations/030_….sql`) **and** `db/schema.sql`.
- Deploy: push → on the droplet `git pull` in `/opt/daftar-albaqala` → run the migration →
  `pm2 restart daftar-api`. Server before APK.

## 1. 🔑 Stronger new passwords
Now: `length < 6` in `routes/auth.ts:33`, `PASSWORD_MIN = 6` in `account/passwordReset.ts:16`,
`routes/admin.ts:618`, `routes/posStaff.ts:40`.
- One shared `validatePassword()` (e.g. `src/auth/password.ts`): 8+ chars, a digit and a symbol
  (`/\p{Nd}/u`, `/[^\p{L}\p{N}]/u` — Arabic letters/digits count).
- Use it in register, reset-password, admin password set, staff password set.
- **Login never checks it** → old passwords keep working.
- App: same rule + hint text on the sign-up / reset / staff forms.

## 2. 🛡️ Sign-up reveals a registered phone
Now: `/auth/register` answers `409 phone already registered` (`routes/auth.ts:42`).
Login and forgot-password already hide it.
- ⚠️ Register creates the account at once and returns a token (no code step), so it can't
  just answer "success". **Ask the owner** which:
  - A. Keep 409 but rate-limit register per phone + per IP (cheap; still reveals, slowly).
  - B. Verify-first: register sends a code (`account/phoneVerification.ts` exists) and the
    answer is the same for new and taken numbers (like Fives). Bigger change, app flow too.

## 3. ⚡ Password reset doesn't sign out stolen logins
Now: owner JWT `{ sub }`, 30 d, no version (`routes/auth.ts:18`). Staff already have
`token_version` / `tv` (`routes/posStaff.ts:33`, `middleware/posActor.ts`).
- Migration: `users.token_version INT NOT NULL DEFAULT 0`.
- `signToken(userId, tv)`; `requireAuth` / `readBearer` compare `tv` to the DB.
- Old tokens without `tv` → treat as `tv 0` so current users are not logged out on deploy.
- Bump it on reset-password, admin password change, and a new «اخرج من كل الأجهزة» if wanted.
- Mind the cost: one extra indexed SELECT per request (`touchLastSeen` already queries).

## 4. ⏳ Logins expire after 30 days unused
Now: fixed 30 d JWT; an active user is logged out on day 30, an idle stolen token lasts 30 d.
- Sliding renewal: `requireAuth` returns a fresh token in a header (e.g. `X-Renewed-Token`)
  when the current one is older than 1 day; the app stores it (`src/lib/storage.ts`).
- Effect: used daily → never expires; unused 30 days → expired.
- Test with a fake clock.

## 5. 🖥️ Security headers
Now: none in `app.ts` (check nginx too).
- Small middleware like Fives `server/securityHeaders.js`: HSTS, `nosniff`,
  `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, CSP `default-src 'none'` on JSON
  routes; `app.disable('x-powered-by')`. Check any HTML the server serves (`public/`) first.
- Test: one request asserts the headers.

## 6. 🔍 Check (may need no change)
- `src/lib/storage.ts:15` keeps the token in `localStorage`: fine in the APK; if Daftar is ever
  served as a website, page scripts can read it → note it, no change unless web.
- `dangerouslySetInnerHTML`: `features/pos/ProductsPage.tsx:411` (QR SVG) and
  `components/LineIcon.tsx:31` (fixed paths). Confirm the QR SVG comes from a library and
  that no user text (product name, code) is put inside it unescaped.
- SQL: two template queries use a table/column name, not user input
  (`routes/posSync.ts:164`, `routes/account.ts:76`) → confirm the names come from a fixed list.

## Done when
- Server tests pass (baseline + new), app type-check + lint clean on changed files.
- PR open with the checklist; owner decides on item 2 before it is built.
- After merge: deploy server (migration!) → then APK.
