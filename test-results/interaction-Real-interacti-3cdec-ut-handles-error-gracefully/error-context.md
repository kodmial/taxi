# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: interaction.test.ts >> Real interaction tests with JavaScript bundle >> geolocation timeout handles error gracefully
- Location: tests/Browser/interaction.test.ts:177:5

# Error details

```
Error: expect(received).toContain(expected) // indexOf

Expected substring: "map-screen"
Received string:    "<!DOCTYPE html><html lang=\"ru\" class=\"h-full\"><head>
    <meta charset=\"utf-8\">
    <meta name=\"viewport\" content=\"width=device-width, initial-scale=1, viewport-fit=cover\">
    <meta name=\"csrf-token\" content=\"XPitycTlXAGN28ChynImfRtxp6nBOygevTUn5Rtf\">
    <meta name=\"theme-color\" content=\"#FCE000\">
    <meta name=\"color-scheme\" content=\"light\">
    <meta name=\"format-detection\" content=\"telephone=no\">·
    <title>Log in — Taxi</title>···········
    <link rel=\"preload\" as=\"font\" href=\"http://127.0.0.1:8000/build/assets/instrument-sans-400-normal-DRC__1Mx.woff2\" type=\"font/woff2\" crossorigin=\"anonymous\">
<link rel=\"preload\" as=\"font\" href=\"http://127.0.0.1:8000/build/assets/instrument-sans-500-normal-Dk9ku72i.woff2\" type=\"font/woff2\" crossorigin=\"anonymous\">
<link rel=\"preload\" as=\"font\" href=\"http://127.0.0.1:8000/build/assets/instrument-sans-600-normal-B7fBEWYG.woff2\" type=\"font/woff2\" crossorigin=\"anonymous\">
<style>
@font-face {
  font-family: \"Instrument Sans\";
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(\"/build/assets/instrument-sans-400-normal-DRC__1Mx.woff2\") format(\"woff2\"),
    url(\"/build/assets/instrument-sans-400-normal-D1W7dsQl.woff\") format(\"woff\");
  unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;
}·
@font-face {
  font-family: \"Instrument Sans\";
  font-style: normal;
  font-weight: 500;
  font-display: swap;
  src: url(\"/build/assets/instrument-sans-500-normal-Dk9ku72i.woff2\") format(\"woff2\"),
    url(\"/build/assets/instrument-sans-500-normal-Z6ESRlEs.woff\") format(\"woff\");
  unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;
}·
@font-face {
  font-family: \"Instrument Sans\";
  font-style: normal;
  font-weight: 600;
  font-display: swap;
  src: url(\"/build/assets/instrument-sans-600-normal-B7fBEWYG.woff2\") format(\"woff2\"),
    url(\"/build/assets/instrument-sans-600-normal-B9e8oLYv.woff\") format(\"woff\");
  unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;
}·
:root {
  --font-instrument-sans: \"Instrument Sans\";
}·
.font-instrument-sans {
  font-family: var(--font-instrument-sans);
}
</style>
            <link rel=\"preload\" as=\"style\" href=\"http://127.0.0.1:8000/build/assets/app-Du1_MCuC.css\"><link rel=\"modulepreload\" as=\"script\" href=\"http://127.0.0.1:8000/build/assets/app-DEXasIEE.js\"><link rel=\"stylesheet\" href=\"http://127.0.0.1:8000/build/assets/app-Du1_MCuC.css\"><script type=\"module\" src=\"http://127.0.0.1:8000/build/assets/app-DEXasIEE.js\"></script>    </head>
<body data-role=\"passenger\" class=\"app-shell min-h-dvh min-w-0 overflow-x-hidden bg-taxi-background font-sans text-taxi-ink antialiased\">
    <a href=\"#main-content\" class=\"skip-link\">
        Skip to content
    </a>·
    <div class=\"page-shell flex w-full flex-col safe-x min-h-dvh\">
                    <header class=\"app-header sticky top-0 z-40 w-full border-b border-black/5 safe-top\" data-layout-header=\"\">
                <div class=\"mx-auto flex min-h-14 w-full max-w-lg items-center gap-3 px-4 py-2\">
                                            <h1 class=\"min-w-0 flex-1 truncate text-lg font-semibold\">Log in</h1>
                                    </div>
            </header>·········
        <main id=\"main-content\" class=\"app-main min-w-0 flex-1 pb-safe px-4 pt-4\" tabindex=\"-1\">·············
            <div class=\"auth-screen\" data-auth-screen=\"login\">
        <div class=\"card flex min-h-0 flex-1 flex-col p-5 sm:p-6\">
            <div class=\"min-w-0\">
                <p class=\"text-xs font-semibold uppercase tracking-[0.18em] text-taxi-muted\">Taxi</p>
                <h2 class=\"mt-1 text-2xl font-bold tracking-tight\">Log in</h2>
                <p class=\"mt-2 text-sm text-taxi-muted\">
                    Sign in to order or accept rides.
                </p>
            </div>·
            <form method=\"POST\" action=\"http://127.0.0.1:8000/login\" class=\"mt-5 flex min-h-0 flex-1 flex-col gap-3\" data-auth-form=\"login\">
                <input type=\"hidden\" name=\"_token\" value=\"XPitycTlXAGN28ChynImfRtxp6nBOygevTUn5Rtf\" autocomplete=\"off\">·················
                <div class=\"space-y-1\">
                    <label for=\"email\" class=\"block text-sm font-medium\">Email</label>
                    <input id=\"email\" name=\"email\" type=\"email\" value=\"\" required=\"\" autofocus=\"\" autocomplete=\"email\" inputmode=\"email\" class=\"min-h-11 w-full min-w-0 rounded-control border border-taxi-border bg-white px-3 py-2 text-base\">
                </div>·
                <div class=\"space-y-1\">
                    <label for=\"password\" class=\"block text-sm font-medium\">Password</label>
                    <input id=\"password\" name=\"password\" type=\"password\" required=\"\" autocomplete=\"current-password\" class=\"min-h-11 w-full min-w-0 rounded-control border border-taxi-border bg-white px-3 py-2 text-base\">
                </div>·
                <label class=\"flex min-h-11 items-center gap-2 text-sm\">
                    <input type=\"checkbox\" name=\"remember\" value=\"1\" class=\"h-4 w-4\">
                    <span>Remember me</span>
                </label>···················
<div class=\"thumb-footer space-y-3 pt-3\">
                    <button type=\"submit\" class=\"btn touch-target inline-flex items-center justify-center gap-2 rounded-control font-semibold no-underline transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-taxi-ink focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-55 bg-taxi-yellow text-taxi-ink hover:bg-taxi-yellow-hover active:bg-taxi-yellow-active border border-transparent min-h-13 min-w-13 px-5 py-3 text-base w-full\" data-variant=\"primary\">Log in</button>·
                    <p class=\"text-center text-sm text-taxi-muted\">
                        Do not have an account?
                        <a href=\"http://127.0.0.1:8000/register\" class=\"font-semibold text-taxi-ink underline\">Register</a>
                    </p>
                </div>
            </form>
        </div>
    </div>
                    </main>
    </div>··
</body></html>"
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
  98  |             Object.defineProperty(navigator, 'language', {
  99  |                 get: () => 'ru-RU',
  100 |                 configurable: true,
  101 |             });
  102 |             // Set sessionStorage geo position for default behavior
  103 |             sessionStorage.setItem('taxi.geo.last', JSON.stringify({
  104 |                 latitude: 55.751244,
  105 |                 longitude: 37.618423,
  106 |                 accuracy: 100,
  107 |             }));
  108 |         });
  109 |     });
  110 | 
  111 |     test('geolocation granted shows real position and marker', async ({ page }) => {
  112 |         await page.goto(`${BASE_URL}/client`);
  113 | 
  114 |         // Wait for map to initialize with stubbed ymaps
  115 |         await page.waitForSelector('[data-taxi-map][data-taxi-map-initialized="true"]', { timeout: 10000 });
  116 | 
  117 |         // Check that the map is initialized and has a marker at the default position
  118 |         const map = page.locator('[data-taxi-map]');
  119 |         await expect(map).toBeVisible();
  120 | 
  121 |         // The geolocation should have positioned the user marker
  122 |         // Check that the map contains the expected position
  123 |         const mapBounding = await map.boundingBox();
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
> 198 |         expect(pageContent).toContain('map-screen');
      |                             ^ Error: expect(received).toContain(expected) // indexOf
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
  224 |         await page.waitForSelector('[data-taxi-map][data-taxi-map-initialized="true"]', { timeout: 10000 });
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
```