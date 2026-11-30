<?php

namespace Tests\Feature;

use Tests\TestCase;
use App\Domains\Auth\User;
use App\Domains\Canteen\Canteen;
use App\Domains\Canteen\Order;
use App\Domains\Canteen\Services\SmartPriceHistoryService;
use Illuminate\Foundation\Testing\DatabaseTransactions;

class SmartPriceHistoryTest extends TestCase
{
    use DatabaseTransactions;

    protected User $user;
    protected Canteen $canteen;

    protected function setUp(): void
    {
        parent::setUp();

        $this->user = User::first() ?? User::factory()->create();
        $this->canteen = Canteen::first() ?? Canteen::factory()->create();
    }

    public function test_smart_price_history_finds_exact_and_fuzzy_items(): void
    {
        // 1. Buat pesanan khusus sebelumnya yang sudah diset harganya
        // Total price: Rp 18.000 (Produk: 12.000, Del: 3.500, Adm: 2.500)
        $pastOrder = Order::create([
            'user_id' => $this->user->id,
            'canteen_id' => $this->canteen->id,
            'status' => 'completed',
            'payment_status' => 'paid',
            'is_custom' => true,
            'custom_notes' => '[Toko: Bebas / Dipilihkan Kantin] Nescafe yang neslo (Estimasi Anggaran: Rp 12.000)',
            'custom_items' => [
                ['item' => 'Nescafe yang neslo', 'quantity' => 1, 'unit' => 'pcs']
            ],
            'total_price' => 18000,
            'delivery_fee' => 3500,
            'admin_fee' => 2500,
            'delivery_location' => 'Asmah/Kamar 01',
        ]);

        $service = app(SmartPriceHistoryService::class);

        // 2. Santri baru memesan dengan variasi kalimat
        $result = $service->findLatestPrice('Tolong belikan nescafe neslo ya kak', null, 999999);

        $this->assertTrue($result['found']);
        $this->assertEquals(12000, $result['product_price']);
        $this->assertEquals('Rp 12.000', $result['formatted_price']);
        $this->assertStringContainsString('Barang ini terakhir dibeli seharga Rp 12.000', $result['system_note']);
    }

    public function test_order_model_accessor_includes_price_history(): void
    {
        // Pastikan pesanan acuan ada di database
        $pastOrder = Order::create([
            'user_id' => $this->user->id,
            'canteen_id' => $this->canteen->id,
            'status' => 'completed',
            'payment_status' => 'paid',
            'is_custom' => true,
            'custom_notes' => 'Roti Aoka Coklat 5 bungkus',
            'total_price' => 21000, // Produk 15.000 + 3500 + 2500
            'delivery_fee' => 3500,
            'admin_fee' => 2500,
            'delivery_location' => 'Asmah/Kamar 02',
        ]);

        // Buat pesanan baru yang belum diset harga
        $newOrder = Order::create([
            'user_id' => $this->user->id,
            'canteen_id' => $this->canteen->id,
            'status' => 'pending',
            'payment_status' => 'unpaid',
            'is_custom' => true,
            'custom_notes' => 'Titip beli roti aoka cokelat',
            'total_price' => 0,
            'delivery_fee' => 3500,
            'admin_fee' => 2500,
            'delivery_location' => 'Asmah/Kamar 03',
        ]);

        $newOrderJson = $newOrder->toArray();

        $this->assertArrayHasKey('price_history', $newOrderJson);
        $this->assertNotNull($newOrderJson['price_history']);
        $this->assertTrue($newOrderJson['price_history']['found']);
        $this->assertEquals(15000, $newOrderJson['price_history']['product_price']);
        $this->assertEquals('Rp 15.000', $newOrderJson['price_history']['formatted_price']);
    }
}
