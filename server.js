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
  accountId: '020246736',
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

app.get('/admin', (req, res, next) => {
  const adminPath = path.join(__dirname, 'public', 'admin.html');
  if (fs.existsSync(adminPath)) {
    return res.sendFile(adminPath, (err) => {
      if (err) next(err);
    });
  }
  return res.status(404).send('admin.html not found');
});

app.get('/', (req, res, next) => {
  const indexPath = path.join(__dirname, 'public', 'index.html');
  if (fs.existsSync(indexPath)) {
    return res.sendFile(indexPath, (err) => {
      if (err) next(err);
    });
  }
  return res.status(404).send('index.html not found');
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
