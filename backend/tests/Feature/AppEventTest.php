<?php

namespace Tests\Feature;

use Tests\TestCase;
use App\Domains\Auth\User;
use App\Domains\Admin\AppEvent;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;

class AppEventTest extends TestCase
{
    use DatabaseTransactions;

    protected User $superAdmin;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('public');

        $this->superAdmin = User::firstOrCreate(
            ['email' => 'superadmin_event_test@higopondok.id'],
            ['name' => 'Super Admin Event Test', 'password' => bcrypt('password'), 'phone' => '089999999999']
        );
        $this->superAdmin->syncRoles(['super_admin']);
    }

    public function test_public_can_fetch_active_event(): void
    {
        // Nonaktifkan event lain
        AppEvent::query()->update(['is_active' => false]);

        $activeEvent = AppEvent::create([
            'created_by' => $this->superAdmin->id,
            'title' => 'Libur Maulid Nabi',
            'image_path' => 'events/banner_test.jpg',
            'is_active' => true,
            'popup_type' => 'modal_banner',
        ]);

        $response = $this->getJson('/api/app-events/active');

        $response->assertStatus(200)
            ->assertJson([
                'active' => true,
                'event' => [
                    'id' => $activeEvent->id,
                    'title' => 'Libur Maulid Nabi',
                ]
            ]);
    }

    public function test_superadmin_can_create_and_upload_event_banner(): void
    {
        $file = UploadedFile::fake()->image('banner_liburan.jpg', 800, 600);

        $response = $this->actingAs($this->superAdmin, 'sanctum')
            ->postJson('/api/admin/app-events', [
                'title' => 'Libur Semester Genap 2026',
                'image' => $file,
                'is_active' => '1',
                'description' => 'Pengumuman resmi liburan santri',
            ]);

        $response->assertStatus(201)
            ->assertJsonPath('data.title', 'Libur Semester Genap 2026')
            ->assertJsonPath('data.is_active', true);

        $this->assertDatabaseHas('app_events', [
            'title' => 'Libur Semester Genap 2026',
            'is_active' => true,
        ]);
    }

    public function test_superadmin_can_toggle_event_active_status(): void
    {
        $event = AppEvent::create([
            'created_by' => $this->superAdmin->id,
            'title' => 'Event Uji Toggle',
            'image_path' => 'events/test.jpg',
            'is_active' => false,
        ]);

        $response = $this->actingAs($this->superAdmin, 'sanctum')
            ->patchJson("/api/admin/app-events/{$event->id}/toggle");

        $response->assertStatus(200)
            ->assertJson(['is_active' => true]);

        $this->assertTrue($event->fresh()->is_active);
    }
}
