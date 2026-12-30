<?php

namespace App\Models;

// use Illuminate\Contracts\Auth\MustVerifyEmail;
use Database\Factories\UserFactory;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Illuminate\Support\Str;
use InvalidArgumentException;

#[Fillable(['name', 'email', 'password', 'role', 'is_online'])]
#[Hidden(['password', 'remember_token'])]
class User extends Authenticatable
{
    /** @use HasFactory<UserFactory> */
    use HasFactory, Notifiable;

    /** @var array<string, mixed> */
    protected $attributes = [
        'is_online' => false,
    ];

    public const ROLE_CLIENT = 'client';

    public const ROLE_DRIVER = 'driver';

    /** @var array<int, string> */
    public const ROLES = [self::ROLE_CLIENT, self::ROLE_DRIVER];

    /**
     * Get the path to the user's role-specific section.
     */
    public function homePath(): string
    {
        return $this->role === self::ROLE_DRIVER ? '/driver' : '/client';
    }

    /**
     * Get the driver profile belonging to the user.
     *
     * @return HasOne<DriverProfile, $this>
     */
    public function driverProfile(): HasOne
    {
        return $this->hasOne(DriverProfile::class);
    }

    /**
     * Determine whether the driver has a complete vehicle profile.
     *
     * A driver may only go online or accept an order once the driver profile
     * exists and every required vehicle field is filled in.
     */
    public function hasCompleteDriverProfile(): bool
    {
        $profile = $this->driverProfile;

        return $profile instanceof DriverProfile && $profile->isComplete();
    }

    /**
     * Get the stored location belonging to the user.
     *
     * @return HasOne<UserLocation, $this>
     */
    public function location(): HasOne
    {
        return $this->hasOne(UserLocation::class);
    }

    /**
     * Alias for the user's stored location relationship.
     *
     * @return HasOne<UserLocation, $this>
     */
    public function userLocation(): HasOne
    {
        return $this->location();
    }

    /**
     * Boot the model.
     */
    protected static function booted(): void
    {
        static::creating(function (User $user): void {
            if ($user->role === null || $user->role === '') {
                $user->role = self::ROLE_CLIENT;
            }

            if (! in_array($user->role, self::ROLES, true)) {
                throw new InvalidArgumentException('Invalid user role.');
            }
        });

        static::updating(function (User $user): void {
            if ($user->isDirty('role')) {
                $user->attributes['role'] = $user->getOriginal('role');
            }
        });
    }

    /**
     * Normalize the email address when it is set.
     */
    public function setEmailAttribute(mixed $value): void
    {
        $this->attributes['email'] = Str::lower(trim((string) $value));
    }

    /**
     * Set the role only when the model is being created.
     */
    public function setRoleAttribute(mixed $value): void
    {
        if ($this->exists) {
            return;
        }

        $this->attributes['role'] = $value;
    }

    /**
     * Get the attributes that should be cast.
     *
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'password' => 'hashed',
            'is_online' => 'boolean',
        ];
    }
}
