# CJFS Free Fire Top-Up (SG Region) — Complete Edition

- **លេខគណនីធនាគារ (Bank Account):** `020246736`

## រចនាសម្ព័ន្ធឯកសារ (Project Structure)
- `server.js` — Backend Express (Real Dynamic KHQR + CRC16, Account `020246736`, Orders API, Receipt & Admin API)
- `public/index.html` — ទំព័រទិញ Top-Up (ជ្រើសរើសកញ្ចប់ជា Card, បង្ហាញ KHQR & លេខកុង `020246736`, វិក្កយបត្រ PDF និង Track Order)
- `public/admin.html` — ផ្ទាំង Admin Dashboard (ស្ថិតិចំណូល, គ្រប់គ្រង Orders, កំណត់ KHQR String ពិត + មើលគំរូ QR និង Export JSON)
- `.env.example`, `package.json`, `Dockerfile`, `render.yaml` — ឯកសារកំណត់រចនាសម្ព័ន្ធសម្រាប់ Node 20, Docker និង Render

## របៀបដាក់ KHQR String ពិតរបស់អ្នក
1. បើកទំព័រ `/admin` ហើយវាយបញ្ចូល `ADMIN_PASSWORD` (លំនាំដើម: `cjfs2026`)។
2. បិទភ្ជាប់ **KHQR String ពិត** របស់គណនី `020246736` (ចាប់ផ្តើមដោយ `000201...`) រួចចុច **រក្សាទុក KHQR**។
   - *ឬ* កំណត់តាម Environment Variable `KHQR_STRING` នៅលើ Render Dashboard។

## របៀបដំណើរការលើ Localhost ឬ Render
- **Localhost:** `npm install` រួច `npm start` ហើយបើក `http://localhost:3000`
- **Render:** Upload ឯកសារទាំងអស់ទៅ GitHub ហើយភ្ជាប់ជាមួយ Render Web Service។
