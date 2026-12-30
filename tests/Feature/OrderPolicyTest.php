<?php

namespace Tests\Feature;

use App\Enums\OrderStatus;
use App\Models\Order;
use App\Models\User;
use App\Policies\OrderPolicy;
use Illuminate\Auth\Access\Response;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Gate;
use Tests\TestCase;

class OrderPolicyTest extends TestCase
{
    use RefreshDatabase;

    public function test_client_can_only_view_own_orders(): void
    {
        $client = User::factory()->client()->create();
        $otherClient = User::factory()->client()->create();
        $ownOrder = Order::factory()->for($client, 'client')->create();
        $otherOrder = Order::factory()->for($otherClient, 'client')->create();

        $this->assertTrue(Gate::forUser($client)->allows('view', $ownOrder));
        $this->assertFalse(Gate::forUser($client)->allows('view', $otherOrder));
    }

    public function test_driver_can_only_view_assigned_orders(): void
    {
        $driver = User::factory()->driver()->create();
        $otherDriver = User::factory()->driver()->create();
        $assignedOrder = Order::factory()->create(['driver_id' => $driver->id]);
        $unassignedOrder = Order::factory()->create(['driver_id' => null]);
        $otherDriverOrder = Order::factory()->create(['driver_id' => $otherDriver->id]);

        $this->assertTrue(Gate::forUser($driver)->allows('view', $assignedOrder));
        $this->assertFalse(Gate::forUser($driver)->allows('view', $unassignedOrder));
        $this->assertFalse(Gate::forUser($driver)->allows('view', $otherDriverOrder));
    }

    public function test_driver_can_view_assigned_order_even_if_it_is_no_longer_new(): void
    {
        $driver = User::factory()->driver()->create();
        $order = Order::factory()->completed()->create(['driver_id' => $driver->id]);

        $this->assertTrue(Gate::forUser($driver)->allows('view', $order));
    }

    public function test_client_cannot_view_order_through_driver_assignment(): void
    {
        $client = User::factory()->client()->create();
        $otherClient = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $order = Order::factory()->for($client, 'client')->create(['driver_id' => $driver->id]);

        $this->assertTrue(Gate::forUser($client)->allows('view', $order));
        $this->assertFalse(Gate::forUser($driver)->allows('view', Order::factory()->for($otherClient, 'client')->create(['driver_id' => null])));
    }

    public function test_only_clients_can_create_orders(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();

        $this->assertTrue(Gate::forUser($client)->allows('create', Order::class));
        $this->assertFalse(Gate::forUser($driver)->allows('create', Order::class));
    }

    public function test_client_can_only_cancel_own_orders_regardless_of_status(): void
    {
        $client = User::factory()->client()->create();
        $otherClient = User::factory()->client()->create();
        $ownOrder = Order::factory()->for($client, 'client')->accepted()->create();
        $otherOrder = Order::factory()->for($otherClient, 'client')->create();

        $this->assertTrue(Gate::forUser($client)->allows('cancel', $ownOrder));
        $this->assertTrue(Gate::forUser($client)->allows('cancel', $ownOrder->fresh()));
        $this->assertTrue(Gate::forUser($client)->allows('cancel', Order::factory()->for($client, 'client')->completed()->create()));
        $this->assertFalse(Gate::forUser($client)->allows('cancel', $otherOrder));
    }

    public function test_driver_can_only_cancel_assigned_orders_regardless_of_status(): void
    {
        $driver = User::factory()->driver()->create();
        $otherDriver = User::factory()->driver()->create();
        $assignedOrder = Order::factory()->arrived()->create(['driver_id' => $driver->id]);
        $unassignedOrder = Order::factory()->create(['driver_id' => null]);
        $otherOrder = Order::factory()->create(['driver_id' => $otherDriver->id]);

        $this->assertTrue(Gate::forUser($driver)->allows('cancel', $assignedOrder));
        $this->assertTrue(Gate::forUser($driver)->allows('cancel', Order::factory()->completed()->create(['driver_id' => $driver->id])));
        $this->assertFalse(Gate::forUser($driver)->allows('cancel', $unassignedOrder));
        $this->assertFalse(Gate::forUser($driver)->allows('cancel', $otherOrder));
    }

    public function test_any_driver_can_attempt_to_accept_a_new_unassigned_order(): void
    {
        $driver = User::factory()->driver()->create();
        $order = Order::factory()->newOrder()->create(['driver_id' => null]);

        $this->assertTrue(Gate::forUser($driver)->allows('accept', $order));
        $this->assertSame(OrderStatus::New, $order->fresh()->status);
        $this->assertNull($order->fresh()->driver_id);
    }

    public function test_non_driver_is_denied_accept_permission(): void
    {
        $client = User::factory()->client()->create();
        $order = Order::factory()->newOrder()->create(['driver_id' => null]);
        $policy = new OrderPolicy;

        $this->assertFalse($policy->accept($client, $order));
        $this->assertFalse(Gate::forUser($client)->allows('accept', $order));
        $this->assertFalse($client->can('accept', $order));
    }

    public function test_already_assigned_or_non_new_order_is_an_accept_conflict(): void
    {
        $driver = User::factory()->driver()->create();
        $otherDriver = User::factory()->driver()->create();
        $policy = new OrderPolicy;

        $assignedToSelf = Order::factory()->newOrder()->create(['driver_id' => $driver->id]);
        $assignedToOther = Order::factory()->newOrder()->create(['driver_id' => $otherDriver->id]);
        $acceptedUnassigned = Order::factory()->accepted()->create(['driver_id' => null]);
        $completedAssigned = Order::factory()->completed()->create(['driver_id' => $driver->id]);

        foreach ([$assignedToSelf, $assignedToOther, $acceptedUnassigned, $completedAssigned] as $order) {
            $response = $policy->accept($driver, $order);

            $this->assertInstanceOf(Response::class, $response);
            $this->assertTrue($response->denied());
            $this->assertSame(409, $response->status());
            $this->assertFalse(Gate::forUser($driver)->allows('accept', $order));

            $inspection = Gate::forUser($driver)->inspect('accept', $order);
            $this->assertTrue($inspection->denied());
            $this->assertSame(409, $inspection->status());
        }
    }

    public function test_only_assigned_driver_can_transition_order(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $otherDriver = User::factory()->driver()->create();
        $order = Order::factory()->accepted()->for($client, 'client')->create(['driver_id' => $driver->id]);
        $unassignedOrder = Order::factory()->newOrder()->create(['driver_id' => null]);

        $this->assertTrue(Gate::forUser($driver)->allows('transition', $order));
        $this->assertTrue(Gate::forUser($driver)->allows('transition', Order::factory()->completed()->create(['driver_id' => $driver->id])));
        $this->assertFalse(Gate::forUser($client)->allows('transition', $order));
        $this->assertFalse(Gate::forUser($otherDriver)->allows('transition', $order));
        $this->assertFalse(Gate::forUser($driver)->allows('transition', $unassignedOrder));
    }

    public function test_guest_is_denied_all_order_policy_abilities(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $order = Order::factory()->for($client, 'client')->create(['driver_id' => $driver->id]);

        $this->assertFalse(Gate::allows('view', $order));
        $this->assertFalse(Gate::allows('create', Order::class));
        $this->assertFalse(Gate::allows('cancel', $order));
        $this->assertFalse(Gate::allows('accept', $order));
        $this->assertFalse(Gate::allows('transition', $order));
    }

    public function test_guest_is_stopped_by_auth_middleware_with_html_redirect(): void
    {
        foreach (['/client', '/driver'] as $url) {
            $this->get($url)
                ->assertStatus(302)
                ->assertRedirect('/login');
        }
    }

    public function test_guest_is_stopped_by_auth_middleware_with_json_unauthorized_response(): void
    {
        foreach (['/client', '/driver'] as $url) {
            $this->getJson($url)
                ->assertUnauthorized()
                ->assertJson(['message' => 'Unauthenticated.']);

            $this->get($url, ['Accept' => 'application/json'])
                ->assertUnauthorized()
                ->assertJson(['message' => 'Unauthenticated.']);
        }
    }
}
