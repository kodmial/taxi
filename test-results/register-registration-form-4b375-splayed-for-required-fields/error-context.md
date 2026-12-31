# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: register.test.ts >> registration form validation errors are displayed for required fields
- Location: tests/Browser/register.test.ts:21:1

# Error details

```
Error: page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:8000/register
Call log:
  - navigating to "http://127.0.0.1:8000/register", waiting until "load"

```

# Test source

```ts
  1  | import { test, expect } from '@playwright/test';
  2  | 
  3  | test('registration form renders with all required fields', async ({ page }) => {
  4  |     await page.goto('/register');
  5  |     await expect(page).toHaveTitle(/Create account/);
  6  | 
  7  |     // Verify form exists
  8  |     await expect(page.locator('form[data-auth-form="register"]')).toBeVisible();
  9  | 
  10 |     // Verify input fields are present
  11 |     await expect(page.locator('input[name="name"]')).toBeVisible();
  12 |     await expect(page.locator('input[name="email"]')).toBeVisible();
  13 |     await expect(page.locator('select[name="role"]')).toBeVisible();
  14 |     await expect(page.locator('input[name="password"]')).toBeVisible();
  15 |     await expect(page.locator('input[name="password_confirmation"]')).toBeVisible();
  16 | 
  17 |     // Verify submit button
  18 |     await expect(page.locator('button[type="submit"]')).toBeVisible();
  19 | });
  20 | 
  21 | test('registration form validation errors are displayed for required fields', async ({ page }) => {
> 22 |     await page.goto('/register');
     |                ^ Error: page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:8000/register
  23 | 
  24 |     // Extract CSRF token from the form
  25 |     const csrfInput = page.locator('input[name="_token"]');
  26 |     const csrfValue = await csrfInput.getAttribute('value');
  27 | 
  28 |     // Submit empty form with CSRF token via evaluate
  29 |     await page.evaluate((csrf) => {
  30 |         const form = document.querySelector('form[data-auth-form="register"]');
  31 |         const tokenInput = form.querySelector('input[name="_token"]');
  32 |         if (tokenInput) tokenInput.value = csrf;
  33 |         
  34 |         // Trigger submission with empty data
  35 |         const data = {
  36 |             name: '',
  37 |             email: '',
  38 |             password: '',
  39 |             password_confirmation: '',
  40 |             role: '',
  41 |         };
  42 |         
  43 |         // Submit form data
  44 |         const formData = new FormData(form);
  45 |         for (const [key, value] of Object.entries(data)) {
  46 |             formData.append(key, value);
  47 |         }
  48 |         
  49 |         form.submit();
  50 |     }, csrfValue);
  51 | 
  52 |     // Verify validation errors are shown
  53 |     await expect(page.locator('[role="alert"]').first()).toBeVisible();
  54 |     
  55 |     // Check that Russian validation error messages are displayed in the summary
  56 |     const errorTexts = page.locator('[role="alert"] li');
  57 |     const errorCount = await errorTexts.count();
  58 |     // There are validation errors for name, email, password, role (4 fields)
  59 |     // password_confirmation has no required rule in FormRequest
  60 |     // We verify at least 3 errors are shown (name, email, role); password error may also be present
  61 |     await expect(errorCount).toBeGreaterThanOrEqual(3);
  62 |     
  63 |     // Check that error spans are present (at least 3 of the 5 fields have validation errors)
  64 |     const errorSpans = page.locator('span.text-red-600');
  65 |     const spanCount = await errorSpans.count();
  66 |     await expect(spanCount).toBeGreaterThanOrEqual(3);
  67 | });
  68 | 
  69 | test('registration form can be submitted with valid data', async ({ page }, testInfo) => {
  70 |     // Skip if no base URL configured
  71 |     if (!testInfo.baseURL) {
  72 |         test.skip('No baseURL configured');
  73 |     }
  74 | 
  75 |     await page.goto('/register');
  76 | 
  77 |     // Fill in the form
  78 |     await page.fill('input[name="name"]', 'Test User');
  79 |     await page.fill('input[name="email"]', 'test@example.com');
  80 |     await page.selectOption('select[name="role"]', 'client');
  81 |     await page.fill('input[name="password"]', 'secret-password');
  82 |     await page.fill('input[name="password_confirmation"]', 'secret-password');
  83 | 
  84 |     // Submit the form
  85 |     await page.click('button[type="submit"]');
  86 | 
  87 |     // Should redirect based on role
  88 |     await page.waitForURL('/client', { timeout: 5000 }).catch(() => {
  89 |         // Could also redirect to driver path
  90 |     });
  91 | });
```