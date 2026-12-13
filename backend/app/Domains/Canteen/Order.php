<?php

namespace App\Domains\Canteen;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\SoftDeletes;
use Carbon\Carbon;
use App\Domains\Auth\User;
use App\Domains\Canteen\Canteen;
use App\Domains\Canteen\OrderItem;
use App\Traits\LogsActivity;

class Order extends Model
{
    use HasFactory, LogsActivity, SoftDeletes;

    // Konstanta Bisnis Finansial & Tarif Higo Pondok (Opsi B)
    public const BASE_DELIVERY_FEE = 3000.0;
    public const BASE_ADMIN_FEE = 2000.0;
    public const CUSTOM_DELIVERY_FEE = 3500.0; // Ongkir kurir pesanan khusus
    public const CUSTOM_ADMIN_FEE = 2500.0;    // Biaya admin pesanan khusus
    public const EXTRA_DELIVERY_PER_5_ITEMS = 2000.0;
    public const EXTRA_ADMIN_PER_5_ITEMS = 3000.0;
    public const USER_THRESHOLD_COURIER_CUT = 1500.0; // Potongan ongkir dialihkan ke admin mulai user ke-2 dst (Kurir Rp 1.500, Admin Rp 3.500)
    public const USER_THRESHOLD_LIMIT = 1;            // Hanya user ke-1 yang tidak dipotong (mulai user ke-2 langsung dipotong)

    /**
     * Dapatkan konfigurasi tarif terpusat (membaca dari config/pricing.php dengan fallback ke konstanta kelas)
     */
    public static function getPricingConfig(): array
    {
        return [
            'base_delivery_fee'          => (float) config('pricing.base_delivery_fee', self::BASE_DELIVERY_FEE),
            'base_admin_fee'             => (float) config('pricing.base_admin_fee', self::BASE_ADMIN_FEE),
            'custom_delivery_fee'        => (float) config('pricing.custom_delivery_fee', self::CUSTOM_DELIVERY_FEE),
            'custom_admin_fee'           => (float) config('pricing.custom_admin_fee', self::CUSTOM_ADMIN_FEE),
            'extra_delivery_per_5_items' => (float) config('pricing.extra_delivery_per_5_items', self::EXTRA_DELIVERY_PER_5_ITEMS),
            'extra_admin_per_5_items'    => (float) config('pricing.extra_admin_per_5_items', self::EXTRA_ADMIN_PER_5_ITEMS),
            'user_threshold_limit'       => (int) config('pricing.user_threshold_limit', self::USER_THRESHOLD_LIMIT),
            'user_threshold_courier_cut' => (float) config('pricing.user_threshold_courier_cut', self::USER_THRESHOLD_COURIER_CUT),
        ];
    }

    protected $fillable = [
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
        'proof_of_delivery',
        'proof_of_purchase',
        'proof_of_payment',
        'is_courier_paid_by_canteen',
        'proof_courier_paid',
        'custom_notes',
        'order_notes',
        'custom_items',
        'admin_notes',
        'is_custom',
        'created_at',
        'order_for',
        'is_priority',
        'voucher_id',
        'voucher_discount',
        'payment_verified_by',
        'payment_ref_number',
        'payment_ocr_data',
        'recipient_santri_name',
        'recipient_santri_room',
        'recipient_santri_class',
        'recipient_santri_level',
        'recipient_phone',
    ];

    protected $casts = [
        'proof_of_delivery' => 'array',
        'proof_of_purchase' => 'array',
        'proof_of_payment' => 'array',
        'payment_ocr_data' => 'array',
        'custom_items' => 'array',
        'total_price' => 'float',
        'admin_fee' => 'float',
        'delivery_fee' => 'float',
        'is_courier_paid_by_canteen' => 'boolean',
        'is_custom' => 'boolean',
        'is_priority' => 'boolean',
        'voucher_discount' => 'float',
    ];

    protected $appends = [
        'hpp',
        'canteen_profit',
        'is_pindahan',
        'price_history',
    ];

    protected static function booted()
    {
        static::created(function (Order $order) {
            if ($order->is_custom) {
                $order->dispatchSpecialOrderNotification();
            }
        });
    }

    public function voucher()
    {
        return $this->belongsTo(Voucher::class);
    }

    public function user()
    {
        return $this->belongsTo(User::class);
    }

    public function canteen()
    {
        return $this->belongsTo(Canteen::class);
    }

    public function items()
    {
        return $this->hasMany(OrderItem::class);
    }

    public function courier()
    {
        return $this->belongsTo(User::class, 'courier_id');
    }

    public function courierTransfers()
    {
        return $this->hasMany(OrderCourierTransfer::class)->latest('id');
    }

    /**
     * Kirim notifikasi email latar belakang saat pesanan berstatus selesai (completed)
     */
    public function dispatchCompletedNotifications(): void
    {
        \App\Domains\Canteen\Jobs\SendOrderCompletedNotificationJob::dispatchAfterResponse($this->id);
    }

    /**
     * Kirim notifikasi email latar belakang saat pesanan khusus baru masuk (created)
     */
    public function dispatchSpecialOrderNotification(): void
    {
        \App\Domains\Canteen\Jobs\SendSpecialOrderNotificationJob::dispatchAfterResponse($this->id);
    }

    // ==========================================
    // LOCAL SCOPES
    // ==========================================

    /**
     * Scope untuk mengambil pesanan yang valid masuk ke rekapitulasi (processing & completed)
     */
    public function scopeForRecap($query)
    {
        return $query->whereIn('status', ['processing', 'completed'])
                     ->with(['user', 'items.product', 'canteen', 'courier', 'voucher']);
    }

    /**
     * Scope untuk memfilter pesanan berdasarkan periode tanggal
     */
    public function scopeFilterPeriod($query, ?string $period = 'day', ?string $startDate = null, ?string $endDate = null)
    {
        if ($startDate && $endDate) {
            $start = Carbon::parse($startDate, 'Asia/Jakarta')->startOfDay();
            $end = Carbon::parse($endDate, 'Asia/Jakarta')->endOfDay();
            return $query->whereBetween('created_at', [$start, $end]);
        }

        if ($period === 'all') {
            return $query;
        }

        if ($period === 'week') {
            return $query->whereBetween('created_at', [
                now('Asia/Jakarta')->startOfWeek(),
                now('Asia/Jakarta')->endOfWeek()
            ]);
        }

        if ($period === 'month') {
            return $query->whereMonth('created_at', now('Asia/Jakarta')->month)
                         ->whereYear('created_at', now('Asia/Jakarta')->year);
        }

        if ($period === 'year') {
            return $query->whereYear('created_at', now('Asia/Jakarta')->year);
        }

        // Default: day (hari ini)
        return $query->whereDate('created_at', now('Asia/Jakarta')->format('Y-m-d'));
    }

    // ==========================================
    // LOGIKA PERHITUNGAN AKUNTANSI & TARIF
    // ==========================================

    /**
     * Hitung tarif ongkir & admin saat checkout berdasarkan kuantitas barang
     * Aturan Dasar: Mengambil dari konfigurasi getPricingConfig() (Default Opsi B: Driver 3.000 + Admin 2.000).
     * Setiap kelipatan 5 produk (>5): +2.000 ke driver, +3.000 ke admin.
     */
    public static function calculateOrderFees(int $totalQuantity, $canteen = null): array
    {
        $cfg = self::getPricingConfig();
        $extraBlocks = max(0, (int) floor(($totalQuantity - 1) / 5));
        $extraDelivery = $extraBlocks * $cfg['extra_delivery_per_5_items'];
        $extraAdmin = $extraBlocks * $cfg['extra_admin_per_5_items'];

        $baseDelivery = $cfg['base_delivery_fee'];
        $baseAdmin = $cfg['base_admin_fee'];

        if ($canteen) {
            $cat = strtolower(is_object($canteen) ? ($canteen->category ?? 'kauman') : (string)$canteen);
            if ($cat === 'kauman') {
                $baseDelivery = 2000.0;
                $baseAdmin = 1000.0;
            } elseif ($cat === 'luar_zona' || $cat === 'luar') {
                $baseDelivery = 5000.0;
                $baseAdmin = 2000.0;
            } elseif ($cat === 'kota') {
                $baseDelivery = 3000.0;
                $baseAdmin = 2000.0;
            } elseif (is_object($canteen) && ((float)$canteen->delivery_fee > 0 || (float)$canteen->admin_fee > 0)) {
                if ((float)$canteen->delivery_fee > 0) $baseDelivery = (float)$canteen->delivery_fee;
                if ((float)$canteen->admin_fee > 0) $baseAdmin = (float)$canteen->admin_fee;
            }
        }

        $deliveryFee = $baseDelivery + $extraDelivery;
        $adminFee = $baseAdmin + $extraAdmin;

        return [
            'extra_blocks'       => $extraBlocks,
            'base_delivery_fee'  => $baseDelivery,
            'base_admin_fee'     => $baseAdmin,
            'extra_delivery_fee' => $extraDelivery,
            'extra_admin_fee'    => $extraAdmin,
            'delivery_fee'       => $deliveryFee,
            'admin_fee'          => $adminFee,
        ];
    }

    /**
     * Hitung tarif ongkir & admin dengan mempertimbangkan urutan user
     * pada toko yang sama dalam 1 hari kalender.
     *
     * Aturan:
     *   - User ke-1, 2, 3 : delivery_fee utuh, admin_fee normal.
     *   - User ke-4+       : delivery_fee dipotong (dialihkan ke admin).
     *
     * Grand Total yang dibayar user TETAP SAMA; hanya distribusi internal bergeser.
     *
     * @param int $totalQuantity  Total jumlah item dalam pesanan ini.
     * @param int $userDailyIndex Urutan user unik di toko ini hari ini (1-based).
     * @param mixed $canteen      Model Canteen atau string kategori zona.
     */
    public static function calculateUserRankedFees(int $totalQuantity, int $userDailyIndex, $canteen = null): array
    {
        $cfg = self::getPricingConfig();
        $base = self::calculateOrderFees($totalQuantity, $canteen);

        $courierCut = ($userDailyIndex > $cfg['user_threshold_limit'])
            ? min($base['delivery_fee'], (float) $cfg['user_threshold_courier_cut'])
            : 0.0;

        return array_merge($base, [
            'delivery_fee'         => $base['delivery_fee'] - $courierCut,
            'admin_fee'            => $base['admin_fee'] + $courierCut,
            'courier_cut_to_admin' => $courierCut,
            'user_daily_index'     => $userDailyIndex,
        ]);
    }

    /**
     * Tentukan urutan (1-based) user pada kantin tertentu pada tanggal tertentu.
     * Hanya menghitung pesanan dengan status pending/processing/completed (bukan cancelled).
     * Digunakan saat checkout untuk menentukan apakah user terkena potongan ongkir.
     *
     * @param int    $userId    ID user yang sedang checkout.
     * @param int    $canteenId ID kantin yang dituju.
     * @param string $date      Tanggal dalam format 'Y-m-d'.
     */
    public static function getUserDailyIndex(int $userId, int $canteenId, string $date, ?int $orderId = null): int
    {
        $query = self::whereDate('created_at', $date)
            ->where('canteen_id', $canteenId)
            ->whereIn('status', ['pending', 'processing', 'completed'])
            ->orderBy('id', 'asc');

        if ($orderId) {
            $ids = $query->pluck('id')->values();
            $pos = $ids->search($orderId);
            return $pos === false ? ($ids->count() + 1) : ($pos + 1);
        }

        return $query->count() + 1;
    }

    /**
     * Aksesor Subtotal Produk (HPJ) di luar ongkir dan admin
     */
    public function getProductsSubtotalAttribute(): float
    {
        if ($this->relationLoaded('items') && $this->items && $this->items->isNotEmpty()) {
            return (float) $this->items->sum(fn($i) => $i->subtotal_amount);
        }

        $cfg = self::getPricingConfig();
        $defDelivery = $this->is_custom ? $cfg['custom_delivery_fee'] : $cfg['base_delivery_fee'];
        $defAdmin = $this->is_custom ? $cfg['custom_admin_fee'] : $cfg['base_admin_fee'];
        $rawDelivery = (float) ($this->delivery_fee > 0 ? $this->delivery_fee : $defDelivery);
        $rawAdmin = (float) ($this->admin_fee > 0 ? $this->admin_fee : $defAdmin);
        return max(0, (float) $this->total_price - $rawDelivery - $rawAdmin);
    }

    /**
     * Aksesor Modal Belanja (HPP) total pesanan
     */
    public function getHppAttribute(): float
    {
        if ($this->relationLoaded('items') && $this->items && $this->items->isNotEmpty()) {
            return (float) $this->items->sum(fn($i) => $i->total_hpp);
        }

        $subtotal = $this->products_subtotal;
        return $subtotal > 1000 ? ($subtotal - 1000.0) : $subtotal;
    }

    /**
     * Aksesor Laba Toko (HPJ - HPP)
     */
    public function getCanteenProfitAttribute(): float
    {
        return $this->products_subtotal - $this->hpp;
    }

    /**
     * Aksesor Pendapatan Bersih Toko (Selisih HPJ dan HPP, ditambah ongkir jika tanpa kurir)
     */
    public function getCanteenIncomeAttribute(): float
    {
        $profit = (float) $this->canteen_profit;
        if (is_null($this->courier_id)) {
            $deliveryFee = (float) ($this->delivery_fee > 0 ? $this->delivery_fee : max(0, (float) $this->total_price - $this->products_subtotal - (float) $this->admin_fee));
            return $profit + $deliveryFee;
        }
        return $profit;
    }

    /**
     * Hitung metrik keuangan komprehensif untuk satu pesanan
     * Memperhitungkan batas user unik harian per toko (3 user pertama utuh, ke-4 dst dipotong)
     */
    public function getFinancialMetrics(int $userDailyIndex = 1): array
    {
        $cfg = self::getPricingConfig();
        $baseAdminStandard = $this->is_custom ? $cfg['custom_admin_fee'] : $cfg['base_admin_fee'];
        $baseDeliveryStandard = $this->is_custom ? $cfg['custom_delivery_fee'] : $cfg['base_delivery_fee'];

        // 3 user pertama tidak terkena potongan (0), user ke-4 dst terkena potongan ke admin
        $discountRate = ($userDailyIndex > $cfg['user_threshold_limit']) ? $cfg['user_threshold_courier_cut'] : 0.0;

        $dbDeliveryFee = (float) ($this->delivery_fee > 0 ? $this->delivery_fee : $baseDeliveryStandard);
        $dbAdminFee = (float) ($this->admin_fee > 0 ? $this->admin_fee : $baseAdminStandard);

        if ($dbAdminFee > $baseAdminStandard) {
            // Sudah tersimpan potongan sebelumnya di database (misal saat checkout user ke-4+)
            // dbAdminFee = 4.000, baseAdminStandard = 2.000 -> courierCutToAdmin = 2.000
            // dbDeliveryFee = 1.000 -> rawDeliveryFee kotor = 1.000 + 2.000 = 3.000
            $courierCutToAdmin = $dbAdminFee - $baseAdminStandard;
            $rawDeliveryFee = $dbDeliveryFee + $courierCutToAdmin;
            $deliveryFee = $dbDeliveryFee; // Bersih kurir
            $adminFee = $dbAdminFee;
            $baseAdminFee = $baseAdminStandard;
        } else {
            // Hitung potongan dinamis berdasarkan urutan user hari ini
            $rawDeliveryFee = $dbDeliveryFee;
            $courierCutToAdmin = min($rawDeliveryFee, $discountRate);
            $deliveryFee = max(0, $rawDeliveryFee - $courierCutToAdmin); // Bersih kurir
            $adminFee = $dbAdminFee + $courierCutToAdmin;
            $baseAdminFee = $dbAdminFee;
        }

        $voucherDiscount = (float) ($this->voucher_discount ?? 0);
        $netAdminFee = max(0, $adminFee - $voucherDiscount);

        $totalPrice = (float) $this->total_price;
        $productsSubtotal = $this->products_subtotal;
        $orderHpp = $this->hpp;
        $canteenProfit = $productsSubtotal - $orderHpp;

        return [
            'total_price' => $totalPrice,
            'products_subtotal' => $productsSubtotal,
            'hpp' => $orderHpp,
            'canteen_profit' => $canteenProfit,
            'raw_delivery_fee' => $rawDeliveryFee,
            'raw_admin_fee' => $dbAdminFee,
            'delivery_fee' => $deliveryFee,
            'admin_fee' => $adminFee,
            'base_admin_fee' => $baseAdminFee,
            'courier_cut_to_admin' => $courierCutToAdmin,
            'voucher_discount' => $voucherDiscount,
            'net_admin_fee' => $netAdminFee,
            'user_daily_index' => $userDailyIndex,
        ];
    }

    /**
     * Cek apakah pesanan merupakan pindahan dari tanggal sebelumnya (checkout_id berbeda tanggal dari created_at)
     */
    public function isPindahan(): bool
    {
        if (empty($this->checkout_id)) {
            return false;
        }
        if (preg_match('/CHK-(\d{4})(\d{2})(\d{2})/', $this->checkout_id, $matches)) {
            $checkoutDate = "{$matches[1]}-{$matches[2]}-{$matches[3]}";
            $orderDate = $this->created_at ? $this->created_at->format('Y-m-d') : null;
            return $orderDate && ($checkoutDate !== $orderDate);
        }
        return false;
    }

    /**
     * Aksesor is_pindahan otomatis di JSON
     */
    public function getIsPindahanAttribute(): bool
    {
        return $this->isPindahan();
    }

    /**
     * Aksesor riwayat harga terakhir cerdas untuk pesanan khusus (Smart Price History)
     */
    public function getPriceHistoryAttribute(): ?array
    {
        if (!$this->is_custom && empty($this->custom_notes)) {
            return null;
        }

        return app(\App\Domains\Canteen\Services\SmartPriceHistoryService::class)
            ->findLatestPrice($this->custom_notes, $this->custom_items, $this->id);
    }

    /**
     * Hitung rekapitulasi penjualan & keuangan kolektif terpusat
     * Digunakan secara konsisten oleh AdminOrderController dan OrderController (Kantin)
     */
    public static function calculateRecap($orders, string $period = 'day'): array
    {
        $totalProducts = 0;
        $totalHpp = 0;
        $totalDeliveryFee = 0;
        $totalAdminFee = 0;
        $totalBaseAdminFee = 0;
        $totalCourierCutToAdmin = 0;
        $totalVoucherDiscount = 0;
        $grandTotal = 0;

        $todayOrdersCount = 0;
        $pindahanOrdersCount = 0;
        $todayProducts = 0;
        $todayHpp = 0;
        $todayProfit = 0;
        $pindahanProducts = 0;
        $pindahanHpp = 0;
        $pindahanProfit = 0;

        $todayDeliveryFee = 0;
        $todayCourierNetDeliveryFee = 0;
        $todayCourierCutToAdmin = 0;
        $todayAdminFee = 0;
        $todayBaseAdminFee = 0;
        $todayVoucherDiscount = 0;
        $todayGrandTotal = 0;

        $pindahanDeliveryFee = 0;
        $pindahanCourierNetDeliveryFee = 0;
        $pindahanCourierCutToAdmin = 0;
        $pindahanAdminFee = 0;
        $pindahanBaseAdminFee = 0;
        $pindahanVoucherDiscount = 0;
        $pindahanGrandTotal = 0;

        $customOrdersCount = 0;
        $customProducts = 0;
        $customHpp = 0;
        $customProfit = 0;
        $customDeliveryFee = 0;
        $customCourierNetDeliveryFee = 0;
        $customCourierCutToAdmin = 0;
        $customAdminFee = 0;
        $customBaseAdminFee = 0;
        $customVoucherDiscount = 0;
        $customGrandTotal = 0;

        $canteenRecap = [];
        $dailyRecap = [];
        $userRecap = [];
        $courierRecap = [];
        $productBreakdown = [];
        $todayProductBreakdown = [];
        $pindahanProductBreakdown = [];
        $voucherBreakdown = [];

        // Lacak nomor urut pesanan per toko/kantin per tanggal (dalam 1 hari)
        // Aturan: Pesanan ke-1 di toko tersebut: Ongkir Kurir 3.000, Admin 2.000.
        // Pesanan ke-2 dan seterusnya di toko tersebut: Langsung dipotong 2.000 ke admin (Ongkir 1.000, Admin 4.000).
        $canteenDailyOrderCounts = [];

        foreach ($orders as $order) {
            $isPindahan = $order->isPindahan();
            $cId = $order->canteen_id;
            $userId = $order->user_id;
            $orderDate = $order->created_at ? $order->created_at->format('Y-m-d') : date('Y-m-d');
            $dayKey = $orderDate . '_' . $cId;

            if (!isset($canteenDailyOrderCounts[$dayKey])) {
                $canteenDailyOrderCounts[$dayKey] = 0;
            }

            $canteenDailyOrderCounts[$dayKey]++;
            $orderIndex = $canteenDailyOrderCounts[$dayKey];

            $metrics = $order->getFinancialMetrics($orderIndex);

            $productsSubtotal = $metrics['products_subtotal'];
            $orderHpp = $metrics['hpp'];
            $deliveryFee = $metrics['delivery_fee'];
            $adminFee = $metrics['admin_fee'];
            $baseAdminFee = $metrics['base_admin_fee'];
            $courierCutToAdmin = $metrics['courier_cut_to_admin'];
            $voucherDiscount = $metrics['voucher_discount'];
            $totalPrice = $metrics['total_price'];

            $totalProducts += $productsSubtotal;
            $totalHpp += $orderHpp;
            $totalDeliveryFee += $deliveryFee;
            $totalAdminFee += $adminFee;
            $totalBaseAdminFee += $baseAdminFee;
            $totalCourierCutToAdmin += $courierCutToAdmin;
            $totalVoucherDiscount += $voucherDiscount;
            $grandTotal += $totalPrice;

            if ($order->is_custom) {
                $customOrdersCount++;
                $customProducts += $productsSubtotal;
                $customHpp += $orderHpp;
                $customProfit += ($productsSubtotal - $orderHpp);
                $customDeliveryFee += $deliveryFee;
                $customCourierNetDeliveryFee += $deliveryFee;
                $customCourierCutToAdmin += $courierCutToAdmin;
                $customAdminFee += $adminFee;
                $customBaseAdminFee += $baseAdminFee;
                $customVoucherDiscount += $voucherDiscount;
                $customGrandTotal += $totalPrice;
            }

            if ($isPindahan) {
                $pindahanOrdersCount++;
                $pindahanProducts += $productsSubtotal;
                $pindahanHpp += $orderHpp;
                $pindahanProfit += ($productsSubtotal - $orderHpp);
                $pindahanDeliveryFee += $deliveryFee;
                $pindahanCourierNetDeliveryFee += $deliveryFee;
                $pindahanCourierCutToAdmin += $courierCutToAdmin;
                $pindahanAdminFee += $adminFee;
                $pindahanBaseAdminFee += $baseAdminFee;
                $pindahanVoucherDiscount += $voucherDiscount;
                $pindahanGrandTotal += $totalPrice;
            } else {
                $todayOrdersCount++;
                $todayProducts += $productsSubtotal;
                $todayHpp += $orderHpp;
                $todayProfit += ($productsSubtotal - $orderHpp);
                $todayDeliveryFee += $deliveryFee;
                $todayCourierNetDeliveryFee += $deliveryFee;
                $todayCourierCutToAdmin += $courierCutToAdmin;
                $todayAdminFee += $adminFee;
                $todayBaseAdminFee += $baseAdminFee;
                $todayVoucherDiscount += $voucherDiscount;
                $todayGrandTotal += $totalPrice;
            }

            // 1. Group by Canteen / Toko
            $cName = $order->canteen ? $order->canteen->name : 'Toko #' . $cId;
            if (!isset($canteenRecap[$cId])) {
                $canteenRecap[$cId] = [
                    'canteen_id' => $cId,
                    'canteen_name' => $cName,
                    'category' => $order->canteen->category ?? 'kauman',
                    'total_products' => 0,
                    'total_hpp' => 0,
                    'total_profit' => 0,
                    'total_delivery_fee' => 0,
                    'total_admin_fee' => 0,
                    'total_base_admin_fee' => 0,
                    'total_courier_cut_to_admin' => 0,
                    'total_voucher_discount' => 0,
                    'net_admin_fee' => 0,
                    'grand_total' => 0,
                    'order_count' => 0,
                ];
            }
            $canteenRecap[$cId]['total_products'] += $productsSubtotal;
            $canteenRecap[$cId]['total_hpp'] += $orderHpp;
            $canteenRecap[$cId]['total_profit'] += ($productsSubtotal - $orderHpp);
            $canteenRecap[$cId]['total_delivery_fee'] += $deliveryFee;
            $canteenRecap[$cId]['total_admin_fee'] += $adminFee;
            $canteenRecap[$cId]['total_base_admin_fee'] += $baseAdminFee;
            $canteenRecap[$cId]['total_courier_cut_to_admin'] += $courierCutToAdmin;
            $canteenRecap[$cId]['total_voucher_discount'] += $voucherDiscount;
            $canteenRecap[$cId]['net_admin_fee'] += max(0, $adminFee - $voucherDiscount);
            $canteenRecap[$cId]['grand_total'] += $totalPrice;
            $canteenRecap[$cId]['order_count'] += 1;

            // 1b. Group by Date / Harian (Rekap Harian per Tanggal: HPP, Ongkir, Admin, & Laba)
            if (!isset($dailyRecap[$orderDate])) {
                $cDate = $order->created_at ? $order->created_at->copy()->timezone('Asia/Jakarta') : \Carbon\Carbon::parse($orderDate, 'Asia/Jakarta');
                $cDate->locale('id');
                $dailyRecap[$orderDate] = [
                    'date' => $orderDate,
                    'date_formatted' => $cDate->translatedFormat('d M Y'),
                    'day_name' => $cDate->translatedFormat('l'),
                    'order_count' => 0,
                    'total_products' => 0,
                    'total_hpp' => 0,
                    'total_profit' => 0,
                    'total_delivery_fee' => 0,          // Ongkir Bersih Kurir
                    'total_courier_cut_to_admin' => 0,  // Potongan Pindahan Ongkir ke Kas Admin
                    'gross_delivery_fee' => 0,          // Total Ongkir Kotor
                    'total_admin_fee' => 0,
                    'total_base_admin_fee' => 0,
                    'total_voucher_discount' => 0,
                    'net_admin_fee' => 0,
                    'grand_total' => 0,
                    'canteens' => [],
                    'couriers' => [],
                ];
            }
            $dailyRecap[$orderDate]['order_count'] += 1;
            $dailyRecap[$orderDate]['total_products'] += $productsSubtotal;
            $dailyRecap[$orderDate]['total_hpp'] += $orderHpp;
            $dailyRecap[$orderDate]['total_profit'] += ($productsSubtotal - $orderHpp);
            $dailyRecap[$orderDate]['total_delivery_fee'] += $deliveryFee;
            $dailyRecap[$orderDate]['total_courier_cut_to_admin'] += $courierCutToAdmin;
            $dailyRecap[$orderDate]['gross_delivery_fee'] += ($deliveryFee + $courierCutToAdmin);
            $dailyRecap[$orderDate]['total_admin_fee'] += $adminFee;
            $dailyRecap[$orderDate]['total_base_admin_fee'] += $baseAdminFee;
            $dailyRecap[$orderDate]['total_voucher_discount'] += $voucherDiscount;
            $dailyRecap[$orderDate]['net_admin_fee'] += max(0, $adminFee - $voucherDiscount);
            $dailyRecap[$orderDate]['grand_total'] += $totalPrice;

            if (!isset($dailyRecap[$orderDate]['canteens'][$cId])) {
                $dailyRecap[$orderDate]['canteens'][$cId] = [
                    'canteen_id' => $cId,
                    'canteen_name' => $cName,
                    'order_count' => 0,
                    'total_products' => 0,
                    'total_hpp' => 0,
                    'total_profit' => 0,
                    'total_delivery_fee' => 0,
                    'total_admin_fee' => 0,
                    'grand_total' => 0,
                ];
            }
            $dailyRecap[$orderDate]['canteens'][$cId]['order_count'] += 1;
            $dailyRecap[$orderDate]['canteens'][$cId]['total_products'] += $productsSubtotal;
            $dailyRecap[$orderDate]['canteens'][$cId]['total_hpp'] += $orderHpp;
            $dailyRecap[$orderDate]['canteens'][$cId]['total_profit'] += ($productsSubtotal - $orderHpp);
            $dailyRecap[$orderDate]['canteens'][$cId]['total_delivery_fee'] += $deliveryFee;
            $dailyRecap[$orderDate]['canteens'][$cId]['total_admin_fee'] += $adminFee;
            $dailyRecap[$orderDate]['canteens'][$cId]['grand_total'] += $totalPrice;

            // Kurir breakdown pada hari ini
            $courierId = $order->courier_id ?: 0;
            $courierName = $order->courier ? $order->courier->name : ($courierId ? 'Kurir #' . $courierId : 'Tanpa Kurir');

            if (!isset($dailyRecap[$orderDate]['couriers'][$courierId])) {
                $dailyRecap[$orderDate]['couriers'][$courierId] = [
                    'courier_id' => $courierId,
                    'courier_name' => $courierName,
                    'order_count' => 0,
                    'delivery_fee' => 0,
                    'courier_cut_to_admin' => 0,
                    'gross_delivery_fee' => 0,
                    'grand_total' => 0,
                ];
            }
            $dailyRecap[$orderDate]['couriers'][$courierId]['order_count'] += 1;
            $dailyRecap[$orderDate]['couriers'][$courierId]['delivery_fee'] += $deliveryFee;
            $dailyRecap[$orderDate]['couriers'][$courierId]['courier_cut_to_admin'] += $courierCutToAdmin;
            $dailyRecap[$orderDate]['couriers'][$courierId]['gross_delivery_fee'] += ($deliveryFee + $courierCutToAdmin);
            $dailyRecap[$orderDate]['couriers'][$courierId]['grand_total'] += $totalPrice;

            // 2. Group by User / Wali (Fokus per User dengan Prestasi & Santri yang Dipesankan)
            $orderSantri = $order->recipient_santri_name ?: ($order->user?->santri_name ?: $order->user?->name ?: 'Santri #' . $userId);
            $orderRoom = $order->recipient_santri_room ?: ($order->delivery_location ?: ($order->user?->santri_room ?: ''));
            $orderClass = $order->recipient_santri_class ?: ($order->user?->santri_class ?: '');
            $waliName = $order->user ? $order->user->name : 'Wali #' . $userId;
            $waliPhone = $order->user ? $order->user->phone : ($order->recipient_phone ?? '');

            if (!isset($userRecap[$userId])) {
                $userRecap[$userId] = [
                    'user_id' => $userId,
                    'santri_name' => $orderSantri,
                    'wali_name' => $waliName,
                    'phone' => $waliPhone,
                    'santri_room' => $orderRoom,
                    'total_products' => 0,
                    'total_delivery_fee' => 0,
                    'total_admin_fee' => 0,
                    'total_base_admin_fee' => 0,
                    'total_courier_cut_to_admin' => 0,
                    'total_voucher_discount' => 0,
                    'net_admin_fee' => 0,
                    'grand_total' => 0,
                    'order_count' => 0,
                    'santris' => [],
                ];
            }
            $userRecap[$userId]['total_products'] += $productsSubtotal;
            $userRecap[$userId]['total_delivery_fee'] += $deliveryFee;
            $userRecap[$userId]['total_admin_fee'] += $adminFee;
            $userRecap[$userId]['total_base_admin_fee'] += $baseAdminFee;
            $userRecap[$userId]['total_courier_cut_to_admin'] += $courierCutToAdmin;
            $userRecap[$userId]['total_voucher_discount'] += $voucherDiscount;
            $userRecap[$userId]['net_admin_fee'] += max(0, $adminFee - $voucherDiscount);
            $userRecap[$userId]['grand_total'] += $totalPrice;
            $userRecap[$userId]['order_count'] += 1;

            $sKey = trim(strtolower($orderSantri));
            if ($sKey !== '' && $sKey !== '-') {
                if (!isset($userRecap[$userId]['santris'][$sKey])) {
                    $userRecap[$userId]['santris'][$sKey] = [
                        'name' => $orderSantri,
                        'room' => $orderRoom,
                        'class' => $orderClass,
                        'order_count' => 0,
                        'total_spent' => 0,
                    ];
                }
                $userRecap[$userId]['santris'][$sKey]['order_count']++;
                $userRecap[$userId]['santris'][$sKey]['total_spent'] += $totalPrice;
            }

            // 3. Group by Courier / Kurir
            $courierId = $order->courier_id ?: 0;
            $courierName = $order->courier ? $order->courier->name : 'Tanpa Kurir (Antar Sendiri)';

            if (!isset($courierRecap[$courierId])) {
                $courierRecap[$courierId] = [
                    'courier_id' => $courierId,
                    'courier_name' => $courierName,
                    'is_unassigned' => empty($order->courier_id),
                    'total_delivery_fee' => 0,
                    'total_courier_cut_to_admin' => 0,
                    'net_delivery_fee' => 0,
                    'grand_total' => 0,
                    'order_count' => 0,
                ];
            }
            $courierRecap[$courierId]['total_delivery_fee'] += $metrics['raw_delivery_fee'];
            $courierRecap[$courierId]['total_courier_cut_to_admin'] += $courierCutToAdmin;
            $courierRecap[$courierId]['net_delivery_fee'] += $deliveryFee;
            $courierRecap[$courierId]['grand_total'] += $totalPrice;
            $courierRecap[$courierId]['order_count'] += 1;

            // 4. Audit Log Voucher Terpakai (Beban Subsidi Kas Admin)
            if ($voucherDiscount > 0 || $order->voucher_id) {
                $v = $order->voucher;
                $voucherBreakdown[] = [
                    'order_id' => $order->id,
                    'order_date' => $order->created_at ? $order->created_at->format('Y-m-d H:i') : null,
                    'user_id' => $userId,
                    'santri_name' => $orderSantri,
                    'santri_room' => $orderRoom ?: ($order->user->santri_room ?? ''),
                    'canteen_id' => $cId,
                    'canteen_name' => $cName,
                    'voucher_id' => $order->voucher_id,
                    'voucher_code' => $v ? $v->code : 'PROMO',
                    'voucher_title' => $v ? $v->title : 'Voucher Diskon',
                    'discount_type' => $v ? $v->discount_type : 'delivery_fee',
                    'discount_amount' => $voucherDiscount,
                    'order_total' => $totalPrice,
                ];
            }

            // 5. Product Breakdown
            if ($order->items && $order->items->isNotEmpty()) {
                foreach ($order->items as $item) {
                    $prodId = $item->product_id ?: ('item_' . $item->id);
                    $prodName = $item->product ? $item->product->name : 'Produk Khusus';
                    $itemHpj = (float) $item->price;
                    $itemHpp = (float) $item->hpp;
                    $itemQty = (int) $item->quantity;
                    $itemSubtotal = (float) $item->subtotal_amount;
                    $itemTotalHpp = (float) $item->total_hpp;
                    $itemProfit = (float) $item->profit;

                    if (!isset($productBreakdown[$prodId])) {
                        $productBreakdown[$prodId] = [
                            'product_id' => $prodId,
                            'name' => $prodName,
                            'canteen_name' => $cName,
                            'hpp' => $itemHpp,
                            'hpj' => $itemHpj,
                            'total_quantity' => 0,
                            'total_subtotal' => 0,
                            'total_hpp' => 0,
                            'total_profit' => 0,
                            'is_custom' => false,
                        ];
                    }
                    $productBreakdown[$prodId]['total_quantity'] += $itemQty;
                    $productBreakdown[$prodId]['total_subtotal'] += $itemSubtotal;
                    $productBreakdown[$prodId]['total_hpp'] += $itemTotalHpp;
                    $productBreakdown[$prodId]['total_profit'] += $itemProfit;

                    if ($order->is_custom) {
                $customOrdersCount++;
                $customProducts += $productsSubtotal;
                $customHpp += $orderHpp;
                $customProfit += ($productsSubtotal - $orderHpp);
                $customDeliveryFee += $deliveryFee;
                $customCourierNetDeliveryFee += $deliveryFee;
                $customCourierCutToAdmin += $courierCutToAdmin;
                $customAdminFee += $adminFee;
                $customBaseAdminFee += $baseAdminFee;
                $customVoucherDiscount += $voucherDiscount;
                $customGrandTotal += $totalPrice;
            }

            if ($isPindahan) {
                        if (!isset($pindahanProductBreakdown[$prodId])) {
                            $pindahanProductBreakdown[$prodId] = [
                                'product_id' => $prodId,
                                'name' => $prodName,
                                'canteen_name' => $cName,
                                'hpp' => $itemHpp,
                                'hpj' => $itemHpj,
                                'total_quantity' => 0,
                                'total_subtotal' => 0,
                                'total_hpp' => 0,
                                'total_profit' => 0,
                                'is_custom' => false,
                                'is_pindahan' => true,
                            ];
                        }
                        $pindahanProductBreakdown[$prodId]['total_quantity'] += $itemQty;
                        $pindahanProductBreakdown[$prodId]['total_subtotal'] += $itemSubtotal;
                        $pindahanProductBreakdown[$prodId]['total_hpp'] += $itemTotalHpp;
                        $pindahanProductBreakdown[$prodId]['total_profit'] += $itemProfit;
                    } else {
                        if (!isset($todayProductBreakdown[$prodId])) {
                            $todayProductBreakdown[$prodId] = [
                                'product_id' => $prodId,
                                'name' => $prodName,
                                'canteen_name' => $cName,
                                'hpp' => $itemHpp,
                                'hpj' => $itemHpj,
                                'total_quantity' => 0,
                                'total_subtotal' => 0,
                                'total_hpp' => 0,
                                'total_profit' => 0,
                                'is_custom' => false,
                                'is_pindahan' => false,
                            ];
                        }
                        $todayProductBreakdown[$prodId]['total_quantity'] += $itemQty;
                        $todayProductBreakdown[$prodId]['total_subtotal'] += $itemSubtotal;
                        $todayProductBreakdown[$prodId]['total_hpp'] += $itemTotalHpp;
                        $todayProductBreakdown[$prodId]['total_profit'] += $itemProfit;
                    }
                }
            } else {
                $customNotes = trim($order->custom_notes ?? '');
                $prodName = !empty($customNotes) ? ('Titip Beli: ' . $customNotes) : 'Pesanan Khusus / Titip Beli';
                $prodKey = 'custom_' . $cId . '_' . md5($prodName);
                $customHpp = $orderHpp;
                $customProfit = $productsSubtotal - $customHpp;

                if (!isset($productBreakdown[$prodKey])) {
                    $productBreakdown[$prodKey] = [
                        'product_id' => $prodKey,
                        'name' => $prodName,
                        'canteen_name' => $cName,
                        'hpp' => $customHpp,
                        'hpj' => $productsSubtotal,
                        'total_quantity' => 0,
                        'total_subtotal' => 0,
                        'total_hpp' => 0,
                        'total_profit' => 0,
                        'is_custom' => true,
                    ];
                }
                $productBreakdown[$prodKey]['total_quantity'] += 1;
                $productBreakdown[$prodKey]['total_subtotal'] += $productsSubtotal;
                $productBreakdown[$prodKey]['total_hpp'] += $customHpp;
                $productBreakdown[$prodKey]['total_profit'] += $customProfit;

                if ($order->is_custom) {
                $customOrdersCount++;
                $customProducts += $productsSubtotal;
                $customHpp += $orderHpp;
                $customProfit += ($productsSubtotal - $orderHpp);
                $customDeliveryFee += $deliveryFee;
                $customCourierNetDeliveryFee += $deliveryFee;
                $customCourierCutToAdmin += $courierCutToAdmin;
                $customAdminFee += $adminFee;
                $customBaseAdminFee += $baseAdminFee;
                $customVoucherDiscount += $voucherDiscount;
                $customGrandTotal += $totalPrice;
            }

            if ($isPindahan) {
                    if (!isset($pindahanProductBreakdown[$prodKey])) {
                        $pindahanProductBreakdown[$prodKey] = [
                            'product_id' => $prodKey,
                            'name' => $prodName,
                            'canteen_name' => $cName,
                            'hpp' => $customHpp,
                            'hpj' => $productsSubtotal,
                            'total_quantity' => 0,
                            'total_subtotal' => 0,
                            'total_hpp' => 0,
                            'total_profit' => 0,
                            'is_custom' => true,
                            'is_pindahan' => true,
                        ];
                    }
                    $pindahanProductBreakdown[$prodKey]['total_quantity'] += 1;
                    $pindahanProductBreakdown[$prodKey]['total_subtotal'] += $productsSubtotal;
                    $pindahanProductBreakdown[$prodKey]['total_hpp'] += $customHpp;
                    $pindahanProductBreakdown[$prodKey]['total_profit'] += $customProfit;
                } else {
                    if (!isset($todayProductBreakdown[$prodKey])) {
                        $todayProductBreakdown[$prodKey] = [
                            'product_id' => $prodKey,
                            'name' => $prodName,
                            'canteen_name' => $cName,
                            'hpp' => $customHpp,
                            'hpj' => $productsSubtotal,
                            'total_quantity' => 0,
                            'total_subtotal' => 0,
                            'total_hpp' => 0,
                            'total_profit' => 0,
                            'is_custom' => true,
                            'is_pindahan' => false,
                        ];
                    }
                    $todayProductBreakdown[$prodKey]['total_quantity'] += 1;
                    $todayProductBreakdown[$prodKey]['total_subtotal'] += $productsSubtotal;
                    $todayProductBreakdown[$prodKey]['total_hpp'] += $customHpp;
                    $todayProductBreakdown[$prodKey]['total_profit'] += $customProfit;
                }
            }
        }

        // Finalisasi & Kalkulasi Prestasi per User (Wali)
        foreach ($userRecap as $uId => &$uData) {
            $sList = array_values($uData['santris'] ?? []);
            // Urutkan santri berdasarkan total belanja terbanyak
            usort($sList, fn($a, $b) => ($b['total_spent'] <=> $a['total_spent']) ?: ($b['order_count'] <=> $a['order_count']));
            
            $sCount = count($sList);
            $uData['santri_count'] = $sCount;
            $uData['santris_list'] = $sList;
            $uData['santri_names'] = implode(', ', array_column($sList, 'name'));

            // Level Prestasi User
            $oCount = (int) ($uData['order_count'] ?? 0);
            $gTot = (float) ($uData['grand_total'] ?? 0);

            if ($oCount >= 15 || $gTot >= 500000 || $sCount >= 4) {
                $uData['achievement'] = [
                    'tier' => 'Sultan',
                    'badge' => '👑 Sultan Pondok',
                    'icon' => 'Crown',
                    'color' => 'purple',
                    'description' => "Wali dermawan loyal: {$oCount} pesanan untuk {$sCount} santri",
                    'cls' => 'bg-purple-100 text-purple-900 border-purple-300 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800'
                ];
            } elseif ($oCount >= 8 || $gTot >= 250000 || $sCount >= 3) {
                $uData['achievement'] = [
                    'tier' => 'Platinum',
                    'badge' => '💎 Wali Prioritas',
                    'icon' => 'Sparkles',
                    'color' => 'indigo',
                    'description' => "Wali aktif: {$oCount} pesanan untuk {$sCount} santri",
                    'cls' => 'bg-indigo-100 text-indigo-900 border-indigo-300 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800'
                ];
            } elseif ($oCount >= 4 || $gTot >= 100000 || $sCount >= 2) {
                $uData['achievement'] = [
                    'tier' => 'Gold',
                    'badge' => '🥇 Wali Teladan',
                    'icon' => 'Medal',
                    'color' => 'amber',
                    'description' => "Wali rutin: {$oCount} pesanan untuk {$sCount} santri",
                    'cls' => 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
                ];
            } elseif ($oCount >= 2 || $gTot >= 50000) {
                $uData['achievement'] = [
                    'tier' => 'Silver',
                    'badge' => '⭐ Wali Rajin',
                    'icon' => 'Star',
                    'color' => 'blue',
                    'description' => "Wali setia: {$oCount} pesanan untuk {$sCount} santri",
                    'cls' => 'bg-blue-100 text-blue-900 border-blue-300 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800'
                ];
            } else {
                $uData['achievement'] = [
                    'tier' => 'Bronze',
                    'badge' => '🥉 Wali Baru',
                    'icon' => 'Award',
                    'color' => 'gray',
                    'description' => "Wali baru: {$oCount} pesanan untuk {$sCount} santri",
                    'cls' => 'bg-gray-100 text-gray-800 border-gray-300 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-700'
                ];
            }
        }
        unset($uData);

        // Sort breakdowns
        usort($productBreakdown, fn($a, $b) => $b['total_quantity'] <=> $a['total_quantity'] ?: $b['total_subtotal'] <=> $a['total_subtotal']);
        usort($todayProductBreakdown, fn($a, $b) => $b['total_quantity'] <=> $a['total_quantity'] ?: $b['total_subtotal'] <=> $a['total_subtotal']);
        usort($pindahanProductBreakdown, fn($a, $b) => $b['total_quantity'] <=> $a['total_quantity'] ?: $b['total_subtotal'] <=> $a['total_subtotal']);
        usort($canteenRecap, fn($a, $b) => $b['grand_total'] <=> $a['grand_total']);
        usort($userRecap, fn($a, $b) => $b['grand_total'] <=> $a['grand_total']);
        usort($courierRecap, fn($a, $b) => $b['order_count'] <=> $a['order_count'] ?: $b['net_delivery_fee'] <=> $a['net_delivery_fee']);

        // Urutkan rekap harian berdasarkan tanggal terbaru terlebih dahulu
        krsort($dailyRecap);
        foreach ($dailyRecap as &$dayItem) {
            $dayItem['canteens'] = array_values($dayItem['canteens']);
            usort($dayItem['canteens'], fn($a, $b) => $b['grand_total'] <=> $a['grand_total']);

            $cList = array_values($dayItem['couriers'] ?? []);
            // Urutkan kurir: ID 12 (Pak Faris) selalu Kurir 1, ID 794 (Pak Feri) selalu Kurir 2
            usort($cList, function($a, $b) {
                if ($a['courier_id'] == 12) return -1;
                if ($b['courier_id'] == 12) return 1;
                if ($a['courier_id'] == 794) return -1;
                if ($b['courier_id'] == 794) return 1;
                return $a['courier_id'] <=> $b['courier_id'];
            });

            // Ekstrak Kurir 1 (Pak Faris) dan Kurir 2 (Pak Feri)
            $c1 = null;
            $c2 = null;
            foreach ($cList as $cItem) {
                if ($cItem['courier_id'] == 12 || stripos($cItem['courier_name'], 'faris') !== false) {
                    $c1 = $cItem;
                } elseif ($cItem['courier_id'] == 794 || stripos($cItem['courier_name'], 'feri') !== false) {
                    $c2 = $cItem;
                }
            }

            $dayItem['couriers'] = $cList;
            $dayItem['courier_1'] = $c1 ?: [
                'courier_id' => 12,
                'courier_name' => 'Kurir pak faris',
                'order_count' => 0,
                'delivery_fee' => 0,
                'courier_cut_to_admin' => 0,
                'gross_delivery_fee' => 0,
                'grand_total' => 0,
            ];
            $dayItem['courier_2'] = $c2 ?: [
                'courier_id' => 794,
                'courier_name' => 'kurir pak feri',
                'order_count' => 0,
                'delivery_fee' => 0,
                'courier_cut_to_admin' => 0,
                'gross_delivery_fee' => 0,
                'grand_total' => 0,
            ];
        }
        unset($dayItem);

        return [
            'period' => $period,
            'summary' => [
                'total_products' => $totalProducts,
                'total_hpp' => $totalHpp,
                'total_profit' => ($totalProducts - $totalHpp),
                'total_delivery_fee' => $totalDeliveryFee,
                'total_courier_net_delivery_fee' => $totalDeliveryFee,
                'total_admin_fee' => $totalAdminFee,
                'total_base_admin_fee' => $totalBaseAdminFee,
                'total_courier_cut_to_admin' => $totalCourierCutToAdmin,
                'total_voucher_discount' => $totalVoucherDiscount,
                'net_admin_fee' => max(0, $totalAdminFee - $totalVoucherDiscount),
                'grand_total' => $grandTotal,
                'total_orders' => count($orders),
                'today_orders_count' => $todayOrdersCount,
                'pindahan_orders_count' => $pindahanOrdersCount,
                'today_products' => $todayProducts,
                'pindahan_products' => $pindahanProducts,
                'today_profit' => $todayProfit,
                'pindahan_profit' => $pindahanProfit,
                'has_pindahan' => $pindahanOrdersCount > 0,
                'has_custom' => $customOrdersCount > 0,
                'custom_orders_count' => $customOrdersCount,
                'custom_products' => $customProducts,
                'custom_hpp' => $customHpp,
                'custom_profit' => $customProfit,
                'custom_delivery_fee' => $customDeliveryFee,
                'custom_admin_fee' => $customAdminFee,
                'custom_grand_total' => $customGrandTotal,
                'custom_summary' => [
                    'total_orders' => $customOrdersCount,
                    'total_products' => $customProducts,
                    'total_hpp' => $customHpp,
                    'total_profit' => $customProfit,
                    'total_delivery_fee' => $customDeliveryFee,
                    'total_courier_net_delivery_fee' => $customCourierNetDeliveryFee,
                    'total_courier_cut_to_admin' => $customCourierCutToAdmin,
                    'total_admin_fee' => $customAdminFee,
                    'total_base_admin_fee' => $customBaseAdminFee,
                    'total_voucher_discount' => $customVoucherDiscount,
                    'net_admin_fee' => max(0, $customAdminFee - $customVoucherDiscount),
                    'grand_total' => $customGrandTotal,
                ],
                'today_summary' => [
                    'total_orders' => $todayOrdersCount,
                    'total_products' => $todayProducts,
                    'total_hpp' => $todayHpp,
                    'total_profit' => $todayProfit,
                    'total_delivery_fee' => $todayDeliveryFee,
                    'total_courier_net_delivery_fee' => $todayCourierNetDeliveryFee,
                    'total_courier_cut_to_admin' => $todayCourierCutToAdmin,
                    'total_admin_fee' => $todayAdminFee,
                    'total_base_admin_fee' => $todayBaseAdminFee,
                    'total_voucher_discount' => $todayVoucherDiscount,
                    'net_admin_fee' => max(0, $todayAdminFee - $todayVoucherDiscount),
                    'grand_total' => $todayGrandTotal,
                ],
                'pindahan_summary' => [
                    'total_orders' => $pindahanOrdersCount,
                    'total_products' => $pindahanProducts,
                    'total_hpp' => $pindahanHpp,
                    'total_profit' => $pindahanProfit,
                    'total_delivery_fee' => $pindahanDeliveryFee,
                    'total_courier_net_delivery_fee' => $pindahanCourierNetDeliveryFee,
                    'total_courier_cut_to_admin' => $pindahanCourierCutToAdmin,
                    'total_admin_fee' => $pindahanAdminFee,
                    'total_base_admin_fee' => $pindahanBaseAdminFee,
                    'total_voucher_discount' => $pindahanVoucherDiscount,
                    'net_admin_fee' => max(0, $pindahanAdminFee - $pindahanVoucherDiscount),
                    'grand_total' => $pindahanGrandTotal,
                ],
            ],
            'canteen_recap' => array_values($canteenRecap),
            'daily_recap' => array_values($dailyRecap),
            'user_recap' => array_values($userRecap),
            'courier_recap' => array_values($courierRecap),
            'product_breakdown' => array_values($productBreakdown),
            'today_product_breakdown' => array_values($todayProductBreakdown),
            'pindahan_product_breakdown' => array_values($pindahanProductBreakdown),
            'voucher_breakdown' => array_values($voucherBreakdown),
        ];
    }
}
