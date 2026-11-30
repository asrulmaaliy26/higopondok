<?php

use Illuminate\Support\Facades\Route;
use App\Domains\Auth\Controllers\AuthController;
use App\Domains\Auth\Controllers\RegisterController;

Route::middleware('throttle:15,1')->group(function () {
    Route::post('/login', [AuthController::class, 'login']);
    Route::post('/auth/google', [AuthController::class, 'loginWithGoogle']);
    Route::post('/register', [RegisterController::class, 'registerUser']);
    Route::post('/register/canteen', [RegisterController::class, 'registerCanteen']);
    Route::post('/register/driver', [RegisterController::class, 'registerDriver']);
});

use App\Domains\Auth\Controllers\AdminController;
use App\Domains\Auth\Controllers\WalletController;
use App\Domains\Admin\Controllers\GoogleDriveStorageController;
use App\Domains\Admin\Controllers\AdminFinanceController;

// Public GET callback for Google Drive OAuth Popup
Route::get('/admin/gdrive-accounts/oauth-callback', [GoogleDriveStorageController::class, 'handleOAuthCallback']);

// Public Event Liburan & Popup Banner Aktif untuk Beranda
Route::get('/app-events/active', [\App\Domains\Admin\Controllers\AppEventController::class, 'active']);

Route::middleware('auth:sanctum')->group(function () {
    Route::post('/logout', [AuthController::class, 'logout']);
    Route::get('/me', [AuthController::class, 'me']);
    Route::match(['put', 'post'], '/me', [AuthController::class, 'updateProfile']);
    Route::put('/me/working-status', [AuthController::class, 'toggleWorkingStatus']);

    // Higo Wallet (Dompet Uang Saku Santri)
    Route::get('/wallet', [WalletController::class, 'index']);
    Route::post('/wallet/topup', [WalletController::class, 'requestTopup']);
    
    // User & Store destruction management & Google Drive Storage strictly for super_admin
    Route::middleware('role:super_admin')->group(function () {
        Route::get('/admin/users', [\App\Domains\Auth\Controllers\UserController::class, 'index']);
        Route::post('/admin/users', [\App\Domains\Auth\Controllers\UserController::class, 'store']);
        Route::put('/admin/users/{id}', [\App\Domains\Auth\Controllers\UserController::class, 'update']);
        Route::delete('/admin/users/{id}', [\App\Domains\Auth\Controllers\UserController::class, 'destroy']);
        Route::delete('/admin/canteens/{id}', [AdminController::class, 'destroyCanteen']);

        // Manajemen Penyimpanan Google Drive (Multi-Akun & Backup Switcher)
        Route::get('/admin/gdrive-accounts', [GoogleDriveStorageController::class, 'index']);
        Route::post('/admin/gdrive-accounts', [GoogleDriveStorageController::class, 'store']);
        Route::get('/admin/gdrive-accounts/oauth-url', [GoogleDriveStorageController::class, 'getOAuthUrl']);
        Route::post('/admin/gdrive-accounts/oauth-exchange', [GoogleDriveStorageController::class, 'exchangeOAuthCode']);
        Route::post('/admin/gdrive-accounts/sync-pending', [GoogleDriveStorageController::class, 'syncPendingLocalFiles']);
        Route::put('/admin/gdrive-accounts/{id}', [GoogleDriveStorageController::class, 'update']);
        Route::post('/admin/gdrive-accounts/{id}/activate', [GoogleDriveStorageController::class, 'activate']);
        Route::post('/admin/gdrive-accounts/{id}/check', [GoogleDriveStorageController::class, 'checkConnection']);
        Route::post('/admin/gdrive-accounts/{id}/create-folder', [GoogleDriveStorageController::class, 'createStandardFolders']);
        Route::delete('/admin/gdrive-accounts/{id}', [GoogleDriveStorageController::class, 'destroy']);

        // Manajemen Keuangan & Pengeluaran Kas Higo (Super Admin)
        Route::get('/admin/finance/summary', [AdminFinanceController::class, 'summary']);
        Route::post('/admin/finance/expenses', [AdminFinanceController::class, 'store']);
        Route::match(['put', 'post'], '/admin/finance/expenses/{id}', [AdminFinanceController::class, 'update']);
        Route::delete('/admin/finance/expenses/{id}', [AdminFinanceController::class, 'destroy']);
    });

    // Admin & Super Admin operational routes
    Route::middleware('role:admin|super_admin')->group(function () {
        Route::put('/admin/users/{id}/set-teacher', [AdminController::class, 'setTeacherStatus']);
        Route::get('/admin/canteens', [AdminController::class, 'allCanteens']);
        Route::get('/admin/canteens/status', [AdminController::class, 'globalStatus']);
        Route::post('/admin/canteens/bulk-close', [AdminController::class, 'bulkClose']);
        Route::post('/admin/canteens/bulk-open', [AdminController::class, 'bulkOpen']);
        Route::match(['put', 'post'], '/admin/canteens/bulk-hours', [AdminController::class, 'bulkUpdateHours']);
        Route::put('/admin/canteens/{id}/toggle-direct-close', [AdminController::class, 'toggleDirectClose']);
        Route::get('/admin/stats', [AdminController::class, 'dashboardStats']);
        Route::put('/admin/canteens/{id}/fees', [AdminController::class, 'updateFees']);

        // Admin Higo Wallet Management
        Route::get('/admin/wallet/topups', [WalletController::class, 'adminIndex']);
        Route::post('/admin/wallet/topups/{id}/approve', [WalletController::class, 'approveTopup']);
        Route::post('/admin/wallet/topups/{id}/reject', [WalletController::class, 'rejectTopup']);
        Route::post('/admin/wallet/adjust', [WalletController::class, 'adminAdjust']);
        Route::put('/admin/canteens/{id}/couriers', [AdminController::class, 'updateCouriers']);
        Route::get('/admin/couriers-list', [AdminController::class, 'couriersList']);
        Route::put('/admin/canteens/{id}/hours', [AdminController::class, 'updateHours']);
        Route::put('/admin/products/{id}/toggle-availability', [AdminController::class, 'toggleProductAvailability']);
        Route::post('/admin/canteens/{id}/pay-debt', [AdminController::class, 'payAdminDebt']);
        Route::post('/admin/canteens/{id}/withdraw', [AdminController::class, 'processWithdrawal']);
        
        Route::get('/admin/canteens/pending', [AdminController::class, 'pendingCanteens']);
        Route::post('/admin/canteens/{id}/approve', [AdminController::class, 'approveCanteen']);
        Route::post('/admin/canteens/{id}/reject', [AdminController::class, 'rejectCanteen']);
        
        Route::get('/admin/drivers/pending', [AdminController::class, 'pendingDrivers']);
        Route::post('/admin/drivers/{id}/approve', [AdminController::class, 'approveDriver']);
        Route::post('/admin/drivers/{id}/reject', [AdminController::class, 'rejectDriver']);

        // Impersonate Route
        Route::post('/admin/impersonate/{id}', [AdminController::class, 'impersonateUser']);

        // Admin Orders & Recap & Recycle Bin
        Route::get('/admin/orders', [\App\Domains\Admin\Controllers\AdminOrderController::class, 'index']);
        Route::get('/admin/orders/recap', [\App\Domains\Admin\Controllers\AdminOrderController::class, 'recap']);
        Route::get('/admin/users/{id}/achievements', [\App\Domains\Admin\Controllers\AdminOrderController::class, 'getUserAchievements']);
        Route::match(['get', 'post'], '/admin/orders/recap/export-drive', [\App\Domains\Admin\Controllers\AdminOrderController::class, 'exportRecapToDrive']);
        Route::put('/admin/orders/{id}/cancel', [\App\Domains\Admin\Controllers\AdminOrderController::class, 'cancel']);
        Route::put('/admin/orders/{id}/status', [\App\Domains\Admin\Controllers\AdminOrderController::class, 'updateStatus']);
        Route::put('/admin/orders/{id}/notes', [\App\Domains\Admin\Controllers\AdminOrderController::class, 'updateAdminNotes']);
        Route::put('/admin/orders/{id}/custom-price', [\App\Domains\Admin\Controllers\AdminOrderController::class, 'setCustomOrderPrice']);
        Route::get('/admin/orders/smart-price-history', [\App\Domains\Admin\Controllers\AdminOrderController::class, 'getSmartPriceHistory']);
        Route::post('/admin/orders/{id}/payment-proof', [\App\Domains\Admin\Controllers\AdminOrderController::class, 'uploadPaymentProof']);
        Route::delete('/admin/orders/{id}/proof', [\App\Domains\Admin\Controllers\AdminOrderController::class, 'deleteProof']);
        Route::get('/admin/orders/trash', [\App\Domains\Admin\Controllers\AdminOrderController::class, 'trash']);
        Route::match(['put', 'post'], '/admin/orders/batch-status', [\App\Domains\Admin\Controllers\AdminOrderController::class, 'batchUpdateStatus']);
        Route::post('/admin/orders/batch-delete', [\App\Domains\Admin\Controllers\AdminOrderController::class, 'batchDestroy']);
        Route::delete('/admin/orders/{id}', [\App\Domains\Admin\Controllers\AdminOrderController::class, 'destroy']);
        Route::post('/admin/orders/{id}/restore', [\App\Domains\Admin\Controllers\AdminOrderController::class, 'restore']);
        Route::delete('/admin/orders/{id}/force', [\App\Domains\Admin\Controllers\AdminOrderController::class, 'forceDelete']);
        Route::post('/admin/orders/trash/empty', [\App\Domains\Admin\Controllers\AdminOrderController::class, 'emptyTrash']);

        // Logs & Database Santri
        Route::get('/admin/logs/activity', [AdminController::class, 'activityLogs']);
        Route::get('/admin/logs/payment', [AdminController::class, 'paymentLogs']);
        Route::get('/admin/logs/achievements', [AdminController::class, 'userAchievements']);
        Route::get('/admin/logs/santri', [AdminController::class, 'santriList']);
        Route::get('/admin/logs/santri/{id}', [AdminController::class, 'santriDetail']);

        // Admin Vouchers
        Route::get('/admin/vouchers', [\App\Domains\Canteen\Controllers\VoucherController::class, 'allVouchers']);
        Route::get('/admin/vouchers/{id}/claimers', [\App\Domains\Canteen\Controllers\VoucherController::class, 'claimers']);
        Route::post('/admin/vouchers', [\App\Domains\Canteen\Controllers\VoucherController::class, 'store']);
        Route::put('/admin/vouchers/{id}/status', [\App\Domains\Canteen\Controllers\VoucherController::class, 'toggleStatus']);
        Route::delete('/admin/vouchers/{id}', [\App\Domains\Canteen\Controllers\VoucherController::class, 'destroy']);
        Route::get('/admin/vouchers/santri-options', [\App\Domains\Canteen\Controllers\VoucherController::class, 'santriOptions']);

        // Admin Event Liburan & Popup Banner Management
        Route::get('/admin/app-events', [\App\Domains\Admin\Controllers\AppEventController::class, 'index']);
        Route::post('/admin/app-events', [\App\Domains\Admin\Controllers\AppEventController::class, 'store']);
        Route::get('/admin/app-events/{id}', [\App\Domains\Admin\Controllers\AppEventController::class, 'show']);
        Route::match(['put', 'post'], '/admin/app-events/{id}', [\App\Domains\Admin\Controllers\AppEventController::class, 'update']);
        Route::patch('/admin/app-events/{id}/toggle', [\App\Domains\Admin\Controllers\AppEventController::class, 'toggleActive']);
        Route::delete('/admin/app-events/{id}', [\App\Domains\Admin\Controllers\AppEventController::class, 'destroy']);
    });
});
