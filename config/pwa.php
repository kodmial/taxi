<?php

return [
    'sw_enabled' => (bool) env('PWA_SW_ENABLED', true),

    'client' => [
        'name' => 'Такси — Клиент',
        'short_name' => 'Такси Клиент',
        'manifest' => '/manifest-client.webmanifest',
        'icons' => [
            [
                'src' => '/icons/client/icon-192.png',
                'sizes' => '192x192',
                'type' => 'image/png',
                'purpose' => 'any',
            ],
            [
                'src' => '/icons/client/icon-512.png',
                'sizes' => '512x512',
                'type' => 'image/png',
                'purpose' => 'any',
            ],
            [
                'src' => '/icons/client/icon-maskable-512.png',
                'sizes' => '512x512',
                'type' => 'image/png',
                'purpose' => 'maskable',
            ],
        ],
        'apple_touch_icon' => '/icons/client/apple-touch-icon-180.png',
        'favicon' => '/icons/client/favicon.ico',
    ],
    'driver' => [
        'name' => 'Такси — Водитель',
        'short_name' => 'Такси Водитель',
        'manifest' => '/manifest-driver.webmanifest',
        'icons' => [
            [
                'src' => '/icons/driver/icon-192.png',
                'sizes' => '192x192',
                'type' => 'image/png',
                'purpose' => 'any',
            ],
            [
                'src' => '/icons/driver/icon-512.png',
                'sizes' => '512x512',
                'type' => 'image/png',
                'purpose' => 'any',
            ],
            [
                'src' => '/icons/driver/icon-maskable-512.png',
                'sizes' => '512x512',
                'type' => 'image/png',
                'purpose' => 'maskable',
            ],
        ],
        'apple_touch_icon' => '/icons/driver/apple-touch-icon-180.png',
        'favicon' => '/icons/driver/favicon.ico',
    ],
];
