-- ============================================================
-- Migration 029 — «نسيت كلمة المرور» (forgot password).
--
-- Run as ROOT on the droplet (daftar_user has DML only):
--   sudo mysql -u root -p daftar_db < server/db/migrations/029_password_reset.sql
-- Local dev + test: the same file against daftar_db AND daftar_test.
--
-- The user asks from the login screen (reset_requested_at → the Watcher shows
-- 🔑); the developer issues a 6-digit code and sends it by WhatsApp; the user
-- types it with a NEW password of their own choosing. Only the code's hash is
-- stored, it dies after 10 minutes and 5 wrong tries — the same rules as the
-- phone verification code (022), in separate columns so one never spends the other.
-- ============================================================
ALTER TABLE users
  ADD COLUMN reset_requested_at    DATETIME         NULL AFTER last_seen_at,
  ADD COLUMN reset_code_hash       CHAR(64)         NULL AFTER reset_requested_at,
  ADD COLUMN reset_code_expires_at DATETIME         NULL AFTER reset_code_hash,
  ADD COLUMN reset_attempts        TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER reset_code_expires_at;
