<?php

namespace App\Http\Controllers;

use App\Enums\OrderStatus;
use App\Http\Requests\StoreOrderRequest;
use App\Models\Order;
use App\Models\User;
use App\Exceptions\ActiveOrderExistsException;
use App\Models\UserLocation;
use App\Services\OrderAcceptanceService;
use Carbon\CarbonInterface;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\ValidationException;
use JsonException;
use Illuminate\Database\UniqueConstraintViolationException;
use stdClass;

class OrderController extends Controller
{
    /**
     * Statuses considered active for polling.
     *
     * @var array<int, string>
     */
    private const ACTIVE_STATUSES = [
        OrderStatus::New->value,
        OrderStatus::Accepted->value,
        OrderStatus::Arrived->value,
        OrderStatus::InProgress->value,
    ];

    /**
     * Create a new order for the authenticated client.
     */
    public function store(StoreOrderRequest $request): JsonResponse
    {
        /** @var User $client */
        $client = $request->user();
        $validated = $request->validated();

        // Explicit pre-check for existing active order before insert.
        // This provides an immediate 409 response when a client already has an active order,
        // and serves as the primary guard. The DB partial unique index (orders_active_client_unique)
        // provides a fallback guard for race conditions.
        if (Order::query()->activeForClient($client->getKey())->exists()) {
            throw ActiveOrderExistsException::forClient($client->getKey());
        }

        try {
            $order = Order::query()->create([
                'client_id' => $client->getKey(),
                'driver_id' => null,
                'pickup_address' => $validated['pickup_address'],
                'pickup_lat' => (float) $validated['pickup_lat'],
                'pickup_lng' => (float) $validated['pickup_lng'],
                'destination_address' => $validated['destination_address'],
                'destination_lat' => (float) $validated['destination_lat'],
                'destination_lng' => (float) $validated['destination_lng'],
                'status' => OrderStatus::New,
            ]);

            $order->load(['driver.driverProfile', 'driver.location', 'client.location']);

            return response()->json($this->orderPayload($order, $client), 201);
        } catch (UniqueConstraintViolationException $exception) {
            // Race condition fallback: handle DB-level unique constraint violation.
            // If the violation involves the client unique index, return 409 with a clear message.
            // Other unique violations are re-thrown to preserve their original behavior.
            $columns = $exception->columns;
            $message = $exception->getMessage();

            if (
                in_array('client_id', $columns, true)
                || str_contains($message, 'orders_active_client_unique')
                || str_contains($message, 'orders.client_id')
            ) {
                throw ActiveOrderExistsException::forClient($client->getKey());
            }

            // Re-throw non-client unique constraint violations (e.g. driver unique index)
            throw $exception;
        }
    }

    /**
     * Atomically accept a new order for the authenticated online driver.
     */
    public function accept(
        Request $request,
        Order $order,
        OrderAcceptanceService $acceptance,
    ): JsonResponse {
        $this->validateAcceptPayload($request);

        /** @var User $driver */
        $driver = $request->user();

        $accepted = $acceptance->accept($order, $driver);

        $accepted->load(['driver.driverProfile', 'driver.location', 'client.location']);

        return response()->json($this->orderPayload($accepted, $driver));
    }

    /**
     * Reject malformed JSON bodies while accepting simple JSON objects and empty bodies.
     */
    private function validateAcceptPayload(Request $request): void
    {
        $raw = $request->getContent();

        if (ltrim($raw) === '') {
            return;
        }

        try {
            $decoded = json_decode($raw, false, 512, JSON_THROW_ON_ERROR);
        } catch (JsonException) {
            $this->invalidAcceptPayload(__('The request payload must be valid JSON.'));
        }

        if (! $decoded instanceof stdClass) {
            $this->invalidAcceptPayload(__('The request payload must be a JSON object.'));
        }
    }

    /**
     * Return a validation error for an invalid acceptance payload.
     */
    private function invalidAcceptPayload(string $message): never
    {
        throw ValidationException::withMessages([
            'payload' => [$message],
        ]);
    }

    /**
     * Return the authenticated user's active order, if any.
     */
    public function active(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $order = $this->findActiveOrder($user);

        if ($order !== null && Gate::forUser($user)->denies('view', $order)) {
            $order = null;
        }

        return response()->json([
            'order' => $order instanceof Order
                ? $this->orderPayload($order, $user)
                : null,
        ]);
    }

    /**
     * Locate the single active order relevant to the user's role.
     */
    private function findActiveOrder(User $user): ?Order
    {
        if (! in_array($user->role, [User::ROLE_CLIENT, User::ROLE_DRIVER], true)) {
            return null;
        }

        $query = Order::query()
            ->with(['driver.driverProfile', 'driver.location', 'client.location'])
            ->whereIn('status', self::ACTIVE_STATUSES)
            ->orderByDesc('updated_at')
            ->orderByDesc('id');

        if ($user->role === User::ROLE_CLIENT) {
            $query->where('client_id', $user->getKey());
        } else {
            $query->where('driver_id', $user->getKey());
        }

        return $query->first();
    }

    /**
     * Build the public active-order payload for the given viewer.
     *
     * @return array<string, mixed>
     */
    private function orderPayload(Order $order, User $viewer): array
    {
        $driver = $order->driver;

        $showDriverLocation = $viewer->role === User::ROLE_CLIENT;
        $showClientLocation = $viewer->role === User::ROLE_DRIVER;

        $driverLocation = $showDriverLocation ? $driver?->location : null;
        $clientLocation = $showClientLocation ? $order->client?->location : null;
        $updatedAt = $this->latestUpdatedAt(
            $order,
            $driver?->location,
            $order->client?->location,
        );

        return [
            'id' => (int) $order->getKey(),
            'status' => $order->status->value,
            'pickup_address' => (string) $order->pickup_address,
            'pickup_lat' => (float) $order->pickup_lat,
            'pickup_lng' => (float) $order->pickup_lng,
            'destination_address' => (string) $order->destination_address,
            'destination_lat' => (float) $order->destination_lat,
            'destination_lng' => (float) $order->destination_lng,
            'created_at' => $this->toIso8601($order->created_at),
            'updated_at' => $this->toIso8601($updatedAt),
            'driver' => $this->driverPayload($driver),
            'vehicle' => $this->vehiclePayload($driver),
            'driver_location' => $this->locationPayload($driverLocation),
            'client_location' => $this->locationPayload($clientLocation),
        ];
    }

    /**
     * Build the assigned driver payload.
     *
     * @return array{id: int, name: string}|null
     */
    private function driverPayload(?User $driver): ?array
    {
        if (! $driver instanceof User) {
            return null;
        }

        return [
            'id' => (int) $driver->getKey(),
            'name' => (string) $driver->name,
        ];
    }

    /**
     * Build the assigned driver's vehicle payload.
     *
     * @return array{car_model: string, car_color: string, car_number: string}|null
     */
    private function vehiclePayload(?User $driver): ?array
    {
        $profile = $driver?->driverProfile;

        if ($profile === null) {
            return null;
        }

        return [
            'car_model' => (string) $profile->car_model,
            'car_color' => (string) $profile->car_color,
            'car_number' => (string) $profile->car_number,
        ];
    }

    /**
     * Build a location payload.
     *
     * @return array{latitude: float, longitude: float, updated_at: string|null}|null
     */
    private function locationPayload(?UserLocation $location): ?array
    {
        if (! $location instanceof UserLocation) {
            return null;
        }

        return [
            'latitude' => (float) $location->latitude,
            'longitude' => (float) $location->longitude,
            'updated_at' => $this->toIso8601($location->updated_at),
        ];
    }

    /**
     * Determine the latest timestamp across the order and its party locations.
     */
    private function latestUpdatedAt(
        Order $order,
        ?UserLocation $driverLocation,
        ?UserLocation $clientLocation,
    ): ?CarbonInterface {
        $latest = $this->toCarbon($order->updated_at);

        foreach ([$driverLocation, $clientLocation] as $location) {
            $candidate = $this->toCarbon($location?->updated_at);

            if ($candidate !== null && ($latest === null || $candidate->greaterThan($latest))) {
                $latest = $candidate;
            }
        }

        return $latest;
    }

    /**
     * Normalize a timestamp value to a Carbon instance.
     */
    private function toCarbon(mixed $value): ?CarbonInterface
    {
        if ($value === null || $value === '') {
            return null;
        }

        if ($value instanceof CarbonInterface) {
            return $value;
        }

        return Carbon::parse($value);
    }

    /**
     * Format a timestamp as ISO-8601.
     */
    private function toIso8601(mixed $value): ?string
    {
        return $this->toCarbon($value)?->toISOString();
    }
}
