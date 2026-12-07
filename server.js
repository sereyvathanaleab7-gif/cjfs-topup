const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'cjfs2026';

const DATA_DIR = path.join(__dirname, 'data');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(ORDERS_FILE)) {
  fs.writeFileSync(ORDERS_FILE, '[]', 'utf8');
}

function readOrders() {
  try {
    return JSON.parse(fs.readFileSync(ORDERS_FILE, 'utf8'));
  } catch (err) {
    console.error('Error reading orders.json:', err);
    return [];
  }
}

function writeOrders(orders) {
  fs.writeFileSync(ORDERS_FILE, JSON.stringify(orders, null, 2), 'utf8');
}

const ALLOWED_REGIONS = ['SG', 'TH', 'VN', 'MY', 'ID', 'PH'];
const ALLOWED_PAYMENTS = ['KHQR', 'ABA', 'WING', 'ACLEDA', 'CARD'];

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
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

app.get('/api/orders', (req, res) => {
  const adminKey = req.headers['x-admin-password'];
  if (!adminKey || adminKey !== ADMIN_PASSWORD) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }
  const orders = readOrders();
  return res.json({ success: true, total: orders.length, orders });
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

const fallbackIndexHtml = `<!DOCTYPE html>
<html lang="km">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>CJFS Free Fire Top-Up (SG)</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; margin: 0; padding: 24px; }
    .card { max-width: 480px; margin: 0 auto; background: #1e293b; padding: 24px; border-radius: 12px; }
    h1 { font-size: 1.4rem; margin-top: 0; color: #38bdf8; }
    label { display: block; margin-top: 12px; font-size: 0.9rem; }
    input, select, button { width: 100%; padding: 10px; margin-top: 6px; border-radius: 8px; border: 1px solid #334155; background: #0f172a; color: #fff; box-sizing: border-box; }
    button { background: #0284c7; border: none; font-weight: bold; cursor: pointer; margin-top: 18px; }
    .msg { margin-top: 14px; padding: 10px; border-radius: 8px; display: none; }
    .ok { background: #065f46; display: block; }
    .err { background: #7f1d1d; display: block; }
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
          resultBox.textContent = 'ជោគជ័យ! Order ID: ' + data.order.orderId;
        } else {
          resultBox.className = 'msg err';
          resultBox.textContent = (data.errors && data.errors.join(', ')) || data.message || 'មានបញ្ហា';
        }
      } catch (err) {
        resultBox.className = 'msg err';
        resultBox.textContent = 'មិនអាចភ្ជាប់ទៅ Server បានទេ';
      }
    });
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
    .wrap { max-width: 900px; margin: 0 auto; }
    input, button, select { padding: 8px 12px; border-radius: 6px; border: 1px solid #334155; background: #1e293b; color: #fff; }
    button { background: #0284c7; border: none; cursor: pointer; }
    table { width: 100%; border-collapse: collapse; margin-top: 20px; background: #1e293b; }
    th, td { padding: 10px; border-bottom: 1px solid #334155; text-align: left; font-size: 0.9rem; }
  </style>
</head>
<body>
  <div class="wrap">
    <h2>CJFS Admin Dashboard</h2>
    <div>
      <input type="password" id="adminPass" placeholder="បញ្ចូល Admin Password" />
      <button onclick="loadOrders()">ចូលមើល Orders</button>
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
      const res = await fetch('/api/orders', { headers: { 'x-admin-password': pass } });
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
