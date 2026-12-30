import {
    getLastPosition,
    isValidGeoCoordinates,
    startGeolocationWatch,
    stopGeolocationWatch,
    subscribeGeolocationError,
    subscribePosition,
} from './geo.js';

export const NAVIGATION_ERROR_MESSAGE = 'Недостаточно координат для построения маршрута';
export const NAVIGATION_ALLOWED_STATUSES = Object.freeze(['accepted', 'arrived', 'in_progress']);
export const NAVIGATION_POSITION_MAX_AGE_MS = 60_000;
export const NAVIGATION_POSITION_FUTURE_TOLERANCE_MS = 5_000;
export const NAVIGATION_FALLBACK_TIMEOUT_MS = 1500;
export const NAVIGATION_GEO_OPTIONS = Object.freeze({
    enableHighAccuracy: true,
    maximumAge: 0,
    timeout: 15000,
});

export const ROUTE_ATTEMPT_YANDEX_NAVI = 'yandexnavi';
export const ROUTE_ATTEMPT_YANDEX_MAPS = 'yandexmaps';
export const ROUTE_ATTEMPT_WEB = 'web';

const noop = () => {};

function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
}

function coordinatePart(value) {
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
            return null;
        }

        return { number: value, text: String(value) };
    }

    if (typeof value === 'string') {
        const trimmed = value.trim();

        if (trimmed === '') {
            return null;
        }

        const parsed = Number(trimmed);

        if (!Number.isFinite(parsed)) {
            return null;
        }

        return { number: parsed, text: trimmed };
    }

    return null;
}

/**
 * Normalize and validate a latitude/longitude pair without rounding it.
 */
export function normalizeNavigationPoint(latitude, longitude) {
    const lat = coordinatePart(latitude);
    const lng = coordinatePart(longitude);

    if (!lat || !lng || !isValidGeoCoordinates(lat.number, lng.number)) {
        return null;
    }

    return {
        latitude: lat.number,
        longitude: lng.number,
        lat: lat.text,
        lng: lng.text,
    };
}

function normalizePosition(candidate, nowMs) {
    if (!candidate || typeof candidate !== 'object') {
        return null;
    }

    const point = normalizeNavigationPoint(
        candidate.latitude ?? candidate.lat,
        candidate.longitude ?? candidate.lng,
    );

    if (!point) {
        return null;
    }

    const rawUpdatedAt = candidate.updatedAt ?? candidate.updated_at;
    let updatedAt;

    if (typeof rawUpdatedAt === 'string' && rawUpdatedAt.trim() !== '') {
        updatedAt = rawUpdatedAt.trim();
    } else if (typeof rawUpdatedAt === 'number' && Number.isFinite(rawUpdatedAt)) {
        updatedAt = new Date(rawUpdatedAt).toISOString();
    } else {
        updatedAt = new Date(nowMs).toISOString();
    }

    const accuracy = typeof candidate.accuracy === 'number' && Number.isFinite(candidate.accuracy)
        ? candidate.accuracy
        : null;

    return {
        latitude: point.latitude,
        longitude: point.longitude,
        lat: point.lat,
        lng: point.lng,
        accuracy,
        updatedAt,
    };
}

/**
 * Determine whether a position is still fresh enough to build a route.
 */
export function isNavigationPositionFresh(
    position,
    nowMs = Date.now(),
    maxAgeMs = NAVIGATION_POSITION_MAX_AGE_MS,
) {
    if (!position || typeof position !== 'object') {
        return false;
    }

    const timestamp = Date.parse(position.updatedAt);
    const limit = Number.isFinite(Number(maxAgeMs)) && Number(maxAgeMs) >= 0
        ? Number(maxAgeMs)
        : NAVIGATION_POSITION_MAX_AGE_MS;

    if (!Number.isFinite(timestamp)) {
        return false;
    }

    const age = nowMs - timestamp;

    return age <= limit && age >= -NAVIGATION_POSITION_FUTURE_TOLERANCE_MS;
}

/**
 * Check whether route navigation is available for an order status.
 */
export function isRouteNavigationAvailable(status) {
    return NAVIGATION_ALLOWED_STATUSES.includes(String(status ?? '').trim());
}

function field(source, snakeKey, camelKey) {
    if (hasOwn(source, snakeKey)) {
        return source[snakeKey];
    }

    if (hasOwn(source, camelKey)) {
        return source[camelKey];
    }

    return undefined;
}

/**
 * Resolve the route target for an order status.
 *
 * accepted/arrived target the pickup point; in_progress targets the destination.
 */
export function resolveRouteTarget(status, source = {}) {
    const normalizedStatus = String(status ?? '').trim();

    if (!isRouteNavigationAvailable(normalizedStatus)) {
        return null;
    }

    const input = source && typeof source === 'object' ? source : {};
    const prefix = normalizedStatus === 'in_progress' ? 'destination' : 'pickup';
    const hasExplicitTarget =
        hasOwn(input, 'target_lat')
        || hasOwn(input, 'targetLat')
        || hasOwn(input, 'target_lng')
        || hasOwn(input, 'targetLng')
        || hasOwn(input, 'target_address')
        || hasOwn(input, 'targetAddress');
    const rawLat = hasExplicitTarget
        ? field(input, 'target_lat', 'targetLat')
        : field(input, `${prefix}_lat`, `${prefix}Lat`);
    const rawLng = hasExplicitTarget
        ? field(input, 'target_lng', 'targetLng')
        : field(input, `${prefix}_lng`, `${prefix}Lng`);
    const rawAddress = hasExplicitTarget
        ? field(input, 'target_address', 'targetAddress')
        : field(input, `${prefix}_address`, `${prefix}Address`);

    const point = normalizeNavigationPoint(rawLat, rawLng);
    const address = typeof rawAddress === 'string' ? rawAddress.trim() : '';

    if (!point || address === '') {
        return null;
    }

    return {
        status: normalizedStatus,
        target: prefix,
        latitude: point.latitude,
        longitude: point.longitude,
        lat: point.lat,
        lng: point.lng,
        address,
    };
}

function routePoints(driver, target) {
    if (!driver || !target || typeof driver !== 'object' || typeof target !== 'object') {
        return null;
    }

    const driverPoint = normalizeNavigationPoint(
        driver.lat ?? driver.latitude ?? driver.driver_lat,
        driver.lng ?? driver.longitude ?? driver.driver_lng,
    );
    const targetPoint = normalizeNavigationPoint(
        target.lat ?? target.latitude ?? target.target_lat,
        target.lng ?? target.longitude ?? target.target_lng,
    );

    if (!driverPoint || !targetPoint) {
        return null;
    }

    return { driverPoint, targetPoint };
}

/**
 * Build the Yandex Navigator deep link.
 */
export function buildYandexNavigatorUrl(driver, target) {
    const points = routePoints(driver, target);

    if (!points) {
        return null;
    }

    const { driverPoint, targetPoint } = points;

    return `yandexnavi://build_route_on_map?lat_to=${targetPoint.lat}&lon_to=${targetPoint.lng}&lat_from=${driverPoint.lat}&lon_from=${driverPoint.lng}`;
}

/**
 * Build the Yandex Maps application deep link.
 */
export function buildYandexMapsAppUrl(driver, target) {
    const points = routePoints(driver, target);

    if (!points) {
        return null;
    }

    const { driverPoint, targetPoint } = points;

    return `yandexmaps://maps.yandex.ru/?rtext=${driverPoint.lat},${driverPoint.lng}~${targetPoint.lat},${targetPoint.lng}&rtt=auto`;
}

/**
 * Build the universal Yandex Maps web fallback URL.
 */
export function buildYandexMapsWebUrl(driver, target) {
    const points = routePoints(driver, target);

    if (!points) {
        return null;
    }

    const { driverPoint, targetPoint } = points;

    return `https://yandex.ru/maps/?rtext=${driverPoint.lat},${driverPoint.lng}~${targetPoint.lat},${targetPoint.lng}&rtt=auto`;
}

/**
 * Detect the navigation platform from the browser navigator.
 */
export function detectNavigationPlatform(input = {}) {
    const nav = input.navigator
        ?? (typeof globalThis.navigator !== 'undefined' ? globalThis.navigator : null)
        ?? {};
    const userAgent = String(input.userAgent ?? nav.userAgent ?? '');
    const platform = String(input.platform ?? nav.platform ?? '');
    const maxTouchPoints = Number(input.maxTouchPoints ?? nav.maxTouchPoints ?? 0);

    if (/android/i.test(userAgent) || /android/i.test(platform)) {
        return 'android';
    }

    if (
        /iphone|ipad|ipod/i.test(userAgent)
        || /iphone|ipad|ipod/i.test(platform)
        || (/mac/i.test(platform) && maxTouchPoints > 1)
    ) {
        return 'ios';
    }

    return 'web';
}

/**
 * Return the ordered navigation attempts for a platform.
 */
export function buildNavigationAttempts(
    driver,
    target,
    platform = detectNavigationPlatform(),
) {
    const navigatorUrl = buildYandexNavigatorUrl(driver, target);
    const mapsAppUrl = buildYandexMapsAppUrl(driver, target);
    const webUrl = buildYandexMapsWebUrl(driver, target);
    const attempts = [];

    if (platform === 'android' || platform === 'ios') {
        if (navigatorUrl) {
            attempts.push({ type: ROUTE_ATTEMPT_YANDEX_NAVI, url: navigatorUrl });
        }

        if (mapsAppUrl) {
            attempts.push({ type: ROUTE_ATTEMPT_YANDEX_MAPS, url: mapsAppUrl });
        }
    }

    if (webUrl) {
        attempts.push({ type: ROUTE_ATTEMPT_WEB, url: webUrl });
    }

    return attempts;
}

/**
 * Return ordered navigation URLs for a platform.
 */
export function buildNavigationUrls(driver, target, platform = detectNavigationPlatform()) {
    return buildNavigationAttempts(driver, target, platform).map((attempt) => attempt.url);
}

function resolveWindow(options = {}) {
    if (hasOwn(options, 'window')) {
        return options.window;
    }

    try {
        if (typeof globalThis.window !== 'undefined' && globalThis.window !== null) {
            return globalThis.window;
        }
    } catch {
        return null;
    }

    return null;
}

function resolveDocument(options = {}) {
    if (hasOwn(options, 'document')) {
        return options.document;
    }

    try {
        return typeof globalThis.document !== 'undefined' ? globalThis.document : null;
    } catch {
        return null;
    }
}

function resolveLocation(options = {}) {
    if (hasOwn(options, 'location')) {
        return options.location;
    }

    const win = resolveWindow(options);

    if (win && win.location) {
        return win.location;
    }

    try {
        return typeof globalThis.location !== 'undefined' ? globalThis.location : null;
    } catch {
        return null;
    }
}

function navigateLocation(location, url) {
    if (!location) {
        return false;
    }

    if (typeof location.assign === 'function') {
        try {
            location.assign(url);
            return true;
        } catch {
            // Fall through to href assignment.
        }
    }

    try {
        location.href = url;
        return true;
    } catch {
        return false;
    }
}

/**
 * Try ordered navigation URLs, advancing on a timeout until one works.
 */
export function startNavigationFallback(candidates, options = {}) {
    const list = (Array.isArray(candidates) ? candidates : [])
        .map((candidate) => (typeof candidate === 'string'
            ? { type: ROUTE_ATTEMPT_WEB, url: candidate }
            : candidate))
        .filter((candidate) => candidate && typeof candidate.url === 'string' && candidate.url !== '');
    const location = resolveLocation(options);
    const win = resolveWindow(options);
    const doc = resolveDocument(options);
    const setTimer = options.setTimeout ?? globalThis.setTimeout;
    const clearTimer = options.clearTimeout ?? globalThis.clearTimeout;
    const timeoutMs = Number.isFinite(Number(options.fallbackTimeoutMs))
        ? Math.max(0, Number(options.fallbackTimeoutMs))
        : NAVIGATION_FALLBACK_TIMEOUT_MS;

    let index = 0;
    let timer = null;
    let cancelled = false;
    let finished = false;
    let currentUrl = null;

    function clear() {
        if (timer !== null && typeof clearTimer === 'function') {
            clearTimer(timer);
        }

        timer = null;
    }

    function detach() {
        [doc, win].forEach((target) => {
            if (!target || typeof target.removeEventListener !== 'function') {
                return;
            }

            try {
                target.removeEventListener('visibilitychange', onVisibilityChange);
                target.removeEventListener('pagehide', onPageHide);
            } catch {
                // Ignore listener cleanup failures.
            }
        });
    }

    function cancel(reason = 'cancelled') {
        if (finished) {
            return;
        }

        cancelled = true;
        finished = true;
        clear();
        detach();
        options.onCancel?.(reason);
    }

    function finish() {
        if (finished) {
            return;
        }

        finished = true;
        clear();
        detach();
        options.onComplete?.();
    }

    function isHidden() {
        return Boolean(
            doc
            && (doc.hidden === true || doc.visibilityState === 'hidden'),
        );
    }

    function onVisibilityChange() {
        if (isHidden()) {
            cancel('hidden');
        }
    }

    function onPageHide() {
        cancel('pagehide');
    }

    function next() {
        if (cancelled || finished) {
            return;
        }

        if (index >= list.length) {
            finish();
            return;
        }

        const candidate = list[index];
        const attemptIndex = index;
        index += 1;
        currentUrl = candidate.url;
        options.onAttempt?.(candidate, attemptIndex);
        navigateLocation(location, candidate.url);

        if (index >= list.length) {
            finish();
            return;
        }

        if (isHidden()) {
            cancel('hidden');
            return;
        }

        if (typeof setTimer !== 'function') {
            finish();
            return;
        }

        timer = setTimer(() => {
            timer = null;
            next();
        }, timeoutMs);
    }

    [doc, win].forEach((target) => {
        if (!target || typeof target.addEventListener !== 'function') {
            return;
        }

        try {
            target.addEventListener('visibilitychange', onVisibilityChange);
            target.addEventListener('pagehide', onPageHide);
        } catch {
            // Ignore listener registration failures.
        }
    });

    next();

    return {
        cancel,
        isFinished: () => finished,
        isCancelled: () => cancelled,
        getCurrentUrl: () => currentUrl,
        getAttemptCount: () => index,
    };
}

function queryOne(root, selector) {
    if (!root || typeof root.querySelector !== 'function') {
        return null;
    }

    try {
        return root.querySelector(selector);
    } catch {
        return null;
    }
}

function queryAll(root, selector) {
    if (!root || typeof root.querySelectorAll !== 'function') {
        return [];
    }

    try {
        return Array.from(root.querySelectorAll(selector));
    } catch {
        return [];
    }
}

function readAttribute(element, name) {
    if (!element || typeof element.getAttribute !== 'function') {
        return null;
    }

    try {
        return element.getAttribute(name);
    } catch {
        return null;
    }
}

function writeAttribute(element, name, value) {
    if (!element || typeof element.setAttribute !== 'function') {
        return;
    }

    try {
        element.setAttribute(name, String(value));
    } catch {
        // Ignore DOM write failures.
    }
}

function removeAttribute(element, name) {
    if (!element || typeof element.removeAttribute !== 'function') {
        return;
    }

    try {
        element.removeAttribute(name);
    } catch {
        // Ignore DOM cleanup failures.
    }
}

function setDisabled(button, disabled) {
    if (!button) {
        return;
    }

    button.disabled = Boolean(disabled);
    writeAttribute(button, 'aria-disabled', disabled ? 'true' : 'false');
}

function setError(errorElement, message) {
    if (!errorElement) {
        return;
    }

    errorElement.textContent = message;
    errorElement.hidden = message === '';
    writeAttribute(errorElement, 'role', 'alert');
}

function readDomData(element) {
    return {
        status: readAttribute(element, 'data-status')
            ?? readAttribute(element, 'data-route-status')
            ?? '',
        target_lat: readAttribute(element, 'data-target-lat'),
        target_lng: readAttribute(element, 'data-target-lng'),
        target_address: readAttribute(element, 'data-target-address'),
        pickup_lat: readAttribute(element, 'data-pickup-lat'),
        pickup_lng: readAttribute(element, 'data-pickup-lng'),
        pickup_address: readAttribute(element, 'data-pickup-address'),
        destination_lat: readAttribute(element, 'data-destination-lat'),
        destination_lng: readAttribute(element, 'data-destination-lng'),
        destination_address: readAttribute(element, 'data-destination-address'),
    };
}

/**
 * Create the route navigation controller for one data-route-navigation element.
 */
export function createRouteNavigationController(element, options = {}) {
    if (!element) {
        return null;
    }

    const button = queryOne(element, '[data-route-navigation-button]');
    const errorElement = queryOne(element, '[data-route-navigation-error]');
    const targetElements = queryAll(
        element,
        '[data-route-navigation-target], [data-route-navigation-address], [data-route-target-address]',
    );
    const win = resolveWindow(options);
    const doc = resolveDocument(options) ?? element.ownerDocument ?? null;
    const getSharedPosition = options.getLastPosition ?? getLastPosition;
    const subscribeSharedPosition = options.subscribePosition ?? subscribePosition;
    const subscribeSharedError = options.subscribeGeolocationError ?? subscribeGeolocationError;
    const startWatch = options.startGeolocationWatch ?? startGeolocationWatch;
    const stopWatch = options.stopGeolocationWatch ?? stopGeolocationWatch;
    const now = typeof options.now === 'function' ? options.now : () => Date.now();
    const maxAgeMs = Number.isFinite(Number(options.maxAgeMs))
        ? Number(options.maxAgeMs)
        : NAVIGATION_POSITION_MAX_AGE_MS;

    let orderData = null;
    let driverPosition = null;
    let watching = false;
    let geolocationFailed = false;
    let geolocationRetryable = false;
    let retryEnableTimer = null;
    let pendingNavigation = false;
    let destroyed = false;
    let activeNavigation = null;
    const scheduleTimeout = typeof options.setTimeout === 'function'
        ? options.setTimeout
        : typeof setTimeout === 'function'
          ? setTimeout
          : null;
    const cancelTimeout = typeof options.clearTimeout === 'function'
        ? options.clearTimeout
        : typeof clearTimeout === 'function'
          ? clearTimeout
          : null;

    function currentStatus() {
        if (orderData && orderData.status !== undefined && orderData.status !== null) {
            return String(orderData.status);
        }

        const domStatus = readDomData(element).status;

        if (typeof domStatus === 'string' && domStatus.trim() !== '') {
            return domStatus.trim();
        }

        const statusElement = queryOne(doc, '[data-order-panel] [data-order-status]')
            ?? queryOne(doc, '[data-order-status]');
        const status = readAttribute(statusElement, 'data-order-status');

        if (typeof status === 'string' && status.trim() !== '') {
            return status.trim();
        }

        return '';
    }

    function currentSource() {
        const source = readDomData(element);

        if (orderData && typeof orderData === 'object') {
            [
                'status',
                'target_lat',
                'target_lng',
                'target_address',
                'pickup_lat',
                'pickup_lng',
                'pickup_address',
                'destination_lat',
                'destination_lng',
                'destination_address',
            ].forEach((key) => {
                if (hasOwn(orderData, key)) {
                    source[key] = orderData[key];
                }
            });
        }

        return source;
    }

    function currentTarget() {
        return resolveRouteTarget(currentStatus(), currentSource());
    }

    function refreshFromShared() {
        let candidate = null;

        try {
            candidate = typeof getSharedPosition === 'function' ? getSharedPosition() : null;
        } catch {
            candidate = null;
        }

        if (!candidate) {
            return false;
        }

        const nowMs = now();
        const normalized = normalizePosition(candidate, nowMs);

        if (!normalized || !isNavigationPositionFresh(normalized, nowMs, maxAgeMs)) {
            return false;
        }

        driverPosition = normalized;
        return true;
    }

    function freshDriverPosition() {
        if (!driverPosition) {
            return null;
        }

        const nowMs = now();
        const normalized = normalizePosition(driverPosition, nowMs);

        if (!normalized || !isNavigationPositionFresh(normalized, nowMs, maxAgeMs)) {
            return null;
        }

        return normalized;
    }

    function updateDriverAttributes(position) {
        if (position) {
            writeAttribute(element, 'data-driver-lat', position.lat);
            writeAttribute(element, 'data-driver-lng', position.lng);
        } else {
            removeAttribute(element, 'data-driver-lat');
            removeAttribute(element, 'data-driver-lng');
        }
    }

    function updateTargetAttributes(order) {
        if (!order || typeof order !== 'object') {
            return;
        }

        const status = String(order.status ?? '').trim();

        if (!isRouteNavigationAvailable(status)) {
            return;
        }

        const source = readDomData(element);
        const prefix = status === 'in_progress' ? 'destination' : 'pickup';
        const readField = (snakeKey, camelKey, targetSnakeKey, targetCamelKey) => {
            if (hasOwn(order, snakeKey)) {
                return order[snakeKey];
            }

            if (hasOwn(order, camelKey)) {
                return order[camelKey];
            }

            if (hasOwn(order, targetSnakeKey)) {
                return order[targetSnakeKey];
            }

            if (hasOwn(order, targetCamelKey)) {
                return order[targetCamelKey];
            }

            return source[snakeKey];
        };
        const lat = readField(
            `${prefix}_lat`,
            `${prefix}Lat`,
            'target_lat',
            'targetLat',
        );
        const lng = readField(
            `${prefix}_lng`,
            `${prefix}Lng`,
            'target_lng',
            'targetLng',
        );
        const address = readField(
            `${prefix}_address`,
            `${prefix}Address`,
            'target_address',
            'targetAddress',
        );

        writeAttribute(element, 'data-target-lat', lat ?? '');
        writeAttribute(element, 'data-target-lng', lng ?? '');
        writeAttribute(element, 'data-target-address', address ?? '');
    }

    function resolveGeolocation() {
        if (hasOwn(options, 'geolocation')) {
            return options.geolocation;
        }

        try {
            return typeof globalThis.navigator !== 'undefined' && globalThis.navigator !== null
                ? globalThis.navigator.geolocation ?? null
                : null;
        } catch {
            return null;
        }
    }

    function isPermissionDeniedError(error) {
        const code = typeof error === 'number' ? error : error?.code;

        if (Number(code) === 1) {
            return true;
        }

        const message = typeof error === 'string' ? error : error?.message;

        return typeof message === 'string' && /denied|permission/i.test(message);
    }

    function scheduleRetryEnable() {
        if (retryEnableTimer !== null || typeof scheduleTimeout !== 'function') {
            return;
        }

        retryEnableTimer = scheduleTimeout(() => {
            retryEnableTimer = null;

            if (destroyed || !geolocationFailed) {
                return;
            }

            setDisabled(button, false);
        }, 0);
    }

    function markGeolocationFailure(error) {
        geolocationFailed = true;
        geolocationRetryable = true;
        pendingNavigation = false;

        const permissionDenied = isPermissionDeniedError(error);

        setDisabled(button, permissionDenied);
        setError(errorElement, NAVIGATION_ERROR_MESSAGE);

        if (permissionDenied) {
            scheduleRetryEnable();
        }
    }

    function requestFreshPosition() {
        if (watching) {
            return true;
        }

        const geolocation = resolveGeolocation();

        if (!geolocation) {
            geolocationFailed = true;
            geolocationRetryable = false;
            return false;
        }

        if (typeof geolocation.watchPosition === 'function') {
            let watchId = null;

            try {
                const watchOptions = {
                    ...(options.geolocationOptions ?? {}),
                    geolocation,
                    positionOptions: options.geolocationOptions ?? NAVIGATION_GEO_OPTIONS,
                };

                if (hasOwn(options, 'sessionStorage')) {
                    watchOptions.sessionStorage = options.sessionStorage;
                }

                watchId = typeof startWatch === 'function' ? startWatch(watchOptions) : null;
            } catch {
                watchId = null;
            }

            if (watchId === null || watchId === undefined) {
                geolocationFailed = true;
                geolocationRetryable = false;
                return false;
            }

            watching = true;
            geolocationFailed = false;
            geolocationRetryable = false;

            return true;
        }

        if (typeof geolocation.getCurrentPosition === 'function') {
            try {
                geolocation.getCurrentPosition(
                    (position) => {
                        watching = false;
                        handlePosition(position?.coords ?? position, 'geolocation');
                    },
                    (error) => {
                        watching = false;
                        handleGeolocationError(error);
                    },
                    options.geolocationOptions ?? NAVIGATION_GEO_OPTIONS,
                );
                watching = true;
                geolocationFailed = false;
                geolocationRetryable = false;

                return true;
            } catch {
                watching = false;
                geolocationFailed = true;
                geolocationRetryable = false;
                return false;
            }
        }

        geolocationFailed = true;
        geolocationRetryable = false;

        return false;
    }

    function executeNavigation(position, target) {
        const platform = detectNavigationPlatform(options);
        const attempts = buildNavigationAttempts(position, target, platform);

        if (attempts.length === 0) {
            setError(errorElement, NAVIGATION_ERROR_MESSAGE);
            setDisabled(button, true);
            return null;
        }

        if (activeNavigation && typeof activeNavigation.cancel === 'function') {
            activeNavigation.cancel('replaced');
        }

        setError(errorElement, '');
        const chain = startNavigationFallback(attempts, {
            window: win,
            document: doc,
            location: resolveLocation(options),
            setTimeout: options.setTimeout,
            clearTimeout: options.clearTimeout,
            fallbackTimeoutMs: options.fallbackTimeoutMs,
            onComplete: () => {
                options.onNavigationComplete?.(attempts);
            },
            onCancel: (reason) => {
                options.onNavigationCancel?.(reason, attempts);
            },
        });
        activeNavigation = chain;

        return chain;
    }

    function render() {
        if (destroyed) {
            return;
        }

        const status = currentStatus();
        const available = isRouteNavigationAvailable(status);

        if (!available) {
            pendingNavigation = false;
            if (activeNavigation && typeof activeNavigation.cancel === 'function') {
                activeNavigation.cancel('unavailable');
            }
            element.hidden = true;
            writeAttribute(element, 'data-route-navigation-state', 'unavailable');
            setDisabled(button, true);
            setError(errorElement, '');
            updateDriverAttributes(null);
            return;
        }

        element.hidden = false;
        writeAttribute(element, 'data-route-navigation-state', 'available');

        const target = currentTarget();

        if (!target) {
            pendingNavigation = false;
            if (activeNavigation && typeof activeNavigation.cancel === 'function') {
                activeNavigation.cancel('invalid-target');
            }
            targetElements.forEach((node) => {
                node.textContent = '';
            });
            setDisabled(button, true);
            setError(errorElement, NAVIGATION_ERROR_MESSAGE);
            updateDriverAttributes(freshDriverPosition());
            return;
        }

        targetElements.forEach((node) => {
            node.textContent = target.address;
        });

        const position = freshDriverPosition();

        if (position) {
            updateDriverAttributes(position);
            setDisabled(button, false);
            setError(errorElement, '');

            if (pendingNavigation) {
                pendingNavigation = false;
                executeNavigation(position, target);
            }

            return;
        }

        updateDriverAttributes(null);

        if (!watching) {
            requestFreshPosition();
        }

        setDisabled(button, !(geolocationFailed && geolocationRetryable));

        if (geolocationFailed || !watching) {
            setError(errorElement, NAVIGATION_ERROR_MESSAGE);
        } else {
            setError(errorElement, '');
        }
    }

    function handlePosition(candidate, source = 'shared') {
        if (destroyed) {
            return false;
        }

        const nowMs = now();
        const normalized = normalizePosition(candidate, nowMs);

        if (!normalized) {
            if (!freshDriverPosition()) {
                handleGeolocationError();
            }
            return false;
        }

        if (!isNavigationPositionFresh(normalized, nowMs, maxAgeMs)) {
            return false;
        }

        driverPosition = normalized;
        geolocationFailed = false;
        geolocationRetryable = false;
        options.onPosition?.(driverPosition, source);
        render();

        return true;
    }

    function handleGeolocationError(error) {
        if (destroyed) {
            return;
        }

        if (freshDriverPosition()) {
            return;
        }

        const wasWatching = watching;
        watching = false;

        if (wasWatching && typeof stopWatch === 'function') {
            try {
                stopWatch();
            } catch {
                // Ignore watch cleanup failures.
            }
        }

        markGeolocationFailure(error);
    }

    function onButtonClick(event) {
        if (event && typeof event.preventDefault === 'function') {
            event.preventDefault();
        }

        if (destroyed) {
            return;
        }

        const status = currentStatus();

        if (!isRouteNavigationAvailable(status)) {
            render();
            return;
        }

        const target = currentTarget();

        if (!target) {
            pendingNavigation = false;
            setDisabled(button, true);
            setError(errorElement, NAVIGATION_ERROR_MESSAGE);
            return;
        }

        refreshFromShared();
        const position = freshDriverPosition();

        if (!position) {
            pendingNavigation = true;
            geolocationFailed = false;
            setDisabled(button, true);

            if (!requestFreshPosition()) {
                markGeolocationFailure();
            }

            return;
        }

        updateDriverAttributes(position);
        executeNavigation(position, target);
    }

    const unsubscribePosition = typeof subscribeSharedPosition === 'function'
        ? subscribeSharedPosition((position) => {
            handlePosition(position, 'subscription');
        })
        : noop;
    const unsubscribeError = typeof subscribeSharedError === 'function'
        ? subscribeSharedError((error) => {
            handleGeolocationError(error);
        })
        : noop;

    function onWindowPosition(event) {
        const detail = event && typeof event === 'object' ? event.detail : null;

        if (detail) {
            handlePosition(detail, 'event');
        }
    }

    function onWindowError(event) {
        handleGeolocationError(event && typeof event === 'object' ? event.detail : null);
    }

    function onOrderUpdated(event) {
        if (event && typeof event === 'object' && 'detail' in event) {
            controller.updateOrder(event.detail);
        }
    }

    if (win && typeof win.addEventListener === 'function') {
        try {
            win.addEventListener('taxi:geo:position', onWindowPosition);
            win.addEventListener('taxi:geo:error', onWindowError);
            win.addEventListener('taxi:order:updated', onOrderUpdated);
        } catch {
            // Ignore event listener registration failures.
        }
    }

    if (doc && doc !== win && typeof doc.addEventListener === 'function') {
        try {
            doc.addEventListener('taxi:order:updated', onOrderUpdated);
        } catch {
            // Ignore order event listener registration failures.
        }
    }

    if (button && typeof button.addEventListener === 'function') {
        button.addEventListener('click', onButtonClick);
    }

    refreshFromShared();
    render();

    const controller = {
        element,
        updateOrder(order) {
            orderData = order && typeof order === 'object' ? order : null;

            if (orderData && orderData.status !== undefined && orderData.status !== null) {
                writeAttribute(element, 'data-status', String(orderData.status));
            } else if (!orderData) {
                removeAttribute(element, 'data-status');
                removeAttribute(element, 'data-route-status');
            }

            updateTargetAttributes(orderData);
            render();

            return controller;
        },
        refresh() {
            if (refreshFromShared()) {
                render();
            }

            return controller;
        },
        getTarget() {
            return currentTarget();
        },
        getPosition() {
            return freshDriverPosition();
        },
        getStatus() {
            return currentStatus();
        },
        isDestroyed() {
            return destroyed;
        },
        destroy() {
            if (destroyed) {
                return;
            }

            destroyed = true;
            pendingNavigation = false;

            if (retryEnableTimer !== null && typeof cancelTimeout === 'function') {
                cancelTimeout(retryEnableTimer);
                retryEnableTimer = null;
            }

            if (activeNavigation && typeof activeNavigation.cancel === 'function') {
                activeNavigation.cancel('destroyed');
            }

            if (typeof unsubscribePosition === 'function') {
                unsubscribePosition();
            }

            if (typeof unsubscribeError === 'function') {
                unsubscribeError();
            }

            if (win && typeof win.removeEventListener === 'function') {
                try {
                    win.removeEventListener('taxi:geo:position', onWindowPosition);
                    win.removeEventListener('taxi:geo:error', onWindowError);
                    win.removeEventListener('taxi:order:updated', onOrderUpdated);
                } catch {
                    // Ignore event listener cleanup failures.
                }
            }

            if (doc && doc !== win && typeof doc.removeEventListener === 'function') {
                try {
                    doc.removeEventListener('taxi:order:updated', onOrderUpdated);
                } catch {
                    // Ignore order event listener cleanup failures.
                }
            }

            if (button && typeof button.removeEventListener === 'function') {
                try {
                    button.removeEventListener('click', onButtonClick);
                } catch {
                    // Ignore listener cleanup failures.
                }
            }
        },
    };

    options.onReady?.(controller);

    return controller;
}

/**
 * Initialize route navigation controllers under root.
 */
export function initRouteNavigation(root = resolveDocument(), options = {}) {
    const elements = queryAll(root, '[data-route-navigation]');
    const controllers = elements
        .map((element) => createRouteNavigationController(element, options))
        .filter(Boolean);

    if (controllers.length === 0) {
        return null;
    }

    const first = controllers[0];

    if (controllers.length === 1) {
        return first;
    }

    return {
        controllers,
        updateOrder(order) {
            controllers.forEach((controller) => controller.updateOrder(order));

            return this;
        },
        refresh() {
            controllers.forEach((controller) => controller.refresh());

            return this;
        },
        getTarget() {
            return first.getTarget();
        },
        getPosition() {
            return first.getPosition();
        },
        getStatus() {
            return first.getStatus();
        },
        destroy() {
            controllers.forEach((controller) => controller.destroy());
        },
    };
}
