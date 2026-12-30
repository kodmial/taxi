<?php

namespace Tests\Feature;

use App\Exceptions\IncompleteDriverProfileException;
use App\Models\DriverProfile;
use App\Models\Order;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class DriverOnlineTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();
    }

    /**
     * Send an empty JSON object body, which is the valid "no payload" contract.
     */
    private function postEmptyJson(string $uri): TestResponse
    {
        return $this->call('POST', $uri, [], [], [], $this->transformHeadersToServerVars([
            'Accept' => 'application/json',
            'Content-Type' => 'application/json',
        ]), '{}');
    }

    public function test_users_table_has_boolean_is_online_column_with_false_default(): void
    {
        $this->assertTrue(Schema::hasColumn('users', 'is_online'));

        $columns = collect(Schema::getColumns('users'))->keyBy('name');
        $this->assertContains(strtolower($columns['is_online']['type']), ['tinyint(1)', 'boolean', 'bool']);
        $this->assertSame(0, (int) $columns['is_online']['default']);

        $id = DB::table('users')->insertGetId([
            'name' => 'Default Driver',
            'email' => 'default@example.com',
            'password' => 'hashed-password',
            'role' => User::ROLE_DRIVER,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->assertSame(0, (int) DB::table('users')->where('id', $id)->value('is_online'));

        $user = new User;
        $this->assertFalse($user->is_online);
        $this->assertSame('boolean', $user->getCasts()['is_online']);
    }

    public function test_driver_can_go_online_and_offline_with_json_contract(): void
    {
        $driver = User::factory()->driver()->withVehicleProfile()->create(['is_online' => false]);

        $this->actingAs($driver)
            ->postEmptyJson('/driver/online')
            ->assertOk()
            ->assertExactJson(['is_online' => true]);

        $this->assertTrue($driver->fresh()->is_online);

        $this->actingAs($driver)
            ->postEmptyJson('/driver/offline')
            ->assertOk()
            ->assertExactJson(['is_online' => false]);

        $this->assertFalse($driver->fresh()->is_online);
    }

    public function test_driver_can_go_online_and_offline_with_html_form_redirects(): void
    {
        $driver = User::factory()->driver()->withVehicleProfile()->create(['is_online' => false]);

        $this->actingAs($driver)
            ->post('/driver/online')
            ->assertStatus(302)
            ->assertRedirect('/driver');
        $this->assertTrue($driver->fresh()->is_online);

        $this->actingAs($driver)
            ->post('/driver/offline')
            ->assertStatus(302)
            ->assertRedirect('/driver');
        $this->assertFalse($driver->fresh()->is_online);
    }

    public function test_repeated_online_and_offline_calls_are_idempotent(): void
    {
        $driver = User::factory()->driver()->withVehicleProfile()->create(['is_online' => false]);

        $this->actingAs($driver)
            ->postEmptyJson('/driver/offline')
            ->assertOk()
            ->assertExactJson(['is_online' => false]);

        $this->actingAs($driver)
            ->postEmptyJson('/driver/online')
            ->assertOk()
            ->assertExactJson(['is_online' => true]);

        $this->actingAs($driver)
            ->postEmptyJson('/driver/online')
            ->assertOk()
            ->assertExactJson(['is_online' => true]);

        $this->actingAs($driver)
            ->postEmptyJson('/driver/offline')
            ->assertOk()
            ->assertExactJson(['is_online' => false]);

        $this->actingAs($driver)
            ->postEmptyJson('/driver/offline')
            ->assertOk()
            ->assertExactJson(['is_online' => false]);

        $this->assertFalse($driver->fresh()->is_online);
    }

    public function test_driver_online_actions_ignore_payload_fields_and_only_change_own_state(): void
    {
        $driver = User::factory()->driver()->withVehicleProfile()->create(['is_online' => false]);
        $otherDriver = User::factory()->driver()->create(['is_online' => true]);

        $this->actingAs($driver)
            ->postJson('/driver/online', [
                'is_online' => false,
                'user_id' => $otherDriver->id,
            ])
            ->assertOk()
            ->assertExactJson(['is_online' => true]);

        $this->assertTrue($driver->fresh()->is_online);
        $this->assertTrue($otherDriver->fresh()->is_online);

        $this->actingAs($driver)
            ->post('/driver/offline', [
                'is_online' => true,
                'user_id' => $otherDriver->id,
            ])
            ->assertStatus(302)
            ->assertRedirect('/driver');

        $this->assertFalse($driver->fresh()->is_online);
        $this->assertTrue($otherDriver->fresh()->is_online);
    }

    public function test_empty_json_bodies_are_accepted(): void
    {
        $driver = User::factory()->driver()->withVehicleProfile()->create();

        $this->actingAs($driver)
            ->postEmptyJson('/driver/online')
            ->assertOk()
            ->assertExactJson(['is_online' => true]);

        $this->actingAs($driver)
            ->call('POST', '/driver/offline', [], [], [], [
                'HTTP_ACCEPT' => 'application/json',
                'CONTENT_TYPE' => 'application/json',
            ], '{}')
            ->assertOk()
            ->assertExactJson(['is_online' => false]);
    }

    public function test_online_without_vehicle_profile_returns_409_json_and_keeps_state(): void
    {
        $driver = User::factory()->driver()->create(['is_online' => false]);
        $this->assertNull($driver->driverProfile);

        $this->actingAs($driver)
            ->postEmptyJson('/driver/online')
            ->assertStatus(409)
            ->assertHeader('Content-Type', 'application/json')
            ->assertJsonStructure(['message', 'code'])
            ->assertJsonPath('code', IncompleteDriverProfileException::CODE)
            ->assertJsonPath('message', IncompleteDriverProfileException::forOnline()->getMessage());

        $this->assertFalse($driver->fresh()->is_online);
    }

    public function test_online_with_incomplete_vehicle_profile_returns_409_and_keeps_state(): void
    {
        $incompleteProfiles = [
            'empty string' => ['car_model' => '', 'car_color' => 'Red', 'car_number' => 'A001AA'],
            'whitespace only' => ['car_model' => 'Lada', 'car_color' => '   ', 'car_number' => 'A001AA'],
            'blank number' => ['car_model' => 'Lada', 'car_color' => 'Red', 'car_number' => "\t "],
            'spaces everywhere' => ['car_model' => '  ', 'car_color' => ' ', 'car_number' => "\t"],
        ];

        foreach ($incompleteProfiles as $attributes) {
            $driver = User::factory()->driver()->create(['is_online' => false]);
            DriverProfile::factory()->create(['user_id' => $driver->id] + $attributes);

            $this->assertFalse($driver->fresh()->hasCompleteDriverProfile());

            $this->actingAs($driver)
                ->postEmptyJson('/driver/online')
                ->assertStatus(409)
                ->assertJsonPath('code', IncompleteDriverProfileException::CODE)
                ->assertJsonPath('message', IncompleteDriverProfileException::forOnline()->getMessage());

            $this->assertFalse($driver->fresh()->is_online);
        }
    }

    public function test_online_with_complete_vehicle_profile_succeeds(): void
    {
        $driver = User::factory()->driver()->withVehicleProfile()->create(['is_online' => false]);

        $this->assertTrue($driver->fresh()->hasCompleteDriverProfile());

        $this->actingAs($driver)
            ->postEmptyJson('/driver/online')
            ->assertOk()
            ->assertExactJson(['is_online' => true]);

        $this->assertTrue($driver->fresh()->is_online);
    }

    public function test_offline_works_without_vehicle_profile(): void
    {
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $this->assertNull($driver->driverProfile);

        $this->actingAs($driver)
            ->postEmptyJson('/driver/offline')
            ->assertOk()
            ->assertExactJson(['is_online' => false]);

        $this->assertFalse($driver->fresh()->is_online);

        $this->actingAs($driver)
            ->post('/driver/offline')
            ->assertStatus(302)
            ->assertRedirect('/driver');

        $this->assertFalse($driver->fresh()->is_online);

        $incomplete = User::factory()->driver()->create(['is_online' => true]);
        DriverProfile::factory()->create([
            'user_id' => $incomplete->id,
            'car_model' => 'Lada',
            'car_color' => '   ',
            'car_number' => 'A001AA',
        ]);

        $this->actingAs($incomplete)
            ->postEmptyJson('/driver/offline')
            ->assertOk()
            ->assertExactJson(['is_online' => false]);

        $this->assertFalse($incomplete->fresh()->is_online);
    }

    public function test_html_online_without_vehicle_profile_returns_409_with_clear_message(): void
    {
        $driver = User::factory()->driver()->create(['is_online' => false]);

        $response = $this->actingAs($driver)->post('/driver/online');

        $response->assertStatus(409);
        $this->assertStringContainsString(
            IncompleteDriverProfileException::forOnline()->getMessage(),
            (string) $response->getContent(),
        );
        $this->assertFalse($driver->fresh()->is_online);
    }

    public function test_repeated_online_is_idempotent_with_profile_and_conflicts_without_it(): void
    {
        $withProfile = User::factory()->driver()->withVehicleProfile()->create(['is_online' => false]);

        $this->actingAs($withProfile)
            ->postEmptyJson('/driver/online')
            ->assertOk()
            ->assertExactJson(['is_online' => true]);

        $this->actingAs($withProfile)
            ->postEmptyJson('/driver/online')
            ->assertOk()
            ->assertExactJson(['is_online' => true]);

        $this->assertTrue($withProfile->fresh()->is_online);

        $withoutProfile = User::factory()->driver()->create(['is_online' => true]);

        $this->actingAs($withoutProfile)
            ->postEmptyJson('/driver/online')
            ->assertStatus(409)
            ->assertJsonPath('code', IncompleteDriverProfileException::CODE);

        $this->assertTrue($withoutProfile->fresh()->is_online);
    }

    public function test_guests_are_redirected_or_unauthorized_without_changing_state(): void
    {
        $driver = User::factory()->driver()->create(['is_online' => false]);

        $this->post('/driver/online')
            ->assertStatus(302)
            ->assertRedirect('/login');
        $this->post('/driver/offline')
            ->assertStatus(302)
            ->assertRedirect('/login');

        $this->postEmptyJson('/driver/online')
            ->assertStatus(401)
            ->assertJson(['message' => 'Unauthenticated.']);
        $this->postEmptyJson('/driver/offline')
            ->assertStatus(401)
            ->assertJson(['message' => 'Unauthenticated.']);

        $this->assertFalse($driver->fresh()->is_online);
    }

    public function test_clients_cannot_use_driver_online_actions(): void
    {
        $client = User::factory()->client()->create(['is_online' => false]);

        $this->actingAs($client)
            ->postEmptyJson('/driver/online')
            ->assertForbidden()
            ->assertJsonStructure(['message']);
        $this->actingAs($client)
            ->postEmptyJson('/driver/offline')
            ->assertForbidden()
            ->assertJsonStructure(['message']);
        $this->actingAs($client)
            ->post('/driver/online')
            ->assertForbidden();
        $this->actingAs($client)
            ->post('/driver/offline')
            ->assertForbidden();

        $this->assertFalse($client->fresh()->is_online);
    }

    public function test_csrf_protection_rejects_missing_tokens_and_accepts_valid_tokens(): void
    {
        $this->app['env'] = 'local';

        $driver = User::factory()->driver()->withVehicleProfile()->create(['is_online' => false]);

        $this->actingAs($driver)
            ->postEmptyJson('/driver/online')
            ->assertStatus(419);
        $this->assertFalse($driver->fresh()->is_online);

        $this->actingAs($driver)
            ->post('/driver/online')
            ->assertStatus(419);
        $this->assertFalse($driver->fresh()->is_online);

        $this->actingAs($driver)
            ->withSession(['_token' => 'json-csrf-token'])
            ->withHeader('X-CSRF-TOKEN', 'json-csrf-token')
            ->postEmptyJson('/driver/online')
            ->assertOk()
            ->assertExactJson(['is_online' => true]);

        $this->actingAs($driver)
            ->withSession(['_token' => 'form-csrf-token'])
            ->post('/driver/offline', ['_token' => 'form-csrf-token'])
            ->assertStatus(302)
            ->assertRedirect('/driver');

        $this->assertFalse($driver->fresh()->is_online);
    }

    public function test_invalid_json_payload_is_rejected_with_422_and_keeps_state(): void
    {
        $driver = User::factory()->driver()->create(['is_online' => false]);

        $this->actingAs($driver)
            ->call('POST', '/driver/online', [], [], [], [
                'HTTP_ACCEPT' => 'application/json',
                'CONTENT_TYPE' => 'application/json',
            ], '{invalid json')
            ->assertStatus(422)
            ->assertJsonValidationErrors('payload');

        $this->actingAs($driver)
            ->call('POST', '/driver/online', [], [], [], [
                'HTTP_ACCEPT' => 'application/json',
                'CONTENT_TYPE' => 'application/json',
            ], '[1, 2, 3]')
            ->assertStatus(422)
            ->assertJsonValidationErrors('payload');

        $this->actingAs($driver)
            ->call('POST', '/driver/online', [], [], [], [
                'HTTP_ACCEPT' => 'application/json',
                'CONTENT_TYPE' => 'application/json',
            ], '[]')
            ->assertStatus(422)
            ->assertJsonValidationErrors('payload');

        $this->actingAs($driver)
            ->call('POST', '/driver/online', [], [], [], [
                'CONTENT_TYPE' => 'application/json',
            ], '{invalid json')
            ->assertStatus(422);

        $this->assertFalse($driver->fresh()->is_online);
    }

    public function test_active_order_conflict_returns_409_and_keeps_state(): void
    {
        $driver = User::factory()->driver()->withVehicleProfile()->create(['is_online' => false]);
        $client = User::factory()->client()->create();

        Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create();

        $this->actingAs($driver)
            ->postEmptyJson('/driver/online')
            ->assertStatus(409)
            ->assertJson(['message' => 'Driver cannot change online status while an order is active.']);

        $this->actingAs($driver)
            ->post('/driver/online')
            ->assertStatus(409);

        $this->assertFalse($driver->fresh()->is_online);

        $driver->forceFill(['is_online' => true])->save();

        $this->actingAs($driver)
            ->postEmptyJson('/driver/offline')
            ->assertStatus(409)
            ->assertJson(['message' => 'Driver cannot change online status while an order is active.']);

        $this->actingAs($driver)
            ->post('/driver/offline')
            ->assertStatus(409);

        $this->assertTrue($driver->fresh()->is_online);
    }

    public function test_repeated_state_requests_are_idempotent_even_with_active_order(): void
    {
        $driver = User::factory()->driver()->withVehicleProfile()->create(['is_online' => false]);
        $client = User::factory()->client()->create();

        Order::factory()
            ->accepted()
            ->for($client, 'client')
            ->for($driver, 'driver')
            ->create();

        $this->actingAs($driver)
            ->postEmptyJson('/driver/offline')
            ->assertOk()
            ->assertExactJson(['is_online' => false]);

        $driver->forceFill(['is_online' => true])->save();

        $this->actingAs($driver)
            ->postEmptyJson('/driver/online')
            ->assertOk()
            ->assertExactJson(['is_online' => true]);

        $this->actingAs($driver)
            ->post('/driver/online')
            ->assertStatus(302)
            ->assertRedirect('/driver');

        $this->assertTrue($driver->fresh()->is_online);
    }

    public function test_completed_or_cancelled_orders_do_not_block_online_state_changes(): void
    {
        $driver = User::factory()->driver()->create(['is_online' => true]);
        $client = User::factory()->client()->create();

        foreach (['completed', 'cancelled'] as $state) {
            Order::factory()
                ->{$state}()
                ->for($client, 'client')
                ->for($driver, 'driver')
                ->create();
        }

        $this->actingAs($driver)
            ->postEmptyJson('/driver/offline')
            ->assertOk()
            ->assertExactJson(['is_online' => false]);

        $this->assertFalse($driver->fresh()->is_online);
    }

    public function test_driver_home_exposes_csrf_meta_and_online_forms(): void
    {
        $driver = User::factory()->driver()->create(['is_online' => true]);

        $response = $this->actingAs($driver)->get('/driver');

        $response->assertOk()
            ->assertSee('<meta name="csrf-token" content="', false)
            ->assertSee('action="'.route('driver.online').'"', false)
            ->assertSee('action="'.route('driver.offline').'"', false)
            ->assertSee('name="_token"', false)
            ->assertSee('data-driver-online-state="online"', false)
            ->assertSee('Go offline')
            ->assertSee('Go online');
    }
}
