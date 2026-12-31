<?php

namespace Tests\Feature\Driver;

use App\Models\DriverProfile;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class DriverProfileTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();
    }

    public function test_driver_profiles_table_has_expected_columns_foreign_key_and_unique_user(): void
    {
        $this->assertTrue(Schema::hasTable('driver_profiles'));

        foreach ([
            'id',
            'user_id',
            'car_model',
            'car_color',
            'car_number',
            'created_at',
            'updated_at',
        ] as $column) {
            $this->assertTrue(Schema::hasColumn('driver_profiles', $column), "Missing column: {$column}");
        }

        $foreignKeys = collect(Schema::getForeignKeys('driver_profiles'));
        $this->assertTrue($foreignKeys->contains(
            fn (array $key) => $key['columns'] === ['user_id'] && $key['foreign_table'] === 'users'
        ));

        $indexes = collect(Schema::getIndexes('driver_profiles'));
        $this->assertTrue($indexes->contains(
            fn (array $index) => $index['columns'] === ['user_id'] && (bool) $index['unique']
        ));
    }

    public function test_driver_profile_model_has_user_relationship_and_factory(): void
    {
        $driver = User::factory()->driver()->create();
        $profile = DriverProfile::factory()->create(['user_id' => $driver->id]);

        $this->assertInstanceOf(DriverProfile::class, $driver->fresh()->driverProfile);
        $this->assertTrue($profile->user->is($driver));
        $this->assertSame($driver->id, $profile->user_id);
    }

    public function test_guest_html_requests_for_profile_are_redirected_to_login(): void
    {
        foreach ([
            ['GET', '/driver/profile'],
            ['POST', '/driver/profile'],
            ['PUT', '/driver/profile'],
        ] as [$method, $url]) {
            $this->call($method, $url)
                ->assertStatus(302)
                ->assertRedirect('/login');
        }
    }

    public function test_guest_json_requests_for_profile_are_unauthorized(): void
    {
        $this->getJson('/driver/profile')
            ->assertUnauthorized()
            ->assertJson(['message' => 'Unauthenticated.']);

        $this->postJson('/driver/profile', $this->validPayload())
            ->assertUnauthorized()
            ->assertJson(['message' => 'Unauthenticated.']);

        $this->putJson('/driver/profile', $this->validPayload())
            ->assertUnauthorized()
            ->assertJson(['message' => 'Unauthenticated.']);
    }

    public function test_client_is_forbidden_from_profile_routes(): void
    {
        $client = User::factory()->client()->create();

        $this->actingAs($client)
            ->get('/driver/profile')
            ->assertForbidden();

        $this->actingAs($client)
            ->getJson('/driver/profile')
            ->assertForbidden();

        $this->actingAs($client)
            ->postJson('/driver/profile', $this->validPayload())
            ->assertForbidden();

        $this->actingAs($client)
            ->putJson('/driver/profile', $this->validPayload())
            ->assertForbidden();

        $this->assertDatabaseCount('driver_profiles', 0);
    }

    public function test_driver_sees_empty_profile_page_with_csrf_form_and_driver_home_links_to_it(): void
    {
        $driver = User::factory()->driver()->create();

        $this->actingAs($driver)
            ->get('/driver')
            ->assertOk()
            ->assertSee('/driver/profile', false);

        $this->actingAs($driver)
            ->get('/driver/profile')
            ->assertOk()
            ->assertSee('name="csrf-token"', false)
            ->assertSee('name="_token"', false)
            ->assertSee('name="car_model"', false)
            ->assertSee('name="car_color"', false)
            ->assertSee('name="car_number"', false)
            ->assertSee('action="'.route('driver.profile.store').'"', false)
            ->assertSee('value="POST"', false);
    }

    public function test_driver_sees_existing_profile_prefilled_for_update(): void
    {
        $driver = User::factory()->driver()->create();
        DriverProfile::factory()->create([
            'user_id' => $driver->id,
            'car_model' => 'Toyota Camry',
            'car_color' => 'White',
            'car_number' => 'A123BC',
        ]);

        $this->actingAs($driver)
            ->get('/driver/profile')
            ->assertOk()
            ->assertSee('value="Toyota Camry"', false)
            ->assertSee('value="White"', false)
            ->assertSee('value="A123BC"', false)
            ->assertSee('value="PUT"', false)
            ->assertSee('Update profile');
    }

    public function test_get_profile_json_returns_null_when_missing_and_data_when_present(): void
    {
        $driver = User::factory()->driver()->create();

        $this->actingAs($driver)
            ->getJson('/driver/profile')
            ->assertOk()
            ->assertExactJson(['profile' => null]);

        DriverProfile::factory()->create([
            'user_id' => $driver->id,
            'car_model' => 'Kia Rio',
            'car_color' => 'Blue',
            'car_number' => 'B456CD',
        ]);

        $this->actingAs($driver)
            ->get('/driver/profile', ['Accept' => 'application/json'])
            ->assertOk()
            ->assertExactJson([
                'profile' => [
                    'car_model' => 'Kia Rio',
                    'car_color' => 'Blue',
                    'car_number' => 'B456CD',
                ],
            ]);
    }

    public function test_driver_creates_profile_via_json_with_trimmed_values(): void
    {
        $driver = User::factory()->driver()->create();

        $this->actingAs($driver)
            ->postJson('/driver/profile', [
                'car_model' => '  Toyota Camry  ',
                'car_color' => '  White ',
                'car_number' => ' A123BC ',
            ])
            ->assertOk()
            ->assertExactJson([
                'profile' => [
                    'car_model' => 'Toyota Camry',
                    'car_color' => 'White',
                    'car_number' => 'A123BC',
                ],
            ]);

        $this->assertDatabaseHas('driver_profiles', [
            'user_id' => $driver->id,
            'car_model' => 'Toyota Camry',
            'car_color' => 'White',
            'car_number' => 'A123BC',
        ]);
    }

    public function test_driver_creates_profile_via_html_form_and_redirects_to_driver_home(): void
    {
        $driver = User::factory()->driver()->create();

        $this->actingAs($driver)
            ->post('/driver/profile', $this->validPayload())
            ->assertStatus(302)
            ->assertRedirect('/driver');

        $this->assertDatabaseHas('driver_profiles', [
            'user_id' => $driver->id,
            'car_model' => 'Toyota Camry',
            'car_color' => 'White',
            'car_number' => 'A123BC',
        ]);
    }

    public function test_driver_updates_profile_via_json_and_html(): void
    {
        $driver = User::factory()->driver()->create();
        $profile = DriverProfile::factory()->create([
            'user_id' => $driver->id,
            'car_model' => 'Old Model',
            'car_color' => 'Black',
            'car_number' => 'OLD001',
        ]);

        $this->actingAs($driver)
            ->putJson('/driver/profile', [
                'car_model' => 'New Model',
                'car_color' => 'Red',
                'car_number' => 'NEW002',
            ])
            ->assertOk()
            ->assertExactJson([
                'profile' => [
                    'car_model' => 'New Model',
                    'car_color' => 'Red',
                    'car_number' => 'NEW002',
                ],
            ]);

        $this->assertDatabaseHas('driver_profiles', [
            'id' => $profile->id,
            'car_model' => 'New Model',
            'car_color' => 'Red',
            'car_number' => 'NEW002',
        ]);

        $this->actingAs($driver)
            ->post('/driver/profile', [
                '_method' => 'PUT',
                'car_model' => 'HTML Model',
                'car_color' => 'Green',
                'car_number' => 'HTML03',
            ])
            ->assertStatus(302)
            ->assertRedirect('/driver');

        $this->assertDatabaseHas('driver_profiles', [
            'id' => $profile->id,
            'car_model' => 'HTML Model',
            'car_color' => 'Green',
            'car_number' => 'HTML03',
        ]);
    }

    public function test_profile_payload_validation_rejects_invalid_values_with_json_422(): void
    {
        $driver = User::factory()->driver()->create();
        $invalidPayloads = [
            'missing fields' => [[], ['car_model', 'car_color', 'car_number']],
            'empty values' => [['car_model' => '', 'car_color' => '', 'car_number' => ''], ['car_model', 'car_color', 'car_number']],
            'whitespace values' => [['car_model' => '   ', 'car_color' => "\t", 'car_number' => "\n "], ['car_model', 'car_color', 'car_number']],
            'wrong types' => [['car_model' => 123, 'car_color' => ['x'], 'car_number' => true], ['car_model', 'car_color', 'car_number']],
            'too long values' => [
                [
                    'car_model' => str_repeat('m', 51),
                    'car_color' => str_repeat('c', 31),
                    'car_number' => str_repeat('n', 21),
                ],
                ['car_model', 'car_color', 'car_number'],
            ],
        ];

        foreach ($invalidPayloads as [$payload, $fields]) {
            $response = $this->actingAs($driver)
                ->postJson('/driver/profile', $payload)
                ->assertStatus(422)
                ->assertJsonStructure(['message', 'errors']);

            foreach ($fields as $field) {
                $response->assertJsonValidationErrors($field);
            }
        }

        $this->assertDatabaseCount('driver_profiles', 0);
    }

    public function test_profile_validation_accepts_exact_maximum_lengths_and_rejects_update_invalid_values(): void
    {
        $driver = User::factory()->driver()->create();
        $maxPayload = [
            'car_model' => str_repeat('m', 50),
            'car_color' => str_repeat('c', 30),
            'car_number' => str_repeat('n', 20),
        ];

        $this->actingAs($driver)
            ->postJson('/driver/profile', $maxPayload)
            ->assertOk();

        $this->actingAs($driver)
            ->putJson('/driver/profile', [
                'car_model' => str_repeat('x', 51),
                'car_color' => '  ',
                'car_number' => 42,
            ])
            ->assertStatus(422)
            ->assertJsonValidationErrors(['car_model', 'car_color', 'car_number']);

        $this->assertDatabaseHas('driver_profiles', [
            'user_id' => $driver->id,
            'car_model' => str_repeat('m', 50),
            'car_color' => str_repeat('c', 30),
            'car_number' => str_repeat('n', 20),
        ]);
    }

    public function test_profile_html_validation_returns_422_with_field_errors_and_old_input(): void
    {
        $driver = User::factory()->driver()->create();

        $this->actingAs($driver)
            ->from('/driver/profile')
            ->post('/driver/profile', [
                'car_model' => '   ',
                'car_color' => str_repeat('c', 31),
                'car_number' => '',
            ])
            ->assertStatus(422)
            ->assertSee('data-validation-errors', false)
            ->assertSee('Car model', false)
            ->assertSee('Car color', false)
            ->assertSee('Car number', false)
            ->assertSee('name="car_model"', false);

        $this->assertDatabaseCount('driver_profiles', 0);
    }

    public function test_creating_profile_twice_is_a_409_conflict(): void
    {
        $driver = User::factory()->driver()->create();
        DriverProfile::factory()->create([
            'user_id' => $driver->id,
            'car_model' => 'Original',
            'car_color' => 'White',
            'car_number' => 'ORIG1',
        ]);

        $this->actingAs($driver)
            ->postJson('/driver/profile', $this->validPayload())
            ->assertStatus(409)
            ->assertJsonStructure(['message'])
            ->assertJsonMissingPath('profile');

        $this->actingAs($driver)
            ->post('/driver/profile', $this->validPayload())
            ->assertStatus(409)
            ->assertJsonStructure(['message']);

        $this->assertDatabaseHas('driver_profiles', [
            'user_id' => $driver->id,
            'car_model' => 'Original',
            'car_color' => 'White',
            'car_number' => 'ORIG1',
        ]);
    }

    public function test_updating_missing_profile_is_a_409_conflict(): void
    {
        $driver = User::factory()->driver()->create();

        $this->actingAs($driver)
            ->putJson('/driver/profile', $this->validPayload())
            ->assertStatus(409)
            ->assertJsonStructure(['message'])
            ->assertJsonMissingPath('profile');

        $this->actingAs($driver)
            ->post('/driver/profile', array_merge(['_method' => 'PUT'], $this->validPayload()))
            ->assertStatus(409)
            ->assertJsonStructure(['message']);

        $this->assertDatabaseCount('driver_profiles', 0);
    }

    public function test_profile_routes_only_access_the_authenticated_drivers_own_profile(): void
    {
        $driver = User::factory()->driver()->create();
        $otherDriver = User::factory()->driver()->create();
        DriverProfile::factory()->create([
            'user_id' => $otherDriver->id,
            'car_model' => 'Other Car',
            'car_color' => 'Other Color',
            'car_number' => 'OTHER1',
        ]);

        $this->actingAs($driver)
            ->getJson('/driver/profile')
            ->assertOk()
            ->assertExactJson(['profile' => null]);

        $this->actingAs($driver)
            ->postJson('/driver/profile', array_merge($this->validPayload(), [
                'user_id' => $otherDriver->id,
            ]))
            ->assertOk();

        $this->assertDatabaseHas('driver_profiles', [
            'user_id' => $driver->id,
            'car_model' => 'Toyota Camry',
        ]);

        $this->assertDatabaseHas('driver_profiles', [
            'user_id' => $otherDriver->id,
            'car_model' => 'Other Car',
            'car_color' => 'Other Color',
            'car_number' => 'OTHER1',
        ]);

        $this->actingAs($otherDriver)
            ->putJson('/driver/profile', [
                'car_model' => 'Updated Other',
                'car_color' => 'Blue',
                'car_number' => 'OTHER2',
            ])
            ->assertOk();

        $this->assertDatabaseHas('driver_profiles', [
            'user_id' => $driver->id,
            'car_model' => 'Toyota Camry',
        ]);
        $this->assertDatabaseHas('driver_profiles', [
            'user_id' => $otherDriver->id,
            'car_model' => 'Updated Other',
        ]);
    }

    public function test_csrf_token_is_required_and_accepted_for_profile_writes(): void
    {
        $this->app['env'] = 'local';

        $driver = User::factory()->driver()->create();
        $token = 'valid-profile-csrf-token';
        $this->withSession(['_token' => $token]);

        $this->actingAs($driver)
            ->withHeaders(['Accept' => 'application/json'])
            ->postJson('/driver/profile', $this->validPayload())
            ->assertStatus(419);

        $this->actingAs($driver)
            ->withHeaders([
                'Accept' => 'application/json',
                'X-CSRF-TOKEN' => 'wrong-token',
            ])
            ->postJson('/driver/profile', $this->validPayload())
            ->assertStatus(419);

        $this->assertDatabaseCount('driver_profiles', 0);

        $this->actingAs($driver)
            ->withHeaders([
                'Accept' => 'application/json',
                'X-CSRF-TOKEN' => $token,
            ])
            ->postJson('/driver/profile', $this->validPayload())
            ->assertOk();

        $this->assertDatabaseHas('driver_profiles', [
            'user_id' => $driver->id,
            'car_model' => 'Toyota Camry',
        ]);

        $this->actingAs($driver)
            ->flushHeaders()
            ->withHeaders(['Accept' => 'application/json'])
            ->putJson('/driver/profile', [
                'car_model' => 'Updated',
                'car_color' => 'Blue',
                'car_number' => 'UPD001',
            ])
            ->assertStatus(419);

        $this->actingAs($driver)
            ->withHeaders([
                'Accept' => 'application/json',
                'X-CSRF-TOKEN' => $token,
            ])
            ->putJson('/driver/profile', [
                'car_model' => 'Updated',
                'car_color' => 'Blue',
                'car_number' => 'UPD001',
            ])
            ->assertOk();

        $this->assertDatabaseHas('driver_profiles', [
            'user_id' => $driver->id,
            'car_model' => 'Updated',
            'car_color' => 'Blue',
            'car_number' => 'UPD001',
        ]);
    }

    public function test_html_form_csrf_token_accepts_post_and_put_writes(): void
    {
        $this->app['env'] = 'local';

        $driver = User::factory()->driver()->create();
        $token = 'valid-html-csrf-token';
        $this->withSession(['_token' => $token]);

        $this->actingAs($driver)
            ->post('/driver/profile', array_merge($this->validPayload(), ['_token' => $token]))
            ->assertStatus(302)
            ->assertRedirect('/driver');

        $this->actingAs($driver)
            ->post('/driver/profile', array_merge($this->validPayload(), [
                '_token' => $token,
                '_method' => 'PUT',
                'car_model' => 'HTML Updated',
            ]))
            ->assertStatus(302)
            ->assertRedirect('/driver');

        $this->assertDatabaseHas('driver_profiles', [
            'user_id' => $driver->id,
            'car_model' => 'HTML Updated',
        ]);
    }

    public function test_concurrent_duplicate_profile_creation_returns_409_conflict(): void
    {
        $driver = User::factory()->driver()->create();
        $inserted = false;

        DriverProfile::creating(function (DriverProfile $profile) use (&$inserted): void {
            if ($inserted) {
                return;
            }

            $inserted = true;

            DB::table('driver_profiles')->insert([
                'user_id' => $profile->user_id,
                'car_model' => 'Concurrent',
                'car_color' => 'Gray',
                'car_number' => 'RACE1',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        });

        $this->actingAs($driver)
            ->postJson('/driver/profile', $this->validPayload())
            ->assertStatus(409)
            ->assertJsonStructure(['message']);

        $this->assertDatabaseCount('driver_profiles', 1);
        $this->assertDatabaseHas('driver_profiles', [
            'user_id' => $driver->id,
            'car_model' => 'Concurrent',
        ]);
    }

    /**
     * @return array{car_model: string, car_color: string, car_number: string}
     */
    private function validPayload(): array
    {
        return [
            'car_model' => 'Toyota Camry',
            'car_color' => 'White',
            'car_number' => 'A123BC',
        ];
    }
}
