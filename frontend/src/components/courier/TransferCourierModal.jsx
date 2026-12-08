import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRightLeft,
  X,
  Truck,
  AlertTriangle,
  CheckCircle,
  Clock,
  UserMinus,
  History,
  User,
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../lib/axios';

const QUICK_REASONS = [
  'Satu arah dengan kurir tujuan',
  'Motor / kapasitas penuh',
  'Estafet antar ke asrama',
  'Pergantian shift / istirahat',
];

const STATUS_LABELS = {
  pending: 'Menunggu',
  processing: 'Diproses / Diantar',
  completed: 'Selesai',
  cancelled: 'Dibatalkan',
};

function updateOrderListCache(oldData, orderId, updater) {
  if (!oldData) return oldData;
  if (Array.isArray(oldData)) {
    return oldData.map((o) => (Number(o.id) === Number(orderId) ? updater(o) : o));
  }
  if (oldData && Array.isArray(oldData.data)) {
    return {
      ...oldData,
      data: oldData.data.map((o) => (Number(o.id) === Number(orderId) ? updater(o) : o)),
    };
  }
  return oldData;
}

export default function TransferCourierModal({
  isOpen,
  order,
  currentUser,
  onClose,
  onSuccess,
}) {
  const queryClient = useQueryClient();
  const [selectedCourierId, setSelectedCourierId] = useState('');
  const [reason, setReason] = useState('');

  const isAdmin =
    currentUser?.role === 'admin' ||
    currentUser?.role === 'super_admin' ||
    currentUser?.roles?.some((r) => ['admin', 'super_admin'].includes(r?.name || r));

  const isOrderUnassigned = !order?.courier_id;
  const isCurrentHolder =
    order?.courier_id != null && Number(order.courier_id) === Number(currentUser?.id);
  const canPickAnyPeer = isAdmin || isCurrentHolder || currentUser?.role === 'kantin';

  useEffect(() => {
    if (isOpen && order) {
      if (isOrderUnassigned && !isAdmin && currentUser?.id) {
        setSelectedCourierId(String(currentUser.id));
      } else {
        setSelectedCourierId(order.courier_id ? String(order.courier_id) : 'UNASSIGN');
      }
      setReason('');
    }
  }, [isOpen, order, isOrderUnassigned, isAdmin, currentUser?.id]);

  // Ambil daftar seluruh kurir
  const { data: peers = [], isLoading: isLoadingPeers } = useQuery({
    queryKey: ['courier_peers'],
    queryFn: async () => {
      const res = await api.get('/courier/peers');
      return Array.isArray(res.data) ? res.data : res.data?.data || [];
    },
    enabled: isOpen,
    staleTime: 60 * 1000,
  });

  // Ambil riwayat oper kurir untuk pesanan ini
  const { data: transfers = [], isLoading: isLoadingTransfers } = useQuery({
    queryKey: ['order_courier_transfers', order?.id],
    queryFn: async () => {
      const res = await api.get(`/courier/orders/${order.id}/courier-transfers`);
      return Array.isArray(res.data) ? res.data : res.data?.data || [];
    },
    enabled: isOpen && Boolean(order?.id),
    staleTime: 30 * 1000,
  });

  const availablePeers = useMemo(() => {
    if (!Array.isArray(peers)) return [];
    if (!canPickAnyPeer && currentUser?.id) {
      return peers.filter((p) => Number(p.id) === Number(currentUser.id));
    }
    return peers;
  }, [peers, canPickAnyPeer, currentUser?.id]);

  const selectedPeerObj = useMemo(() => {
    if (!selectedCourierId || selectedCourierId === 'UNASSIGN') return null;
    return peers.find((p) => String(p.id) === String(selectedCourierId)) || null;
  }, [peers, selectedCourierId]);

  const hasPurchaseProof = Boolean(
    order?.proof_of_purchase &&
      (Array.isArray(order.proof_of_purchase)
        ? order.proof_of_purchase.length > 0
        : String(order.proof_of_purchase).trim() !== '')
  );

  const isSameCourier = useMemo(() => {
    if (!order) return true;
    const currentId = order.courier_id ? String(order.courier_id) : 'UNASSIGN';
    return currentId === selectedCourierId;
  }, [order, selectedCourierId]);

  const transferMutation = useMutation({
    mutationFn: async ({ orderId, courierId, transferReason }) => {
      const res = await api.put(`/courier/orders/${orderId}/transfer-courier`, {
        courier_id: courierId,
        reason: transferReason || null,
      });
      return res.data;
    },
    onMutate: async ({ orderId, courierId }) => {
      await queryClient.cancelQueries({ queryKey: ['courier_orders'] });
      await queryClient.cancelQueries({ queryKey: ['admin_orders'] });

      const prevCourierCaches = queryClient.getQueriesData({ queryKey: ['courier_orders'] });
      const prevAdminCaches = queryClient.getQueriesData({ queryKey: ['admin_orders'] });

      const nextCourierObj = courierId
        ? peers.find((p) => Number(p.id) === Number(courierId)) || {
            id: courierId,
            name: 'Kurir',
          }
        : null;

      const patchOrder = (o) => ({
        ...o,
        courier_id: courierId,
        courier: nextCourierObj
          ? { id: nextCourierObj.id, name: nextCourierObj.name, phone: nextCourierObj.phone }
          : null,
        courier_transfers_count: (Number(o.courier_transfers_count) || 0) + 1,
      });

      prevCourierCaches.forEach(([key, data]) => {
        queryClient.setQueryData(key, updateOrderListCache(data, orderId, patchOrder));
      });
      prevAdminCaches.forEach(([key, data]) => {
        queryClient.setQueryData(key, updateOrderListCache(data, orderId, patchOrder));
      });

      return { prevCourierCaches, prevAdminCaches };
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.prevCourierCaches) {
        ctx.prevCourierCaches.forEach(([key, data]) => queryClient.setQueryData(key, data));
      }
      if (ctx?.prevAdminCaches) {
        ctx.prevAdminCaches.forEach(([key, data]) => queryClient.setQueryData(key, data));
      }
      toast.error(err.response?.data?.message || 'Gagal memindahkan kurir pesanan khusus.');
    },
    onSuccess: (data) => {
      toast.success(data?.message || 'Kurir pesanan khusus berhasil dipindahkan!');
      if (onSuccess) onSuccess(data);
      onClose();
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['courier_orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin_orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin_orders_recap'] });
      queryClient.invalidateQueries({ queryKey: ['courier_peers'] });
      if (order?.id) {
        queryClient.invalidateQueries({ queryKey: ['order_courier_transfers', order.id] });
      }
    },
  });

  if (!isOpen || !order) return null;

  const santriName =
    order.recipient_santri_name || order.user?.santri_name || order.user?.name || 'Santri';
  const roomName =
    order.recipient_santri_room || order.delivery_location || order.user?.santri_room || '-';

  const handleSubmit = (e) => {
    e.preventDefault();
    if (order.status === 'completed' && !isAdmin) {
      toast.error('Pesanan sudah selesai, kurir tidak dapat dipindahkan.');
      return;
    }
    if (isSameCourier) {
      toast.error('Pilih kurir tujuan yang berbeda dari kurir saat ini.');
      return;
    }

    const nextCourierId =
      selectedCourierId === 'UNASSIGN' || !selectedCourierId ? null : Number(selectedCourierId);

    transferMutation.mutate({
      orderId: order.id,
      courierId: nextCourierId,
      transferReason: reason.trim(),
    });
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[100] bg-black/60 flex items-center justify-center p-2.5 sm:p-4"
      onClick={() => !transferMutation.isPending && onClose()}
    >
      <div
        className="w-full max-w-md bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-none shadow-xl flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header Kompak */}
        <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-b border-gray-200 dark:border-gray-800 bg-green-700 text-white">
          <div className="flex items-center gap-2 min-w-0">
            <ArrowRightLeft className="w-4 h-4 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-xs sm:text-sm font-black uppercase tracking-wide truncate">
                Oper / Pindah Kurir Pesanan Khusus
              </h3>
              <p className="text-[10px] text-green-100 font-mono truncate">
                Order #{order.id} • Status: {STATUS_LABELS[order.status] || order.status}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={transferMutation.isPending}
            className="p-1 bg-green-800 hover:bg-green-900 text-white rounded-none border border-green-600 cursor-pointer disabled:opacity-50"
            aria-label="Tutup modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="p-3 sm:p-4 space-y-3 overflow-y-auto">
          {/* Ringkasan Pesanan Khusus */}
          <div className="bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700 rounded-none p-2 space-y-1 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-gray-900 dark:text-white truncate">
                {santriName}
              </span>
              <span className="px-1.5 py-0.5 bg-green-100 dark:bg-green-950/60 text-green-800 dark:text-green-300 border border-green-300 dark:border-green-800 text-[10px] font-bold rounded-none shrink-0">
                {STATUS_LABELS[order.status] || order.status}
              </span>
            </div>
            <div className="text-[11px] text-gray-600 dark:text-gray-400 flex items-center justify-between gap-2">
              <span className="truncate">Lokasi: {roomName}</span>
              <span className="font-mono text-[10px] shrink-0">
                Kurir saat ini:{' '}
                <strong className="text-gray-900 dark:text-white">
                  {order.courier?.name || 'Antrean Bebas'}
                </strong>
              </span>
            </div>
            {order.custom_notes && (
              <p className="text-[11px] text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 px-2 py-1 rounded-none line-clamp-2">
                {order.custom_notes}
              </p>
            )}
          </div>

          {/* Peringatan jika struk belanja sudah pernah diunggah */}
          {hasPurchaseProof && (
            <div className="p-2 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 rounded-none flex items-start gap-2 text-[11px] text-amber-900 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Struk Belanja Sudah Diunggah!</p>
                <p className="text-[10.5px] leading-snug text-amber-800 dark:text-amber-300">
                  Ongkir akan masuk ke kurir terakhir saat pesanan selesai. Pastikan koordinasi serah terima barang &amp; uang talangan belanja dengan kurir tujuan.
                </p>
              </div>
            </div>
          )}

          {/* Pilih Kurir Tujuan */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-gray-800 dark:text-gray-200 flex items-center justify-between">
              <span className="flex items-center gap-1">
                <Truck className="w-3.5 h-3.5 text-green-600 dark:text-green-400" />
                Pilih Kurir Tujuan
              </span>
              <span className="text-[10px] font-normal text-gray-500">
                Status pesanan tetap dipertahankan
              </span>
            </label>

            {isLoadingPeers ? (
              <div className="p-3 border border-gray-200 dark:border-gray-800 text-center text-xs text-gray-500">
                Memuat daftar kurir...
              </div>
            ) : (
              <div className="border border-gray-200 dark:border-gray-800 divide-y divide-gray-200 dark:divide-gray-800 max-h-48 overflow-y-auto">
                {/* Opsi lepas ke antrean bebas */}
                {canPickAnyPeer && (
                  <label
                    className={`flex items-center justify-between gap-2 px-2.5 py-2 cursor-pointer text-xs transition-colors ${
                      selectedCourierId === 'UNASSIGN'
                        ? 'bg-amber-50 dark:bg-amber-950/40'
                        : 'bg-white dark:bg-gray-900 hover:bg-gray-50 dark:hover:bg-gray-800/60'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="radio"
                        name="target_courier"
                        value="UNASSIGN"
                        checked={selectedCourierId === 'UNASSIGN'}
                        onChange={(e) => setSelectedCourierId(e.target.value)}
                        className="accent-green-600 shrink-0"
                      />
                      <UserMinus className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <div className="min-w-0">
                        <span className="font-bold text-gray-900 dark:text-white block truncate">
                          Lepas ke Antrean Bebas (Tanpa Kurir)
                        </span>
                        <span className="text-[10px] text-gray-500 dark:text-gray-400 block truncate">
                          Semua kurir aktif dapat melihat &amp; mengambil pesanan ini
                        </span>
                      </div>
                    </div>
                  </label>
                )}

                {availablePeers.map((peer) => {
                  const isCurrent =
                    order.courier_id != null && Number(order.courier_id) === Number(peer.id);
                  const isMe = Number(currentUser?.id) === Number(peer.id);
                  const isSelected = selectedCourierId === String(peer.id);
                  return (
                    <label
                      key={peer.id}
                      className={`flex items-center justify-between gap-2 px-2.5 py-2 cursor-pointer text-xs transition-colors ${
                        isSelected
                          ? 'bg-green-50 dark:bg-green-950/40'
                          : 'bg-white dark:bg-gray-900 hover:bg-gray-50 dark:hover:bg-gray-800/60'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="radio"
                          name="target_courier"
                          value={String(peer.id)}
                          checked={isSelected}
                          onChange={(e) => setSelectedCourierId(e.target.value)}
                          className="accent-green-600 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-gray-900 dark:text-white truncate">
                              {peer.name}
                            </span>
                            {isMe && (
                              <span className="px-1 py-0.2 bg-green-100 dark:bg-green-900/60 text-green-800 dark:text-green-300 text-[9px] font-bold rounded-none">
                                Anda
                              </span>
                            )}
                            {isCurrent && (
                              <span className="px-1 py-0.2 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 text-[9px] font-bold rounded-none">
                                Saat Ini
                              </span>
                            )}
                          </div>
                          <span className="text-[10px] text-gray-500 dark:text-gray-400 font-mono">
                            {peer.phone || '-'}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] font-mono text-gray-600 dark:text-gray-400">
                          {peer.active_tasks_count ?? 0} aktif
                        </span>
                        <span
                          className={`px-1.5 py-0.5 text-[9.5px] font-bold rounded-none border ${
                            peer.is_working
                              ? 'bg-green-50 dark:bg-green-950/40 text-green-700 dark:text-green-300 border-green-300 dark:border-green-800'
                              : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                          }`}
                        >
                          {peer.is_working ? 'Online' : 'Istirahat'}
                        </span>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}

            {/* Peringatan jika memilih kurir yang sedang Istirahat */}
            {selectedPeerObj && !selectedPeerObj.is_working && (
              <div className="p-2 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 rounded-none flex items-center gap-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  <strong>{selectedPeerObj.name}</strong> sedang berstatus <strong>Istirahat</strong>. Pastikan sudah konfirmasi terlebih dahulu.
                </span>
              </div>
            )}
          </div>

          {/* Alasan Oper (Opsional) */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-gray-800 dark:text-gray-200 block">
              Alasan / Catatan Oper (Opsional)
            </label>
            <div className="flex flex-wrap gap-1">
              {QUICK_REASONS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setReason(preset)}
                  className={`px-2 py-1 text-[10px] font-semibold border rounded-none cursor-pointer transition-colors ${
                    reason === preset
                      ? 'bg-green-700 text-white border-green-700'
                      : 'bg-gray-50 dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-green-50 dark:hover:bg-green-950/30'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={255}
              placeholder="Tulis catatan oper kurir jika perlu..."
              className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-none text-gray-900 dark:text-white focus:outline-hidden focus:border-green-600"
            />
          </div>

          {/* Riwayat Perpindahan Kurir (Audit Trail) */}
          {(isLoadingTransfers || transfers.length > 0) && (
            <div className="border-t border-gray-200 dark:border-gray-800 pt-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-bold text-gray-700 dark:text-gray-300">
                <span className="flex items-center gap-1">
                  <History className="w-3.5 h-3.5 text-green-600 dark:text-green-400" />
                  Riwayat Oper Kurir ({transfers.length})
                </span>
              </div>
              {isLoadingTransfers ? (
                <p className="text-[11px] text-gray-500">Memuat riwayat...</p>
              ) : (
                <div className="space-y-1 max-h-28 overflow-y-auto">
                  {transfers.map((tr) => (
                    <div
                      key={tr.id}
                      className="px-2 py-1.5 bg-gray-50 dark:bg-gray-800/70 border border-gray-200 dark:border-gray-700 rounded-none text-[10.5px] space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-gray-900 dark:text-white truncate">
                          {tr.from_courier?.name || 'Antrean Bebas'} →{' '}
                          {tr.to_courier?.name || 'Antrean Bebas'}
                        </span>
                        <span className="font-mono text-[9.5px] text-gray-500 shrink-0">
                          {tr.created_at
                            ? new Date(tr.created_at).toLocaleString('id-ID', {
                                day: '2-digit',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : ''}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[10px] text-gray-500 dark:text-gray-400">
                        <span className="flex items-center gap-1 truncate">
                          <User className="w-2.5 h-2.5 shrink-0" />
                          Oleh: {tr.transferred_by?.name || 'Sistem'} ({STATUS_LABELS[tr.order_status_at_transfer] || tr.order_status_at_transfer})
                        </span>
                        {tr.had_purchase_proof && (
                          <span className="px-1 bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-bold text-[9px] shrink-0">
                            Ada Struk
                          </span>
                        )}
                      </div>
                      {tr.reason && (
                        <p className="text-[10px] text-gray-600 dark:text-gray-300 italic">
                          &ldquo;{tr.reason}&rdquo;
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Tombol Aksi Flat */}
          <div className="flex gap-2 pt-1 border-t border-gray-200 dark:border-gray-800">
            <button
              type="button"
              onClick={onClose}
              disabled={transferMutation.isPending}
              className="flex-1 py-2 px-3 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 font-bold text-xs rounded-none border border-gray-300 dark:border-gray-700 cursor-pointer disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={transferMutation.isPending || isSameCourier}
              className="flex-1 py-2 px-3 bg-green-700 hover:bg-green-800 text-white font-bold text-xs rounded-none flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {transferMutation.isPending ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>Memindahkan...</span>
                </>
              ) : (
                <>
                  <CheckCircle className="w-3.5 h-3.5" />
                  <span>
                    {selectedCourierId === 'UNASSIGN'
                      ? 'Lepas ke Antrean'
                      : isOrderUnassigned && Number(selectedCourierId) === Number(currentUser?.id)
                        ? 'Ambil Tugas Khusus'
                        : 'Pindahkan Kurir'}
                  </span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
