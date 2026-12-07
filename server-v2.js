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

// មុខងារអានទិន្នន័យ Orders ដោយសុវត្ថិភាព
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

// មុខងាររក្សាទុកទិន្នន័យ Orders ដោយប្រើ Atomic Write (សរសេរចូល temp file មុននឹង rename) ដើម្បីការពារការខូចទិន្នន័យ
function writeOrders(orders) {
  const tempFile = `${ORDERS_FILE}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(orders, null, 2), 'utf8');
  fs.renameSync(tempFile, ORDERS_FILE);
}

const ALLOWED_REGIONS = ['SG', 'TH', 'VN', 'MY', 'ID', 'PH'];
const ALLOWED_PAYMENTS = ['KHQR', 'ABA', 'WING', 'ACLEDA', 'CARD'];

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok', totalOrders: readOrders().length });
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
  const diamonds = Number(body.diamonds);
  const price = Number(body.price);
  const paymentMethod = String(body.paymentMethod || '').trim().toUpperCase();

  if (!/^\d{5,20}$/.test(playerId)) {
    errors.push('playerId ត្រូវតែជាលេខ ពី 5 ទៅ 20 ខ្ទង់');
  }
  if (!ALLOWED_REGIONS.includes(region)) {
    errors.push(`region មិនត្រឹមត្រូវ (អនុញ្ញាតតែ: ${ALLOWED_REGIONS.join(', ')})`);
  }
  if (!packageId) {
    errors.push('ត្រូវការ packageId');
  }
  if (!Number.isInteger(diamonds) || diamonds <= 0) {
    errors.push('diamonds ត្រូវតែជាចំនួនគត់ធំជាង 0');
  }
  if (Number.isNaN(price) || price <= 0) {
    errors.push('price ត្រូវតែជាតម្លៃលេខធំជាង 0');
  }
  if (!ALLOWED_PAYMENTS.includes(paymentMethod)) {
    errors.push(`paymentMethod មិនត្រឹមត្រូវ (អនុញ្ញាតតែ: ${ALLOWED_PAYMENTS.join(', ')})`);
  }

  return {
    isValid: errors.length === 0,
    errors,
    data: { playerId, region, packageId, diamonds, price, paymentMethod },
  };
}

// API បង្កើតការបញ្ជាទិញថ្មី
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

// API ស្វែងរក Order តាម Order ID (សម្រាប់អតិថិជនពិនិត្យស្ថានភាពការទិញ)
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

  return res.json({
    success: true,
    order: {
      orderId: order.orderId,
      playerId: order.playerId,
      region: order.region,
      diamonds: order.diamonds,
      price: order.price,
      paymentMethod: order.paymentMethod,
      status: order.status,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt || null,
    },
  });
});

// API សម្រាប់ Admin មើលបញ្ជី Orders ទាំងអស់ ឬស្វែងរកតាម query (?q=...)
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

// API សម្រាប់ Admin Export ទិន្នន័យ Backup ជា JSON file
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

// API សម្រាប់ Admin កែស្ថានភាព Order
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

const fallbackIndexHtml = `<!DOCTYPE html>
<html lang="km">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>CJFS Free Fire Top-Up (SG)</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; margin: 0; padding: 24px; }
    .card { max-width: 480px; margin: 0 auto 20px auto; background: #1e293b; padding: 24px; border-radius: 12px; }
    h1, h2 { font-size: 1.3rem; margin-top: 0; color: #38bdf8; }
    label { display: block; margin-top: 12px; font-size: 0.9rem; }
    input, select, button { width: 100%; padding: 10px; margin-top: 6px; border-radius: 8px; border: 1px solid #334155; background: #0f172a; color: #fff; box-sizing: border-box; }
    button { background: #0284c7; border: none; font-weight: bold; cursor: pointer; margin-top: 16px; }
    button:hover { background: #0369a1; }
    .msg { margin-top: 14px; padding: 12px; border-radius: 8px; display: none; font-size: 0.92rem; line-height: 1.5; }
    .ok { background: #065f46; display: block; }
    .err { background: #7f1d1d; display: block; }
    .info { background: #1e3a8a; display: block; }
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
      <label>កញ្ចប់ Diamonds</label>
      <select id="packageSelect">
        <option value="pkg_100|100|1.25">100 Diamonds - $1.25</option>
        <option value="pkg_310|310|3.50">310 Diamonds - $3.50</option>
        <option value="pkg_520|520|5.75">520 Diamonds - $5.75</option>
        <option value="pkg_1060|1060|11.00">1060 Diamonds - $11.00</option>
      </select>
      <label>វិធីបង់ប្រាក់</label>
      <select id="paymentMethod">
        <option value="KHQR">KHQR</option>
        <option value="ABA">ABA</option>
        <option value="WING">Wing</option>
        <option value="ACLEDA">ACLEDA</option>
      </select>
      <button type="submit">បញ្ជាទិញឥឡូវនេះ</button>
    </form>
    <div id="result" class="msg"></div>
  </div>

  <div class="card">
    <h2>ពិនិត្យស្ថានភាព Order (Track Order)</h2>
    <input type="text" id="trackOrderId" placeholder="បញ្ចូលលេខ Order ID (ឧ. ORD-A1B2C3)" />
    <button type="button" onclick="trackOrder()">ស្វែងរក Order</button>
    <div id="trackResult" class="msg"></div>
  </div>

  <script>
    document.getElementById('topupForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const resultBox = document.getElementById('result');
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
          resultBox.textContent = 'ជោគជ័យ! Order ID របស់អ្នកគឺ: ' + data.order.orderId + ' (សូមរក្សាទុកលេខនេះ)';
          document.getElementById('trackOrderId').value = data.order.orderId;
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
                          '<strong>កញ្ចប់:</strong> ' + o.diamonds + ' Diamonds ($' + o.price + ')<br>' +
                          '<strong>ស្ថានភាព:</strong> ' + o.status.toUpperCase();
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
          <th>Diamonds</th>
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
          <td>\${o.diamonds}</td>
          <td>$\${o.price}</td>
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
