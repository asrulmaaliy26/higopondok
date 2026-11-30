<?php

namespace App\Domains\Admin\Controllers;

use App\Http\Controllers\Controller;
use App\Domains\Admin\AppEvent;
use App\Domains\Admin\Requests\StoreAppEventRequest;
use App\Domains\Admin\Requests\UpdateAppEventRequest;
use App\Domains\Admin\Resources\AppEventResource;
use Illuminate\Http\Request;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

class AppEventController extends Controller
{
    /**
     * Tampilkan semua event untuk pengelolaan Superadmin / Admin
     */
    public function index(Request $request)
    {
        $events = AppEvent::with('creator')
            ->orderByDesc('is_active')
            ->orderByDesc('id')
            ->paginate(15);

        return AppEventResource::collection($events);
    }

    /**
     * Ambil event popup yang sedang aktif saat ini (Publik / Santri di Beranda)
     */
    public function active(): JsonResponse
    {
        $activeEvent = AppEvent::active()
            ->latest('id')
            ->first();

        if (!$activeEvent) {
            return response()->json([
                'active' => false,
                'event' => null,
            ]);
        }

        return response()->json([
            'active' => true,
            'event' => new AppEventResource($activeEvent),
        ]);
    }

    /**
     * Simpan event baru & upload banner
     */
    public function store(StoreAppEventRequest $request): JsonResponse
    {
        $user = $request->user();

        return DB::transaction(function () use ($request, $user) {
            $imagePath = '';
            if ($request->hasFile('image')) {
                $imagePath = $this->uploadEventBanner($request->file('image'), $user);
            }

            $isActive = filter_var($request->input('is_active', false), FILTER_VALIDATE_BOOLEAN);

            // Jika diaktifkan, opsional nonaktifkan event lain agar modal popup fokus pada 1 banner liburan
            if ($isActive) {
                AppEvent::where('is_active', true)->update(['is_active' => false]);
            }

            $event = AppEvent::create([
                'created_by' => $user->id,
                'title' => $request->input('title'),
                'image_path' => $imagePath,
                'is_active' => $isActive,
                'start_date' => $request->input('start_date'),
                'end_date' => $request->input('end_date'),
                'action_url' => $request->input('action_url'),
                'description' => $request->input('description'),
                'popup_type' => $request->input('popup_type', 'modal_banner'),
            ]);

            return response()->json([
                'message' => 'Event liburan / banner popup berhasil dibuat!',
                'data' => new AppEventResource($event->load('creator')),
            ], 201);
        });
    }

    /**
     * Tampilkan detail 1 event
     */
    public function show($id): JsonResponse
    {
        $event = AppEvent::with('creator')->findOrFail($id);
        return response()->json([
            'data' => new AppEventResource($event),
        ]);
    }

    /**
     * Update data event & ganti banner fisik bila ada
     */
    public function update(UpdateAppEventRequest $request, $id): JsonResponse
    {
        $event = AppEvent::findOrFail($id);
        $user = $request->user();

        return DB::transaction(function () use ($request, $event, $user) {
            $data = [
                'title' => $request->input('title'),
                'start_date' => $request->input('start_date'),
                'end_date' => $request->input('end_date'),
                'action_url' => $request->input('action_url'),
                'description' => $request->input('description'),
                'popup_type' => $request->input('popup_type', $event->popup_type ?? 'modal_banner'),
            ];

            if ($request->has('is_active')) {
                $isActive = filter_var($request->input('is_active'), FILTER_VALIDATE_BOOLEAN);
                $data['is_active'] = $isActive;

                // Jika diaktifkan, jadikan sebagai event aktif tunggal
                if ($isActive) {
                    AppEvent::where('id', '!=', $event->id)->where('is_active', true)->update(['is_active' => false]);
                }
            }

            if ($request->hasFile('image')) {
                // Hapus file banner lama dari storage jika ada
                if ($event->image_path && Storage::disk('public')->exists($event->image_path)) {
                    Storage::disk('public')->delete($event->image_path);
                }
                $data['image_path'] = $this->uploadEventBanner($request->file('image'), $user);
            }

            $event->update($data);

            return response()->json([
                'message' => 'Event liburan berhasil diperbarui!',
                'data' => new AppEventResource($event->fresh()->load('creator')),
            ]);
        });
    }

    /**
     * Toggle status aktif / nonaktif event secara instan
     */
    public function toggleActive(Request $request, $id): JsonResponse
    {
        $event = AppEvent::findOrFail($id);

        return DB::transaction(function () use ($event) {
            $newStatus = !$event->is_active;

            if ($newStatus) {
                // Nonaktifkan event lain agar tidak tumpang tindih
                AppEvent::where('id', '!=', $event->id)->where('is_active', true)->update(['is_active' => false]);
            }

            $event->update(['is_active' => $newStatus]);

            return response()->json([
                'message' => $newStatus ? 'Event popup berhasil diaktifkan!' : 'Event popup berhasil dinonaktifkan.',
                'is_active' => $newStatus,
                'data' => new AppEventResource($event->fresh()->load('creator')),
            ]);
        });
    }

    /**
     * Hapus event & file gambar fisiknya
     */
    public function destroy(Request $request, $id): JsonResponse
    {
        $event = AppEvent::findOrFail($id);

        return DB::transaction(function () use ($event) {
            if ($event->image_path && Storage::disk('public')->exists($event->image_path)) {
                Storage::disk('public')->delete($event->image_path);
            }

            $event->delete();

            return response()->json([
                'message' => 'Event liburan & banner popup berhasil dihapus.',
            ]);
        });
    }

    /**
     * Helper upload banner ke folder dinamis {role}_{username}/events
     */
    protected function uploadEventBanner($file, $user): string
    {
        $role = $user->role ?? 'admin';
        $userName = Str::slug($user->name ?? 'user', '_');
        $folder = "{$role}_{$userName}/events";

        $extension = $file->getClientOriginalExtension();
        $filename = 'event_' . time() . '_' . Str::random(8) . '.' . $extension;

        return $file->storeAs($folder, $filename, 'public');
    }
}
