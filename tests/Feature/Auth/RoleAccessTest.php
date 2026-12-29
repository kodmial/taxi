<?php

namespace Tests\Feature\Auth;

use App\Http\Middleware\EnsureUserHasRole;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Tests\TestCase;

class RoleAccessTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withoutVite();
    }

    public function test_guests_are_redirected_to_login_from_client_and_driver_sections(): void
    {
        foreach (['/client', '/client/dashboard', '/driver', '/driver/orders'] as $url) {
            $this->get($url)
                ->assertStatus(302)
                ->assertRedirect('/login');
        }
    }

    public function test_role_middleware_redirects_unauthenticated_requests_to_login(): void
    {
        $middleware = new EnsureUserHasRole;
        $response = $middleware->handle(
            Request::create('/client', 'GET'),
            fn () => response('ok'),
            'client',
        );

        $this->assertSame(302, $response->getStatusCode());
        $this->assertSame(route('login'), $response->getTargetUrl());
    }

    public function test_client_can_access_client_section_and_is_forbidden_from_driver_section(): void
    {
        $client = User::factory()->client()->create();

        $this->actingAs($client)
            ->get('/client')
            ->assertOk()
            ->assertSee('Client area');

        $this->actingAs($client)
            ->get('/client/dashboard')
            ->assertOk()
            ->assertSee('Client area');

        $this->actingAs($client)
            ->get('/driver')
            ->assertForbidden();

        $this->actingAs($client)
            ->get('/driver/orders')
            ->assertForbidden();
    }

    public function test_driver_can_access_driver_section_and_is_forbidden_from_client_section(): void
    {
        $driver = User::factory()->driver()->create();

        $this->actingAs($driver)
            ->get('/driver')
            ->assertOk()
            ->assertSee('Driver area');

        $this->actingAs($driver)
            ->get('/driver/orders')
            ->assertOk()
            ->assertSee('Driver area');

        $this->actingAs($driver)
            ->get('/client')
            ->assertForbidden();

        $this->actingAs($driver)
            ->get('/client/dashboard')
            ->assertForbidden();
    }

    public function test_login_redirects_users_to_their_role_section(): void
    {
        foreach (['client', 'driver'] as $role) {
            $user = User::factory()->create([
                'email' => "{$role}@example.com",
                'password' => 'secret-password',
                'role' => $role,
            ]);

            $this->post('/login', [
                'email' => $user->email,
                'password' => 'secret-password',
            ])->assertStatus(302)->assertRedirect("/{$role}");

            $this->assertAuthenticatedAs($user);
            $this->post('/logout')->assertRedirect('/login');
            $this->assertGuest();
        }
    }

    public function test_registration_redirects_users_to_their_role_section(): void
    {
        foreach (['client', 'driver'] as $role) {
            $this->post('/register', [
                'name' => ucfirst($role).' User',
                'email' => "{$role}@example.com",
                'password' => 'secret-password',
                'password_confirmation' => 'secret-password',
                'role' => $role,
            ])->assertStatus(302)->assertRedirect("/{$role}");

            $this->assertAuthenticated();
            $this->post('/logout')->assertRedirect('/login');
            $this->assertGuest();
        }
    }
}
