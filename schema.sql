-- ============================================================
--  Moon Rock® — PostgreSQL Database Schema
--  Database : moonrock_db
--  Run with : psql -U postgres -f schema.sql
-- ============================================================

-- Create the database (run once, outside a transaction)
-- CREATE DATABASE moonrock_db;
-- CREATE USER moonrock_user WITH ENCRYPTED PASSWORD 'your_strong_password_here';
-- GRANT ALL PRIVILEGES ON DATABASE moonrock_db TO moonrock_user;

\c moonrock_db;

-- ── Extensions ───────────────────────────────────────────────
CREATE EXTENSION IF NOT EXISTS "pgcrypto";   -- for gen_random_uuid() if needed

-- ============================================================
--  TABLE: sample_requests
--  Stores every form submission from the website modal
-- ============================================================
CREATE TABLE IF NOT EXISTS sample_requests (
    id             SERIAL PRIMARY KEY,
    name           VARCHAR(150)  NOT NULL,
    email          VARCHAR(255)  NOT NULL,
    company        VARCHAR(200)  NOT NULL,
    phone          VARCHAR(30),
    project_type   VARCHAR(100),
    message        TEXT,
    status         VARCHAR(20)   NOT NULL DEFAULT 'new'
                     CHECK (status IN ('new', 'contacted', 'closed')),
    submitted_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

-- Auto-update updated_at on every row change
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_sample_requests_updated_at
BEFORE UPDATE ON sample_requests
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── Indexes ──────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_requests_email        ON sample_requests (email);
CREATE INDEX IF NOT EXISTS idx_requests_status       ON sample_requests (status);
CREATE INDEX IF NOT EXISTS idx_requests_submitted_at ON sample_requests (submitted_at DESC);

-- ============================================================
--  TABLE: admin_users
--  For a future admin dashboard to manage leads
-- ============================================================
CREATE TABLE IF NOT EXISTS admin_users (
    id             SERIAL PRIMARY KEY,
    username       VARCHAR(80)   UNIQUE NOT NULL,
    email          VARCHAR(255)  UNIQUE NOT NULL,
    password_hash  TEXT          NOT NULL,    -- bcrypt hash (never store plain text)
    role           VARCHAR(20)   NOT NULL DEFAULT 'staff'
                     CHECK (role IN ('admin', 'staff')),
    created_at     TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    last_login_at  TIMESTAMPTZ
);

-- ============================================================
--  TABLE: page_analytics
--  Optional: lightweight hit counter per section/event
-- ============================================================
CREATE TABLE IF NOT EXISTS page_analytics (
    id         BIGSERIAL PRIMARY KEY,
    event      VARCHAR(80)   NOT NULL,   -- e.g. 'modal_open', 'tab_embankments'
    referrer   TEXT,
    user_agent TEXT,
    ip_hash    VARCHAR(64),              -- SHA-256 of IP (privacy-safe)
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_analytics_event       ON page_analytics (event);
CREATE INDEX IF NOT EXISTS idx_analytics_recorded_at ON page_analytics (recorded_at DESC);

-- ============================================================
--  SEED: default admin user (change password immediately!)
--  Password below is bcrypt hash of "Admin@123"
-- ============================================================
INSERT INTO admin_users (username, email, password_hash, role)
VALUES (
  'admin',
  'info@prosift.com',
  '$2b$10$Wz5Uz1SJT0jDQ.Kw6Qz5CuV1XoXGyvIRV8sT3JkLKGkMl3v1Jw5oS',
  'admin'
) ON CONFLICT DO NOTHING;

-- ============================================================
--  VIEWS (handy for reporting)
-- ============================================================

-- Daily request counts for the last 30 days
CREATE OR REPLACE VIEW v_daily_requests AS
SELECT
    DATE(submitted_at AT TIME ZONE 'Asia/Kolkata') AS day,
    COUNT(*)                                         AS total,
    COUNT(*) FILTER (WHERE status = 'new')           AS pending,
    COUNT(*) FILTER (WHERE status = 'contacted')     AS contacted,
    COUNT(*) FILTER (WHERE status = 'closed')        AS closed
FROM sample_requests
WHERE submitted_at >= NOW() - INTERVAL '30 days'
GROUP BY day
ORDER BY day DESC;

-- Project type breakdown
CREATE OR REPLACE VIEW v_requests_by_project AS
SELECT
    COALESCE(project_type, 'Not specified') AS project_type,
    COUNT(*) AS total
FROM sample_requests
GROUP BY project_type
ORDER BY total DESC;

-- ============================================================
--  Grant permissions to the app user
-- ============================================================
GRANT SELECT, INSERT, UPDATE ON sample_requests  TO moonrock_user;
GRANT SELECT, INSERT, UPDATE ON admin_users       TO moonrock_user;
GRANT SELECT, INSERT         ON page_analytics    TO moonrock_user;
GRANT USAGE, SELECT          ON ALL SEQUENCES IN SCHEMA public TO moonrock_user;
GRANT SELECT                 ON v_daily_requests      TO moonrock_user;
GRANT SELECT                 ON v_requests_by_project TO moonrock_user;
