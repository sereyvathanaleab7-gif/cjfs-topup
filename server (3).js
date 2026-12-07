const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'cjfs2026';

// កំណត់ទីតាំងរក្សាទុកទិន្នន័យ (គាំទ្រ DATA_DIR env សម្រាប់ Render Persistent Disk ឬប្រើ ./data ជាលំនាំដើម)
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(ORDERS_FILE)) {
  fs.writeFileSync(ORDERS_FILE, '[]', 'utf8');
}
if (!fs.existsSync(SETTINGS_FILE)) {
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify({ khqrString: '' }, null, 2), 'utf8');
}

function readOrders() {
  try {
    const raw = fs.readFileSync(ORDERS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error('Error reading orders.json:', err);
    return [];
  }
}

function writeOrders(orders) {
  const tempFile = `${ORDERS_FILE}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(orders, null, 2), 'utf8');
  fs.renameSync(tempFile, ORDERS_FILE);
}

function readSettings() {
  try {
    const raw = fs.readFileSync(SETTINGS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : { khqrString: '' };
  } catch (err) {
    console.error('Error reading settings.json:', err);
    return { khqrString: '' };
  }
}

function writeSettings(settings) {
  const tempFile = `${SETTINGS_FILE}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(settings, null, 2), 'utf8');
  fs.renameSync(tempFile, SETTINGS_FILE);
}

// ទាញយក KHQR String ពិតរបស់អ្នក (អាទិភាព: settings.json ដែលកំណត់ក្នុង Admin > env KHQR_STRING)
function getActiveKhqrString() {
  const saved = String(readSettings().khqrString || '').trim();
  if (saved) return saved;
  return String(process.env.KHQR_STRING || '').trim();
}

function validateKhqrString(str) {
  const clean = String(str || '').trim();
  if (!clean) {
    return { valid: false, message: 'សូមបញ្ចូល KHQR string របស់អ្នក' };
  }
  if (!clean.startsWith('000201')) {
    return { valid: false, message: 'ទម្រង់ KHQR string មិនត្រឹមត្រូវ (ត្រូវចាប់ផ្តើមដោយ 000201)' };
  }
  if (clean.length < 30) {
    return { valid: false, message: 'KHQR string ខ្លីពេក មិនគ្រប់ទម្រង់ EMVCo/Bakong' };
  }
  return { valid: true, value: clean };
}

// មុខងារបង្កើត Dynamic KHQR ដោយបញ្ចូលតម្លៃទឹកប្រាក់ (Tag 54) និងគណនា CRC16 (Tag 63) ឡើងវិញដោយស្វ័យប្រវត្តិ
// ដើម្បីឲ្យ App ធនាគារ (ABA, ACLEDA, Wing, Bakong...) ស្កេនចេញចំនួនលុយត្រូវតាមកញ្ចប់ភ្លាមៗ
function crc16ccitt(str) {
  let crc = 0xFFFF;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xFFFF;
      } else {
        crc = (crc << 1) & 0xFFFF;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function parseEmvTlvs(emvString) {
  const items = [];
  let idx = 0;
  while (idx + 4 <= emvString.length) {
    const tag = emvString.slice(idx, idx + 2);
    const len = parseInt(emvString.slice(idx + 2, idx + 4), 10);
    if (Number.isNaN(len) || idx + 4 + len > emvString.length) {
      return null;
    }
    const val = emvString.slice(idx + 4, idx + 4 + len);
    items.push({ tag, val });
    idx += 4 + len;
  }
  return idx === emvString.length ? items : null;
}

function buildDynamicKhqr(baseKhqr, amount) {
  const tlvs = parseEmvTlvs(baseKhqr);
  if (!tlvs || !amount || Number(amount) <= 0) {
    return baseKhqr;
  }

  const formattedAmount = Number(amount).toFixed(2);
  const amountTag = {
    tag: '54',
    val: formattedAmount
  };

  const filtered = [];
  let insertedAmount = false;

  for (const item of tlvs) {
    if (item.tag === '63') continue; // ដក CRC ចាស់ចេញដើម្បីគណនាថ្មី
    if (item.tag === '01') {
      // 11 = Static, 12 = Dynamic (មានភ្ជាប់ចំនួនទឹកប្រាក់)
      filtered.push({ tag: '01', val: '12' });
      continue;
    }
    if (item.tag === '54') {
      filtered.push(amountTag);
      insertedAmount = true;
      continue;
    }
    if (!insertedAmount && parseInt(item.tag, 10) > 54) {
      filtered.push(amountTag);
      insertedAmount = true;
    }
    filtered.push(item);
  }

  if (!insertedAmount) {
    filtered.push(amountTag);
  }

  const bodyWithoutCrc = filtered
    .map((item) => `${item.tag}${String(item.val.length).padStart(2, '0')}${item.val}`)
    .join('') + '6304';

  const crc = crc16ccitt(bodyWithoutCrc);
  return `${bodyWithoutCrc}${crc}`;
}

const ALLOWED_REGIONS = ['SG', 'TH', 'VN', 'MY', 'ID', 'PH'];
const ALLOWED_PAYMENTS = ['KHQR', 'ABA', 'WING', 'ACLEDA', 'CARD'];

// កញ្ចប់ Diamonds & Membership តាមតម្លៃទីផ្សារស្តង់ដារ (SG Region / Cambodia Retail)
const PACKAGES = [
  { id: 'pkg_25', name: '25 Diamonds', diamonds: 25, price: 0.25, category: 'diamonds' },
  { id: 'pkg_50', name: '50 Diamonds', diamonds: 50, price: 0.49, category: 'diamonds' },
  { id: 'pkg_100', name: '100 Diamonds', diamonds: 100, price: 0.89, category: 'diamonds' },
  { id: 'pkg_210', name: '210 Diamonds', diamonds: 210, price: 1.85, category: 'diamonds' },
  { id: 'pkg_310', name: '310 Diamonds', diamonds: 310, price: 2.65, category: 'diamonds' },
  { id: 'pkg_520', name: '520 Diamonds', diamonds: 520, price: 4.45, category: 'diamonds' },
  { id: 'pkg_1060', name: '1060 Diamonds', diamonds: 1060, price: 8.85, category: 'diamonds' },
  { id: 'pkg_2180', name: '2180 Diamonds', diamonds: 2180, price: 17.90, category: 'diamonds' },
  { id: 'pkg_5600', name: '5600 Diamonds', diamonds: 5600, price: 44.50, category: 'diamonds' },
  { id: 'pkg_weekly_lite', name: 'Weekly Lite Membership (100 💎)', diamonds: 100, price: 0.45, category: 'membership' },
  { id: 'pkg_weekly', name: 'Weekly Membership (450 💎)', diamonds: 450, price: 1.55, category: 'membership' },
  { id: 'pkg_monthly', name: 'Monthly Membership (2600 💎)', diamonds: 2600, price: 7.69, category: 'membership' },
  { id: 'pkg_levelup', name: 'Level Up Pass (800 💎)', diamonds: 800, price: 1.65, category: 'pass' },
  { id: 'pkg_booyah_pass', name: 'Booyah Pass Card', diamonds: 600, price: 2.95, category: 'pass' }
];

const PACKAGE_MAP = Object.fromEntries(PACKAGES.map((p) => [p.id, p]));

// កំណត់ព័ត៌មានគណនីទទួលប្រាក់សម្រាប់បង្ហាញលើ QR & Receipt
const MERCHANT_INFO = {
  storeName: 'CJFS FREE FIRE TOP-UP (SG)',
  accountName: 'CJFS TOPUP SERVICE',
  accountId: '070826532',
  currency: 'USD'
};

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    hasKhqr: Boolean(getActiveKhqrString()),
    accountId: MERCHANT_INFO.accountId,
    totalOrders: readOrders().length
  });
});

app.get('/api/khqr-status', (req, res) => {
  const active = getActiveKhqrString();
  res.json({
    success: true,
    hasKhqr: Boolean(active),
    accountId: MERCHANT_INFO.accountId,
    accountName: MERCHANT_INFO.accountName,
    storeName: MERCHANT_INFO.storeName
  });
});

app.get('/api/packages', (req, res) => {
  res.json({
    success: true,
    merchant: MERCHANT_INFO,
    hasRealKhqr: Boolean(getActiveKhqrString()),
    packages: PACKAGES
  });
});

app.post('/api/admin/login', (req, res) => {
  const { password } = req.body || {};
  if (!password || password !== ADMIN_PASSWORD) {
    return res.status(401).json({ success: false, message: 'លេខសម្ងាត់ Admin មិនត្រឹមត្រូវ' });
  }
  return res.json({ success: true, message: 'Authenticated' });
});

// Admin API សម្រាប់មើល និងកំណត់ KHQR String ពិតរបស់អ្នក
app.get('/api/admin/khqr', (req, res) => {
  const adminKey = req.headers['x-admin-password'];
  if (!adminKey || adminKey !== ADMIN_PASSWORD) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }
  const active = getActiveKhqrString();
  const samplePreviewUrl = active
    ? `https://api.qrserver.com/v1/create-qr-code/?size=220x220&ecc=M&data=${encodeURIComponent(active)}`
    : '';
  return res.json({
    success: true,
    configured: Boolean(active),
    accountId: MERCHANT_INFO.accountId,
    khqrString: active,
    samplePreviewUrl
  });
});

app.post('/api/admin/khqr', (req, res) => {
  const adminKey = req.headers['x-admin-password'];
  if (!adminKey || adminKey !== ADMIN_PASSWORD) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }

  const check = validateKhqrString(req.body?.khqrString);
  if (!check.valid) {
    return res.status(400).json({ success: false, message: check.message });
  }

  const settings = readSettings();
  settings.khqrString = check.value;
  settings.updatedAt = new Date().toISOString();
  writeSettings(settings);

  return res.json({
    success: true,
    message: 'បានរក្សាទុក KHQR String ពិតរបស់អ្នកដោយជោគជ័យ!',
    khqrString: check.value
  });
});

function validateTopUpPayload(body) {
  const errors = [];
  const playerId = String(body.playerId || '').trim();
  const region = String(body.region || 'SG').trim().toUpperCase();
  const packageId = String(body.packageId || '').trim();
  const paymentMethod = String(body.paymentMethod || '').trim().toUpperCase();

  if (!/^\d{5,20}$/.test(playerId)) {
    errors.push('Player UID ត្រូវតែជាលេខ ពី 5 ទៅ 20 ខ្ទង់');
  }
  if (!ALLOWED_REGIONS.includes(region)) {
    errors.push(`Region មិនត្រឹមត្រូវ (អនុញ្ញាតតែ: ${ALLOWED_REGIONS.join(', ')})`);
  }

  const selectedPkg = PACKAGE_MAP[packageId];
  let diamonds = Number(body.diamonds);
  let price = Number(body.price);
  let packageName = packageId;

  if (selectedPkg) {
    diamonds = selectedPkg.diamonds;
    price = selectedPkg.price;
    packageName = selectedPkg.name;
  } else {
    if (!packageId) errors.push('សូមជ្រើសរើសកញ្ចប់');
    if (!Number.isInteger(diamonds) || diamonds <= 0) {
      errors.push('diamonds ត្រូវតែជាចំនួនគត់ធំជាង 0');
    }
    if (Number.isNaN(price) || price <= 0) {
      errors.push('price ត្រូវតែជាតម្លៃលេខធំជាង 0');
    }
  }

  if (!ALLOWED_PAYMENTS.includes(paymentMethod)) {
    errors.push(`វិធីបង់ប្រាក់មិនត្រឹមត្រូវ (អនុញ្ញាតតែ: ${ALLOWED_PAYMENTS.join(', ')})`);
  }

  return {
    isValid: errors.length === 0,
    errors,
    data: { playerId, region, packageId, packageName, diamonds, price, paymentMethod },
  };
}

function buildPaymentAndReceipt(order) {
  const baseKhqr = getActiveKhqrString();
  let qrPayload = '';
  let isRealKhqr = false;

  if (baseKhqr) {
    // បង្កើត KHQR ពិតដែលភ្ជាប់តម្លៃទឹកប្រាក់ order.price ដោយស្វ័យប្រវត្តិ (ស្កេនបានក្នុង ABA, ACLEDA, Wing, Bakong...)
    qrPayload = buildDynamicKhqr(baseKhqr, order.price);
    isRealKhqr = true;
  } else {
    // Fallback ករណីមិនទាន់បានកំណត់ KHQR_STRING
    qrPayload = JSON.stringify({
      provider: order.paymentMethod,
      merchant: MERCHANT_INFO.storeName,
      accountName: MERCHANT_INFO.accountName,
      accountId: MERCHANT_INFO.accountId,
      orderId: order.orderId,
      playerId: order.playerId,
      region: order.region,
      amount: order.price,
      currency: MERCHANT_INFO.currency
    });
  }

  const qrImageUrl = `https://api.qrserver.com/v1/create-qr-code/?size=280x280&ecc=M&margin=8&data=${encodeURIComponent(qrPayload)}`;

  const receipt = {
    receiptNo: `RCP-${order.orderId.replace('ORD-', '')}`,
    orderId: order.orderId,
    issuedAt: order.createdAt,
    storeName: MERCHANT_INFO.storeName,
    accountName: MERCHANT_INFO.accountName,
    accountId: MERCHANT_INFO.accountId,
    playerId: order.playerId,
    region: order.region,
    packageId: order.packageId,
    packageName: order.packageName || `${order.diamonds} Diamonds`,
    diamonds: order.diamonds,
    paymentMethod: order.paymentMethod,
    amount: Number(order.price).toFixed(2),
    currency: MERCHANT_INFO.currency,
    status: order.status
  };

  const bankAccount = {
    accountId: MERCHANT_INFO.accountId,
    accountName: MERCHANT_INFO.accountName,
    storeName: MERCHANT_INFO.storeName,
    currency: MERCHANT_INFO.currency
  };

  return { qrPayload, qrImageUrl, isRealKhqr, bankAccount, receipt };
}

app.post('/api/topup', (req, res) => {
  const { isValid, errors, data } = validateTopUpPayload(req.body || {});
  if (!isValid) {
    return res.status(400).json({
      success: false,
      message: 'ទិន្នន័យបញ្ជាទិញមិនត្រឹមត្រូវ',
      errors,
    });
  }

  const orders = readOrders();
  const newOrder = {
    orderId: `ORD-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    ...data,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };

  orders.unshift(newOrder);
  writeOrders(orders);

  const payment = buildPaymentAndReceipt(newOrder);

  return res.status(201).json({
    success: true,
    message: 'បានបង្កើតការបញ្ជាទិញ Top-Up ដោយជោគជ័យ',
    order: newOrder,
    isRealKhqr: payment.isRealKhqr,
    bankAccount: payment.bankAccount,
    qrImageUrl: payment.qrImageUrl,
    qrPayload: payment.qrPayload,
    receipt: payment.receipt,
  });
});

app.get('/api/orders/track/:orderId', (req, res) => {
  const targetId = String(req.params.orderId || '').trim().toUpperCase();
  if (!targetId) {
    return res.status(400).json({ success: false, message: 'សូមបញ្ចូល Order ID' });
  }

  const orders = readOrders();
  const order = orders.find((item) => item.orderId.toUpperCase() === targetId);
  if (!order) {
    return res.status(404).json({ success: false, message: 'រកមិនឃើញលេខ Order ID នេះទេ' });
  }

  const payment = buildPaymentAndReceipt(order);

  return res.json({
    success: true,
    order: {
      orderId: order.orderId,
      playerId: order.playerId,
      region: order.region,
      packageName: order.packageName || `${order.diamonds} Diamonds`,
      diamonds: order.diamonds,
      price: order.price,
      paymentMethod: order.paymentMethod,
      status: order.status,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt || null,
    },
    isRealKhqr: payment.isRealKhqr,
    bankAccount: payment.bankAccount,
    qrImageUrl: payment.qrImageUrl,
    qrPayload: payment.qrPayload,
    receipt: payment.receipt,
  });
});

app.get('/api/orders', (req, res) => {
  const adminKey = req.headers['x-admin-password'];
  if (!adminKey || adminKey !== ADMIN_PASSWORD) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }

  let orders = readOrders();
  const query = String(req.query.q || '').trim().toUpperCase();
  const statusFilter = String(req.query.status || '').trim().toLowerCase();

  if (query) {
    orders = orders.filter(
      (o) =>
        o.orderId.toUpperCase().includes(query) ||
        o.playerId.toUpperCase().includes(query)
    );
  }
  if (statusFilter && ['pending', 'completed', 'cancelled'].includes(statusFilter)) {
    orders = orders.filter((o) => o.status === statusFilter);
  }

  return res.json({ success: true, total: orders.length, orders });
});

app.get('/api/orders/export', (req, res) => {
  const adminKey = req.headers['x-admin-password'];
  if (!adminKey || adminKey !== ADMIN_PASSWORD) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }
  const orders = readOrders();
  res.setHeader('Content-Disposition', `attachment; filename="cjfs-orders-backup-${Date.now()}.json"`);
  res.setHeader('Content-Type', 'application/json');
  return res.send(JSON.stringify(orders, null, 2));
});

app.patch('/api/orders/:orderId/status', (req, res) => {
  const adminKey = req.headers['x-admin-password'];
  if (!adminKey || adminKey !== ADMIN_PASSWORD) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }

  const allowedStatuses = ['pending', 'completed', 'cancelled'];
  const nextStatus = String(req.body?.status || '').toLowerCase();
  if (!allowedStatuses.includes(nextStatus)) {
    return res.status(400).json({
      success: false,
      message: `status ត្រូវតែជា ${allowedStatuses.join(', ')}`,
    });
  }

  const orders = readOrders();
  const order = orders.find((item) => item.orderId.toUpperCase() === String(req.params.orderId).toUpperCase());
  if (!order) {
    return res.status(404).json({ success: false, message: 'រកមិនឃើញ Order នេះទេ' });
  }

  order.status = nextStatus;
  order.updatedAt = new Date().toISOString();
  writeOrders(orders);

  return res.json({
    success: true,
    message: 'បានធ្វើបច្ចុប្បន្នភាពស្ថានភាព Order',
    order,
  });
});

const EMBEDDED_ADMIN_HTML = `<!DOCTYPE html>
<html lang="km">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>CJFS Admin Dashboard</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Kantumruy+Pro:wght@400;500;600;700&display=swap" rel="stylesheet">
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: 'Kantumruy Pro', system-ui, sans-serif;
      background: #070d19;
      color: #f8fafc;
      margin: 0;
      padding: 24px 16px 48px 16px;
    }
    .wrap { max-width: 1040px; margin: 0 auto; }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 20px;
      flex-wrap: wrap;
      gap: 10px;
    }
    .header h2 { margin: 0; color: #38bdf8; }
    .header a {
      color: #94a3b8;
      text-decoration: none;
      border: 1px solid #263554;
      padding: 7px 14px;
      border-radius: 8px;
      font-size: 0.85rem;
    }
    .stats {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 12px;
      margin-bottom: 18px;
    }
    .stat-card {
      background: #111a2e;
      border: 1px solid #263554;
      border-radius: 12px;
      padding: 14px 16px;
    }
    .stat-label { font-size: 0.82rem; color: #94a3b8; }
    .stat-val { font-size: 1.4rem; font-weight: 700; margin-top: 4px; color: #fff; }
    .panel {
      background: #111a2e;
      padding: 18px;
      border-radius: 14px;
      margin-bottom: 18px;
      border: 1px solid #263554;
    }
    .controls { display: flex; flex-wrap: wrap; gap: 10px; }
    input, button, select {
      padding: 10px 13px;
      border-radius: 8px;
      border: 1px solid #263554;
      background: #070d19;
      color: #fff;
      font-family: inherit;
      font-size: 0.9rem;
    }
    button {
      background: #0284c7;
      border: none;
      cursor: pointer;
      font-weight: 600;
    }
    button:hover { background: #0369a1; }
    button.sec { background: #263554; }
    .khqr-grid {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 16px;
      align-items: center;
    }
    @media (max-width: 680px) { .khqr-grid { grid-template-columns: 1fr; } }
    .qr-preview img {
      width: 120px;
      height: 120px;
      background: #fff;
      padding: 6px;
      border-radius: 10px;
    }
    .table-wrap {
      overflow-x: auto;
      background: #111a2e;
      border: 1px solid #263554;
      border-radius: 14px;
    }
    table { width: 100%; border-collapse: collapse; min-width: 720px; }
    th, td { padding: 12px 14px; border-bottom: 1px solid #1e293b; text-align: left; font-size: 0.88rem; }
    th { background: #18233c; color: #94a3b8; font-weight: 600; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="header">
      <h2>CJFS Admin Dashboard (Account: 070826532)</h2>
      <a href="/">← ត្រឡប់ទៅទំព័រទិញ Top-Up</a>
    </div>

    <div class="stats">
      <div class="stat-card">
        <div class="stat-label">ការបញ្ជាទិញសរុប (Total Orders)</div>
        <div class="stat-val" id="statTotal">0</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">កំពុងរង់ចាំ (Pending)</div>
        <div class="stat-val" style="color:#f59e0b;" id="statPending">0</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">ជោគជ័យ (Completed)</div>
        <div class="stat-val" style="color:#10b981;" id="statCompleted">0</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">ចំណូលសរុប (Completed USD)</div>
        <div class="stat-val" style="color:#38bdf8;" id="statRevenue">$0.00</div>
      </div>
    </div>

    <div class="panel">
      <div class="controls">
        <input type="password" id="adminPass" placeholder="Admin Password (លំនាំដើម: cjfs2026)" />
        <input type="text" id="searchQuery" placeholder="ស្វែងរក Order ID ឬ UID..." />
        <select id="statusFilter">
          <option value="">ស្ថានភាពទាំងអស់</option>
          <option value="pending">pending</option>
          <option value="completed">completed</option>
          <option value="cancelled">cancelled</option>
        </select>
        <button onclick="loadOrders()">ចូលប្រើ / ស្វែងរក Orders</button>
        <button class="sec" onclick="exportBackup()">ទាញយក Backup (JSON)</button>
      </div>
    </div>

    <div class="panel">
      <div class="khqr-grid">
        <div>
          <div style="font-weight:700; color:#38bdf8; margin-bottom:6px;">
            កំណត់ KHQR String ពិតរបស់អ្នក (សម្រាប់គណនី 070826532)
          </div>
          <div style="font-size:0.84rem; color:#94a3b8; margin-bottom:10px;">
            បិទភ្ជាប់ KHQR String ពិត (ចាប់ផ្តើមដោយ 000201...) ពី App ធនាគាររបស់អ្នក ដើម្បីឲ្យ QR ស្កេនចេញទឹកប្រាក់តាមកញ្ចប់ស្វ័យប្រវត្តិ។
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <input type="text" id="khqrInput" style="flex:1; min-width:260px;" placeholder="000201010211..." />
            <button onclick="saveKhqr()">រក្សាទុក KHQR</button>
          </div>
          <div id="khqrStatus" style="margin-top:8px; font-size:0.84rem; color:#94a3b8;"></div>
        </div>
        <div class="qr-preview" id="qrPreviewBox" style="display:none; text-align:center;">
          <img id="khqrPreviewImg" src="" alt="KHQR Preview" />
          <div style="font-size:0.75rem; color:#94a3b8; margin-top:4px;">គំរូ KHQR របស់អ្នក</div>
        </div>
      </div>
    </div>

    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Order ID</th>
            <th>UID</th>
            <th>Region</th>
            <th>Package</th>
            <th>Price</th>
            <th>Payment</th>
            <th>Date</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody id="ordersBody"></tbody>
      </table>
    </div>
  </div>

  <script>
    function updateStats(orders) {
      const total = orders.length;
      const pending = orders.filter(o => o.status === 'pending').length;
      const completedOrders = orders.filter(o => o.status === 'completed');
      const revenue = completedOrders.reduce((sum, o) => sum + Number(o.price || 0), 0);

      document.getElementById('statTotal').textContent = total;
      document.getElementById('statPending').textContent = pending;
      document.getElementById('statCompleted').textContent = completedOrders.length;
      document.getElementById('statRevenue').textContent = '$' + revenue.toFixed(2);
    }

    async function loadKhqr(pass) {
      const res = await fetch('/api/admin/khqr', { headers: { 'x-admin-password': pass } });
      if (res.ok) {
        const data = await res.json();
        document.getElementById('khqrInput').value = data.khqrString || '';
        document.getElementById('khqrStatus').textContent = data.configured
          ? '✓ បានកំណត់ KHQR String ពិតរួចរាល់ (ភ្ជាប់តម្លៃទឹកប្រាក់ស្វ័យប្រវត្តិ)'
          : '⚠ មិនទាន់បានកំណត់ KHQR String ពិតនៅឡើយទេ';
        if (data.samplePreviewUrl) {
          document.getElementById('khqrPreviewImg').src = data.samplePreviewUrl;
          document.getElementById('qrPreviewBox').style.display = 'block';
        }
      }
    }

    async function saveKhqr() {
      const pass = document.getElementById('adminPass').value;
      const khqrString = document.getElementById('khqrInput').value.trim();
      const res = await fetch('/api/admin/khqr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-password': pass },
        body: JSON.stringify({ khqrString })
      });
      const data = await res.json();
      alert(data.message || (res.ok ? 'ជោគជ័យ' : 'បរាជ័យ'));
      if (res.ok) loadKhqr(pass);
    }

    async function loadOrders() {
      const pass = document.getElementById('adminPass').value;
      const q = document.getElementById('searchQuery').value.trim();
      const status = document.getElementById('statusFilter').value;
      const params = new URLSearchParams();
      if (q) params.append('q', q);
      if (status) params.append('status', status);

      const res = await fetch('/api/orders?' + params.toString(), { headers: { 'x-admin-password': pass } });
      const data = await res.json();
      if (!res.ok) {
        alert(data.message || 'ពាក្យសម្ងាត់មិនត្រឹមត្រូវ');
        return;
      }
      loadKhqr(pass);
      updateStats(data.orders);

      const tbody = document.getElementById('ordersBody');
      tbody.innerHTML = data.orders.map(o => \`
        <tr>
          <td><strong>\${o.orderId}</strong></td>
          <td>\${o.playerId}</td>
          <td>\${o.region}</td>
          <td>\${o.packageName || o.diamonds + ' 💎'}</td>
          <td>$\${Number(o.price).toFixed(2)}</td>
          <td>\${o.paymentMethod}</td>
          <td style="font-size:0.8rem; color:#94a3b8;">\${new Date(o.createdAt).toLocaleString()}</td>
          <td>
            <select onchange="updateStatus('\${o.orderId}', this.value)">
              <option value="pending" \${o.status === 'pending' ? 'selected' : ''}>pending</option>
              <option value="completed" \${o.status === 'completed' ? 'selected' : ''}>completed</option>
              <option value="cancelled" \${o.status === 'cancelled' ? 'selected' : ''}>cancelled</option>
            </select>
          </td>
        </tr>
      \`).join('');
    }

    async function updateStatus(orderId, status) {
      const pass = document.getElementById('adminPass').value;
      const res = await fetch(\`/api/orders/\${orderId}/status\`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-admin-password': pass },
        body: JSON.stringify({ status })
      });
      if (res.ok) loadOrders();
    }

    async function exportBackup() {
      const pass = document.getElementById('adminPass').value;
      const res = await fetch('/api/orders/export', { headers: { 'x-admin-password': pass } });
      if (!res.ok) {
        alert('សូមបញ្ចូល Admin Password ត្រឹមត្រូវជាមុន');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'cjfs-orders-backup.json';
      a.click();
      URL.revokeObjectURL(url);
    }
  </script>
</body>
</html>
`;
const EMBEDDED_INDEX_HTML = `<!DOCTYPE html>
<html lang="km">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>CJFS Free Fire Top-Up (SG) — បញ្ចូលពេជ្ររហ័សទាន់ចិត្ត</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Kantumruy+Pro:wght@400;500;600;700&display=swap" rel="stylesheet">
  <style>
    :root {
      --bg: #070d19;
      --surface: #111a2e;
      --surface-2: #18233c;
      --border: #263554;
      --primary: #0ea5e9;
      --primary-hover: #0284c7;
      --accent: #f59e0b;
      --success: #10b981;
      --danger: #ef4444;
      --text: #f8fafc;
      --muted: #94a3b8;
    }
    * { box-sizing: border-box; }
    body {
      font-family: 'Kantumruy Pro', system-ui, -apple-system, sans-serif;
      background: radial-gradient(circle at top, #132240 0%, var(--bg) 55%);
      color: var(--text);
      margin: 0;
      padding: 0 16px 48px 16px;
      min-height: 100vh;
    }
    .topbar {
      max-width: 780px;
      margin: 0 auto;
      padding: 18px 0;
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 1px solid var(--border);
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      font-weight: 700;
      font-size: 1.15rem;
      color: #fff;
    }
    .badge-sg {
      background: linear-gradient(135deg, #0ea5e9, #2563eb);
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 0.72rem;
      font-weight: 700;
      letter-spacing: 0.5px;
    }
    .nav-links a {
      color: var(--muted);
      text-decoration: none;
      font-size: 0.85rem;
      padding: 6px 12px;
      border-radius: 8px;
      border: 1px solid var(--border);
      transition: 0.2s;
    }
    .nav-links a:hover { color: #fff; border-color: var(--primary); }

    .container { max-width: 780px; margin: 22px auto 0 auto; }

    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 22px;
      margin-bottom: 20px;
      box-shadow: 0 12px 30px rgba(0, 0, 0, 0.35);
    }
    .step-header {
      display: flex;
      align-items: center;
      gap: 10px;
      margin-bottom: 16px;
    }
    .step-num {
      width: 28px;
      height: 28px;
      border-radius: 8px;
      background: var(--primary);
      color: #fff;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 0.9rem;
    }
    .step-title { font-size: 1.08rem; font-weight: 700; margin: 0; }

    .grid-2 { display: grid; grid-template-columns: 2fr 1fr; gap: 12px; }
    @media (max-width: 560px) { .grid-2 { grid-template-columns: 1fr; } }

    label { display: block; font-size: 0.86rem; color: var(--muted); margin-bottom: 6px; }
    input, select {
      width: 100%;
      padding: 12px 14px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: var(--bg);
      color: #fff;
      font-family: inherit;
      font-size: 0.95rem;
      outline: none;
      transition: 0.2s;
    }
    input:focus, select:focus { border-color: var(--primary); }

    .pkg-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
      gap: 10px;
    }
    .pkg-item {
      background: var(--bg);
      border: 1.5px solid var(--border);
      border-radius: 12px;
      padding: 12px;
      cursor: pointer;
      transition: all 0.18s ease;
      position: relative;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .pkg-item:hover { border-color: #38bdf8; transform: translateY(-2px); }
    .pkg-item.active {
      border-color: var(--primary);
      background: rgba(14, 165, 233, 0.12);
      box-shadow: 0 0 0 2px rgba(14, 165, 233, 0.25);
    }
    .pkg-name { font-size: 0.9rem; font-weight: 600; color: #f1f5f9; margin-bottom: 6px; }
    .pkg-price { font-size: 1rem; font-weight: 700; color: #38bdf8; }

    .pay-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
      gap: 10px;
    }
    .pay-item {
      background: var(--bg);
      border: 1.5px solid var(--border);
      border-radius: 12px;
      padding: 12px;
      cursor: pointer;
      text-align: center;
      font-weight: 600;
      font-size: 0.92rem;
      transition: 0.18s;
    }
    .pay-item.active {
      border-color: var(--primary);
      background: rgba(14, 165, 233, 0.14);
      color: #38bdf8;
    }

    .summary-bar {
      margin-top: 18px;
      padding: 14px 16px;
      background: var(--surface-2);
      border-radius: 12px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px;
    }
    .total-price { font-size: 1.25rem; font-weight: 700; color: #38bdf8; }

    .btn {
      padding: 13px 22px;
      border-radius: 10px;
      border: none;
      font-family: inherit;
      font-weight: 700;
      font-size: 0.96rem;
      cursor: pointer;
      transition: 0.2s;
      background: linear-gradient(135deg, #0ea5e9, #0284c7);
      color: #fff;
    }
    .btn:hover { filter: brightness(1.08); }
    .btn-full { width: 100%; }
    .btn-sec { background: #263554; color: #e2e8f0; }

    .msg {
      margin-top: 14px;
      padding: 12px 14px;
      border-radius: 10px;
      display: none;
      font-size: 0.92rem;
      line-height: 1.55;
    }
    .ok { background: rgba(16, 185, 129, 0.18); border: 1px solid #10b981; color: #a7f3d0; display: block; }
    .err { background: rgba(239, 68, 68, 0.18); border: 1px solid #ef4444; color: #fecaca; display: block; }
    .info { background: rgba(14, 165, 233, 0.18); border: 1px solid #0ea5e9; color: #bae6fd; display: block; }

    .qr-panel {
      margin-top: 18px;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 20px;
      text-align: center;
      display: none;
    }
    .khqr-badge {
      display: inline-block;
      background: #e11d48;
      color: #fff;
      font-weight: 700;
      font-size: 0.78rem;
      padding: 4px 12px;
      border-radius: 999px;
      letter-spacing: 0.6px;
      margin-bottom: 10px;
    }
    .qr-panel img {
      width: 230px;
      height: 230px;
      border-radius: 12px;
      background: #fff;
      padding: 8px;
      box-shadow: 0 8px 20px rgba(0, 0, 0, 0.4);
    }
    .acct-pill {
      margin: 12px auto 0 auto;
      max-width: 340px;
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 10px 14px;
      font-size: 0.88rem;
    }
    .copy-btn {
      margin-top: 10px;
      padding: 7px 14px;
      font-size: 0.82rem;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: #fff;
      cursor: pointer;
    }
    .copy-btn:hover { border-color: var(--primary); }

    .receipt {
      background: #ffffff;
      color: #0f172a;
      border-radius: 12px;
      padding: 20px;
      font-size: 0.92rem;
    }
    .receipt-row {
      display: flex;
      justify-content: space-between;
      padding: 7px 0;
      border-bottom: 1px dashed #cbd5e1;
    }
    @media print {
      body * { visibility: hidden; }
      #receiptCard, #receiptCard * { visibility: visible; }
      #receiptCard { position: absolute; left: 0; top: 0; width: 100%; background: #fff; color: #000; border: none; box-shadow: none; }
    }
  </style>
</head>
<body>
  <div class="topbar">
    <div class="brand">
      <span>CJFS FREE FIRE TOP-UP</span>
      <span class="badge-sg">SG REGION</span>
    </div>
    <div class="nav-links">
      <a href="/admin">Admin Panel</a>
    </div>
  </div>

  <div class="container">
    <form id="topupForm">
      <!-- Step 1 -->
      <div class="card">
        <div class="step-header">
          <span class="step-num">1</span>
          <h2 class="step-title">បញ្ចូលព័ត៌មានគណនី Free Fire</h2>
        </div>
        <div class="grid-2">
          <div>
            <label for="playerId">Player UID (5 - 20 ខ្ទង់)</label>
            <input type="text" id="playerId" placeholder="ឧទាហរណ៍: 1234567890" inputmode="numeric" required />
          </div>
          <div>
            <label for="region">Region / Server</label>
            <select id="region">
              <option value="SG">Singapore (SG)</option>
              <option value="TH">Thailand (TH)</option>
              <option value="MY">Malaysia (MY)</option>
              <option value="VN">Vietnam (VN)</option>
              <option value="ID">Indonesia (ID)</option>
              <option value="PH">Philippines (PH)</option>
            </select>
          </div>
        </div>
      </div>

      <!-- Step 2 -->
      <div class="card">
        <div class="step-header">
          <span class="step-num">2</span>
          <h2 class="step-title">ជ្រើសរើសកញ្ចប់ Diamonds & Membership</h2>
        </div>
        <div id="pkgGrid" class="pkg-grid"></div>
      </div>

      <!-- Step 3 -->
      <div class="card">
        <div class="step-header">
          <span class="step-num">3</span>
          <h2 class="step-title">ជ្រើសរើសវិធីទូទាត់ប្រាក់ (KHQR)</h2>
        </div>
        <div class="pay-grid" id="payGrid">
          <div class="pay-item active" data-method="KHQR">KHQR (គ្រប់ធនាគារ)</div>
          <div class="pay-item" data-method="ABA">ABA Mobile</div>
          <div class="pay-item" data-method="ACLEDA">ACLEDA Mobile</div>
          <div class="pay-item" data-method="WING">Wing Bank</div>
        </div>

        <div class="summary-bar">
          <div>
            <div style="font-size:0.82rem; color:var(--muted);">កញ្ចប់ដែលបានជ្រើសរើស៖ <strong id="selectedPkgLabel" style="color:#fff;">25 Diamonds</strong></div>
            <div class="total-price" id="selectedPriceLabel">$0.25 USD</div>
          </div>
          <button type="submit" class="btn">បញ្ជាទិញ & បង្កើត QR</button>
        </div>

        <div id="result" class="msg"></div>

        <div id="qrBox" class="qr-panel">
          <div class="khqr-badge">KHQR PAYMENT</div>
          <div style="font-weight:700; color:#f8fafc; margin-bottom:10px;">ស្កេន QR ក្នុង App ធនាគារដើម្បីទូទាត់ប្រាក់</div>
          <img id="qrImg" src="" alt="KHQR Payment Code" />
          <div id="qrCaption" style="margin-top:10px; font-size:0.9rem; color:#cbd5e1;"></div>
          <div class="acct-pill">
            <div>លេខគណនីធនាគារ (Account ID): <strong id="acctDisplay" style="color:#38bdf8;">070826532</strong></div>
            <div id="khqrModeNote" style="font-size:0.78rem; color:var(--muted); margin-top:4px;"></div>
          </div>
          <div style="display:flex; gap:8px; justify-content:center; flex-wrap:wrap; margin-top:10px;">
            <button type="button" class="copy-btn" onclick="copyText(document.getElementById('acctDisplay').textContent, 'បានចម្លងលេខគណនី 070826532')">ចម្លងលេខកុង 070826532</button>
            <button type="button" class="copy-btn" id="copyOrderBtn" onclick="copyOrderId()">ចម្លង Order ID</button>
          </div>
        </div>
      </div>
    </form>

    <!-- Receipt -->
    <div id="receiptCard" class="card" style="display:none;">
      <div class="step-header">
        <span class="step-num" style="background:var(--success);">✓</span>
        <h2 class="step-title">វិក្កយបត្របញ្ជាទិញ (Order Receipt)</h2>
      </div>
      <div id="receiptBox" class="receipt"></div>
      <button type="button" class="btn btn-sec btn-full" style="margin-top:12px;" onclick="window.print()">បោះពុម្ព / រក្សាទុក PDF Receipt</button>
    </div>

    <!-- Track Order -->
    <div class="card">
      <div class="step-header">
        <span class="step-num" style="background:#6366f1;">?</span>
        <h2 class="step-title">ពិនិត្យស្ថានភាព Order (Track Order)</h2>
      </div>
      <div class="grid-2">
        <input type="text" id="trackOrderId" placeholder="បញ្ចូលលេខ Order ID (ឧ. ORD-A1B2C3)" />
        <button type="button" class="btn" onclick="trackOrder()">ស្វែងរក Order</button>
      </div>
      <div id="trackResult" class="msg"></div>
    </div>
  </div>

  <script>
    let packagesList = [
      { id: 'pkg_25', name: '25 Diamonds', diamonds: 25, price: 0.25 },
      { id: 'pkg_50', name: '50 Diamonds', diamonds: 50, price: 0.49 },
      { id: 'pkg_100', name: '100 Diamonds', diamonds: 100, price: 0.89 },
      { id: 'pkg_210', name: '210 Diamonds', diamonds: 210, price: 1.85 },
      { id: 'pkg_310', name: '310 Diamonds', diamonds: 310, price: 2.65 },
      { id: 'pkg_520', name: '520 Diamonds', diamonds: 520, price: 4.45 },
      { id: 'pkg_1060', name: '1060 Diamonds', diamonds: 1060, price: 8.85 },
      { id: 'pkg_2180', name: '2180 Diamonds', diamonds: 2180, price: 17.90 },
      { id: 'pkg_5600', name: '5600 Diamonds', diamonds: 5600, price: 44.50 },
      { id: 'pkg_weekly_lite', name: 'Weekly Lite Membership (100 💎)', diamonds: 100, price: 0.45 },
      { id: 'pkg_weekly', name: 'Weekly Membership (450 💎)', diamonds: 450, price: 1.55 },
      { id: 'pkg_monthly', name: 'Monthly Membership (2600 💎)', diamonds: 2600, price: 7.69 },
      { id: 'pkg_levelup', name: 'Level Up Pass (800 💎)', diamonds: 800, price: 1.65 },
      { id: 'pkg_booyah_pass', name: 'Booyah Pass Card', diamonds: 600, price: 2.95 }
    ];
    let selectedPkg = packagesList[0];
    let selectedMethod = 'KHQR';
    let lastOrderId = '';

    function renderPackages() {
      const grid = document.getElementById('pkgGrid');
      grid.innerHTML = packagesList.map(p => \`
        <div class="pkg-item \${p.id === selectedPkg.id ? 'active' : ''}" onclick="selectPackage('\${p.id}')">
          <div class="pkg-name">\${p.name}</div>
          <div class="pkg-price">$\${Number(p.price).toFixed(2)}</div>
        </div>
      \`).join('');
      document.getElementById('selectedPkgLabel').textContent = selectedPkg.name;
      document.getElementById('selectedPriceLabel').textContent = '$' + Number(selectedPkg.price).toFixed(2) + ' USD';
    }

    function selectPackage(id) {
      const found = packagesList.find(p => p.id === id);
      if (found) {
        selectedPkg = found;
        renderPackages();
      }
    }

    document.querySelectorAll('.pay-item').forEach(el => {
      el.addEventListener('click', () => {
        document.querySelectorAll('.pay-item').forEach(i => i.classList.remove('active'));
        el.classList.add('active');
        selectedMethod = el.dataset.method;
      });
    });

    async function loadPackages() {
      try {
        const res = await fetch('/api/packages');
        const data = await res.json();
        if (res.ok && data.success && Array.isArray(data.packages) && data.packages.length) {
          packagesList = data.packages;
          selectedPkg = packagesList[0];
          if (data.merchant && data.merchant.accountId) {
            document.getElementById('acctDisplay').textContent = data.merchant.accountId;
          }
        }
      } catch (e) {}
      renderPackages();
    }
    loadPackages();

    function copyText(text, successMsg) {
      if (!text) return;
      navigator.clipboard.writeText(text).then(() => {
        alert(successMsg || 'បានចម្លងរួចរាល់!');
      }).catch(() => {});
    }

    function copyOrderId() {
      if (lastOrderId) copyText(lastOrderId, 'បានចម្លង Order ID: ' + lastOrderId);
    }

    function renderReceipt(r) {
      const card = document.getElementById('receiptCard');
      const box = document.getElementById('receiptBox');
      card.style.display = 'block';
      box.innerHTML =
        '<div style="text-align:center;font-weight:700;font-size:1.05rem;margin-bottom:10px;">' + r.storeName + '</div>' +
        '<div class="receipt-row"><span>Receipt No:</span><strong>' + r.receiptNo + '</strong></div>' +
        '<div class="receipt-row"><span>Order ID:</span><strong>' + r.orderId + '</strong></div>' +
        '<div class="receipt-row"><span>Bank Account:</span><strong>' + (r.accountId || '070826532') + '</strong></div>' +
        '<div class="receipt-row"><span>Player UID:</span><span>' + r.playerId + ' (' + r.region + ')</span></div>' +
        '<div class="receipt-row"><span>Package:</span><span>' + (r.packageName || r.diamonds + ' Diamonds') + '</span></div>' +
        '<div class="receipt-row"><span>Payment:</span><span>' + r.paymentMethod + '</span></div>' +
        '<div class="receipt-row"><span>Total Amount:</span><strong>$' + r.amount + ' ' + r.currency + '</strong></div>' +
        '<div class="receipt-row"><span>Status:</span><strong>' + String(r.status).toUpperCase() + '</strong></div>' +
        '<div style="font-size:0.78rem;color:#475569;margin-top:8px;">Issued: ' + new Date(r.issuedAt).toLocaleString() + '</div>';
    }

    document.getElementById('topupForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const resultBox = document.getElementById('result');
      const qrBox = document.getElementById('qrBox');

      try {
        const res = await fetch('/api/topup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            playerId: document.getElementById('playerId').value.trim(),
            region: document.getElementById('region').value,
            packageId: selectedPkg.id,
            diamonds: Number(selectedPkg.diamonds),
            price: Number(selectedPkg.price),
            paymentMethod: selectedMethod
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          lastOrderId = data.order.orderId;
          resultBox.className = 'msg ok';
          resultBox.textContent = 'បង្កើតការបញ្ជាទិញជោគជ័យ! Order ID: ' + data.order.orderId;
          document.getElementById('trackOrderId').value = data.order.orderId;

          if (data.qrImageUrl) {
            document.getElementById('qrImg').src = data.qrImageUrl;
            document.getElementById('qrCaption').textContent =
              data.order.paymentMethod + ' • $' + Number(data.order.price).toFixed(2) + ' USD • ' + data.order.orderId;
            document.getElementById('khqrModeNote').textContent = data.isRealKhqr
              ? '✓ KHQR ពិត (ស្កេនចេញទឹកប្រាក់ $' + Number(data.order.price).toFixed(2) + ' ស្វ័យប្រវត្តិ)'
              : 'សូមបញ្ចូល KHQR String ពិតក្នុង /admin ដើម្បីស្កេនក្នុង App ធនាគារ';
            qrBox.style.display = 'block';
          }
          if (data.receipt) {
            renderReceipt(data.receipt);
          }
        } else {
          resultBox.className = 'msg err';
          resultBox.textContent = (data.errors && data.errors.join(', ')) || data.message || 'មានបញ្ហា';
        }
      } catch (err) {
        resultBox.className = 'msg err';
        resultBox.textContent = 'មិនអាចភ្ជាប់ទៅ Server បានទេ';
      }
    });

    async function trackOrder() {
      const orderId = document.getElementById('trackOrderId').value.trim();
      const box = document.getElementById('trackResult');
      if (!orderId) {
        box.className = 'msg err';
        box.textContent = 'សូមបញ្ចូលលេខ Order ID ជាមុន';
        return;
      }
      try {
        const res = await fetch('/api/orders/track/' + encodeURIComponent(orderId));
        const data = await res.json();
        if (res.ok && data.success) {
          const o = data.order;
          box.className = 'msg info';
          box.innerHTML = '<strong>Order ID:</strong> ' + o.orderId + '<br>' +
                          '<strong>Player UID:</strong> ' + o.playerId + ' (' + o.region + ')<br>' +
                          '<strong>កញ្ចប់:</strong> ' + (o.packageName || o.diamonds + ' Diamonds') + ' ($' + Number(o.price).toFixed(2) + ')<br>' +
                          '<strong>ស្ថានភាព:</strong> ' + o.status.toUpperCase();
          if (data.receipt) {
            renderReceipt(data.receipt);
          }
        } else {
          box.className = 'msg err';
          box.textContent = data.message || 'រកមិនឃើញ Order នេះទេ';
        }
      } catch (err) {
        box.className = 'msg err';
        box.textContent = 'មិនអាចភ្ជាប់ទៅ Server បានទេ';
      }
    }
  </script>
</body>
</html>
`;

app.get('/admin', (req, res, next) => {
  const adminPath = path.join(__dirname, 'public', 'admin.html');
  if (fs.existsSync(adminPath)) {
    return res.sendFile(adminPath, (err) => {
      if (err) next(err);
    });
  }
  return res.status(200).type('html').send(EMBEDDED_ADMIN_HTML);
});

app.get('/', (req, res, next) => {
  const indexPath = path.join(__dirname, 'public', 'index.html');
  if (fs.existsSync(indexPath)) {
    return res.sendFile(indexPath, (err) => {
      if (err) next(err);
    });
  }
  return res.status(200).type('html').send(EMBEDDED_INDEX_HTML);
});

app.use((req, res) => {
  res.status(404).json({ error: 'Not Found' });
});

app.use((err, req, res, next) => {
  console.error('Server Error:', err);
  res.status(500).json({ error: 'Internal Server Error' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`CJFS Top-Up server running on port ${PORT} | Account: ${MERCHANT_INFO.accountId}`);
});
