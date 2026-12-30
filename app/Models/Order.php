<?php

namespace App\Models;

use App\Enums\OrderStatus;
use App\Exceptions\ActiveOrderExistsException;
use Database\Factories\OrderFactory;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\UniqueConstraintViolationException;
use Throwable;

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
     * Boot the model.
     */
    protected static function booted(): void
    {
        static::saving(function (Order $order): void {
            $order->assertActiveOrderInvariant();
        });
    }

    /**
     * Save the model while keeping active-order checks and writes transactional.
     *
     * @param  array<string, mixed>  $options
     * @return bool
     */
    public function save(array $options = [])
    {
        $save = function () use ($options): bool {
            try {
                return parent::save($options);
            } catch (UniqueConstraintViolationException $exception) {
                $conflict = $this->activeOrderConflictFrom($exception);

                if ($conflict !== null) {
                    throw $conflict;
                }

                throw $exception;
            }
        };

        if (! $this->willBeActive()) {
            return $save();
        }

        $connection = $this->getConnection();
        $state = [
            'attributes' => $this->getAttributes(),
            'original' => $this->original,
            'changes' => $this->changes,
            'classCastCache' => $this->classCastCache,
            'attributeCastCache' => $this->attributeCastCache,
            'previous' => $this->previous,
            'exists' => $this->exists,
            'wasRecentlyCreated' => $this->wasRecentlyCreated,
        ];

        for ($attempt = 1; ; $attempt++) {
            try {
                return $connection->transaction($save);
            } catch (Throwable $exception) {
                if (! $this->isSqliteBusyException($exception) || $attempt >= 10) {
                    throw $exception;
                }

                $this->setRawAttributes($state['attributes'], false);
                $this->original = $state['original'];
                $this->changes = $state['changes'];
                $this->classCastCache = $state['classCastCache'];
                $this->attributeCastCache = $state['attributeCastCache'];
                $this->previous = $state['previous'];
                $this->exists = $state['exists'];
                $this->wasRecentlyCreated = $state['wasRecentlyCreated'];

                usleep($attempt * 100_000);
            }
        }
    }

    /**
     * Determine whether the exception is a retryable SQLite lock contention error.
     */
    private function isSqliteBusyException(Throwable $exception): bool
    {
        if ($this->getConnection()->getDriverName() !== 'sqlite') {
            return false;
        }

        $message = strtolower($exception->getMessage());

        return str_contains($message, 'database is locked')
            || str_contains($message, 'database table is locked')
            || str_contains($message, 'database file is locked')
            || str_contains($message, 'database schema is locked')
            || str_contains($message, 'sqlite_busy');
    }

    /**
     * Determine whether the order is currently or about to become active.
     */
    public function willBeActive(): bool
    {
        $status = $this->getAttribute('status');

        if ($status instanceof OrderStatus) {
            return $status->isActive();
        }

        if ($status === null || $status === '') {
            $status = OrderStatus::New->value;
        }

        return in_array((string) $status, OrderStatus::ACTIVE_VALUES, true);
    }

    /**
     * Determine whether the order is in an active status.
     */
    public function isActive(): bool
    {
        return $this->willBeActive();
    }

    /**
     * Scope the query to active orders.
     *
     * @param  Builder<Order>  $query
     * @return Builder<Order>
     */
    public function scopeActive(Builder $query): Builder
    {
        return $query->whereIn('status', OrderStatus::ACTIVE_VALUES);
    }

    /**
     * Scope the query to active orders belonging to a client.
     *
     * @param  Builder<Order>  $query
     * @return Builder<Order>
     */
    public function scopeActiveForClient(Builder $query, int|string $clientId): Builder
    {
        return $query->active()->where('client_id', $clientId);
    }

    /**
     * Scope the query to active orders assigned to a driver.
     *
     * @param  Builder<Order>  $query
     * @return Builder<Order>
     */
    public function scopeActiveForDriver(Builder $query, int|string $driverId): Builder
    {
        return $query->active()->where('driver_id', $driverId);
    }

    /**
     * Throw when another active order already occupies the client or driver slot.
     *
     * @throws ActiveOrderExistsException
     */
    private function assertActiveOrderInvariant(): void
    {
        if (! $this->willBeActive()) {
            return;
        }

        if ($this->client_id !== null && $this->conflictingActiveOrder('client_id', $this->client_id)->exists()) {
            throw ActiveOrderExistsException::forClient($this->client_id);
        }

        if ($this->driver_id !== null && $this->conflictingActiveOrder('driver_id', $this->driver_id)->exists()) {
            throw ActiveOrderExistsException::forDriver($this->driver_id);
        }
    }

    /**
     * Build a query for another active order occupying the given slot.
     *
     * @return Builder<Order>
     */
    private function conflictingActiveOrder(string $column, mixed $value): Builder
    {
        return static::query()
            ->where($column, $value)
            ->whereIn('status', OrderStatus::ACTIVE_VALUES)
            ->when($this->exists, fn (Builder $query): Builder => $query->where($this->getKeyName(), '!=', $this->getKey()));
    }

    /**
     * Convert an active-order unique constraint failure into a domain exception.
     */
    private function activeOrderConflictFrom(UniqueConstraintViolationException $exception): ?ActiveOrderExistsException
    {
        $columns = $exception->columns;
        $message = $exception->getMessage();

        if (
            in_array('client_id', $columns, true)
            || str_contains($message, 'orders_active_client_unique')
            || str_contains($message, 'orders.client_id')
        ) {
            return ActiveOrderExistsException::forClient($this->client_id ?? 'unknown');
        }

        if (
            in_array('driver_id', $columns, true)
            || str_contains($message, 'orders_active_driver_unique')
            || str_contains($message, 'orders.driver_id')
        ) {
            return ActiveOrderExistsException::forDriver($this->driver_id ?? 'unknown');
        }

        return null;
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
