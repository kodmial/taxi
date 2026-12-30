<?php

namespace Tests\Feature;

use App\Enums\OrderStatus;
use App\Models\Order;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class OrderArrivalTest extends TestCase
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

    public function test_assigned_driver_marks_accepted_order_as_arrived_with_json_contract(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();

        $this->actingAs($driver)
            ->postEmptyJson("/driver/orders/{$order->id}/arrive")
            ->assertOk()
            ->assertHeader('Content-Type', 'application/json')
            ->assertExactJson(['status' => 'arrived']);

        $this->assertSame(OrderStatus::Arrived, $order->fresh()->status);
        $this->assertSame($driver->id, $order->fresh()->driver_id);
        $this->assertSame($client->id, $order->fresh()->client_id);
        $this->assertSame(1, Order::query()->activeForDriver($driver->id)->count());
    }

    public function test_html_form_arrival_redirects_to_active_order_page(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();

        $this->actingAs($driver)
            ->post("/driver/orders/{$order->id}/arrive")
            ->assertStatus(302)
            ->assertRedirect('/driver/orders/active')
            ->assertSessionHas('success', 'Driver arrived.');

        $this->assertSame(OrderStatus::Arrived, $order->fresh()->status);
    }

    public function test_active_order_page_renders_arrival_action_only_for_accepted_orders(): void
    {
        $this->withoutVite();
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();

        $this->actingAs($driver)
            ->get('/driver/orders/active')
            ->assertOk()
            ->assertSee('data-order-arrive-form', false)
            ->assertSee('action="'.route('driver.orders.arrive', $order).'"', false)
            ->assertSee('name="csrf-token"', false)
            ->assertSee('name="_token"', false)
            ->assertSee('I have arrived');

        $this->assertSame('/driver/orders/'.$order->id.'/arrive', route('driver.orders.arrive', $order, false));

        $this->actingAs($driver)
            ->postEmptyJson("/driver/orders/{$order->id}/arrive")
            ->assertOk();

        $this->actingAs($driver)
            ->get('/driver/orders/active')
            ->assertOk()
            ->assertSee('data-order-status="arrived"', false)
            ->assertSee('arrived')
            ->assertDontSee('data-order-arrive-form', false)
            ->assertDontSee('I have arrived');
    }

    public function test_guests_receive_json_401_and_html_redirect_to_login_without_changes(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create();
        $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();
        $before = $this->orderRow($order);
        $uri = "/driver/orders/{$order->id}/arrive";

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
        $driver = User::factory()->driver()->create();
        $otherDriver = User::factory()->driver()->create();
        $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();
        $before = $this->orderRow($order);
        $uri = "/driver/orders/{$order->id}/arrive";

        foreach ([$client, $otherDriver] as $actor) {
            $this->actingAs($actor)
                ->postEmptyJson($uri)
                ->assertForbidden()
                ->assertHeader('Content-Type', 'application/json')
                ->assertJsonStructure(['message']);
        }

        $unassignedClient = User::factory()->client()->create();
        $unassigned = Order::factory()->newOrder()->for($unassignedClient, 'client')->create(['driver_id' => null]);
        $unassignedBefore = $this->orderRow($unassigned);

        $this->actingAs($otherDriver)
            ->postEmptyJson("/driver/orders/{$unassigned->id}/arrive")
            ->assertForbidden()
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonStructure(['message']);

        $this->assertSame($before, $this->orderRow($order));
        $this->assertSame($unassignedBefore, $this->orderRow($unassigned));
    }

    public function test_non_accepted_statuses_and_repeat_arrival_return_json_409_without_changes(): void
    {
        foreach ([
            OrderStatus::New,
            OrderStatus::Arrived,
            OrderStatus::InProgress,
            OrderStatus::Completed,
            OrderStatus::Cancelled,
        ] as $status) {
            $client = User::factory()->client()->create();
            $driver = User::factory()->driver()->create(['is_online' => true]);
            $order = Order::factory()->for($client, 'client')->for($driver, 'driver')->create([
                'status' => $status,
            ]);
            $before = $this->orderRow($order);

            $this->actingAs($driver)
                ->postEmptyJson("/driver/orders/{$order->id}/arrive")
                ->assertStatus(409)
                ->assertHeader('Content-Type', 'application/json')
                ->assertJsonPath(
                    'message',
                    "Order status cannot transition from '{$status->value}' to 'arrived'.",
                );

            $this->assertSame($before, $this->orderRow($order));
        }

        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();

        $this->actingAs($driver)
            ->postEmptyJson("/driver/orders/{$order->id}/arrive")
            ->assertOk();

        $afterFirst = $this->orderRow($order);

        $this->actingAs($driver)
            ->postEmptyJson("/driver/orders/{$order->id}/arrive")
            ->assertStatus(409)
            ->assertJsonPath('message', "Order status cannot transition from 'arrived' to 'arrived'.");

        $this->assertSame($afterFirst, $this->orderRow($order));
    }

    public function test_missing_and_invalid_order_ids_return_json_404(): void
    {
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $client = User::factory()->client()->create();
        $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();

        foreach (['999999', 'not-a-number', '12abc', '0', '-5', "{$order->id}abc", "{$order->id}.0", "{$order->id}e0"] as $id) {
            $this->actingAs($driver)
                ->postEmptyJson("/driver/orders/{$id}/arrive")
                ->assertNotFound()
                ->assertHeader('Content-Type', 'application/json');
        }

        $this->assertSame(OrderStatus::Accepted, $order->fresh()->status);
    }

    public function test_malformed_json_payload_returns_422_json_without_changing_state(): void
    {
        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();
        $before = $this->orderRow($order);
        $uri = "/driver/orders/{$order->id}/arrive";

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
            ->assertExactJson(['status' => 'arrived']);
    }

    public function test_json_arrival_accepts_empty_payload_variants(): void
    {
        foreach (['', '{}', '[]'] as $raw) {
            $client = User::factory()->client()->create();
            $driver = User::factory()->driver()->create(['is_online' => true]);
            $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();

            $this->actingAs($driver)
                ->postRawJson("/driver/orders/{$order->id}/arrive", $raw)
                ->assertOk()
                ->assertExactJson(['status' => 'arrived']);

            $this->assertSame(OrderStatus::Arrived, $order->fresh()->status);
        }
    }

    public function test_csrf_token_is_required_and_accepted_for_json_arrival(): void
    {
        $this->app['env'] = 'local';

        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();
        $before = $this->orderRow($order);
        $uri = "/driver/orders/{$order->id}/arrive";
        $token = 'arrival-csrf-token';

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
            ->assertExactJson(['status' => 'arrived']);

        $this->assertSame(OrderStatus::Arrived, $order->fresh()->status);
    }

    public function test_json_arrival_accepts_xsrf_cookie_header_and_rejects_plain_meta_token(): void
    {
        $this->app['env'] = 'local';

        $client = User::factory()->client()->create();
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $order = Order::factory()->accepted()->for($client, 'client')->for($driver, 'driver')->create();
        $uri = "/driver/orders/{$order->id}/arrive";
        $token = 'arrival-xsrf-token';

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

        $this->assertSame(OrderStatus::Accepted, $order->fresh()->status);

        $this->actingAs($driver)
            ->withSession(['_token' => $token])
            ->postEmptyJson($uri, ['X-XSRF-TOKEN' => $encryptedXsrfToken])
            ->assertOk()
            ->assertExactJson(['status' => 'arrived']);

        $this->assertSame(OrderStatus::Arrived, $order->fresh()->status);
    }
}
