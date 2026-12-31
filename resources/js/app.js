import { initAddressForms } from './address.js';
import { initAvailableOrdersPolling } from './available-orders.js';
import { initClientHome } from './client-home.js';
import { initDriverOnlineForms } from './driver-online.js';
import { initDriverProfileForms } from './driver-profile.js';
import { initLocationTracking } from './location.js';
import { initRouteNavigation } from './navigation.js';
import { initOrderAcceptForms } from './order-accept.js';
import { initOrderArriveForms } from './order-arrive.js';
import { initOrderStartForms } from './order-start.js';
import { initOrderCompleteForms } from './order-complete.js';
import { initOrderCancelForms } from './order-cancel.js';
import { initOrderPolling } from './order-polling.js';
import { initServiceWorker } from './pwa.js';
import { initMapElements, initLocationButton } from './yandex-maps.js';

const sheetSelector = '[data-sheet]';

const lastFocusedElements = new WeakMap();

function focusableElements(container) {
    return Array.from(
        container.querySelectorAll(
            'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
    ).filter(
        (element) =>
            element.tabIndex >= 0 &&
            !element.closest('[hidden], [inert]') &&
            element.getClientRects().length > 0 &&
            window.getComputedStyle(element).visibility !== 'hidden',
    );
}

function setSheetOpen(sheet, open) {
    if (!sheet) {
        return;
    }

    if (open) {
        if (sheet.hidden) {
            lastFocusedElements.set(sheet, document.activeElement);
        }

        sheet.hidden = false;
        sheet.classList.remove('hidden');
        sheet.setAttribute('aria-hidden', 'false');
        document.body.classList.add('overflow-hidden');

        const focusable = focusableElements(sheet);
        if (focusable.length > 0) {
            focusable[0].focus();
        } else {
            sheet.focus();
        }
    } else {
        sheet.hidden = true;
        sheet.classList.add('hidden');
        sheet.setAttribute('aria-hidden', 'true');

        if (!document.querySelector(`${sheetSelector}:not([hidden])`)) {
            document.body.classList.remove('overflow-hidden');
        }

        const lastFocusedElement = lastFocusedElements.get(sheet);
        lastFocusedElements.delete(sheet);

        if (
            lastFocusedElement &&
            typeof lastFocusedElement.focus === 'function' &&
            lastFocusedElement.isConnected &&
            !lastFocusedElement.closest('[hidden]')
        ) {
            lastFocusedElement.focus();
        }
    }
}

function closeAllSheets() {
    document.querySelectorAll(sheetSelector).forEach((sheet) => {
        if (!sheet.hidden && sheet.getAttribute('data-sheet-dismissible') !== 'false') {
            setSheetOpen(sheet, false);
        }
    });
}

document.addEventListener('click', (event) => {
    const toggle = event.target.closest('[data-sheet-toggle]');

    if (toggle) {
        const targetId = toggle.getAttribute('data-sheet-toggle') || toggle.getAttribute('aria-controls');
        const sheet = targetId ? document.getElementById(targetId) : null;

        if (sheet) {
            event.preventDefault();
            setSheetOpen(sheet, sheet.hidden);
        }

        return;
    }

    const close = event.target.closest('[data-sheet-close]');
    if (close) {
        const sheet = close.closest(sheetSelector);
        setSheetOpen(sheet, false);
        return;
    }

    const dismiss = event.target.closest('[data-flash-dismiss]');
    if (dismiss) {
        const flash = dismiss.closest('[data-flash]');
        if (flash) {
            flash.remove();
        }
    }
});

document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
        closeAllSheets();
        return;
    }

    if (event.key !== 'Tab') {
        return;
    }

    const openSheet = document.querySelector(`${sheetSelector}:not([hidden])`);
    if (!openSheet) {
        return;
    }

    const focusable = focusableElements(openSheet);
    if (focusable.length === 0) {
        event.preventDefault();
        openSheet.focus();
        return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const activeElement = document.activeElement;

    if (!openSheet.contains(activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && activeElement === first) {
        event.preventDefault();
        last.focus();
    } else if (!event.shiftKey && activeElement === last) {
        event.preventDefault();
        first.focus();
    }
});

document.querySelectorAll(sheetSelector).forEach((sheet) => {
    const isOpen = !sheet.hidden;
    sheet.setAttribute('aria-hidden', isOpen ? 'false' : 'true');

    if (isOpen) {
        document.body.classList.add('overflow-hidden');

        const focusable = focusableElements(sheet);
        if (focusable.length > 0) {
            focusable[0].focus();
        } else {
            sheet.focus();
        }
    }
});

initDriverOnlineForms(document);
initOrderAcceptForms(document);
initOrderArriveForms(document);
initOrderStartForms(document);
initOrderCompleteForms(document);
initOrderCancelForms(document);
initDriverProfileForms(document);
initLocationTracking(document);
initRouteNavigation(document);
initAddressForms(document);
initClientHome(document);
initServiceWorker();
const orderPoller = initOrderPolling(document);
const availableOrdersPoller = initAvailableOrdersPolling(document);
void initMapElements(document).then(() => {
    orderPoller?.refresh();
    availableOrdersPoller?.refresh();
    initLocationButton();
});
