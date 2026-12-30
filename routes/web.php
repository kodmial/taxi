<?php

use App\Http\Controllers\Auth\AuthenticatedSessionController;
use App\Http\Controllers\Auth\RegisteredUserController;
use App\Http\Controllers\Driver\ActiveOrderController;
use App\Http\Controllers\Driver\AvailableOrdersController;
use App\Http\Controllers\Driver\HomeController;
use App\Http\Controllers\Driver\ProfileController;
use App\Http\Controllers\DriverOnlineController;
use App\Http\Controllers\LocationController;
use App\Http\Controllers\OrderController;
use Illuminate\Support\Facades\Route;

Route::get('/', function () {
    return view('welcome');
});

Route::get('/manifest-client.webmanifest', function () {
    $path = resource_path('pwa/manifest-client.webmanifest');
    abort_unless(is_file($path), 404);

    return response(file_get_contents($path), 200, [
        'Content-Type' => 'application/manifest+json',
    ]);
});

Route::get('/icons/client/{icon}', function (string $icon) {
    $mimeTypes = [
        'icon-192.png' => 'image/png',
        'icon-512.png' => 'image/png',
        'icon-maskable-512.png' => 'image/png',
        'apple-touch-icon-180.png' => 'image/png',
        'favicon.ico' => 'image/x-icon',
    ];

    abort_unless(isset($mimeTypes[$icon]), 404);

    $path = resource_path("pwa/icons/client/{$icon}");
    abort_unless(is_file($path), 404);

    return response(file_get_contents($path), 200, [
        'Content-Type' => $mimeTypes[$icon],
    ]);
})->where('icon', 'icon-192\.png|icon-512\.png|icon-maskable-512\.png|apple-touch-icon-180\.png|favicon\.ico');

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
    Route::get('/', fn () => view('client.home'))->name('home');
    Route::get('/{any}', fn () => view('client.home'))->where('any', '.*');
});

Route::middleware(['auth', 'role:driver'])->get('/api/orders/available', [AvailableOrdersController::class, 'index'])
    ->name('orders.available');

Route::middleware(['auth', 'role:driver'])->prefix('driver')->name('driver.')->group(function () {
    Route::post('/online', [DriverOnlineController::class, 'goOnline'])->name('online');
    Route::post('/offline', [DriverOnlineController::class, 'goOffline'])->name('offline');
    Route::get('/', [HomeController::class, 'index'])->name('home');
    Route::get('/orders/active', [ActiveOrderController::class, 'show'])->name('orders.active');
    Route::get('/profile', [ProfileController::class, 'show'])->name('profile.show');
    Route::post('/profile', [ProfileController::class, 'store'])->name('profile.store');
    Route::put('/profile', [ProfileController::class, 'update'])->name('profile.update');
    Route::get('/{any}', [HomeController::class, 'index'])->where('any', '.*');
});
