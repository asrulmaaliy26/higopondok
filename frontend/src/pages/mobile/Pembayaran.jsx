import React, { useState, useMemo, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Link } from '@tanstack/react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { 
  ShoppingBag, ChevronLeft, CheckCircle, Clock, Store, MessageCircle, 
  Image as ImageIcon, X, XCircle, FileText, Download, ExternalLink, 
  Trash2, Camera, Receipt, Eye, Sparkles, Filter, Calendar, ChevronDown, RefreshCw, Lock, Copy, QrCode, Search, Edit3, Wallet, Bike, PackageCheck 
} from 'lucide-react';
import toast from 'react-hot-toast';
import api, { getStorageUrl, getPublicUrl } from '../../lib/axios';
import { useAuthStore } from '../../store/authStore';
import { getFileType, isImageFile, isHeifFile, isPdfFile, formatFileSize, getFileNameFromPath, compressImageFiles, openFullResolutionMedia } from '../../lib/fileUtils';
import santriData from '../../data/santri.json';
import { buildDefaultGreetingWaText } from '../../lib/phoneUtils';
import ThermalReceiptModal from '../../components/receipt/ThermalReceiptModal';
import LoadingSpinner from '../../components/common/LoadingSpinner';

function FilePreviewThumb({ file, alt }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!file) return undefined;
    const objUrl = URL.createObjectURL(file);
    setUrl(objUrl);
    return () => URL.revokeObjectURL(objUrl);
  }, [file]);

  if (!url) return null;
  return <img src={url} alt={alt} className="w-full h-full object-cover" />;
}

function getWeeksInMonth(year, month) {
  const weeks = [];
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);
  
  let currentWeek = [];
  for (let d = 1; d <= lastDay.getDate(); d++) {
    const date = new Date(year, month, d);
    currentWeek.push(date);
    
    if (date.getDay() === 0 || d === lastDay.getDate()) {
      weeks.push([...currentWeek]);
      currentWeek = [];
    }
  }
  
  return weeks.map((week, index) => {
    return {
      name: `Minggu ${index + 1} (${week[0].getDate()}-${week[week.length - 1].getDate()})`,
      startDate: week[0],
      endDate: week[week.length - 1]
    };
  });
}

function getCurrentWeekIndex(year, month) {
  const weeks = getWeeksInMonth(year, month);
  const now = new Date();
  const todayDateOnly = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

  const idx = weeks.findIndex(w => {
    const start = new Date(w.startDate.getFullYear(), w.startDate.getMonth(), w.startDate.getDate()).getTime();
    const end = new Date(w.endDate.getFullYear(), w.endDate.getMonth(), w.endDate.getDate()).getTime();
    return todayDateOnly >= start && todayDateOnly <= end;
  });

  return idx >= 0 ? idx : 0;
}

export default function Pembayaran() {
  const user = useAuthStore(state => state.user);
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [selectedProofs, setSelectedProofs] = useState([]);
  const [fullscreenImage, setFullscreenImage] = useState(null);
  const [showQrisPreviewModal, setShowQrisPreviewModal] = useState(false);
  const [expandedOrders, setExpandedOrders] = useState({});
  const [activeFilter, setActiveFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Handle ESC key to dismiss modal previews
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (fullscreenImage) setFullscreenImage(null);
        else if (showQrisPreviewModal) setShowQrisPreviewModal(false);
        else if (selectedProofs.length > 0) setSelectedProofs([]);
        else if (selectedProduct) setSelectedProduct(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [fullscreenImage, selectedProofs.length, selectedProduct, showQrisPreviewModal]);

  // Unified Period Filter States (Default: Bulanan / month)
  const today = new Date();
  const [filterMode, setFilterMode] = useState('month'); // Default 'month' (Bulanan)
  const [filterDate, setFilterDate] = useState(
    `${today.getFullYear()}-${(today.getMonth() + 1).toString().padStart(2, '0')}-${today.getDate().toString().padStart(2, '0')}`
  );
  const [filterMonth, setFilterMonth] = useState(today.getMonth());
  const [filterYear, setFilterYear] = useState(today.getFullYear());
  const [filterWeekIndex, setFilterWeekIndex] = useState(() => {
    return getCurrentWeekIndex(today.getFullYear(), today.getMonth());
  });

  const [showPaymentProofModal, setShowPaymentProofModal] = useState(false);
  const [activeOrderForPaymentProof, setActiveOrderForPaymentProof] = useState(null);
  const [paymentProofFiles, setPaymentProofFiles] = useState([]);
  const [isCompressing, setIsCompressing] = useState(false);

  // Edit Pesan Santri Modal States
  const [showEditPesanModal, setShowEditPesanModal] = useState(false);
  const [activeOrderForPesan, setActiveOrderForPesan] = useState(null);
  const [pesanSantriText, setPesanSantriText] = useState('');

  const handleOpenEditPesan = (group, singleOrder, initialText = '') => {
    // Bersihkan prefix seperti chk_ atau ord_ agar ID selalu murni (e.g. CHK-20261111-MWIDG9 atau 3407)
    const rawCheckoutId = group?.checkout_id || singleOrder?.checkout_id || (typeof group?.key === 'string' && group.key.startsWith('chk_') ? group.key.replace(/^chk_/, '') : null);
    const rawOrderId = singleOrder?.id || group?.orders?.[0]?.id || (typeof group?.key === 'string' && group.key.startsWith('ord_') ? group.key.replace(/^ord_/, '') : null);
    const targetIdentifier = rawCheckoutId || rawOrderId;

    setActiveOrderForPesan({
      orderId: rawOrderId,
      checkoutId: rawCheckoutId,
      targetId: targetIdentifier,
      displayKey: rawCheckoutId ? `#${rawCheckoutId}` : (rawOrderId ? `#ORD-${rawOrderId}` : ''),
      storeName: singleOrder?.canteen?.name || 'Kantin',
      santriName: singleOrder?.recipient_santri_name || group?.user?.santri_name || 'Santri',
      isMulti: Boolean(group?.isMultiStore || (group?.orders && group?.orders.length > 1))
    });
    setPesanSantriText(initialText || '');
    setShowEditPesanModal(true);
  };

  const fileInputRef = useRef(null);
  const cameraInputRef = useRef(null);
  const [inlineProofFilesByGroup, setInlineProofFilesByGroup] = useState({});

  const handleInlineFileSelection = async (groupKey, fileList) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    setIsCompressing(true);
    const toastId = toast.loading('Memproses & mengompresi foto...');
    try {
      const compressed = await compressImageFiles(files);
      setInlineProofFilesByGroup((prev) => ({
        ...prev,
        [groupKey]: [...(prev[groupKey] || []), ...compressed],
      }));
      toast.success(`${compressed.length} foto berhasil disiapkan`, { id: toastId });
    } catch (err) {
      setInlineProofFilesByGroup((prev) => ({
        ...prev,
        [groupKey]: [...(prev[groupKey] || []), ...files],
      }));
      toast.dismiss(toastId);
    } finally {
      setIsCompressing(false);
    }
  };

  const handleFileSelection = async (fileList) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    setIsCompressing(true);
    const toastId = toast.loading('Memproses & mengompresi foto...');
    try {
      const compressed = await compressImageFiles(files);
      setPaymentProofFiles((prev) => [...prev, ...compressed]);
      toast.success(`${compressed.length} foto berhasil disiapkan`, { id: toastId });
    } catch (err) {
      setPaymentProofFiles((prev) => [...prev, ...files]);
      toast.dismiss(toastId);
    } finally {
      setIsCompressing(false);
    }
  };

  const getFilterParams = () => {
    if (filterMode === 'all') {
      return { start_date: '', end_date: '', period: 'all' };
    }
    const pad = n => n.toString().padStart(2, '0');
    const format = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

    if (filterMode === 'day') {
      return { start_date: filterDate, end_date: filterDate, period: 'day' };
    } 
    else if (filterMode === 'week') {
      const weeks = getWeeksInMonth(filterYear, filterMonth);
      const safeIndex = filterWeekIndex < weeks.length ? filterWeekIndex : 0;
      const week = weeks[safeIndex] || weeks[0];
      return { start_date: format(week.startDate), end_date: format(week.endDate), period: 'week' };
    }
    else if (filterMode === 'month') {
      const start = new Date(filterYear, filterMonth, 1);
      const end = new Date(filterYear, filterMonth + 1, 0);
      return { start_date: format(start), end_date: format(end), period: 'month' };
    }
    else if (filterMode === 'year') {
      const start = new Date(filterYear, 0, 1);
      const end = new Date(filterYear, 11, 31);
      return { start_date: format(start), end_date: format(end), period: 'year' };
    }
    return { start_date: '', end_date: '', period: 'all' };
  };

  const currentParams = getFilterParams();

  const getFilterLabel = () => {
    if (filterMode === 'all') return 'Semua Waktu';
    if (filterMode === 'day') {
      const d = new Date(filterDate);
      return isNaN(d) ? filterDate : d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
    }
    if (filterMode === 'week') {
      const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
      const weeks = getWeeksInMonth(filterYear, filterMonth);
      const safeIndex = filterWeekIndex < weeks.length ? filterWeekIndex : 0;
      const weekName = (weeks[safeIndex] || weeks[0])?.name || `Minggu ${safeIndex + 1}`;
      return `${weekName} - ${months[filterMonth]} ${filterYear}`;
    }
    if (filterMode === 'month') {
      const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
      return `${months[filterMonth]} ${filterYear}`;
    }
    if (filterMode === 'year') {
      return `Tahun ${filterYear}`;
    }
    return '';
  };

  const isPaymentTime = (order) => {
    // Pesanan khusus (is_custom) selalu bisa dibayar & diupload buktinya kapan saja 24/7!
    if (order?.is_custom) {
      return true;
    }

    // Jika backend mengirimkan atribut boolean is_open, prioritaskan itu
    if (order?.canteen?.is_open !== undefined) {
      return Boolean(order.canteen.is_open);
    }

    if (!order?.canteen?.open_time || !order?.canteen?.close_time) {
      const hour = new Date().getHours();
      return hour >= 9 && hour < 17;
    }
    
    const now = new Date();
    const currentHour = now.getHours();
    const currentMinute = now.getMinutes();
    const currentTime = currentHour * 60 + currentMinute;
    
    const openParts = order.canteen.open_time.split(':');
    const openTime = parseInt(openParts[0]) * 60 + parseInt(openParts[1]);
    
    const closeParts = order.canteen.close_time.split(':');
    const closeTime = parseInt(closeParts[0]) * 60 + parseInt(closeParts[1]);
    
    if (openTime <= closeTime) {
      return currentTime >= openTime && currentTime <= closeTime;
    } else {
      return currentTime >= openTime || currentTime <= closeTime;
    }
  };

  const getClosedCanteensInfo = (orders) => {
    // Pesanan khusus (is_custom) tidak boleh diblokir oleh jam tutup toko
    const closed = (orders || []).filter(o => !o.is_custom && !isPaymentTime(o));
    if (!closed || closed.length === 0) return [];
    return closed.map(o => {
      const c = o.canteen;
      const name = c?.name || 'Toko';
      const isClosedToday = Boolean(c?.is_closed_today);
      const isForceClosed = Boolean(c?.is_force_closed);
      const open = c?.open_time ? c.open_time.slice(0, 5) : '07:00';
      const close = c?.close_time ? c.close_time.slice(0, 5) : '17:00';
      const hours = `${open} - ${close} WIB`;
      
      let reason = `Buka: ${hours}`;
      if (isClosedToday) {
        reason = 'Libur Hari Ini';
      } else if (isForceClosed) {
        reason = 'Tutup Sementara';
      }

      return {
        name,
        hours,
        reason,
        isClosedToday,
        isForceClosed,
        toString() {
          return `${this.name} (${this.reason})`;
        }
      };
    });
  };

  const queryClient = useQueryClient();

  const { data: walletInfo } = useQuery({
    queryKey: ['my_wallet'],
    queryFn: async () => {
      const res = await api.get('/wallet');
      return res.data;
    },
    enabled: !!user,
  });
  const walletBalance = Number(walletInfo?.balance ?? user?.balance ?? 0);

  const payWithWalletMutation = useMutation({
    mutationFn: async ({ checkoutId, orderId }) => {
      if (checkoutId) {
        const res = await api.post(`/orders/checkout/${checkoutId}/pay-wallet`);
        return res.data;
      }
      const res = await api.post(`/orders/${orderId}/pay-wallet`);
      return res.data;
    },
    onSuccess: (data) => {
      toast.success(data.message || 'Pembayaran via Higo Wallet berhasil!');
      queryClient.invalidateQueries({ queryKey: ['user_orders'] });
      queryClient.invalidateQueries({ queryKey: ['my_wallet'] });
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || 'Gagal membayar dengan Higo Wallet');
    },
  });

  const toggleOrderDetails = (orderId) => {
    setExpandedOrders(prev => ({ ...prev, [orderId]: !prev[orderId] }));
  };

  const cancelMutation = useMutation({
    mutationFn: (orderId) => api.put(`/orders/${orderId}/cancel`),
    onSuccess: () => {
      toast.success('Pesanan berhasil dibatalkan');
      queryClient.invalidateQueries(['user_orders']);
    },
    onError: (error) => {
      toast.error(error.response?.data?.message || 'Gagal membatalkan pesanan');
    }
  });

  const handleCancelOrder = (order) => {
    const orderId = typeof order === 'object' ? order.id : order;
    if (window.confirm('Apakah Anda yakin ingin membatalkan pesanan ini?')) {
      cancelMutation.mutate(orderId);
    }
  };

  const handleCancelGroup = async (orders) => {
    const pendingOrders = orders.filter(o => o.status === 'pending');
    if (pendingOrders.length === 0) return;

    if (window.confirm(`Apakah Anda yakin ingin membatalkan pesanan ${pendingOrders.length > 1 ? `seluruh (${pendingOrders.length}) toko ini` : 'ini'}?`)) {
      for (const o of pendingOrders) {
        try {
          await api.put(`/orders/${o.id}/cancel`);
        } catch (e) {
          toast.error(e.response?.data?.message || 'Gagal membatalkan pesanan');
          return;
        }
      }
      queryClient.invalidateQueries(['user_orders']);
      toast.success('Pesanan berhasil dibatalkan');
    }
  };

  const uploadPaymentProofMutation = useMutation({
    mutationFn: async ({ id, checkoutId, formData }) => {
      let res;
      if (checkoutId) {
        res = await api.post(`/orders/checkout/${checkoutId}/payment-proof`, formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
          timeout: 30000, // 30s timeout for high traffic resilience
        });
      } else {
        res = await api.post(`/orders/${id}/payment-proof`, formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
          timeout: 30000,
        });
      }
      return res.data;
    },
    retry: (failureCount, error) => {
      // Auto retry 2x for network drop, timeout, or 503/429 server high load
      const status = error?.response?.status;
      if (failureCount < 2 && (!status || status === 429 || status >= 500)) {
        return true;
      }
      return false;
    },
    retryDelay: (attemptIndex) => Math.min(1500 * (attemptIndex + 1), 6000),
    onSuccess: (data) => {
      queryClient.invalidateQueries(['user_orders']);
      queryClient.invalidateQueries(['orders']);
      toast.success(data?.message || 'Bukti transfer berhasil diunggah! Sistem sedang memvalidasi di latar belakang.', { duration: 4000 });
      setShowPaymentProofModal(false);
      setPaymentProofFiles([]);
      setActiveOrderForPaymentProof(null);
      setInlineProofFilesByGroup({});

      // Trigger sinkronisasi otomatis di latar belakang saat AI selesai memproses struk
      setTimeout(() => {
        queryClient.invalidateQueries(['user_orders']);
        queryClient.invalidateQueries(['orders']);
      }, 3000);
      setTimeout(() => {
        queryClient.invalidateQueries(['user_orders']);
        queryClient.invalidateQueries(['orders']);
      }, 7000);
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || 'Gagal mengunggah bukti transfer. Silakan periksa koneksi dan coba lagi.');
    }
  });

  const deletePaymentProofMutation = useMutation({
    mutationFn: async ({ orderId, path = null, clearAll = true }) => {
      const res = await api.delete(`/orders/${orderId}/payment-proof`, {
        data: { path, clear_all: clearAll },
      });
      return res.data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries(['user_orders']);
      queryClient.invalidateQueries(['orders']);
      toast.success(data?.message || 'Bukti transfer dihapus. Silakan unggah ulang bukti yang benar.');
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || 'Gagal menghapus bukti transfer.');
    },
  });

  // Mutation Update Order Notes / Pesan untuk Santri
  const updateOrderNotesMutation = useMutation({
    mutationFn: async ({ targetId, order_notes }) => {
      const res = await api.put(`/orders/${targetId}/order-notes`, {
        order_notes,
        sync_checkout: true
      });
      return res.data;
    },
    onSuccess: (data) => {
      toast.success(data?.message || 'Pesan untuk santri berhasil diperbarui!');
      setShowEditPesanModal(false);
      setActiveOrderForPesan(null);
      setPesanSantriText('');
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || 'Gagal memperbarui pesan santri.');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      queryClient.invalidateQueries({ queryKey: ['user_orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin_orders'] });
      queryClient.invalidateQueries({ queryKey: ['courier_orders'] });
      queryClient.invalidateQueries({ queryKey: ['canteen_orders'] });
    }
  });

  const { data: ordersRes, isLoading } = useQuery({
    queryKey: ['user_orders', currentParams.period, currentParams.start_date, currentParams.end_date],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (currentParams.start_date) params.append('start_date', currentParams.start_date);
      if (currentParams.end_date) params.append('end_date', currentParams.end_date);
      if (currentParams.period) params.append('period', currentParams.period);
      const res = await api.get(`/orders?${params.toString()}`);
      return res.data;
    },
    staleTime: 5000,
    refetchIntervalInBackground: false,
    refetchInterval: (query) => {
      const data = query?.state?.data;
      if (!Array.isArray(data) || data.length === 0) return 30000;
      const hasActive = data.some(o => ['pending', 'processing'].includes(o.status) || o.payment_status === 'waiting_confirmation');
      return hasActive ? 12000 : 30000;
    }
  });

  const rawOrders = Array.isArray(ordersRes) ? ordersRes : (ordersRes?.data || []);

  // Orders yang sudah terfilter berdasarkan rentang periode (sebelum filter status)
  const periodFilteredOrders = useMemo(() => {
    let list = [...rawOrders];

    // Client-side date filter (safety fallback in case backend sends all or cached)
    if (filterMode !== 'all' && currentParams.start_date && currentParams.end_date) {
      const startMs = new Date(`${currentParams.start_date}T00:00:00`).getTime();
      const endMs = new Date(`${currentParams.end_date}T23:59:59.999`).getTime();
      list = list.filter(o => {
        if (!o.created_at) return true;
        const oMs = new Date(o.created_at).getTime();
        return oMs >= startMs && oMs <= endMs;
      });
    }

    return list;
  }, [rawOrders, filterMode, currentParams.start_date, currentParams.end_date]);

  // Hitung jumlah pesanan per status untuk badge filter
  const statusCounts = useMemo(() => {
    const counts = { all: periodFilteredOrders.length, pending: 0, processing: 0, completed: 0, cancelled: 0 };
    periodFilteredOrders.forEach(o => {
      if (counts[o.status] !== undefined) {
        counts[o.status]++;
      }
    });
    return counts;
  }, [periodFilteredOrders]);

  const filteredOrders = useMemo(() => {
    let result = periodFilteredOrders;
    if (activeFilter !== 'all') {
      result = result.filter(o => o.status === activeFilter);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      const cleanQ = q.replace(/^#/, '').trim();
      result = result.filter(o => {
        const matchesId = (cleanQ && o.id?.toString().includes(cleanQ)) || (o.checkout_id && o.checkout_id.toLowerCase().includes(q));
        const matchesCanteen = o.canteen?.name?.toLowerCase().includes(q);
        const matchesSantri = (o.recipient_santri_name || o.user?.santri_name)?.toLowerCase().includes(q);
        const matchesItem = o.items?.some(i => i.product?.name?.toLowerCase().includes(q));
        const matchesCustom = o.custom_notes?.toLowerCase().includes(q);
        return Boolean(matchesId || matchesCanteen || matchesSantri || matchesItem || matchesCustom);
      });
    }
    return result;
  }, [periodFilteredOrders, activeFilter, searchQuery]);

  const checkoutGroups = useMemo(() => {
    const groups = [];
    const map = new Map();

    filteredOrders.forEach(order => {
      // Group by checkout_id if available; otherwise fallback to unique order id
      const key = order.checkout_id ? `chk_${order.checkout_id}` : `ord_${order.id}`;
      if (!map.has(key)) {
        const groupObj = {
          key,
          checkoutId: order.checkout_id || null,
          created_at: order.created_at,
          delivery_location: order.delivery_location,
          orders: []
        };
        map.set(key, groupObj);
        groups.push(groupObj);
      }
      map.get(key).orders.push(order);
    });

    return groups.map(group => {
      const orders = group.orders;
      const isMultiStore = orders.length > 1;

      // Calculate totals across all orders in group
      const grandTotal = orders.reduce((sum, o) => sum + parseFloat(o.total_price || 0), 0);
      const totalDeliveryFee = orders.reduce((sum, o) => sum + parseFloat(o.delivery_fee || 0), 0);
      const totalAdminFee = orders.reduce((sum, o) => sum + parseFloat(o.admin_fee || 0), 0);
      const totalProductSubtotal = orders.reduce((sum, o) => {
        const sub = o.is_custom 
          ? Math.max(0, parseFloat(o.total_price) - parseFloat(o.delivery_fee || 0) - parseFloat(o.admin_fee || 0))
          : (o.items?.reduce((s, i) => s + parseFloat(i.subtotal), 0) || 0);
        return sum + sub;
      }, 0);

      // Payment status across group
      const isAllPaid = orders.every(o => o.payment_status === 'paid');
      const isAnyWaiting = orders.some(o => o.payment_status === 'waiting_confirmation');
      const payment_status = isAllPaid ? 'paid' : (isAnyWaiting ? 'waiting_confirmation' : 'unpaid');

      // Order status across group
      const isAllCompleted = orders.every(o => o.status === 'completed');
      const isAllCancelled = orders.every(o => o.status === 'cancelled');
      const isAnyProcessing = orders.some(o => o.status === 'processing');
      const isAnyPending = orders.some(o => o.status === 'pending');
      
      let overallStatus = 'pending';
      if (isAllCompleted) overallStatus = 'completed';
      else if (isAllCancelled) overallStatus = 'cancelled';
      else if (isAnyProcessing) overallStatus = 'processing';
      else if (isAnyPending) overallStatus = 'pending';

      // Gather proofs
      const proof_of_payment = orders.find(o => o.proof_of_payment)?.proof_of_payment || null;
      
      const proof_of_purchase = orders.flatMap(o => {
        if (!o.proof_of_purchase) return [];
        return Array.isArray(o.proof_of_purchase) ? o.proof_of_purchase : [o.proof_of_purchase];
      });

      const proof_of_delivery = orders.flatMap(o => {
        if (!o.proof_of_delivery) return [];
        return Array.isArray(o.proof_of_delivery) ? o.proof_of_delivery : [o.proof_of_delivery];
      });

      return {
        ...group,
        isMultiStore,
        grandTotal,
        totalDeliveryFee,
        totalAdminFee,
        totalProductSubtotal,
        payment_status,
        overallStatus,
        proof_of_payment,
        proof_of_purchase,
        proof_of_delivery
      };
    });
  }, [filteredOrders]);

  // Thermal Receipt Modal States
  const [receiptModalOpen, setReceiptModalOpen] = useState(false);
  const [selectedReceiptOrder, setSelectedReceiptOrder] = useState(null);
  const [selectedReceiptOrders, setSelectedReceiptOrders] = useState([]);
  const [receiptModalMode, setReceiptModalMode] = useState('single');

  const handleOpenReceipt = (group) => {
    if (group.isMultiStore || (group.orders && group.orders.length > 1)) {
      const resolvedOrders = group.orders.map(o => ({
        ...o,
        user: o.user || group.user
      }));
      setSelectedReceiptOrders(resolvedOrders);
      setSelectedReceiptOrder(resolvedOrders[0]);
      setReceiptModalMode('bundle');
    } else {
      const ord = group.orders ? group.orders[0] : group;
      const resolvedOrd = {
        ...ord,
        user: ord?.user || group.user
      };
      setSelectedReceiptOrder(resolvedOrd);
      setSelectedReceiptOrders([resolvedOrd]);
      setReceiptModalMode('single');
    }
    setReceiptModalOpen(true);
  };

  // Unified Orders Feed (Tampilkan semua status pesanan: proses, selesai, batal)
  const displayedGroups = checkoutGroups;

  const filters = [
    { key: 'all', label: 'Semua Status' },
    { key: 'pending', label: 'Menunggu' },
    { key: 'processing', label: 'Diproses' },
    { key: 'completed', label: 'Selesai' },
    { key: 'cancelled', label: 'Dibatalkan' },
  ];

  const formatPhoneWA = (phone) => {
    if (!phone) return '';
    let p = phone.toString().replace(/\D/g, '');
    if (p.startsWith('08')) p = '628' + p.substring(2);
    else if (p.startsWith('8')) p = '628' + p.substring(1);
    else if (p.startsWith('0')) p = '62' + p.substring(1);
    return `https://wa.me/${p}`;
  };

  const buildCourierWAText = (group) => {
    const firstOrder = group.orders[0];
    const isTeacher = group.orders.some(o => o.order_for === 'guru') || user?.is_teacher;
    const santriName = isTeacher ? `Guru / Staff (${user?.name})` : (firstOrder?.recipient_santri_name || user?.santri_name || user?.name || '');
    let santriClass = firstOrder?.recipient_santri_class || user?.santri_class || '';
    let santriLevel = firstOrder?.recipient_santri_level || user?.santri_level || '';
    let santriRoom = firstOrder?.recipient_santri_room || group.delivery_location || (isTeacher ? `Ruang Guru / Kantor ${user?.teacher_unit || ''}` : user?.santri_room || '');

    if (!isTeacher && santriName && santriData?.data) {
      const sName = santriName.toLowerCase().trim();
      const match = santriData.data.find(r => {
        if (!r || !r[1]) return false;
        const rawName = r[1].toLowerCase().replace(/\s+(laki-laki|perempuan)$/i, '').trim();
        return rawName === sName || sName.includes(rawName) || rawName.includes(sName);
      });
      if (match) {
        if (!santriLevel && match[4]) santriLevel = match[4];
        const tingkat = match[5] || '';
        const rombel = match[6] || '';
        const program = match[7] && match[7] !== '-' ? match[7] : '';
        const fullClass = [tingkat, rombel, program].filter(Boolean).join(' ');
        if (!santriClass || santriClass === tingkat) {
          santriClass = fullClass || santriClass;
        }
        if (!santriRoom && match[10]) santriRoom = match[10];
      }
    }

    const orderIds = group.orders?.map(o => o.id) || [];

    return buildDefaultGreetingWaText({
      user,
      recipientTitle: 'Kurir HiGO Pondok',
      extraInfo: {
        isTeacher,
        santriName,
        santriClass,
        santriLevel,
        santriRoom,
        userName: user?.name,
        orderIds
      }
    });
  };

  const buildGroupCanteenWAText = (ordersList, canteenTitle, allGroupOrders = []) => {
    if (!ordersList || ordersList.length === 0) return '';
    const firstOrder = ordersList[0];
    const isTeacher = ordersList.some(o => o.order_for === 'guru') || user?.is_teacher;
    const santriName = isTeacher ? `Guru / Staff (${user?.name})` : (firstOrder?.recipient_santri_name || user?.santri_name || user?.name || '');
    let santriClass = firstOrder?.recipient_santri_class || user?.santri_class || '';
    let santriLevel = firstOrder?.recipient_santri_level || user?.santri_level || '';
    let santriRoom = firstOrder?.recipient_santri_room || ordersList[0].delivery_location || (isTeacher ? `Ruang Guru / Kantor ${user?.teacher_unit || ''}` : user?.santri_room || '');

    if (!isTeacher && santriName && santriData?.data) {
      const sName = santriName.toLowerCase().trim();
      const match = santriData.data.find(r => {
        if (!r || !r[1]) return false;
        const rawName = r[1].toLowerCase().replace(/\s+(laki-laki|perempuan)$/i, '').trim();
        return rawName === sName || sName.includes(rawName) || rawName.includes(sName);
      });
      if (match) {
        if (!santriLevel && match[4]) santriLevel = match[4];
        const tingkat = match[5] || '';
        const rombel = match[6] || '';
        const program = match[7] && match[7] !== '-' ? match[7] : '';
        const fullClass = [tingkat, rombel, program].filter(Boolean).join(' ');
        if (!santriClass || santriClass === tingkat) {
          santriClass = fullClass || santriClass;
        }
        if (!santriRoom && match[10]) santriRoom = match[10];
      }
    }

    const effectiveOrders = (allGroupOrders && allGroupOrders.length > 0) ? allGroupOrders : ordersList;
    const orderIds = effectiveOrders.map(o => o.id);

    return buildDefaultGreetingWaText({
      user,
      recipientTitle: canteenTitle || 'Toko',
      extraInfo: {
        isTeacher,
        santriName,
        santriClass,
        santriLevel,
        santriRoom,
        userName: user?.name,
        orderIds
      }
    });
  };

  const buildOrderWAText = (order) => {
    return buildGroupCanteenWAText([order], order.canteen?.name);
  };


  const monthsList = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];

  const currentYear = new Date().getFullYear();
  const yearsList = Array.from({ length: 5 }, (_, i) => currentYear - 2 + i);

  return (
    <div className="bg-gray-50 h-full min-h-screen pb-24 dark:bg-gray-950 font-sans">
      {/* Top Header & Period Filter Controls (Ikut scroll ke atas, tidak stuck) */}
      <div className="bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 shadow-2xs">
        {/* Header Ramping & Ringkas */}
        <div className="px-3.5 py-2.5 flex items-center justify-between border-b border-gray-100 dark:border-gray-800/80">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-6 h-6 bg-green-600 text-white flex items-center justify-center shrink-0 rounded-none shadow-2xs">
              <Calendar className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xs sm:text-sm font-black uppercase tracking-wider text-gray-900 dark:text-white truncate">
                Aktivitas Transaksi
              </h1>
              <p className="text-[10px] text-gray-500 dark:text-gray-400 hidden xs:block truncate">
                Pantau pesanan aktif & riwayat belanja santri
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[10px] font-bold px-2 py-0.5 bg-green-50 text-green-700 dark:bg-green-950/70 dark:text-green-300 border border-green-200 dark:border-green-800 rounded-none font-mono">
              {getFilterLabel()}
            </span>
          </div>
        </div>

        {/* COMPACT FILTER BAR — Mode + Tanggal (Baris 1) & Status Tabs (Baris 2) */}
        <div className="px-3 py-2 space-y-2">
          {/* Baris 1: Mode Periode & Sub-filter Tanggal (Sejajar & Kompak 1 Baris) */}
          <div className="grid grid-cols-12 gap-1.5 items-center">
            {/* 1. Mode Periode Selector */}
            <div className="col-span-4 sm:col-span-3">
              <div className="relative">
                <select
                  value={filterMode}
                  onChange={(e) => {
                    const val = e.target.value;
                    setFilterMode(val);
                    if (val === 'week') {
                      setFilterWeekIndex(getCurrentWeekIndex(filterYear, filterMonth));
                    }
                  }}
                  className="w-full h-8 pl-2 pr-6 bg-gray-100 dark:bg-gray-800 text-gray-900 dark:text-gray-100 border border-gray-300 dark:border-gray-700 rounded-none text-xs font-bold focus:border-green-600 focus:ring-1 focus:ring-green-600 outline-none transition-colors appearance-none cursor-pointer"
                >
                  <option value="month">🗓️ Bulanan</option>
                  <option value="week">📆 Mingguan</option>
                  <option value="day">📅 Harian</option>
                  <option value="year">📊 Tahunan</option>
                  <option value="all">⏳ Semua</option>
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-gray-400 absolute right-2 top-2.5 pointer-events-none" />
              </div>
            </div>

            {/* 2. Sub-Filter Input Sesuai Mode */}
            {filterMode === 'month' && (
              <div className="col-span-8 sm:col-span-9 grid grid-cols-12 gap-1.5">
                <div className="col-span-7 sm:col-span-8 relative">
                  <select
                    value={filterMonth}
                    onChange={(e) => setFilterMonth(parseInt(e.target.value))}
                    className="w-full h-8 pl-2 pr-6 bg-white dark:bg-gray-800/90 text-gray-900 dark:text-gray-100 border border-gray-300 dark:border-gray-700 rounded-none text-xs font-semibold focus:border-green-600 focus:ring-1 focus:ring-green-600 outline-none transition-colors appearance-none cursor-pointer"
                  >
                    {monthsList.map((m, idx) => (
                      <option key={idx} value={idx}>{m}</option>
                    ))}
                  </select>
                  <ChevronDown className="w-3.5 h-3.5 text-gray-400 absolute right-2 top-2.5 pointer-events-none" />
                </div>
                <div className="col-span-5 sm:col-span-4 relative">
                  <select
                    value={filterYear}
                    onChange={(e) => setFilterYear(parseInt(e.target.value))}
                    className="w-full h-8 pl-2 pr-6 bg-white dark:bg-gray-800/90 text-gray-900 dark:text-gray-100 border border-gray-300 dark:border-gray-700 rounded-none text-xs font-semibold focus:border-green-600 focus:ring-1 focus:ring-green-600 outline-none transition-colors appearance-none cursor-pointer"
                  >
                    {yearsList.map((y) => (
                      <option key={y} value={y}>{y}</option>
                    ))}
                  </select>
                  <ChevronDown className="w-3.5 h-3.5 text-gray-400 absolute right-2 top-2.5 pointer-events-none" />
                </div>
              </div>
            )}

            {filterMode === 'day' && (
              <div className="col-span-8 sm:col-span-9">
                <input
                  type="date"
                  value={filterDate}
                  onChange={(e) => setFilterDate(e.target.value)}
                  className="w-full h-8 px-2.5 bg-white dark:bg-gray-800/90 text-gray-900 dark:text-gray-100 border border-gray-300 dark:border-gray-700 rounded-none text-xs font-semibold focus:border-green-600 focus:ring-1 focus:ring-green-600 outline-none transition-colors cursor-pointer"
                />
              </div>
            )}

            {filterMode === 'week' && (
              <div className="col-span-8 sm:col-span-9 grid grid-cols-12 gap-1.5">
                <div className="col-span-5 relative">
                  <select
                    value={filterWeekIndex}
                    onChange={(e) => setFilterWeekIndex(parseInt(e.target.value))}
                    className="w-full h-8 pl-2 pr-6 bg-white dark:bg-gray-800/90 text-gray-900 dark:text-gray-100 border border-gray-300 dark:border-gray-700 rounded-none text-xs font-semibold focus:border-green-600 focus:ring-1 focus:ring-green-600 outline-none transition-colors appearance-none cursor-pointer truncate"
                  >
                    {getWeeksInMonth(filterYear, filterMonth).map((w, idx) => (
                      <option key={idx} value={idx}>{w.name}</option>
                    ))}
                  </select>
                  <ChevronDown className="w-3.5 h-3.5 text-gray-400 absolute right-1.5 top-2.5 pointer-events-none" />
                </div>
                <div className="col-span-4 relative">
                  <select
                    value={filterMonth}
                    onChange={(e) => { setFilterMonth(parseInt(e.target.value)); setFilterWeekIndex(0); }}
                    className="w-full h-8 pl-2 pr-6 bg-white dark:bg-gray-800/90 text-gray-900 dark:text-gray-100 border border-gray-300 dark:border-gray-700 rounded-none text-xs font-semibold focus:border-green-600 focus:ring-1 focus:ring-green-600 outline-none transition-colors appearance-none cursor-pointer truncate"
                  >
                    {monthsList.map((m, idx) => (
                      <option key={idx} value={idx}>{m.slice(0, 3)}</option>
                    ))}
                  </select>
                  <ChevronDown className="w-3.5 h-3.5 text-gray-400 absolute right-1.5 top-2.5 pointer-events-none" />
                </div>
                <div className="col-span-3 relative">
                  <select
                    value={filterYear}
                    onChange={(e) => { setFilterYear(parseInt(e.target.value)); setFilterWeekIndex(0); }}
                    className="w-full h-8 pl-2 pr-6 bg-white dark:bg-gray-800/90 text-gray-900 dark:text-gray-100 border border-gray-300 dark:border-gray-700 rounded-none text-xs font-semibold focus:border-green-600 focus:ring-1 focus:ring-green-600 outline-none transition-colors appearance-none cursor-pointer"
                  >
                    {yearsList.map((y) => (
                      <option key={y} value={y}>{y}</option>
                    ))}
                  </select>
                  <ChevronDown className="w-3.5 h-3.5 text-gray-400 absolute right-1.5 top-2.5 pointer-events-none" />
                </div>
              </div>
            )}

            {filterMode === 'year' && (
              <div className="col-span-8 sm:col-span-9 relative">
                <select
                  value={filterYear}
                  onChange={(e) => setFilterYear(parseInt(e.target.value))}
                  className="w-full h-8 pl-2 pr-6 bg-white dark:bg-gray-800/90 text-gray-900 dark:text-gray-100 border border-gray-300 dark:border-gray-700 rounded-none text-xs font-semibold focus:border-green-600 focus:ring-1 focus:ring-green-600 outline-none transition-colors appearance-none cursor-pointer"
                >
                  {yearsList.map((y) => (
                    <option key={y} value={y}>Tahun {y}</option>
                  ))}
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-gray-400 absolute right-2 top-2.5 pointer-events-none" />
              </div>
            )}

            {filterMode === 'all' && (
              <div className="col-span-8 sm:col-span-9 h-8 px-2.5 bg-gray-50 dark:bg-gray-800/60 border border-dashed border-gray-300 dark:border-gray-700 flex items-center text-xs font-medium text-gray-500 dark:text-gray-400">
                <span>Menampilkan Seluruh Riwayat</span>
              </div>
            )}
          </div>

          {/* Baris 2: Status Filter Chips dengan Count Badge Real-time */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5">
            {filters.map((f) => {
              const isActive = activeFilter === f.key;
              const count = statusCounts[f.key];
              return (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setActiveFilter(f.key)}
                  className={`shrink-0 flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold rounded-none transition-all cursor-pointer border ${
                    isActive
                      ? 'bg-green-600 border-green-600 text-white shadow-2xs'
                      : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-green-50 dark:hover:bg-green-950/40 hover:text-green-700 dark:hover:text-green-300'
                  }`}
                >
                  <span>{f.label}</span>
                  {count !== undefined && (
                    <span
                      className={`text-[9.5px] px-1 py-0.2 font-mono font-bold rounded-none ${
                        isActive
                          ? 'bg-white/20 text-white'
                          : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Baris 3: Search Input Box */}
          <div className="relative pt-0.5">
            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="Cari kode pesanan #..., nama toko, santri, menu..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-8 pl-8 pr-7 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 border border-gray-300 dark:border-gray-700 rounded-none text-xs placeholder:text-gray-400 focus:border-green-600 focus:ring-1 focus:ring-green-600 outline-none transition-colors font-medium"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer p-0.5"
                title="Hapus pencarian"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="p-3 sm:p-4 md:px-6 max-w-7xl mx-auto pb-36 sm:pb-44">
        {isLoading && !ordersRes ? (
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 shadow-xs">
            <LoadingSpinner 
              text="Memuat Riwayat Pesanan..." 
              subtext="Mengambil data transaksi dan status pembayaran" 
              minHeight="min-h-[160px]"
            />
          </div>
        ) : displayedGroups.length === 0 ? (
          <div className="text-center py-12 text-gray-500 flex flex-col items-center bg-white dark:bg-gray-900 rounded-none border border-gray-200 dark:border-gray-800 p-6 shadow-2xs">
            <ShoppingBag className="w-12 h-12 mb-2.5 text-gray-400 dark:text-gray-500" />
            <h3 className="font-bold text-gray-800 dark:text-gray-200 text-sm mb-1">
              Tidak Ada Pesanan Ditemukan
            </h3>
            <p className="text-xs text-gray-500 dark:text-gray-400 max-w-xs mb-3">
              {activeFilter === 'all' 
                ? `Belum ada riwayat pesanan pada periode ${getFilterLabel()}.` 
                : `Tidak ada pesanan berstatus '${filters.find(f => f.key === activeFilter)?.label}' pada periode ${getFilterLabel()}.`}
            </p>
            <div className="flex gap-2">
              {filterMode !== 'all' && (
                <button
                  type="button"
                  onClick={() => setFilterMode('all')}
                  className="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 rounded-none text-xs font-bold transition-all shadow-2xs cursor-pointer"
                >
                  Lihat Semua Waktu
                </button>
              )}
              <Link
                to="/dashboard/kantin"
                className="px-3 py-1.5 bg-green-600 hover:bg-green-700 text-white rounded-none text-xs font-bold transition-all shadow-2xs"
              >
                Pesan Menu Sekarang ➔
              </Link>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 sm:gap-3">
            {displayedGroups.map(group => {
              const isMulti = group.isMultiStore;
              const singleOrder = group.orders[0];
              const cardKey = group.key;
              const isExpanded = !!expandedOrders[cardKey];
              const allPending = group.orders.every(o => o.status === 'pending');
              const isTeacherGroup = group.orders.some(o => o.order_for === 'guru' || o.is_priority);

              // Status Badges strictly using Green theme & semantic accents (AGENTS.md)
              const getOrderStatusBadge = () => {
                switch (group.overallStatus) {
                  case 'completed':
                    return {
                      label: 'Selesai',
                      cls: 'bg-green-50 text-green-700 border-green-200 dark:bg-green-950/60 dark:text-green-300 dark:border-green-800'
                    };
                  case 'processing':
                    return {
                      label: 'Diproses',
                      cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                    };
                  case 'cancelled':
                    return {
                      label: 'Dibatalkan',
                      cls: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800'
                    };
                  default:
                    return {
                      label: 'Menunggu',
                      cls: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
                    };
                }
              };

              const getPaymentStatusBadge = () => {
                switch (group.payment_status) {
                  case 'paid':
                    return {
                      label: 'Lunas',
                      cls: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300 border border-green-200 dark:border-green-800'
                    };
                  case 'waiting_confirmation':
                    return {
                      label: 'Menunggu Kasir',
                      cls: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 ring-1 ring-amber-400 border border-amber-200 animate-pulse'
                    };
                  default:
                    return {
                      label: 'Belum Bayar',
                      cls: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-300 border border-yellow-200'
                    };
                }
              };

              const orderBadge = getOrderStatusBadge();
              const paymentBadge = getPaymentStatusBadge();

              // Clean duplicate item notes (e.g. "[Level 1] • [Level 1]" -> "[Level 1]")
              const cleanItemNotes = (noteStr) => {
                if (!noteStr) return '';
                const parts = noteStr.split('•').map(s => s.trim()).filter(Boolean);
                return Array.from(new Set(parts)).join(' • ');
              };

              if (group.overallStatus === 'cancelled') {
                const summaryItemsText = singleOrder.is_custom
                  ? (singleOrder.custom_notes || 'Pesanan Khusus')
                  : group.orders
                      .flatMap((o) => (o.items || []).map((it) => `${it.quantity}x ${it.product?.name || 'Produk'}`))
                      .join(', ');

                return (
                  <div
                    key={cardKey}
                    className="bg-gray-50/80 dark:bg-gray-900/60 p-2 rounded-none border border-gray-200 dark:border-gray-800 opacity-85 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1 flex items-center gap-1.5 text-[11px]">
                        <Store className="w-3 h-3 text-gray-400 shrink-0" />
                        <span className="font-bold text-gray-700 dark:text-gray-300 truncate">
                          {isMulti ? `${group.orders.length} Toko` : (singleOrder.canteen?.name || 'Kantin')}
                        </span>
                        <span className="text-[10px] text-gray-400 font-mono shrink-0">
                          {group.checkoutId ? `#${group.checkoutId}` : `#ORD-${singleOrder.id}`}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className={`px-1.5 py-0.5 rounded-none text-[9px] font-bold border ${orderBadge.cls}`}>
                          {orderBadge.label}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleOrderDetails(cardKey)}
                          className="text-[10px] font-bold text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200 cursor-pointer"
                        >
                          {isExpanded ? 'Tutup ⌃' : 'Detail ⌄'}
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[10.5px]">
                      <span className="text-gray-500 dark:text-gray-400 truncate flex-1">
                        {summaryItemsText || 'Pesanan dibatalkan'}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono font-bold text-gray-600 dark:text-gray-300 line-through">
                          Rp {Math.round(group.grandTotal).toLocaleString('id-ID')}
                        </span>
                        <Link
                          to="/dashboard/kantin"
                          className="px-1.5 py-0.5 bg-green-600 hover:bg-green-700 text-white font-bold text-[9.5px] rounded-none"
                        >
                          Pesan Ulang
                        </Link>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="pt-1.5 border-t border-gray-200 dark:border-gray-800 space-y-1 text-[10.5px] text-gray-600 dark:text-gray-400">
                        <div className="flex items-center justify-between text-[10px] text-gray-500">
                          <span>👤 {singleOrder?.recipient_santri_name || '-'} ({singleOrder?.recipient_santri_room || group.delivery_location || '-'})</span>
                          <span>{new Date(group.created_at).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}</span>
                        </div>
                        {group.orders.map((o) =>
                          o.is_custom ? (
                            <div key={o.id} className="text-purple-700 dark:text-purple-300">
                              ✨ {o.custom_notes || 'Pesanan Khusus'}
                            </div>
                          ) : (
                            (o.items || []).map((it) => (
                              <div key={it.id} className="flex justify-between gap-2">
                                <span className="truncate">{it.quantity}x {it.product?.name}</span>
                                <span className="font-mono shrink-0">Rp {Math.round(parseFloat(it.subtotal)).toLocaleString('id-ID')}</span>
                              </div>
                            ))
                          )
                        )}
                      </div>
                    )}
                  </div>
                );
              }

              return (
                <div 
                  key={cardKey} 
                  className={`bg-white dark:bg-gray-900 p-2 sm:p-2.5 rounded-none border shadow-2xs hover:shadow-xs transition-all space-y-1.5 ${
                    isTeacherGroup 
                      ? 'border-indigo-400 dark:border-indigo-600 ring-1 ring-indigo-400/30' 
                      : 'border-gray-200 dark:border-gray-800 hover:border-green-400 dark:hover:border-green-600'
                  }`}
                >
                  {/* Priority strip for teacher group */}
                  {isTeacherGroup && (
                    <div className="bg-gradient-to-r from-indigo-700 to-purple-700 text-white px-2 py-0.5 rounded-none flex items-center gap-1.5 -mx-2 sm:-mx-2.5 -mt-2 sm:-mt-2.5 mb-1 text-[9.5px] font-black tracking-tight">
                      <span>⚡ PESANAN PRIORITAS • GURU / STAFF YAYASAN</span>
                    </div>
                  )}

                  {/* Header: Canteen, ID, Date, & Status Badges */}
                  <div className="flex justify-between items-start gap-1.5 pb-1.5 border-b border-gray-100 dark:border-gray-800">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1 min-w-0">
                        <Store className="w-3.5 h-3.5 text-green-600 dark:text-green-400 shrink-0" />
                        <h3 className="font-extrabold text-xs sm:text-sm text-gray-900 dark:text-white truncate">
                          {isMulti ? `${group.orders.length} Toko Pesanan` : (singleOrder.canteen?.name || 'Kantin')}
                        </h3>
                      </div>

                      <div className="flex items-center gap-1 text-[10px] text-gray-400 dark:text-gray-500 font-mono">
                        <span className="font-semibold text-gray-600 dark:text-gray-300">
                          {group.checkoutId ? `#${group.checkoutId}` : `#ORD-${singleOrder.id}`}
                        </span>
                        <span>•</span>
                        <span>{new Date(group.created_at).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}</span>
                      </div>

                      {(singleOrder?.recipient_santri_name || group.delivery_location) && (
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-gray-600 dark:text-gray-300">
                          {singleOrder?.recipient_santri_name && (
                            <span className="flex items-center gap-0.5 font-bold text-gray-800 dark:text-gray-200 truncate">
                              <span>👤</span>
                              <span className="truncate">{singleOrder.recipient_santri_name}</span>
                            </span>
                          )}
                          {group.delivery_location && (
                            <span className="flex items-center gap-0.5 text-gray-500 shrink-0">
                              <span>📍</span>
                              <span>{isTeacherGroup ? 'Ruang:' : 'Kamar:'}</span>
                              <span className="font-mono font-bold text-gray-800 dark:text-gray-200 px-1 bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700">
                                {singleOrder?.recipient_santri_room || group.delivery_location}
                              </span>
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Status Badges */}
                    <div className="flex flex-col items-end gap-0.5 shrink-0">
                      <span className={`px-1.5 py-0.5 rounded-none text-[9.5px] font-bold border ${orderBadge.cls}`}>
                        {orderBadge.label}
                      </span>
                      <span className={`px-1.5 py-0.5 rounded-none text-[9.5px] font-bold border ${paymentBadge.cls}`}>
                        {paymentBadge.label}
                      </span>
                    </div>
                  </div>

                  {/* VISUAL DELIVERY TIMELINE & INFO JADWAL KURIR PONDOK */}
                  {group.overallStatus !== 'cancelled' && (() => {
                    const st = group.overallStatus;
                    const isPaid = group.payment_status === 'paid';
                    const step2Done = st === 'processing' || st === 'delivering' || st === 'completed' || isPaid;
                    const step3Active = st === 'processing' || st === 'delivering';
                    const step3Done = st === 'completed';
                    const step4Done = st === 'completed';
                    return (
                      <div className="bg-gray-50/90 dark:bg-gray-800/40 border border-gray-200 dark:border-gray-800 p-1.5 rounded-none space-y-1">
                        <div className="grid grid-cols-4 gap-1 text-[9px] font-bold">
                          <div className="flex items-center justify-center gap-1">
                            <div className="w-4 h-4 flex items-center justify-center bg-green-600 text-white rounded-none shrink-0">
                              <CheckCircle className="w-2.5 h-2.5" />
                            </div>
                            <span className="text-green-700 dark:text-green-400 truncate">Diterima</span>
                          </div>
                          <div className="flex items-center justify-center gap-1">
                            <div className={`w-4 h-4 flex items-center justify-center rounded-none shrink-0 ${step2Done ? 'bg-green-600 text-white' : 'bg-gray-200 dark:bg-gray-700 text-gray-500'}`}>
                              <Store className="w-2.5 h-2.5" />
                            </div>
                            <span className={`${step2Done ? 'text-green-700 dark:text-green-400' : 'text-gray-400'} truncate`}>Disiapkan</span>
                          </div>
                          <div className="flex items-center justify-center gap-1">
                            <div className={`w-4 h-4 flex items-center justify-center rounded-none shrink-0 ${step3Done ? 'bg-green-600 text-white' : step3Active ? 'bg-amber-500 text-white animate-pulse' : 'bg-gray-200 dark:bg-gray-700 text-gray-500'}`}>
                              <Bike className="w-2.5 h-2.5" />
                            </div>
                            <span className={`${step3Done ? 'text-green-700 dark:text-green-400' : step3Active ? 'text-amber-700 dark:text-amber-400' : 'text-gray-400'} truncate`}>
                              Antar Malam
                            </span>
                          </div>
                          <div className="flex items-center justify-center gap-1">
                            <div className={`w-4 h-4 flex items-center justify-center rounded-none shrink-0 ${step4Done ? 'bg-green-600 text-white' : 'bg-gray-200 dark:bg-gray-700 text-gray-500'}`}>
                              <PackageCheck className="w-2.5 h-2.5" />
                            </div>
                            <span className={`${step4Done ? 'text-green-700 dark:text-green-400' : 'text-gray-400'} truncate`}>Sampai</span>
                          </div>
                        </div>

                        {st !== 'completed' && (
                          <div className="text-[9.5px] text-amber-800 dark:text-amber-300 bg-amber-50/90 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/50 px-1.5 py-0.5 leading-tight flex items-center gap-1">
                            <Clock className="w-2.5 h-2.5 shrink-0 text-amber-600" />
                            <span>
                              <strong>Antar Bakda Maghrib:</strong> Kurir membagikan paket ke kamar santri pukul <strong>20.00 – 21.00 WIB</strong>.
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Items List (Compact & Clean) */}
                  <div className="py-0.5 space-y-0.5">
                    {isMulti ? (
                      group.orders.map((order, oIdx) => (
                        <div key={order.id} className="pb-1.5 mb-1.5 border-b border-gray-100 dark:border-gray-800/80 last:border-b-0 last:mb-0">
                          <div className="flex items-center justify-between text-[11px] font-bold text-gray-700 dark:text-gray-300 mb-0.5">
                            <span className="flex items-center gap-1 truncate">
                              <span className="w-1.5 h-1.5 bg-green-500 rounded-none shrink-0" />
                              {order.canteen?.name || `Toko ${oIdx + 1}`}
                            </span>
                            <span className="font-mono text-gray-500 text-[10px]">
                              Rp {Math.round(parseFloat(order.total_price)).toLocaleString('id-ID')}
                            </span>
                          </div>
                          {order.items?.map(item => (
                            <div key={item.id} className="flex justify-between items-start text-xs py-0.5 gap-2">
                              <div className="min-w-0 flex items-start gap-1.5">
                                <span className="text-green-700 dark:text-green-400 font-bold font-mono text-[11px] shrink-0">
                                  {item.quantity}x
                                </span>
                                <div className="min-w-0">
                                  <span className="text-gray-800 dark:text-gray-200 font-medium truncate block">
                                    {item.product?.name}
                                  </span>
                                  {item.notes && (
                                    <span className="text-[10px] text-gray-400 dark:text-gray-500 block truncate">
                                      Catatan: {cleanItemNotes(item.notes)}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <span className="font-mono text-gray-700 dark:text-gray-300 font-semibold shrink-0 text-right text-xs">
                                Rp {Math.round(parseFloat(item.subtotal)).toLocaleString('id-ID')}
                              </span>
                            </div>
                          ))}
                        </div>
                      ))
                    ) : singleOrder.is_custom ? (
                      <div className="p-2 bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800/60 rounded-none space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-[10.5px] font-bold text-purple-900 dark:text-purple-200 flex items-center gap-1">
                            <Sparkles className="w-3 h-3 text-purple-600 dark:text-purple-400" />
                            Pesanan Khusus / Titip Beli
                          </span>
                          {parseFloat(singleOrder.total_price) === 0 ? (
                            <span className="text-[9.5px] px-1.5 py-0.5 bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200 font-bold border border-amber-300">
                              ⏳ Menunggu Harga Toko
                            </span>
                          ) : (
                            <span className="text-[9.5px] px-1.5 py-0.5 bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-green-200 font-bold border border-green-300">
                              ✅ Harga Ditetapkan
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-gray-800 dark:text-gray-200 whitespace-pre-line font-medium leading-snug">
                          {singleOrder.custom_notes || 'Pesanan Khusus'}
                        </p>
                        {Array.isArray(singleOrder.custom_items) && singleOrder.custom_items.length > 0 && (
                          <div className="pt-1 border-t border-purple-200/60 dark:border-purple-800/40 space-y-0.5">
                            {singleOrder.custom_items.map((ci, cIdx) => (
                              <div key={ci.id || cIdx} className="flex items-center gap-1.5 text-[11px] text-gray-700 dark:text-gray-300">
                                <span className={ci.is_checked ? "text-green-600 font-bold" : "text-gray-400"}>
                                  {ci.is_checked ? "☑" : "☐"}
                                </span>
                                <span>{ci.quantity} {ci.unit} {ci.item}</span>
                                {ci.notes && <span className="text-gray-400 italic">({ci.notes})</span>}
                              </div>
                            ))}
                          </div>
                        )}
                        {parseFloat(singleOrder.total_price) === 0 && (
                          <p className="text-[10px] text-purple-700 dark:text-purple-300 italic">
                            * Total tagihan akan muncul setelah toko/kurir membelanjakan dan menginput nota belanja riil.
                          </p>
                        )}
                      </div>
                    ) : (
                      singleOrder.items?.map(item => (
                        <div key={item.id} className="flex justify-between items-start text-xs py-0.5 gap-2">
                          <div className="min-w-0 flex items-start gap-1.5">
                            <span className="text-green-700 dark:text-green-400 font-bold font-mono text-[11px] shrink-0">
                              {item.quantity}x
                            </span>
                            <div className="min-w-0">
                              <span className="text-gray-800 dark:text-gray-200 font-medium truncate block">
                                {item.product?.name}
                              </span>
                              {item.notes && (
                                <span className="text-[10px] text-gray-400 dark:text-gray-500 block truncate">
                                  Catatan: {cleanItemNotes(item.notes)}
                                </span>
                              )}
                            </div>
                          </div>
                          <span className="font-mono text-gray-700 dark:text-gray-300 font-semibold shrink-0 text-right text-xs">
                            Rp {Math.round(parseFloat(item.subtotal)).toLocaleString('id-ID')}
                          </span>
                        </div>
                      ))
                    )}
                  </div>

                  {/* Pesan & Doa Wali untuk Santri (Tercetak di Struk & Dapat Diedit) */}
                  {(() => {
                    const allNotes = Array.from(new Set(
                      (group.orders || [singleOrder])
                        .map(o => o.order_notes)
                        .filter(Boolean)
                    ));
                    const currentNote = allNotes.join(' • ');
                    const canEditOrderNotes = ['pending', 'processing'].includes(group.overallStatus);

                    if (allNotes.length === 0) {
                      if (!canEditOrderNotes) return null;
                      return (
                        <button
                          type="button"
                          onClick={() => handleOpenEditPesan(group, singleOrder, '')}
                          className="w-full py-1 px-2 border border-dashed border-emerald-400 dark:border-emerald-700/80 bg-emerald-50/50 hover:bg-emerald-100/60 dark:bg-emerald-950/20 dark:hover:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 rounded-none text-[10.5px] font-semibold flex items-center justify-between gap-1 my-0.5 transition-all cursor-pointer shadow-2xs"
                          title="Tulis pesan atau kata semangat untuk santri"
                        >
                          <span className="flex items-center gap-1.5 text-[10.5px]">
                            <span>💌</span>
                            <span>+ Tambah Pesan / Doa untuk Santri (Tercetak di Struk)</span>
                          </span>
                          <span className="text-[9.5px] font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-0.5 underline">
                            <Edit3 className="w-2.5 h-2.5" />
                            <span>Tulis</span>
                          </span>
                        </button>
                      );
                    }

                    return (
                      <div className="p-2 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800 rounded-none text-xs text-emerald-950 dark:text-emerald-100 my-1">
                        <div className="flex items-center justify-between gap-1 border-b border-emerald-200 dark:border-emerald-800/60 pb-1 mb-1">
                          <div className="text-[10px] font-black uppercase tracking-wider text-emerald-800 dark:text-emerald-300 flex items-center gap-1 truncate">
                            <span>💌</span>
                            <span className="truncate">Pesan Anda untuk Santri (Tercetak di Struk):</span>
                          </div>
                          {canEditOrderNotes && (
                            <button
                              type="button"
                              onClick={() => handleOpenEditPesan(group, singleOrder, currentNote)}
                              className="shrink-0 text-[9.5px] font-bold text-emerald-800 dark:text-emerald-300 hover:text-emerald-950 dark:hover:text-white flex items-center gap-1 px-1.5 py-0.5 bg-white dark:bg-emerald-900/60 border border-emerald-300 dark:border-emerald-700 rounded-none cursor-pointer hover:bg-emerald-100 transition-colors shadow-2xs"
                              title="Ubah pesan untuk santri"
                            >
                              <Edit3 className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400" />
                              <span>Ubah Pesan</span>
                            </button>
                          )}
                        </div>
                        <p className="italic font-semibold text-[11px] leading-snug break-words">
                          "{currentNote}"
                        </p>
                      </div>
                    );
                  })()}

                  {/* DEDICATED COMPACT DOCUMENTATION & PROOF TILES (Gojek Style) */}
                  {((group.proof_of_purchase && group.proof_of_purchase.length > 0) || 
                    (group.overallStatus === 'completed' && group.proof_of_delivery && group.proof_of_delivery.length > 0) ||
                    group.proof_of_payment || 
                    (group.overallStatus !== 'cancelled' && group.payment_status === 'unpaid')) && (
                    <div className="pt-2 border-t border-gray-100 dark:border-gray-800 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-bold text-gray-700 dark:text-gray-300 flex items-center gap-1.5">
                          <Receipt className="w-3.5 h-3.5 text-green-600" />
                          Bukti & Dokumentasi
                        </span>
                        <span className="text-[10px] text-gray-400">Klik untuk perbesar</span>
                      </div>

                      {/* Compact Tiles Grid */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {/* 1. Struk Toko (Kurir) */}
                        {group.proof_of_purchase && group.proof_of_purchase.length > 0 && (() => {
                          const proofs = group.proof_of_purchase;
                          const firstProofUrl = getStorageUrl(proofs[0]);
                          const count = proofs.length;
                          const fullUrls = proofs.map(p => getStorageUrl(p));

                          return (
                            <div 
                              onClick={() => setSelectedProofs(fullUrls)}
                              className="group flex items-center justify-between gap-2 p-1.5 bg-gray-50 hover:bg-gray-100 dark:bg-gray-800/60 dark:hover:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-none cursor-pointer transition-all active:scale-[0.99]"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <div className="w-9 h-9 bg-purple-100 dark:bg-purple-900/40 border border-purple-200 dark:border-purple-800 shrink-0 overflow-hidden flex items-center justify-center">
                                  <img 
                                    src={firstProofUrl} 
                                    alt="Struk Toko" 
                                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                                    onError={(e) => {
                                      e.target.style.display = 'none';
                                      if (e.target.nextSibling) e.target.nextSibling.style.display = 'flex';
                                    }}
                                  />
                                  <div className="hidden inset-0 items-center justify-center text-purple-600">
                                    <Receipt className="w-4 h-4" />
                                  </div>
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1">
                                    <span className="text-xs font-bold text-gray-800 dark:text-gray-200 truncate">Struk Toko</span>
                                    <span className="text-[9px] px-1 py-0.2 bg-purple-100 text-purple-700 dark:bg-purple-900/60 dark:text-purple-300 font-mono font-bold">{count} Foto</span>
                                  </div>
                                  <span className="text-[10px] text-gray-400 block truncate">Nota kasir kurir</span>
                                </div>
                              </div>
                              <span className="text-[11px] font-bold text-purple-600 dark:text-purple-400 shrink-0 flex items-center gap-0.5">
                                Lihat <Eye className="w-3 h-3" />
                              </span>
                            </div>
                          );
                        })()}

                        {/* 2. Foto Paket Sampai ke Santri */}
                        {group.overallStatus === 'completed' && group.proof_of_delivery && group.proof_of_delivery.length > 0 && (() => {
                          const proofs = group.proof_of_delivery;
                          const firstProofUrl = getStorageUrl(proofs[0]);
                          const count = proofs.length;
                          const fullUrls = proofs.map(p => getStorageUrl(p));

                          return (
                            <div 
                              onClick={() => setSelectedProofs(fullUrls)}
                              className="group flex items-center justify-between gap-2 p-1.5 bg-gray-50 hover:bg-gray-100 dark:bg-gray-800/60 dark:hover:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-none cursor-pointer transition-all active:scale-[0.99]"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <div className="w-9 h-9 bg-blue-100 dark:bg-blue-900/40 border border-blue-200 dark:border-blue-800 shrink-0 overflow-hidden flex items-center justify-center">
                                  <img 
                                    src={firstProofUrl} 
                                    alt="Foto Paket" 
                                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                                    onError={(e) => {
                                      e.target.style.display = 'none';
                                      if (e.target.nextSibling) e.target.nextSibling.style.display = 'flex';
                                    }}
                                  />
                                  <div className="hidden inset-0 items-center justify-center text-blue-600">
                                    <Camera className="w-4 h-4" />
                                  </div>
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1">
                                    <span className="text-xs font-bold text-gray-800 dark:text-gray-200 truncate">Paket Santri</span>
                                    <span className="text-[9px] px-1 py-0.2 bg-blue-100 text-blue-700 dark:bg-blue-900/60 dark:text-blue-300 font-mono font-bold">{count} Foto</span>
                                  </div>
                                  <span className="text-[10px] text-gray-400 block truncate">Bukti serah terima</span>
                                </div>
                              </div>
                              <span className="text-[11px] font-bold text-blue-600 dark:text-blue-400 shrink-0 flex items-center gap-0.5">
                                Lihat <Eye className="w-3 h-3" />
                              </span>
                            </div>
                          );
                        })()}

                        {/* 3. Bukti Transfer Anda */}
                        {group.proof_of_payment && (() => {
                          const proofs = Array.isArray(group.proof_of_payment) ? group.proof_of_payment : [group.proof_of_payment];
                          const firstProofUrl = getStorageUrl(proofs[0]);
                          const count = proofs.length;
                          const fullUrls = proofs.map(p => getStorageUrl(p));
                          const isPaid = group.payment_status === 'paid';
                          const isWaiting = group.payment_status === 'waiting_confirmation';

                          return (
                            <div 
                              onClick={() => setSelectedProofs(fullUrls)}
                              className="group flex items-center justify-between gap-2 p-1.5 bg-gray-50 hover:bg-gray-100 dark:bg-gray-800/60 dark:hover:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-none cursor-pointer transition-all active:scale-[0.99]"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <div className="w-9 h-9 bg-emerald-100 dark:bg-emerald-900/40 border border-emerald-200 dark:border-emerald-800 shrink-0 overflow-hidden flex items-center justify-center">
                                  <img 
                                    src={firstProofUrl} 
                                    alt="Bukti Transfer" 
                                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                                    onError={(e) => {
                                      e.target.style.display = 'none';
                                      if (e.target.nextSibling) e.target.nextSibling.style.display = 'flex';
                                    }}
                                  />
                                  <div className="hidden inset-0 items-center justify-center text-emerald-600">
                                    <ImageIcon className="w-4 h-4" />
                                  </div>
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1">
                                    <span className="text-xs font-bold text-gray-800 dark:text-gray-200 truncate">Bukti Transfer</span>
                                    <span className={`text-[9px] px-1 py-0.2 font-mono font-bold ${
                                      isPaid 
                                        ? 'bg-green-100 text-green-700 dark:bg-green-900/60 dark:text-green-300' 
                                        : isWaiting 
                                        ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/60 dark:text-amber-300 animate-pulse' 
                                        : 'bg-gray-100 text-gray-600'
                                    }`}>
                                      {isPaid ? 'Lunas' : isWaiting ? 'Menunggu' : `${count} Foto`}
                                    </span>
                                  </div>
                                  <span className="text-[10px] text-gray-400 block truncate">
                                    {isPaid ? 'Divalidasi kasir' : isWaiting ? 'Menunggu kasir' : 'Transfer bank'}
                                  </span>
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <span className="text-[11px] font-bold text-green-600 dark:text-green-400 flex items-center gap-0.5">
                                  Lihat <Eye className="w-3 h-3" />
                                </span>
                                {group.overallStatus !== 'cancelled' && group.payment_status !== 'paid' && (
                                  (() => {
                                    const closedCanteens = getClosedCanteensInfo(group.orders) || [];
                                    const isAllOpen = closedCanteens.length === 0;
                                    return (
                                      <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            if (!isAllOpen) {
                                              toast.error(`Toko sedang tutup. Silakan upload bukti pembayaran besok saat toko buka (${closedCanteens.map(c => `${c.name}: ${c.hours}`).join(', ')})`);
                                              return;
                                            }
                                            setActiveOrderForPaymentProof({
                                              id: singleOrder.id,
                                              checkoutId: group.checkoutId,
                                              total_price: group.grandTotal,
                                              displayId: group.checkoutId || `#${singleOrder.id}`,
                                              canteenCount: group.orders.length
                                            });
                                            setShowPaymentProofModal(true);
                                          }}
                                          className={`px-1.5 py-0.5 rounded-none text-[10px] font-bold transition-colors cursor-pointer ${
                                            isAllOpen 
                                              ? 'bg-green-600 text-white hover:bg-green-700' 
                                              : 'bg-gray-300 dark:bg-gray-700 text-gray-500 cursor-not-allowed'
                                          }`}
                                          title={isAllOpen ? "Tambah / upload bukti transfer lagi" : "Toko tutup (upload besok)"}
                                        >
                                          + Upload
                                        </button>
                                        {isAllOpen && (
                                          <button
                                            type="button"
                                            disabled={deletePaymentProofMutation.isPending}
                                            onClick={() => {
                                              if (window.confirm('Hapus bukti transfer yang sudah diunggah agar bisa upload ulang?')) {
                                                deletePaymentProofMutation.mutate({
                                                  orderId: singleOrder.id,
                                                  clearAll: true,
                                                });
                                              }
                                            }}
                                            className="px-1.5 py-0.5 rounded-none text-[10px] font-bold bg-red-50 hover:bg-red-100 text-red-700 dark:bg-red-950/60 dark:hover:bg-red-900/60 dark:text-red-300 border border-red-300 dark:border-red-800 flex items-center gap-0.5 transition-colors cursor-pointer disabled:opacity-50"
                                            title="Hapus bukti salah & upload ulang"
                                          >
                                            <Trash2 className="w-2.5 h-2.5" />
                                            <span>Hapus</span>
                                          </button>
                                        )}
                                      </div>
                                    );
                                  })()
                                )}
                              </div>
                            </div>
                          );
                        })()}
                      </div>

                      {/* 4. Compact Upload Bar (Jika belum bayar dan belum upload bukti) */}
                      {group.overallStatus !== 'cancelled' && group.payment_status === 'unpaid' && !group.proof_of_payment && (
                        (() => {
                          const closedCanteens = getClosedCanteensInfo(group.orders) || [];
                          const isAllOpen = closedCanteens.length === 0;
                          const isCustomWaitingPrice = group.orders.some(o => o.is_custom && parseFloat(o.total_price) === 0);

                          if (isCustomWaitingPrice) {
                            return (
                              <div className="p-2.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/80 rounded-none text-left space-y-1">
                                <div className="flex items-center gap-1.5 text-amber-800 dark:text-amber-300 font-bold text-xs">
                                  <Clock className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                                  <span>Menunggu Penentuan Harga Toko</span>
                                </div>
                                <p className="text-[11px] text-amber-800 dark:text-amber-300 leading-snug">
                                  Pesanan khusus Anda telah dicatat. Tombol pembayaran transfer QRIS akan aktif secara otomatis setelah toko menentukan harga total belanja Anda.
                                </p>
                              </div>
                            );
                          }

                          return (
                            <div className="space-y-1.5 pt-1">
                              {isAllOpen ? (() => {
                                const inlineFiles = inlineProofFilesByGroup[group.key] || [];
                                return (
                                  <div className="space-y-1.5">
                                    <div className="border border-green-500/70 dark:border-green-700 bg-green-50/40 dark:bg-green-950/20 p-2 rounded-none space-y-1.5">
                                      <input
                                        id={`inline-file-${group.key}`}
                                        type="file"
                                        accept="image/*,image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,.jpg,.jpeg,.png,.webp,.pdf"
                                        multiple
                                        disabled={isCompressing}
                                        onChange={(e) => {
                                          handleInlineFileSelection(group.key, e.target.files);
                                          e.target.value = '';
                                        }}
                                        className="hidden"
                                      />
                                      <input
                                        id={`inline-camera-${group.key}`}
                                        type="file"
                                        accept="image/*"
                                        capture="environment"
                                        disabled={isCompressing}
                                        onChange={(e) => {
                                          handleInlineFileSelection(group.key, e.target.files);
                                          e.target.value = '';
                                        }}
                                        className="hidden"
                                      />

                                      {/* Baris Utama Kompak: Kiri QRIS, Kanan Nominal + Kamera/Galeri */}
                                      <div className="flex items-stretch gap-2">
                                        {/* Kiri: QRIS Mini Klik untuk Fullscreen */}
                                        <div
                                          onClick={() => setShowQrisPreviewModal(true)}
                                          className="shrink-0 border border-dashed border-green-500 dark:border-green-600 p-1 rounded-none bg-white cursor-pointer group flex flex-col items-center justify-center"
                                          title="Klik untuk memperbesar QRIS"
                                        >
                                          <img
                                            src="/QRISkantinalhidayah.jpeg"
                                            alt="QRIS Pembayaran"
                                            className="w-20 h-20 sm:w-24 sm:h-24 object-contain group-hover:scale-105 transition-transform rounded-none"
                                          />
                                          <span className="text-[9px] font-bold text-green-700 leading-tight mt-0.5">
                                            🔍 Perbesar
                                          </span>
                                        </div>

                                        {/* Kanan: Nominal + Salin + Upload Kamera/Galeri */}
                                        <div className="flex-1 min-w-0 flex flex-col justify-between gap-1.5">
                                          <div className="flex items-center justify-between gap-1 flex-wrap">
                                            <div className="min-w-0">
                                              <p className="text-[10px] text-gray-500 dark:text-gray-400 leading-none">
                                                Scan QRIS sebesar:
                                              </p>
                                              <p className="text-base sm:text-lg font-black text-green-600 dark:text-green-400 font-mono leading-tight">
                                                Rp {Math.round(group.grandTotal).toLocaleString('id-ID')}
                                              </p>
                                            </div>
                                            <button
                                              type="button"
                                              onClick={() => {
                                                navigator.clipboard?.writeText(String(Math.round(group.grandTotal)));
                                                toast.success('Nominal Rp ' + Math.round(group.grandTotal).toLocaleString('id-ID') + ' disalin!');
                                              }}
                                              className="px-1.5 py-1 text-[10px] bg-green-50 hover:bg-green-100 text-green-700 dark:bg-green-950/80 dark:text-green-300 border border-green-300 dark:border-green-800 rounded-none cursor-pointer flex items-center gap-1 font-bold active:scale-95 shrink-0"
                                              title="Salin Nominal Tagihan"
                                            >
                                              <Copy className="w-2.5 h-2.5" />
                                              <span>Salin</span>
                                            </button>
                                          </div>

                                          <div className="space-y-1">
                                            <div className="flex items-center justify-between gap-1">
                                              <span className="text-[10.5px] font-bold text-gray-800 dark:text-gray-200">
                                                Upload Bukti Transfer <span className="text-red-500">*</span>
                                              </span>
                                              <span className="text-[9px] text-emerald-600 dark:text-emerald-400">
                                                JPG/PNG/PDF
                                              </span>
                                            </div>

                                            <div className="grid grid-cols-2 gap-1.5">
                                              <button
                                                type="button"
                                                disabled={isCompressing || uploadPaymentProofMutation.isPending}
                                                onClick={() => document.getElementById(`inline-camera-${group.key}`)?.click()}
                                                className="flex items-center justify-center gap-1.5 py-1.5 px-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-none font-bold text-[10.5px] active:scale-98 transition-all cursor-pointer disabled:opacity-50"
                                              >
                                                <Camera className="w-3.5 h-3.5 shrink-0" />
                                                <span>Kamera</span>
                                              </button>

                                              <button
                                                type="button"
                                                disabled={isCompressing || uploadPaymentProofMutation.isPending}
                                                onClick={() => document.getElementById(`inline-file-${group.key}`)?.click()}
                                                className="flex items-center justify-center gap-1.5 py-1.5 px-2 bg-white hover:bg-green-50 dark:bg-gray-900 dark:hover:bg-green-950/40 text-green-700 dark:text-green-300 border border-green-500 dark:border-green-700 rounded-none font-bold text-[10.5px] active:scale-98 transition-all cursor-pointer disabled:opacity-50"
                                              >
                                                <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                                                <span>Galeri / File</span>
                                              </button>
                                            </div>
                                          </div>
                                        </div>
                                      </div>

                                      {/* Preview & Tombol Submit (muncul hanya jika berkas sudah dipilih) */}
                                      <div>

                                        {inlineFiles.length > 0 && (
                                          <div className="space-y-2 pt-1">
                                            <p className="text-[11px] font-bold text-gray-700 dark:text-gray-300">
                                              Berkas Dipilih ({inlineFiles.length}):
                                            </p>
                                            <div className="grid grid-cols-2 gap-2">
                                              {inlineFiles.map((file, idx) => {
                                                const isImg = isImageFile(file);
                                                const isPdf = isPdfFile(file);
                                                const isHeif = isHeifFile(file);
                                                return (
                                                  <div key={idx} className="relative rounded-none overflow-hidden border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 p-1.5 flex flex-col justify-between">
                                                    {isImg ? (
                                                      <div className="aspect-video w-full rounded-none overflow-hidden bg-black/5 mb-1">
                                                        <FilePreviewThumb file={file} alt={`Preview ${idx + 1}`} />
                                                      </div>
                                                    ) : (
                                                      <div className="aspect-video w-full rounded-none bg-green-50 dark:bg-green-950/40 border border-green-200 dark:border-green-800/40 flex flex-col items-center justify-center text-green-600 dark:text-green-400 mb-1">
                                                        <FileText className="w-5 h-5" />
                                                        <span className="text-[9.5px] font-mono font-bold mt-0.5 uppercase">
                                                          {isPdf ? 'PDF' : isHeif ? 'HEIF' : file.name.split('.').pop() || 'FILE'}
                                                        </span>
                                                      </div>
                                                    )}
                                                    <div className="pr-5">
                                                      <p className="text-[10.5px] font-semibold text-gray-800 dark:text-gray-200 truncate" title={file.name}>
                                                        {file.name}
                                                      </p>
                                                      <p className="text-[9.5px] text-gray-400">
                                                        {formatFileSize(file.size)}
                                                      </p>
                                                    </div>
                                                    <button
                                                      type="button"
                                                      onClick={() => setInlineProofFilesByGroup((prev) => ({
                                                        ...prev,
                                                        [group.key]: (prev[group.key] || []).filter((_, i) => i !== idx),
                                                      }))}
                                                      className="absolute top-1.5 right-1.5 bg-red-600 hover:bg-red-700 text-white p-1 rounded-none shadow-xs z-10 cursor-pointer"
                                                      title="Hapus berkas ini"
                                                    >
                                                      <Trash2 className="w-3 h-3" />
                                                    </button>
                                                  </div>
                                                );
                                              })}
                                            </div>
                                            <button
                                              type="button"
                                              disabled={uploadPaymentProofMutation.isPending || isCompressing}
                                              onClick={() => {
                                                const formData = new FormData();
                                                inlineFiles.forEach((file) => {
                                                  formData.append('proof_of_payment[]', file);
                                                });
                                                uploadPaymentProofMutation.mutate({
                                                  id: singleOrder.id,
                                                  checkoutId: group.checkoutId,
                                                  formData,
                                                });
                                              }}
                                              className="w-full py-2.5 bg-green-600 hover:bg-green-700 text-white rounded-none font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
                                            >
                                              {uploadPaymentProofMutation.isPending ? (
                                                <>
                                                  <span className="animate-spin rounded-full h-3.5 w-3.5 border-2 border-white border-t-transparent inline-block"></span>
                                                  <span>Mengunggah ({inlineFiles.length} berkas)...</span>
                                                </>
                                              ) : (
                                                <>
                                                  <span>Unggah ({inlineFiles.length}) Bukti Pembayaran</span>
                                                  <CheckCircle className="w-3.5 h-3.5" />
                                                </>
                                              )}
                                            </button>
                                          </div>
                                        )}
                                      </div>
                                    </div>

                                    {walletBalance >= group.grandTotal && (
                                      <button
                                        type="button"
                                        disabled={payWithWalletMutation.isPending}
                                        onClick={() => payWithWalletMutation.mutate({ checkoutId: group.checkoutId, orderId: singleOrder.id })}
                                        className="w-full flex items-center justify-between py-2 px-2.5 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:hover:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-400 dark:border-emerald-700 rounded-none font-bold text-xs cursor-pointer disabled:opacity-50"
                                      >
                                        <div className="flex items-center gap-1.5">
                                          <Wallet className="w-3.5 h-3.5 text-emerald-600" />
                                          <span>{payWithWalletMutation.isPending ? 'Memproses...' : 'Bayar Instan Pakai Higo Wallet'}</span>
                                        </div>
                                        <span className="font-mono text-[10px]">
                                          Saldo: Rp {Math.round(walletBalance).toLocaleString('id-ID')}
                                        </span>
                                      </button>
                                    )}
                                  </div>
                                );
                              })() : (
                                <div className="p-2.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/80 rounded-none text-left space-y-1.5">
                                  <div className="flex items-center gap-1.5 text-amber-800 dark:text-amber-300 font-bold text-xs">
                                    <Clock className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                                    <span>Toko Sedang Tutup / Libur</span>
                                  </div>
                                  <p className="text-[11px] text-amber-800 dark:text-amber-300 leading-snug">
                                    {closedCanteens.some(c => c.isClosedToday || c.isForceClosed)
                                      ? 'Terdapat toko yang sedang libur/tutup hari ini dalam pesanan ini. Pembayaran tidak dapat dilanjutkan. Silakan lakukan Checkout Baru untuk memesan dari toko yang buka saja.'
                                      : 'Upload bukti pembayaran ditutup saat malam / di luar jam operasional toko buka. Silakan upload besok saat toko sudah buka kembali:'}
                                  </p>
                                  <div className="bg-white/90 dark:bg-black/40 p-1.5 border border-amber-200 dark:border-amber-900/60 rounded-none space-y-1 text-[10px] font-mono text-amber-900 dark:text-amber-200">
                                    {closedCanteens.map((c, i) => (
                                      <div key={i} className="flex justify-between items-center">
                                        <span className="font-semibold truncate mr-2">• {c.name}</span>
                                        <span className="shrink-0 font-bold">{c.reason || c.hours}</span>
                                      </div>
                                    ))}
                                  </div>
                                  <div className="space-y-1 pt-0.5">
                                    <button
                                      type="button"
                                      disabled
                                      className="w-full py-1.5 bg-gray-200 dark:bg-gray-800 text-gray-500 dark:text-gray-400 rounded-none text-xs font-bold cursor-not-allowed text-center"
                                    >
                                      Upload Ditutup ({closedCanteens.some(c => c.isClosedToday) ? 'Ada Toko Libur' : 'Buka Besok'})
                                    </button>
                                    <Link
                                      to="/dashboard/kantin"
                                      className="w-full flex items-center justify-center gap-1.5 py-1.5 bg-green-600 hover:bg-green-700 text-white rounded-none text-xs font-bold transition-all shadow-2xs text-center"
                                    >
                                      <ShoppingBag className="w-3.5 h-3.5" />
                                      <span>Checkout Baru (Pesan Toko Buka) ➔</span>
                                    </Link>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })()
                      )}
                    </div>
                  )}

                  {/* 5. Status Dibatalkan Notice & CTA Checkout Baru */}
                  {group.overallStatus === 'cancelled' && (
                    <div className="p-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-none text-left space-y-1.5">
                      <div className="flex items-center gap-1.5 text-red-700 dark:text-red-400 font-bold text-xs">
                        <XCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>Pesanan Telah Dibatalkan</span>
                      </div>
                      <p className="text-[11px] text-red-600 dark:text-red-300 leading-snug">
                        Pesanan ini sudah dibatalkan dan tidak dapat dilanjutkan pembayarannya. Silakan buat <strong>Checkout Baru</strong> untuk memesan ulang produk yang tersedia.
                      </p>
                      <Link
                        to="/dashboard/kantin"
                        className="w-full flex items-center justify-center gap-1.5 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-none text-xs font-bold transition-all shadow-2xs"
                      >
                        <ShoppingBag className="w-3.5 h-3.5" />
                        <span>Pesan Ulang (Checkout Baru) ➔</span>
                      </Link>
                    </div>
                  )}

                  {/* Rincian Biaya & Total (Compact) */}
                  <div className="pt-1.5 border-t border-gray-100 dark:border-gray-800 space-y-1">
                    <button 
                      onClick={() => toggleOrderDetails(cardKey)}
                      className="w-full flex items-center justify-between text-[10.5px] text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 transition-colors"
                    >
                      <span className="font-semibold">Rincian Biaya</span>
                      <span className="text-[10px] font-mono font-bold text-gray-600 dark:text-gray-300">
                        {isExpanded ? 'Tutup ⌃' : 'Detail ⌄'}
                      </span>
                    </button>

                    {isExpanded && (
                      <div className="space-y-1 text-xs text-gray-600 dark:text-gray-400 bg-gray-50 dark:bg-gray-800/50 p-2 rounded-none border border-gray-200 dark:border-gray-700/80">
                        <div className="flex justify-between">
                          <span>Subtotal Produk {isMulti ? `(${group.orders.length} Toko)` : ''}</span>
                          <span className="font-semibold font-mono text-gray-900 dark:text-white">
                            Rp {Math.round(group.totalProductSubtotal).toLocaleString('id-ID')}
                          </span>
                        </div>
                        {(group.totalDeliveryFee + group.totalAdminFee) > 0 && (
                          <div className="flex justify-between">
                            <span>Ongkos Kirim & Biaya Layanan {isMulti ? `(${group.orders.length} Toko)` : ''}</span>
                            <span className="font-semibold font-mono text-gray-900 dark:text-white">
                              Rp {Math.round(group.totalDeliveryFee + group.totalAdminFee).toLocaleString('id-ID')}
                            </span>
                          </div>
                        )}

                        {isMulti && (
                          <div className="pt-1 mt-1 border-t border-gray-200 dark:border-gray-700 space-y-0.5 text-[11px]">
                            <span className="font-bold text-gray-700 dark:text-gray-300 block">Rincian Per Toko:</span>
                            {group.orders.map(o => (
                              <div key={o.id} className="flex justify-between text-gray-500 dark:text-gray-400">
                                <span>{o.canteen?.name || `Toko #${o.canteen_id}`}</span>
                                <span className="font-mono font-medium text-gray-800 dark:text-gray-200">
                                  Rp {Math.round(parseFloat(o.total_price)).toLocaleString('id-ID')}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Total Pembayaran */}
                    <div className="flex justify-between items-baseline pt-0.5">
                      <span className="text-xs text-gray-500 dark:text-gray-400 font-bold">
                        Total {isMulti ? `(${group.orders.length} Toko)` : 'Pesanan'}
                      </span>
                      <span className="font-black font-mono text-green-700 dark:text-green-400 text-sm sm:text-base">
                        Rp {Math.round(group.grandTotal).toLocaleString('id-ID')}
                      </span>
                    </div>

                    {/* Action Buttons: Struk, Chat Toko, Chat Kurir */}
                    <div className="flex flex-wrap gap-1 pt-1 border-t border-gray-100 dark:border-gray-800">
                      <button
                        type="button"
                        onClick={() => handleOpenReceipt(group)}
                        className="flex-1 min-w-[80px] flex items-center justify-center gap-1 py-1 px-2 bg-gray-50 hover:bg-gray-100 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 border border-gray-200 dark:border-gray-700 rounded-none text-[11px] font-bold transition-all active:scale-[0.98] cursor-pointer"
                        title="Lihat & Cetak Struk Digital"
                      >
                        <Receipt className="w-3 h-3 text-green-600 dark:text-green-400" /> 
                        <span>Struk</span>
                      </button>

                      {/* Chat Toko / Kantin (Deduplikasi cerdas berdasarkan nomor WA pemilik) */}
                      {(() => {
                        const canteenMap = new Map();
                        group.orders.forEach(order => {
                          const rawPhone = order.canteen?.whatsapp_number || order.canteen?.user?.phone || '';
                          const cleanPhone = rawPhone.replace(/\D/g, '');
                          const merchantKey = cleanPhone || (order.canteen?.user_id ? `user_${order.canteen.user_id}` : `canteen_${order.canteen_id || order.id}`);

                          if (!canteenMap.has(merchantKey)) {
                            canteenMap.set(merchantKey, {
                              phone: rawPhone,
                              canteenName: order.canteen?.name || 'Kantin',
                              orders: []
                            });
                          }
                          canteenMap.get(merchantKey).orders.push(order);
                        });

                        const uniqueCanteenChats = Array.from(canteenMap.values()).filter(g => Boolean(g.phone));
                        if (uniqueCanteenChats.length === 0) return null;

                        // Jika semua toko dalam pesanan dikelola oleh 1 kontak WA / 1 kantin yang sama
                        if (uniqueCanteenChats.length === 1) {
                          const chatGroup = uniqueCanteenChats[0];
                          const label = isMulti ? 'Chat Kantin' : 'Chat Toko';
                          return (
                            <a 
                              href={formatPhoneWA(chatGroup.phone) + `?text=${encodeURIComponent(buildGroupCanteenWAText(chatGroup.orders, chatGroup.canteenName, group.orders))}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex-1 min-w-[85px] flex items-center justify-center gap-1 py-1.5 px-2 bg-green-50 text-green-700 hover:bg-green-100 dark:bg-green-950/40 dark:text-green-300 dark:hover:bg-green-900/50 border border-green-200 dark:border-green-800 rounded-none text-xs font-bold transition-all active:scale-[0.98]"
                              title={`Chat WhatsApp ke ${chatGroup.canteenName}`}
                            >
                              <MessageCircle className="w-3.5 h-3.5 text-green-600 dark:text-green-400" /> 
                              <span>{label}</span>
                            </a>
                          );
                        }

                        // Jika pesanan berasal dari beberapa penjual dengan nomor WA berbeda
                        return uniqueCanteenChats.map((chatGroup, idx) => {
                          const cName = chatGroup.orders.length === 1 
                            ? (chatGroup.orders[0].canteen?.name || 'Toko') 
                            : chatGroup.canteenName;
                          return (
                            <a 
                              key={`chat-canteen-group-${idx}`}
                              href={formatPhoneWA(chatGroup.phone) + `?text=${encodeURIComponent(buildGroupCanteenWAText(chatGroup.orders, cName, group.orders))}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex-1 min-w-[95px] flex items-center justify-center gap-1 py-1.5 px-2 bg-green-50 text-green-700 hover:bg-green-100 dark:bg-green-950/40 dark:text-green-300 dark:hover:bg-green-900/50 border border-green-200 dark:border-green-800 rounded-none text-[11px] font-bold transition-all active:scale-[0.98] truncate"
                              title={`Chat WhatsApp ke ${cName}`}
                            >
                              <MessageCircle className="w-3.5 h-3.5 text-green-600 dark:text-green-400 shrink-0" /> 
                              <span className="truncate">Chat {cName}</span>
                            </a>
                          );
                        });
                      })()}
                      {(() => {
                        const courierOrder = group.orders.find(o => o.courier?.phone);
                        if (courierOrder && group.overallStatus !== 'cancelled') {
                          return (
                            <a 
                              href={formatPhoneWA(courierOrder.courier.phone) + `?text=${encodeURIComponent(buildCourierWAText(group))}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex-1 min-w-[85px] flex items-center justify-center gap-1 py-1.5 px-2 bg-blue-50 text-blue-700 hover:bg-blue-100 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-900/50 border border-blue-200 dark:border-blue-800 rounded-none text-xs font-bold transition-all active:scale-[0.98]"
                            >
                              <MessageCircle className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" /> 
                              <span>Chat Kurir</span>
                            </a>
                          );
                        }
                        return null;
                      })()}
                    </div>
                    
                    {/* Cancel Button (Selalu bisa dibatalkan selama status masih pending / belum diproses) */}
                    {allPending && (
                      <div className="pt-1">
                        <button 
                          onClick={() => handleCancelGroup(group.orders)}
                          disabled={cancelMutation.isPending}
                          className="w-full flex items-center justify-center gap-1 py-1.5 px-2 bg-red-50 text-red-700 hover:bg-red-100 dark:bg-red-950/40 dark:text-red-300 dark:hover:bg-red-900/50 border border-red-200 dark:border-red-800 rounded-none text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" /> 
                          {cancelMutation.isPending ? 'Membatalkan...' : `Batalkan Pesanan ${isMulti ? `(${group.orders.length} Toko)` : ''}`}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
    </div>

      {/* PRODUCT DETAIL FULL-SCREEN MODAL */}
      {selectedProduct && createPortal(
        <div className="fixed inset-0 z-[100] bg-white dark:bg-gray-950 flex flex-col animate-in slide-in-from-bottom-full duration-300">
          {/* Header & Image */}
          <div className="relative h-64 sm:h-80 bg-gray-100 dark:bg-gray-900 shrink-0">
            {selectedProduct.image ? (
              <img src={getStorageUrl(selectedProduct.image)} alt={selectedProduct.name} className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-gray-300 dark:text-gray-700">
                <Store className="w-20 h-20" />
              </div>
            )}
            
            {/* Back Button Overlay */}
            <button 
              onClick={() => setSelectedProduct(null)}
              className="absolute top-4 left-4 w-10 h-10 bg-black/40 backdrop-blur-md rounded-none flex items-center justify-center text-white z-10 hover:bg-black/50 active:scale-95 transition-all"
            >
              <ChevronLeft className="w-6 h-6" />
            </button>
          </div>
          
          {/* Content */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 pb-20">
            <div className="max-w-3xl mx-auto">
              <div className="flex justify-between items-start mb-2">
                <h2 className="text-2xl font-bold text-gray-900 dark:text-white pr-4">{selectedProduct.name}</h2>
                {selectedProduct.discount_price && (
                  <span className="px-2 py-1 bg-yellow-100 text-yellow-800 text-xs font-bold rounded">PROMO</span>
                )}
              </div>
              
              <div className="flex items-center gap-2 mb-4 text-sm text-gray-500">
                <span>{selectedProduct.category || 'Makanan'}</span>
                <span>•</span>
                <span>Disukai oleh banyak santri</span>
              </div>
              
              <div className="flex items-center mb-6">
                {selectedProduct.discount_price ? (
                  <div className="flex flex-col">
                    <span className="text-sm text-gray-400 line-through">Rp {parseFloat(selectedProduct.price).toLocaleString('id-ID')}</span>
                    <span className="text-2xl font-bold text-green-600 dark:text-green-400">
                      Rp {parseFloat(selectedProduct.discount_price).toLocaleString('id-ID')}
                    </span>
                  </div>
                ) : (
                  <span className="text-2xl font-bold text-gray-900 dark:text-white">
                    Rp {parseFloat(selectedProduct.price).toLocaleString('id-ID')}
                  </span>
                )}
              </div>
              
              <div className="pt-6 border-t border-gray-200 dark:border-gray-700">
                <h3 className="font-bold text-gray-900 dark:text-white mb-2">Deskripsi Produk</h3>
                <p className="text-gray-600 dark:text-gray-300 leading-relaxed whitespace-pre-wrap">
                  {selectedProduct.description || 'Tidak ada deskripsi detail untuk produk ini.'}
                </p>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* PROOF OF DELIVERY / PAYMENT FULL-SCREEN MODAL */}
      {selectedProofs.length > 0 && createPortal(
        <div 
          className="fixed inset-0 z-[120] bg-black/90 backdrop-blur-xs flex flex-col animate-in fade-in duration-200"
          onClick={() => setSelectedProofs([])}
        >
          {/* Header */}
          <div 
            className="flex justify-between items-center px-4 py-3 bg-black/80 border-b border-white/10 shrink-0 sticky top-0 z-10"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="text-white font-bold text-sm flex items-center gap-2">
              <FileText className="w-4 h-4 text-green-400" />
              {selectedProofs.length} Berkas Bukti
            </span>
            <button 
              type="button"
              onClick={() => setSelectedProofs([])}
              className="px-3 py-1.5 bg-red-600 hover:bg-red-700 active:scale-95 rounded-none flex items-center gap-1.5 text-white transition-all text-xs font-bold shadow-xs cursor-pointer"
              title="Tutup Bukti (Esc)"
            >
              <X className="w-4 h-4" />
              <span>Tutup</span>
            </button>
          </div>
          
          {/* Images & Documents */}
          <div 
            className="flex-1 overflow-y-auto flex flex-col items-center gap-4 p-4 pb-16"
            onClick={(e) => e.stopPropagation()}
          >
            {selectedProofs.map((proof, idx) => {
              const displayUrl = getStorageUrl(proof);
              const fileType = getFileType(displayUrl);
              const fileName = getFileNameFromPath(proof);

              if (fileType === 'pdf') {
                return (
                  <div key={idx} className="w-full max-w-2xl bg-gray-900 border border-gray-800 rounded-none p-4 flex flex-col items-center gap-3 shadow-xl">
                    <div className="w-full flex items-center justify-between text-xs text-gray-400 border-b border-gray-800 pb-2">
                      <span className="font-semibold text-white flex items-center gap-1.5">
                        <FileText className="w-4 h-4 text-red-400" /> Bukti {idx + 1}: {fileName}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 bg-red-900/40 text-red-300 rounded-none font-mono text-[10px]">PDF</span>
                        <button
                          type="button"
                          onClick={() => setSelectedProofs([])}
                          className="p-1 text-red-400 hover:text-white hover:bg-red-600/40 rounded-none transition-colors"
                          title="Tutup Bukti"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                    <iframe 
                      src={displayUrl} 
                      title={`Bukti PDF ${idx + 1}`} 
                      className="w-full h-[55vh] rounded-none bg-white border border-gray-700" 
                    />
                    <div className="w-full flex gap-2">
                      <button
                        type="button"
                        onClick={() => openFullResolutionMedia(displayUrl, 'Dokumen PDF Bukti Transfer')}
                        className="flex-1 py-2.5 px-4 bg-green-600 hover:bg-green-700 active:scale-98 text-white rounded-none text-xs font-bold flex items-center justify-center gap-2 transition-all shadow-md cursor-pointer border-0"
                      >
                        <ExternalLink className="w-4 h-4" /> Buka / Unduh Dokumen PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedProofs([])}
                        className="py-2.5 px-4 bg-gray-800 hover:bg-gray-700 text-gray-200 rounded-none text-xs font-bold transition-all"
                      >
                        Tutup
                      </button>
                    </div>
                  </div>
                );
              }

              if (fileType === 'image') {
                return (
                  <div key={idx} className="w-full max-w-xl bg-gray-900/60 border border-white/5 rounded-none p-2.5 flex flex-col items-center gap-2">
                    <div className="w-full flex items-center justify-between px-2 text-xs text-gray-400">
                      <span className="font-semibold text-white/90">Bukti {idx + 1}</span>
                      <div className="flex items-center gap-1.5">
                        <button 
                          type="button"
                          onClick={() => setFullscreenImage(displayUrl)}
                          className="px-2.5 py-1 bg-green-600/20 hover:bg-green-600/30 text-green-400 hover:text-green-300 rounded-none text-[11px] font-bold flex items-center gap-1 transition-all active:scale-95 border border-green-500/30"
                          title="Buka Pratinjau Layar Penuh"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Buka Gambar Penuh</span>
                        </button>
                        <button 
                          type="button"
                          onClick={() => openFullResolutionMedia(displayUrl, `Bukti ${idx + 1}`)} 
                          className="p-1 text-gray-400 hover:text-white rounded-none hover:bg-white/10 transition-colors cursor-pointer bg-transparent border-0"
                          title="Buka di Tab Baru (Resolusi Penuh)"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                        <button 
                          type="button"
                          onClick={() => setSelectedProofs([])}
                          className="p-1 text-red-400 hover:text-white hover:bg-red-600/40 rounded-none transition-colors ml-0.5"
                          title="Tutup Pratinjau"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                    <img 
                      src={displayUrl}
                      alt={`Bukti ${idx + 1}`}
                      onClick={() => setFullscreenImage(displayUrl)}
                      className="w-full rounded-none shadow-2xl object-contain bg-black/40 cursor-zoom-in hover:brightness-105 transition-all"
                      style={{ maxHeight: '75vh' }}
                      title="Klik gambar untuk memperbesar"
                      onError={(e) => {
                        e.target.onerror = null;
                        e.target.style.display = 'none';
                        e.target.nextSibling.style.display = 'flex';
                      }}
                    />
                    <div
                      style={{ display: 'none' }}
                      className="w-full h-48 rounded-none bg-gray-800 flex flex-col items-center justify-center text-gray-400 text-sm gap-2"
                    >
                      <ImageIcon className="w-10 h-10 opacity-40" />
                      <span>Gambar tidak dapat dimuat langsung</span>
                      <a href={proof} target="_blank" rel="noreferrer" className="text-green-400 text-xs underline break-all px-4 text-center">Buka Berkas ({fileName})</a>
                    </div>
                  </div>
                );
              }

              // HEIF / Document / Spreadsheet / Archive / Other File
              return (
                <div key={idx} className="w-full max-w-xl bg-gray-900 border border-gray-800 rounded-none p-5 flex flex-col items-center gap-4 text-center shadow-xl">
                  <div className="w-16 h-16 rounded-none bg-green-950/60 border border-green-800/50 flex items-center justify-center text-green-400">
                    <FileText className="w-8 h-8" />
                  </div>
                  <div>
                    <p className="text-white font-bold text-sm break-all">{fileName}</p>
                    <p className="text-gray-400 text-xs mt-1">Berkas Bukti Pembayaran #{idx + 1}</p>
                  </div>
                  <div className="w-full flex gap-2">
                    <a
                      href={proof}
                      target="_blank"
                      download
                      rel="noopener noreferrer"
                      className="flex-1 py-2.5 px-4 bg-green-600 hover:bg-green-700 active:scale-98 text-white rounded-none text-xs font-bold flex items-center justify-center gap-2 transition-all shadow-md"
                    >
                      <Download className="w-4 h-4" /> Unduh / Buka Berkas
                    </a>
                    <button
                      type="button"
                      onClick={() => setSelectedProofs([])}
                      className="py-2.5 px-4 bg-gray-800 hover:bg-gray-700 text-gray-200 rounded-none text-xs font-bold transition-all"
                    >
                      Tutup
                    </button>
                  </div>
                </div>
              );
            })}

            {/* Bottom Close Button */}
            <div className="w-full max-w-xl pt-2">
              <button
                type="button"
                onClick={() => setSelectedProofs([])}
                className="w-full py-2.5 bg-gray-800 hover:bg-gray-700 text-gray-200 rounded-none text-xs font-bold flex items-center justify-center gap-1.5 transition-colors border border-gray-700"
              >
                <X className="w-4 h-4 text-red-400" />
                <span>Tutup Pratinjau Bukti</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ULTRA FULLSCREEN IMAGE LIGHTBOX MODAL */}
      {fullscreenImage && createPortal(
        <div 
          className="fixed inset-0 z-[150] bg-black/95 backdrop-blur-md flex flex-col animate-in fade-in duration-200"
          onClick={() => setFullscreenImage(null)}
        >
          {/* Top Bar */}
          <div 
            className="flex items-center justify-between px-4 py-3 bg-black/80 border-b border-white/10 shrink-0 z-10"
            onClick={e => e.stopPropagation()}
          >
            <span className="text-white text-xs font-semibold flex items-center gap-1.5">
              <ImageIcon className="w-4 h-4 text-green-400" />
              Pratinjau Layar Penuh
            </span>
            <div className="flex items-center gap-2">
              <a 
                href={fullscreenImage} 
                target="_blank" 
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-none bg-white/10 hover:bg-white/20 text-white text-xs font-medium flex items-center gap-1.5 transition-all"
                title="Buka di Tab Baru"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Tab Baru</span>
              </a>
              <a 
                href={fullscreenImage} 
                download
                className="px-3 py-1.5 rounded-none bg-green-600 hover:bg-green-700 text-white text-xs font-bold flex items-center gap-1.5 transition-all shadow-sm"
                title="Unduh Gambar"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Unduh</span>
              </a>
              <button 
                onClick={() => setFullscreenImage(null)}
                className="w-9 h-9 rounded-none bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-all active:scale-90 ml-1"
                title="Tutup (Esc)"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Centered Large Image */}
          <div className="flex-1 flex items-center justify-center p-2 sm:p-4 overflow-auto">
            <img 
              src={fullscreenImage} 
              alt="Bukti Layar Penuh" 
              className="max-w-full max-h-[85vh] sm:max-h-[90vh] object-contain rounded-none shadow-2xl select-none"
              onClick={e => e.stopPropagation()}
            />
          </div>
          
          <div className="py-2.5 text-center text-gray-400 text-xs shrink-0 bg-black/40">
            Ketuk tombol ✕ atau area luar untuk menutup layar penuh
          </div>
        </div>,
        document.body
      )}

      {/* MODAL PRATINJAU QRIS RESMI (FULL SCREEN) */}
      {showQrisPreviewModal && typeof document !== 'undefined' && createPortal(
        <div 
          className="fixed inset-0 z-[120] bg-black/95 backdrop-blur-sm flex flex-col animate-in fade-in duration-150"
          onClick={() => setShowQrisPreviewModal(false)}
        >
          {/* Header Bar */}
          <div
            className="px-3.5 py-2.5 bg-green-700 text-white flex items-center justify-between border-b border-green-800 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 min-w-0">
              <QrCode className="w-4 h-4 text-green-200 shrink-0" />
              <div className="min-w-0">
                <h3 className="text-xs font-black uppercase tracking-wider truncate">
                  QRIS Kantin Al Hidayah
                </h3>
                <p className="text-[10px] text-green-100 truncate">
                  NMID: ID1024343163456 • PPTQ Al-Mannan
                </p>
              </div>
            </div>
            <button 
              type="button"
              onClick={() => setShowQrisPreviewModal(false)}
              className="w-8 h-8 flex items-center justify-center text-white/90 hover:text-white hover:bg-green-800 rounded-none transition-colors cursor-pointer shrink-0"
              title="Tutup (Esc)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Center Full-Screen QRIS Area */}
          <div
            className="flex-1 flex flex-col items-center justify-center p-2 sm:p-4 gap-2 overflow-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {activeOrderForPaymentProof && (
              <div className="w-full max-w-md py-1.5 px-3 bg-green-950/70 border border-green-700 flex items-center justify-between rounded-none shrink-0">
                <div className="text-left">
                  <span className="text-[9.5px] text-green-300 font-semibold uppercase block leading-none">
                    Total Tagihan
                  </span>
                  <span className="text-base font-black text-white font-mono">
                    Rp {parseFloat(activeOrderForPaymentProof.total_price).toLocaleString('id-ID')}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(String(activeOrderForPaymentProof.total_price));
                    toast.success('Nominal Rp ' + parseFloat(activeOrderForPaymentProof.total_price).toLocaleString('id-ID') + ' disalin!');
                  }}
                  className="px-2.5 py-1 bg-green-600 hover:bg-green-700 text-white text-[11px] font-bold rounded-none flex items-center gap-1 cursor-pointer active:scale-95 transition-all"
                >
                  <Copy className="w-3 h-3" />
                  <span>Salin</span>
                </button>
              </div>
            )}

            <div className="bg-white p-2 sm:p-3 rounded-none shadow-2xl flex items-center justify-center max-w-full">
              <img 
                src="/QRISkantinalhidayah.jpeg" 
                alt="QRIS Kantin Al Hidayah" 
                className="w-auto max-w-[92vw] max-h-[72vh] object-contain rounded-none select-none"
              />
            </div>

            <p className="text-[10.5px] text-gray-300 text-center max-w-md leading-snug px-2">
              Bisa di-scan dari <b>BCA, Mandiri, BRImo, BNI, DANA, GoPay, OVO, ShopeePay</b>, dan seluruh aplikasi m-banking/e-wallet lainnya.
              <span className="block text-[9.5px] text-amber-300/90 mt-1">
                💡 Jika tombol Simpan tidak otomatis mengunduh di HP/WhatsApp Anda, silakan <b>screenshot</b> layar ini.
              </span>
            </p>
          </div>

          {/* Bottom Bar: Hanya Tombol Simpan QRIS */}
          <div
            className="p-2.5 sm:p-3 bg-black/80 border-t border-gray-800 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            <a
              href="/QRISkantinalhidayah.jpeg"
              download="QRIS_Kantin_Al_Hidayah.jpeg"
              className="w-full max-w-md mx-auto py-3 px-4 bg-green-600 hover:bg-green-700 active:bg-green-800 text-white font-bold text-sm flex items-center justify-center gap-2 rounded-none shadow-md transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Simpan QRIS</span>
            </a>
          </div>
        </div>,
        document.body
      )}

      {/* UPLOAD PAYMENT PROOF MODAL */}
      {showPaymentProofModal && activeOrderForPaymentProof && createPortal(
        <div className="fixed inset-0 z-[100] bg-black/60 flex flex-col justify-end animate-in fade-in duration-200">
          <div className="bg-white dark:bg-gray-900 w-full rounded-none overflow-hidden flex flex-col max-h-[90vh] animate-in slide-in-from-bottom-8 duration-300">
            <div className="p-4 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center sticky top-0 bg-white dark:bg-gray-900 z-10">
              <div>
                <h3 className="font-bold text-gray-900 dark:text-white text-lg">Upload Bukti Transfer</h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  {activeOrderForPaymentProof.displayId || `Order #${activeOrderForPaymentProof.id}`}
                  {activeOrderForPaymentProof.canteenCount > 1 && ` • ${activeOrderForPaymentProof.canteenCount} Toko`}
                </p>
              </div>
              <button onClick={() => {setShowPaymentProofModal(false); setPaymentProofFiles([]);}} className="p-2 bg-gray-100 dark:bg-gray-800 rounded-none hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300">
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="p-6 overflow-y-auto">
              {activeOrderForPaymentProof?.orders && !activeOrderForPaymentProof.orders.every(o => isPaymentTime(o)) && (
                <div className="mb-4 p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-xs rounded-none">
                  <div className="flex items-center gap-1.5 font-bold mb-1 text-amber-800 dark:text-amber-300">
                    <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>Toko Sedang Tutup — Upload Ditangguhkan</span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-amber-800/90 dark:text-amber-300/90">
                    {getClosedCanteensInfo(activeOrderForPaymentProof.orders)?.map(c => c.toString()).join('; ')}
                    <br />
                    Silakan unggah bukti pembayaran besok saat toko sudah buka kembali sesuai jam operasional di atas.
                  </p>
                </div>
              )}

              <div className="mb-6 text-center">
                <p className="text-sm text-gray-600 dark:text-gray-300 mb-1">
                  Silakan scan QRIS di bawah ini untuk membayar sebesar
                </p>
                {activeOrderForPaymentProof.canteenCount > 1 && (
                  <p className="text-xs text-emerald-600 dark:text-emerald-400 font-semibold mb-2">
                    (1 kali transfer untuk seluruh {activeOrderForPaymentProof.canteenCount} toko)
                  </p>
                )}
                <div className="flex items-center justify-center gap-2 mb-3">
                  <p className="text-2xl font-black text-green-600 dark:text-green-400 font-mono">
                    Rp {parseFloat(activeOrderForPaymentProof.total_price).toLocaleString('id-ID')}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(String(activeOrderForPaymentProof.total_price));
                      toast.success('Nominal Rp ' + parseFloat(activeOrderForPaymentProof.total_price).toLocaleString('id-ID') + ' disalin!');
                    }}
                    className="p-1.5 text-xs bg-green-50 hover:bg-green-100 text-green-700 dark:bg-green-950/80 dark:text-green-300 border border-green-300 dark:border-green-800 rounded-none cursor-pointer flex items-center gap-1 transition-colors active:scale-95"
                    title="Salin Nominal Tagihan"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span className="text-[10px] font-bold">Salin</span>
                  </button>
                </div>
                <div 
                  onClick={() => setShowQrisPreviewModal(true)}
                  className="border-2 border-dashed border-green-500 dark:border-green-600 p-3 rounded-none inline-block bg-white shadow-sm hover:shadow-md cursor-pointer group transition-all"
                  title="Klik untuk memperbesar QRIS"
                >
                  <img src="/QRISkantinalhidayah.jpeg" alt="QRIS Pembayaran" className="w-52 h-52 object-contain group-hover:scale-105 transition-transform rounded-none" />
                  <p className="text-xs font-bold text-green-700 dark:text-green-500 mt-2 flex items-center justify-center gap-1">
                    🔍 Klik QRIS untuk Memperbesar
                  </p>
                </div>
              </div>
              <div className="space-y-4">
                <div>
                  <div className="flex items-center justify-between mb-2.5">
                    <label className="block text-sm font-bold text-gray-800 dark:text-gray-200">
                      Pilih Foto Bukti Transfer <span className="text-red-500">*</span>
                    </label>
                    <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                      Bebas Format (JPG, PNG, HEIC, PDF)
                    </span>
                  </div>

                  {/* Hidden Input Files with Dedicated Ref for 100% Mobile Reliability */}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,.jpg,.jpeg,.png,.webp,.pdf"
                    multiple
                    disabled={isCompressing}
                    onChange={(e) => {
                      handleFileSelection(e.target.files);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    disabled={isCompressing}
                    onChange={(e) => {
                      handleFileSelection(e.target.files);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />

                  {/* Tombol Sentuh Besar untuk Mobile & Desktop */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={isCompressing}
                      onClick={() => cameraInputRef.current?.click()}
                      className="flex flex-col items-center justify-center p-3.5 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/50 border-2 border-dashed border-emerald-400/60 dark:border-emerald-700/60 rounded-none text-emerald-800 dark:text-emerald-300 active:scale-98 transition-all gap-1.5 shadow-xs cursor-pointer"
                    >
                      <div className="w-10 h-10 rounded-none bg-emerald-600 text-white flex items-center justify-center shadow-xs">
                        <Camera className="w-5 h-5" />
                      </div>
                      <span className="text-xs font-bold">Buka Kamera</span>
                      <span className="text-[10px] text-emerald-600/90 dark:text-emerald-400">Foto Langsung</span>
                    </button>

                    <button
                      type="button"
                      disabled={isCompressing}
                      onClick={() => fileInputRef.current?.click()}
                      className="flex flex-col items-center justify-center p-3.5 bg-green-50 hover:bg-green-100 dark:bg-green-950/40 dark:hover:bg-green-900/50 border-2 border-dashed border-green-400/60 dark:border-green-700/60 rounded-none text-green-800 dark:text-green-300 active:scale-98 transition-all gap-1.5 shadow-xs cursor-pointer"
                    >
                      <div className="w-10 h-10 rounded-none bg-green-600 text-white flex items-center justify-center shadow-xs">
                        <ImageIcon className="w-5 h-5" />
                      </div>
                      <span className="text-xs font-bold">Pilih dari Galeri</span>
                      <span className="text-[10px] text-green-600/90 dark:text-green-400">Pilih Foto / Berkas</span>
                    </button>
                  </div>

                  <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-2 text-center">
                    ✨ Otomatis dikompresi agar hemat kuota & cepat terunggah.
                  </p>
                </div>

                {paymentProofFiles.length > 0 && (
                  <div>
                    <p className="text-xs font-bold text-gray-700 dark:text-gray-300 mb-2">
                      Berkas Dipilih ({paymentProofFiles.length}):
                    </p>
                    <div className="grid grid-cols-2 gap-2.5 max-h-64 overflow-y-auto pr-1">
                      {paymentProofFiles.map((file, idx) => {
                        const isImg = isImageFile(file);
                        const isPdf = isPdfFile(file);
                        const isHeif = isHeifFile(file);

                        return (
                          <div key={idx} className="relative rounded-none overflow-hidden border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 p-2 flex flex-col justify-between group">
                            {isImg ? (
                              <div className="aspect-video w-full rounded-none overflow-hidden bg-black/5 mb-1.5">
                                <FilePreviewThumb file={file} alt={`Preview ${idx + 1}`} />
                              </div>
                            ) : (
                              <div className="aspect-video w-full rounded-none bg-green-50 dark:bg-green-950/40 border border-green-200 dark:border-green-800/40 flex flex-col items-center justify-center text-green-600 dark:text-green-400 mb-1.5">
                                <FileText className="w-6 h-6" />
                                <span className="text-[10px] font-mono font-bold mt-0.5 uppercase">
                                  {isPdf ? 'PDF' : isHeif ? 'HEIF' : file.name.split('.').pop() || 'FILE'}
                                </span>
                              </div>
                            )}

                            <div className="pr-6">
                              <p className="text-xs font-semibold text-gray-800 dark:text-gray-200 truncate" title={file.name}>
                                {file.name}
                              </p>
                              <p className="text-[10px] text-gray-400 flex items-center gap-1">
                                <span>{formatFileSize(file.size)}</span>
                                {file.originalSize && file.originalSize > file.size && (
                                  <span className="text-green-600 dark:text-green-400 font-bold">
                                    (Hemat {Math.round((1 - file.size / file.originalSize) * 100)}%)
                                  </span>
                                )}
                              </p>
                            </div>

                            <button
                              type="button"
                              onClick={() => setPaymentProofFiles(prev => prev.filter((_, i) => i !== idx))}
                              className="absolute top-2 right-2 bg-red-600 hover:bg-red-700 text-white p-1 rounded-none shadow-md transition-transform active:scale-95 z-10"
                              title="Hapus berkas ini"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="p-4 border-t border-gray-200 dark:border-gray-700 flex gap-3 sticky bottom-0 bg-white dark:bg-gray-900">
              <button 
                onClick={() => {setShowPaymentProofModal(false); setPaymentProofFiles([]);}}
                className="flex-1 py-3 bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 rounded-none font-bold text-sm"
              >
                Batal
              </button>
              <button 
                type="button"
                disabled={
                  paymentProofFiles.length === 0 || 
                  uploadPaymentProofMutation.isPending || 
                  isCompressing || 
                  Boolean(activeOrderForPaymentProof?.orders && !activeOrderForPaymentProof.orders.every(o => isPaymentTime(o)))
                }
                onClick={() => {
                  if (activeOrderForPaymentProof?.orders && !activeOrderForPaymentProof.orders.every(o => isPaymentTime(o))) {
                    toast.error("Toko sedang tutup. Silakan upload bukti pembayaran besok saat toko buka.");
                    return;
                  }
                  const formData = new FormData();
                  paymentProofFiles.forEach((file) => {
                    formData.append('proof_of_payment[]', file);
                  });
                  uploadPaymentProofMutation.mutate({ 
                    id: activeOrderForPaymentProof.id, 
                    checkoutId: activeOrderForPaymentProof.checkoutId,
                    formData 
                  });
                }}
                className="flex-[2] py-3 bg-green-600 hover:bg-green-700 text-white rounded-none font-bold transition-colors disabled:opacity-50 flex items-center justify-center gap-2 shadow-sm text-sm"
              >
                {uploadPaymentProofMutation.isPending ? (
                  <span className="flex items-center gap-2">
                    <span className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent inline-block"></span>
                    <span>Mengunggah ({paymentProofFiles.length} berkas)...</span>
                  </span>
                ) : isCompressing ? (
                  <span className="flex items-center gap-2">
                    <span className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent inline-block"></span>
                    <span>Mengompresi...</span>
                  </span>
                ) : (activeOrderForPaymentProof?.orders && !activeOrderForPaymentProof.orders.every(o => isPaymentTime(o))) ? (
                  <span className="flex items-center gap-2 text-amber-200">
                    <Clock className="w-4 h-4" />
                    <span>Toko Tutup (Upload Besok)</span>
                  </span>
                ) : (
                  <span className="flex items-center gap-2">
                    <span>{paymentProofFiles.length > 0 ? `Unggah (${paymentProofFiles.length}) Bukti` : 'Unggah Bukti'}</span>
                    <CheckCircle className="w-4 h-4" />
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL UBAH / EDIT PESAN UNTUK SANTRI */}
      {showEditPesanModal && activeOrderForPesan && typeof document !== 'undefined' && createPortal(
        <div 
          className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 animate-in fade-in duration-200"
          onClick={() => setShowEditPesanModal(false)}
        >
          <div 
            className="bg-white dark:bg-gray-900 border border-emerald-500 w-full max-w-md rounded-none shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="bg-emerald-700 dark:bg-emerald-900 text-white px-3.5 py-2.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-base">💌</span>
                <div>
                  <h3 className="font-bold text-xs sm:text-sm leading-tight">
                    Ubah Pesan & Doa untuk Santri
                  </h3>
                  <p className="text-[10px] text-emerald-100">
                    {activeOrderForPesan.isMulti ? 'Terapkan ke seluruh toko dalam checkout ini' : activeOrderForPesan.displayKey} • Santri: {activeOrderForPesan.santriName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowEditPesanModal(false)}
                className="w-7 h-7 flex items-center justify-center text-white/80 hover:text-white hover:bg-emerald-800 rounded-none transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Content */}
            <div className="p-3.5 space-y-3">
              <p className="text-xs text-gray-600 dark:text-gray-300 leading-relaxed">
                Tuliskan kata semangat, pujian, atau doa untuk ananda. Pesan ini akan otomatis <strong>tercetak di struk pengantaran</strong> yang diterima santri.
              </p>

              <textarea
                rows={3}
                value={pesanSantriText}
                onChange={(e) => setPesanSantriText(e.target.value)}
                placeholder="Contoh: Semangat belajarnya ya nak, hafalan Qur'annya dimuraja'ah terus. Dari Ummi & Abi 🤍..."
                className="w-full p-2.5 border border-emerald-300 dark:border-emerald-700 rounded-none text-xs bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-500 font-medium"
                autoFocus
              />

              {/* Template Cepat */}
              <div className="space-y-1">
                <p className="text-[10px] font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider">
                  Template Cepat (Klik untuk memilih):
                </p>
                <div className="flex flex-wrap gap-1">
                  {[
                    "Semangat belajarnya ya nak! 🤍",
                    "Barakallah fikum, sehat selalu sayang 🤲",
                    "Alhamdulillah, selamat ya nak! 🌟",
                    "Makan yang kenyang & jangan telat makan ya 🍱",
                    "Doa terbaik dari Ummi & Abi di rumah ✨"
                  ].map((tpl, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setPesanSantriText(tpl)}
                      className="text-[9.5px] px-2 py-0.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/60 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 rounded-none transition-colors cursor-pointer"
                    >
                      + {tpl}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="p-3 bg-gray-50 dark:bg-gray-800/60 border-t border-gray-200 dark:border-gray-800 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowEditPesanModal(false)}
                disabled={updateOrderNotesMutation.isPending}
                className="px-3 py-1.5 text-xs font-semibold text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-none cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  updateOrderNotesMutation.mutate({
                    targetId: activeOrderForPesan.targetId || activeOrderForPesan.checkoutId || activeOrderForPesan.orderId,
                    order_notes: pesanSantriText.trim()
                  });
                }}
                disabled={updateOrderNotesMutation.isPending}
                className="px-3.5 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-none flex items-center gap-1.5 shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {updateOrderNotesMutation.isPending ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    <span>Menyimpan...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle className="w-3.5 h-3.5" />
                    <span>Simpan Pesan</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* THERMAL DIGITAL RECEIPT MODAL */}
      <ThermalReceiptModal
        isOpen={receiptModalOpen}
        onClose={() => setReceiptModalOpen(false)}
        mode={receiptModalMode}
        order={selectedReceiptOrder}
        orders={selectedReceiptOrders}
        title="Struk Belanja Santri"
      />
    </div>
  );
}
