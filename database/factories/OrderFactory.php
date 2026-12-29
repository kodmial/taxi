<?php

namespace Database\Factories;

use App\Enums\OrderStatus;
use App\Models\Order;
use App\Models\User;
use Illuminate\Database\Eloquent\Factories\Factory;

/**
 * @extends Factory<Order>
 */
class OrderFactory extends Factory
{
    /**
     * Define the model's default state.
     *
     * @return array<string, mixed>
     */
    public function definition(): array
    {
        return [
            'client_id' => User::factory()->client(),
            'driver_id' => User::factory()->driver(),
            'pickup_address' => fake()->streetAddress(),
            'pickup_lat' => fake()->latitude(55.5, 56.0),
            'pickup_lng' => fake()->longitude(37.3, 37.9),
            'destination_address' => fake()->streetAddress(),
            'destination_lat' => fake()->latitude(55.5, 56.0),
            'destination_lng' => fake()->longitude(37.3, 37.9),
            'status' => OrderStatus::New,
        ];
    }

    /**
     * Indicate that the order is new.
     */
    public function newOrder(): static
    {
        return $this->state(fn (array $attributes) => [
            'status' => OrderStatus::New,
        ]);
    }

    /**
     * Indicate that the order has been accepted.
     */
    public function accepted(): static
    {
        return $this->state(fn (array $attributes) => [
            'status' => OrderStatus::Accepted,
        ]);
    }

    /**
     * Indicate that the driver has arrived.
     */
    public function arrived(): static
    {
        return $this->state(fn (array $attributes) => [
            'status' => OrderStatus::Arrived,
        ]);
    }

    /**
     * Indicate that the trip is in progress.
     */
    public function inProgress(): static
    {
        return $this->state(fn (array $attributes) => [
            'status' => OrderStatus::InProgress,
        ]);
    }

    /**
     * Indicate that the trip has been completed.
     */
    public function completed(): static
    {
        return $this->state(fn (array $attributes) => [
            'status' => OrderStatus::Completed,
        ]);
    }

    /**
     * Indicate that the order has been cancelled.
     */
    public function cancelled(): static
    {
        return $this->state(fn (array $attributes) => [
            'status' => OrderStatus::Cancelled,
        ]);
    }
}
