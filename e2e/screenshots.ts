// Takes the README screenshots from a local production build with the demo salon.
// Not a test: run it by hand after `pnpm build`, `pnpm db:up` and `pnpm db:migrate:test`:
//   pnpm screenshots
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';

const DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgres://slotwise:slotwise@localhost:5432/slotwise_test';
const WEB = 'http://localhost:3000';
const OUT = 'docs/screenshots';

const servers = [
  spawn('pnpm', ['--filter', 'api', 'start'], {
    env: {
      ...process.env,
      DATABASE_URL,
      PORT: '4000',
      DEMO_RESET_SECRET: 'local-screenshots',
    },
    stdio: 'ignore',
  }),
  spawn('pnpm', ['--filter', 'web', 'start'], {
    env: { ...process.env, API_URL: 'http://localhost:4000' },
    stdio: 'ignore',
  }),
];

async function waitFor(url: string) {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${url} did not start`);
}

try {
  await waitFor('http://localhost:4000/health');
  await waitFor(WEB);
  // Start from the seed, without the bookings an earlier run made.
  await fetch('http://localhost:4000/demo/reset', {
    method: 'POST',
    headers: { 'x-reset-secret': 'local-screenshots' },
  });
  const browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });

  await page.goto(WEB);
  await page.screenshot({ path: `${OUT}/landing.png` });

  // "Try as business owner" seeds the demo salon and opens the dashboard.
  await page.getByRole('button', { name: 'Try as business owner' }).click();
  await page.waitForURL('**/dashboard');
  // Tomorrow: today's bookings may all be over when this runs late in the day.
  const tomorrow = new Date(Date.now() + 24 * 3600_000)
    .toISOString()
    .slice(0, 10);
  await page.goto(`${WEB}/dashboard/bookings?date=${tomorrow}`);
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: `${OUT}/dashboard.png` });

  await page.goto(`${WEB}/b/luna-hair-studio`);
  await page.getByRole('radio').first().check();
  await page.getByLabel('2. Choose who').selectOption({ label: 'Anyone' });
  await page
    .locator('input[name="slot"]')
    .first()
    .waitFor({ state: 'attached' });
  await page.screenshot({ path: `${OUT}/booking.png` });

  await page.locator('input[name="slot"]').first().check({ force: true });
  await page.getByLabel('Name').fill('Linh Nguyen');
  await page.getByLabel('Email').fill('linh@example.com');
  await page.getByLabel('Phone').fill('+84 90 123 4567');
  await page.getByRole('button', { name: 'Book' }).click();
  await page.getByRole('heading', { name: 'Booking confirmed' }).waitFor();
  await page.screenshot({ path: `${OUT}/confirmation.png` });

  await browser.close();
} finally {
  for (const server of servers) server.kill();
}
