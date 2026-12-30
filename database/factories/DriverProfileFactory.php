<?php

namespace Database\Factories;

use App\Models\DriverProfile;
use App\Models\User;
use Illuminate\Database\Eloquent\Factories\Factory;

/**
 * @extends Factory<DriverProfile>
 */
class DriverProfileFactory extends Factory
{
    /**
     * Define the model's default state.
     *
     * @return array<string, mixed>
     */
    public function definition(): array
    {
        return [
            'user_id' => User::factory()->driver(),
            'car_model' => fake()->lexify('Model ????'),
            'car_color' => fake()->safeColorName(),
            'car_number' => strtoupper(fake()->bothify('?###??')),
        ];
    }
}
