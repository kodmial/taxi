<?php

namespace Tests\Unit;

use App\Models\DriverProfile;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class DriverProfileCompletenessTest extends TestCase
{
    use RefreshDatabase;

    public function test_vehicle_profile_is_complete_only_when_every_field_is_filled(): void
    {
        $profile = new DriverProfile([
            'car_model' => 'Lada',
            'car_color' => 'Red',
            'car_number' => 'A001AA',
        ]);

        $this->assertTrue($profile->isComplete());
        $this->assertSame(['car_model', 'car_color', 'car_number'], DriverProfile::VEHICLE_FIELDS);
    }

    public function test_empty_and_whitespace_only_fields_are_not_complete(): void
    {
        $variants = [
            ['car_model' => '', 'car_color' => 'Red', 'car_number' => 'A001AA'],
            ['car_model' => 'Lada', 'car_color' => '   ', 'car_number' => 'A001AA'],
            ['car_model' => 'Lada', 'car_color' => 'Red', 'car_number' => "\t\n"],
            ['car_model' => ' ', 'car_color' => ' ', 'car_number' => ' '],
        ];

        foreach ($variants as $attributes) {
            $profile = new DriverProfile($attributes);

            $this->assertFalse($profile->isComplete(), json_encode($attributes));
        }
    }

    public function test_missing_or_non_scalar_fields_are_not_complete(): void
    {
        $this->assertFalse((new DriverProfile)->isComplete());
        $this->assertFalse((new DriverProfile(['car_model' => 'Lada']))->isComplete());
        $this->assertFalse((new DriverProfile([
            'car_model' => 'Lada',
            'car_color' => 'Red',
        ]))->isComplete());
        $this->assertFalse((new DriverProfile([
            'car_model' => null,
            'car_color' => 'Red',
            'car_number' => 'A001AA',
        ]))->isComplete());
        $this->assertFalse((new DriverProfile([
            'car_model' => ['Lada'],
            'car_color' => 'Red',
            'car_number' => 'A001AA',
        ]))->isComplete());
    }

    public function test_user_has_complete_driver_profile_requires_an_existing_filled_profile(): void
    {
        $driver = User::factory()->driver()->create();

        $this->assertFalse($driver->hasCompleteDriverProfile());

        $driver->driverProfile()->create([
            'car_model' => '',
            'car_color' => 'Red',
            'car_number' => 'A001AA',
        ]);

        $this->assertFalse($driver->fresh()->hasCompleteDriverProfile());

        $driver->driverProfile()->update(['car_model' => 'Lada', 'car_number' => '   ']);

        $this->assertFalse($driver->fresh()->hasCompleteDriverProfile());

        $driver->driverProfile()->update([
            'car_model' => 'Lada',
            'car_color' => 'Red',
            'car_number' => 'A001AA',
        ]);

        $this->assertTrue($driver->fresh()->hasCompleteDriverProfile());
    }

    public function test_client_users_do_not_have_a_complete_driver_profile(): void
    {
        $client = User::factory()->client()->create();

        $this->assertFalse($client->hasCompleteDriverProfile());
    }

    public function test_vehicle_profile_factory_state_produces_a_complete_profile(): void
    {
        $driver = User::factory()->driver()->withVehicleProfile()->create();

        $this->assertNotNull($driver->fresh()->driverProfile);
        $this->assertTrue($driver->fresh()->hasCompleteDriverProfile());
    }
}
