# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: interaction.test.ts >> Real interaction tests with JavaScript bundle >> my location button works after map pan
- Location: tests/Browser/interaction.test.ts:221:5

# Error details

```
TimeoutError: page.waitForSelector: Timeout 10000ms exceeded.
Call log:
  - waiting for locator('[data-taxi-map][data-taxi-map-initialized="true"]') to be visible

```

# Page snapshot

```yaml
- generic [ref=e1]:
  - link "Skip to content" [ref=e2] [cursor=pointer]:
    - /url: "#main-content"
  - generic [ref=e3]:
    - banner [ref=e4]:
      - heading "Log in" [level=1] [ref=e6]
    - main [ref=e7]:
      - generic [ref=e9]:
        - generic [ref=e10]:
          - paragraph [ref=e11]: Taxi
          - heading "Log in" [level=2] [ref=e12]
          - paragraph [ref=e13]: Sign in to order or accept rides.
        - generic [ref=e14]:
          - generic [ref=e15]:
            - generic [ref=e16]: Email
            - textbox "Email" [active] [required] [ref=e17]
          - generic [ref=e18]:
            - generic [ref=e19]: Password
            - textbox "Password" [required] [ref=e20]
          - generic [ref=e21]:
            - checkbox "Remember me" [ref=e22]
            - generic [ref=e23]: Remember me
          - generic [ref=e24]:
            - button "Log in" [ref=e25]
            - paragraph [ref=e26]:
              - text: Do not have an account?
              - link "Register" [ref=e27] [cursor=pointer]:
                - /url: /register
```

# Test source

```ts
  124 |         expect(mapBounding).not.toBeNull();
  125 |     });
  126 | 
  127 |     test('geolocation denied falls back to manual mode', async ({ page }) => {
  128 |         // Override to simulate denied geolocation
  129 |         await page.addInitScript(() => {
  130 |             const defaultCoords = { latitude: 55.751244, longitude: 37.618423, accuracy: 100 };
  131 |             const stubGeolocation = {
  132 |                 watchPosition: (success, error) => {
  133 |                     // Simulate denied geolocation
  134 |                     error({ code: 1, message: 'Доступ к геолокации запрещен' });
  135 |                 },
  136 |                 clearWatch: () => 1,
  137 |                 getCurrentPosition: (success, error) => {
  138 |                     error({ code: 1, message: 'Доступ к геолокации запрещен' });
  139 |                 },
  140 |             };
  141 |             globalThis.navigator.geolocation = stubGeolocation;
  142 |         });
  143 | 
  144 |         await page.goto(`${BASE_URL}/client`);
  145 | 
  146 |         // The app should fall back to manual mode when geolocation is denied
  147 |         // Check that the location error is shown or the manual input is available
  148 |         const locationError = page.locator('[data-location-error]');
  149 |         // Either error is shown or the app falls back to manual input
  150 |         const hasError = await locationError.isVisible();
  151 |         const hasManualInput = await page.locator('input[data-address-input="pickup"]').isVisible();
  152 |         expect(hasError || hasManualInput).toBe(true);
  153 |     });
  154 | 
  155 |     test('geolocation unavailable shows error message', async ({ page }) => {
  156 |         await page.addInitScript(() => {
  157 |             const stubGeolocation = {
  158 |                 watchPosition: (success, error) => {
  159 |                     error({ code: 3, message: 'Геолокация недоступна' });
  160 |                 },
  161 |                 clearWatch: () => 1,
  162 |                 getCurrentPosition: (success, error) => {
  163 |                     error({ code: 3, message: 'Геолокация недоступна' });
  164 |                 },
  165 |             };
  166 |             globalThis.navigator.geolocation = stubGeolocation;
  167 |         });
  168 | 
  169 |         await page.goto(`${BASE_URL}/client`);
  170 | 
  171 |         // App should handle unavailable geolocation gracefully
  172 |         const pageContent = await page.content();
  173 |         // The page should still be usable without geolocation
  174 |         expect(pageContent).toContain('map-screen');
  175 |     });
  176 | 
  177 |     test('geolocation timeout handles error gracefully', async ({ page }) => {
  178 |         await page.addInitScript(() => {
  179 |             const stubGeolocation = {
  180 |                 watchPosition: (success, error) => {
  181 |                     // Simulate timeout after long wait
  182 |                     setTimeout(() => {
  183 |                         error({ code: 3, message: 'Превышено время ожидания' });
  184 |                     }, 5000);
  185 |                 },
  186 |                 clearWatch: () => 1,
  187 |                 getCurrentPosition: (success, error) => {
  188 |                     error({ code: 3, message: 'Превышено время ожидания' });
  189 |                 },
  190 |             };
  191 |             globalThis.navigator.geolocation = stubGeolocation;
  192 |         });
  193 | 
  194 |         await page.goto(`${BASE_URL}/client`);
  195 | 
  196 |         // App should not crash on geolocation timeout
  197 |         const pageContent = await page.content();
  198 |         expect(pageContent).toContain('map-screen');
  199 |     });
  200 | 
  201 |     test('my location button recenter map', async ({ page }) => {
  202 |         await page.goto(`${BASE_URL}/client`);
  203 | 
  204 |         await page.waitForSelector('[data-taxi-map][data-taxi-map-initialized="true"]', { timeout: 10000 });
  205 | 
  206 |         // Click the "My location" button if present
  207 |         const myLocationButton = page.locator('[data-recenter-map]');
  208 |         if (await myLocationButton.count() > 0) {
  209 |             await myLocationButton.click();
  210 |             // Map should re-center to the user's position
  211 |             await page.waitForTimeout(500); // Allow map to recenter
  212 |             const map = page.locator('[data-taxi-map]');
  213 |             expect(map).toBeVisible();
  214 |         } else {
  215 |             // If no dedicated button, verify map is still visible
  216 |             const map = page.locator('[data-taxi-map]');
  217 |             await expect(map).toBeVisible();
  218 |         }
  219 |     });
  220 | 
  221 |     test('my location button works after map pan', async ({ page }) => {
  222 |         await page.goto(`${BASE_URL}/client`);
  223 | 
> 224 |         await page.waitForSelector('[data-taxi-map][data-taxi-map-initialized="true"]', { timeout: 10000 });
      |                    ^ TimeoutError: page.waitForSelector: Timeout 10000ms exceeded.
  225 | 
  226 |         // Pan the map slightly
  227 |         await page.evaluate(() => {
  228 |             const map = window.ymaps?.Map?.prototype;
  229 |             // Store original panTo
  230 |             const originalPanTo = map ? map.panTo : null;
  231 |         });
  232 | 
  233 |         // Click "My location" after panning
  234 |         await page.evaluate(() => {
  235 |             const recenterBtn = document.querySelector('[data-recenter-map]');
  236 |             if (recenterBtn) {
  237 |                 recenterBtn.click();
  238 |             }
  239 |         });
  240 | 
  241 |         await page.waitForTimeout(500);
  242 |         const map = page.locator('[data-taxi-map]');
  243 |         await expect(map).toBeVisible();
  244 |     });
  245 | 
  246 |     test('Russian UI is displayed on all screens', async ({ page }) => {
  247 |         await page.goto(`${BASE_URL}/client`);
  248 | 
  249 |         const pageContent = await page.content();
  250 | 
  251 |         // Check for Russian UI elements
  252 |         expect(pageContent).toContain('__'); // Translation functions
  253 |         // The app should have Russian locale elements
  254 |         expect(pageContent).toMatch(/[А-Яа-я]/); // Cyrillic characters should be present
  255 |     });
  256 | 
  257 |     test('Russian validation errors are displayed', async ({ page }) => {
  258 |         await page.goto(`${BASE_URL}/register`);
  259 | 
  260 |         // Fill in the form with invalid data (empty)
  261 |         await page.fill('input[name="name"]', '');
  262 |         await page.fill('input[name="email"]', '');
  263 |         await page.selectOption('select[name="role"]', '');
  264 |         await page.fill('input[name="password"]', '');
  265 |         await page.fill('input[name="password_confirmation"]', '');
  266 | 
  267 |         // Submit the form
  268 |         await page.click('button[type="submit"]');
  269 | 
  270 |         // Verify validation errors are shown
  271 |         await expect(page.locator('[role="alert"]').first()).toBeVisible();
  272 | 
  273 |         // Check for Russian validation error messages
  274 |         const errorTexts = page.locator('[role="alert"] li');
  275 |         const errorCount = await errorTexts.count();
  276 |         await expect(errorCount).toBeGreaterThanOrEqual(3);
  277 | 
  278 |         // Check that error spans are present
  279 |         const errorSpans = page.locator('span.text-red-600');
  280 |         const spanCount = await errorSpans.count();
  281 |         await expect(spanCount).toBeGreaterThanOrEqual(3);
  282 |     });
  283 | 
  284 |     test('registration form submission redirects client', async ({ page }) => {
  285 |         await page.goto(`${BASE_URL}/register`);
  286 | 
  287 |         // Fill in the form with valid data
  288 |         await page.fill('input[name="name"]', 'Test User');
  289 |         await page.fill('input[name="email"]', 'test@example.com');
  290 |         await page.selectOption('select[name="role"]', 'client');
  291 |         await page.fill('input[name="password"]', 'secret-password');
  292 |         await page.fill('input[name="password_confirmation"]', 'secret-password');
  293 | 
  294 |         // Submit the form
  295 |         await page.click('button[type="submit"]');
  296 | 
  297 |         // Should redirect based on role
  298 |         await page.waitForURL(/^http:\/\/127\.0\.0\.1:8000\/(client|driver)/, { timeout: 5000 }).catch(() => {
  299 |             // Could also redirect to other path
  300 |         });
  301 |     });
  302 | 
  303 |     test('driver can go online/offline with real form submission', async ({ page }) => {
  304 |         await page.goto(`${BASE_URL}/driver`);
  305 | 
  306 |         // Check that the online form is initially visible (driver starts offline)
  307 |         const onlineForm = page.locator('[data-driver-online-form="online"]');
  308 |         const offlineForm = page.locator('[data-driver-online-form="offline"]');
  309 | 
  310 |         // Initially driver should be offline, so online form should be visible
  311 |         await expect(onlineForm).toBeVisible();
  312 |         await expect(offlineForm).toBeHidden();
  313 | 
  314 |         // Submit the online form
  315 |         await onlineForm.evaluate((form) => {
  316 |             form.querySelector('button[type="submit"]').click();
  317 |         });
  318 | 
  319 |         // After submission, check state was updated
  320 |         await page.waitForTimeout(1000);
  321 | 
  322 |         // The online form should now be hidden and offline form visible
  323 |         await expect(onlineForm).toBeHidden();
  324 |         await expect(offlineForm).toBeVisible();
```