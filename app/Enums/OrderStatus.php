<?php

namespace App\Enums;

enum OrderStatus: string
{
    case New = 'new';
    case Accepted = 'accepted';
    case Arrived = 'arrived';
    case InProgress = 'in_progress';
    case Completed = 'completed';
    case Cancelled = 'cancelled';

    /**
     * Statuses that keep an order active for its client and driver.
     *
     * @var list<string>
     */
    public const ACTIVE_VALUES = [
        'new',
        'accepted',
        'arrived',
        'in_progress',
    ];

    /**
     * Determine whether the status is active.
     */
    public function isActive(): bool
    {
        return in_array($this->value, self::ACTIVE_VALUES, true);
    }

    /**
     * Get the values of all active statuses.
     *
     * @return list<string>
     */
    public static function activeValues(): array
    {
        return self::ACTIVE_VALUES;
    }
}
