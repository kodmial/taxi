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

        UserLocation::query()->upsert(
            [
                'user_id' => $user->id,
                'latitude' => (float) $validated['latitude'],
                'longitude' => (float) $validated['longitude'],
                'updated_at' => now(),
            ],
            ['user_id'],
            ['latitude', 'longitude', 'updated_at'],
        );

        $location = UserLocation::query()
            ->where('user_id', $user->id)
            ->firstOrFail();

        return response()->json([
            'latitude' => $location->latitude,
            'longitude' => $location->longitude,
            'updated_at' => $location->updated_at?->toISOString(),
        ]);
    }
}
