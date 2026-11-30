<?php

namespace App\Domains\Admin;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use App\Domains\Auth\User;
use Carbon\Carbon;

class AppEvent extends Model
{
    use HasFactory;

    protected $table = 'app_events';

    protected $fillable = [
        'created_by',
        'title',
        'image_path',
        'is_active',
        'start_date',
        'end_date',
        'action_url',
        'description',
        'popup_type',
    ];

    protected function casts(): array
    {
        return [
            'is_active' => 'boolean',
            'start_date' => 'date:Y-m-d',
            'end_date' => 'date:Y-m-d',
        ];
    }

    /**
     * Relasi ke admin/superadmin pembuat event
     */
    public function creator()
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    /**
     * Scope untuk mengambil event yang saat ini sedang aktif & valid tanggalnya
     */
    public function scopeActive($query)
    {
        $today = Carbon::now('Asia/Jakarta')->toDateString();

        return $query->where('is_active', true)
            ->where(function ($q) use ($today) {
                $q->whereNull('start_date')
                  ->orWhere('start_date', '<=', $today);
            })
            ->where(function ($q) use ($today) {
                $q->whereNull('end_date')
                  ->orWhere('end_date', '>=', $today);
            });
    }
}
