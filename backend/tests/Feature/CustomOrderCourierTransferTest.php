<?php

namespace Tests\Feature;

use App\Domains\Auth\User;
use App\Domains\Canteen\Canteen;
use App\Domains\Canteen\Order;
use App\Domains\Canteen\OrderCourierTransfer;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Tests\TestCase;

class CustomOrderCourierTransferTest extends TestCase
{
    use DatabaseTransactions;

    protected User $adminUser;
    protected User $kantinUser;
    protected Canteen $canteen;
    protected User $kurirA;
    protected User $kurirB;
    protected User $santriUser;

    protected function setUp(): void
    {
        parent::setUp();

        $this->adminUser = User::firstOrCreate(
            ['email' => 'admin_custom_transfer@higopondok.com'],
            ['name' => 'Admin Transfer Test', 'password' => bcrypt('password')]
        );
        $this->adminUser->syncRoles(['admin']);

        $this->kantinUser = User::firstOrCreate(
            ['email' => 'kantin_custom_transfer@higopondok.com'],
            ['name' => 'Kantin Transfer Test', 'password' => bcrypt('password')]
        );
        $this->kantinUser->syncRoles(['kantin']);

        $this->canteen = Canteen::firstOrCreate(
            ['user_id' => $this->kantinUser->id],
            [
                'name' => 'Kantin Khusus Transfer Test',
                'delivery_fee' => 3000,
                'status' => 'approved',
                'open_time' => '00:00:00',
                'close_time' => '23:59:59',
            ]
        );

        $this->kurirA = User::firstOrCreate(
            ['email' => 'kurir_a_transfer@higopondok.com'],
            ['name' => 'Kurir A Transfer', 'password' => bcrypt('password'), 'is_working' => true]
        );
        $this->kurirA->syncRoles(['kurir']);
        $this->kurirA->assignedCanteens()->sync([$this->canteen->id]);

        // Kurir B sengaja TIDAK terikat di canteen_couriers untuk membuktikan lintas toko
        $this->kurirB = User::firstOrCreate(
            ['email' => 'kurir_b_transfer@higopondok.com'],
            ['name' => 'Kurir B Lintas Toko', 'password' => bcrypt('password'), 'is_working' => true]
        );
        $this->kurirB->syncRoles(['kurir']);
        $this->kurirB->assignedCanteens()->sync([]);

        $this->santriUser = User::firstOrCreate(
            ['email' => 'santri_custom_transfer@higopondok.com'],
            ['name' => 'Santri Transfer Test', 'password' => bcrypt('password'), 'santri_name' => 'Ahmad Test']
        );
        $this->santriUser->syncRoles(['user']);
    }

    protected function makeCustomOrder(string $status = 'pending', ?int $courierId = null): Order
    {
        return Order::create([
            'user_id' => $this->santriUser->id,
            'canteen_id' => $this->canteen->id,
            'courier_id' => $courierId,
            'is_custom' => true,
            'custom_notes' => 'Titip beli buku tulis 2 pack',
            'status' => $status,
            'payment_status' => $status === 'pending' ? 'unpaid' : 'paid',
            'total_price' => 26000,
            'delivery_fee' => 3500,
            'admin_fee' => 2500,
            'delivery_location' => 'Asrama Majid 01',
        ]);
    }

    public function test_courier_can_list_peers(): void
    {
        $res = $this->actingAs($this->kurirA)->getJson('/api/courier/peers');
        $res->assertStatus(200);

        $ids = collect($res->json())->pluck('id');
        $this->assertTrue($ids->contains($this->kurirA->id));
        $this->assertTrue($ids->contains($this->kurirB->id));
    }

    public function test_custom_order_can_transfer_in_pending_processing_and_cancelled_without_forcing_status(): void
    {
        // 1. Status PENDING -> pindah dari Kurir A ke Kurir B, status tetap pending
        $pendingOrder = $this->makeCustomOrder('pending', $this->kurirA->id);
        $resPending = $this->actingAs($this->kurirA)
            ->putJson("/api/courier/orders/{$pendingOrder->id}/transfer-courier", [
                'courier_id' => $this->kurirB->id,
                'reason' => 'Satu arah dengan Kurir B',
            ]);

        $resPending->assertStatus(200);
        $pendingOrder->refresh();
        $this->assertEquals($this->kurirB->id, $pendingOrder->courier_id);
        $this->assertEquals('pending', $pendingOrder->status);

        // 2. Status PROCESSING -> Kurir B oper balik ke Kurir A, status tetap processing
        $processingOrder = $this->makeCustomOrder('processing', $this->kurirB->id);
        $processingOrder->update(['proof_of_purchase' => ['proff_kantin/test.jpg']]);

        $resProc = $this->actingAs($this->kurirB)
            ->putJson("/api/courier/orders/{$processingOrder->id}/transfer-courier", [
                'courier_id' => $this->kurirA->id,
                'reason' => 'Estafet antar ke asrama',
            ]);

        $resProc->assertStatus(200);
        $processingOrder->refresh();
        $this->assertEquals($this->kurirA->id, $processingOrder->courier_id);
        $this->assertEquals('processing', $processingOrder->status);

        $transferLog = OrderCourierTransfer::where('order_id', $processingOrder->id)->latest('id')->first();
        $this->assertNotNull($transferLog);
        $this->assertTrue($transferLog->had_purchase_proof);
        $this->assertEquals('processing', $transferLog->order_status_at_transfer);

        // 3. Status CANCELLED -> Admin bisa ganti kurir tanpa ubah status
        $cancelledOrder = $this->makeCustomOrder('cancelled', $this->kurirA->id);
        $resCancel = $this->actingAs($this->adminUser)
            ->putJson("/api/courier/orders/{$cancelledOrder->id}/transfer-courier", [
                'courier_id' => $this->kurirB->id,
                'reason' => 'Reassign cadangan',
            ]);

        $resCancel->assertStatus(200);
        $cancelledOrder->refresh();
        $this->assertEquals($this->kurirB->id, $cancelledOrder->courier_id);
        $this->assertEquals('cancelled', $cancelledOrder->status);
    }

    public function test_completed_custom_order_cannot_transfer_courier(): void
    {
        $completedOrder = $this->makeCustomOrder('completed', $this->kurirA->id);

        $resCourier = $this->actingAs($this->kurirA)
            ->putJson("/api/courier/orders/{$completedOrder->id}/transfer-courier", [
                'courier_id' => $this->kurirB->id,
            ]);
        $resCourier->assertStatus(400);

        $resAdmin = $this->actingAs($this->adminUser)
            ->putJson("/api/courier/orders/{$completedOrder->id}/transfer-courier", [
                'courier_id' => $this->kurirB->id,
            ]);
        $resAdmin->assertStatus(200);
        $this->assertEquals($this->kurirB->id, $completedOrder->fresh()->courier_id);
    }

    public function test_regular_order_is_rejected_from_custom_transfer_endpoint(): void
    {
        $regularOrder = Order::create([
            'user_id' => $this->santriUser->id,
            'canteen_id' => $this->canteen->id,
            'courier_id' => $this->kurirA->id,
            'is_custom' => false,
            'status' => 'processing',
            'payment_status' => 'paid',
            'total_price' => 15000,
            'delivery_fee' => 3000,
            'admin_fee' => 2000,
            'delivery_location' => 'Asrama 01',
        ]);

        $res = $this->actingAs($this->kurirA)
            ->putJson("/api/courier/orders/{$regularOrder->id}/transfer-courier", [
                'courier_id' => $this->kurirB->id,
            ]);

        $res->assertStatus(422);
    }

    public function test_unassign_to_free_queue_is_visible_to_other_couriers_and_claimable(): void
    {
        $order = $this->makeCustomOrder('processing', $this->kurirA->id);

        // Kurir A melepas ke antrean bebas
        $resRelease = $this->actingAs($this->kurirA)
            ->putJson("/api/courier/orders/{$order->id}/transfer-courier", [
                'courier_id' => null,
                'reason' => 'Motor penuh',
            ]);
        $resRelease->assertStatus(200);
        $this->assertNull($order->fresh()->courier_id);

        // Kurir B (meski bukan kurir toko tersebut) harus melihat pesanan khusus bebas ini
        $resList = $this->actingAs($this->kurirB)->getJson('/api/courier/orders');
        $resList->assertStatus(200);
        $this->assertTrue(collect($resList->json())->contains('id', $order->id));

        // Kurir B mengklaim untuk dirinya sendiri
        $resClaim = $this->actingAs($this->kurirB)
            ->putJson("/api/courier/orders/{$order->id}/transfer-courier", [
                'courier_id' => $this->kurirB->id,
            ]);
        $resClaim->assertStatus(200);
        $this->assertEquals($this->kurirB->id, $order->fresh()->courier_id);
    }

    public function test_non_holder_courier_cannot_transfer_complete_or_cancel_assigned_order(): void
    {
        $order = $this->makeCustomOrder('processing', $this->kurirA->id);

        $this->actingAs($this->kurirB)
            ->putJson("/api/courier/orders/{$order->id}/transfer-courier", [
                'courier_id' => $this->kurirB->id,
            ])
            ->assertStatus(403);

        $this->actingAs($this->kurirB)
            ->postJson("/api/courier/orders/{$order->id}/complete")
            ->assertStatus(403);

        $this->actingAs($this->kurirB)
            ->putJson("/api/courier/orders/{$order->id}/cancel")
            ->assertStatus(403);
    }

    public function test_admin_status_update_does_not_overwrite_custom_order_courier(): void
    {
        // Pesanan khusus dipegang Kurir B (bukan kurir canteen_couriers) saat pending
        $order = $this->makeCustomOrder('pending', $this->kurirB->id);

        // Admin memverifikasi bayar (otomatis pindah pending -> processing) tanpa kirim courier_id baru
        $res = $this->actingAs($this->adminUser)
            ->putJson("/api/admin/orders/{$order->id}/status", [
                'payment_status' => 'paid',
            ]);

        $res->assertStatus(200);
        $order->refresh();
        $this->assertEquals('processing', $order->status);
        $this->assertEquals($this->kurirB->id, $order->courier_id);
    }
}
