<?php

namespace App\Domains\Admin\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class AppEventResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        $imageUrl = null;
        if ($this->image_path) {
            if (str_starts_with($this->image_path, 'http')) {
                $imageUrl = $this->image_path;
            } else {
                $clean = ltrim(str_replace(['/storage/', 'storage/'], '', $this->image_path), '/');
                $imageUrl = asset('storage/' . $clean);
            }
        }

        return [
            'id' => $this->id,
            'title' => $this->title,
            'image_path' => $this->image_path,
            'image_url' => $imageUrl,
            'is_active' => (bool) $this->is_active,
            'start_date' => $this->start_date ? $this->start_date->format('Y-m-d') : null,
            'end_date' => $this->end_date ? $this->end_date->format('Y-m-d') : null,
            'action_url' => $this->action_url,
            'description' => $this->description,
            'popup_type' => $this->popup_type ?? 'modal_banner',
            'created_by' => $this->created_by,
            'creator_name' => $this->creator?->name ?? 'Admin',
            'created_at' => $this->created_at?->toIso8601String(),
            'updated_at' => $this->updated_at?->toIso8601String(),
        ];
    }
}
