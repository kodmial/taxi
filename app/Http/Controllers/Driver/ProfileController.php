<?php

namespace App\Http\Controllers\Driver;

use App\Http\Controllers\Controller;
use App\Models\DriverProfile;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Facades\View as ViewFacade;
use Illuminate\Support\ViewErrorBag;
use Illuminate\Validation\Validator as ValidationValidator;
use Illuminate\View\View;

class ProfileController extends Controller
{
    /**
     * Driver profile validation rules.
     *
     * @var array<string, array<int, string>>
     */
    private const RULES = [
        'car_model' => ['required', 'string', 'max:50'],
        'car_color' => ['required', 'string', 'max:30'],
        'car_number' => ['required', 'string', 'max:20'],
    ];

    /**
     * Display the authenticated driver's vehicle profile.
     */
    public function show(Request $request): View|JsonResponse
    {
        $profile = $request->user()->driverProfile()->first();

        if ($this->wantsJson($request)) {
            return response()->json([
                'profile' => $profile instanceof DriverProfile
                    ? $this->profilePayload($profile)
                    : null,
            ]);
        }

        return view('driver.profile', [
            'profile' => $profile,
        ]);
    }

    /**
     * Create the authenticated driver's vehicle profile.
     */
    public function store(Request $request): JsonResponse|RedirectResponse
    {
        $user = $request->user();

        if ($user->driverProfile()->exists()) {
            return $this->conflict(__('Driver profile already exists.'));
        }

        $validated = $this->validatePayload($request);

        try {
            $profile = $user->driverProfile()->create($validated);
        } catch (UniqueConstraintViolationException) {
            return $this->conflict(__('Driver profile already exists.'));
        }

        return $this->successResponse($request, $profile, __('Driver profile created.'));
    }

    /**
     * Update the authenticated driver's vehicle profile.
     */
    public function update(Request $request): JsonResponse|RedirectResponse
    {
        $profile = $request->user()->driverProfile()->first();

        if (! $profile instanceof DriverProfile) {
            return $this->conflict(__('Driver profile does not exist.'));
        }

        $validated = $this->validatePayload($request);
        $profile->update($validated);

        return $this->successResponse($request, $profile->refresh(), __('Driver profile updated.'));
    }

    /**
     * Validate and normalize the profile payload.
     *
     * @return array{car_model: string, car_color: string, car_number: string}
     */
    private function validatePayload(Request $request): array
    {
        $input = [];

        foreach (array_keys(self::RULES) as $field) {
            $value = $request->input($field);
            $input[$field] = is_string($value) ? trim($value) : $value;
        }

        $validator = Validator::make($input, self::RULES);

        if ($validator->fails()) {
            $this->failValidation($request, $validator);
        }

        /** @var array{car_model: string, car_color: string, car_number: string} $validated */
        $validated = $validator->validated();

        return $validated;
    }

    /**
     * Abort the request with the appropriate validation error response.
     */
    private function failValidation(Request $request, ValidationValidator $validator): never
    {
        $errors = $validator->errors();

        if ($this->wantsJson($request)) {
            throw new HttpResponseException(response()->json([
                'message' => $errors->first(),
                'errors' => $errors->toArray(),
            ], 422));
        }

        $viewErrors = new ViewErrorBag;
        $viewErrors->put('default', $errors);

        $request->session()->now('errors', $viewErrors);
        $request->session()->now('_old_input', array_map(
            fn ($value) => is_scalar($value) ? (string) $value : '',
            $request->except(['_token', '_method']),
        ));
        ViewFacade::share('errors', $viewErrors);

        throw new HttpResponseException(response()->view('driver.profile', [
            'profile' => $request->user()->driverProfile()->first(),
            'errors' => $viewErrors,
        ], 422));
    }

    /**
     * Build the public profile response payload.
     *
     * @return array{car_model: string, car_color: string, car_number: string}
     */
    private function profilePayload(DriverProfile $profile): array
    {
        return [
            'car_model' => (string) $profile->car_model,
            'car_color' => (string) $profile->car_color,
            'car_number' => (string) $profile->car_number,
        ];
    }

    /**
     * Return the profile state transition conflict response.
     */
    private function conflict(string $message): JsonResponse
    {
        return response()->json(['message' => __($message)], 409);
    }

    /**
     * Return the contract-specific success response.
     */
    private function successResponse(
        Request $request,
        DriverProfile $profile,
        string $message,
    ): JsonResponse|RedirectResponse {
        if ($this->wantsJson($request)) {
            return response()->json([
                'profile' => $this->profilePayload($profile),
            ]);
        }

        return redirect('/driver')->with('success', $message);
    }

    /**
     * Determine whether the request expects a JSON response.
     */
    private function wantsJson(Request $request): bool
    {
        return $request->expectsJson() || $request->isJson();
    }
}
