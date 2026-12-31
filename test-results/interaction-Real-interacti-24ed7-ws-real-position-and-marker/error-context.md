# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: interaction.test.ts >> Real interaction tests with JavaScript bundle >> geolocation granted shows real position and marker
- Location: tests/Browser/interaction.test.ts:111:5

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
  15  |                 }
  16  |             },
  17  |             Map: class {
  18  |                 constructor(container, options) {
  19  |                     this.container = container;
  20  |                     this.options = options;
  21  |                     this.geoObjects = [];
  22  |                     this.setCenter = () => {};
  23  |                     this.panTo = () => {};
  24  |                     this.destroy = () => {};
  25  |                     this.controls = {};
  26  |                     this.geoObjects.add = (obj) => {
  27  |                         this.geoObjects.push(obj);
  28  |                     };
  29  |                     this.geoObjects.remove = (obj) => {
  30  |                         const idx = this.geoObjects.indexOf(obj);
  31  |                         if (idx > -1) this.geoObjects.splice(idx, 1);
  32  |                     };
  33  |                 }
  34  |             },
  35  |             geoObjects: {
  36  |                 add: () => {},
  37  |                 remove: () => {},
  38  |             },
  39  |             ready: Promise.resolve(ymapsStub),
  40  |         };
  41  |         globalThis.ymaps = ymapsStub;
  42  | 
  43  |         // Stub geolocation - default to available with Moscow position
  44  |         const defaultCoords = { latitude: 55.751244, longitude: 37.618423, accuracy: 100 };
  45  |         const stubGeolocation = {
  46  |             watchPosition: (success, error, options) => {
  47  |                 // Try sessionStorage first, then default to fake coords
  48  |                 const stored = sessionStorage.getItem('taxi.geo.last');
  49  |                 if (stored) {
  50  |                     try {
  51  |                         const pos = JSON.parse(stored);
  52  |                         success(pos.coords ?? pos);
  53  |                     } catch {
  54  |                         error({ code: 3, message: 'Geolocation unavailable' });
  55  |                     }
  56  |                 } else {
  57  |                     success(defaultCoords);
  58  |                 }
  59  |                 return 1;
  60  |             },
  61  |             clearWatch: () => 1,
  62  |             getCurrentPosition: (success, error, options) => {
  63  |                 const stored = sessionStorage.getItem('taxi.geo.last');
  64  |                 if (stored) {
  65  |                     try {
  66  |                         const pos = JSON.parse(stored);
  67  |                         success(pos.coords ?? pos);
  68  |                     } catch {
  69  |                         error({ code: 3, message: 'Geolocation unavailable' });
  70  |                     }
  71  |                 } else {
  72  |                     success({ coords: defaultCoords });
  73  |                 }
  74  |             },
  75  |         };
  76  |         globalThis.navigator.geolocation = stubGeolocation;
  77  | 
  78  |         // Stub fetch for map API calls
  79  |         const originalFetch = globalThis.fetch;
  80  |         globalThis.fetch = async (input, init) => {
  81  |             if (typeof input === 'string' && input.includes('api-maps.yandex.ru')) {
  82  |                 return new Response(
  83  |                     JSON.stringify({ error: 'Yandex Maps API key not configured' }),
  84  |                     { status: 500, headers: { 'Content-Type': 'application/json' } }
  85  |                 );
  86  |             }
  87  |             return originalFetch.call(globalThis, input, init);
  88  |         };
  89  |     });
  90  | }
  91  | 
  92  | test.describe('Real interaction tests with JavaScript bundle', () => {
  93  |     test.beforeEach(async ({ page }) => {
  94  |         await setupYmapsStub(page);
  95  |         // Set Russian language for UI testing
  96  |         await page.addInitScript(() => {
  97  |             // Override navigator.language for Russian UI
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
> 115 |         await page.waitForSelector('[data-taxi-map][data-taxi-map-initialized="true"]', { timeout: 10000 });
      |                    ^ TimeoutError: page.waitForSelector: Timeout 10000ms exceeded.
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
```