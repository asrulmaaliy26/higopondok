<?php

namespace App\Domains\Canteen\Controllers;

use App\Http\Controllers\Controller;
use Illuminate\Http\Request;
use App\Domains\Canteen\Order;
use App\Domains\Canteen\OrderCourierTransfer;
use App\Domains\Canteen\OrderItem;
use App\Domains\Canteen\Canteen;
use App\Domains\Canteen\Product;
use App\Domains\Canteen\Requests\TransferCustomOrderCourierRequest;
use App\Domains\Canteen\Resources\OrderCourierTransferResource;
use App\Domains\Auth\User;
use App\Domains\Auth\WalletTransaction;
use App\Domains\Admin\ActivityLog;
use App\Domains\Canteen\Services\WhatsAppNotificationService;
use Illuminate\Support\Facades\DB;

class OrderController extends Controller
{
    // For Users: Create an order
    public function store(Request $request)
    {
        $request->validate([
            'canteen_id' => 'required|exists:canteens,id',
            'is_custom' => 'nullable|boolean',
            'custom_notes' => 'required_if:is_custom,true|nullable|string',
            'items' => 'required_unless:is_custom,true|array',
            'items.*.product_id' => 'required_with:items|exists:products,id',
            'items.*.quantity' => 'required_with:items|integer|min:1',
            'delivery_location' => 'nullable|string',
        ]);

        $canteen = Canteen::findOrFail($request->canteen_id);
        $isCustom = (bool) $request->is_custom;
        if (!$canteen->is_open && !$isCustom) {
            $openTime = $canteen->open_time ? substr($canteen->open_time, 0, 5) : '07:00';
            $closeTime = $canteen->close_time ? substr($canteen->close_time, 0, 5) : '17:00';
            return response()->json([
                'message' => "Maaf, Toko '{$canteen->name}' saat ini sedang tutup. Pemesanan hanya dapat dilakukan saat jam operasional toko buka ({$openTime} - {$closeTime} WIB)."
            ], 400);
        }

        $user = $request->user();
        $orderFor = $request->input('order_for', ($user->is_teacher ? 'guru' : 'santri'));
        $isPriority = ($orderFor === 'guru' || (bool)$user->is_teacher);

        // Check if Profile is complete
        if ($user->is_teacher && $orderFor === 'guru') {
            if (empty($user->phone) || empty($user->niy) || empty($user->teacher_unit)) {
                return response()->json([
                    'message' => 'Profil Guru / Staff belum lengkap. Pastikan No. WhatsApp, NIY, dan Unit (SMP/MA/MI/RA/Kampus) sudah diisi di halaman Profil.',
                    'error_code' => 'INCOMPLETE_TEACHER_PROFILE'
                ], 403);
            }
        } else {
            if (empty($user->santri_name) || empty($user->santri_room) || empty($user->santri_class) || empty($user->santri_level)) {
                return response()->json([
                    'message' => 'Profil belum lengkap. Silakan isi Nama Santri, Asrama, Kelas, dan Jenjang terlebih dahulu di halaman Profil.',
                    'error_code' => 'INCOMPLETE_PROFILE'
                ], 403);
            }
        }

        $defaultLocation = ($orderFor === 'guru') 
            ? ($request->delivery_location ?: ('Ruang Guru / Kantor ' . ($user->teacher_unit ?: 'Yayasan')))
            : ($request->delivery_location ?: ($user->santri_room ?: 'Kamar Santri'));

        try {
            DB::beginTransaction();

            $isCustom = (bool) $request->is_custom;

            if ($isCustom) {
                $pricing = Order::getPricingConfig();
                $base_delivery_fee = $pricing['custom_delivery_fee']; // 3500
                $admin_fee = $pricing['custom_admin_fee'];           // 2500

                // Parse catatan bebas titip beli menjadi checklist terstruktur
                $parser = app(\App\Domains\Canteen\Services\CustomOrderParserService::class);
                $customItems = $parser->parseNotes($request->custom_notes);

                $order = Order::create([
                    'checkout_id' => $request->checkout_id ?: ('CHK-' . date('Ymd') . '-' . strtoupper(\Illuminate\Support\Str::random(6))),
                    'user_id' => $user->id,
                    'canteen_id' => $canteen->id,
                    'courier_id' => null,
                    'is_custom' => true,
                    'custom_notes' => $request->custom_notes,
                    'custom_items' => $customItems,
                    'status' => 'processing',
                    'payment_status' => 'unpaid',
                    'total_price' => 0, // Pending canteen setting price
                    'admin_fee' => $admin_fee,
                    'delivery_fee' => $base_delivery_fee,
                    'delivery_location' => $defaultLocation,
                    'order_for' => $orderFor,
                    'is_priority' => $isPriority,
                    'recipient_santri_name' => $user->is_teacher ? $user->name : ($user->santri_name ?: $user->name),
                    'recipient_santri_room' => $user->is_teacher ? ($user->teacher_unit ?: $defaultLocation) : ($user->santri_room ?: $defaultLocation),
                    'recipient_santri_class' => $user->is_teacher ? null : $user->santri_class,
                    'recipient_santri_level' => $user->is_teacher ? null : $user->santri_level,
                    'recipient_phone' => $user->phone,
                ]);

                DB::commit();

                return response()->json([
                    'message' => 'Pesanan khusus berhasil dibuat dan langsung masuk antrean pengantaran (Diproses). Menunggu penetapan harga & pembayaran.',
                    'order' => $order
                ], 201);
            }

            $total_price = 0;
            
            // Hitung tarif ongkir & admin berdasarkan kuantitas + urutan user di toko ini hari ini
            $totalQuantity = collect($request->items)->sum('quantity');
            $today = now('Asia/Jakarta')->format('Y-m-d');
            $userIndex = Order::getUserDailyIndex($user->id, $canteen->id, $today);
            $fees = Order::calculateUserRankedFees($totalQuantity, $userIndex, $canteen);
            $delivery_fee = $fees['delivery_fee'];
            $admin_fee    = $fees['admin_fee'];

            $orderNotes = !empty($request->order_notes) ? trim($request->order_notes) : null;
            $customNotes = $request->custom_notes ?: ($orderNotes ?: null);

            $order = Order::create([
                'checkout_id' => $request->checkout_id ?: ('CHK-' . date('Ymd') . '-' . strtoupper(\Illuminate\Support\Str::random(6))),
                'user_id' => $user->id,
                'canteen_id' => $canteen->id,
                'courier_id' => null,
                'is_custom' => false,
                'custom_notes' => $customNotes,
                'order_notes' => $orderNotes,
                'status' => 'pending',
                'payment_status' => 'unpaid',
                'total_price' => 0, // Will update below
                'admin_fee' => $admin_fee,
                'delivery_fee' => $delivery_fee,
                'delivery_location' => $defaultLocation,
                'order_for' => $orderFor,
                'is_priority' => $isPriority,
                'recipient_santri_name' => $user->is_teacher ? $user->name : ($user->santri_name ?: $user->name),
                'recipient_santri_room' => $user->is_teacher ? ($user->teacher_unit ?: $defaultLocation) : ($user->santri_room ?: $defaultLocation),
                'recipient_santri_class' => $user->is_teacher ? null : $user->santri_class,
                'recipient_santri_level' => $user->is_teacher ? null : $user->santri_level,
                'recipient_phone' => $user->phone,
            ]);

            $subtotal_items = 0;

            foreach ($request->items as $item) {
                $product = Product::findOrFail($item['product_id']);
                
                // Ensure product belongs to the requested canteen
                if ($product->canteen_id !== $canteen->id) {
                    throw new \Exception("Product {$product->name} does not belong to this canteen.");
                }
                
                if (!$product->is_available) {
                    throw new \Exception("Maaf, produk {$product->name} sedang habis.");
                }

                $extraPrice = isset($item['extra_price']) ? max(0, (float)$item['extra_price']) : 0;
                $price = ($product->discount_price ?: $product->price) + $extraPrice;
                $subtotal = $price * $item['quantity'];

                OrderItem::create([
                    'order_id' => $order->id,
                    'product_id' => $product->id,
                    'quantity' => $item['quantity'],
                    'price' => $price,
                    'subtotal' => $subtotal,
                    'notes' => isset($item['notes']) ? $item['notes'] : null,
                ]);

                $subtotal_items += $subtotal;
                
                // Update sold_count and stock (stock is active order counter)
                $product->increment('sold_count', $item['quantity']);
                $product->increment('stock', $item['quantity']);
            }

            // Cek dan terapkan voucher jika diklaim user
            $appliedVoucherId = $request->voucher_id ?? null;
            $voucherDiscount = 0;
            $userVoucherRecord = null;

            if ($appliedVoucherId) {
                $userVoucher = \App\Domains\Canteen\UserVoucher::with('voucher')
                    ->where('user_id', $user->id)
                    ->where('voucher_id', $appliedVoucherId)
                    ->where('is_used', false)
                    ->first();

                if ($userVoucher && $userVoucher->voucher && $userVoucher->voucher->is_active && !$userVoucher->voucher->isExpired()) {
                    $voucher = $userVoucher->voucher;
                    if ($subtotal_items >= $voucher->min_purchase) {
                        if (!$voucher->canteen_id || $voucher->canteen_id === $canteen->id) {
                            if ($voucher->discount_type === 'admin_fee') {
                                $voucherDiscount = min($admin_fee, $voucher->discount_amount);
                                $admin_fee -= $voucherDiscount;
                            } elseif ($voucher->discount_type === 'delivery_fee') {
                                $voucherDiscount = min($delivery_fee, $voucher->discount_amount);
                                $delivery_fee -= $voucherDiscount;
                            } elseif ($voucher->discount_type === 'product_discount') {
                                $voucherDiscount = min($subtotal_items, $voucher->discount_amount);
                                $subtotal_items -= $voucherDiscount;
                            }
                            $userVoucherRecord = $userVoucher;
                        }
                    }
                }
            }

            $total_price = $subtotal_items + $delivery_fee + $admin_fee;

            $order->update([
                'total_price' => $total_price,
                'admin_fee' => $admin_fee,
                'delivery_fee' => $delivery_fee,
                'voucher_id' => $userVoucherRecord ? $userVoucherRecord->voucher_id : null,
                'voucher_discount' => $voucherDiscount,
            ]);

            if ($userVoucherRecord) {
                $userVoucherRecord->update([
                    'is_used' => true,
                    'used_at' => now(),
                    'order_id' => $order->id,
                ]);
            }

            DB::commit();

            $whatsappNumber = $canteen->whatsapp_number;
            // Format WA number to start with 62 if it starts with 0
            if (strpos($whatsappNumber, '0') === 0) {
                $whatsappNumber = '62' . substr($whatsappNumber, 1);
            }

            $message = "Halo, saya memesan makanan melalui Aplikasi Higo Pondok.%0AOrder ID: #" . $order->id . "%0ATotal: Rp " . number_format($order->total_price, 0, ',', '.') . "%0AMohon konfirmasinya.";
            $wa_url = "https://wa.me/{$whatsappNumber}?text={$message}";

            return response()->json([
                'message' => 'Pesanan berhasil dibuat',
                'order' => $order->load(['items.product', 'voucher']),
                'wa_url' => $wa_url
            ], 201);

        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json(['message' => 'Gagal membuat pesanan', 'error' => $e->getMessage()], 500);
        }
    }

    /**
     * Batch Checkout untuk Multi-Toko dalam 1 Keranjang
     */
    public function batchStore(Request $request)
    {
        $user = $request->user();
        $orderFor = $request->input('order_for', ($user->is_teacher ? 'guru' : 'santri'));
        $isPriority = ($orderFor === 'guru' || (bool)$user->is_teacher);

        if ($user->is_teacher && $orderFor === 'guru') {
            if (empty($user->phone) || empty($user->niy) || empty($user->teacher_unit)) {
                return response()->json([
                    'message' => 'Profil Guru / Staff Anda belum lengkap. Silakan lengkapi No. WhatsApp, NIY, dan Unit (SMP/MA/MI/RA/Kampus) di halaman Profil sebelum checkout.',
                    'error_code' => 'INCOMPLETE_TEACHER_PROFILE'
                ], 403);
            }
        } else {
            if (empty($user->phone) || empty($user->santri_name) || empty($user->santri_room) || empty($user->santri_class) || empty($user->santri_level)) {
                return response()->json([
                    'message' => 'Profil santri Anda belum lengkap. Silakan lengkapi data profil (No. HP, Nama Santri, Kamar/Asrama, Kelas, Jenjang) sebelum membuat pesanan.',
                    'error_code' => 'INCOMPLETE_PROFILE'
                ], 403);
            }
        }

        $defaultLocation = ($orderFor === 'guru') 
            ? ($request->delivery_location ?: ('Ruang Guru / Kantor ' . ($user->teacher_unit ?: 'Yayasan')))
            : ($request->delivery_location ?: ($user->santri_room ?: 'Kamar Santri'));

        $request->validate([
            'delivery_location' => 'nullable|string|max:255',
            'canteens' => 'required|array|min:1',
            'canteens.*.canteen_id' => 'required|exists:canteens,id',
            'canteens.*.items' => 'required|array|min:1',
            'canteens.*.items.*.product_id' => 'required|exists:products,id',
            'canteens.*.items.*.quantity' => 'required|integer|min:1',
        ]);

        $checkoutId = 'CHK-' . date('Ymd') . '-' . strtoupper(\Illuminate\Support\Str::random(6));
        $createdOrders = [];
        $grandTotal = 0;
        $appliedVoucherIds = [];

        DB::beginTransaction();
        try {
            foreach ($request->canteens as $cData) {
                $canteen = Canteen::findOrFail($cData['canteen_id']);

                if (!$canteen->is_open) {
                    throw new \Exception("Maaf, kantin '{$canteen->name}' sedang tutup. Tidak dapat membuat pesanan.");
                }

                // Hitung tarif ongkir & admin per kantin berdasarkan kuantitas + urutan user hari ini
                $totalQuantity = collect($cData['items'])->sum('quantity');
                $today = now('Asia/Jakarta')->format('Y-m-d');
                $userIndex = Order::getUserDailyIndex($user->id, $canteen->id, $today);
                $fees = Order::calculateUserRankedFees($totalQuantity, $userIndex, $canteen);
                $delivery_fee = $fees['delivery_fee'];
                $admin_fee    = $fees['admin_fee'];

                $orderNotes = !empty($request->order_notes) ? trim($request->order_notes) : (!empty($cData['order_notes']) ? trim($cData['order_notes']) : null);
                $customNotes = !empty($cData['custom_notes']) ? trim($cData['custom_notes']) : null;

                $order = Order::create([
                    'checkout_id' => $checkoutId,
                    'user_id' => $user->id,
                    'canteen_id' => $canteen->id,
                    'courier_id' => null,
                    'is_custom' => false,
                    'custom_notes' => $customNotes,
                    'order_notes' => $orderNotes,
                    'status' => 'pending',
                    'payment_status' => 'unpaid',
                    'total_price' => 0,
                    'admin_fee' => $admin_fee,
                    'delivery_fee' => $delivery_fee,
                    'delivery_location' => $defaultLocation,
                    'order_for' => $orderFor,
                    'is_priority' => $isPriority,
                    'recipient_santri_name' => $user->is_teacher ? $user->name : ($user->santri_name ?: $user->name),
                    'recipient_santri_room' => $user->is_teacher ? ($user->teacher_unit ?: $defaultLocation) : ($user->santri_room ?: $defaultLocation),
                    'recipient_santri_class' => $user->is_teacher ? null : $user->santri_class,
                    'recipient_santri_level' => $user->is_teacher ? null : $user->santri_level,
                    'recipient_phone' => $user->phone,
                ]);

                $subtotal_items = 0;
                foreach ($cData['items'] as $item) {
                    $product = Product::findOrFail($item['product_id']);
                    if ($product->canteen_id !== $canteen->id) {
                        throw new \Exception("Produk {$product->name} bukan milik kantin {$canteen->name}.");
                    }
                    if (!$product->is_available) {
                        throw new \Exception("Maaf, produk {$product->name} sedang habis.");
                    }

                    $extraPrice = isset($item['extra_price']) ? max(0, (float)$item['extra_price']) : 0;
                    $price = ($product->discount_price ?: $product->price) + $extraPrice;
                    $subtotal = $price * $item['quantity'];

                    OrderItem::create([
                        'order_id' => $order->id,
                        'product_id' => $product->id,
                        'quantity' => $item['quantity'],
                        'price' => $price,
                        'subtotal' => $subtotal,
                        'notes' => $item['notes'] ?? null,
                    ]);

                    $subtotal_items += $subtotal;
                    $product->increment('sold_count', $item['quantity']);
                    $product->increment('stock', $item['quantity']);
                }

                // Cek dan terapkan voucher jika diklaim user
                $appliedVoucherId = $cData['voucher_id'] ?? $request->voucher_id ?? null;
                $voucherDiscount = 0;
                $userVoucherRecord = null;

                if ($appliedVoucherId && !in_array($appliedVoucherId, $appliedVoucherIds)) {
                    $userVoucher = \App\Domains\Canteen\UserVoucher::with('voucher')
                        ->where('user_id', $user->id)
                        ->where('voucher_id', $appliedVoucherId)
                        ->where('is_used', false)
                        ->first();

                    if ($userVoucher && $userVoucher->voucher && $userVoucher->voucher->is_active && !$userVoucher->voucher->isExpired()) {
                        $voucher = $userVoucher->voucher;
                        if ($subtotal_items >= $voucher->min_purchase) {
                            if (!$voucher->canteen_id || $voucher->canteen_id === $canteen->id) {
                                if ($voucher->discount_type === 'admin_fee') {
                                    $voucherDiscount = min($admin_fee, $voucher->discount_amount);
                                    $admin_fee -= $voucherDiscount;
                                } elseif ($voucher->discount_type === 'delivery_fee') {
                                    $voucherDiscount = min($delivery_fee, $voucher->discount_amount);
                                    $delivery_fee -= $voucherDiscount;
                                } elseif ($voucher->discount_type === 'product_discount') {
                                    $voucherDiscount = min($subtotal_items, $voucher->discount_amount);
                                    $subtotal_items -= $voucherDiscount;
                                }
                                $userVoucherRecord = $userVoucher;
                                $appliedVoucherIds[] = $appliedVoucherId;
                            }
                        }
                    }
                }

                $orderTotal = $subtotal_items + $delivery_fee + $admin_fee;
                $order->update([
                    'total_price' => $orderTotal,
                    'delivery_fee' => $delivery_fee,
                    'admin_fee' => $admin_fee,
                    'voucher_id' => $userVoucherRecord ? $userVoucherRecord->voucher_id : null,
                    'voucher_discount' => $voucherDiscount,
                ]);

                if ($userVoucherRecord) {
                    $userVoucherRecord->update([
                        'is_used' => true,
                        'used_at' => now(),
                        'order_id' => $order->id,
                    ]);
                }

                $grandTotal += $orderTotal;

                $createdOrders[] = $order->load(['canteen', 'items.product', 'voucher']);
            }

            // Cek Batas Limit Belanja Harian Santri (jika diaktifkan oleh wali)
            $dailyLimit = (float) ($user->santri_daily_limit ?? 0);
            if ($dailyLimit > 0) {
                $todayDateStr = now('Asia/Jakarta')->toDateString();
                $alreadySpentToday = (float) Order::where('user_id', $user->id)
                    ->whereDate('created_at', $todayDateStr)
                    ->whereNotIn('status', ['cancelled'])
                    ->where('checkout_id', '!=', $checkoutId)
                    ->sum('total_price');
                if (($alreadySpentToday + $grandTotal) > $dailyLimit) {
                    $sisaLimit = max(0, $dailyLimit - $alreadySpentToday);
                    throw new \Exception("Melebihi batas jajan harian santri (Limit: Rp " . number_format($dailyLimit, 0, ',', '.') . ", Sisa hari ini: Rp " . number_format($sisaLimit, 0, ',', '.') . ").");
                }
            }

            // Jika memilih pembayaran langsung via Higo Wallet
            if ($request->input('payment_method') === 'wallet' && $grandTotal > 0) {
                $lockedUser = User::where('id', $user->id)->lockForUpdate()->firstOrFail();
                if ((float) ($lockedUser->balance ?? 0) < $grandTotal) {
                    throw new \Exception("Saldo Higo Wallet tidak mencukupi (Saldo: Rp " . number_format((float) $lockedUser->balance, 0, ',', '.') . ", Total: Rp " . number_format($grandTotal, 0, ',', '.') . ").");
                }
                $before = (float) $lockedUser->balance;
                $after = $before - $grandTotal;
                $lockedUser->balance = $after;
                $lockedUser->save();

                WalletTransaction::create([
                    'user_id' => $lockedUser->id,
                    'type' => 'payment',
                    'amount' => $grandTotal,
                    'balance_before' => $before,
                    'balance_after' => $after,
                    'status' => 'completed',
                    'order_id' => $createdOrders[0]->id ?? null,
                    'description' => "Pembayaran Pesanan Checkout {$checkoutId}",
                ]);

                Order::where('checkout_id', $checkoutId)->update([
                    'payment_status' => 'paid',
                ]);
                foreach ($createdOrders as $co) {
                    $co->payment_status = 'paid';
                }
            }

            DB::commit();

            if (!empty($createdOrders)) {
                WhatsAppNotificationService::notifyOrderCreated($createdOrders[0], $checkoutId, $grandTotal);
            }

            return response()->json([
                'message' => $request->input('payment_method') === 'wallet'
                    ? 'Pesanan berhasil dibuat & langsung lunas via Saldo Higo Wallet!'
                    : 'Pesanan berhasil dibuat untuk semua toko dalam 1 checkout!',
                'checkout_id' => $checkoutId,
                'grand_total' => $grandTotal,
                'orders' => $createdOrders
            ], 201);
        } catch (\Exception $e) {
            DB::rollBack();
            return response()->json([
                'message' => 'Gagal membuat pesanan batch.',
                'error' => $e->getMessage()
            ], 400);
        }
    }

    private function getActiveCanteen(Request $request)
    {
        $canteenId = $request->query('canteen_id') ?? $request->input('canteen_id');
        $user = $request->user();
        if ($user && ($user->hasRole('admin') || $user->hasRole('super_admin'))) {
            if ($canteenId && $canteenId !== 'all') {
                return Canteen::find($canteenId);
            }
            return Canteen::first();
        }
        if ($canteenId && $canteenId !== 'all') {
            return $request->user()->canteens()->where('id', $canteenId)->first();
        }
        return $request->user()->canteens()->first();
    }

    private function findCanteenOrder(Request $request, $id, $lock = false)
    {
        $user = $request->user();
        $query = Order::with(['canteen', 'user', 'items.product', 'courier']);
        
        if ($lock) {
            $query->lockForUpdate();
        }

        if ($user->hasRole('admin') || $user->hasRole('super_admin')) {
            return $query->findOrFail($id);
        }

        $userCanteenIds = $user->canteens()->pluck('id');
        if ($userCanteenIds->isEmpty()) {
            abort(404, 'Anda belum memiliki kantin');
        }

        return $query->whereIn('canteen_id', $userCanteenIds)->findOrFail($id);
    }

    // For Canteen: View orders
    public function canteenOrders(Request $request)
    {
        $canteenId = $request->query('canteen_id') ?? $request->input('canteen_id');
        
        $query = Order::select([
                'id',
                'checkout_id',
                'user_id',
                'canteen_id',
                'total_price',
                'admin_fee',
                'delivery_fee',
                'status',
                'payment_status',
                'courier_id',
                'delivery_location',
                'order_for',
                'is_priority',
                'voucher_id',
                'voucher_discount',
                'proof_of_delivery',
                'proof_of_purchase',
                'proof_of_payment',
                'is_courier_paid_by_canteen',
                'proof_courier_paid',
                'custom_notes',
                'is_custom',
                'recipient_santri_name',
                'recipient_santri_room',
                'recipient_santri_class',
                'recipient_santri_level',
                'recipient_phone',
                'created_at',
                'updated_at',
            ])
            ->with([
                'user:id,name,santri_name,santri_room,santri_class,santri_level,santri_dietary_notes,santri_daily_limit,phone,is_teacher,niy,teacher_unit',
                'items:id,order_id,product_id,quantity,price,subtotal,notes',
                'items.product:id,name,price,discount_price,hpp,image',
                'courier:id,name,phone',
                'voucher:id,code,title,discount_type,discount_amount',
                'canteen:id,name,user_id',
                'canteen.user:id,name,phone',
                'canteen.couriers:users.id,users.name'
            ])
            ->orderBy('created_at', 'desc');

        $isAdmin = $request->user()->hasRole('admin') || $request->user()->hasRole('super_admin');

        if ($canteenId && $canteenId !== 'all') {
            if (!$isAdmin) {
                // Check if user owns this canteen
                $owns = $request->user()->canteens()->where('id', $canteenId)->exists();
                if (!$owns) {
                    return response()->json(['message' => 'Anda tidak memiliki akses ke kantin ini'], 403);
                }
            }
            $query->where('canteen_id', $canteenId);
        } else {
            if (!$isAdmin) {
                // Fetch for all canteens owned by user
                $canteenIds = $request->user()->canteens()->pluck('id');
                if ($canteenIds->isEmpty()) {
                    return response()->json([]);
                }
                $query->whereIn('canteen_id', $canteenIds);
            }
        }

        $startDate = $request->query('start_date');
        $endDate = $request->query('end_date');
        $period = $request->query('period');
        
        if ($startDate && $endDate) {
            $start = \Illuminate\Support\Carbon::parse($startDate, 'Asia/Jakarta')->startOfDay();
            $end = \Illuminate\Support\Carbon::parse($endDate, 'Asia/Jakarta')->endOfDay();
            $query->whereBetween('created_at', [$start, $end]);
        } elseif ($period && $period !== 'all') {
            $query->filterPeriod($period);
        }

        $orders = $query->get();

        return response()->json($orders);
    }

    // For Canteen: Update order payment status
    public function updatePaymentStatus(Request $request, $id)
    {
        $order = $this->findCanteenOrder($request, $id);
        
        if ($order->status === 'cancelled') {
            return response()->json(['message' => 'Pesanan yang telah dibatalkan tidak dapat diubah status pembayarannya.'], 422);
        }

        $request->validate([
            'payment_status' => 'required|in:unpaid,waiting_confirmation,paid',
        ]);

        $paymentStatus = $request->payment_status;
        $prevPaymentStatus = $order->payment_status;
        $now = now('Asia/Jakarta');

        $order->payment_status = $paymentStatus;
        if (in_array($paymentStatus, ['paid', 'waiting_confirmation'])) {
            $isNotToday = !\Illuminate\Support\Carbon::parse($order->created_at, 'Asia/Jakarta')->isToday();
            if ($prevPaymentStatus === 'unpaid' || $isNotToday) {
                $order->created_at = $now;
                $order->items()->update(['created_at' => $now]);
            }
        }

        // Jika pembayaran LUNAS dan status pesanan masih pending, otomatis lanjutkan ke processing & kurir
        if ($paymentStatus === 'paid') {
            // Sinkronkan dan upload berkas bukti lokal ke Google Drive begitu status pembayaran sah Lunas
            $this->syncProofToGoogleDrive($order, 'proof_of_payment');

            if ($order->status === 'pending') {
                $order->status = 'processing';
                if (!$order->courier_id) {
                    $assignedCourierId = DB::table('canteen_couriers')
                        ->where('canteen_id', $order->canteen_id)
                        ->value('courier_id');
                    if (!$assignedCourierId) {
                        $assignedCourierId = \App\Domains\Auth\User::role('kurir')->value('id');
                    }
                    if ($assignedCourierId) {
                        $order->courier_id = $assignedCourierId;
                    }
                }
            }
        }


        $order->save();

        // Jika memiliki checkout_id, sinkronkan status pembayaran HANYA untuk pesanan di kantin yang sama (toko lain tidak ikut)
        if (!empty($order->checkout_id)) {
            $linkedOrders = Order::where('checkout_id', $order->checkout_id)
                ->where('id', '!=', $order->id)
                ->where('canteen_id', $order->canteen_id)
                ->get();
            foreach ($linkedOrders as $linked) {
                $linked->payment_status = $paymentStatus;
                if (in_array($paymentStatus, ['paid', 'waiting_confirmation'])) {
                    $isLinkedNotToday = !\Illuminate\Support\Carbon::parse($linked->created_at, 'Asia/Jakarta')->isToday();
                    if ($prevPaymentStatus === 'unpaid' || $isLinkedNotToday) {
                        $linked->created_at = $now;
                        $linked->items()->update(['created_at' => $now]);
                    }
                }
                $linked->save();
            }
        }

        $msg = $request->payment_status === 'paid' 
            ? 'Pembayaran berhasil divalidasi dan ditandai Lunas!' 
            : ($request->payment_status === 'waiting_confirmation' 
                ? 'Status pembayaran diubah ke Menunggu Validasi' 
                : 'Status pembayaran diubah ke Belum Bayar');

        return response()->json([
            'message' => $msg, 
            'order' => $order->load(['canteen', 'user', 'items.product', 'courier'])
        ]);
    }

    // For Canteen: Batch Update order status (Lanjutkan Semua / Selesaikan Semua / Tolak Semua / Jadwalkan Besok)
    public function batchUpdateOrderStatus(Request $request)
    {
        $request->validate([
            'order_ids' => 'required|array|min:1',
            'order_ids.*' => 'integer',
            'status' => 'required|in:pending,processing,completed,cancelled',
            'target_date' => 'nullable|date',
        ]);

        $user = $request->user();
        $status = $request->status;

        return DB::transaction(function () use ($request, $user, $status) {
            $query = Order::with(['canteen', 'user', 'items.product', 'courier'])
                ->whereIn('id', $request->order_ids)
                ->lockForUpdate();

            if (!$user->hasRole('admin') && !$user->hasRole('super_admin')) {
                $userCanteenIds = $user->canteens()->pluck('id');
                if ($userCanteenIds->isEmpty()) {
                    return response()->json(['message' => 'Anda belum memiliki kantin'], 403);
                }
                $query->whereIn('canteen_id', $userCanteenIds);
            }

            $orders = $query->get();
            $updatedOrders = [];
            $skippedOrders = [];

            $targetDate = null;
            if ($request->filled('target_date')) {
                $targetDate = \Illuminate\Support\Carbon::parse($request->target_date, 'Asia/Jakarta');
                if (strlen($request->target_date) <= 10) {
                    $targetDate = $targetDate->setTime(\Illuminate\Support\Carbon::now('Asia/Jakarta')->hour, \Illuminate\Support\Carbon::now('Asia/Jakarta')->minute, \Illuminate\Support\Carbon::now('Asia/Jakarta')->second);
                }
            }

            foreach ($orders as $order) {
                if ($status === 'processing') {
                    $canteen = $order->canteen;
                    $assignedCouriers = DB::table('canteen_couriers')
                        ->where('canteen_id', $order->canteen_id)
                        ->pluck('courier_id')
                        ->toArray();

                    if (empty($assignedCouriers)) {
                        $skippedOrders[] = [
                            'id' => $order->id,
                            'canteen_id' => $order->canteen_id,
                            'canteen_name' => $canteen ? $canteen->name : "Toko #{$order->canteen_id}",
                            'reason' => 'Toko belum memiliki kurir yang ditugaskan oleh Admin.'
                        ];
                        continue;
                    }

                    if (!$order->courier_id) {
                        $order->courier_id = $assignedCouriers[0];
                    }
                }

                $prevStatus = $order->status;
                if (in_array($prevStatus, ['pending', 'processing']) && $status === 'cancelled') {
                    foreach ($order->items as $item) {
                        if ($item->product) {
                            $item->product->decrement('stock', $item->quantity);
                            $item->product->decrement('sold_count', $item->quantity);
                        }
                    }
                    if ($order->voucher_id) {
                        \App\Domains\Canteen\UserVoucher::where('user_id', $order->user_id)
                            ->where('voucher_id', $order->voucher_id)
                            ->where('order_id', $order->id)
                            ->update(['is_used' => false, 'used_at' => null, 'order_id' => null]);
                    }
                } elseif ($prevStatus === 'cancelled' && in_array($status, ['pending', 'processing'])) {
                    foreach ($order->items as $item) {
                        if ($item->product) {
                            $item->product->increment('stock', $item->quantity);
                            $item->product->increment('sold_count', $item->quantity);
                        }
                    }
                    if ($order->voucher_id) {
                        \App\Domains\Canteen\UserVoucher::where('user_id', $order->user_id)
                            ->where('voucher_id', $order->voucher_id)
                            ->update(['is_used' => true, 'used_at' => now(), 'order_id' => $order->id]);
                    }
                }

                $updateData = [
                    'status' => $status,
                    'courier_id' => $order->courier_id
                ];

                if ($targetDate) {
                    $updateData['created_at'] = $targetDate;
                    $order->items()->update(['created_at' => $targetDate]);
                }

                $order->update($updateData);

                $updatedOrders[] = $order->load(['canteen.couriers:users.id,users.name', 'user', 'items.product', 'courier']);
            }

            $successCount = count($updatedOrders);
            $skippedCount = count($skippedOrders);

            if ($successCount > 0 && $skippedCount === 0) {
                $message = 'Status semua pesanan berhasil diperbarui!';
            } elseif ($successCount > 0 && $skippedCount > 0) {
                $skippedNames = implode(', ', array_unique(array_column($skippedOrders, 'canteen_name')));
                $message = "{$successCount} pesanan berhasil diproses. Namun toko {$skippedNames} belum memiliki kurir yang ditugaskan Admin.";
            } elseif ($successCount === 0 && $skippedCount > 0) {
                $skippedNames = implode(', ', array_unique(array_column($skippedOrders, 'canteen_name')));
                $message = "Toko {$skippedNames} belum memiliki kurir yang ditugaskan oleh Admin. Pesanan tidak dapat diteruskan ke kurir.";
            } else {
                $message = 'Tidak ada pesanan yang diubah.';
            }

            return response()->json([
                'message' => $message,
                'updated_orders' => $updatedOrders,
                'skipped_orders' => $skippedOrders,
                'success_count' => $successCount,
                'skipped_count' => $skippedCount
            ]);
        });
    }

    // For Canteen: Update order status (Lanjutkan / Process / Cancel / Jadwalkan Besok)
    public function updateOrderStatus(Request $request, $id)
    {
        $request->validate([
            'status' => 'required|in:pending,processing,completed,cancelled',
            'target_date' => 'nullable|date',
        ]);

        return DB::transaction(function () use ($id, $request) {
            $order = $this->findCanteenOrder($request, $id, true);

            if ($request->status === 'processing') {
                $canteen = $order->canteen;
                $assignedCouriers = DB::table('canteen_couriers')
                    ->where('canteen_id', $order->canteen_id)
                    ->pluck('courier_id')
                    ->toArray();

                if (empty($assignedCouriers)) {
                    $canteenName = $canteen ? $canteen->name : "Toko";
                    return response()->json([
                        'message' => "Toko \"{$canteenName}\" belum memiliki kurir yang ditugaskan oleh Admin. Pesanan tidak dapat diteruskan ke kurir.",
                        'error_code' => 'NO_COURIER_ASSIGNED'
                    ], 422);
                }

                if (!$order->courier_id) {
                    $order->courier_id = $assignedCouriers[0];
                }
            }

            $prevStatus = $order->status;
            if ($prevStatus === 'cancelled' && in_array($request->status, ['processing', 'completed'])) {
                foreach ($order->items as $item) {
                    if ($item->product) {
                        $item->product->decrement('stock', $item->quantity);
                        $item->product->increment('sold_count', $item->quantity);
                    }
                }
            } elseif ($prevStatus === 'processing' && $request->status === 'cancelled') {
                foreach ($order->items as $item) {
                    if ($item->product) {
                        $item->product->increment('stock', $item->quantity);
                        $item->product->decrement('sold_count', $item->quantity);
                    }
                }
            }

            $dateMsg = '';
            if ($request->filled('target_date')) {
                $targetDate = \Illuminate\Support\Carbon::parse($request->target_date, 'Asia/Jakarta');
                if (strlen($request->target_date) <= 10) {
                    $targetDate = $targetDate->setTime(\Illuminate\Support\Carbon::now('Asia/Jakarta')->hour, \Illuminate\Support\Carbon::now('Asia/Jakarta')->minute, \Illuminate\Support\Carbon::now('Asia/Jakarta')->second);
                }
                $order->created_at = $targetDate;
                $order->items()->update(['created_at' => $targetDate]);
                $formattedDate = $targetDate->translatedFormat('d M Y');
                $dateMsg = " dan dijadwalkan ke tanggal {$formattedDate}";
            }

            $order->status = $request->status;
            $order->courier_id = $order->courier_id;
            $order->save();

            if ($request->status === 'delivering' && $prevStatus !== 'delivering') {
                WhatsAppNotificationService::notifyOrderDelivering($order->load(['user', 'courier']));
            } elseif ($request->status === 'completed' && $prevStatus !== 'completed') {
                WhatsAppNotificationService::notifyOrderCompleted($order->load(['user', 'courier']));
            }

            return response()->json([
                'message' => "Status pesanan berhasil diperbarui{$dateMsg}!",
                'order' => $order->load(['canteen.couriers:users.id,users.name', 'user', 'items.product', 'courier'])
            ]);
        });
    }

    // For Canteen: Complete order
    public function completeByCanteen(Request $request, $id)
    {
        $order = $this->findCanteenOrder($request, $id);

        if (!in_array($order->status, ['pending', 'processing'])) {
            return response()->json(['message' => 'Pesanan tidak bisa diselesaikan. Status saat ini: ' . $order->status], 400);
        }

        if (!$order->courier_id) {
            $request->validate([
                'proof_of_delivery' => 'required|array|min:1',
                'proof_of_delivery.*' => 'file',
            ]);
        } else {
            $request->validate([
                'proof_of_delivery' => 'nullable|array',
                'proof_of_delivery.*' => 'file',
            ]);
        }

        $paths = $order->proof_of_delivery ?? [];
        if ($request->hasFile('proof_of_delivery')) {
            $paths = [];
            foreach ($request->file('proof_of_delivery') as $file) {
                $paths[] = $this->storeOrderProofImage($file, $order, 'proff_delivery', 'public');
            }
        }

        return DB::transaction(function () use ($id, $request, $paths) {
            $order = $this->findCanteenOrder($request, $id, true);
            $canteen = $order->canteen;
            
            if (!in_array($order->status, ['pending', 'processing'])) {
                return response()->json(['message' => 'Pesanan tidak bisa diselesaikan. Status saat ini: ' . $order->status], 400);
            }

            $order->update([
                'status' => 'completed',
                'payment_status' => 'paid',
                'proof_of_delivery' => count($paths) > 0 ? $paths : $order->proof_of_delivery,
            ]);

            // Decrement active order count
            foreach ($order->items as $item) {
                if ($item->product) {
                    $item->product->decrement('stock', $item->quantity);
                }
            }

            $subtotal = ($order->items && $order->items->count() > 0) ? $order->items->sum('subtotal') : (float) $order->total_price;
            $admin_fee = (float) $order->admin_fee;
            $delivery_fee = (float) $order->delivery_fee;

            // Saldo Bersih Kantin (Selisih HPJ dan HPP, ditambah ongkir jika tanpa kurir)
            $canteenNet = (float) $order->canteen_income;
            $delivery_fee = (float) $order->delivery_fee;

            if ($canteen) {
                \App\Domains\Canteen\CanteenBalanceLedger::record(
                    $canteen,
                    'in',
                    $canteenNet,
                    "Penerimaan laba bersih pesanan #" . $order->id . ($order->courier_id ? "" : " (Tanpa Kurir)"),
                    $order->id
                );
                $canteen->increment('balance', $canteenNet);
                
                \App\Domains\Admin\PaymentLog::create([
                    'user_id' => $canteen->user_id,
                    'order_id' => $order->id,
                    'amount' => $canteenNet,
                    'type' => 'order_payment',
                    'description' => "Penerimaan laba bersih pesanan #" . $order->id . ($order->courier_id ? "" : " (Tanpa Kurir)"),
                ]);

                $canteen->increment('sold_count', 1);
            }

            if ($order->courier_id) {
                $courier = User::find($order->courier_id);
                if ($courier && $delivery_fee > 0) {
                    // Kurir menerima 100% delivery_fee yang sudah terkoreksi di DB saat checkout.
                    $courier->increment('balance', $delivery_fee);
                    
                    \App\Domains\Admin\PaymentLog::create([
                        'user_id'     => $courier->id,
                        'order_id'    => $order->id,
                        'amount'      => $delivery_fee,
                        'type'        => 'courier_fee',
                        'description' => "Penerimaan ongkir pesanan #" . $order->id,
                    ]);
                }
            }

            if (!empty($paths)) {
                \App\Domains\Canteen\Jobs\SyncOrderProofToGoogleDriveJob::dispatchAfterResponse($order->id, 'proof_of_delivery');
            }

            $order->dispatchCompletedNotifications();

            return response()->json(['message' => 'Pesanan berhasil diselesaikan', 'order' => $order]);
        });
    }

    // For Canteen: Get list of couriers assigned to this canteen
    public function getCouriers(Request $request)
    {
        $canteenId = $request->query('canteen_id') ?? $request->input('canteen_id');
        $user = $request->user();

        if (!$canteenId || $canteenId === 'all') {
            if ($user && ($user->hasRole('admin') || $user->hasRole('super_admin'))) {
                $couriers = User::role('kurir')
                    ->where('is_working', true)
                    ->get(['users.id', 'users.name', 'users.phone']);
                return response()->json($couriers);
            }
            $canteen = $user ? $user->canteens()->first() : null;
            $canteenId = $canteen?->id;
        }

        if (!$canteenId) {
            return response()->json([]);
        }

        $canteen = Canteen::find($canteenId);
        if (!$canteen) {
            return response()->json([]);
        }

        $couriers = $canteen->couriers()
            ->where('is_working', true)
            ->get(['users.id', 'users.name', 'users.phone']);

        return response()->json($couriers);
    }

    // For Canteen: Assign courier to order (or self delivery)
    public function assignCourier(Request $request, $id)
    {
        $request->validate([
            'courier_id' => 'nullable',
        ]);

        return DB::transaction(function () use ($id, $request) {
            $order = $this->findCanteenOrder($request, $id, true);
            $isCustom = (bool) $order->is_custom;

            if ($isCustom) {
                if ($order->status === 'completed') {
                    return response()->json(['message' => 'Pesanan khusus sudah selesai, kurir tidak dapat dipindahkan lagi.'], 400);
                }

                $inputCourierId = $request->courier_id;
                $isSelf = ($inputCourierId === 'self' || empty($inputCourierId) || $inputCourierId === 'null');
                $courierId = null;

                if (!$isSelf) {
                    $courierId = (int) $inputCourierId;
                    $targetCourier = User::find($courierId);
                    if (!$targetCourier || !$targetCourier->hasRole('kurir')) {
                        return response()->json(['message' => 'Pengguna tujuan bukan kurir yang terdaftar.'], 422);
                    }
                }

                $prevCourierId = $order->courier_id;
                $prevCourier = $prevCourierId ? User::find($prevCourierId) : null;
                $updateData = ['courier_id' => $courierId];
                // Untuk pesanan khusus, hanya ubah ke processing jika diminta eksplisit dan saat ini pending
                if ($order->status === 'pending' && !$request->boolean('keep_status')) {
                    $updateData['status'] = 'processing';
                }

                $order->update($updateData);

                if ((int) ($prevCourierId ?? 0) !== (int) ($courierId ?? 0)) {
                    OrderCourierTransfer::create([
                        'order_id' => $order->id,
                        'from_courier_id' => $prevCourierId,
                        'to_courier_id' => $courierId,
                        'transferred_by_user_id' => $request->user()->id,
                        'order_status_at_transfer' => $order->status,
                        'had_purchase_proof' => !empty($order->proof_of_purchase),
                        'reason' => $request->input('reason') ?: 'Penugasan/pemindahan kurir oleh Toko',
                    ]);

                    if ($courierId) {
                        $toCourier = User::find($courierId);
                        if ($toCourier) {
                            WhatsAppNotificationService::notifyCourierOrderTransferred(
                                $order->loadMissing(['user']),
                                $toCourier,
                                $prevCourier,
                                $request->input('reason') ?: 'Penugasan kurir oleh Toko'
                            );
                        }
                    }
                }

                return response()->json([
                    'message' => 'Kurir pesanan khusus berhasil diperbarui' . ($courierId ? '' : ' (tanpa kurir / antar sendiri)'),
                    'order' => $order->load(['canteen', 'user', 'items.product', 'courier'])->loadCount('courierTransfers')
                ]);
            }

            if ($order->status !== 'pending') {
                return response()->json(['message' => 'Pesanan tidak bisa diproses karena status saat ini: ' . $order->status], 400);
            }

            $canteen = $order->canteen;
            $assignedCouriers = $canteen ? $canteen->couriers()->pluck('users.id')->toArray() : [];
            $inputCourierId = $request->courier_id;
            $isSelf = ($inputCourierId === 'self');

            // Jika bukan self delivery dan toko tidak punya kurir sama sekali:
            if (!$isSelf && empty($assignedCouriers)) {
                return response()->json([
                    'message' => 'Toko belum memiliki kurir yang ditugaskan oleh Admin. Pesanan tidak dapat diteruskan ke kurir.',
                    'error_code' => 'NO_COURIER_ASSIGNED'
                ], 422);
            }

            // Jika kurir_id tidak dikirim (atau auto-assign):
            // Jika toko memiliki tepat 1 kurir, otomatis gunakan kurir tersebut
            if (!$isSelf && (empty($inputCourierId) || $inputCourierId === 'auto' || $inputCourierId === 'null')) {
                if (count($assignedCouriers) === 1) {
                    $courierId = $assignedCouriers[0];
                } else {
                    return response()->json([
                        'message' => 'Silakan pilih salah satu kurir toko yang tersedia untuk mengantar pesanan ini.'
                    ], 422);
                }
            } elseif ($isSelf) {
                $courierId = null;
            } else {
                $courierId = (int) $inputCourierId;
                if (!in_array($courierId, $assignedCouriers)) {
                    return response()->json([
                        'message' => 'Kurir yang dipilih bukan merupakan kurir yang terdaftar untuk toko ini.'
                    ], 422);
                }
            }

            $order->update([
                'courier_id' => $courierId,
                'status' => 'processing'
            ]);

            return response()->json([
                'message' => 'Pesanan berhasil diproses dan diteruskan' . ($courierId ? ' ke kurir' : ' (antar sendiri)'),
                'order' => $order->load(['canteen', 'user', 'items.product', 'courier'])
            ]);
        });
    }

    // For User: View their own orders
    public function userOrders(Request $request)
    {
        $user = $request->user();
        $startDate = $request->query('start_date');
        $endDate = $request->query('end_date');
        $status = $request->query('status');

        $query = Order::where('user_id', $user->id)
            ->with(['canteen.user:id,name,phone,email', 'items.product', 'courier', 'voucher'])
            ->orderBy('created_at', 'desc');

        if ($startDate && $endDate) {
            // ✅ Gunakan Carbon dengan timezone WIB agar filter malam hari tidak meleset
            $start = \Illuminate\Support\Carbon::parse($startDate, 'Asia/Jakarta')->startOfDay();
            $end = \Illuminate\Support\Carbon::parse($endDate, 'Asia/Jakarta')->endOfDay();
            $query->whereBetween('created_at', [$start, $end]);
        }

        if ($status && $status !== 'all') {
            $query->where('status', $status);
        }

        $orders = $query->get();

        return response()->json($orders);
    }

    // For Courier: View all orders or filtered by scope/status/canteen/date/search
    public function courierOrders(Request $request)
    {
        $user = $request->user();
        $courierId = $user->id;
        $scope = $request->query('scope', 'all');
        $search = $request->query('search');
        $canteenId = $request->query('canteen_id');
        $startDate = $request->query('start_date');
        $endDate = $request->query('end_date');
        $period = $request->query('period');
        $allStores = $request->boolean('all_stores') || $request->query('all_stores') === '1';

        // Hanya muat relasi yang benar-benar dipakai di UI kurir
        $query = Order::with(['canteen:id,name,category,whatsapp_number', 'user:id,name,santri_name,santri_room,santri_class,santri_level,santri_dietary_notes,phone,niy,teacher_unit,is_teacher', 'items.product:id,name,price,hpp,category,image', 'courier:id,name,phone'])
            ->withCount('courierTransfers')
            ->orderByRaw("CASE 
                WHEN status = 'processing' THEN 1 
                WHEN status = 'pending' THEN 2 
                WHEN status = 'completed' THEN 3 
                WHEN status = 'cancelled' THEN 4 
                ELSE 5 
            END ASC")
            ->orderBy('is_priority', 'desc')
            ->orderBy('created_at', 'desc');

        if (!$allStores && !$user->hasRole('admin') && !$user->hasRole('super_admin')) {
            $assignedCanteenIds = $user->assignedCanteens()->pluck('canteens.id')->toArray();

            $query->where(function ($q) use ($courierId, $assignedCanteenIds) {
                // 1. Semua pesanan yang secara spesifik ditugaskan ke kurir ini wajib masuk ke akun kurir
                $q->where('courier_id', $courierId);

                // 2. ATAU pesanan dari kantin yang ditugaskan ke kurir ini jika belum diambil kurir lain (unassigned)
                if (!empty($assignedCanteenIds)) {
                    $q->orWhere(function ($subQ) use ($assignedCanteenIds) {
                        $subQ->whereIn('canteen_id', $assignedCanteenIds)
                             ->whereNull('courier_id');
                    });
                }

                // 3. ATAU pesanan khusus (is_custom) yang sedang di antrean bebas (unassigned) & belum selesai
                $q->orWhere(function ($customQ) {
                    $customQ->where('is_custom', true)
                            ->whereNull('courier_id')
                            ->where('status', '!=', 'completed');
                });
            });
        }

        if ($scope === 'assigned') {
            if (!$allStores) {
                $query->where('courier_id', $courierId);
            }
        } elseif ($scope === 'pending') {
            if (!$allStores && !$user->hasRole('admin') && !$user->hasRole('super_admin')) {
                return response()->json([]);
            }
            $query->where('status', 'pending');
        } elseif ($scope === 'processing') {
            $query->where('status', 'processing');
        } elseif ($scope === 'completed') {
            $query->where('status', 'completed');
        } elseif ($scope === 'cancelled') {
            $query->where('status', 'cancelled');
        }

        if ($canteenId && $canteenId !== 'all') {
            $query->where('canteen_id', $canteenId);
        }

        if ($startDate && $endDate) {
            $start = \Illuminate\Support\Carbon::parse($startDate, 'Asia/Jakarta')->startOfDay();
            $end = \Illuminate\Support\Carbon::parse($endDate, 'Asia/Jakarta')->endOfDay();
            $query->whereBetween('created_at', [$start, $end]);
        } elseif ($period && $period !== 'all') {
            $query->filterPeriod($period);
        }

        if ($search) {
            $cleanSearch = ltrim(trim($search), '#');
            $query->where(function ($q) use ($search, $cleanSearch) {
                if ($cleanSearch !== '') {
                    $q->where('id', 'like', "%{$cleanSearch}%");
                }
                $q->orWhere('recipient_santri_name', 'like', "%{$search}%")
                  ->orWhere('recipient_santri_room', 'like', "%{$search}%")
                  ->orWhere('custom_notes', 'like', "%{$search}%")
                  ->orWhere('delivery_location', 'like', "%{$search}%")
                  ->orWhere('order_for', 'like', "%{$search}%")
                  ->orWhereHas('user', function ($uq) use ($search) {
                      $uq->where('name', 'like', "%{$search}%")
                         ->orWhere('santri_name', 'like', "%{$search}%")
                         ->orWhere('santri_room', 'like', "%{$search}%")
                         ->orWhere('phone', 'like', "%{$search}%")
                         ->orWhere('niy', 'like', "%{$search}%")
                         ->orWhere('teacher_unit', 'like', "%{$search}%");
                  })
                  ->orWhereHas('canteen', function ($cq) use ($search) {
                      $cq->where('name', 'like', "%{$search}%");
                  })
                  ->orWhereHas('items.product', function ($pq) use ($search) {
                      $pq->where('name', 'like', "%{$search}%");
                  });
            });
        }

        // Batasi maksimal 500 jika allStores, atau 200 pesanan reguler
        $limit = $allStores ? 500 : 200;
        $orders = $query->limit($limit)->get();
            
        return response()->json($orders);
    }

    // For Courier: Take / Claim an order to deliver
    public function takeOrder(Request $request, $id)
    {
        $user = $request->user();
        if (!$user->hasRole('kurir') && !$user->hasRole('admin')) {
            return response()->json(['message' => 'Hanya kurir yang dapat mengambil pesanan'], 403);
        }

        return DB::transaction(function () use ($id, $user) {
            $order = Order::with(['canteen', 'user', 'items.product', 'courier'])->lockForUpdate()->findOrFail($id);

            if ($order->status === 'completed' || $order->status === 'cancelled') {
                return response()->json(['message' => 'Pesanan sudah selesai atau dibatalkan'], 400);
            }

            $order->update([
                'courier_id' => $user->id,
                'status' => 'processing'
            ]);

            return response()->json([
                'message' => 'Pesanan berhasil diambil! Silakan beli/ambil makanan di kantin dan antarkan ke santri.',
                'order' => $order->loadCount('courierTransfers')
            ]);
        });
    }

    /**
     * Daftar seluruh kurir untuk fitur oper/pindah kurir pesanan khusus
     * Diurutkan: kurir aktif/online dulu, lalu berdasarkan nama
     */
    public function getCourierPeers(Request $request)
    {
        $couriers = User::role('kurir')
            ->withCount([
                'courierOrders as active_tasks_count' => function ($q) {
                    $q->whereIn('status', ['pending', 'processing']);
                }
            ])
            ->orderByDesc('is_working')
            ->orderBy('name', 'asc')
            ->get(['users.id', 'users.name', 'users.phone', 'users.is_working']);

        return response()->json($couriers);
    }

    /**
     * Pindahkan/oper kurir untuk Pesanan Khusus (is_custom) pada status apa pun KECUALI completed.
     * Tidak mengubah status pesanan secara paksa.
     */
    public function transferCustomOrderCourier(TransferCustomOrderCourierRequest $request, $id)
    {
        $actor = $request->user();
        $validated = $request->validated();
        $targetCourierId = array_key_exists('courier_id', $validated) && $validated['courier_id'] !== null
            ? (int) $validated['courier_id']
            : null;
        $reason = isset($validated['reason']) ? trim((string) $validated['reason']) : null;
        if ($reason === '') {
            $reason = null;
        }

        return DB::transaction(function () use ($id, $actor, $targetCourierId, $reason) {
            $order = Order::with(['canteen', 'user', 'items.product', 'courier'])
                ->lockForUpdate()
                ->findOrFail($id);

            $isAdminActor = $actor && ($actor->hasRole('super_admin') || $actor->hasRole('admin'));
            $isCustom = (bool) $order->is_custom || (!empty($order->custom_notes) && $order->items->isEmpty());
            if (!$isCustom && !$isAdminActor) {
                return response()->json([
                    'message' => 'Fitur pindah kurir lintas status hanya berlaku untuk Pesanan Khusus.'
                ], 422);
            }

            if ($order->status === 'completed' && !$isAdminActor) {
                return response()->json([
                    'message' => 'Pesanan khusus sudah berstatus Selesai (completed). Kurir tidak dapat dipindahkan lagi.'
                ], 400);
            }

            $targetCourier = null;
            if ($targetCourierId !== null) {
                $targetCourier = User::find($targetCourierId);
                if (!$targetCourier || !$targetCourier->hasRole('kurir')) {
                    return response()->json([
                        'message' => 'Pengguna tujuan tidak memiliki peran Kurir.'
                    ], 422);
                }
            }

            $prevCourierId = $order->courier_id;
            $prevCourier = $prevCourierId ? User::find($prevCourierId) : null;

            if ((int) ($prevCourierId ?? 0) === (int) ($targetCourierId ?? 0)) {
                return response()->json([
                    'message' => 'Kurir pesanan khusus tidak berubah.',
                    'order' => $order->load(['canteen', 'user', 'items.product', 'courier'])->loadCount('courierTransfers'),
                ]);
            }

            $hadPurchaseProof = !empty($order->proof_of_purchase);

            // Hanya ubah courier_id — status pesanan dipertahankan apa adanya
            $order->courier_id = $targetCourierId;
            $order->save();

            $transfer = OrderCourierTransfer::create([
                'order_id' => $order->id,
                'from_courier_id' => $prevCourierId,
                'to_courier_id' => $targetCourierId,
                'transferred_by_user_id' => $actor->id,
                'order_status_at_transfer' => $order->status,
                'had_purchase_proof' => $hadPurchaseProof,
                'reason' => $reason,
            ]);

            $transfer->load(['fromCourier:id,name,phone', 'toCourier:id,name,phone', 'transferredBy:id,name']);

            // Notifikasi WhatsApp opsional ke kurir penerima (jika pindah ke kurir lain, bukan diri sendiri, dan pesanan belum selesai)
            if ($targetCourier && (int) $targetCourier->id !== (int) $actor->id && $order->status !== 'completed') {
                WhatsAppNotificationService::notifyCourierOrderTransferred(
                    $order,
                    $targetCourier,
                    $prevCourier,
                    $reason
                );
            }

            $message = $targetCourier
                ? "Pesanan khusus #{$order->id} berhasil dipindahkan ke {$targetCourier->name}."
                : "Pesanan khusus #{$order->id} berhasil dilepas ke Antrean Bebas (tanpa kurir).";

            return response()->json([
                'message' => $message,
                'order' => $order->fresh()->load(['canteen.couriers:users.id,users.name', 'user', 'items.product', 'courier'])->loadCount('courierTransfers'),
                'transfer' => new OrderCourierTransferResource($transfer),
            ]);
        });
    }

    /**
     * Ambil riwayat perpindahan kurir (audit trail estafet) untuk satu pesanan
     */
    public function getOrderCourierTransfers(Request $request, $id)
    {
        $order = Order::findOrFail($id);

        $transfers = $order->courierTransfers()
            ->with(['fromCourier:id,name,phone', 'toCourier:id,name,phone', 'transferredBy:id,name'])
            ->get();

        return OrderCourierTransferResource::collection($transfers);
    }

    // For Courier / Canteen: Upload purchase receipt (Struk Pembelian / Bukti Pesanan)
    public function uploadPurchaseProof(Request $request, $id)
    {
        $user = $request->user();
        $order = Order::findOrFail($id);

        $isOrderCourier = ($order->courier_id !== null && $order->courier_id === $user->id);
        $isUnassignedCustomClaim = ($user->hasRole('kurir') && $order->is_custom && $order->courier_id === null);
        $isCanteenOwner = $order->canteen && $order->canteen->user_id === $user->id;
        $isAdmin = $user->hasRole('admin') || $user->hasRole('super_admin');

        // ✅ Kurir yang ditugaskan, kurir yang mengklaim pesanan khusus bebas, pemilik kantin, atau admin
        if (!$isOrderCourier && !$isUnassignedCustomClaim && !$isCanteenOwner && !$isAdmin) {
            return response()->json(['message' => 'Anda tidak memiliki akses untuk mengunggah struk pesanan ini'], 403);
        }

        $request->validate([
            'proof_of_purchase' => 'required|array|min:1',
            'proof_of_purchase.*' => 'file',
            'order_ids' => 'nullable|array',
            'order_ids.*' => 'integer',
        ]);

        $newPaths = [];
        foreach ($request->file('proof_of_purchase') as $file) {
            $newPaths[] = $this->storeOrderProofImage($file, $order, 'proff_kantin', 'public');
        }

        $existing = is_array($order->proof_of_purchase) ? $order->proof_of_purchase : ($order->proof_of_purchase ? [$order->proof_of_purchase] : []);
        $merged = array_values(array_unique(array_merge($existing, $newPaths)));

        $updatePayload = ['proof_of_purchase' => $merged];
        if ($isUnassignedCustomClaim) {
            $updatePayload['courier_id'] = $user->id;
        }
        $order->update($updatePayload);

        // Jika pesanan memiliki checkout_id, sinkronkan hanya ke pesanan terkait yang kurirnya SAMA
        if (!empty($order->checkout_id)) {
            $syncQuery = Order::where('checkout_id', $order->checkout_id)
                ->where('id', '!=', $order->id);
            if ($order->courier_id !== null) {
                $syncQuery->where('courier_id', $order->courier_id);
            } else {
                $syncQuery->whereNull('courier_id');
            }
            $syncQuery->update(['proof_of_purchase' => json_encode($merged)]);
        }

        // Sinkronkan ke daftar order_ids tambahan jika dikirimkan oleh kurir
        $extraOrderIds = $request->input('order_ids', []);
        if (!empty($extraOrderIds) && is_array($extraOrderIds)) {
            Order::whereIn('id', $extraOrderIds)
                ->where('id', '!=', $order->id)
                ->update(['proof_of_purchase' => json_encode($merged)]);
        }

        // Sinkronisasi ke Google Drive di latar belakang & bersihkan file fisik lokal agar server hemat memori
        if (!empty($newPaths)) {
            \App\Domains\Canteen\Jobs\SyncOrderProofToGoogleDriveJob::dispatchAfterResponse($order->id, 'proof_of_purchase');
        }

        return response()->json(['message' => 'Bukti pesanan/struk berhasil ditambahkan', 'order' => $order->load(['canteen', 'user', 'items.product', 'courier'])]);
    }

    // For Courier / Canteen: Upload delivery proof (Bukti Serah Terima / Pengiriman)
    public function uploadDeliveryProof(Request $request, $id)
    {
        $user = $request->user();
        $order = Order::findOrFail($id);

        $isOrderCourier = ($order->courier_id !== null && $order->courier_id === $user->id);
        $isUnassignedCustomClaim = ($user->hasRole('kurir') && $order->is_custom && $order->courier_id === null);
        $isCanteenOwner = $order->canteen && $order->canteen->user_id === $user->id;
        $isAdmin = $user->hasRole('admin') || $user->hasRole('super_admin');

        // ✅ Kurir yang ditugaskan, kurir yang mengklaim pesanan khusus bebas, pemilik kantin, atau admin
        if (!$isOrderCourier && !$isUnassignedCustomClaim && !$isCanteenOwner && !$isAdmin) {
            return response()->json(['message' => 'Anda tidak memiliki akses untuk mengunggah bukti serah terima'], 403);
        }

        $request->validate([
            'proof_of_delivery' => 'required|array|min:1',
            'proof_of_delivery.*' => 'file',
            'order_ids' => 'nullable|array',
            'order_ids.*' => 'integer',
        ]);

        $newPaths = [];
        foreach ($request->file('proof_of_delivery') as $file) {
            $newPaths[] = $this->storeOrderProofImage($file, $order, 'proff_delivery', 'public');
        }

        $existing = is_array($order->proof_of_delivery) ? $order->proof_of_delivery : ($order->proof_of_delivery ? [$order->proof_of_delivery] : []);
        $merged = array_values(array_unique(array_merge($existing, $newPaths)));

        $updatePayload = ['proof_of_delivery' => $merged];
        if ($isUnassignedCustomClaim) {
            $updatePayload['courier_id'] = $user->id;
        }
        $order->update($updatePayload);

        // Jika pesanan memiliki checkout_id, sinkronkan hanya ke pesanan terkait yang kurirnya SAMA
        if (!empty($order->checkout_id)) {
            $syncQuery = Order::where('checkout_id', $order->checkout_id)
                ->where('id', '!=', $order->id);
            if ($order->courier_id !== null) {
                $syncQuery->where('courier_id', $order->courier_id);
            } else {
                $syncQuery->whereNull('courier_id');
            }
            $syncQuery->update(['proof_of_delivery' => json_encode($merged)]);
        }

        // Sinkronkan ke daftar order_ids tambahan jika dikirimkan oleh kurir
        $extraOrderIds = $request->input('order_ids', []);
        if (!empty($extraOrderIds) && is_array($extraOrderIds)) {
            Order::whereIn('id', $extraOrderIds)
                ->where('id', '!=', $order->id)
                ->update(['proof_of_delivery' => json_encode($merged)]);
        }

        // Sinkronisasi ke Google Drive di latar belakang & bersihkan file fisik lokal agar server hemat memori
        if (!empty($newPaths)) {
            \App\Domains\Canteen\Jobs\SyncOrderProofToGoogleDriveJob::dispatchAfterResponse($order->id, 'proof_of_delivery');
        }

        return response()->json(['message' => 'Bukti serah terima berhasil ditambahkan', 'order' => $order->load(['canteen', 'user', 'items.product', 'courier'])]);
    }

    // For Courier / Canteen: Delete a specific uploaded photo
    public function deleteProofPhoto(Request $request, $id)
    {
        $user = $request->user();
        $order = Order::findOrFail($id);

        $isOrderCourier = ($order->courier_id !== null && $order->courier_id === $user->id);
        $isCanteenOwner = $order->canteen && $order->canteen->user_id === $user->id;
        $isAdmin = $user->hasRole('admin') || $user->hasRole('super_admin');

        // ✅ Hanya kurir yang DITUGASKAN ke pesanan ini, pemilik kantin, atau admin
        if (!$isOrderCourier && !$isCanteenOwner && !$isAdmin) {
            return response()->json(['message' => 'Anda tidak memiliki akses untuk menghapus foto ini'], 403);
        }

        $request->validate([
            'type' => 'required|in:proof_of_purchase,proof_of_delivery,proof_of_payment',
            'path' => 'required|string',
        ]);

        $type = $request->type;
        $targetPath = $request->path;
        $currentArray = is_array($order->$type) ? $order->$type : [];

        $filtered = array_values(array_filter($currentArray, function ($p) use ($targetPath) {
            return $p !== $targetPath;
        }));

        $order->update([
            $type => count($filtered) > 0 ? $filtered : null,
        ]);

        if (!empty($order->checkout_id)) {
            Order::where('checkout_id', $order->checkout_id)
                ->where('id', '!=', $order->id)
                ->update([$type => count($filtered) > 0 ? json_encode($filtered) : null]);
        }

        try {
            if (str_contains($targetPath, 'drive.google.com') && preg_match('/id=([a-zA-Z0-9_-]+)/', $targetPath, $m)) {
                \Illuminate\Support\Facades\Storage::disk('google')->delete($m[1]);
            } else if (config('filesystems.default') === 'google') {
                \Illuminate\Support\Facades\Storage::disk('google')->delete($targetPath);
            }
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning("[deleteProofPhoto] Drive delete fallback: " . $e->getMessage());
        }

        $cleanLocalPath = ltrim(str_replace(['/storage/', 'storage/'], '', $targetPath), '/');
        \Illuminate\Support\Facades\Storage::disk('public')->delete($cleanLocalPath);

        return response()->json(['message' => 'Foto berhasil dihapus', 'order' => $order->load(['canteen', 'user', 'items.product', 'courier'])]);
    }

    /**
     * For User (Wali/Santri): Hapus bukti transfer yang salah unggah selama pesanan belum lunas & toko masih buka
     */
    public function deleteUserPaymentProof(Request $request, $id)
    {
        $request->validate([
            'path' => 'nullable|string',
            'clear_all' => 'nullable|boolean',
        ]);

        $user = $request->user();
        $isAdmin = $user->hasRole('admin') || $user->hasRole('super_admin');

        $result = DB::transaction(function () use ($request, $id, $user, $isAdmin) {
            $query = Order::with('canteen')->lockForUpdate();
            if (!$isAdmin) {
                $query->where('user_id', $user->id);
            }
            $order = $query->findOrFail($id);

            if ($order->status === 'cancelled' && !$isAdmin) {
                abort(422, 'Tidak dapat menghapus bukti pembayaran karena pesanan sudah dibatalkan.');
            }

            if ($order->payment_status === 'paid' && !$isAdmin) {
                abort(422, 'Bukti pembayaran tidak dapat dihapus karena pesanan sudah diverifikasi Lunas.');
            }

            if (!$isAdmin) {
                $ordersToCheck = !empty($order->checkout_id)
                    ? Order::with('canteen')->where('checkout_id', $order->checkout_id)->get()
                    : collect([$order]);

                foreach ($ordersToCheck as $ord) {
                    if ($ord->canteen && !$ord->canteen->is_open) {
                        $openTime = $ord->canteen->open_time ? substr($ord->canteen->open_time, 0, 5) : '07:00';
                        $closeTime = $ord->canteen->close_time ? substr($ord->canteen->close_time, 0, 5) : '17:00';
                        abort(422, "Toko '{$ord->canteen->name}' sedang tutup. Penghapusan / unggah ulang bukti hanya bisa dilakukan saat toko buka ({$openTime} - {$closeTime} WIB).");
                    }
                }
            }

            $currentArray = is_array($order->proof_of_payment) ? $order->proof_of_payment : [];
            $clearAll = filter_var($request->input('clear_all', false), FILTER_VALIDATE_BOOLEAN);
            $targetPath = $request->input('path');

            if ($clearAll || !$targetPath) {
                $removedPaths = $currentArray;
                $filtered = [];
            } else {
                $removedPaths = array_values(array_filter($currentArray, fn($p) => $p === $targetPath));
                $filtered = array_values(array_filter($currentArray, fn($p) => $p !== $targetPath));
            }

            $newProofs = count($filtered) > 0 ? $filtered : null;
            $newPaymentStatus = count($filtered) > 0 ? $order->payment_status : 'unpaid';

            if (!empty($order->checkout_id)) {
                $linkedOrders = Order::where('checkout_id', $order->checkout_id)->lockForUpdate()->get();
                foreach ($linkedOrders as $linked) {
                    $linked->proof_of_payment = $newProofs;
                    if (count($filtered) === 0 && $linked->payment_status !== 'paid') {
                        $linked->payment_status = 'unpaid';
                    }
                    $linked->save();
                }
            } else {
                $order->proof_of_payment = $newProofs;
                if (count($filtered) === 0 && $order->payment_status !== 'paid') {
                    $order->payment_status = 'unpaid';
                }
                $order->save();
            }

            return [
                'order' => $order->fresh()->load(['canteen', 'user', 'items.product', 'courier']),
                'removed_paths' => $removedPaths,
            ];
        });

        foreach ($result['removed_paths'] as $removedPath) {
            try {
                if (str_contains($removedPath, 'drive.google.com') && preg_match('/id=([a-zA-Z0-9_-]+)/', $removedPath, $m)) {
                    \Illuminate\Support\Facades\Storage::disk('google')->delete($m[1]);
                } elseif (config('filesystems.default') === 'google') {
                    \Illuminate\Support\Facades\Storage::disk('google')->delete($removedPath);
                }
            } catch (\Throwable $e) {
                \Illuminate\Support\Facades\Log::warning("[deleteUserPaymentProof] Drive delete fallback: " . $e->getMessage());
            }

            $cleanLocalPath = ltrim(str_replace(['/storage/', 'storage/'], '', $removedPath), '/');
            if ($cleanLocalPath !== '') {
                \Illuminate\Support\Facades\Storage::disk('public')->delete($cleanLocalPath);
            }
        }

        return response()->json([
            'message' => 'Bukti transfer dihapus. Silakan unggah ulang bukti yang benar.',
            'order' => $result['order'],
        ]);
    }

    // For Courier: Mark order as completed
    public function completeOrder(Request $request, $id)
    {
        $user = $request->user();
        
        return DB::transaction(function () use ($id, $user) {
            $order = Order::with(['items.product', 'canteen'])->lockForUpdate()->findOrFail($id);
            
            $isCourier = $user->hasRole('kurir');
            $isOrderCourier = ($order->courier_id !== null && (int) $order->courier_id === (int) $user->id);
            $isUnassignedCourierClaim = ($isCourier && $order->courier_id === null);
            $isAdmin = $user->hasRole('admin') || $user->hasRole('super_admin');

            if (!$isOrderCourier && !$isUnassignedCourierClaim && !$isAdmin) {
                return response()->json(['message' => 'Pesanan ini sedang ditugaskan ke kurir lain. Anda tidak dapat menyelesaikannya.'], 403);
            }

            if ($order->status === 'completed' || $order->status === 'cancelled') {
                return response()->json(['message' => 'Pesanan sudah selesai atau dibatalkan.'], 400);
            }

            $courierId = $order->courier_id ?: $user->id;

            $order->update([
                'courier_id' => $courierId,
                'status' => 'completed',
                'payment_status' => 'paid',
            ]);

            // Decrement active order stock
            foreach ($order->items as $item) {
                if ($item->product) {
                    $item->product->decrement('stock', $item->quantity);
                }
            }

            // Saldo Bersih Kantin (Selisih HPJ dan HPP)
            $canteenNet = (float) $order->canteen_income;
            $delivery_fee = (float) $order->delivery_fee;

            if ($order->canteen) {
                $canteen = $order->canteen;
                \App\Domains\Canteen\CanteenBalanceLedger::record(
                    $canteen,
                    'in',
                    $canteenNet,
                    "Penerimaan laba bersih pesanan #" . $order->id,
                    $order->id
                );
                $canteen->increment('balance', $canteenNet);
                
                \App\Domains\Admin\PaymentLog::create([
                    'user_id' => $canteen->user_id,
                    'order_id' => $order->id,
                    'amount' => $canteenNet,
                    'type' => 'order_payment',
                    'description' => "Penerimaan laba bersih pesanan #" . $order->id,
                ]);

                $canteen->increment('sold_count', 1);
            }

            $courier = User::find($courierId);
            $metrics = $order->getFinancialMetrics();
            $courierFee = (float) ($metrics['delivery_fee'] ?? $delivery_fee);
            if ($courier && $courierFee > 0) {
                // Kurir menerima upah ongkir penuh (termasuk pesanan dengan voucher subsidi ongkir)
                $courier->increment('balance', $courierFee);
                
                \App\Domains\Admin\PaymentLog::create([
                    'user_id'     => $courier->id,
                    'order_id'    => $order->id,
                    'amount'      => $courierFee,
                    'type'        => 'courier_fee',
                    'description' => "Penerimaan ongkir pesanan #" . $order->id . ($delivery_fee <= 0 ? " (Subsidi Voucher)" : ""),
                ]);
            }
            
            $order->dispatchCompletedNotifications();
            WhatsAppNotificationService::notifyOrderCompleted($order->load(['user', 'courier']));
            
            return response()->json(['message' => 'Pesanan berhasil diselesaikan', 'order' => $order->load(['canteen', 'user', 'items.product', 'courier'])]);
        });
    }

    // For Courier: Cancel or revert order (including completed ones)
    public function courierCancelOrder(Request $request, $id)
    {
        return DB::transaction(function () use ($id, $request) {
            $user = $request->user();
            $order = Order::with(['items.product', 'canteen'])->where('id', $id)->lockForUpdate()->firstOrFail();

            $isOrderCourier = ($order->courier_id !== null && (int) $order->courier_id === (int) $user->id);
            $isAdmin = $user->hasRole('admin') || $user->hasRole('super_admin');
            if (!$isOrderCourier && !$isAdmin) {
                return response()->json(['message' => 'Pesanan ini bukan tugas Anda saat ini sehingga tidak dapat dibatalkan.'], 403);
            }

            $prevStatus = $order->status;

            // If order was completed, revert balance and log it
            if ($prevStatus === 'completed') {
                $canteen = $order->canteen;
                if ($canteen) {
                    $canteenNet = (float) $order->canteen_income;
                    \App\Domains\Canteen\CanteenBalanceLedger::record(
                        $canteen,
                        'out',
                        $canteenNet,
                        "Pembalikan pendapatan pesanan #" . $order->id . " karena dibatalkan oleh kurir",
                        $order->id
                    );
                    $canteen->decrement('balance', min((float)$canteen->balance, $canteenNet));
                    $canteen->decrement('sold_count', 1);

                    \App\Domains\Admin\PaymentLog::create([
                        'user_id' => $canteen->user_id,
                        'order_id' => $order->id,
                        'amount' => $canteenNet,
                        'type' => 'order_cancel_reversal',
                        'description' => "Pembalikan saldo kantin untuk pesanan #" . $order->id . " dibatalkan kurir",
                    ]);
                }

                $courier = User::find($order->courier_id);
                $metrics = $order->getFinancialMetrics();
                $courierFee = (float) ($metrics['delivery_fee'] ?? (float) $order->delivery_fee);
                if ($courier && $courierFee > 0) {
                    $courier->decrement('balance', min((float)$courier->balance, $courierFee));
                    \App\Domains\Admin\PaymentLog::create([
                        'user_id' => $courier->id,
                        'order_id' => $order->id,
                        'amount' => $courierFee,
                        'type' => 'courier_fee_reversal',
                        'description' => "Pembalikan ongkir kurir pesanan #" . $order->id . " karena dibatalkan",
                    ]);
                }
            }

            // If order was completed or processing, adjust stock/sold_count
            if ($prevStatus === 'completed' || $prevStatus === 'processing') {
                foreach ($order->items as $item) {
                    if ($item->product) {
                        $item->product->decrement('sold_count', $item->quantity);
                        $item->product->increment('stock', $item->quantity);
                    }
                }
            }

            $order->status = 'cancelled';
            $order->save();

            return response()->json([
                'message' => 'Pesanan berhasil dibatalkan',
                'order' => $order->load(['canteen', 'user', 'items.product', 'courier'])
            ]);
        });
    }

    // For Canteen: Cancel order
    public function cancelOrder(Request $request, $id)
    {
        return DB::transaction(function () use ($id, $request) {
            $order = $this->findCanteenOrder($request, $id, true);
            
            if ($order->status !== 'pending') {
                return response()->json(['message' => 'Pesanan tidak bisa dibatalkan karena sudah diproses'], 400);
            }

            $order->status = 'cancelled';
            $order->save();

            // ✅ Kembalikan voucher agar bisa digunakan kembali jika pesanan dibatalkan kantin
            if ($order->voucher_id) {
                \App\Domains\Canteen\UserVoucher::where('user_id', $order->user_id)
                    ->where('voucher_id', $order->voucher_id)
                    ->where('order_id', $order->id)
                    ->update(['is_used' => false, 'used_at' => null, 'order_id' => null]);
            }

            // Restore sold_count, and decrement stock
            foreach ($order->items as $item) {
                if ($item->product) {
                    $item->product->decrement('stock', $item->quantity);
                    $item->product->decrement('sold_count', $item->quantity);
                }
            }

            return response()->json([
                'message' => 'Pesanan berhasil dibatalkan',
                'order' => $order
            ]);
        });
    }

    // For User: Cancel their own order
    public function userCancelOrder(Request $request, $id)
    {
        return DB::transaction(function () use ($id, $request) {
            $order = Order::with(['items.product', 'canteen'])->where('id', $id)->where('user_id', $request->user()->id)->lockForUpdate()->firstOrFail();
            
            if ($order->status !== 'pending') {
                return response()->json(['message' => 'Pesanan tidak bisa dibatalkan karena sudah diproses'], 400);
            }

            $order->status = 'cancelled';
            $order->save();

            // ✅ Kembalikan voucher agar bisa digunakan kembali
            if ($order->voucher_id) {
                \App\Domains\Canteen\UserVoucher::where('user_id', $order->user_id)
                    ->where('voucher_id', $order->voucher_id)
                    ->where('order_id', $order->id)
                    ->update(['is_used' => false, 'used_at' => null, 'order_id' => null]);
            }

            // Restore sold_count, and decrement active order counter
            foreach ($order->items as $item) {
                if ($item->product) {
                    $item->product->decrement('stock', $item->quantity);
                    $item->product->decrement('sold_count', $item->quantity);
                }
            }

            return response()->json([
                'message' => 'Pesanan berhasil dibatalkan',
                'order' => $order
            ]);
        });
    }

    /**
     * Pembaruan Catatan / Pesan untuk Santri oleh Wali/User setelah Checkout
     */
    public function updateUserOrderNotes(\App\Domains\Canteen\Requests\UpdateUserOrderNotesRequest $request, $id)
    {
        $user = $request->user();
        $orderNotes = !empty($request->input('order_notes')) ? trim($request->input('order_notes')) : null;

        // Sanitasi prefix identifikasi jika ada (seperti 'chk_' atau 'ord_')
        $cleanId = $id;
        if (is_string($cleanId)) {
            if (str_starts_with($cleanId, 'chk_')) {
                $cleanId = substr($cleanId, 4);
            } elseif (str_starts_with($cleanId, 'ord_')) {
                $cleanId = substr($cleanId, 4);
            }
        }

        return DB::transaction(function () use ($request, $cleanId, $id, $user, $orderNotes) {
            $query = Order::lockForUpdate();
            if (is_numeric($cleanId)) {
                $query->where('id', $cleanId);
            } else {
                $query->where(function ($q) use ($cleanId, $id) {
                    $q->where('checkout_id', $cleanId)
                      ->orWhere('checkout_id', $id);
                });
            }

            if (!$user->hasRole('admin') && !$user->hasRole('super_admin')) {
                $query->where('user_id', $user->id);
            }

            $order = $query->firstOrFail();

            if (!in_array($order->status, ['pending', 'processing']) && !$user->hasRole('admin') && !$user->hasRole('super_admin')) {
                return response()->json([
                    'message' => 'Pesan santri tidak dapat diubah karena pesanan sudah selesai atau dibatalkan.'
                ], 422);
            }

            // Update catatan santri pada pesanan utama
            $order->order_notes = $orderNotes;
            $order->save();

            // Jika pesanan merupakan bagian dari checkout gabungan (multi-toko), sinkronkan ke seluruh toko dalam checkout ini
            $syncedCount = 1;
            if (!empty($order->checkout_id)) {
                $syncQuery = Order::where('checkout_id', $order->checkout_id)
                    ->where('id', '!=', $order->id);

                if (!$user->hasRole('admin') && !$user->hasRole('super_admin')) {
                    $syncQuery->where('user_id', $user->id);
                }

                $syncedCount += $syncQuery->update(['order_notes' => $orderNotes]);
            }

            return response()->json([
                'message' => 'Pesan untuk santri berhasil diperbarui!',
                'order_notes' => $orderNotes,
                'synced_count' => $syncedCount,
                'order' => $order->fresh()->load(['items.product', 'canteen', 'voucher'])
            ]);
        });
    }

    // For User: Upload Payment Proof
    public function uploadPaymentProof(Request $request, $id)
    {
        $request->validate([
            'proof_of_payment' => 'required|array|min:1|max:5',
            'proof_of_payment.*' => 'required|file|max:15360',
        ]);

        $uploadResult = DB::transaction(function () use ($request, $id) {
            $user = $request->user();
            if ($user->hasRole('admin') || $user->hasRole('super_admin')) {
                $order = Order::lockForUpdate()->findOrFail($id);
            } else {
                $order = Order::where('user_id', $user->id)
                    ->lockForUpdate()
                    ->findOrFail($id);
            }

            if ($order->status === 'cancelled' && !$user->hasRole('admin') && !$user->hasRole('super_admin')) {
                abort(422, 'Tidak dapat mengunggah bukti pembayaran karena pesanan ini sudah dibatalkan.');
            }

            // Cegah upload jika toko sedang tutup (kecuali Admin/Super Admin)
            if (!$user->hasRole('admin') && !$user->hasRole('super_admin')) {
                $canteen = $order->canteen;
                if ($canteen && !$canteen->is_open) {
                    $openTime = $canteen->open_time ? substr($canteen->open_time, 0, 5) : '07:00';
                    $closeTime = $canteen->close_time ? substr($canteen->close_time, 0, 5) : '17:00';
                    abort(422, "Toko '{$canteen->name}' saat ini sedang tutup. Mohon unggah bukti pembayaran besok sesuai jam operasional toko buka ({$openTime} - {$closeTime} WIB).");
                }
            }

            $targetUser = $order->user ?: $user;

            $paths = [];
            $tempLocalPaths = [];
            foreach ($request->file('proof_of_payment') as $file) {
                $tempLocalPaths[] = $file->getRealPath();
                // Simpan di disk 'public' lokal terlebih dahulu untuk pengecekan cepat AI
                $paths[] = $this->storeOrderProofImage($file, $order, 'proof', 'public');
            }

            $existingProofs = is_array($order->proof_of_payment) ? $order->proof_of_payment : [];
            $mergedPaths = array_values(array_unique(array_merge($existingProofs, $paths)));
            $now = now('Asia/Jakarta');

            // Pindahkan tanggal pesanan otomatis ke hari pembayaran saat bukti bayar diunggah (bukan saat checkout)
            if (!empty($order->checkout_id)) {
                $linkedOrders = Order::where('checkout_id', $order->checkout_id)->lockForUpdate()->get();
                foreach ($linkedOrders as $linked) {
                    $linkedExisting = is_array($linked->proof_of_payment) ? $linked->proof_of_payment : [];
                    $linkedMerged = array_values(array_unique(array_merge($linkedExisting, $paths)));
                    $linked->created_at = $now;
                    $linked->proof_of_payment = $linkedMerged;
                    $linked->payment_status = 'waiting_confirmation';
                    $linked->save();
                    $linked->items()->update(['created_at' => $now]);
                }
            } else {
                $order->created_at = $now;
                $order->proof_of_payment = $mergedPaths;
                $order->payment_status = 'waiting_confirmation';
                $order->save();
                $order->items()->update(['created_at' => $now]);
            }

            return [
                'order' => !empty($order->checkout_id) ? $order->fresh() : $order,
                'uploaded_paths' => $paths,
                'temp_local_paths' => $tempLocalPaths,
                'checkout_id' => $order->checkout_id,
            ];
        });

        $order = $uploadResult['order'];
        $uploadedPaths = $uploadResult['uploaded_paths'] ?? [];
        $tempLocalPaths = $uploadResult['temp_local_paths'] ?? [];
        $checkoutId = $uploadResult['checkout_id'];

        $targetOrders = !empty($checkoutId)
            ? Order::where('checkout_id', $checkoutId)->get()
            : collect([$order]);

        $uploaderUser = $request->user();
        $targetOrderIds = $targetOrders->pluck('id')->toArray();

        // Verifikasi otomatis bukti bayar dengan Google Gemini AI Vision & Google Drive sync di latar belakang (Non-Blocking Fast Response)
        if (!empty($uploadedPaths)) {
            \App\Domains\Canteen\Jobs\ProcessPaymentProofAiJob::dispatchAfterResponse(
                $targetOrderIds,
                $uploadedPaths,
                $uploaderUser ? $uploaderUser->id : $order->user_id
            );
        }

        $freshOrder = $order->fresh()->load(['canteen', 'user', 'items.product', 'courier']);

        return response()->json([
            'message'               => 'Bukti pembayaran berhasil diunggah! Sistem AI sedang memvalidasi struk di latar belakang.',
            'ai_verified'           => false,
            'processing_background' => true,
            'order'                 => $freshOrder
        ]);
    }

    /**
     * Upload bukti bayar langsung per Checkout ID (Gabungan Multi-Toko)
     */
    public function uploadPaymentProofByCheckout(Request $request, $checkoutId)
    {
        $request->validate([
            'proof_of_payment' => 'required|array|min:1|max:5',
            'proof_of_payment.*' => 'required|file|max:15360',
        ]);

        $user = $request->user();

        $uploadResult = DB::transaction(function () use ($request, $checkoutId, $user) {
            $query = Order::where('checkout_id', $checkoutId)->lockForUpdate();
            if (!$user->hasRole('admin') && !$user->hasRole('super_admin')) {
                $query->where('user_id', $user->id);
            }
            $orders = $query->get();

            if ($orders->isEmpty()) {
                throw new \Exception("Pesanan dengan Kode Checkout {$checkoutId} tidak ditemukan.");
            }

            if ($orders->every(fn($o) => $o->status === 'cancelled') && !$user->hasRole('admin') && !$user->hasRole('super_admin')) {
                abort(422, 'Tidak dapat mengunggah bukti pembayaran karena pesanan ini sudah dibatalkan.');
            }

            // Cegah upload jika ada toko yang sedang tutup (kecuali Admin/Super Admin)
            if (!$user->hasRole('admin') && !$user->hasRole('super_admin')) {
                $closedCanteens = [];
                foreach ($orders as $o) {
                    if ($o->canteen && !$o->canteen->is_open) {
                        $openTime = $o->canteen->open_time ? substr($o->canteen->open_time, 0, 5) : '07:00';
                        $closeTime = $o->canteen->close_time ? substr($o->canteen->close_time, 0, 5) : '17:00';
                        $closedCanteens[] = "{$o->canteen->name} (Buka: {$openTime} - {$closeTime} WIB)";
                    }
                }
                if (!empty($closedCanteens)) {
                    $list = implode(', ', array_unique($closedCanteens));
                    abort(422, "Toko saat ini sedang tutup: {$list}. Mohon unggah bukti pembayaran besok sesuai jam operasional toko buka.");
                }
            }

            $targetUser = $orders->first()->user ?: $user;

            $targetOrder = $orders->first();
            $paths = [];
            $tempLocalPaths = [];
            foreach ($request->file('proof_of_payment') as $file) {
                $tempLocalPaths[] = $file->getRealPath();
                // Simpan di disk 'public' lokal terlebih dahulu untuk pengecekan cepat AI
                $paths[] = $this->storeOrderProofImage($file, $targetOrder, 'proof', 'public');
            }

            $now = now('Asia/Jakarta');
            foreach ($orders as $order) {
                $existing = is_array($order->proof_of_payment) ? $order->proof_of_payment : [];
                $merged = array_values(array_unique(array_merge($existing, $paths)));
                $order->created_at = $now;
                $order->proof_of_payment = $merged;
                $order->payment_status = 'waiting_confirmation';
                $order->save();
                $order->items()->update(['created_at' => $now]);
            }

            return [
                'orders' => $orders,
                'uploaded_paths' => $paths,
                'temp_local_paths' => $tempLocalPaths,
            ];
        });

        $orders = $uploadResult['orders'];
        $uploadedPaths = $uploadResult['uploaded_paths'] ?? [];
        $tempLocalPaths = $uploadResult['temp_local_paths'] ?? [];

        $uploaderUser = $request->user();
        $targetOrderIds = $orders->pluck('id')->toArray();

        // Verifikasi otomatis bukti bayar dengan Google Gemini AI Vision & Google Drive sync di latar belakang (Non-Blocking Fast Response)
        if (!empty($uploadedPaths)) {
            \App\Domains\Canteen\Jobs\ProcessPaymentProofAiJob::dispatchAfterResponse(
                $targetOrderIds,
                $uploadedPaths,
                $uploaderUser ? $uploaderUser->id : $orders->first()?->user_id
            );
        }

        $refreshedOrders = Order::where('checkout_id', $checkoutId)->get();

        return response()->json([
            'message'               => 'Bukti transfer berhasil diunggah! Sistem AI sedang memvalidasi struk di latar belakang.',
            'ai_verified'           => false,
            'processing_background' => true,
            'checkout_id'           => $checkoutId,
            'orders'                => $refreshedOrders->load(['canteen', 'user', 'items.product', 'courier'])
        ]);
    }

    // For Canteen / Admin Biasa: Upload payment proof on behalf of santri
    public function uploadPaymentProofByCanteen(Request $request, $id)
    {
        $request->validate([
            'proof_of_payment' => 'required',
            'proof_of_payment.*' => 'file|max:15360',
            'payment_status' => 'nullable|in:unpaid,waiting_confirmation,paid',
            'admin_notes' => 'nullable|string|max:2000',
        ]);

        $uploadResult = DB::transaction(function () use ($request, $id) {
            $order = $this->findCanteenOrder($request, $id, true);

            if ($order->status === 'cancelled' && !$request->user()->hasRole('admin') && !$request->user()->hasRole('super_admin')) {
                abort(422, 'Pesanan yang telah dibatalkan tidak dapat diunggah bukti pembayarannya.');
            }

            $files = $request->file('proof_of_payment');
            if (!is_array($files)) {
                $files = [$files];
            }

            // Simpan berkas di disk lokal 'public' terlebih dahulu agar respons upload instan (<0.3s) dan bebas error OAuth Google Drive
            $paths = [];
            foreach ($files as $file) {
                if ($file) {
                    $paths[] = $this->storeOrderProofImage($file, $order, 'proof', 'public');
                }
            }

            $existingProofs = is_array($order->proof_of_payment) ? $order->proof_of_payment : ($order->proof_of_payment ? [$order->proof_of_payment] : []);
            $mergedPaths = array_values(array_unique(array_merge($existingProofs, $paths)));

            // Default to 'paid' when canteen/admin uploads payment proof, or accept choice
            $newPaymentStatus = $request->input('payment_status', 'paid');
            $now = now('Asia/Jakarta');

            if ($request->filled('admin_notes')) {
                $order->admin_notes = $request->input('admin_notes');
            }

            if (!empty($order->checkout_id)) {
                $linkedOrders = Order::where('checkout_id', $order->checkout_id)->lockForUpdate()->get();
                foreach ($linkedOrders as $linked) {
                    $linkedExisting = is_array($linked->proof_of_payment) ? $linked->proof_of_payment : ($linked->proof_of_payment ? [$linked->proof_of_payment] : []);
                    $linkedMerged = array_values(array_unique(array_merge($linkedExisting, $paths)));
                    $linked->created_at = $now;
                    $linked->proof_of_payment = $linkedMerged;
                    $linked->payment_status = $newPaymentStatus;

                    if ($newPaymentStatus === 'paid' && $linked->status === 'pending') {
                        $linked->status = 'processing';
                        if (!$linked->courier_id) {
                            $assignedCourierId = DB::table('canteen_couriers')
                                ->where('canteen_id', $linked->canteen_id)
                                ->value('courier_id');
                            if (!$assignedCourierId) {
                                $assignedCourierId = \App\Domains\Auth\User::role('kurir')->value('id');
                            }
                            if ($assignedCourierId) {
                                $linked->courier_id = $assignedCourierId;
                            }
                        }
                    }

                    if ($request->filled('admin_notes')) {
                        $linked->admin_notes = $request->input('admin_notes');
                    }

                    $linked->save();
                    $linked->items()->update(['created_at' => $now]);
                }
            } else {
                $order->created_at = $now;
                $order->proof_of_payment = $mergedPaths;
                $order->payment_status = $newPaymentStatus;

                if ($newPaymentStatus === 'paid' && $order->status === 'pending') {
                    $order->status = 'processing';
                    if (!$order->courier_id) {
                        $assignedCourierId = DB::table('canteen_couriers')
                            ->where('canteen_id', $order->canteen_id)
                            ->value('courier_id');
                        if (!$assignedCourierId) {
                            $assignedCourierId = \App\Domains\Auth\User::role('kurir')->value('id');
                        }
                        if ($assignedCourierId) {
                            $order->courier_id = $assignedCourierId;
                        }
                    }
                }

                $order->save();
                $order->items()->update(['created_at' => $now]);
            }

            return [
                'order' => !empty($order->checkout_id) ? $order->fresh() : $order,
                'paths' => $paths,
            ];
        });

        $order = $uploadResult['order'];
        $paths = $uploadResult['paths'] ?? [];

        // Sinkronisasi ke Google Drive & Scanner AI di latar belakang (Non-Blocking Fast Response)
        if (!empty($paths)) {
            $orderId = $order->id;
            $firstLocalPath = $paths[0];
            dispatch(function () use ($orderId, $firstLocalPath) {
                try {
                    $targetOrder = Order::find($orderId);
                    if (!$targetOrder) return;

                    try {
                        $scanner = app(\App\Domains\Canteen\Services\ReceiptScannerService::class);
                        $firstScan = $scanner->scanReceipt($firstLocalPath);
                        if (!empty($firstScan['is_transfer_receipt'])) {
                            $targetOrder->payment_ocr_data = $firstScan;
                            if (!empty($firstScan['ref_number'])) {
                                $targetOrder->payment_ref_number = $firstScan['ref_number'];
                            }
                            $targetOrder->save();
                            if ($targetOrder->checkout_id) {
                                Order::where('checkout_id', $targetOrder->checkout_id)
                                    ->where('id', '!=', $targetOrder->id)
                                    ->update([
                                        'payment_ocr_data' => json_encode($firstScan),
                                        'payment_ref_number' => $targetOrder->payment_ref_number
                                    ]);
                            }
                        }
                    } catch (\Throwable $scanErr) {
                        \Illuminate\Support\Facades\Log::warning("[uploadPaymentProofByCanteen] OCR background failed: " . $scanErr->getMessage());
                    }

                    $controller = app(\App\Http\Controllers\Controller::class);
                    $controller->syncProofToGoogleDrive($targetOrder, 'proof_of_payment');
                } catch (\Throwable $e) {
                    \Illuminate\Support\Facades\Log::warning("[uploadPaymentProofByCanteen] Background sync to Google Drive failed: " . $e->getMessage());
                }
            })->afterResponse();
        }

        return response()->json([
            'message' => 'Bukti transfer berhasil diunggah dan status pembayaran diperbarui!',
            'order' => $order->load(['canteen', 'user', 'items.product', 'courier'])
        ]);
    }

    // For Canteen: Get list of all santri users for manual order creation
    public function getSantriList(Request $request)
    {
        $users = User::role('user')
            ->select('id', 'name', 'santri_name', 'santri_room', 'santri_class', 'santri_level', 'phone')
            ->orderBy('name', 'asc')
            ->get();
        return response()->json($users);
    }

    // For Canteen: Create manual order on behalf of santri
    public function createOrderByCanteen(Request $request)
    {
        $canteen = $this->getActiveCanteen($request);
        if (!$canteen) {
            return response()->json(['message' => 'Anda belum memiliki kantin'], 404);
        }

        $request->validate([
            'user_id' => 'required|exists:users,id',
            'total_price' => 'required|numeric|min:0',
            'custom_notes' => 'required|string',
            'delivery_location' => 'nullable|string',
        ]);

        $targetUser = User::findOrFail($request->user_id);
        $deliveryLocation = $request->delivery_location ?: 
            ("Santri: " . ($targetUser->santri_name ?: $targetUser->name) . " | " . $targetUser->santri_room . " | " . $targetUser->santri_class . "/" . $targetUser->santri_level);

        $pricing = Order::getPricingConfig();
        $admin_fee = $pricing['base_admin_fee'];
        $delivery_fee = $pricing['base_delivery_fee'];
        $productPrice = (float) $request->total_price;
        $totalPrice = $productPrice > 0 ? ($productPrice + $admin_fee + $delivery_fee) : 0;

        // ✅ Tidak ada auto-assign kurir — biarkan kantin assign manual via workflow normal
        $courierId = null;

        $order = Order::create([
            'user_id' => $targetUser->id,
            'canteen_id' => $canteen->id,
            'courier_id' => $courierId,
            'is_custom' => true,
            'custom_notes' => $request->custom_notes,
            'status' => 'processing',
            'payment_status' => 'unpaid',
            'total_price' => $totalPrice,
            'admin_fee' => $admin_fee,
            'delivery_fee' => $delivery_fee,
            'delivery_location' => $deliveryLocation,
            'recipient_santri_name' => $targetUser->is_teacher ? $targetUser->name : ($targetUser->santri_name ?: $targetUser->name),
            'recipient_santri_room' => $targetUser->is_teacher ? ($targetUser->teacher_unit ?: $deliveryLocation) : ($targetUser->santri_room ?: $deliveryLocation),
            'recipient_santri_class' => $targetUser->is_teacher ? null : $targetUser->santri_class,
            'recipient_santri_level' => $targetUser->is_teacher ? null : $targetUser->santri_level,
            'recipient_phone' => $targetUser->phone,
        ]);

        return response()->json(['message' => 'Pesanan manual berhasil dibuat untuk santri!', 'order' => $order], 201);
    }

    // For Canteen: Set/update custom order price
    public function setCustomOrderPrice(Request $request, $id)
    {
        $order = $this->findCanteenOrder($request, $id);

        if ($order->payment_status === 'paid') {
            return response()->json(['message' => 'Pesanan sudah berstatus Lunas, harga tidak dapat diubah lagi.'], 400);
        }

        $request->validate([
            'total_price' => 'required|numeric|min:0',
            'canteen_id' => 'nullable|exists:canteens,id',
        ]);

        $productPrice = (float) $request->total_price;
        $canteen = $request->filled('canteen_id')
            ? Canteen::find($request->canteen_id)
            : $order->canteen;
        $category = $canteen ? ($canteen->category ?? 'kauman') : 'kauman';

        // ✅ Gunakan getPricingConfig() dengan prioritas tarif pesanan khusus (Ongkir 3.500, Admin 2.500)
        $pricing = Order::getPricingConfig();
        $defaultAdminFee = $order->is_custom ? $pricing['custom_admin_fee'] : $pricing['base_admin_fee'];
        $defaultDeliveryFee = $order->is_custom ? $pricing['custom_delivery_fee'] : $pricing['base_delivery_fee'];
        $admin_fee = ((float) $order->admin_fee > 0) ? (float) $order->admin_fee : $defaultAdminFee;
        $delivery_fee = ((float) $order->delivery_fee > 0) ? (float) $order->delivery_fee : $defaultDeliveryFee;

        $total_price = $productPrice > 0 ? ($productPrice + $admin_fee + $delivery_fee) : 0;

        $updateData = [
            'total_price' => $total_price,
            'admin_fee' => $admin_fee,
            'delivery_fee' => $delivery_fee,
        ];

        if ($request->filled('canteen_id')) {
            $updateData['canteen_id'] = $request->canteen_id;
        }

        $order->update($updateData);

        return response()->json([
            'message' => 'Harga barang pesanan khusus berhasil diperbarui',
            'order' => $order->fresh()->load(['canteen', 'user', 'items.product', 'courier'])
        ]);
    }

    /**
     * Dapatkan riwayat harga terakhir cerdas untuk pesanan khusus (Smart Price History)
     */
    public function getSmartPriceHistory(Request $request)
    {
        $query = $request->query('query', '');
        $orderId = $request->query('order_id');

        $result = app(\App\Domains\Canteen\Services\SmartPriceHistoryService::class)
            ->findLatestPrice($query, null, $orderId ? (int)$orderId : null);

        return response()->json($result);
    }

    // For Canteen: Get order recapitulation (per product/canteen and per santri/wali)
    public function recap(Request $request)
    {
        $canteenId = $request->query('canteen_id');
        $user = $request->user();
        $isAdmin = $user && ($user->hasRole('admin') || $user->hasRole('super_admin'));

        if ($isAdmin) {
            $userCanteenIds = Canteen::pluck('id');
        } else {
            $userCanteenIds = $user ? $user->canteens()->pluck('id') : collect();
        }

        if ($userCanteenIds->isEmpty()) {
            return response()->json(['message' => 'Kantin tidak ditemukan'], 404);
        }

        $period = $request->get('period', 'day');
        $startDate = $request->query('start_date');
        $endDate = $request->query('end_date');

        $query = Order::forRecap()->filterPeriod($period, $startDate, $endDate);

        if ($canteenId && $canteenId !== 'all') {
            if (!$isAdmin && !$userCanteenIds->contains($canteenId)) {
                return response()->json(['message' => 'Anda tidak memiliki akses ke kantin ini'], 403);
            }
            $query->where('canteen_id', $canteenId);
        } else {
            $query->whereIn('canteen_id', $userCanteenIds);
        }

        $orders = $query->orderBy('created_at', 'asc')->orderBy('id', 'asc')->get();

        return response()->json(Order::calculateRecap($orders, $period));
    }

    /**
     * Dapatkan konfigurasi tarif & biaya aktif untuk frontend
     */
    public function pricingConfig(): \Illuminate\Http\JsonResponse
    {
        return response()->json([
            'success' => true,
            'data'    => Order::getPricingConfig(),
        ]);
    }

    /**
     * Update checklist barang pesanan khusus (misal dicentang kurir saat belanja)
     */
    public function updateCustomItems(Request $request, $id): \Illuminate\Http\JsonResponse
    {
        $order = Order::findOrFail($id);

        $customItems = $request->input('custom_items');
        if (!is_array($customItems)) {
            return response()->json(['message' => 'Format checklist tidak valid'], 422);
        }

        $order->update([
            'custom_items' => $customItems,
        ]);

        return response()->json([
            'message' => 'Checklist belanja berhasil diperbarui',
            'custom_items' => $order->custom_items,
        ]);
    }

    /**
     * Parse ulang catatan titip beli menjadi checklist barang
     */
    public function parseCustomOrderNotes(Request $request, $id): \Illuminate\Http\JsonResponse
    {
        $order = Order::findOrFail($id);
        $notes = $request->input('custom_notes', $order->custom_notes);

        $parser = app(\App\Domains\Canteen\Services\CustomOrderParserService::class);
        $customItems = $parser->parseNotes($notes);

        $order->update([
            'custom_notes' => $notes,
            'custom_items' => $customItems,
        ]);

        return response()->json([
            'message' => 'Catatan pesanan khusus berhasil diparsing menjadi checklist',
            'custom_items' => $customItems,
        ]);
    }

    /**
     * Bayar satu pesanan menggunakan Saldo Higo Wallet
     */
    public function payWithWallet(Request $request, $id)
    {
        return DB::transaction(function () use ($request, $id) {
            $user = User::where('id', $request->user()->id)->lockForUpdate()->firstOrFail();
            $order = Order::where('id', $id)->where('user_id', $user->id)->lockForUpdate()->firstOrFail();

            if ($order->payment_status === 'paid') {
                return response()->json(['message' => 'Pesanan ini sudah lunas.'], 422);
            }
            if ($order->status === 'cancelled') {
                return response()->json(['message' => 'Pesanan yang dibatalkan tidak dapat dibayar.'], 422);
            }

            $total = (float) $order->total_price;
            if ((float) ($user->balance ?? 0) < $total) {
                return response()->json([
                    'message' => 'Saldo Higo Wallet tidak mencukupi. Silakan Top Up terlebih dahulu.',
                ], 422);
            }

            $before = (float) $user->balance;
            $after = $before - $total;
            $user->balance = $after;
            $user->save();

            $order->update(['payment_status' => 'paid']);

            WalletTransaction::create([
                'user_id' => $user->id,
                'type' => 'payment',
                'amount' => $total,
                'balance_before' => $before,
                'balance_after' => $after,
                'status' => 'completed',
                'order_id' => $order->id,
                'description' => "Pembayaran Pesanan #{$order->id}",
            ]);

            return response()->json([
                'message' => 'Pembayaran menggunakan Higo Wallet berhasil! Pesanan kini berstatus Lunas.',
                'balance' => $after,
                'order' => $order->fresh(['canteen', 'items.product', 'courier']),
            ]);
        });
    }

    /**
     * Bayar seluruh pesanan dalam 1 checkout_id menggunakan Saldo Higo Wallet
     */
    public function payCheckoutWithWallet(Request $request, $checkoutId)
    {
        return DB::transaction(function () use ($request, $checkoutId) {
            $user = User::where('id', $request->user()->id)->lockForUpdate()->firstOrFail();
            $orders = Order::where('checkout_id', $checkoutId)
                ->where('user_id', $user->id)
                ->where('status', '!=', 'cancelled')
                ->where('payment_status', '!=', 'paid')
                ->lockForUpdate()
                ->get();

            if ($orders->isEmpty()) {
                return response()->json(['message' => 'Tidak ada tagihan yang perlu dibayar untuk checkout ini.'], 422);
            }

            $total = (float) $orders->sum('total_price');
            if ((float) ($user->balance ?? 0) < $total) {
                return response()->json([
                    'message' => 'Saldo Higo Wallet tidak mencukupi. Silakan Top Up terlebih dahulu.',
                ], 422);
            }

            $before = (float) $user->balance;
            $after = $before - $total;
            $user->balance = $after;
            $user->save();

            Order::whereIn('id', $orders->pluck('id'))->update(['payment_status' => 'paid']);

            WalletTransaction::create([
                'user_id' => $user->id,
                'type' => 'payment',
                'amount' => $total,
                'balance_before' => $before,
                'balance_after' => $after,
                'status' => 'completed',
                'order_id' => $orders->first()->id,
                'description' => "Pembayaran Wadah Checkout {$checkoutId}",
            ]);

            return response()->json([
                'message' => 'Seluruh tagihan dalam wadah ini berhasil dibayar menggunakan Higo Wallet!',
                'balance' => $after,
            ]);
        });
    }
}
