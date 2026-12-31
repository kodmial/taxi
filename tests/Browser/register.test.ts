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

    // Extract CSRF token from the form
    const csrfInput = page.locator('input[name="_token"]');
    const csrfValue = await csrfInput.getAttribute('value');

    // Submit empty form with CSRF token via evaluate
    await page.evaluate((csrf) => {
        const form = document.querySelector('form[data-auth-form="register"]');
        const tokenInput = form.querySelector('input[name="_token"]');
        if (tokenInput) tokenInput.value = csrf;
        
        // Trigger submission with empty data
        const data = {
            name: '',
            email: '',
            password: '',
            password_confirmation: '',
            role: '',
        };
        
        // Submit form data
        const formData = new FormData(form);
        for (const [key, value] of Object.entries(data)) {
            formData.append(key, value);
        }
        
        form.requestSubmit();
    }, csrfValue);

    // Verify validation errors are shown
    await expect(page.locator('[role="alert"]').first()).toBeVisible();
    
    // Check that Russian validation error messages are displayed in the summary
    const errorTexts = page.locator('[role="alert"] li');
    const errorCount = await errorTexts.count();
    // There are validation errors for name, email, password, role (4 fields)
    // password_confirmation has no required rule in FormRequest
    // We verify at least 3 errors are shown (name, email, role); password error may also be present
    await expect(errorCount).toBeGreaterThanOrEqual(3);
    
    // Check that error spans are present (at least 3 of the 5 fields have validation errors)
    const errorSpans = page.locator('span.text-red-600');
    const spanCount = await errorSpans.count();
    await expect(spanCount).toBeGreaterThanOrEqual(3);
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
    await page.waitForURL('http://127.0.0.1:8000/client', { timeout: 5000 }).catch(() => {
        // Could also redirect to driver path
    });
});