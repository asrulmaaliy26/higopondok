<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use App\Domains\Admin\AppEvent;
use App\Domains\Auth\User;
use Illuminate\Support\Facades\Schema;

class AppEventSeeder extends Seeder
{
    /**
     * Run the database seeds.
     */
    public function run(): void
    {
        if (!Schema::hasTable('app_events')) {
            return;
        }

        if (AppEvent::count() === 0) {
            $admin = User::first();

            AppEvent::create([
                'created_by' => $admin?->id,
                'title' => 'Pemberitahuan Libur Santri & Penyesuaian Jam Layanan',
                'image_path' => 'samples/sample_event_liburan.jpg',
                'is_active' => false,
                'start_date' => now('Asia/Jakarta')->toDateString(),
                'end_date' => now('Asia/Jakarta')->addDays(7)->toDateString(),
                'action_url' => null,
                'description' => 'Pengumuman resmi liburan pondok pesantren dan jadwal buka-tutup layanan kurir Higo Pondok.',
                'popup_type' => 'modal_banner',
            ]);
        }
    }
}
