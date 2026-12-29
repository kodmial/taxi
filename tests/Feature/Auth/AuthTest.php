<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use InvalidArgumentException;
use Tests\TestCase;

class AuthTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();
    }

    public function test_registration_forms_render_with_csrf_tokens(): void
    {
        foreach (['/register', '/login'] as $url) {
            $response = $this->get($url);

            $response->assertOk()
                ->assertSee('name="_token"', false)
                ->assertSee('method="POST"', false);
        }

        $this->get('/register')
            ->assertSee('name="name"', false)
            ->assertSee('name="email"', false)
            ->assertSee('name="password"', false)
            ->assertSee('name="password_confirmation"', false)
            ->assertSee('name="role"', false)
            ->assertSee('value="client"', false)
            ->assertSee('value="driver"', false);

        $this->get('/login')
            ->assertSee('name="email"', false)
            ->assertSee('name="password"', false);
    }

    public function test_registration_succeeds_for_client_and_driver_roles(): void
    {
        foreach (['client', 'driver'] as $role) {
            $email = "  {$role}@Example.COM  ";
            $password = 'secret-password';

            $response = $this->post('/register', [
                'name' => ucfirst($role).' User',
                'email' => $email,
                'password' => $password,
                'password_confirmation' => $password,
                'role' => $role,
            ]);

            $response->assertRedirect("/{$role}");
            $response->assertSessionHasNoErrors();

            $user = User::query()->where('email', "{$role}@example.com")->firstOrFail();

            $this->assertSame($role, $user->role);
            $this->assertSame("{$role}@example.com", $user->email);
            $this->assertAuthenticatedAs($user);
            $this->assertNotSame($password, $user->password);
            $this->assertTrue(Hash::check($password, $user->password));
            $this->assertNotSame(
                $password,
                DB::table('users')->where('id', $user->id)->value('password')
            );

            $this->post('/logout')->assertRedirect('/login');
            $this->assertGuest();
        }

        $this->assertDatabaseCount('users', 2);
    }

    public function test_registration_rejects_taken_email_after_normalization(): void
    {
        User::factory()->create(['email' => 'taken@example.com']);

        $response = $this->from('/register')->post('/register', [
            'name' => 'Another User',
            'email' => '  TAKEN@Example.com ',
            'password' => 'secret-password',
            'password_confirmation' => 'secret-password',
            'role' => 'client',
        ]);

        $response->assertRedirect('/register');
        $response->assertSessionHasErrors('email');
        $this->assertGuest();
        $this->assertDatabaseCount('users', 1);
    }

    public function test_registration_validates_fields_and_rejects_invalid_roles(): void
    {
        $response = $this->from('/register')->post('/register', [
            'name' => '',
            'email' => 'not-an-email',
            'password' => 'short',
            'password_confirmation' => 'different',
            'role' => 'admin',
        ]);

        $response->assertRedirect('/register');
        $response->assertSessionHasErrors(['name', 'email', 'password', 'role']);
        $this->assertGuest();
        $this->assertDatabaseCount('users', 0);

        $response = $this->from('/register')->post('/register', [
            'name' => 'Valid Name',
            'email' => 'valid@example.com',
            'password' => 'short',
            'password_confirmation' => 'short',
            'role' => 'client',
        ]);

        $response->assertSessionHasErrors('password');
        $this->assertDatabaseCount('users', 0);

        $response = $this->from('/register')->post('/register', [
            'name' => 'Valid Name',
            'email' => 'valid@example.com',
            'password' => 'secret-password',
            'password_confirmation' => 'secret-password',
            'role' => '',
        ]);

        $response->assertSessionHasErrors('role');
        $this->assertDatabaseCount('users', 0);
    }

    public function test_login_and_logout_work_for_both_roles(): void
    {
        foreach (['client', 'driver'] as $role) {
            $password = 'secret-password';
            $user = User::factory()->create([
                'email' => "{$role}@example.com",
                'password' => $password,
                'role' => $role,
            ]);

            $response = $this->post('/login', [
                'email' => '  '.strtoupper($role).'@Example.com ',
                'password' => $password,
            ]);

            $response->assertRedirect("/{$role}");
            $response->assertSessionHasNoErrors();
            $this->assertAuthenticatedAs($user);
            $this->assertSame($role, $user->fresh()->role);

            $logout = $this->post('/logout');

            $logout->assertRedirect('/login');
            $this->assertGuest();
        }
    }

    public function test_login_redirects_to_intended_protected_page(): void
    {
        $user = User::factory()->create([
            'email' => 'client@example.com',
            'password' => 'secret-password',
            'role' => 'client',
        ]);

        $this->get('/client/orders')->assertRedirect('/login');

        $response = $this->post('/login', [
            'email' => 'client@example.com',
            'password' => 'secret-password',
        ]);

        $response->assertRedirect('/client/orders');
        $this->assertAuthenticatedAs($user);
    }

    public function test_login_ignores_role_parameter_and_keeps_stored_role(): void
    {
        $user = User::factory()->create([
            'email' => 'client@example.com',
            'password' => 'secret-password',
            'role' => 'client',
        ]);

        $response = $this->post('/login', [
            'email' => 'client@example.com',
            'password' => 'secret-password',
            'role' => 'driver',
        ]);

        $response->assertRedirect('/client');
        $this->assertAuthenticatedAs($user);
        $this->assertSame('client', $user->fresh()->role);
    }

    public function test_login_rejects_invalid_credentials(): void
    {
        User::factory()->create([
            'email' => 'client@example.com',
            'password' => 'secret-password',
        ]);

        $response = $this->from('/login')->post('/login', [
            'email' => 'client@example.com',
            'password' => 'wrong-password',
        ]);

        $response->assertRedirect('/login');
        $response->assertSessionHasErrors('email');
        $this->assertGuest();

        $response = $this->from('/login')->post('/login', [
            'email' => 'missing@example.com',
            'password' => 'secret-password',
        ]);

        $response->assertRedirect('/login');
        $response->assertSessionHasErrors('email');
        $this->assertGuest();

        $response = $this->from('/login')->post('/login', [
            'email' => 'not-an-email',
            'password' => '',
        ]);

        $response->assertSessionHasErrors(['email', 'password']);
        $this->assertGuest();
    }

    public function test_login_is_rate_limited_after_five_attempts(): void
    {
        User::factory()->create([
            'email' => 'client@example.com',
            'password' => 'secret-password',
        ]);

        for ($attempt = 1; $attempt <= 5; $attempt++) {
            $response = $this->from('/login')->post('/login', [
                'email' => 'client@example.com',
                'password' => 'wrong-password',
            ]);

            $response->assertRedirect('/login');
            $response->assertSessionHasErrors('email');
        }

        $response = $this->from('/login')->post('/login', [
            'email' => 'client@example.com',
            'password' => 'wrong-password',
        ]);

        $response->assertStatus(429);
        $this->assertGuest();
    }

    public function test_registration_is_rate_limited_after_ten_attempts(): void
    {
        for ($attempt = 1; $attempt <= 10; $attempt++) {
            $response = $this->from('/register')->post('/register', [
                'name' => '',
                'email' => "invalid-{$attempt}",
                'password' => 'short',
                'password_confirmation' => 'different',
                'role' => 'client',
            ]);

            $response->assertRedirect('/register');
            $response->assertSessionHasErrors(['name', 'email', 'password']);
        }

        $response = $this->from('/register')->post('/register', [
            'name' => 'Valid Name',
            'email' => 'valid@example.com',
            'password' => 'secret-password',
            'password_confirmation' => 'secret-password',
            'role' => 'client',
        ]);

        $response->assertStatus(429);
        $this->assertGuest();
        $this->assertDatabaseCount('users', 0);
    }

    public function test_registration_attempts_do_not_exhaust_login_limit(): void
    {
        $user = User::factory()->create([
            'email' => 'client@example.com',
            'password' => 'secret-password',
        ]);

        for ($attempt = 1; $attempt <= 5; $attempt++) {
            $this->from('/register')->post('/register', [
                'name' => '',
                'email' => "invalid-{$attempt}",
                'password' => 'short',
                'password_confirmation' => 'different',
                'role' => 'client',
            ])->assertRedirect('/register');
        }

        $response = $this->from('/login')->post('/login', [
            'email' => 'client@example.com',
            'password' => 'secret-password',
        ]);

        $response->assertRedirect('/client');
        $this->assertAuthenticatedAs($user);
    }

    public function test_login_attempts_do_not_exhaust_registration_limit(): void
    {
        User::factory()->create([
            'email' => 'client@example.com',
            'password' => 'secret-password',
        ]);

        for ($attempt = 1; $attempt <= 5; $attempt++) {
            $this->from('/login')->post('/login', [
                'email' => 'client@example.com',
                'password' => 'wrong-password',
            ])->assertRedirect('/login');
        }

        $response = $this->from('/register')->post('/register', [
            'name' => 'Fresh User',
            'email' => 'fresh@example.com',
            'password' => 'secret-password',
            'password_confirmation' => 'secret-password',
            'role' => 'driver',
        ]);

        $response->assertRedirect('/driver');
        $this->assertDatabaseHas('users', ['email' => 'fresh@example.com', 'role' => 'driver']);
    }

    public function test_registration_handles_concurrent_duplicate_email_constraint(): void
    {
        $duplicateInserted = false;

        User::creating(function (User $user) use (&$duplicateInserted): void {
            if ($duplicateInserted) {
                return;
            }

            $duplicateInserted = true;

            DB::table('users')->insert([
                'name' => 'Concurrent User',
                'email' => $user->email,
                'password' => 'hashed-password',
                'role' => 'client',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        });

        $response = $this->from('/register')->post('/register', [
            'name' => 'Second User',
            'email' => 'race@example.com',
            'password' => 'secret-password',
            'password_confirmation' => 'secret-password',
            'role' => 'client',
        ]);

        $response->assertRedirect('/register');
        $response->assertSessionHasErrors('email');
        $this->assertGuest();
        $this->assertDatabaseCount('users', 1);
    }

    public function test_role_cannot_be_changed_after_registration(): void
    {
        $user = User::factory()->create([
            'email' => 'client@example.com',
            'password' => 'secret-password',
            'role' => 'client',
        ]);

        $user->update(['role' => 'driver']);
        $this->assertSame('client', $user->fresh()->role);

        $user->forceFill(['role' => 'driver']);
        $user->save();
        $this->assertSame('client', $user->fresh()->role);

        $user->role = 'driver';
        $user->save();
        $this->assertSame('client', $user->fresh()->role);
    }

    public function test_model_rejects_unknown_roles(): void
    {
        $this->expectException(InvalidArgumentException::class);

        User::query()->create([
            'name' => 'Bad Role',
            'email' => 'bad@example.com',
            'password' => 'secret-password',
            'role' => 'admin',
        ]);
    }

    public function test_model_defaults_missing_role_to_client_and_normalizes_email(): void
    {
        $user = User::query()->create([
            'name' => 'Default Role',
            'email' => '  Mixed@Example.COM ',
            'password' => 'secret-password',
        ]);

        $this->assertSame('client', $user->role);
        $this->assertSame('mixed@example.com', $user->email);
    }

    public function test_authenticated_users_are_redirected_away_from_guest_routes(): void
    {
        foreach (['client', 'driver'] as $role) {
            $user = User::factory()->create(['role' => $role]);

            $this->actingAs($user)->get('/login')->assertRedirect("/{$role}");
            $this->actingAs($user)->get('/register')->assertRedirect("/{$role}");
        }
    }

    public function test_guests_are_redirected_to_login_for_logout(): void
    {
        $this->post('/logout')->assertRedirect('/login');
    }

    public function test_csrf_protection_rejects_posts_without_a_token(): void
    {
        $this->app['env'] = 'local';

        $response = $this->post('/register', [
            'name' => 'No Token',
            'email' => 'notoken@example.com',
            'password' => 'secret-password',
            'password_confirmation' => 'secret-password',
            'role' => 'client',
        ]);

        $response->assertStatus(419);
        $this->assertDatabaseCount('users', 0);
    }
}
