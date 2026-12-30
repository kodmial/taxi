<?php

namespace App\Http\Controllers;

use App\Enums\OrderStatus;
use App\Exceptions\IncompleteDriverProfileException;
use App\Models\Order;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;
use JsonException;
use stdClass;
use Symfony\Component\HttpFoundation\Response;

class DriverOnlineController extends Controller
{
    /**
     * Put the authenticated driver online.
     *
     * Requires a complete vehicle profile; going offline never does.
     */
    public function goOnline(Request $request): Response
    {
        return $this->changeOnlineStatus($request, true);
    }

    /**
     * Put the authenticated driver offline.
     */
    public function goOffline(Request $request): Response
    {
        return $this->changeOnlineStatus($request, false);
    }

    /**
     * Update only the authenticated driver's online state.
     */
    private function changeOnlineStatus(Request $request, bool $online): Response
    {
        $this->validatePayload($request);

        /** @var User $driver */
        $driver = $request->user();

        $updated = $driver->getConnection()->transaction(function () use ($driver, $online) {
            $lockedDriver = User::query()
                ->whereKey($driver->getKey())
                ->lockForUpdate()
                ->firstOrFail();

            if ($online && ! $lockedDriver->hasCompleteDriverProfile()) {
                throw IncompleteDriverProfileException::forOnline();
            }

            if ((bool) $lockedDriver->is_online === $online) {
                return true;
            }

            if ($this->hasActiveOrder($lockedDriver)) {
                return false;
            }

            $lockedDriver->forceFill(['is_online' => $online])->save();

            return true;
        });

        if (! $updated) {
            return $this->conflict($request, __('Driver cannot change online status while an order is active.'));
        }

        return $this->stateResponse($request, $online);
    }

    /**
     * Return the successful response for the resulting online state.
     */
    private function stateResponse(Request $request, bool $online): Response
    {
        if ($request->expectsJson()) {
            return response()->json(['is_online' => $online]);
        }

        return redirect('/driver');
    }

    /**
     * Reject malformed JSON bodies while accepting empty or arbitrary payloads.
     */
    private function validatePayload(Request $request): void
    {
        $raw = $request->getContent();
        $trimmed = ltrim($raw);
        $contentType = strtolower((string) $request->header('Content-Type', ''));
        $isJsonContentType = str_contains($contentType, '/json') || str_contains($contentType, '+json');
        $looksLikeJson = str_starts_with($trimmed, '{') || str_starts_with($trimmed, '[');

        if ($trimmed === '' || (! $isJsonContentType && ! $looksLikeJson)) {
            return;
        }

        try {
            $decoded = json_decode($raw, false, 512, JSON_THROW_ON_ERROR);
        } catch (JsonException) {
            $this->invalidPayload($request, __('The request payload must be valid JSON.'));
        }

        if (! $decoded instanceof stdClass) {
            $this->invalidPayload($request, __('The request payload must be a JSON object.'));
        }
    }

    /**
     * Return a validation error for an invalid request payload.
     */
    private function invalidPayload(Request $request, string $message): never
    {
        if ($request->expectsJson()) {
            throw ValidationException::withMessages([
                'payload' => [$message],
            ]);
        }

        abort(422, $message);
    }

    /**
     * Determine whether the driver has an active order.
     */
    private function hasActiveOrder(User $driver): bool
    {
        return Order::query()
            ->where('driver_id', $driver->getKey())
            ->whereIn('status', [
                OrderStatus::New->value,
                OrderStatus::Accepted->value,
                OrderStatus::Arrived->value,
                OrderStatus::InProgress->value,
            ])
            ->exists();
    }

    /**
     * Return a state conflict response.
     */
    private function conflict(Request $request, string $message): Response
    {
        if ($request->expectsJson()) {
            return response()->json(['message' => $message], 409);
        }

        abort(409, $message);
    }
}
