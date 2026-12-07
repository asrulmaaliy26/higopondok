<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up(): void
    {
        if (!Schema::hasTable('order_courier_transfers')) {
            Schema::create('order_courier_transfers', function (Blueprint $table) {
                $table->id();
                $table->foreignId('order_id')->constrained('orders')->cascadeOnDelete();
                $table->foreignId('from_courier_id')->nullable()->constrained('users')->nullOnDelete();
                $table->foreignId('to_courier_id')->nullable()->constrained('users')->nullOnDelete();
                $table->foreignId('transferred_by_user_id')->constrained('users')->cascadeOnDelete();
                $table->string('order_status_at_transfer', 32)->index();
                $table->boolean('had_purchase_proof')->default(false);
                $table->string('reason', 255)->nullable();
                $table->timestamps();

                $table->index(['order_id', 'created_at']);
                $table->index('from_courier_id');
                $table->index('to_courier_id');
            });
        }
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        Schema::dropIfExists('order_courier_transfers');
    }
};
