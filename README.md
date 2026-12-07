# CJFS Free Fire Top-Up (SG Region) — Real KHQR Edition

- **លេខគណនីធនាគារ (Bank Account):** `020246736`

## របៀបដាក់ KHQR String ពិតរបស់អ្នក (មាន 2 ជម្រើស)

### វិធីទី 1៖ ដាក់តាម Admin Dashboard (ងាយស្រួលបំផុត)
1. ចូលទៅកាន់ `/admin` ហើយវាយបញ្ចូល `ADMIN_PASSWORD`។
2. នៅក្នុងប្រអប់ **«កំណត់ KHQR String ពិតរបស់អ្នក»** សូមបិទភ្ជាប់ KHQR String ពិត (ដែលចាប់ផ្តើមដោយ `000201...`) រួចចុច **រក្សាទុក KHQR**។

### វិធីទី 2៖ ដាក់តាម Environment Variable (`KHQR_STRING`)
1. នៅលើ Render Dashboard > **Environment** សូមបន្ថែម៖
   - `ADMIN_PASSWORD` = ពាក្យសម្ងាត់ Admin របស់អ្នក (លំនាំដើម: `cjfs2026`)
   - `KHQR_STRING` = KHQR string ពិតរបស់អ្នក (ឧ. `000201010211...`)
2. ចុច **Manual Deploy > Deploy latest commit**។

## មុខងារ KHQR ស្វ័យប្រវត្តិ
- ពេលអតិថិជនជ្រើសរើសកញ្ចប់ Diamonds Server នឹងយក KHQR String ពិតរបស់អ្នក មកបញ្ចូលតម្លៃទឹកប្រាក់ (Tag `54`) និងគណនា CRC16 Checksum (Tag `63`) ឡើងវិញដោយស្វ័យប្រវត្តិ ដើម្បីឲ្យស្កេនចេញចំនួនលុយត្រូវតាមកញ្ចប់ក្នុង App ធនាគារ (ABA, ACLEDA, Wing, Bakong...)។
