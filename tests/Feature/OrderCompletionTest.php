<?php

namespace Tests\Feature;

use App\Enums\OrderStatus;
use App\Models\Order;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class OrderCompletionTest extends TestCase
{
    use RefreshDatabase;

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
     * @return array<string, mixed>
     */
    private function orderRow(Order $order): array
    {
        return (array) DB::table('orders')->where('id', $order->id)->first();
    }

    /**
     * @return array<string, mixed>
     */
    private function userRow(User $user): array
    {
        return (array) DB::table('users')->where('id', $user->id)->first();
    }

    public function test_assigned_driver_completes_in_progress_order_with_json_contract(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $order = Order::factory()->inProgress()->for($client, 'client')->for($driver, 'driver')->create();
        $availableOrder = Order::factory()->newOrder()->create(['driver_id' => null]);
        $driverBefore = $this->userRow($driver);

        $this->actingAs($driver)
            ->postEmptyJson("/driver/orders/{$order->id}/complete")
            ->assertOk()
            ->assertHeader('Content-Type', 'application/json')
            ->assertExactJson(['status' => 'completed', 'redirect' => '/driver']);

        $fresh = $order->fresh();
        $this->assertSame(OrderStatus::Completed, $fresh->status);
        $this->assertSame($driver->id, $fresh->driver_id);
        $this->assertSame($client->id, $fresh->client_id);
        $this->assertSame(0, Order::query()->activeForDriver($driver->id)->count());

        // The driver stays on the line and is free again.
        $driverAfter = $this->userRow($driver);
        $this->assertTrue((bool) $driverAfter['is_online']);
        $this->assertSame($driverBefore, $driverAfter);

        // Available orders are shown again for the still-online driver.
        $this->actingAs($driver)
            ->getJson('/api/orders/available')
            ->assertOk()
            ->assertJsonFragment(['id' => $availableOrder->id]);

        // The client no longer has an active order.
        $this->actingAs($client)
            ->getJson('/api/orders/active')
            ->assertOk()
            ->assertExactJson(['order' => null]);
    }

    public function test_offline_driver_keeps_is_online_flag_and_sees_no_available_orders(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => false]);
        $order = Order::factory()->inProgress()->for($client, 'client')->for($driver, 'driver')->create();
        Order::factory()->newOrder()->create(['driver_id' => null]);

        $this->actingAs($driver)
            ->postEmptyJson("/driver/orders/{$order->id}/complete")
            ->assertOk()
            ->assertExactJson(['status' => 'completed', 'redirect' => '/driver']);

        $this->assertFalse((bool) $driver->fresh()->is_online);

        $this->actingAs($driver)
            ->getJson('/api/orders/available')
            ->assertOk()
            ->assertExactJson([]);
    }

    public function test_html_form_completion_redirects_to_driver_home(): void
    {
        $this->withoutVite();
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $order = Order::factory()->inProgress()->for($client, 'client')->for($driver, 'driver')->create();

        $this->actingAs($driver)
            ->post("/driver/orders/{$order->id}/complete")
            ->assertStatus(302)
            ->assertRedirect('/driver')
            ->assertSessionHas('success', 'Trip completed.');

        $this->assertSame(OrderStatus::Completed, $order->fresh()->status);
        $this->assertTrue((bool) $driver->fresh()->is_online);

        // The driver home page renders because no active order remains.
        $this->actingAs($driver)
            ->get('/driver')
            ->assertOk()
            ->assertDontSee('data-driver-active-order-page', false);
    }

    public function test_active_order_page_renders_complete_action_only_for_in_progress_orders(): void
    {
        $this->withoutVite();
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $order = Order::factory()->arrived()->for($client, 'client')->for($driver, 'driver')->create();

        $this->actingAs($driver)
            ->get('/driver/orders/active')
            ->assertOk()
            ->assertDontSee('data-order-complete-form', false)
            ->assertDontSee('Complete trip');

        $this->actingAs($driver)
            ->postEmptyJson("/driver/orders/{$order->id}/start")
            ->assertOk();

        $this->actingAs($driver)
            ->get('/driver/orders/active')
            ->assertOk()
            ->assertSee('data-order-complete-form', false)
            ->assertSee('action="'.route('driver.orders.complete', $order).'"', false)
            ->assertSee('name="csrf-token"', false)
            ->assertSee('name="_token"', false)
            ->assertSee('data-order-complete-error', false)
            ->assertSee('Complete trip');

        $this->assertSame('/driver/orders/'.$order->id.'/complete', route('driver.orders.complete', $order, false));

        $this->actingAs($driver)
            ->postEmptyJson("/driver/orders/{$order->id}/complete")
            ->assertOk();

        // Without an active order the page redirects to the driver home.
        $this->actingAs($driver)
            ->get('/driver/orders/active')
            ->assertStatus(302)
            ->assertRedirect('/driver');
    }

    public function test_guests_receive_json_401_and_html_redirect_to_login_without_changes(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $order = Order::factory()->inProgress()->for($client, 'client')->for($driver, 'driver')->create();
        $before = $this->orderRow($order);
        $uri = "/driver/orders/{$order->id}/complete";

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

        $this->assertSame($before, $this->orderRow($order));
    }

    public function test_clients_foreign_and_unassigned_drivers_receive_json_403_without_changes(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $otherDriver = User::factory()->driver()->create(['is_online' => true]);
        $order = Order::factory()->inProgress()->for($client, 'client')->for($driver, 'driver')->create();
        $before = $this->orderRow($order);
        $uri = "/driver/orders/{$order->id}/complete";

        foreach ([$client, $otherDriver] as $actor) {
            $this->actingAs($actor)
                ->postEmptyJson($uri)
                ->assertForbidden()
                ->assertHeader('Content-Type', 'application/json')
                ->assertJsonStructure(['message']);
        }

        $unassignedClient = User::factory()->client()->create();
        $unassigned = Order::factory()->inProgress()->for($unassignedClient, 'client')->create(['driver_id' => null]);
        $unassignedBefore = $this->orderRow($unassigned);

        $this->actingAs($otherDriver)
            ->postEmptyJson("/driver/orders/{$unassigned->id}/complete")
            ->assertForbidden()
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonStructure(['message']);

        $this->assertSame($before, $this->orderRow($order));
        $this->assertSame($unassignedBefore, $this->orderRow($unassigned));
    }

    public function test_non_completed_statuses_and_repeat_completion_return_json_409_without_changes(): void
    {
        foreach ([
            OrderStatus::New,
            OrderStatus::Accepted,
            OrderStatus::Arrived,
            OrderStatus::Completed,
            OrderStatus::Cancelled,
        ] as $status) {
            $client = User::factory()->client()->create();
            $driver = User::factory()->driver()->create(['is_online' => true]);
            $order = Order::factory()->for($client, 'client')->for($driver, 'driver')->create([
                'status' => $status,
            ]);
            $before = $this->orderRow($order);
            $driverBefore = $this->userRow($driver);

            $this->actingAs($driver)
                ->postEmptyJson("/driver/orders/{$order->id}/complete")
                ->assertStatus(409)
                ->assertHeader('Content-Type', 'application/json')
                ->assertJsonPath(
                    'message',
                    "Order status cannot transition from '{$status->value}' to 'completed'.",
                );

            $this->assertSame($before, $this->orderRow($order));
            $this->assertSame($driverBefore, $this->userRow($driver));
        }

        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $order = Order::factory()->inProgress()->for($client, 'client')->for($driver, 'driver')->create();

        $this->actingAs($driver)
            ->postEmptyJson("/driver/orders/{$order->id}/complete")
            ->assertOk();

        $afterFirst = $this->orderRow($order);

        $this->actingAs($driver)
            ->postEmptyJson("/driver/orders/{$order->id}/complete")
            ->assertStatus(409)
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonPath('message', "Order status cannot transition from 'completed' to 'completed'.");

        $this->assertSame($afterFirst, $this->orderRow($order));
    }

    public function test_missing_and_invalid_order_ids_return_json_404(): void
    {
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $client = User::factory()->client()->create();
        $order = Order::factory()->inProgress()->for($client, 'client')->for($driver, 'driver')->create();

        foreach (['999999', 'not-a-number', '12abc', '0', '-5', "{$order->id}abc", "{$order->id}.0", "{$order->id}e0"] as $id) {
            $this->actingAs($driver)
                ->postEmptyJson("/driver/orders/{$id}/complete")
                ->assertNotFound()
                ->assertHeader('Content-Type', 'application/json');
        }

        $this->assertSame(OrderStatus::InProgress, $order->fresh()->status);
    }

    public function test_malformed_json_payload_returns_422_json_without_changing_state(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $order = Order::factory()->inProgress()->for($client, 'client')->for($driver, 'driver')->create();
        $before = $this->orderRow($order);
        $uri = "/driver/orders/{$order->id}/complete";

        foreach (['{invalid json', '[1, 2, 3]', '"string"', '123', 'true', 'null'] as $raw) {
            $this->actingAs($driver)
                ->postRawJson($uri, $raw)
                ->assertStatus(422)
                ->assertHeader('Content-Type', 'application/json')
                ->assertJsonStructure(['message', 'errors'])
                ->assertJsonValidationErrors(['payload']);
        }

        $this->actingAs($driver)
            ->call('POST', $uri, [], [], [], [
                'CONTENT_TYPE' => 'application/json',
            ], '{invalid json')
            ->assertStatus(422);

        $this->assertSame($before, $this->orderRow($order));

        $this->actingAs($driver)
            ->postEmptyJson($uri)
            ->assertOk()
            ->assertExactJson(['status' => 'completed', 'redirect' => '/driver']);
    }

    public function test_json_completion_accepts_empty_payload_variants(): void
    {
        foreach (['', '{}', '[]'] as $raw) {
            $client = User::factory()->client()->create();
            $driver = User::factory()->driver()->create(['is_online' => true]);
            $order = Order::factory()->inProgress()->for($client, 'client')->for($driver, 'driver')->create();

            $this->actingAs($driver)
                ->postRawJson("/driver/orders/{$order->id}/complete", $raw)
                ->assertOk()
                ->assertExactJson(['status' => 'completed', 'redirect' => '/driver']);

            $this->assertSame(OrderStatus::Completed, $order->fresh()->status);
        }
    }

    public function test_csrf_token_is_required_and_accepted_for_json_completion(): void
    {
        $this->app['env'] = 'local';

        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $order = Order::factory()->inProgress()->for($client, 'client')->for($driver, 'driver')->create();
        $before = $this->orderRow($order);
        $uri = "/driver/orders/{$order->id}/complete";
        $token = 'complete-csrf-token';

        $this->actingAs($driver)
            ->withSession(['_token' => $token])
            ->postEmptyJson($uri)
            ->assertStatus(419)
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonStructure(['message']);

        $this->actingAs($driver)
            ->withSession(['_token' => $token])
            ->postEmptyJson($uri, ['X-CSRF-TOKEN' => 'wrong-token'])
            ->assertStatus(419)
            ->assertHeader('Content-Type', 'application/json');

        $this->assertSame($before, $this->orderRow($order));

        $this->actingAs($driver)
            ->withSession(['_token' => $token])
            ->postEmptyJson($uri, ['X-CSRF-TOKEN' => $token])
            ->assertOk()
            ->assertExactJson(['status' => 'completed', 'redirect' => '/driver']);

        $this->assertSame(OrderStatus::Completed, $order->fresh()->status);
    }

    public function test_json_completion_accepts_xsrf_cookie_header_and_rejects_plain_meta_token(): void
    {
        $this->app['env'] = 'local';

        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $order = Order::factory()->inProgress()->for($client, 'client')->for($driver, 'driver')->create();
        $uri = "/driver/orders/{$order->id}/complete";
        $token = 'complete-xsrf-token';

        $pageResponse = $this->actingAs($driver)
            ->withSession(['_token' => $token])
            ->get('/');
        $xsrfCookie = $pageResponse->getCookie('XSRF-TOKEN', false);
        $this->assertNotNull($xsrfCookie);
        $encryptedXsrfToken = $xsrfCookie->getValue();

        $this->actingAs($driver)
            ->withSession(['_token' => $token])
            ->postEmptyJson($uri, ['X-XSRF-TOKEN' => $token])
            ->assertStatus(419)
            ->assertHeader('Content-Type', 'application/json');

        $this->assertSame(OrderStatus::InProgress, $order->fresh()->status);

        $this->actingAs($driver)
            ->withSession(['_token' => $token])
            ->postEmptyJson($uri, ['X-XSRF-TOKEN' => $encryptedXsrfToken])
            ->assertOk()
            ->assertExactJson(['status' => 'completed', 'redirect' => '/driver']);

        $this->assertSame(OrderStatus::Completed, $order->fresh()->status);
    }
}
