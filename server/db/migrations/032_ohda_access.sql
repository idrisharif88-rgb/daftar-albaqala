-- 032 — «العُهد» control from the Watcher (Phase 50.1).
--   users.ohda_enabled      the developer switches the section on per account
--                           (default off: the shop owner does not see it at all)
--   ohda_entries.deleted_at a tombstone, so a move deleted in the Watcher also
--                           leaves the phones on their next sync (like 006 for
--                           transactions); NULL = live.
-- Run as root:  sudo mysql -u root -p daftar_db < server/db/migrations/032_ohda_access.sql
-- Locally:      also on daftar_test.

ALTER TABLE users
  ADD COLUMN ohda_enabled TINYINT(1) NOT NULL DEFAULT 0 AFTER pos_enabled;

ALTER TABLE ohda_entries
  ADD COLUMN deleted_at DATETIME NULL AFTER created_at;
