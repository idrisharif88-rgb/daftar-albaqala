-- ============================================================
-- daftar_db — مخطط قاعدة بيانات "دفتر البقالة"
-- المرحلة 1: الجداول + الفهارس + القيود
-- المحرّك: InnoDB | الترميز: utf8mb4 (يدعم العربية والرموز كاملةً)
-- ملاحظة: كل الأوقات تُخزَّن بتوقيت UTC، والعرض يتم في التطبيق.
-- ============================================================

-- ------------------------------------------------------------
-- جدول المستخدمين (التجّار) — على السيرفر فقط
-- لا يُخزَّن محلياً على الجهاز سوى توكن الجلسة.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id                       CHAR(36)        NOT NULL,                 -- معرّف UUID
  phone                    VARCHAR(32)     NOT NULL,                 -- رقم الهاتف = معرّف تسجيل الدخول
  password_hash            VARCHAR(255)    NOT NULL,                 -- bcrypt (لا تُخزَّن كلمة السر أبداً)
  store_name               VARCHAR(255)    NULL,
  currency                 VARCHAR(8)      NOT NULL DEFAULT 'YER',   -- ريال يمني
  language                 VARCHAR(8)      NOT NULL DEFAULT 'ar',

  -- حقول الاشتراك (المدفوع = السحابة)
  plan                     VARCHAR(16)     NOT NULL DEFAULT 'free',  -- free | cloud
  subscription_status      ENUM('none','active','expired','suspended') NOT NULL DEFAULT 'none',
  subscription_expires_at  DATETIME        NULL,
  drive_backup             TINYINT(1)      NOT NULL DEFAULT 0,       -- نسخ Google Drive: يمنحه المالك (008)
  pos_enabled              TINYINT(1)      NOT NULL DEFAULT 0,       -- قسم نقطة البيع: يمنحه المالك (011)
  ohda_enabled             TINYINT(1)      NOT NULL DEFAULT 0,       -- قسم العُهد: يمنحه المطوّر من المراقب (032)
  pos_staff_enabled        TINYINT(1)      NOT NULL DEFAULT 0,       -- حسابات الموظفين: يفعّلها المطوّر (015)
  contractor_status        VARCHAR(16)     NOT NULL DEFAULT 'none',  -- تفعيل «دفتر المقاول» (010)
  sync_consent             ENUM('none','pending','approved','rejected') NOT NULL DEFAULT 'none', -- موافقة صاحب الدفتر على المزامنة (016)
  sync_consent_at          DATETIME(3)     NULL,
  pos_notes_enabled        TINYINT(1)      NOT NULL DEFAULT 0,       -- ملاحظات نقطة البيع: يفعّلها المطوّر (016)
  pos_report_enabled       TINYINT(1)      NOT NULL DEFAULT 0,       -- تقرير الموظفين لصاحب المتجر: يفعّله المطوّر (018)
  pos_manager_pin          VARCHAR(160)    NULL,                     -- «رمز المدير» للتراجع عن بيع: s1:salt:sha256 (020)
  multi_device             TINYINT(1)      NOT NULL DEFAULT 0,       -- «عدة أجهزة»: كل حركة تحمل اسم من سجّلها (021)
  phone_verified_at        DATETIME        NULL,                     -- تحقق رقم الهاتف برمز يرسله المطوّر (022)
  verify_code_hash         CHAR(64)        NULL,                     -- sha256 للرمز الحالي، لا يُحفظ الرمز نفسه
  verify_code_expires_at   DATETIME        NULL,
  verify_attempts          TINYINT UNSIGNED NOT NULL DEFAULT 0,
  activated_at             DATETIME        NULL,                     -- «مفعّل»: وافق عليه المطوّر، منفصل عن المزامنة (023)
  brand_logo               MEDIUMTEXT      NULL,                     -- شعار المتجر (data URL صغير) يضعه المطوّر (024)
  brand_logo_at            DATETIME(3)     NULL,
  brand_intro              MEDIUMTEXT      NULL,                     -- صورة الترحيب بعد الدخول (025)
  brand_intro_at           DATETIME(3)     NULL,
  account_type             VARCHAR(16)     NOT NULL DEFAULT 'grocery', -- نوع الحساب: grocery | club «دفتر النادي» (026)
  last_seen_at             DATETIME(3)     NULL,                     -- آخر استخدام للتطبيق (طلب مُصادَق أو دخول) (028)
  reset_requested_at       DATETIME        NULL,                     -- طلب «نسيت كلمة المرور» من شاشة الدخول (029)
  reset_code_hash          CHAR(64)        NULL,                     -- تجزئة رمز الاستعادة، لا الرمز نفسه (029)
  reset_code_expires_at    DATETIME        NULL,
  reset_attempts           TINYINT UNSIGNED NOT NULL DEFAULT 0,
  token_version            INT UNSIGNED     NOT NULL DEFAULT 0,   -- 030: bumped on a password reset → old logins die

  created_at               DATETIME        NOT NULL,
  updated_at               DATETIME        NOT NULL,

  PRIMARY KEY (id),
  UNIQUE KEY uq_users_phone (phone)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------
-- جدول العملاء — محلي + سيرفر | قابل للتعديل + حذف ناعم
-- التفرّد على رقم الهاتف يُفرض في طبقة التطبيق (ضمن user_id و deleted_at IS NULL)
-- وليس بقيد UNIQUE صلب، حتى يتوافق مع Offline والحذف الناعم.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customers (
  id          CHAR(36)        NOT NULL,
  user_id     CHAR(36)        NOT NULL,                -- مالك السجل (عزل المستأجرين)
  name        VARCHAR(255)    NOT NULL,
  phone       VARCHAR(32)     NOT NULL,                -- مطلوب
  note        TEXT            NULL,
  role        VARCHAR(16)     NOT NULL DEFAULT 'customer', -- عميل / مورد / شريك
  debt_limit  DECIMAL(12,2)   NULL,                    -- حد الدين (ريال)، NULL = بلا حد
  reminder_days TINYINT UNSIGNED NULL,                 -- تذكير كل 3/7/14/30 يوماً
  reminder_consent TINYINT(1) NOT NULL DEFAULT 0,      -- الزبون وافق على التذكير

  created_at  DATETIME        NOT NULL,
  updated_at  DATETIME        NOT NULL,                -- آخر-كتابة-تفوز (بساعة الجهاز)
  deleted_at  DATETIME        NULL,                    -- حذف ناعم (tombstone)

  -- ساعة السيرفر: متى كتب السيرفر هذا الصف فعلياً. هذا هو مفتاح المزامنة الدلتا،
  -- وليس updated_at — لأن updated_at تأتي من ساعة الهاتف وقد تكون خاطئة.
  server_updated_at DATETIME(3) NOT NULL
    DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),
  CONSTRAINT fk_cust_user FOREIGN KEY (user_id) REFERENCES users(id),
  KEY idx_cust_user (user_id),                         -- لتسريع كل استعلام مفلتر بـ user_id
  KEY idx_cust_sync (user_id, server_updated_at)       -- لجلب "ما تغيّر بعد آخر مزامنة"
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------
-- جدول المعاملات — محلي + سيرفر | append-only (لا تعديل/حذف)
-- التصحيح يكون بإضافة معاملة عكسية، لا بتعديل القديمة.
-- لذلك لا حاجة لـ deleted_at هنا.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS transactions (
  id           CHAR(36)        NOT NULL,
  user_id      CHAR(36)        NOT NULL,               -- مالك السجل (عزل المستأجرين)
  customer_id  CHAR(36)        NOT NULL,
  type         ENUM('debt','payment') NOT NULL,        -- دَين / تسديد
  amount       DECIMAL(12,2)   NOT NULL,               -- دقّة نقدية بلا أخطاء فاصلة
  currency     VARCHAR(8)      NOT NULL DEFAULT 'YER', -- YER / SAR / USD / GOLD (جرام)
  note         TEXT            NULL,
  recorded_by  VARCHAR(80)     NULL,                       -- «الاسم · 727» (021)
  occurred_at  DATETIME        NOT NULL,               -- وقت حدوث المعاملة فعلياً (يحدده المستخدم)
  created_at   DATETIME        NOT NULL,               -- وقت الإنشاء على الهاتف
  deleted_at   DATETIME        NULL,                   -- حذفها المالك من المراقب (tombstone) — migration 006

  -- ساعة السيرفر (مفتاح المزامنة الدلتا). تتقدّم عند الحذف أيضاً حتى يصل الحذف للهواتف.
  server_updated_at DATETIME(3) NOT NULL
    DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),
  CONSTRAINT fk_txn_user FOREIGN KEY (user_id)     REFERENCES users(id),
  CONSTRAINT fk_txn_cust FOREIGN KEY (customer_id) REFERENCES customers(id),
  KEY idx_txn_user_cust (user_id, customer_id),        -- معاملات عميل معيّن
  KEY idx_txn_sync (user_id, server_updated_at)        -- جلب الجديد منذ آخر مزامنة
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------
-- إعدادات الحساب — اسم المتجر، اسم المالك، أسعار الصرف
-- مفتاح/قيمة لكل مستخدم. الدمج: آخر تعديل يفوز (updated_at).
-- تُرسل كاملة في كل مزامنة (قليلة وقصيرة)، خارج مؤشّر الدلتا.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_settings (
  user_id     CHAR(36)     NOT NULL,
  `key`       VARCHAR(64)  NOT NULL,
  value       MEDIUMTEXT   NULL,                        -- (009) دفتر التحديثات أطول من 512
  updated_at  DATETIME     NOT NULL,                   -- ساعة الهاتف (للدمج)

  -- ساعة السيرفر (لا تُستخدم في المؤشّر، لكن للتتبّع والتشخيص)
  server_updated_at DATETIME(3) NOT NULL
    DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

  PRIMARY KEY (user_id, `key`),
  CONSTRAINT fk_settings_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------
-- الأصناف — قائمة أسعار لكل جهة (لكل متجر قائمته)
-- ليست مخزوناً: السعر هو آخر سعر شراء، ولا تُحسب كميات.
-- الدمج كالعملاء: upsert بالـ UUID، آخر تعديل يفوز، حذف ناعم.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS items (
  id           CHAR(36)      NOT NULL,
  user_id      CHAR(36)      NOT NULL,               -- مالك السجل (عزل المستأجرين)
  customer_id  CHAR(36)      NOT NULL,               -- الجهة صاحبة القائمة
  name         VARCHAR(128)  NOT NULL,
  price        DECIMAL(12,2) NOT NULL DEFAULT 0,
  currency     VARCHAR(8)    NOT NULL DEFAULT 'YER',
  note         TEXT          NULL,
  created_at   DATETIME      NOT NULL,
  updated_at   DATETIME      NOT NULL,
  deleted_at   DATETIME      NULL,                   -- شاهدة حذف (تُزامَن)

  server_updated_at DATETIME(3) NOT NULL
    DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),
  CONSTRAINT fk_item_user FOREIGN KEY (user_id)     REFERENCES users(id),
  CONSTRAINT fk_item_cust FOREIGN KEY (customer_id) REFERENCES customers(id),
  KEY idx_item_user_cust (user_id, customer_id),
  KEY idx_item_sync (user_id, server_updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------
-- المجموعات — سلة محفوظة من أصناف جهة واحدة
-- ما يُشترى عادةً كل أسبوع، يُسجَّل بضغطة واحدة.
-- `lines` = JSON: [{"item_id":"…","qty":3}, …] — الخادم يخزّنها ولا يقرأ داخلها.
-- الدمج كالأصناف: upsert بالـ UUID، آخر تعديل يفوز، حذف ناعم.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS item_groups (
  id           CHAR(36)      NOT NULL,
  user_id      CHAR(36)      NOT NULL,               -- مالك السجل (عزل المستأجرين)
  customer_id  CHAR(36)      NOT NULL,               -- الجهة صاحبة المجموعة
  name         VARCHAR(128)  NOT NULL,
  lines_json   TEXT          NOT NULL,               -- أعضاء المجموعة (JSON)
                                                    -- ليس `lines`: كلمة محجوزة في MySQL
  created_at   DATETIME      NOT NULL,
  updated_at   DATETIME      NOT NULL,
  deleted_at   DATETIME      NULL,                   -- شاهدة حذف (تُزامَن)

  server_updated_at DATETIME(3) NOT NULL
    DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),
  CONSTRAINT fk_group_user FOREIGN KEY (user_id)     REFERENCES users(id),
  CONSTRAINT fk_group_cust FOREIGN KEY (customer_id) REFERENCES customers(id),
  KEY idx_group_user_cust (user_id, customer_id),
  KEY idx_group_sync (user_id, server_updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------
-- اشتراكات النادي — الباقة وتواريخها؛ المبلغ نفسه حركة دين في الدفتر (027)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS club_subscriptions (
  id              CHAR(36)      NOT NULL,
  user_id         CHAR(36)      NOT NULL,
  customer_id     CHAR(36)      NOT NULL,
  package_name    VARCHAR(80)   NOT NULL,
  days            SMALLINT      NOT NULL,
  list_price      DECIMAL(12,2) NOT NULL,
  price           DECIMAL(12,2) NOT NULL,
  currency        VARCHAR(8)    NOT NULL DEFAULT 'YER',
  start_date      DATE          NOT NULL,
  end_date        DATE          NOT NULL,
  transaction_id  CHAR(36)      NULL,
  note            VARCHAR(255)  NULL,
  created_at      DATETIME      NOT NULL,
  updated_at      DATETIME      NOT NULL,
  deleted_at      DATETIME      NULL,

  server_updated_at DATETIME(3) NOT NULL
    DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),
  CONSTRAINT fk_csub_user FOREIGN KEY (user_id)     REFERENCES users(id),
  CONSTRAINT fk_csub_cust FOREIGN KEY (customer_id) REFERENCES customers(id),
  KEY idx_csub_user_cust (user_id, customer_id),
  KEY idx_csub_sync (user_id, server_updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------
-- العُهد — من استلم، وهل بأمر المرسل، وسلف المتجر من المجموع (031)
-- المبلغ نفسه (حوالة / إيجار / صرف) حركة في دفتر صاحب العهدة
-- ------------------------------------------------------------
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
  deleted_at      DATETIME      NULL,                -- حذف من المراقب (032)

  server_updated_at DATETIME(3) NOT NULL
    DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),
  CONSTRAINT fk_ohda_user    FOREIGN KEY (user_id)    REFERENCES users(id),
  CONSTRAINT fk_ohda_trustee FOREIGN KEY (trustee_id) REFERENCES customers(id),
  KEY idx_ohda_user_trustee (user_id, trustee_id),
  KEY idx_ohda_user_counterpart (user_id, counterpart_id),
  KEY idx_ohda_sync (user_id, server_updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------
-- المرفقات — ملف مرتبط بحركة (صورة منتج، صورة فاتورة، إثبات دفع)
-- السجل (الوصف) يُزامَن كبقية الجداول؛ أما البايتات فتُخزَّن على القرص
-- تحت ATTACH_DIR عبر routes/attachments.ts، لا داخل هذا الصف.
-- حذف ناعم عبر deleted_at، ودلتا عبر server_updated_at.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS attachments (
  id              CHAR(36)      NOT NULL,
  user_id         CHAR(36)      NOT NULL,              -- المالك (عزل المستأجرين)
  transaction_id  CHAR(36)      NOT NULL,              -- الحركة المرتبطة
  mime            VARCHAR(100)  NOT NULL,
  filename        VARCHAR(255)  NOT NULL DEFAULT '',
  size            INT           NOT NULL DEFAULT 0,
  created_at      DATETIME      NOT NULL,
  deleted_at      DATETIME      NULL,                  -- شاهدة حذف (تُزامَن)

  server_updated_at DATETIME(3) NOT NULL
    DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),
  CONSTRAINT fk_att_user FOREIGN KEY (user_id)        REFERENCES users(id),
  CONSTRAINT fk_att_txn  FOREIGN KEY (transaction_id) REFERENCES transactions(id),
  KEY idx_att_user_txn (user_id, transaction_id),
  KEY idx_att_sync (user_id, server_updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- نقطة البيع (012): تُزامَن عبر /pos-sync، منفصلة عن دفتر الديون ----
CREATE TABLE IF NOT EXISTS pos_products (
  id          CHAR(36)     NOT NULL,
  user_id     CHAR(36)     NOT NULL,
  name        VARCHAR(255) NOT NULL,
  code        CHAR(13)     NOT NULL,              -- EAN-13, issued once, never edited
  price       BIGINT       NOT NULL DEFAULT 0,    -- minor units
  daily       TINYINT(1)   NOT NULL DEFAULT 1,    -- 0 = stock that carries over between days (013)
  created_at  DATETIME(3)  NOT NULL,
  updated_at  DATETIME(3)  NOT NULL,
  deleted_at  DATETIME(3)  NULL,                  -- tombstone (synced)
  server_updated_at DATETIME(3) NOT NULL
    DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_pos_product_code (user_id, code),
  KEY idx_pos_product_sync (user_id, server_updated_at),
  CONSTRAINT fk_pos_product_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Add-only: what was baked (a negative qty is a correction).
CREATE TABLE IF NOT EXISTS pos_baked (
  id          CHAR(36)    NOT NULL,
  user_id     CHAR(36)    NOT NULL,
  product_id  CHAR(36)    NOT NULL,
  day         CHAR(10)    NOT NULL,
  qty         INT         NOT NULL,
  created_at  DATETIME(3) NOT NULL,
  server_updated_at DATETIME(3) NOT NULL
    DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_pos_baked_sync (user_id, server_updated_at),
  KEY idx_pos_baked_day (user_id, day),
  CONSTRAINT fk_pos_baked_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Add-only: one row per sale (qty 1, or -1 for a take-back), at the price it
-- was made at.
CREATE TABLE IF NOT EXISTS pos_sales (
  id          CHAR(36)    NOT NULL,
  user_id     CHAR(36)    NOT NULL,
  staff_id    CHAR(36)    NULL,                    -- who sold it (server-set); NULL = owner / older
  product_id  CHAR(36)    NOT NULL,
  day         CHAR(10)    NOT NULL,
  qty         INT         NOT NULL,
  price       BIGINT      NOT NULL,               -- minor units, at the time
  created_at  DATETIME(3) NOT NULL,
  server_updated_at DATETIME(3) NOT NULL
    DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_pos_sales_sync (user_id, server_updated_at),
  KEY idx_pos_sales_day (user_id, day),
  KEY idx_pos_sales_staff (user_id, staff_id, day),
  CONSTRAINT fk_pos_sales_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A day whose baked quantities were submitted. Last-write-wins by updated_at.
CREATE TABLE IF NOT EXISTS pos_day_lock (
  user_id     CHAR(36)    NOT NULL,
  day         CHAR(10)    NOT NULL,
  locked_at   DATETIME(3) NULL,                   -- NULL = reopened for a correction
  reopened    INT         NOT NULL DEFAULT 0,
  updated_at  DATETIME(3) NOT NULL,
  server_updated_at DATETIME(3) NOT NULL
    DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (user_id, day),
  KEY idx_pos_lock_sync (user_id, server_updated_at),
  CONSTRAINT fk_pos_lock_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- POS staff (014): their own login, the owner's POS data ----
CREATE TABLE IF NOT EXISTS pos_staff (
  id             CHAR(36)     NOT NULL,
  owner_id       CHAR(36)     NOT NULL,
  name           VARCHAR(100) NOT NULL,
  phone          VARCHAR(32)  NOT NULL,
  role           ENUM('admin','cashier','adder') NOT NULL,
  permissions    VARCHAR(500) NOT NULL DEFAULT '[]',      -- JSON array, see pos/permissions.ts (015)
  password_hash  VARCHAR(255) NOT NULL,
  token_version  INT          NOT NULL DEFAULT 0,
  failed_logins TINYINT UNSIGNED NOT NULL DEFAULT 0, -- wrong passwords in a row (019)
  locked_at   DATETIME(3) NULL,                    -- locked after 4; cleared by a new password
  disabled_at    DATETIME(3)  NULL,
  created_at     DATETIME(3)  NOT NULL,
  updated_at     DATETIME(3)  NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_pos_staff_phone (phone),
  KEY idx_pos_staff_owner (owner_id),
  CONSTRAINT fk_pos_staff_owner FOREIGN KEY (owner_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- POS notes (016) ----
CREATE TABLE IF NOT EXISTS pos_notes (
  id               CHAR(36)      NOT NULL,
  user_id          CHAR(36)      NOT NULL,              -- the OWNER (the shop)
  author_staff_id  CHAR(36)      NULL,                  -- NULL = written by the owner
  author_name      VARCHAR(100)  NOT NULL DEFAULT '',   -- set by the SERVER, never by the phone
  day              CHAR(10)      NOT NULL,              -- the shop's local day
  body             VARCHAR(1000) NOT NULL,
  edited_at        DATETIME(3)   NULL,          -- last edit (editor's clock); NULL = never edited (019)
  created_at       DATETIME(3)   NOT NULL,
  updated_at       DATETIME(3)   NOT NULL,
  deleted_at       DATETIME(3)   NULL,                  -- tombstone (owner only)
  server_updated_at DATETIME(3)  NOT NULL
    DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_pos_notes_sync (user_id, server_updated_at),
  CONSTRAINT fk_pos_notes_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row per POS staff sign-in (the owner's report per cashier).
CREATE TABLE IF NOT EXISTS pos_staff_sessions (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_id   CHAR(36)    NOT NULL,
  staff_id   CHAR(36)    NOT NULL,
  login_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  logout_at  DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY idx_pos_sessions_staff (owner_id, staff_id, login_at),
  CONSTRAINT fk_pos_sessions_owner FOREIGN KEY (owner_id) REFERENCES users(id),
  CONSTRAINT fk_pos_sessions_staff FOREIGN KEY (staff_id) REFERENCES pos_staff(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Private chat: owner ↔ one staff member (020). Online only, text only.
CREATE TABLE IF NOT EXISTS pos_messages (
  id          CHAR(36)      NOT NULL,
  owner_id    CHAR(36)      NOT NULL,
  staff_id    CHAR(36)      NOT NULL,
  from_staff  TINYINT(1)    NOT NULL,
  body        VARCHAR(1000) NOT NULL,
  created_at  DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  read_at     DATETIME(3)   NULL,
  PRIMARY KEY (id),
  KEY idx_pos_messages_thread (owner_id, staff_id, created_at),
  CONSTRAINT fk_pos_messages_owner FOREIGN KEY (owner_id) REFERENCES users(id),
  CONSTRAINT fk_pos_messages_staff FOREIGN KEY (staff_id) REFERENCES pos_staff(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
