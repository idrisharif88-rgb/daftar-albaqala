-- ============================================================
-- Migration 031 — «العُهد»: money held in trust (Phase 50).
--
-- Run as ROOT on the droplet (daftar_user has DML only):
--   sudo mysql -u root -p daftar_db < server/db/migrations/031_ohda_entries.sql
-- Local dev + test: the same file against daftar_db AND daftar_test.
--
-- A sender abroad (contact role 'trustee') leaves money with the shop; the
-- shop pays it to receivers he names (role 'recipient') and collects rent for
-- him from tenants (role 'tenant'). The MONEY of a transfer, a rent or a
-- payout is an ordinary ledger entry on the sender (`transaction_id`), so
-- balances, statements and backups work unchanged. This table adds only what
-- the ledger has no place for: who received it, whether the sender ordered
-- it, and the shop's own loans from the pool, which must NOT move a sender's
-- balance (the money is still his, now owed by the shop).
--
-- APPEND-ONLY, like transactions: a row is never edited. A loan is undone by
-- a repayment, a payout by a reversing ledger entry.
--   kind      transfer | rent | payout   → transaction_id set
--             loan | repay               → no transaction; amount is the share
--   batch_id  ties the split lines of one loan / one repayment together
-- ============================================================
CREATE TABLE IF NOT EXISTS ohda_entries (
  id              CHAR(36)      NOT NULL,
  user_id         CHAR(36)      NOT NULL,
  kind            VARCHAR(10)   NOT NULL,
  trustee_id      CHAR(36)      NOT NULL,
  counterpart_id  CHAR(36)      NULL,
  transaction_id  CHAR(36)      NULL,
  on_order        TINYINT(1)    NULL,
  amount          DECIMAL(12,2) NOT NULL,
  currency        VARCHAR(8)    NOT NULL DEFAULT 'YER',
  batch_id        CHAR(36)      NULL,
  note            VARCHAR(255)  NULL,
  created_at      DATETIME      NOT NULL,

  server_updated_at DATETIME(3) NOT NULL
    DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),
  CONSTRAINT fk_ohda_user    FOREIGN KEY (user_id)    REFERENCES users(id),
  CONSTRAINT fk_ohda_trustee FOREIGN KEY (trustee_id) REFERENCES customers(id),
  KEY idx_ohda_user_trustee (user_id, trustee_id),
  KEY idx_ohda_user_counterpart (user_id, counterpart_id),
  KEY idx_ohda_sync (user_id, server_updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
