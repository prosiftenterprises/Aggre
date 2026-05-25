/**
 * Moon Rock® — Backend Server
 * Stack : Node.js + Express
 * Install: npm install express cors nodemailer pg dotenv
 * Run    : node server.js   (or: npx nodemon server.js)
 */

require('dotenv').config();
const express    = require('express');
const cors       = require('cors');
const nodemailer = require('nodemailer');
const { Pool }   = require('pg');
const path       = require('path');

const app  = express();
const PORT = process.env.PORT || 3000;

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json());

// Serve the frontend (index.html + assets) from ../frontend
app.use(express.static(path.join(__dirname, '../frontend')));

// ── PostgreSQL connection pool ────────────────────────────────────────────────
const db = new Pool({
  host:     process.env.DB_HOST     || 'localhost',
  port:     parseInt(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME     || 'moonrock_db',
  user:     process.env.DB_USER     || 'moonrock_user',
  password: process.env.DB_PASSWORD || '',
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
});

// ── Email transporter (SMTP via Gmail / any SMTP) ────────────────────────────
const mailer = nodemailer.createTransport({
  host:   process.env.SMTP_HOST || 'smtp.gmail.com',
  port:   parseInt(process.env.SMTP_PORT) || 587,
  secure: false,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

// ── Input validation helper ──────────────────────────────────────────────────
function validateRequest(body) {
  const { name, email, company } = body;
  if (!name    || name.trim().length < 2)    return 'Full name is required.';
  if (!company || company.trim().length < 2) return 'Company name is required.';
  if (!email   || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Valid email is required.';
  return null;
}

// ── POST /api/submit-request ─────────────────────────────────────────────────
app.post('/api/submit-request', async (req, res) => {
  const { name, email, company, phone, project, message } = req.body;

  // Validate
  const validationError = validateRequest(req.body);
  if (validationError) {
    return res.status(400).json({ success: false, error: validationError });
  }

  try {
    // 1. Save to database
    const result = await db.query(
      `INSERT INTO sample_requests
         (name, email, company, phone, project_type, message)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, submitted_at`,
      [name.trim(), email.trim().toLowerCase(), company.trim(), phone || null, project || null, message || null]
    );
    const { id, submitted_at } = result.rows[0];

    // 2. Send notification email to Prosift team
    await mailer.sendMail({
      from:    `"Moon Rock Website" <${process.env.SMTP_USER}>`,
      to:      process.env.NOTIFY_EMAIL || 'info@prosift.com',
      subject: `New Sample/Quote Request — ${company} [#${id}]`,
      html: `
        <h2>New Request Received (#${id})</h2>
        <table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px;">
          <tr><td style="padding:6px 12px;font-weight:bold;">Name</td><td style="padding:6px 12px;">${name}</td></tr>
          <tr><td style="padding:6px 12px;font-weight:bold;">Company</td><td style="padding:6px 12px;">${company}</td></tr>
          <tr><td style="padding:6px 12px;font-weight:bold;">Email</td><td style="padding:6px 12px;"><a href="mailto:${email}">${email}</a></td></tr>
          <tr><td style="padding:6px 12px;font-weight:bold;">Phone</td><td style="padding:6px 12px;">${phone || '—'}</td></tr>
          <tr><td style="padding:6px 12px;font-weight:bold;">Project Type</td><td style="padding:6px 12px;">${project || '—'}</td></tr>
          <tr><td style="padding:6px 12px;font-weight:bold;">Message</td><td style="padding:6px 12px;">${message || '—'}</td></tr>
          <tr><td style="padding:6px 12px;font-weight:bold;">Submitted At</td><td style="padding:6px 12px;">${new Date(submitted_at).toLocaleString('en-IN', {timeZone:'Asia/Kolkata'})}</td></tr>
        </table>
      `,
    });

    // 3. Send confirmation email to the requester
    await mailer.sendMail({
      from:    `"Moon Rock by Prosift" <${process.env.SMTP_USER}>`,
      to:      email,
      subject: 'We received your request — Moon Rock®',
      html: `
        <p>Dear ${name},</p>
        <p>Thank you for reaching out to us about <strong>Moon Rock®</strong>!</p>
        <p>We have received your request (Reference #${id}) and our technical team will get back to you within <strong>24 hours</strong>.</p>
        <p>If you need immediate assistance, please contact us at <a href="mailto:info@prosift.com">info@prosift.com</a>.</p>
        <br>
        <p>Best regards,<br><strong>Prosift Enterprises Private Limited</strong><br>
        No. 7, 2nd Floor, 7th West Cross Street, Shenoy Nagar, Chennai – 600030</p>
      `,
    });

    return res.status(201).json({ success: true, id, submitted_at });

  } catch (err) {
    console.error('❌ submit-request error:', err.message);
    return res.status(500).json({ success: false, error: 'Internal server error. Please try again.' });
  }
});

// ── GET /api/requests  (admin — protect with auth middleware in production) ──
app.get('/api/requests', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, name, email, company, phone, project_type, message, status, submitted_at
       FROM sample_requests
       ORDER BY submitted_at DESC
       LIMIT 200`
    );
    res.json({ success: true, count: rows.length, data: rows });
  } catch (err) {
    console.error('❌ GET /api/requests error:', err.message);
    res.status(500).json({ success: false, error: 'Database error.' });
  }
});

// ── PATCH /api/requests/:id/status  (mark as contacted / closed) ─────────────
app.patch('/api/requests/:id/status', async (req, res) => {
  const { id } = req.params;
  const { status } = req.body; // 'new' | 'contacted' | 'closed'
  const allowed = ['new', 'contacted', 'closed'];
  if (!allowed.includes(status)) return res.status(400).json({ error: 'Invalid status.' });
  try {
    await db.query('UPDATE sample_requests SET status = $1 WHERE id = $2', [status, id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ── Health check ──────────────────────────────────────────────────────────────
app.get('/api/health', (_, res) => res.json({ status: 'ok', time: new Date() }));

// ── Catch-all: serve frontend for all other routes ───────────────────────────
app.get('*', (_, res) => {
  res.sendFile(path.join(__dirname, '../frontend/index.html'));
});

// ── Start server ──────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`✅ Moon Rock server running at http://localhost:${PORT}`);
});
