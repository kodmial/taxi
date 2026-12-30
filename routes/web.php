<?php

use App\Http\Controllers\Auth\AuthenticatedSessionController;
use App\Http\Controllers\Auth\RegisteredUserController;
use App\Http\Controllers\Client\ActiveOrderController as ClientActiveOrderController;
use App\Http\Controllers\Client\HomeController as ClientHomeController;
use App\Http\Controllers\Driver\ActiveOrderController;
use App\Http\Controllers\Driver\AvailableOrdersController;
use App\Http\Controllers\Driver\HomeController;
use App\Http\Controllers\Driver\ProfileController;
use App\Http\Controllers\DriverOnlineController;
use App\Http\Controllers\LocationController;
use App\Http\Controllers\OrderArrivalController;
use App\Http\Controllers\OrderCancellationController;
use App\Http\Controllers\OrderCompletionController;
use App\Http\Controllers\OrderController;
use App\Http\Controllers\OrderStartController;
use Illuminate\Support\Facades\Route;

Route::get('/', function () {
    return view('welcome');
});

Route::get('/sw.js', function () {
    $path = public_path('sw.js');
    abort_unless(is_file($path), 404);

    return response()->make((string) file_get_contents($path), 200, [
        'Content-Type' => 'application/javascript',
        'Cache-Control' => 'no-cache, no-store, must-revalidate',
    ]);
});

Route::get('/offline.html', function () {
    $path = public_path('offline.html');
    abort_unless(is_file($path), 404);

    return response()->make((string) file_get_contents($path), 200, [
        'Content-Type' => 'text/html; charset=UTF-8',
        'Cache-Control' => 'no-cache',
    ]);
});

Route::get('/manifest-{role}.webmanifest', function (string $role) {
    abort_unless(in_array($role, ['client', 'driver'], true), 404);

    $candidates = [
        resource_path("pwa/manifest-{$role}.webmanifest"),
        public_path("manifest-{$role}.webmanifest"),
    ];
    $path = collect($candidates)->first(fn (string $candidate) => is_file($candidate));
    abort_unless($path !== null, 404);

    return response()->make((string) file_get_contents($path), 200, [
        'Content-Type' => 'application/manifest+json',
        'Cache-Control' => 'public, max-age=3600',
    ]);
})->where('role', 'client|driver');

Route::get('/icons/{role}/{file}', function (string $role, string $file) {
    abort_unless(in_array($role, ['client', 'driver'], true), 404);

    $icons = [
        'icon-192.png',
        'icon-512.png',
        'icon-maskable-512.png',
        'apple-touch-icon-180.png',
        'favicon.ico',
    ];
    abort_unless(in_array($file, $icons, true), 404);

    $candidates = [
        resource_path("pwa/icons/{$role}/{$file}"),
        public_path("icons/{$role}/{$file}"),
    ];
    $path = collect($candidates)->first(fn (string $candidate) => is_file($candidate));
    abort_unless($path !== null, 404);

    return response()->make((string) file_get_contents($path), 200, [
        'Content-Type' => $file === 'favicon.ico' ? 'image/x-icon' : 'image/png',
        'Cache-Control' => 'public, max-age=86400',
    ]);
})->where('role', 'client|driver')->where('file', '[a-z0-9-]+\.(png|ico)');

Route::middleware('guest')->group(function () {
    Route::get('/register', [RegisteredUserController::class, 'create'])->name('register');
    Route::post('/register', [RegisteredUserController::class, 'store'])->middleware('throttle:10,1,register');

    Route::get('/login', [AuthenticatedSessionController::class, 'create'])->name('login');
    Route::post('/login', [AuthenticatedSessionController::class, 'store'])->middleware('throttle:5,1,login');
});

Route::middleware('auth')->group(function () {
    Route::post('/logout', [AuthenticatedSessionController::class, 'destroy'])->name('logout');
    Route::put('/api/location', [LocationController::class, 'update'])->name('location.update');
    Route::get('/api/orders/active', [OrderController::class, 'active'])->name('orders.active');
});

Route::middleware(['auth', 'role:client'])->post('/api/orders', [OrderController::class, 'store'])
    ->name('orders.store');

Route::middleware(['auth', 'role:client'])->prefix('client')->name('client.')->group(function () {
    Route::post('/orders/{order}/cancel', [OrderCancellationController::class, 'cancel'])
        ->name('orders.cancel');
    Route::get('/', [ClientHomeController::class, 'index'])->name('home');
    Route::get('/orders/active', [ClientActiveOrderController::class, 'show'])->name('orders.active');
    Route::get('/{any}', [ClientHomeController::class, 'index'])->where('any', '.*');
});

Route::middleware(['auth', 'role:driver'])->get('/api/orders/available', [AvailableOrdersController::class, 'index'])
    ->name('orders.available');

Route::middleware(['auth', 'role:driver'])->post('/api/orders/{order}/accept', [OrderController::class, 'accept'])
    ->name('orders.accept');

Route::middleware(['auth', 'role:driver'])->prefix('driver')->name('driver.')->group(function () {
    Route::post('/orders/{order}/arrive', [OrderArrivalController::class, 'arrive'])
        ->name('orders.arrive');
    Route::post('/orders/{order}/start', [OrderStartController::class, 'start'])
        ->name('orders.start');
    Route::post('/orders/{order}/complete', [OrderCompletionController::class, 'complete'])
        ->name('orders.complete');
    Route::post('/orders/{order}/cancel', [OrderCancellationController::class, 'cancel'])
        ->name('orders.cancel');
    Route::post('/online', [DriverOnlineController::class, 'goOnline'])->name('online');
    Route::post('/offline', [DriverOnlineController::class, 'goOffline'])->name('offline');
    Route::get('/', [HomeController::class, 'index'])->name('home');
    Route::get('/orders/active', [ActiveOrderController::class, 'show'])->name('orders.active');
    Route::get('/profile', [ProfileController::class, 'show'])->name('profile.show');
    Route::post('/profile', [ProfileController::class, 'store'])->name('profile.store');
    Route::put('/profile', [ProfileController::class, 'update'])->name('profile.update');
    Route::get('/{any}', [HomeController::class, 'index'])->where('any', '.*');
});
