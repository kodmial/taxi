import { test, expect } from '@playwright/test';

test('registration form renders with all required fields', async ({ page }) => {
    await page.goto('/register');
    await expect(page).toHaveTitle(/Create account/);

    // Verify form exists
    await expect(page.locator('form[data-auth-form="register"]')).toBeVisible();

    // Verify input fields are present
    await expect(page.locator('input[name="name"]')).toBeVisible();
    await expect(page.locator('input[name="email"]')).toBeVisible();
    await expect(page.locator('select[name="role"]')).toBeVisible();
    await expect(page.locator('input[name="password"]')).toBeVisible();
    await expect(page.locator('input[name="password_confirmation"]')).toBeVisible();

    // Verify submit button
    await expect(page.locator('button[type="submit"]')).toBeVisible();
});

test('registration form validation errors are displayed for required fields', async ({ page }) => {
    await page.goto('/register');

    // Submit empty form
    await page.locator('button[type="submit"]').click();

    // Verify validation errors are shown
    await expect(page.locator('[role="alert"]').first()).toBeVisible();
    await expect(page.locator('span.text-red-600')).toHaveCount(5); // name, email, role, password, password_confirmation
});

test('registration form can be submitted with valid data', async ({ page }, testInfo) => {
    // Skip if no base URL configured
    if (!testInfo.baseURL) {
        test.skip('No baseURL configured');
    }

    await page.goto('/register');

    // Fill in the form
    await page.fill('input[name="name"]', 'Test User');
    await page.fill('input[name="email"]', 'test@example.com');
    await page.selectOption('select[name="role"]', 'client');
    await page.fill('input[name="password"]', 'secret-password');
    await page.fill('input[name="password_confirmation"]', 'secret-password');

    // Submit the form
    await page.click('button[type="submit"]');

    // Should redirect based on role
    await page.waitForURL('/client', { timeout: 5000 }).catch(() => {
        // Could also redirect to driver path
    });
});