<?php

namespace App\Domains\Canteen\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class OrderCourierTransferResource extends JsonResource
{
    /**
     * Transform the resource into an array.
     *
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'order_id' => $this->order_id,
            'from_courier_id' => $this->from_courier_id,
            'from_courier' => $this->whenLoaded('fromCourier', function () {
                return $this->fromCourier ? [
                    'id' => $this->fromCourier->id,
                    'name' => $this->fromCourier->name,
                    'phone' => $this->fromCourier->phone,
                ] : null;
            }),
            'to_courier_id' => $this->to_courier_id,
            'to_courier' => $this->whenLoaded('toCourier', function () {
                return $this->toCourier ? [
                    'id' => $this->toCourier->id,
                    'name' => $this->toCourier->name,
                    'phone' => $this->toCourier->phone,
                ] : null;
            }),
            'transferred_by_user_id' => $this->transferred_by_user_id,
            'transferred_by' => $this->whenLoaded('transferredBy', function () {
                return $this->transferredBy ? [
                    'id' => $this->transferredBy->id,
                    'name' => $this->transferredBy->name,
                ] : null;
            }),
            'order_status_at_transfer' => $this->order_status_at_transfer,
            'had_purchase_proof' => (bool) $this->had_purchase_proof,
            'reason' => $this->reason,
            'created_at' => $this->created_at?->toIso8601String(),
        ];
    }
}
