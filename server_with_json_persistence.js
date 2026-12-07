const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'cjfs2026';

// ទីតាំងផ្ទុកទិន្នន័យ JSON
const DATA_DIR = path.join(__dirname, 'data');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');

const ALLOWED_REGIONS = ['SG', 'TH', 'VN', 'MY', 'ID', 'PH'];
const ALLOWED_PAYMENTS = ['KHQR', 'ABA', 'WING', 'ACLED', 'CARD'];

// បង្កើត folder data និងឯកសារ orders.json បើមិនទាន់មាន
function ensureDataFile() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(ORDERS_FILE)) {
    fs.writeFileSync(ORDERS_FILE, JSON.stringify([], null, 2), 'utf8');
  }
}

function readOrders() {
  try {
    ensureDataFile();
    const raw = fs.readFileSync(ORDERS_FILE, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    console.error('Error reading orders.json:', err);
    return [];
  }
}

function writeOrders(orders) {
  try {
    ensureDataFile();
    fs.writeFileSync(ORDERS_FILE, JSON.stringify(orders, null, 2), 'utf8');
  } catch (err) {
    console.error('Error writing orders.json:', err);
  }
}

ensureDataFile();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

// Health check route សម្រាប់ Render
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

// Admin login API
app.post('/api/admin/login', (req, res) => {
  const { password } = req.body || {};
  if (!password || password !== ADMIN_PASSWORD) {
    return res.status(401).json({ success: false, message: 'លេខសម្ងាត់ Admin មិនត្រឹមត្រូវ' });
  }
  return res.json({ success: true, message: 'ចូលប្រព័ន្ធបានជោគជ័យ' });
});

// Helper function សម្រាប់ validate ទិន្នន័យ Top-Up
function validateTopUpPayload(body) {
  const errors = [];
  const playerId = String(body.playerId || '').trim();
  const region = String(body.region || 'SG').trim().toUpperCase();
  const packageId = String(body.packageId || '').trim();
  const diamonds = Number(body.diamonds);
  const price = Number(body.price);
  const paymentMethod = String(body.paymentMethod || '').trim().toUpperCase();

  if (!/^\d{5,20}$/.test(playerId)) {
    errors.push('Player ID ត្រូវតែជាលេខ ពី 5 ទៅ 20 ខ្ទង់');
  }

  if (!ALLOWED_REGIONS.includes(region)) {
    errors.push(`Region មិនត្រឹមត្រូវ (អនុញ្ញាតតែ: ${ALLOWED_REGIONS.join(', ')})`);
  }

  if (!packageId) {
    errors.push('ត្រូវការជ្រើសរើសកញ្ចប់ (packageId)');
  }

  if (!Number.isInteger(diamonds) || diamonds <= 0) {
    errors.push('ចំនួន Diamonds ត្រូវតែជាចំនួនគត់ធំជាង 0');
  }

  if (Number.isNaN(price) || price <= 0) {
    errors.push('តម្លៃ (price) ត្រូវតែធំជាង 0');
  }

  if (!ALLOWED_PAYMENTS.includes(paymentMethod)) {
    errors.push(`វិធីបង់ប្រាក់មិនត្រឹមត្រូវ (អនុញ្ញាតតែ: ${ALLOWED_PAYMENTS.join(', ')})`);
  }

  return {
    isValid: errors.length === 0,
    errors,
    data: {
      playerId,
      region,
      packageId,
      diamonds,
      price,
      paymentMethod,
    },
  };
}

// API សម្រាប់បញ្ជាទិញ Top-Up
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

  return res.status(201).json({
    success: true,
    message: 'បានបង្កើតការបញ្ជាទិញ Top-Up ដោយជោគជ័យ',
    order: newOrder,
  });
});

// API សម្រាប់មើលបញ្ជី orders (Admin)
app.get('/api/orders', (req, res) => {
  const adminKey = req.headers['x-admin-password'];
  if (!adminKey || adminKey !== ADMIN_PASSWORD) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }

  const orders = readOrders();
  return res.json({
    success: true,
    total: orders.length,
    orders,
  });
});

// API សម្រាប់កែស្ថានភាព order (pending / completed / cancelled)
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
  const order = orders.find((item) => item.orderId === req.params.orderId);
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
  res.sendFile(path.join(__dirname, 'public', 'admin.html'), (err) => {
    if (err) next(err);
  });
});

app.get('/', (req, res, next) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'), (err) => {
    if (err) next(err);
  });
});

// 404 Handler
app.use((req, res) => {
  res.status(404).json({ error: 'Not Found' });
});

// Global Error Handler
app.use((err, req, res, next) => {
  console.error('Server Error:', err);
  res.status(500).json({ error: 'Internal Server Error' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`CJFS Top-Up server running on port ${PORT}`);
});