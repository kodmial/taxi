<?php

namespace App\Exceptions;

use DomainException;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class IncompleteDriverProfileException extends DomainException
{
    /**
     * Machine-readable code shared with the frontend.
     */
    public const CODE = 'driver_profile_incomplete';

    /**
     * Create the conflict for a driver that may not go online yet.
     */
    public static function forOnline(): self
    {
        return new self('Ваш профиль водителя неполный. Заполните модель автомобиля, цвет и номер.');
    }

    /**
     * Create the conflict for a driver that may not accept an order yet.
     */
    public static function forAcceptance(): self
    {
        return new self('Ваш профиль водителя неполный. Заполните модель автомобиля, цвет и номер.');
    }

    /**
     * Render the exception as an HTTP 409 conflict response.
     */
    public function render(Request $request): Response
    {
        if ($request->expectsJson() || $request->is('api/*')) {
            return response()->json([
                'message' => __('Ваш профиль водителя неполный. Заполните модель автомобиля, цвет и номер.'),
                'code' => self::CODE,
            ], 409);
        }

        return response(__('Ваш профиль водителя неполный. Заполните модель автомобиля, цвет и номер.'), 409);
    }
}