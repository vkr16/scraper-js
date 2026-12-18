const { chromium } = require('playwright');
const express = require('express');
const fs = require('fs');
const crypto = require('crypto');
const app = express();

app.use(express.json());

const PORT = 3000;
const HEADLESS = false;
const LOG = true;

// --- Autentikasi API key -------------------------------------------------
// Key diambil dari env API_KEYS (pisahkan dengan koma bila lebih dari satu).
// Kirim lewat header `X-API-Key: <key>` atau `Authorization: Bearer <key>`.
// Bila tidak ada key yang dikonfigurasi, semua request ke /v2 ditolak (fail closed).
const API_KEYS = (process.env.API_KEYS || '')
    .split(',')
    .map(k => k.trim())
    .filter(Boolean);

function safeEqual(a, b) {
    const ha = crypto.createHash('sha256').update(String(a)).digest();
    const hb = crypto.createHash('sha256').update(String(b)).digest();
    return crypto.timingSafeEqual(ha, hb);
}

function requireApiKey(req, res, next) {
    if (API_KEYS.length === 0) {
        console.log('API_KEYS is not configured; rejecting request');
        return res.status(503).json({ success: false, error: 'AUTH_NOT_CONFIGURED' });
    }
    let provided = req.get('x-api-key') || '';
    if (!provided) {
        const m = /^Bearer\s+(.+)$/i.exec(req.get('authorization') || '');
        if (m) provided = m[1].trim();
    }
    const ok = provided !== '' && API_KEYS.some(k => safeEqual(provided, k));
    if (!ok) {
        return res.status(401).json({ success: false, error: 'UNAUTHORIZED' });
    }
    next();
}

app.get('/', (req, res) => {
    res.json({ status: 'OK', app_version: '2.3.0', timestamp: new Date().toLocaleString() });
});

app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
});

app.get('/v2', requireApiKey, async (req, res) => {
    const { name, key, url, selector } = req.body || {};

    if (!url) return res.status(400).json({ error: 'Missing URL' });
    if (!selector) return res.status(400).json({ error: 'Missing selector' });
    if (!name) return res.status(400).json({ error: 'Missing name' });
    if (!key) return res.status(400).json({ error: 'Missing key' });

    try {
        const value = await loadPage({ url, selector });
        if (value === null || value === undefined) {
            console.log("Thrown error : No result found or the result is empty")
	    throw new Error('No result found or the result is empty');
        }

        return res.json({
            success: true,
            error: null,
            data: {
                name,
                url,
                selector,
                key,
                value,
                fetched_at: new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Jakarta' }).replace('T', ' ')
            }
        });
    } catch (err) {
        if (LOG) console.log(err);
        return res.status(500).json({
            success: false,
            error: err.code || "SCRAPE_FAILED",
        });
    }
});

// Cari build Chromium terbaru yang terinstal, supaya tidak perlu edit versi manual
// setiap kali `npx playwright install` mengunduh Chrome versi baru.
function findChromePath() {
    const base = process.env.PLAYWRIGHT_BROWSERS_PATH || '/root/.cache/ms-playwright';
    const dirs = fs.readdirSync(base)
        .filter(d => /^chromium-\d+$/.test(d))
        .sort((a, b) => parseInt(b.split('-')[1], 10) - parseInt(a.split('-')[1], 10));
    for (const d of dirs) {
        const p = `${base}/${d}/chrome-linux64/chrome`;
        if (fs.existsSync(p)) return p;
    }
    throw new Error('Chromium executable not found in ' + base);
}

async function loadPage({ url, selector }) {
    if (!url) throw new Error('url is required');
    if (!selector) throw new Error('selector is required');

    const browser = await chromium.launch({
        headless: HEADLESS,
        executablePath: findChromePath(),
        args: ['--no-sandbox', '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disk-cache-size=0',
            '--media-cache-size=0',
            '--disable-application-cache',
            '--disable-cache',
            '--incognito']
    });
    const page = await browser.newPage();

    try {
        await page.addInitScript(() => {
            Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        });
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });

        const elHandle = page.locator(selector);
        const raw = await elHandle.evaluate(node => node.innerHTML, undefined, { timeout: 10000 });
        const value = parsePrice(raw);

        await browser.close();
        return value;
    } catch (err) {
        if (LOG) console.log(err);
        try { await browser.close(); } catch (_) { }
        throw err;
    }
}

function parsePrice(value) {
    if (!value) return null;
    let cleaned = value.replace(/[^0-9.,]/g, '');

    const lastDot = cleaned.lastIndexOf('.');
    const lastComma = cleaned.lastIndexOf(',');

    let decimalSeparator = null;

    if (lastDot > -1 && lastComma > -1) {
        decimalSeparator = lastDot > lastComma ? '.' : ',';
    } else if (lastComma > -1) {
        const parts = cleaned.split(',');
        if (parts[parts.length - 1].length !== 3) {
            decimalSeparator = ',';
        }
    } else if (lastDot > -1) {
        const parts = cleaned.split('.');
        if (parts[parts.length - 1].length !== 3) {
            decimalSeparator = '.';
        }
    }

    let normalized = cleaned;

    if (decimalSeparator) {
        const regex = decimalSeparator === '.' ? /,/g : /\./g;
        normalized = normalized.replace(regex, '');
        if (decimalSeparator === ',') {
            normalized = normalized.replace(',', '.');
        }
    } else {
        normalized = normalized.replace(/[.,]/g, '');
    }

    const result = Number(normalized);
    return isNaN(result) ? null : result;
}
