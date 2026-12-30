<?php

namespace App\Http\Controllers;

use App\Models\UserLocation;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class LocationController extends Controller
{
    /**
     * Create or update the authenticated user's location.
     */
    public function update(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'latitude' => ['required', 'numeric', 'between:-90,90'],
            'longitude' => ['required', 'numeric', 'between:-180,180'],
        ]);

        $user = $request->user();
        $location = UserLocation::query()->firstOrNew(['user_id' => $user->id]);
        $location->latitude = (float) $validated['latitude'];
        $location->longitude = (float) $validated['longitude'];
        $location->save();

        $location->refresh();

        return response()->json([
            'latitude' => $location->latitude,
            'longitude' => $location->longitude,
            'updated_at' => $location->updated_at?->toISOString(),
        ]);
    }
}
