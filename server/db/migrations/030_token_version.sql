-- ============================================================
-- Migration 030 — sign out stolen logins (security pass, 2026-12-08).
--
-- Run as ROOT on the droplet (daftar_user has DML only):
--   sudo mysql -u root -p daftar_db < server/db/migrations/030_token_version.sql
-- Local dev + test: the same file against daftar_db AND daftar_test.
--
-- Every owner token carries `tv`; requireAuth compares it with this column.
-- A password reset (by code or from the Watcher) bumps it, so every phone
-- signed in with the old password is signed out at once. Tokens issued before
-- this migration carry no `tv` and count as 0, so nobody is signed out on deploy.
-- ============================================================
ALTER TABLE users
  ADD COLUMN token_version INT UNSIGNED NOT NULL DEFAULT 0 AFTER reset_attempts;
