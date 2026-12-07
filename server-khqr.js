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

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(ORDERS_FILE)) {
  fs.writeFileSync(ORDERS_FILE, '[]', 'utf8');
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

const ALLOWED_REGIONS = ['SG', 'TH', 'VN', 'MY', 'ID', 'PH'];
const ALLOWED_PAYMENTS = ['KHQR', 'ABA', 'WING', 'ACLEDA', 'CARD'];

// កញ្ចប់ Diamonds & Membership តាមតម្លៃទីផ្សារស្តង់ដារ (SG Region / Cambodia Retail)
const PACKAGES = [
  { id: 'pkg_25', name: '25 Diamonds', diamonds: 25, price: 0.25 },
  { id: 'pkg_50', name: '50 Diamonds', diamonds: 50, price: 0.49 },
  { id: 'pkg_100', name: '100 Diamonds', diamonds: 100, price: 0.89 },
  { id: 'pkg_210', name: '210 Diamonds', diamonds: 210, price: 1.85 },
  { id: 'pkg_310', name: '310 Diamonds', diamonds: 310, price: 2.65 },
  { id: 'pkg_520', name: '520 Diamonds', diamonds: 520, price: 4.45 },
  { id: 'pkg_1060', name: '1060 Diamonds', diamonds: 1060, price: 8.85 },
  { id: 'pkg_2180', name: '2180 Diamonds', diamonds: 2180, price: 17.90 },
  { id: 'pkg_5600', name: '5600 Diamonds', diamonds: 5600, price: 44.50 },
  { id: 'pkg_weekly', name: 'Weekly Membership (450 💎)', diamonds: 450, price: 1.55 },
  { id: 'pkg_weekly_lite', name: 'Weekly Lite Membership (100 💎)', diamonds: 100, price: 0.45 },
  { id: 'pkg_monthly', name: 'Monthly Membership (2600 💎)', diamonds: 2600, price: 7.69 },
  { id: 'pkg_levelup', name: 'Level Up Pass (800 💎)', diamonds: 800, price: 1.65 },
  { id: 'pkg_booyah_pass', name: 'Booyah Pass Card', diamonds: 600, price: 2.95 }
];

const PACKAGE_MAP = Object.fromEntries(PACKAGES.map((p) => [p.id, p]));

// កំណត់ព័ត៌មានគណនីទទួលប្រាក់ និង KHQR String ពិតរបស់អ្នក
// អ្នកអាចកំណត់ KHQR_STRING ក្នុង Environment Variables លើ Render ឬដាក់ផ្ទាល់នៅទីនេះ
const KHQR_STRING = (process.env.KHQR_STRING || '').trim();

const MERCHANT_INFO = {
  storeName: process.env.STORE_NAME || 'CJFS FREE FIRE TOP-UP (SG)',
  accountName: process.env.ACCOUNT_NAME || 'CJFS TOPUP SERVICE',
  accountId: process.env.ACCOUNT_ID || '000000000',
  currency: process.env.CURRENCY || 'USD'
};

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok', totalOrders: readOrders().length });
});

app.get('/api/packages', (req, res) => {
  res.json({ success: true, packages: PACKAGES });
});

app.post('/api/admin/login', (req, res) => {
  const { password } = req.body || {};
  if (!password || password !== ADMIN_PASSWORD) {
    return res.status(401).json({ success: false, message: 'Invalid admin password' });
  }
  return res.json({ success: true, message: 'Authenticated' });
});

function validateTopUpPayload(body) {
  const errors = [];
  const playerId = String(body.playerId || '').trim();
  const region = String(body.region || 'SG').trim().toUpperCase();
  const packageId = String(body.packageId || '').trim();
  const paymentMethod = String(body.paymentMethod || '').trim().toUpperCase();

  if (!/^\d{5,20}$/.test(playerId)) {
    errors.push('playerId ត្រូវតែជាលេខ ពី 5 ទៅ 20 ខ្ទង់');
  }
  if (!ALLOWED_REGIONS.includes(region)) {
    errors.push(`region មិនត្រឹមត្រូវ (អនុញ្ញាតតែ: ${ALLOWED_REGIONS.join(', ')})`);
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
    if (!packageId) errors.push('ត្រូវការ packageId');
    if (!Number.isInteger(diamonds) || diamonds <= 0) {
      errors.push('diamonds ត្រូវតែជាចំនួនគត់ធំជាង 0');
    }
    if (Number.isNaN(price) || price <= 0) {
      errors.push('price ត្រូវតែជាតម្លៃលេខធំជាង 0');
    }
  }

  if (!ALLOWED_PAYMENTS.includes(paymentMethod)) {
    errors.push(`paymentMethod មិនត្រឹមត្រូវ (អនុញ្ញាតតែ: ${ALLOWED_PAYMENTS.join(', ')})`);
  }

  return {
    isValid: errors.length === 0,
    errors,
    data: { playerId, region, packageId, packageName, diamonds, price, paymentMethod },
  };
}

function buildPaymentAndReceipt(order) {
  const isRealKhqr = Boolean(KHQR_STRING);
  const qrPayload = isRealKhqr
    ? KHQR_STRING
    : JSON.stringify({
        provider: order.paymentMethod,
        merchant: MERCHANT_INFO.storeName,
        accountName: MERCHANT_INFO.accountName,
        orderId: order.orderId,
        playerId: order.playerId,
        region: order.region,
        amount: order.price,
        currency: MERCHANT_INFO.currency
      });

  const qrImageUrl = `https://api.qrserver.com/v1/create-qr-code/?size=260x260&ecc=M&data=${encodeURIComponent(qrPayload)}`;

  const receipt = {
    receiptNo: `RCP-${order.orderId.replace('ORD-', '')}`,
    orderId: order.orderId,
    issuedAt: order.createdAt,
    storeName: MERCHANT_INFO.storeName,
    accountName: MERCHANT_INFO.accountName,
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

  return { qrPayload, qrImageUrl, receipt };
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
    isRealKhqr: Boolean(KHQR_STRING),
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

const packageOptionsHtml = PACKAGES.map(
  (p) => `<option value="${p.id}|${p.diamonds}|${p.price}">${p.name} - $${p.price.toFixed(2)}</option>`
).join('\n        ');

const fallbackIndexHtml = `<!DOCTYPE html>
<html lang="km">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>CJFS Free Fire Top-Up (SG)</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; margin: 0; padding: 24px; }
    .card { max-width: 500px; margin: 0 auto 20px auto; background: #1e293b; padding: 24px; border-radius: 12px; }
    h1, h2 { font-size: 1.3rem; margin-top: 0; color: #38bdf8; }
    label { display: block; margin-top: 12px; font-size: 0.9rem; }
    input, select, button { width: 100%; padding: 10px; margin-top: 6px; border-radius: 8px; border: 1px solid #334155; background: #0f172a; color: #fff; box-sizing: border-box; }
    button { background: #0284c7; border: none; font-weight: bold; cursor: pointer; margin-top: 16px; }
    button:hover { background: #0369a1; }
    button.sec { background: #334155; }
    .msg { margin-top: 14px; padding: 12px; border-radius: 8px; display: none; font-size: 0.92rem; line-height: 1.5; }
    .ok { background: #065f46; display: block; }
    .err { background: #7f1d1d; display: block; }
    .info { background: #1e3a8a; display: block; }
    .qr-box { margin-top: 16px; background: #0f172a; border: 1px solid #334155; border-radius: 10px; padding: 16px; text-align: center; display: none; }
    .qr-box img { width: 190px; height: 190px; border-radius: 8px; background: #fff; padding: 6px; }
    .receipt { margin-top: 16px; background: #f8fafc; color: #0f172a; border-radius: 10px; padding: 16px; display: none; font-size: 0.9rem; }
    .receipt-row { display: flex; justify-content: space-between; margin: 6px 0; border-bottom: 1px dashed #cbd5e1; padding-bottom: 4px; }
    @media print {
      body * { visibility: hidden; }
      #receiptCard, #receiptCard * { visibility: visible; }
      #receiptCard { position: absolute; left: 0; top: 0; width: 100%; background: #fff; color: #000; }
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>CJFS Free Fire Top-Up (SG Region)</h1>
    <form id="topupForm">
      <label>Player UID (5-20 ខ្ទង់)</label>
      <input type="text" id="playerId" placeholder="ឧ. 1234567890" required />
      <label>Region</label>
      <select id="region">
        <option value="SG">Singapore (SG)</option>
        <option value="TH">Thailand (TH)</option>
        <option value="MY">Malaysia (MY)</option>
      </select>
      <label>ជ្រើសរើសកញ្ចប់ Diamonds & Membership</label>
      <select id="packageSelect">
        ${packageOptionsHtml}
      </select>
      <label>វិធីបង់ប្រាក់</label>
      <select id="paymentMethod">
        <option value="KHQR">KHQR</option>
        <option value="ABA">ABA</option>
        <option value="WING">Wing</option>
        <option value="ACLEDA">ACLEDA</option>
      </select>
      <button type="submit">បញ្ជាទិញ និងបង្កើត QR</button>
    </form>
    <div id="result" class="msg"></div>

    <div id="qrBox" class="qr-box">
      <div style="font-weight:bold; color:#38bdf8; margin-bottom:8px;">ស្កេន QR ដើម្បីទូទាត់ប្រាក់</div>
      <img id="qrImg" src="" alt="Payment QR Code" />
      <div id="qrCaption" style="margin-top:8px; font-size:0.85rem; color:#cbd5e1;"></div>
    </div>
  </div>

  <div id="receiptCard" class="card" style="display:none;">
    <h2>វិក្កយបត្រ (Order Receipt)</h2>
    <div id="receiptBox" class="receipt" style="display:block;"></div>
    <button type="button" class="sec" onclick="window.print()">បោះពុម្ព / រក្សាទុក PDF Receipt</button>
  </div>

  <div class="card">
    <h2>ពិនិត្យស្ថានភាព Order (Track Order)</h2>
    <input type="text" id="trackOrderId" placeholder="បញ្ចូលលេខ Order ID (ឧ. ORD-A1B2C3)" />
    <button type="button" onclick="trackOrder()">ស្វែងរក Order</button>
    <div id="trackResult" class="msg"></div>
  </div>

  <script>
    function renderReceipt(r) {
      const card = document.getElementById('receiptCard');
      const box = document.getElementById('receiptBox');
      card.style.display = 'block';
      box.innerHTML =
        '<div style="text-align:center;font-weight:bold;font-size:1rem;margin-bottom:10px;">' + r.storeName + '</div>' +
        '<div class="receipt-row"><span>Receipt No:</span><strong>' + r.receiptNo + '</strong></div>' +
        '<div class="receipt-row"><span>Order ID:</span><strong>' + r.orderId + '</strong></div>' +
        '<div class="receipt-row"><span>Player UID:</span><span>' + r.playerId + ' (' + r.region + ')</span></div>' +
        '<div class="receipt-row"><span>Package:</span><span>' + (r.packageName || r.diamonds + ' Diamonds') + '</span></div>' +
        '<div class="receipt-row"><span>Payment:</span><span>' + r.paymentMethod + '</span></div>' +
        '<div class="receipt-row"><span>Total Amount:</span><strong>$' + r.amount + ' ' + r.currency + '</strong></div>' +
        '<div class="receipt-row"><span>Status:</span><strong>' + String(r.status).toUpperCase() + '</strong></div>' +
        '<div style="font-size:0.78rem;color:#475569;margin-top:8px;">Date: ' + new Date(r.issuedAt).toLocaleString() + '</div>';
    }

    document.getElementById('topupForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const resultBox = document.getElementById('result');
      const qrBox = document.getElementById('qrBox');
      const [packageId, diamonds, price] = document.getElementById('packageSelect').value.split('|');

      try {
        const res = await fetch('/api/topup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            playerId: document.getElementById('playerId').value.trim(),
            region: document.getElementById('region').value,
            packageId,
            diamonds: Number(diamonds),
            price: Number(price),
            paymentMethod: document.getElementById('paymentMethod').value
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          resultBox.className = 'msg ok';
          resultBox.textContent = 'ជោគជ័យ! Order ID: ' + data.order.orderId;
          document.getElementById('trackOrderId').value = data.order.orderId;

          if (data.qrImageUrl) {
            document.getElementById('qrImg').src = data.qrImageUrl;
            document.getElementById('qrCaption').textContent =
              data.order.paymentMethod + ' • $' + Number(data.order.price).toFixed(2) + ' • ' + data.order.orderId;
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
</html>`;

const fallbackAdminHtml = `<!DOCTYPE html>
<html lang="km">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>CJFS Admin Panel</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; margin: 0; padding: 24px; }
    .wrap { max-width: 960px; margin: 0 auto; }
    .controls { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
    input, button, select { padding: 8px 12px; border-radius: 6px; border: 1px solid #334155; background: #1e293b; color: #fff; }
    button { background: #0284c7; border: none; cursor: pointer; font-weight: 600; }
    button.sec { background: #334155; }
    table { width: 100%; border-collapse: collapse; background: #1e293b; }
    th, td { padding: 10px; border-bottom: 1px solid #334155; text-align: left; font-size: 0.9rem; }
  </style>
</head>
<body>
  <div class="wrap">
    <h2>CJFS Admin Dashboard</h2>
    <div class="controls">
      <input type="password" id="adminPass" placeholder="Admin Password" />
      <input type="text" id="searchQuery" placeholder="ស្វែងរក Order ID ឬ UID..." />
      <select id="statusFilter">
        <option value="">ស្ថានភាពទាំងអស់</option>
        <option value="pending">pending</option>
        <option value="completed">completed</option>
        <option value="cancelled">cancelled</option>
      </select>
      <button onclick="loadOrders()">ស្វែងរក / មើល Orders</button>
      <button class="sec" onclick="exportBackup()">ទាញយក Backup (JSON)</button>
    </div>
    <table>
      <thead>
        <tr>
          <th>Order ID</th>
          <th>UID</th>
          <th>Region</th>
          <th>Package</th>
          <th>Price</th>
          <th>Payment</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody id="ordersBody"></tbody>
    </table>
  </div>
  <script>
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
      const tbody = document.getElementById('ordersBody');
      tbody.innerHTML = data.orders.map(o => \`
        <tr>
          <td>\${o.orderId}</td>
          <td>\${o.playerId}</td>
          <td>\${o.region}</td>
          <td>\${o.packageName || o.diamonds + ' 💎'}</td>
          <td>$\${Number(o.price).toFixed(2)}</td>
          <td>\${o.paymentMethod}</td>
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
      await fetch(\`/api/orders/\${orderId}/status\`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-admin-password': pass },
        body: JSON.stringify({ status })
      });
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
</html>`;

app.get('/admin', (req, res, next) => {
  const adminPath = path.join(__dirname, 'public', 'admin.html');
  if (fs.existsSync(adminPath)) {
    return res.sendFile(adminPath, (err) => {
      if (err) next(err);
    });
  }
  return res.status(200).send(fallbackAdminHtml);
});

app.get('/', (req, res, next) => {
  const indexPath = path.join(__dirname, 'public', 'index.html');
  if (fs.existsSync(indexPath)) {
    return res.sendFile(indexPath, (err) => {
      if (err) next(err);
    });
  }
  return res.status(200).send(fallbackIndexHtml);
});

app.use((req, res) => {
  res.status(404).json({ error: 'Not Found' });
});

app.use((err, req, res, next) => {
  console.error('Server Error:', err);
  res.status(500).json({ error: 'Internal Server Error' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`CJFS Top-Up server running on port ${PORT}`);
});
