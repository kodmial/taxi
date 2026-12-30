<?php

namespace Tests\Feature;

use App\Enums\OrderStatus;
use App\Models\Order;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class OrderCancellationTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array<string, mixed>
     */
    private function validOrderPayload(): array
    {
        return [
            'pickup_address' => 'Pickup Street, 1',
            'pickup_lat' => 55.7558,
            'pickup_lng' => 37.6173,
            'destination_address' => 'Destination Avenue, 2',
            'destination_lat' => 55.8001,
            'destination_lng' => 37.7002,
        ];
    }

    private function postEmptyJson(string $uri, array $headers = []): TestResponse
    {
        return $this->call('POST', $uri, [], [], [], $this->transformHeadersToServerVars(array_merge([
            'Accept' => 'application/json',
            'Content-Type' => 'application/json',
        ], $headers)), '{}');
    }

    private function postRawJson(string $uri, string $raw, array $headers = []): TestResponse
    {
        return $this->call('POST', $uri, [], [], [], $this->transformHeadersToServerVars(array_merge([
            'Accept' => 'application/json',
            'Content-Type' => 'application/json',
        ], $headers)), $raw);
    }

    /**
     * The exact JSON success contract per role: the driver endpoint returns
     * `status` plus `redirect` (CANCEL-01) while the client endpoint keeps the
     * ORDER-07 order payload (PAX-03).
     *
     * @return array<string, mixed>
     */
    private function expectedSuccessPayload(string $actorRole, Order $order): array
    {
        if ($actorRole === 'driver') {
            return [
                'status' => 'cancelled',
                'redirect' => '/driver',
            ];
        }

        return [
            'order' => [
                'id' => $order->id,
                'status' => 'cancelled',
            ],
            'status' => 'cancelled',
        ];
    }

    public function test_client_cancels_own_order_from_every_active_status_and_receives_contract_payload(): void
    {
        foreach (OrderStatus::ACTIVE_VALUES as $status) {
            $client = User::factory()->client()->create();
            $driver = User::factory()->driver()->create();
            $order = Order::factory()->for($client, 'client')->for($driver, 'driver')->create([
                'status' => $status,
            ]);

            $this->actingAs($client)
                ->postEmptyJson("/client/orders/{$order->id}/cancel")
                ->assertOk()
                ->assertHeader('Content-Type', 'application/json')
                ->assertExactJson([
                    'order' => [
                        'id' => $order->id,
                        'status' => 'cancelled',
                    ],
                    'status' => 'cancelled',
                ]);

            $this->assertSame(OrderStatus::Cancelled, $order->fresh()->status);
            $this->assertSame($driver->id, $order->fresh()->driver_id);
        }
    }

    public function test_driver_cancels_assigned_order_from_every_active_status(): void
    {
        foreach (OrderStatus::ACTIVE_VALUES as $status) {
            $client = User::factory()->client()->create();
            $driver = User::factory()->driver()->create();
            $order = Order::factory()->for($client, 'client')->for($driver, 'driver')->create([
                'status' => $status,
            ]);

            $this->actingAs($driver)
                ->postEmptyJson("/driver/orders/{$order->id}/cancel")
                ->assertOk()
                ->assertHeader('Content-Type', 'application/json')
                ->assertExactJson([
                    'status' => 'cancelled',
                    'redirect' => '/driver',
                ]);

            $this->assertSame(OrderStatus::Cancelled, $order->fresh()->status);
        }
    }

    public function test_html_cancellation_redirects_to_the_actor_home_with_success_flash(): void
    {
        $client = User::factory()->client()->create();
        $clientDriver = User::factory()->driver()->create();
        $clientOrder = Order::factory()->accepted()->for($client, 'client')->for($clientDriver, 'driver')->create();

        $this->actingAs($client)
            ->post("/client/orders/{$clientOrder->id}/cancel")
            ->assertStatus(302)
            ->assertRedirect('/client')
            ->assertSessionHas('success', 'Order cancelled.');

        $this->assertSame(OrderStatus::Cancelled, $clientOrder->fresh()->status);

        $driver = User::factory()->driver()->create();
        $driverClient = User::factory()->client()->create();
        $driverOrder = Order::factory()->arrived()->for($driverClient, 'client')->for($driver, 'driver')->create();

        $this->actingAs($driver)
            ->post("/driver/orders/{$driverOrder->id}/cancel")
            ->assertStatus(302)
            ->assertRedirect('/driver')
            ->assertSessionHas('success', 'Order cancelled.');

        $this->assertSame(OrderStatus::Cancelled, $driverOrder->fresh()->status);
    }

    public function test_guests_receive_json_401_and_html_redirect_to_login(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();

        foreach (["/client/orders/{$order->id}/cancel", "/driver/orders/{$order->id}/cancel"] as $uri) {
            $this->postEmptyJson($uri)
                ->assertUnauthorized()
                ->assertHeader('Content-Type', 'application/json')
                ->assertJson(['message' => 'Unauthenticated.']);

            $this->post($uri, [], ['Accept' => 'application/json'])
                ->assertUnauthorized()
                ->assertJson(['message' => 'Unauthenticated.']);

            $this->post($uri)
                ->assertStatus(302)
                ->assertRedirect('/login');
        }

        $this->assertSame(OrderStatus::Accepted, $order->fresh()->status);
    }

    public function test_client_cannot_cancel_foreign_orders_and_driver_cannot_cancel_others(): void
    {
        $client = User::factory()->client()->create();
        $otherClient = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $otherDriver = User::factory()->driver()->create();
        $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();

        $this->actingAs($otherClient)
            ->postEmptyJson("/client/orders/{$order->id}/cancel")
            ->assertForbidden()
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonStructure(['message']);

        $this->actingAs($otherDriver)
            ->postEmptyJson("/driver/orders/{$order->id}/cancel")
            ->assertForbidden()
            ->assertJsonStructure(['message']);

        $unassigned = Order::factory()->newOrder()->for($otherClient, 'client')->create(['driver_id' => null]);

        $this->actingAs($driver)
            ->postEmptyJson("/driver/orders/{$unassigned->id}/cancel")
            ->assertForbidden()
            ->assertJsonStructure(['message']);

        $this->assertSame(OrderStatus::Accepted, $order->fresh()->status);
        $this->assertSame(OrderStatus::New, $unassigned->fresh()->status);
    }

    public function test_wrong_role_is_forbidden_for_both_endpoints(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();

        $this->actingAs($client)
            ->postEmptyJson("/driver/orders/{$order->id}/cancel")
            ->assertForbidden()
            ->assertJsonStructure(['message']);

        $this->actingAs($driver)
            ->postEmptyJson("/client/orders/{$order->id}/cancel")
            ->assertForbidden()
            ->assertJsonStructure(['message']);

        $this->assertSame(OrderStatus::Accepted, $order->fresh()->status);
    }

    public function test_missing_and_invalid_order_ids_return_json_404(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();

        foreach ([
            ['client', $client],
            ['driver', $driver],
        ] as [$role, $actor]) {
            foreach (['999999', 'not-a-number', '12abc', '0', '-5'] as $id) {
                $this->actingAs($actor)
                    ->postEmptyJson("/{$role}/orders/{$id}/cancel")
                    ->assertNotFound()
                    ->assertHeader('Content-Type', 'application/json');
            }
        }
    }

    public function test_malformed_ids_matching_numeric_prefix_of_existing_order_return_json_404(): void
    {
        foreach ([
            ['client', 'client', 'driver'],
            ['driver', 'driver', 'client'],
        ] as [$routeRole, $actorRole, $otherRole]) {
            $actor = User::factory()->{$actorRole}()->create();
            $other = User::factory()->{$otherRole}()->create();
            $client = $actorRole === 'client' ? $actor : $other;
            $driver = $actorRole === 'driver' ? $actor : $other;
            $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();

            foreach (["{$order->id}abc", "{$order->id}.0", "{$order->id}e0"] as $id) {
                $this->actingAs($actor)
                    ->postEmptyJson("/{$routeRole}/orders/{$id}/cancel")
                    ->assertNotFound()
                    ->assertHeader('Content-Type', 'application/json');
            }

            $this->assertSame(OrderStatus::Accepted, $order->fresh()->status);
        }
    }

    public function test_completed_and_already_cancelled_orders_return_json_409_for_both_roles(): void
    {
        foreach ([OrderStatus::Completed, OrderStatus::Cancelled] as $status) {
            foreach ([
                ['client', 'client', 'driver'],
                ['driver', 'driver', 'client'],
            ] as [$routeRole, $actorRole, $otherRole]) {
                $actor = User::factory()->{$actorRole}()->create();
                $other = User::factory()->{$otherRole}()->create();
                $client = $actorRole === 'client' ? $actor : $other;
                $driver = $actorRole === 'driver' ? $actor : $other;

                $order = Order::factory()->for($client, 'client')->for($driver, 'driver')->create([
                    'status' => $status,
                ]);

                $this->actingAs($actor)
                    ->postEmptyJson("/{$routeRole}/orders/{$order->id}/cancel")
                    ->assertStatus(409)
                    ->assertHeader('Content-Type', 'application/json')
                    ->assertJsonPath(
                        'message',
                        "Order status cannot transition from '{$status->value}' to 'cancelled'.",
                    );

                $this->assertSame($status, $order->fresh()->status);
            }
        }
    }

    public function test_second_cancel_request_returns_409_conflict(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();

        $this->actingAs($client)
            ->postEmptyJson("/client/orders/{$order->id}/cancel")
            ->assertOk();

        $this->actingAs($client)
            ->postEmptyJson("/client/orders/{$order->id}/cancel")
            ->assertStatus(409)
            ->assertJsonPath('message', "Order status cannot transition from 'cancelled' to 'cancelled'.");

        $this->actingAs($driver)
            ->postEmptyJson("/driver/orders/{$order->id}/cancel")
            ->assertStatus(409)
            ->assertJsonPath('message', "Order status cannot transition from 'cancelled' to 'cancelled'.");
    }

    public function test_malformed_json_payload_returns_422_for_both_roles_without_changing_state(): void
    {
        foreach ([
            ['/client/orders/%d/cancel', 'client', 'driver'],
            ['/driver/orders/%d/cancel', 'driver', 'client'],
        ] as [$pattern, $actorRole, $otherRole]) {
            $actor = User::factory()->{$actorRole}()->create();
            $other = User::factory()->{$otherRole}()->create();
            $client = $actorRole === 'client' ? $actor : $other;
            $driver = $actorRole === 'driver' ? $actor : $other;
            $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();
            $uri = sprintf($pattern, $order->id);

            foreach (['{invalid json', '[1, 2, 3]', '"string"', '123', 'true'] as $raw) {
                $this->actingAs($actor)
                    ->postRawJson($uri, $raw)
                    ->assertStatus(422)
                    ->assertHeader('Content-Type', 'application/json')
                    ->assertJsonStructure(['message', 'errors'])
                    ->assertJsonValidationErrors(['payload']);
            }

            $this->assertSame(OrderStatus::Accepted, $order->fresh()->status);
        }
    }

    public function test_malformed_json_payload_without_accept_header_returns_422_html(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();

        $this->actingAs($client)
            ->call('POST', "/client/orders/{$order->id}/cancel", [], [], [], [
                'CONTENT_TYPE' => 'application/json',
            ], '{invalid json')
            ->assertStatus(422);

        $this->assertSame(OrderStatus::Accepted, $order->fresh()->status);
    }

    public function test_json_cancellation_accepts_empty_payload_variants(): void
    {
        $client = User::factory()->client()->create();

        foreach (['', '{}', '[]'] as $raw) {
            $order = Order::factory()->newOrder()->for($client, 'client')->create(['driver_id' => null]);

            $this->actingAs($client)
                ->postRawJson("/client/orders/{$order->id}/cancel", $raw)
                ->assertOk();

            $this->assertSame(OrderStatus::Cancelled, $order->fresh()->status);
        }
    }

    public function test_csrf_token_is_required_and_accepted_for_json_cancellation(): void
    {
        $this->app['env'] = 'local';

        foreach ([
            ['/client/orders/%d/cancel', 'client', 'driver'],
            ['/driver/orders/%d/cancel', 'driver', 'client'],
        ] as [$pattern, $actorRole, $otherRole]) {
            $actor = User::factory()->{$actorRole}()->create();
            $other = User::factory()->{$otherRole}()->create();
            $client = $actorRole === 'client' ? $actor : $other;
            $driver = $actorRole === 'driver' ? $actor : $other;
            $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();
            $uri = sprintf($pattern, $order->id);
            $token = "cancel-csrf-token-{$actorRole}";

            $this->actingAs($actor)
                ->withSession(['_token' => $token])
                ->postEmptyJson($uri)
                ->assertStatus(419)
                ->assertHeader('Content-Type', 'application/json')
                ->assertJsonStructure(['message']);

            $this->actingAs($actor)
                ->withSession(['_token' => $token])
                ->postEmptyJson($uri, ['X-CSRF-TOKEN' => 'wrong-token'])
                ->assertStatus(419)
                ->assertHeader('Content-Type', 'application/json');

            $this->assertSame(OrderStatus::Accepted, $order->fresh()->status);

            $this->actingAs($actor)
                ->withSession(['_token' => $token])
                ->postEmptyJson($uri, ['X-CSRF-TOKEN' => $token])
                ->assertOk()
                ->assertExactJson($this->expectedSuccessPayload($actorRole, $order));

            $this->assertSame(OrderStatus::Cancelled, $order->fresh()->status);
        }
    }

    public function test_json_cancellation_accepts_xsrf_cookie_header_and_rejects_plain_meta_token(): void
    {
        $this->app['env'] = 'local';

        foreach ([
            ['/client/orders/%d/cancel', 'client', 'driver'],
            ['/driver/orders/%d/cancel', 'driver', 'client'],
        ] as [$pattern, $actorRole, $otherRole]) {
            $actor = User::factory()->{$actorRole}()->create();
            $other = User::factory()->{$otherRole}()->create();
            $client = $actorRole === 'client' ? $actor : $other;
            $driver = $actorRole === 'driver' ? $actor : $other;
            $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();
            $uri = sprintf($pattern, $order->id);
            $token = "cancel-xsrf-token-{$actorRole}";

            $pageResponse = $this->actingAs($actor)
                ->withSession(['_token' => $token])
                ->get('/');
            $xsrfCookie = $pageResponse->getCookie('XSRF-TOKEN', false);
            $this->assertNotNull($xsrfCookie);
            $encryptedXsrfToken = $xsrfCookie->getValue();

            $this->actingAs($actor)
                ->withSession(['_token' => $token])
                ->postEmptyJson($uri, ['X-XSRF-TOKEN' => $token])
                ->assertStatus(419)
                ->assertHeader('Content-Type', 'application/json');

            $this->assertSame(OrderStatus::Accepted, $order->fresh()->status);

            $this->actingAs($actor)
                ->withSession(['_token' => $token])
                ->postEmptyJson($uri, ['X-XSRF-TOKEN' => $encryptedXsrfToken])
                ->assertOk()
                ->assertExactJson($this->expectedSuccessPayload($actorRole, $order));

            $this->assertSame(OrderStatus::Cancelled, $order->fresh()->status);
        }
    }

    public function test_cancellation_releases_active_limit_and_allows_new_orders_and_driver_assignment(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $oldOrder = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();

        $this->actingAs($client)
            ->postJson('/api/orders', $this->validOrderPayload())
            ->assertStatus(409);

        $this->actingAs($client)
            ->postEmptyJson("/client/orders/{$oldOrder->id}/cancel")
            ->assertOk();

        $this->assertSame(0, Order::query()->activeForClient($client->id)->count());
        $this->assertSame(0, Order::query()->activeForDriver($driver->id)->count());

        $created = $this->actingAs($client)
            ->postJson('/api/orders', $this->validOrderPayload())
            ->assertCreated()
            ->assertJsonPath('status', 'new');

        $newOrder = Order::query()->findOrFail($created->json('id'));

        $this->actingAs($client)
            ->getJson('/api/orders/active')
            ->assertOk()
            ->assertJsonPath('order.id', $newOrder->id);

        $this->actingAs($driver)
            ->getJson('/api/orders/available')
            ->assertOk();
        $availableIds = collect($this->actingAs($driver)->getJson('/api/orders/available')->json())->pluck('id')->all();
        $this->assertContains($newOrder->id, $availableIds);

        $newOrder->update([
            'driver_id' => $driver->id,
            'status' => OrderStatus::Accepted,
        ]);

        $this->assertSame(OrderStatus::Accepted, $newOrder->fresh()->status);
        $this->assertSame($driver->id, $newOrder->fresh()->driver_id);
        $this->assertSame(1, Order::query()->activeForDriver($driver->id)->count());

        $this->actingAs($driver)
            ->postEmptyJson("/driver/orders/{$newOrder->id}/cancel")
            ->assertOk();

        $this->assertSame(OrderStatus::Cancelled, $newOrder->fresh()->status);
        $this->assertSame(0, Order::query()->activeForDriver($driver->id)->count());
    }

    public function test_database_active_order_slots_are_released_after_cancellation(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $oldOrder = Order::factory()->arrived()->for($client, 'client')->for($driver, 'driver')->create();

        $this->actingAs($driver)
            ->postEmptyJson("/driver/orders/{$oldOrder->id}/cancel")
            ->assertOk();

        $replacement = Order::factory()->newOrder()->for($client, 'client')->create([
            'driver_id' => $driver->id,
        ]);

        $this->assertSame($oldOrder->id, (int) DB::table('orders')->where('id', $oldOrder->id)->value('id'));
        $this->assertSame(OrderStatus::New, $replacement->fresh()->status);
        $this->assertSame(1, Order::query()->activeForDriver($driver->id)->count());
        $this->assertSame(1, Order::query()->activeForClient($client->id)->count());
    }
}
