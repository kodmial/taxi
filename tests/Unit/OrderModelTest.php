<?php

namespace Tests\Unit;

use App\Enums\OrderStatus;
use App\Models\Order;
use Tests\TestCase;

class OrderModelTest extends TestCase
{
    public function test_order_status_enum_has_expected_backed_values(): void
    {
        $this->assertSame([
            'new',
            'accepted',
            'arrived',
            'in_progress',
            'completed',
            'cancelled',
        ], array_column(OrderStatus::cases(), 'value'));

        $this->assertSame(OrderStatus::New, OrderStatus::from('new'));
        $this->assertSame(OrderStatus::InProgress, OrderStatus::from('in_progress'));
        $this->assertSame('cancelled', OrderStatus::Cancelled->value);
    }

    public function test_order_status_knows_which_statuses_are_active(): void
    {
        $this->assertSame([
            'new',
            'accepted',
            'arrived',
            'in_progress',
        ], OrderStatus::activeValues());

        foreach (OrderStatus::cases() as $status) {
            $expected = in_array($status->value, ['new', 'accepted', 'arrived', 'in_progress'], true);

            $this->assertSame($expected, $status->isActive(), $status->value);
        }
    }

    public function test_order_declares_expected_casts(): void
    {
        $casts = (new Order)->getCasts();

        $this->assertSame(OrderStatus::class, $casts['status']);
        $this->assertSame('float', $casts['pickup_lat']);
        $this->assertSame('float', $casts['pickup_lng']);
        $this->assertSame('float', $casts['destination_lat']);
        $this->assertSame('float', $casts['destination_lng']);
    }

    public function test_order_mass_assignment_allows_expected_attributes(): void
    {
        $order = new Order;
        $order->fill([
            'client_id' => 1,
            'driver_id' => 2,
            'pickup_address' => 'Pickup',
            'pickup_lat' => 55.75,
            'pickup_lng' => 37.62,
            'destination_address' => 'Destination',
            'destination_lat' => 55.8,
            'destination_lng' => 37.7,
            'status' => OrderStatus::Accepted,
        ]);

        $this->assertSame('Pickup', $order->pickup_address);
        $this->assertSame('Destination', $order->destination_address);
        $this->assertSame(OrderStatus::Accepted, $order->status);
    }
}
