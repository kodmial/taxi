<?php

namespace App\Http\Controllers;

use App\Models\Order;
use App\Models\User;
use App\Services\OrderStartService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\ValidationException;
use JsonException;
use stdClass;

class OrderStartController extends Controller
{
    public function __construct(
        private readonly OrderStartService $starts,
    ) {}

    /**
     * Start the trip for an order assigned to the authenticated driver.
     */
    public function start(Request $request, Order $order): JsonResponse|RedirectResponse
    {
        /** @var User $driver */
        $driver = $request->user();

        Gate::forUser($driver)->authorize('transition', $order);
        $this->validatePayload($request);

        $started = $this->starts->start($order, $driver);

        if ($this->wantsJson($request)) {
            return response()->json([
                'status' => $started->status->value,
            ]);
        }

        return redirect()
            ->route('driver.orders.active')
            ->with('success', __('Trip started.'));
    }

    /**
     * Reject malformed JSON bodies while accepting empty or arbitrary object payloads.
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

        if ($decoded instanceof stdClass || $decoded === []) {
            return;
        }

        $this->invalidPayload($request, __('The request payload must be a JSON object.'));
    }

    /**
     * Return a validation error for an invalid request payload.
     */
    private function invalidPayload(Request $request, string $message): never
    {
        if ($this->wantsJson($request)) {
            throw ValidationException::withMessages([
                'payload' => [$message],
            ]);
        }

        abort(422, $message);
    }

    /**
     * Determine whether the request expects a JSON response.
     */
    private function wantsJson(Request $request): bool
    {
        return $request->expectsJson();
    }
}
