# Scraper API: Dokumentasi

Base URL: `https://scraper.akuonline.my.id`

API ini membuka halaman web dengan browser Chrome sungguhan (headful di dalam container), mengambil teks dari satu elemen lewat CSS selector, lalu mengubahnya menjadi **angka** (dibuat untuk mengambil harga).

## 1. Autentikasi

Semua endpoint `/v2` wajib memakai API key. Kirim salah satu header ini:

| Cara | Contoh |
|---|---|
| Header `X-API-Key` | `X-API-Key: sk_xxxxxxxx` |
| Header `Authorization` | `Authorization: Bearer sk_xxxxxxxx` |

Key disimpan di server, di file `~/services/scraper-api/src/.env`:

```
API_KEYS=sk_xxxxxxxx
```

- Untuk beberapa key (mis. satu per aplikasi), pisahkan dengan koma: `API_KEYS=key1,key2`.
- Setelah mengubah `.env`, terapkan dengan `cd ~/services/scraper-api && docker compose up -d`.
- Kalau `API_KEYS` kosong, semua request ke `/v2` ditolak (503). Ini disengaja, supaya API tidak terbuka tanpa sengaja.
- Jangan commit `.env` dan jangan tempel key di chat atau tiket. File ini sudah masuk `.gitignore`.

## 2. Endpoint

### `GET /`: cek hidup (tanpa key)

```bash
curl https://scraper.akuonline.my.id/
```

```json
{ "status": "OK", "app_version": "2.3.0", "timestamp": "12/18/2026, 9:14:57 AM" }
```

### `GET /v2`: scrape satu elemen (butuh key)

Parameter dikirim sebagai **JSON di body**, bukan di query string, dengan method `GET`. Ini desain bawaan skripnya. Sebagian klien HTTP membuang body pada `GET`, jadi pastikan klien Anda mengirimnya.

| Field | Wajib | Keterangan |
|---|---|---|
| `url` | ya | Halaman yang dibuka. |
| `selector` | ya | CSS selector elemen yang berisi angka. **Harus cocok dengan tepat satu elemen.** |
| `name` | ya | Label bebas, hanya dikembalikan apa adanya di respons. |
| `key` | ya | Label bebas (mis. ID produk), hanya dikembalikan di respons. **Bukan API key.** |

Contoh:

```bash
curl -X GET https://scraper.akuonline.my.id/v2 \
  -H "Content-Type: application/json" \
  -H "X-API-Key: $SCRAPER_KEY" \
  -d '{
    "name": "Produk A",
    "key": "sku-001",
    "url": "https://toko.example.com/produk-a",
    "selector": "span.price"
  }'
```

Respons sukses (HTTP 200):

```json
{
  "success": true,
  "error": null,
  "data": {
    "name": "Produk A",
    "url": "https://toko.example.com/produk-a",
    "selector": "span.price",
    "key": "sku-001",
    "value": 1234567,
    "fetched_at": "2026-12-18 16:14:51"
  }
}
```

`fetched_at` memakai zona waktu Asia/Jakarta.

## 3. Kode respons

| HTTP | Isi | Artinya |
|---|---|---|
| 200 | `success: true` | Berhasil, angka ada di `data.value`. |
| 400 | `{"error":"Missing URL"}` (atau `Missing selector` / `Missing name` / `Missing key`) | Ada field wajib yang kosong. |
| 401 | `{"success":false,"error":"UNAUTHORIZED"}` | API key tidak dikirim atau salah. |
| 500 | `{"success":false,"error":"SCRAPE_FAILED"}` | Scrape gagal (lihat bagian 5). |
| 503 | `{"success":false,"error":"AUTH_NOT_CONFIGURED"}` | `API_KEYS` belum diatur di server. |

Pengecekan key dilakukan lebih dulu daripada validasi field, jadi request tanpa key selalu 401.

## 4. Cara teks diubah menjadi angka

Semua karakter selain angka, titik, dan koma dibuang, lalu pemisah desimal ditentukan otomatis:

| Teks di halaman | `value` |
|---|---|
| `Rp 1.234.567` | `1234567` |
| `1,234.56` | `1234.56` |
| `1.234,56` | `1234.56` |
| `12,5` | `12.5` |
| `12.345` | `12345` (tiga digit setelah pemisah dianggap ribuan) |

Teks tanpa angka (mis. hanya "Habis") gagal dan menghasilkan 500, karena API ini memang khusus harga.

## 5. Kalau muncul `SCRAPE_FAILED`

Respons hanya memberi tahu "gagal". Penyebab sebenarnya ada di log:

```bash
ssh homelab-fm 'docker logs --tail 40 scraper-api'
```

| Pesan di log | Penyebab | Solusi |
|---|---|---|
| `strict mode violation ... resolved to N elements` | Selector cocok dengan lebih dari satu elemen | Buat selector lebih spesifik |
| `Timeout 10000ms exceeded ... waiting for locator` | Elemen tidak muncul dalam 10 detik (selector salah, halaman berubah, atau diblokir situs) | Cek selector di DevTools, atau buka halaman manual |
| `No result found or the result is empty` | Elemen ada, tetapi teksnya tidak berisi angka yang bisa dibaca | Cek isi elemen |
| `page.goto: Timeout 60000ms` | Halaman tidak termuat dalam 60 detik | Cek URL dan koneksi |
| `Failed to launch chromium` | Chrome tidak ditemukan | Lihat bagian 7 |

## 6. Batasan

- **Satu browser per request.** Setiap request membuka dan menutup Chrome sendiri, memakan waktu beberapa detik dan cukup banyak RAM. Container dibatasi 2 GB (`shm_size` 1 GB), jadi jangan kirim banyak request bersamaan. Kirim berurutan atau beberapa sekaligus, dan perhatikan memori kalau mulai lambat.
- Batas waktu: 60 detik untuk memuat halaman, 10 detik untuk menunggu elemen.
- Tidak ada rate limit dan tidak ada antrian di aplikasinya.
- Situs dengan proteksi bot yang ketat (CAPTCHA, Turnstile aktif) bisa memblokir. API ini tidak menyelesaikan CAPTCHA.
- Gunakan hanya pada situs yang memperbolehkannya (cek ToS dan `robots.txt`).

## 7. Operasional

Lokasi: `~/services/scraper-api` di `homelab-fm`.

```bash
cd ~/services/scraper-api
docker compose up -d             # jalankan atau terapkan perubahan konfigurasi
docker restart scraper-api       # setelah edit src/index.js (folder src di-mount)
docker logs -f scraper-api       # lihat log
```

- **Versi Chrome:** tidak perlu lagi diedit manual. `findChromePath()` di `src/index.js` memakai build `chromium-*` terbaru yang terinstal.
- **Ganti API key:** edit `src/.env`, lalu `docker compose up -d`. Key lama langsung tidak berlaku.
- **Tes cepat tanpa situs eksternal:**

  ```bash
  curl -X GET https://scraper.akuonline.my.id/v2 \
    -H "Content-Type: application/json" -H "X-API-Key: $SCRAPER_KEY" \
    -d '{"name":"t","key":"k","url":"data:text/html,<span id=p>Rp 1.234.567</span>","selector":"#p"}'
  ```

  Harus mengembalikan `"value": 1234567`.
