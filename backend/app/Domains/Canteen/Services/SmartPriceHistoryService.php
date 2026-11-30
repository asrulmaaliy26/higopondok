<?php

namespace App\Domains\Canteen\Services;

use App\Domains\Canteen\Order;
use Carbon\Carbon;
use Illuminate\Support\Facades\Log;

class SmartPriceHistoryService
{
    /**
     * Runtime cache untuk mencegah query berulang dalam 1 lifecycle request
     */
    protected static array $runtimeCache = [];

    /**
     * Cari riwayat harga terakhir pesanan khusus berdasarkan catatan/item
     *
     * @param string|null $notes
     * @param array|null $customItems
     * @param int|null $excludeOrderId
     * @return array
     */
    public function findLatestPrice(?string $notes, ?array $customItems = null, ?int $excludeOrderId = null): array
    {
        $rawSearchText = $this->extractCleanItemName($notes, $customItems);

        if (empty($rawSearchText)) {
            return ['found' => false];
        }

        $cacheKey = strtolower(trim($rawSearchText)) . '_' . ($excludeOrderId ?? 0);
        if (isset(self::$runtimeCache[$cacheKey])) {
            return self::$runtimeCache[$cacheKey];
        }

        // Tokenize kata kunci penting (panjang kata >= 3 karakter, abaikan stop words)
        $keywords = $this->extractKeywords($rawSearchText);
        if (empty($keywords)) {
            return self::$runtimeCache[$cacheKey] = ['found' => false];
        }

        // Cari di tabel orders yang merupakan custom order dan sudah memiliki harga riil (> 0)
        $query = Order::query()
            ->where(function ($q) {
                $q->where('is_custom', true)
                  ->orWhereNotNull('custom_notes');
            })
            ->where('status', '!=', 'cancelled')
            ->where('total_price', '>', 0);

        if ($excludeOrderId) {
            $query->where('id', '!=', $excludeOrderId);
        }

        // Pencarian bertingkat:
        // Prioritas 1: Cocok dengan seluruh kata kunci utama (AND)
        // Prioritas 2: Scoring kecocokan kata kunci terbanyak (Fuzzy match)
        $matchedOrder = null;

        $andQuery = clone $query;
        $andQuery->where(function ($sub) use ($keywords) {
            foreach ($keywords as $kw) {
                $sub->where(function ($kQ) use ($kw) {
                    $kQ->where('custom_notes', 'like', "%{$kw}%")
                       ->orWhere('custom_items', 'like', "%{$kw}%");
                });
            }
        });

        $matchedOrder = $andQuery->orderByDesc('created_at')->orderByDesc('id')->first();

        // Jika tidak ketemu kombinasi semua kata, cari yang paling banyak mencocokkan kata kunci
        if (!$matchedOrder && count($keywords) > 1) {
            $candidates = (clone $query)->where(function ($sub) use ($keywords) {
                foreach ($keywords as $kw) {
                    $sub->orWhere('custom_notes', 'like', "%{$kw}%")
                        ->orWhere('custom_items', 'like', "%{$kw}%");
                }
            })->orderByDesc('created_at')->orderByDesc('id')->take(10)->get();

            $bestScore = 0;
            $bestCandidate = null;

            foreach ($candidates as $cand) {
                $candText = strtolower(($cand->custom_notes ?? '') . ' ' . json_encode($cand->custom_items ?? []));
                $score = 0;
                foreach ($keywords as $kw) {
                    if (str_contains($candText, $kw)) {
                        $score++;
                    }
                }
                if ($score > $bestScore) {
                    $bestScore = $score;
                    $bestCandidate = $cand;
                }
            }

            if ($bestCandidate && $bestScore >= 1) {
                $matchedOrder = $bestCandidate;
            }
        }

        if (!$matchedOrder) {
            return self::$runtimeCache[$cacheKey] = ['found' => false];
        }

        // Hitung harga riil produk (total_price dikurangi ongkir & admin)
        $delFee = (float) ($matchedOrder->delivery_fee > 0 ? $matchedOrder->delivery_fee : 3500);
        $admFee = (float) ($matchedOrder->admin_fee > 0 ? $matchedOrder->admin_fee : 2500);
        $realProductPrice = max(0, (float) $matchedOrder->total_price - $delFee - $admFee);

        if ($realProductPrice <= 0) {
            return self::$runtimeCache[$cacheKey] = ['found' => false];
        }

        $dateObj = $matchedOrder->created_at ? Carbon::parse($matchedOrder->created_at) : Carbon::now();
        $formattedDate = $this->formatIndonesianDate($dateObj);
        $formattedPrice = 'Rp ' . number_format($realProductPrice, 0, ',', '.');

        $result = [
            'found' => true,
            'product_price' => $realProductPrice,
            'formatted_price' => $formattedPrice,
            'order_id' => $matchedOrder->id,
            'date' => $dateObj->toDateString(),
            'formatted_date' => $formattedDate,
            'matched_item' => $rawSearchText,
            'system_note' => "Barang ini terakhir dibeli seharga {$formattedPrice} pada {$formattedDate}."
        ];

        return self::$runtimeCache[$cacheKey] = $result;
    }

    /**
     * Bersihkan teks catatan menjadi nama item yang bersih untuk dicari
     */
    public function extractCleanItemName(?string $notes, ?array $customItems = null): string
    {
        // 1. Jika ada custom_items yang terstruktur, ambil nama item pertamanya
        if (!empty($customItems) && is_array($customItems)) {
            foreach ($customItems as $it) {
                $candidate = is_array($it) ? ($it['item'] ?? '') : '';
                // Lewati item boilerplate seperti "[toko: Bebas / Dipilihkan Kantin]" atau "(estimasi Anggaran: Rp..."
                if ($candidate && !preg_match('/\[toko:|\(estimasi/i', $candidate)) {
                    $cleaned = $this->sanitizeText($candidate);
                    if (!empty($cleaned)) {
                        return $cleaned;
                    }
                }
            }
        }

        if (empty($notes)) {
            return '';
        }

        return $this->sanitizeText($notes);
    }

    /**
     * Sanitasi teks bebas dari format estimasi, boilerplate toko, & awalan titip beli
     */
    protected function sanitizeText(string $text): string
    {
        // Hapus blok [Toko: ...]
        $cleaned = preg_replace('/\[.*?\]/u', ' ', $text);

        // Hapus blok estimasi anggaran (Estimasi Anggaran: Rp ...)
        $cleaned = preg_replace('/\(estimasi.*?\)/iu', ' ', $cleaned);
        $cleaned = preg_replace('/estimasi\s+anggaran.*$/iu', ' ', $cleaned);

        // Hapus awalan umum santri
        $prefixes = [
            '/^\s*tolong\s+dibelikan\s+/iu',
            '/^\s*tolong\s+belikan\s+/iu',
            '/^\s*tolong\s+beli\s+/iu',
            '/^\s*titip\s+belikan\s+/iu',
            '/^\s*titip\s+beli\s+/iu',
            '/^\s*titip\s+/iu',
            '/^\s*mohon\s+belikan\s+/iu',
            '/^\s*mohon\s+beli\s+/iu',
            '/^\s*beli\s+/iu',
            '/^\s*belikan\s+/iu',
        ];

        foreach ($prefixes as $p) {
            $cleaned = preg_replace($p, '', $cleaned);
        }

        // Hapus emoji & karakter non-alfanumerik berlebih
        $cleaned = preg_replace('/[^\p{L}\p{N}\s]/u', ' ', $cleaned);
        $cleaned = preg_replace('/\s+/', ' ', $cleaned);

        return trim($cleaned);
    }

    /**
     * Ekstrak kata kunci penting dari nama item
     */
    protected function extractKeywords(string $text): array
    {
        $words = explode(' ', strtolower($text));
        $stopWords = [
            'yang', 'yg', 'dan', 'di', 'ke', 'dari', 'ini', 'itu', 'untuk', 'sama', 'nya',
            'ada', 'bisa', 'mau', 'dong', 'ya', 'min', 'kak', 'pak', 'bu', 'mas', 'mbak',
            'tolong', 'titip', 'belikan', 'beli', 'sedikit', 'dikasih', 'pake', 'pakai',
            'rasa', 'warna', 'ukuran', 'bungkus', 'biji', 'buah', 'pcs', 'saset', 'porsi',
            'kotak', 'botol', 'strip', 'lusin', 'pack', 'cup', 'gelas'
        ];

        $keywords = [];
        foreach ($words as $w) {
            $w = trim($w);
            if (strlen($w) >= 3 && !in_array($w, $stopWords) && !is_numeric($w)) {
                $keywords[] = $w;
            }
        }

        return array_unique($keywords);
    }

    /**
     * Format tanggal Indonesia (contoh: 25 Nov 2026)
     */
    protected function formatIndonesianDate(Carbon $date): string
    {
        $months = [
            1 => 'Jan', 2 => 'Feb', 3 => 'Mar', 4 => 'Apr',
            5 => 'Mei', 6 => 'Jun', 7 => 'Jul', 8 => 'Agu',
            9 => 'Sep', 10 => 'Okt', 11 => 'Nov', 12 => 'Des'
        ];

        $day = $date->format('j');
        $month = $months[(int)$date->format('n')] ?? $date->format('M');
        $year = $date->format('Y');

        return "{$day} {$month} {$year}";
    }
}
