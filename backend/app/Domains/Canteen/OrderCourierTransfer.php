<?php

namespace App\Domains\Canteen;

use App\Domains\Auth\User;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

class OrderCourierTransfer extends Model
{
    use HasFactory;

    protected $table = 'order_courier_transfers';

    protected $fillable = [
        'order_id',
        'from_courier_id',
        'to_courier_id',
        'transferred_by_user_id',
        'order_status_at_transfer',
        'had_purchase_proof',
        'reason',
    ];

    protected function casts(): array
    {
        return [
            'order_id' => 'integer',
            'from_courier_id' => 'integer',
            'to_courier_id' => 'integer',
            'transferred_by_user_id' => 'integer',
            'had_purchase_proof' => 'boolean',
        ];
    }

    public function order()
    {
        return $this->belongsTo(Order::class);
    }

    public function fromCourier()
    {
        return $this->belongsTo(User::class, 'from_courier_id');
    }

    public function toCourier()
    {
        return $this->belongsTo(User::class, 'to_courier_id');
    }

    public function transferredBy()
    {
        return $this->belongsTo(User::class, 'transferred_by_user_id');
    }
}
