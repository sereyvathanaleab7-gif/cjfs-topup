# CJFS Free Fire Top-Up (SG Region)

## រចនាសម្ព័ន្ធឯកសារ (Project Structure)
- `server.js` — Backend Express server (API បញ្ជាទិញ, បង្កើត QR, Receipt, ស្វែងរក Order, Admin API & Fallback HTML)
- `public/index.html` — ទំព័រទិញ Top-Up, បង្ហាញ QR Code, វិក្កយបត្រ និងពិនិត្យស្ថានភាព Order
- `public/admin.html` — ផ្ទាំងគ្រប់គ្រង Orders, ស្វែងរក, ប្តូរស្ថានភាព និងទាញយក Backup JSON
- `package.json`, `Dockerfile`, `render.yaml` — ឯកសារកំណត់រចនាសម្ព័ន្ធសម្រាប់ Node 20 និង Render

## របៀប Deploy លើ Render
1. Upload ឯកសារទាំងអស់ក្នុងកញ្ចប់នេះទៅកាន់ root folder នៃ GitHub Repository របស់អ្នក។
2. នៅលើ Render Dashboard > **Environment** សូមបន្ថែម `ADMIN_PASSWORD` (លំនាំដើម: `cjfs2026`)។
3. ចុច **Manual Deploy > Deploy latest commit**។
