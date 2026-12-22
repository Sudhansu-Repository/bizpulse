// Takes feature screenshots of the running BizPulse app into docs/screenshots/.
// Requires the app running (web dev server on :5173, API on :4000).
import puppeteer from 'puppeteer-core';
import { mkdir } from 'node:fs/promises';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = 'http://localhost:5173';
const OUT = 'docs/screenshots';

const SHOTS = [
  { file: '01-login.png', url: '/login', waitText: 'Sign in' },
  { file: '02-dashboards.png', url: '/', waitText: 'Revenue Overview' },
  { file: '03-dashboard-detail.png', url: '/dashboards/1', waitText: 'Total Revenue' },
  { file: '04-datasets.png', url: '/datasets', waitText: 'Orders' },
  { file: '05-ask.png', url: '/ask', ask: 'total revenue by region', waitText: 'Breakdown' },
  { file: '06-logs.png', url: '/logs', waitText: 'Query Logs' },
  { file: '07-jobs.png', url: '/jobs', waitText: 'Email Outbox' },
];

await mkdir(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--window-size=1440,900'],
  defaultViewport: { width: 1440, height: 900 },
});

const page = await browser.newPage();
const token = await page.evaluate(async () => {
  const r = await fetch('http://localhost:4000/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@bizpulse.local', password: 'Passw0rd!2026' }),
  });
  return (await r.json()).token;
});

for (const shot of SHOTS) {
  if (shot.file !== '01-login.png') {
    await page.evaluateOnNewDocument((t) => localStorage.setItem('bp_token', t), token);
  } else {
    await page.evaluateOnNewDocument(() => localStorage.removeItem('bp_token'));
  }

  await page.goto(BASE + shot.url, { waitUntil: 'networkidle0', timeout: 30000 });

  if (shot.ask) {
    await page.type('input[type="text"]', shot.ask);
    await Promise.all([
      page.waitForSelector('table', { timeout: 15000 }),
      page.click('button[type="submit"]'),
    ]);
    await new Promise((r) => setTimeout(r, 800));
  } else {
    await page.waitForFunction(
      (txt) => document.body.innerText.includes(txt),
      { timeout: 15000 },
      shot.waitText,
    );
    await new Promise((r) => setTimeout(r, 600));
  }

  await page.screenshot({ path: `${OUT}/${shot.file}` });
  console.log('saved', shot.file);
}

await browser.close();
console.log('done');