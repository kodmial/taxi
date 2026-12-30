<?php

namespace App\Http\Controllers;

use App\Models\Order;
use App\Models\User;
use App\Services\OrderCancellationService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\ValidationException;
use JsonException;
use stdClass;
use Symfony\Component\HttpFoundation\Response;

class OrderCancellationController extends Controller
{
    public function __construct(
        private readonly OrderCancellationService $cancellations,
    ) {}

    /**
     * Cancel an order owned by the authenticated client or assigned to the driver.
     */
    public function cancel(Request $request, Order $order): JsonResponse|RedirectResponse
    {
        /** @var User $actor */
        $actor = $request->user();

        Gate::forUser($actor)->authorize('cancel', $order);
        $this->validatePayload($request);

        $cancelled = $this->cancellations->cancel($order, $actor);

        if ($this->wantsJson($request)) {
            // CANCEL-01: the driver endpoint returns the exact contract the
            // driver cabinet JS relies on, including the post-cancel redirect.
            if ($request->routeIs('driver.orders.cancel')) {
                return response()->json([
                    'status' => $cancelled->status->value,
                    'redirect' => $actor->homePath(),
                ]);
            }

            return response()->json([
                'order' => [
                    'id' => (int) $cancelled->getKey(),
                    'status' => $cancelled->status->value,
                ],
                'status' => $cancelled->status->value,
            ]);
        }

        return redirect($actor->homePath())->with('success', __('Order cancelled.'));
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
        if ($request->expectsJson()) {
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
        return $request->expectsJson() || $request->isJson();
    }
}
