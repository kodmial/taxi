<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Validator;

class StoreOrderRequest extends FormRequest
{
    /**
     * Fields accepted by the order creation endpoint.
     *
     * @var array<int, string>
     */
    private const ALLOWED_FIELDS = [
        'pickup_address',
        'pickup_lat',
        'pickup_lng',
        'destination_address',
        'destination_lat',
        'destination_lng',
    ];

    /**
     * Server-controlled fields that clients may send but that must be ignored.
     *
     * @var array<int, string>
     */
    private const IGNORED_FIELDS = [
        'client_id',
        'status',
        'driver_id',
    ];

    /**
     * Determine if the user is authorized to make this request.
     */
    public function authorize(): bool
    {
        return true;
    }

    /**
     * Trim address values before validating their contents and length.
     */
    protected function prepareForValidation(): void
    {
        foreach (['pickup_address', 'destination_address'] as $field) {
            $value = $this->input($field);

            if (is_string($value)) {
                $this->merge([$field => trim($value)]);
            }
        }
    }

    /**
     * Get the validation rules that apply to the request.
     *
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'pickup_address' => ['required', 'string', 'max:255'],
            'pickup_lat' => ['required', 'numeric', 'between:-90,90'],
            'pickup_lng' => ['required', 'numeric', 'between:-180,180'],
            'destination_address' => ['required', 'string', 'max:255'],
            'destination_lat' => ['required', 'numeric', 'between:-90,90'],
            'destination_lng' => ['required', 'numeric', 'between:-180,180'],
        ];
    }

    /**
     * Reject payload fields that are not part of the order creation contract.
     */
    public function withValidator(Validator $validator): void
    {
        $validator->after(function (Validator $validator): void {
            $allowedFields = array_merge(self::ALLOWED_FIELDS, self::IGNORED_FIELDS, ['_token', '_method']);

            foreach (array_keys($this->all()) as $field) {
                if (! in_array((string) $field, $allowedFields, true)) {
                    $validator->errors()->add(
                        (string) $field,
                        __('This field is not allowed.'),
                    );
                }
            }
        });
    }
}
