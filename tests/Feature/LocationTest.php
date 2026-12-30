<?php

namespace Tests\Feature;

use App\Models\User;
use App\Models\UserLocation;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class LocationTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();

        parent::tearDown();
    }

    public function test_user_locations_table_has_expected_columns_foreign_key_and_unique_user(): void
    {
        $this->assertTrue(Schema::hasTable('user_locations'));

        foreach ([
            'user_id',
            'latitude',
            'longitude',
            'updated_at',
        ] as $column) {
            $this->assertTrue(Schema::hasColumn('user_locations', $column), "Missing column: {$column}");
        }

        $foreignKeys = collect(Schema::getForeignKeys('user_locations'));
        $this->assertTrue($foreignKeys->contains(
            fn (array $key) => $key['columns'] === ['user_id'] && $key['foreign_table'] === 'users'
        ));

        $indexes = collect(Schema::getIndexes('user_locations'));
        $this->assertTrue($indexes->contains(
            fn (array $index) => $index['columns'] === ['user_id'] && (bool) $index['unique']
        ));
    }

    public function test_location_model_belongs_to_user_and_has_factory(): void
    {
        $user = User::factory()->client()->create();
        $location = UserLocation::factory()->create([
            'user_id' => $user->id,
            'latitude' => 55.7558,
            'longitude' => 37.6173,
        ]);

        $this->assertInstanceOf(UserLocation::class, $user->fresh()->location);
        $this->assertTrue($location->user->is($user));
        $this->assertSame($user->id, $location->user_id);
        $this->assertSame(55.7558, $location->latitude);
        $this->assertSame(37.6173, $location->longitude);
        $this->assertNotNull($location->updated_at);
    }

    public function test_guest_json_requests_are_unauthorized(): void
    {
        $this->putJson('/api/location', [
            'latitude' => 55.7558,
            'longitude' => 37.6173,
        ])
            ->assertUnauthorized()
            ->assertJson(['message' => 'Unauthenticated.']);

        $this->put('/api/location', [
            'latitude' => 55.7558,
            'longitude' => 37.6173,
        ])
            ->assertUnauthorized()
            ->assertJson(['message' => 'Unauthenticated.']);

        $this->assertDatabaseCount('user_locations', 0);
    }

    public function test_authenticated_user_can_create_and_update_location_without_touching_other_users(): void
    {
        $user = User::factory()->client()->create();
        $otherUser = User::factory()->driver()->create();

        UserLocation::factory()->create([
            'user_id' => $otherUser->id,
            'latitude' => 10.5,
            'longitude' => 20.5,
        ]);

        Carbon::setTestNow('2026-01-01 10:00:00');

        $this->actingAs($user)
            ->putJson('/api/location', [
                'latitude' => 55.7558,
                'longitude' => 37.6173,
                'user_id' => $otherUser->id,
            ])
            ->assertOk()
            ->assertJson([
                'latitude' => 55.7558,
                'longitude' => 37.6173,
                'updated_at' => '2026-01-01T10:00:00.000000Z',
            ]);

        $this->assertDatabaseCount('user_locations', 2);
        $this->assertDatabaseHas('user_locations', [
            'user_id' => $user->id,
            'latitude' => 55.7558,
            'longitude' => 37.6173,
        ]);
        $this->assertDatabaseHas('user_locations', [
            'user_id' => $otherUser->id,
            'latitude' => 10.5,
            'longitude' => 20.5,
        ]);

        $created = DB::table('user_locations')->where('user_id', $user->id)->first();
        $this->assertSame('2026-01-01 10:00:00', $created->updated_at);

        Carbon::setTestNow('2026-01-01 10:05:00');

        $this->actingAs($user)
            ->putJson('/api/location', [
                'latitude' => 59.9343,
                'longitude' => 30.3351,
                'user_id' => $otherUser->id,
            ])
            ->assertOk()
            ->assertJson([
                'latitude' => 59.9343,
                'longitude' => 30.3351,
                'updated_at' => '2026-01-01T10:05:00.000000Z',
            ]);

        $this->assertDatabaseCount('user_locations', 2);
        $this->assertDatabaseHas('user_locations', [
            'user_id' => $user->id,
            'latitude' => 59.9343,
            'longitude' => 30.3351,
        ]);
        $this->assertDatabaseHas('user_locations', [
            'user_id' => $otherUser->id,
            'latitude' => 10.5,
            'longitude' => 20.5,
        ]);

        $updated = DB::table('user_locations')->where('user_id', $user->id)->first();
        $this->assertSame($created->id, $updated->id);
        $this->assertSame('2026-01-01 10:05:00', $updated->updated_at);
    }

    public function test_validation_accepts_range_boundaries(): void
    {
        $user = User::factory()->client()->create();

        foreach ([
            [-90, -180],
            [90, 180],
            [0, 0],
        ] as [$latitude, $longitude]) {
            $this->actingAs($user)
                ->putJson('/api/location', [
                    'latitude' => $latitude,
                    'longitude' => $longitude,
                ])
                ->assertOk()
                ->assertJson([
                    'latitude' => (float) $latitude,
                    'longitude' => (float) $longitude,
                ]);
        }

        $this->assertDatabaseCount('user_locations', 1);
    }

    public function test_invalid_payloads_are_rejected_with_json_422(): void
    {
        $user = User::factory()->client()->create();

        $invalidPayloads = [
            'missing fields' => [[], ['latitude', 'longitude']],
            'empty values' => [['latitude' => '', 'longitude' => ''], ['latitude', 'longitude']],
            'latitude too low' => [['latitude' => -90.0001, 'longitude' => 0], ['latitude']],
            'latitude too high' => [['latitude' => 90.0001, 'longitude' => 0], ['latitude']],
            'longitude too low' => [['latitude' => 0, 'longitude' => -180.0001], ['longitude']],
            'longitude too high' => [['latitude' => 0, 'longitude' => 180.0001], ['longitude']],
            'non numeric values' => [['latitude' => 'north', 'longitude' => ['east']], ['latitude', 'longitude']],
            'boolean values' => [['latitude' => true, 'longitude' => false], ['latitude', 'longitude']],
            'null values' => [['latitude' => null, 'longitude' => null], ['latitude', 'longitude']],
        ];

        foreach ($invalidPayloads as [$payload, $fields]) {
            $response = $this->actingAs($user)
                ->putJson('/api/location', $payload)
                ->assertStatus(422)
                ->assertJsonStructure(['message', 'errors']);

            foreach ($fields as $field) {
                $response->assertJsonValidationErrors($field);
            }
        }

        $this->assertDatabaseCount('user_locations', 0);
    }

    public function test_invalid_json_body_is_rejected_with_json_422(): void
    {
        $user = User::factory()->client()->create();

        $response = $this->actingAs($user)->call(
            'PUT',
            '/api/location',
            [],
            [],
            [],
            [
                'CONTENT_TYPE' => 'application/json',
                'HTTP_ACCEPT' => 'application/json',
            ],
            '{"latitude": 55.7558,',
        );

        $response->assertStatus(422)
            ->assertJsonStructure(['message', 'errors'])
            ->assertJsonValidationErrors(['latitude', 'longitude']);

        $this->assertDatabaseCount('user_locations', 0);
    }

    public function test_csrf_token_is_required_and_accepted_for_location_updates(): void
    {
        $this->app['env'] = 'local';

        $user = User::factory()->client()->create();
        $token = 'valid-location-csrf-token';
        $this->withSession(['_token' => $token]);

        $this->actingAs($user)
            ->withHeaders(['Accept' => 'application/json'])
            ->putJson('/api/location', [
                'latitude' => 55.7558,
                'longitude' => 37.6173,
            ])
            ->assertStatus(419)
            ->assertJsonStructure(['message']);

        $this->actingAs($user)
            ->withHeaders([
                'Accept' => 'application/json',
                'X-CSRF-TOKEN' => 'wrong-token',
            ])
            ->putJson('/api/location', [
                'latitude' => 55.7558,
                'longitude' => 37.6173,
            ])
            ->assertStatus(419)
            ->assertJsonStructure(['message']);

        $this->assertDatabaseCount('user_locations', 0);

        $this->actingAs($user)
            ->withHeaders([
                'Accept' => 'application/json',
                'X-CSRF-TOKEN' => $token,
            ])
            ->putJson('/api/location', [
                'latitude' => 55.7558,
                'longitude' => 37.6173,
            ])
            ->assertOk()
            ->assertJson([
                'latitude' => 55.7558,
                'longitude' => 37.6173,
            ]);

        $this->assertDatabaseHas('user_locations', [
            'user_id' => $user->id,
            'latitude' => 55.7558,
            'longitude' => 37.6173,
        ]);
    }

    public function test_authenticated_layouts_expose_csrf_meta_and_location_tracking_markers(): void
    {
        config()->set('services.yandex_maps.key', 'test-map-key');

        $client = User::factory()->client()->create();

        $this->actingAs($client)
            ->get('/client')
            ->assertOk()
            ->assertSee('<meta name="csrf-token" content="', false)
            ->assertSee('data-location-track', false)
            ->assertSee('data-location-error', false)
            ->assertSee('data-taxi-map', false);

        $driver = User::factory()->driver()->create();

        $this->actingAs($driver)
            ->get('/driver')
            ->assertOk()
            ->assertSee('<meta name="csrf-token" content="', false)
            ->assertSee('data-location-track', false)
            ->assertSee('data-location-error', false)
            ->assertSee('data-taxi-map', false);
    }
}
