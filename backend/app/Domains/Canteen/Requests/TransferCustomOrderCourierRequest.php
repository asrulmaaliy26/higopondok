<?php

namespace App\Domains\Canteen\Requests;

use App\Domains\Canteen\Order;
use Illuminate\Foundation\Http\FormRequest;

class TransferCustomOrderCourierRequest extends FormRequest
{
    /**
     * Otorisasi pemindahan kurir untuk pesanan khusus:
     * - Admin & Super Admin: selalu diizinkan
     * - Kantin: pemilik kantin terkait
     * - Kurir: pemegang tugas saat ini (bisa oper ke rekan kurir / lepas ke antrean bebas),
     *          ATAU pesanan khusus belum ada kurirnya (kurir boleh klaim untuk dirinya sendiri)
     */
    public function authorize(): bool
    {
        $user = $this->user();
        if (!$user) {
            return false;
        }

        if ($user->hasRole('admin') || $user->hasRole('super_admin')) {
            return true;
        }

        $orderId = $this->route('id');
        if (!$orderId) {
            return false;
        }

        $order = Order::with('canteen:id,user_id')->find($orderId);
        if (!$order) {
            return true; // Teruskan ke controller agar mengembalikan 404 yang konsisten
        }

        // Pemilik kantin yang bersangkutan
        if ($user->hasRole('kantin') && $order->canteen && (int) $order->canteen->user_id === (int) $user->id) {
            return true;
        }

        // Kurir: pemegang saat ini ATAU pesanan khusus belum bertuan (unassigned)
        if ($user->hasRole('kurir')) {
            if ($order->courier_id !== null && (int) $order->courier_id === (int) $user->id) {
                return true;
            }

            if ($order->courier_id === null) {
                $targetCourierId = $this->input('courier_id');
                return $targetCourierId !== null && (int) $targetCourierId === (int) $user->id;
            }
        }

        return false;
    }

    public function rules(): array
    {
        return [
            'courier_id' => 'nullable|integer|exists:users,id',
            'reason' => 'nullable|string|max:255',
        ];
    }

    public function messages(): array
    {
        return [
            'courier_id.exists' => 'Kurir tujuan tidak ditemukan.',
            'reason.max' => 'Alasan pemindahan maksimal 255 karakter.',
        ];
    }
}
