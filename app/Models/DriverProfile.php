<?php

namespace App\Models;

use Database\Factories\DriverProfileFactory;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

#[Fillable([
    'user_id',
    'car_model',
    'car_color',
    'car_number',
])]
class DriverProfile extends Model
{
    /** @use HasFactory<DriverProfileFactory> */
    use HasFactory;

    /**
     * Vehicle fields that must be filled for the profile to be usable.
     *
     * @var array<int, string>
     */
    public const VEHICLE_FIELDS = ['car_model', 'car_color', 'car_number'];

    /**
     * Get the driver who owns the profile.
     *
     * @return BelongsTo<User, $this>
     */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /**
     * Determine whether every required vehicle field is filled in.
     *
     * Missing values, non-scalar values, empty strings, and strings made of
     * whitespace only are all treated as not filled in.
     */
    public function isComplete(): bool
    {
        foreach (self::VEHICLE_FIELDS as $field) {
            $value = $this->getAttribute($field);

            if (! is_scalar($value) || trim((string) $value) === '') {
                return false;
            }
        }

        return true;
    }
}
