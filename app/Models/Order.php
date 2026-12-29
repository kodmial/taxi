<?php

namespace App\Models;

use App\Enums\OrderStatus;
use Database\Factories\OrderFactory;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

#[Fillable([
    'client_id',
    'driver_id',
    'pickup_address',
    'pickup_lat',
    'pickup_lng',
    'destination_address',
    'destination_lat',
    'destination_lng',
    'status',
])]
class Order extends Model
{
    /** @use HasFactory<OrderFactory> */
    use HasFactory;

    /** @var array<string, mixed> */
    protected $attributes = [
        'status' => 'new',
    ];

    /**
     * Get the attributes that should be cast.
     *
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'pickup_lat' => 'float',
            'pickup_lng' => 'float',
            'destination_lat' => 'float',
            'destination_lng' => 'float',
            'status' => OrderStatus::class,
        ];
    }

    /**
     * Scope the query to new orders that are not assigned to a driver.
     *
     * @param  Builder<Order>  $query
     * @return Builder<Order>
     */
    public function scopeAvailableForDriver(Builder $query): Builder
    {
        return $query->whereNull('driver_id')
            ->where('status', OrderStatus::New->value);
    }

    /**
     * Get the client who placed the order.
     *
     * @return BelongsTo<User, $this>
     */
    public function client(): BelongsTo
    {
        return $this->belongsTo(User::class, 'client_id');
    }

    /**
     * Get the driver assigned to the order.
     *
     * @return BelongsTo<User, $this>
     */
    public function driver(): BelongsTo
    {
        return $this->belongsTo(User::class, 'driver_id');
    }
}
