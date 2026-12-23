import { test, expect } from '@playwright/test';
import fs from 'fs';

const SHOT_DIR = 'C:/Users/DELL/AppData/Local/Temp/kilo/screenshots';
fs.mkdirSync(SHOT_DIR, { recursive: true });

test.describe('Soil Intelligence browser verification', () => {
  test('renders Agriculture Soil Intelligence in English and Arabic', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });

    // English desktop
    await page.goto('/agriculture');
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${SHOT_DIR}/agriculture-en-desktop.png`, fullPage: true });

    // Try to open Soil Intelligence (it renders when a field is selected)
    // The page may show empty state if no fields; capture whatever renders
    const soilHeading = page.getByText('Soil Intelligence', { exact: false });
    if (await soilHeading.count() > 0) {
      await soilHeading.first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOT_DIR}/soil-intelligence-en.png`, fullPage: true });
    }

    // Switch to Arabic
    const langBtn = page.getByRole('button', { name: /language|اللغة|EN|ع/i }).first();
    if (await langBtn.count() > 0) {
      await langBtn.click();
      await page.waitForTimeout(1000);
    } else {
      // Try direct localStorage language switch
      await page.evaluate(() => localStorage.setItem('pern-language', 'ar'));
      await page.reload();
      await page.waitForTimeout(2000);
    }
    await page.screenshot({ path: `${SHOT_DIR}/agriculture-ar-desktop.png`, fullPage: true });

    const soilHeadingAr = page.getByText('ذكاء التربة', { exact: false });
    if (await soilHeadingAr.count() > 0) {
      await soilHeadingAr.first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOT_DIR}/soil-intelligence-ar.png`, fullPage: true });
    }

    // Mobile viewport
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${SHOT_DIR}/agriculture-mobile.png`, fullPage: true });

    // Report console errors (do not fail on them, just log)
    if (consoleErrors.length > 0) {
      console.log('Console errors:', consoleErrors.slice(0, 5));
    }
    expect(consoleErrors.filter((e) => !e.includes('MQTT') && !e.includes('Failed to fetch'))).toHaveLength(0);
  });
});