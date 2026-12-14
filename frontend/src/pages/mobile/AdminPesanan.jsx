import React, { useState, useMemo, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import {
  ShoppingBag,
  Store,
  FileText,
  Trash2,
  Search,
  Calendar,
  ChevronLeft,
  X,
  Image as ImageIcon,
  CheckCircle,
  Clock,
  Truck,
  AlertCircle,
  Eye,
  RefreshCw,
  TrendingUp,
  CreditCard,
  User,
  Filter,
  RotateCcw,
  ArchiveRestore,
  AlertTriangle,
  ExternalLink,
  Download,
  Printer,
  UploadCloud,
  Plus,
  FileUp,
  Camera,
  Ticket,
  MessageCircle,
  ChevronDown,
  Package,
  HardDrive,
  Crown,
  Sparkles,
  Users,
  Edit2,
  Tag,
  ArrowRightLeft
} from 'lucide-react';
import toast from 'react-hot-toast';
import { PRICING_CONFIG } from '../../config/pricing';
import api, { getStorageUrl } from '../../lib/axios';
import { useAuthStore } from '../../store/authStore';
import {
  getFileType,
  getFileNameFromPath,
  compressImageFiles,
  formatFileSize,
  isImageFile,
  isPdfFile,
  isHeifFile,
  openFullResolutionMedia
} from '../../lib/fileUtils';
import ThermalReceiptModal, { cleanItemNotes } from '../../components/receipt/ThermalReceiptModal';
import GoogleDriveManagerModal from '../../components/modals/GoogleDriveManagerModal';
import TransferCourierModal from '../../components/courier/TransferCourierModal';
import santriData from '../../data/santri.json';
import LoadingSpinner from '../../components/common/LoadingSpinner';
import { renderOrderDateTime } from '../../lib/orderUtils';

function getWeeksInMonth(year, month) {
  const weeks = [];
  let currentDate = new Date(year, month, 1);
  let currentWeek = [];

  while (currentDate.getMonth() === month) {
    currentWeek.push(new Date(currentDate));
    if (currentDate.getDay() === 0) {
      weeks.push(currentWeek);
      currentWeek = [];
    }
    currentDate.setDate(currentDate.getDate() + 1);
  }

  if (currentWeek.length > 0) {
    weeks.push(currentWeek);
  }

  return weeks.map((week, index) => ({
    name: `Minggu ${index + 1} (${week[0].getDate()}-${week[week.length - 1].getDate()})`,
    startDate: week[0],
    endDate: week[week.length - 1]
  }));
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

function formatFullDate(dateStr) {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  return isNaN(d.getTime())
    ? dateStr
    : d.toLocaleDateString('id-ID', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric'
      });
}

function getOrderPriorityScore(order) {
  // 1. Paling Bawah: Dibatalkan / Ditolak
  if (order.status === 'cancelled') {
    return 10;
  }

  // 2. Selesai
  if (order.status === 'completed') {
    return 30;
  }

  // 3. SUDAH DILANJUTKAN (status === 'processing' - Sedang Diproses / Diantar Kurir)
  // Pesanan ini baru turun ke bawah setelah diklik "Lanjutkan Pesanan"
  if (order.status === 'processing') {
    if (order.payment_status === 'waiting_confirmation') return 70;
    if (order.payment_status === 'unpaid') return 65;
    return 60;
  }

  // 4. BELUM DILANJUTKAN (status === 'pending' - PALING UTAMA DI ATAS!)
  // Pesanan butuh tindakan: Validasi Bayar & Klik "Lanjutkan Pesanan"
  if (order.status === 'pending') {
    // 4a. Pembeli baru upload bukti -> Prioritas Teratas 1 (Skor 100)
    if (order.payment_status === 'waiting_confirmation') {
      return 100;
    }
    // 4b. Baru klik "Konfirmasi Lunas", tapi BELUM klik "Lanjutkan Pesanan" -> TETAP DI ATAS! (Skor 95)
    if (order.payment_status === 'paid') {
      return 95;
    }
    // 4c. Belum Bayar / Belum Set Harga -> Tetap di atas sebelum dilanjutkan (Skor 90)
    return 90;
  }

  return 50;
}

// Optimistic Update Helper for React Query caches
const mutateOrderInCaches = async (queryClient, queryKeyPrefix, targetId, updateFn) => {
  await queryClient.cancelQueries({ queryKey: [queryKeyPrefix] });
  const previousQueries = queryClient.getQueriesData({ queryKey: [queryKeyPrefix] });

  queryClient.setQueriesData({ queryKey: [queryKeyPrefix] }, (oldData) => {
    if (!oldData) return oldData;
    if (Array.isArray(oldData)) {
      return oldData.map(item => item.id === targetId ? updateFn(item) : item);
    }
    if (Array.isArray(oldData?.data)) {
      return {
        ...oldData,
        data: oldData.data.map(item => item.id === targetId ? updateFn(item) : item)
      };
    }
    return oldData;
  });

  return { previousQueries };
};

const removeOrderFromCaches = async (queryClient, queryKeyPrefix, targetId) => {
  await queryClient.cancelQueries({ queryKey: [queryKeyPrefix] });
  const previousQueries = queryClient.getQueriesData({ queryKey: [queryKeyPrefix] });

  queryClient.setQueriesData({ queryKey: [queryKeyPrefix] }, (oldData) => {
    if (!oldData) return oldData;
    if (Array.isArray(oldData)) {
      return oldData.filter(item => item.id !== targetId);
    }
    if (Array.isArray(oldData?.data)) {
      return {
        ...oldData,
        data: oldData.data.filter(item => item.id !== targetId)
      };
    }
    return oldData;
  });

  return { previousQueries };
};

const rollbackCaches = (queryClient, context) => {
  if (context?.previousQueries) {
    context.previousQueries.forEach(([queryKey, previousData]) => {
      queryClient.setQueryData(queryKey, previousData);
    });
  }
};

export default function AdminPesanan() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState('orders'); // 'orders' or 'recap'
  const [isDriveModalOpen, setIsDriveModalOpen] = useState(false);

  // Global Unified Filter States (Applies to both Orders list and Recap)
  const today = new Date();
  const [filterMode, setFilterMode] = useState('day'); // 'day', 'week', 'month', 'year', 'all'
  const [filterDate, setFilterDate] = useState(
    `${today.getFullYear()}-${(today.getMonth() + 1).toString().padStart(2, '0')}-${today.getDate().toString().padStart(2, '0')}`
  );
  const [filterMonth, setFilterMonth] = useState(today.getMonth());
  const [filterYear, setFilterYear] = useState(today.getFullYear());
  const [filterWeekIndex, setFilterWeekIndex] = useState(() => {
    return getCurrentWeekIndex(today.getFullYear(), today.getMonth());
  });

  const [selectedCanteenFilter, setSelectedCanteenFilter] = useState('all');
  const [selectedStatusFilter, setSelectedStatusFilter] = useState('all');
  const [selectedCourierFilter, setSelectedCourierFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Delete modal state (Soft Delete / Move to Trash)
  const [orderToDelete, setOrderToDelete] = useState(null);
  const [restoreOrderId, setRestoreOrderId] = useState(null);
  const [forceDeleteOrderId, setForceDeleteOrderId] = useState(null);

  // Cancel & Status Change Modal States
  const [orderToCancel, setOrderToCancel] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [orderToChangeStatus, setOrderToChangeStatus] = useState(null);
  const [selectedNewStatus, setSelectedNewStatus] = useState('pending');
  const [selectedNewPaymentStatus, setSelectedNewPaymentStatus] = useState('unpaid');
  const [selectedNewCourierId, setSelectedNewCourierId] = useState('');
  const [selectedOrderDateMode, setSelectedOrderDateMode] = useState('keep'); // 'keep' | 'today' | 'tomorrow' | 'custom'
  const [selectedOrderCustomDate, setSelectedOrderCustomDate] = useState('');
  const [transferCustomOrder, setTransferCustomOrder] = useState(null);
  const currentUser = useAuthStore((state) => state.user);

  // Batch 1 Kesatuan Wadah Modal States
  const [groupToChangeStatus, setGroupToChangeStatus] = useState(null);
  const [selectedGroupStatus, setSelectedGroupStatus] = useState('keep'); // 'keep' | 'pending' | 'processing' | 'completed' | 'cancelled'
  const [selectedGroupPaymentStatus, setSelectedGroupPaymentStatus] = useState('keep'); // 'keep' | 'unpaid' | 'waiting_confirmation' | 'paid'
  const [selectedGroupDateMode, setSelectedGroupDateMode] = useState('keep'); // 'keep' | 'today' | 'tomorrow' | 'custom'
  const [selectedGroupCustomDate, setSelectedGroupCustomDate] = useState('');
  const [groupToDelete, setGroupToDelete] = useState(null);

  // Accordion state untuk minimize / expand seluruh Rincian Pesanan Toko per wadah (Default: Minimized / Tertutup)
  const [expandedGroupOrders, setExpandedGroupOrders] = useState({});
  const toggleExpandGroupOrders = (groupKey) => {
    setExpandedGroupOrders(prev => ({
      ...prev,
      [groupKey]: !prev[groupKey]
    }));
  };

  // Set Custom Order Price State (Superadmin)
  const [showSetPriceModal, setShowSetPriceModal] = useState(false);
  const [activeOrderForSetPrice, setActiveOrderForSetPrice] = useState(null);
  const [newPriceInput, setNewPriceInput] = useState('');
  const [selectedCanteenForSetPrice, setSelectedCanteenForSetPrice] = useState('');

  // Dropdown Menu Actions State (Per Toko & Per Pesanan/Wadah)
  const [openOrderActionDropdown, setOpenOrderActionDropdown] = useState(null);
  const [openGroupActionDropdown, setOpenGroupActionDropdown] = useState(null);

  // Close Action Dropdowns saat klik di luar
  useEffect(() => {
    function handleClickOutsideActionDropdowns(e) {
      if (!e.target.closest('[data-dropdown-container="true"]')) {
        setOpenOrderActionDropdown(null);
        setOpenGroupActionDropdown(null);
      }
    }
    document.addEventListener('mousedown', handleClickOutsideActionDropdowns);
    document.addEventListener('touchstart', handleClickOutsideActionDropdowns);
    return () => {
      document.removeEventListener('mousedown', handleClickOutsideActionDropdowns);
      document.removeEventListener('touchstart', handleClickOutsideActionDropdowns);
    };
  }, []);


  // Admin Notes Modal States
  const [orderToEditNotes, setOrderToEditNotes] = useState(null);
  const [recipientSantriNameText, setRecipientSantriNameText] = useState('');
  const [recipientSantriRoomText, setRecipientSantriRoomText] = useState('');
  const [recipientSantriClassText, setRecipientSantriClassText] = useState('');
  const [recipientSantriLevelText, setRecipientSantriLevelText] = useState('');
  const [santriSearchQuery, setSantriSearchQuery] = useState('');
  const [isSantriDropdownOpen, setIsSantriDropdownOpen] = useState(false);
  const santriDropdownRef = useRef(null);
  const [adminNotesText, setAdminNotesText] = useState('');
  const [customNotesText, setCustomNotesText] = useState('');
  const [orderNotesText, setOrderNotesText] = useState('');
  const [orderItemNotes, setOrderItemNotes] = useState({});
  const [syncCheckoutNotes, setSyncCheckoutNotes] = useState(true);

  // Close Santri Dropdown saat klik di luar
  useEffect(() => {
    function handleClickOutsideSantri(e) {
      if (santriDropdownRef.current && !santriDropdownRef.current.contains(e.target)) {
        setIsSantriDropdownOpen(false);
      }
    }
    if (isSantriDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutsideSantri);
      document.addEventListener('touchstart', handleClickOutsideSantri);
      return () => {
        document.removeEventListener('mousedown', handleClickOutsideSantri);
        document.removeEventListener('touchstart', handleClickOutsideSantri);
      };
    }
  }, [isSantriDropdownOpen]);

  // Filter Master Santri (1.713 Santri) secara instan & efisien
  const filteredMasterSantri = useMemo(() => {
    if (!santriSearchQuery.trim() || !santriData?.data) return [];
    const q = santriSearchQuery.toLowerCase().trim();
    const results = [];
    for (let i = 0; i < santriData.data.length; i++) {
      const r = santriData.data[i];
      if (!r || !r[1]) continue;
      const rawName = r[1];
      const cleanName = rawName.replace(/\s+(laki-laki|perempuan)$/i, '').trim();
      const nis = r[2] || '';
      const room = r[10] || '';
      const kelas = r[5] || '';
      if (
        cleanName.toLowerCase().includes(q) ||
        nis.toLowerCase().includes(q) ||
        room.toLowerCase().includes(q) ||
        kelas.toLowerCase().includes(q)
      ) {
        results.push({
          rawRow: r,
          cleanName,
          gender: /perempuan$/i.test(rawName) ? 'Perempuan' : (/laki-laki$/i.test(rawName) ? 'Laki-laki' : ''),
          level: r[4] || '',
          tingkat: r[5] || '',
          rombel: r[6] || '',
          program: r[7] && r[7] !== '-' ? r[7] : '',
          fullClass: [r[5], r[6], r[7] && r[7] !== '-' ? r[7] : ''].filter(Boolean).join(' '),
          room: r[10] || '-',
          nis
        });
        if (results.length >= 15) break;
      }
    }
    return results;
  }, [santriSearchQuery]);

  const handleSelectMasterSantri = (s) => {
    setRecipientSantriNameText(s.cleanName);
    setRecipientSantriLevelText(s.level);
    setRecipientSantriClassText(s.fullClass);
    setRecipientSantriRoomText(s.room !== '-' ? s.room : '');
    setIsSantriDropdownOpen(false);
    setSantriSearchQuery('');
    toast.success(`Santri "${s.cleanName}" dipilih! Kelas & Asrama otomatis sinkron.`, { duration: 2500 });
  };

  const handleOpenEditNotesModal = (order, groupOrders = null) => {
    const ordersList = groupOrders && groupOrders.length > 0 ? groupOrders : [order];
    setOrderToEditNotes({
      ...order,
      _groupOrders: ordersList,
    });
    setRecipientSantriNameText(order.recipient_santri_name || order.user?.santri_name || order.user?.name || '');
    setRecipientSantriRoomText(order.delivery_location || order.recipient_santri_room || order.user?.santri_room || '');
    setRecipientSantriClassText(order.recipient_santri_class || order.user?.santri_class || '');
    setRecipientSantriLevelText(order.recipient_santri_level || order.user?.santri_level || '');
    setSantriSearchQuery('');
    setIsSantriDropdownOpen(false);
    setAdminNotesText(order.admin_notes || ordersList.find(o => o.admin_notes)?.admin_notes || '');
    setCustomNotesText(order.custom_notes || ordersList.find(o => o.custom_notes)?.custom_notes || '');
    setOrderNotesText(order.order_notes || ordersList.find(o => o.order_notes)?.order_notes || '');
    const itemsMap = {};
    ordersList.forEach(ord => {
      if (ord.items && ord.items.length > 0) {
        ord.items.forEach(it => {
          itemsMap[it.id] = it.notes || '';
        });
      }
    });
    setOrderItemNotes(itemsMap);
    setSyncCheckoutNotes(Boolean(order.checkout_id));
  };

  const handleOpenChangeStatusModal = (order, defaultStatus = null, defaultDateMode = 'keep') => {
    setOrderToChangeStatus(order);
    setSelectedNewStatus(defaultStatus || order.status || 'pending');
    setSelectedNewPaymentStatus(order.payment_status || 'unpaid');
    setSelectedNewCourierId(order.courier_id ? String(order.courier_id) : '');
    setSelectedOrderDateMode(defaultDateMode);
    setSelectedOrderCustomDate('');
  };

  const handleOpenGroupChangeStatusModal = (group, defaultStatus = null, defaultDateMode = 'keep') => {
    setGroupToChangeStatus(group);
    const initialStatus = defaultStatus || group?.orders?.[0]?.status || 'pending';
    setSelectedGroupStatus(initialStatus);

    const allPaid = group?.orders?.every(o => o.payment_status === 'paid');
    const anyWaiting = group?.orders?.some(o => o.payment_status === 'waiting_confirmation');
    const initialPayment = allPaid ? 'paid' : (anyWaiting ? 'waiting_confirmation' : (group?.orders?.[0]?.payment_status || 'unpaid'));
    setSelectedGroupPaymentStatus(initialPayment);

    setSelectedGroupDateMode(defaultDateMode);
    setSelectedGroupCustomDate('');
  };

  const handleQuickScheduleGroupTomorrow = (group) => {
    if (!group?.orders || group.orders.length === 0) return;
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const tomorrowStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    
    batchUpdateStatusMutation.mutate({
      order_ids: group.orders.map(o => o.id),
      target_date: tomorrowStr
    });
  };

  // State konfirmasi lanjutkan pesanan belum lunas
  const [unpaidProceedOrder, setUnpaidProceedOrder] = useState(null);

  // Helper cepat Lunas / Batal Lunas seluruh pesanan di wadah
  const handleTogglePaymentStatus = (firstOrder, group, makePaid = true) => {
    if (!makePaid) {
      if (!window.confirm('Batalkan status lunas untuk wadah/paket pesanan ini dan kembalikan ke Belum Bayar?')) {
        return;
      }
    }
    if (group?.orders && group.orders.length > 1) {
      const payload = {
        order_ids: group.orders.map(o => o.id),
        payment_status: makePaid ? 'paid' : 'unpaid'
      };
      if (makePaid) {
        payload.status = 'processing';
      }
      batchUpdateStatusMutation.mutate(payload);
    } else {
      const payload = {
        id: firstOrder.id,
        payment_status: makePaid ? 'paid' : 'unpaid'
      };
      if (makePaid) {
        payload.status = 'processing';
      }
      updateStatusMutation.mutate(payload);
    }
  };

  // Helper cepat Lanjutkan 1 pesanan toko
  const handleProceedOrder = (order) => {
    if (order.payment_status !== 'paid') {
      setUnpaidProceedOrder({
        ...order,
        _isSingleOrder: true,
        _groupOrders: [order],
        _groupGrandTotal: parseFloat(order.total_price || 0)
      });
    } else {
      updateStatusMutation.mutate({
        id: order.id,
        status: 'processing'
      });
    }
  };

  // Helper cepat Lanjutkan semua pesanan pending dalam 1 wadah
  const handleProceedGroup = (group) => {
    const pendingOrders = group.orders.filter(o => o.status === 'pending');
    if (pendingOrders.length === 0) return;

    const isAllPaid = group.orders.every(o => o.payment_status === 'paid');
    if (!isAllPaid) {
      setUnpaidProceedOrder({
        ...group.orders[0],
        _groupOrders: group.orders,
        _groupGrandTotal: group.orders.reduce((sum, o) => sum + parseFloat(o.total_price || 0), 0)
      });
    } else {
      if (pendingOrders.length === 1) {
        updateStatusMutation.mutate({
          id: pendingOrders[0].id,
          status: 'processing'
        });
      } else {
        batchUpdateStatusMutation.mutate({
          order_ids: pendingOrders.map(o => o.id),
          status: 'processing'
        });
      }
    }
  };

  // Prestasi User / Wali Modal State
  const [selectedUserAchievementId, setSelectedUserAchievementId] = useState(null);

  // Receipt Modal State for Admin
  const [receiptModalConfig, setReceiptModalConfig] = useState({
    isOpen: false,
    mode: 'single', // 'single' | 'batch'
    order: null,
    orders: [],
    title: ''
  });

  const handlePrintSingleReceipt = (orderToPrint) => {
    setReceiptModalConfig({
      isOpen: true,
      mode: 'single',
      order: orderToPrint,
      orders: [],
      title: `Struk Pesanan #ORD-${orderToPrint.id}`
    });
  };

  const handlePrintBatchReceipt = () => {
    if (orders.length === 0) {
      toast.error('Tidak ada pesanan aktif pada filter saat ini.');
      return;
    }
    setReceiptModalConfig({
      isOpen: true,
      mode: 'batch',
      order: null,
      orders: orders,
      title: `Rekap Semua Pesanan (${orders.length} Pesanan)`
    });
  };

  const handlePrintGroupReceipt = (group) => {
    if (!group.orders || group.orders.length === 0) return;
    if (group.orders.length === 1) {
      handlePrintSingleReceipt(group.orders[0]);
      return;
    }
    const resolvedOrders = group.orders.map(o => ({
      ...o,
      user: o.user || group.user
    }));
    setReceiptModalConfig({
      isOpen: true,
      mode: 'bundle',
      order: resolvedOrders[0],
      orders: resolvedOrders,
      title: `Struk Wadah ${group.checkoutId || 'Pesanan'} (${group.orders.length} Toko)`
    });
  };

  // Recycle Bin Modal States (Permanent Delete & Empty Trash)
  const [orderToForceDelete, setOrderToForceDelete] = useState(null);
  const [showEmptyTrashModal, setShowEmptyTrashModal] = useState(false);

  // Proof viewer modal state
  const [selectedProofs, setSelectedProofs] = useState([]);
  const [selectedProofOrder, setSelectedProofOrder] = useState(null);

  // Upload Payment Proof Modal States for Admin
  const [orderToUploadProof, setOrderToUploadProof] = useState(null);
  const [proofFiles, setProofFiles] = useState([]);
  const [isCompressingProof, setIsCompressingProof] = useState(false);
  const [uploadPaymentStatus, setUploadPaymentStatus] = useState('paid'); // 'paid' (default) or 'waiting_confirmation'
  const [uploadProofNotes, setUploadProofNotes] = useState('');
  const proofFileInputRef = React.useRef(null);
  const proofCameraInputRef = React.useRef(null);

  const handleOpenUploadPaymentModal = (order) => {
    setOrderToUploadProof(order);
    setProofFiles([]);
    setUploadPaymentStatus('paid');
    setUploadProofNotes(order.admin_notes || '');
  };

  const handleProofFilesSelected = async (filesList) => {
    if (!filesList || filesList.length === 0) return;
    const incomingFiles = Array.from(filesList);

    const remainingSlots = 5 - proofFiles.length;
    if (remainingSlots <= 0) {
      toast.error('Maksimal 5 berkas bukti pembayaran.');
      return;
    }

    const filesToProcess = incomingFiles.slice(0, remainingSlots);
    setIsCompressingProof(true);

    try {
      const compressed = await compressImageFiles(filesToProcess, {
        maxWidth: 1600,
        maxHeight: 1600,
        quality: 0.8
      });
      setProofFiles((prev) => [...prev, ...compressed]);
    } catch (err) {
      console.error('Gagal mengompresi berkas:', err);
      setProofFiles((prev) => [...prev, ...filesToProcess]);
    } finally {
      setIsCompressingProof(false);
      if (proofFileInputRef.current) proofFileInputRef.current.value = '';
      if (proofCameraInputRef.current) proofCameraInputRef.current.value = '';
    }
  };

  // Fetch all canteens for dropdown filter
  const { data: rawCanteens = [] } = useQuery({
    queryKey: ['admin_all_canteens'],
    queryFn: async () => {
      const res = await api.get('/admin/canteens');
      return res.data.data || res.data || [];
    }
  });

  const canteensList = Array.isArray(rawCanteens)
    ? rawCanteens
    : (Array.isArray(rawCanteens?.data) ? rawCanteens.data : []);

  // Helper to compute start_date and end_date for API queries
  const getFilterParams = () => {
    if (filterMode === 'all') {
      return { start_date: '', end_date: '', period: 'all' };
    }
    const pad = n => n.toString().padStart(2, '0');
    const format = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

    if (filterMode === 'day') {
      return { start_date: filterDate, end_date: filterDate, period: 'day' };
    } else if (filterMode === 'week') {
      const weeks = getWeeksInMonth(filterYear, filterMonth);
      const safeIndex = filterWeekIndex < weeks.length ? filterWeekIndex : 0;
      const week = weeks[safeIndex] || weeks[0];
      return { start_date: format(week.startDate), end_date: format(week.endDate), period: 'week' };
    } else if (filterMode === 'month') {
      const start = new Date(filterYear, filterMonth, 1);
      const end = new Date(filterYear, filterMonth + 1, 0);
      return { start_date: format(start), end_date: format(end), period: 'month' };
    } else if (filterMode === 'year') {
      const start = new Date(filterYear, 0, 1);
      const end = new Date(filterYear, 11, 31);
      return { start_date: format(start), end_date: format(end), period: 'year' };
    }
    return { start_date: '', end_date: '', period: 'all' };
  };

  const currentParams = getFilterParams();

  // Query Couriers List for Filter Dropdown
  const { data: rawCouriers = [] } = useQuery({
    queryKey: ['admin_couriers_list'],
    queryFn: async () => {
      const res = await api.get('/admin/users?role=kurir&per_page=100');
      return res.data?.data || res.data || [];
    },
    staleTime: 1000 * 60 * 5
  });

  // Query Orders List
  const {
    data: rawOrders = [],
    isLoading: isLoadingOrders,
    isFetching: isFetchingOrders,
    refetch: refetchOrders
  } = useQuery({
    queryKey: [
      'admin_orders',
      selectedCanteenFilter,
      selectedCourierFilter,
      selectedStatusFilter,
      currentParams.start_date,
      currentParams.end_date,
      searchQuery
    ],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (selectedCanteenFilter !== 'all') params.append('canteen_id', selectedCanteenFilter);
      if (selectedCourierFilter !== 'all') params.append('courier_id', selectedCourierFilter);
      if (selectedStatusFilter !== 'all') params.append('status', selectedStatusFilter);
      if (currentParams.start_date) params.append('start_date', currentParams.start_date);
      if (currentParams.end_date) params.append('end_date', currentParams.end_date);
      if (searchQuery.trim()) params.append('search', searchQuery.trim());

      const res = await api.get(`/admin/orders?${params.toString()}`);
      return res.data.data || res.data || [];
    }
  });

  const rawOrdersList = Array.isArray(rawOrders)
    ? rawOrders
    : (Array.isArray(rawOrders?.data) ? rawOrders.data : []);

  // Compute merged courier list (from DB user query + any couriers present in order relations)
  const couriersList = React.useMemo(() => {
    const list = Array.isArray(rawCouriers) ? [...rawCouriers] : [];
    const existingIds = new Set(list.map((c) => c.id));
    rawOrdersList.forEach((o) => {
      if (o.courier && !existingIds.has(o.courier.id)) {
        list.push(o.courier);
        existingIds.add(o.courier.id);
      }
    });
    return list.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }, [rawCouriers, rawOrdersList]);

  const orders = React.useMemo(() => {
    // Smart Priority Sorting:
    // 1. Menunggu Validasi Bayar (Score 100) -> Paling Atas
    // 2. Belum Lunas (Score 80) -> Di atas pesanan lunas
    // 3. Sudah Lunas & Aktif (Score 60)
    // 4. Selesai (Score 30)
    // 5. Dibatalkan (Score 10) -> Paling Bawah
    return [...rawOrdersList].sort((a, b) => {
      const scoreA = getOrderPriorityScore(a);
      const scoreB = getOrderPriorityScore(b);

      if (scoreA !== scoreB) {
        return scoreB - scoreA; // Skor tertinggi lebih dulu
      }

      // Jika skor prioritas sama, urutkan berdasarkan order terbaru
      return (b.id || 0) - (a.id || 0);
    });
  }, [rawOrdersList]);

  // Kelompokkan pesanan dari 1 transaksi/user ke dalam 1 Wadah (Group Card)
  const orderGroups = React.useMemo(() => {
    const groups = [];
    const map = new Map();

    orders.forEach((order) => {
      // Gunakan checkout_id + tanggal pembuatan jika ada, atau fallback ke user_id + santri + kamar + tanggal
      const dateKey = order.created_at ? order.created_at.substring(0, 10) : '';
      const sName = (order.recipient_santri_name || order.user?.santri_name || order.user?.name || '').trim().toLowerCase();
      const sRoom = (order.delivery_location || order.recipient_santri_room || order.user?.santri_room || '').trim().toLowerCase();
      const key = order.checkout_id
        ? `chk_${order.checkout_id}_${dateKey}`
        : `usr_${order.user_id}_${sName}_${sRoom}_${dateKey || order.id}`;

      if (!map.has(key)) {
        const groupObj = {
          key,
          checkoutId: order.checkout_id || null,
          user: order.user,
          created_at: order.created_at,
          delivery_location: order.delivery_location,
          is_priority: order.is_priority || order.order_for === 'guru',
          order_for: order.order_for,
          orders: []
        };
        map.set(key, groupObj);
        groups.push(groupObj);
      }
      map.get(key).orders.push(order);
    });

    // Urutkan wadah berdasarkan skor prioritas tertinggi dari pesanan di dalamnya
    return groups.sort((a, b) => {
      const scoreA = Math.max(...a.orders.map((o) => getOrderPriorityScore(o)));
      const scoreB = Math.max(...b.orders.map((o) => getOrderPriorityScore(o)));

      if (scoreA !== scoreB) {
        return scoreB - scoreA;
      }

      const maxIdA = Math.max(...a.orders.map((o) => o.id || 0));
      const maxIdB = Math.max(...b.orders.map((o) => o.id || 0));
      return maxIdB - maxIdA;
    });
  }, [orders]);

  // Query Recap Data (Uses the exact same date & courier filter)
  const {
    data: recapData,
    isLoading: isLoadingRecap,
    isFetching: isFetchingRecap,
    refetch: refetchRecap
  } = useQuery({
    queryKey: [
      'admin_orders_recap',
      selectedCanteenFilter,
      selectedCourierFilter,
      currentParams.period,
      currentParams.start_date,
      currentParams.end_date
    ],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (selectedCanteenFilter !== 'all') params.append('canteen_id', selectedCanteenFilter);
      if (selectedCourierFilter !== 'all') params.append('courier_id', selectedCourierFilter);
      if (currentParams.period) params.append('period', currentParams.period);
      if (currentParams.start_date) params.append('start_date', currentParams.start_date);
      if (currentParams.end_date) params.append('end_date', currentParams.end_date);

      const res = await api.get(`/admin/orders/recap?${params.toString()}`);
      return res.data;
    }
  });

  // Mutation: Ekspor Laporan Rekapitulasi ke Google Drive (04_laporan_keuangan)
  const exportRecapToDriveMutation = useMutation({
    mutationFn: async () => {
      const params = new URLSearchParams();
      if (selectedCanteenFilter !== 'all') params.append('canteen_id', selectedCanteenFilter);
      if (selectedCourierFilter !== 'all') params.append('courier_id', selectedCourierFilter);
      if (currentParams.period) params.append('period', currentParams.period);
      if (currentParams.start_date) params.append('start_date', currentParams.start_date);
      if (currentParams.end_date) params.append('end_date', currentParams.end_date);

      const res = await api.post(`/admin/orders/recap/export-drive?${params.toString()}`);
      return res.data;
    },
    onSuccess: (data) => {
      toast.success(
        (t) => (
          <div className="flex flex-col gap-1">
            <span className="font-bold text-xs">{data.message || 'Rekap tersimpan di Google Drive!'}</span>
            <span className="text-[10px] text-gray-500 font-mono truncate">{data.filename}</span>
            {data.drive_url && (
              <a
                href={data.drive_url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => toast.dismiss(t.id)}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 hover:underline mt-0.5"
              >
                <span>Buka di Google Drive</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        ),
        { duration: 8000 }
      );
    },
    onError: (err) => {
      const msg = err.response?.data?.message || err.message || 'Gagal mengekspor rekapitulasi ke Google Drive';
      toast.error(msg);
    }
  });

  // Human-readable active date label
  const getFilterLabel = () => {
    if (filterMode === 'all') return 'Semua Waktu';
    if (filterMode === 'day') {
      return formatFullDate(filterDate);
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

  // Query Recycle Bin / Trashed Orders
  const {
    data: rawTrash = [],
    isLoading: isLoadingTrash,
    isFetching: isFetchingTrash,
    refetch: refetchTrash
  } = useQuery({
    queryKey: ['admin_orders_trash'],
    queryFn: async () => {
      const res = await api.get('/admin/orders/trash');
      return res.data || [];
    }
  });

  const trashedOrders = Array.isArray(rawTrash) ? rawTrash : (rawTrash?.data || []);

  // Mutation Move to Trash (Soft Delete)
  const deleteOrderMutation = useMutation({
    mutationFn: async (id) => {
      const res = await api.delete(`/admin/orders/${id}`);
      return res.data;
    },
    onMutate: async (id) => {
      const context = await removeOrderFromCaches(queryClient, 'admin_orders', id);
      setOrderToDelete(null);
      return context;
    },
    onError: (err, id, context) => {
      rollbackCaches(queryClient, context);
      toast.error(err.response?.data?.message || 'Gagal menghapus pesanan');
    },
    onSuccess: (data) => {
      toast.success(data.message || 'Pesanan dipindahkan ke Kotak Sampah');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['admin_orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin_orders_trash'] });
      queryClient.invalidateQueries({ queryKey: ['admin_orders_recap'] });
      queryClient.invalidateQueries({ queryKey: ['admin_stats'] });
    }
  });

  // Mutation Restore Order from Trash
  const restoreOrderMutation = useMutation({
    mutationFn: async (id) => {
      const res = await api.post(`/admin/orders/${id}/restore`);
      return res.data;
    },
    onMutate: async (id) => {
      return await removeOrderFromCaches(queryClient, 'admin_orders_trash', id);
    },
    onError: (err, id, context) => {
      rollbackCaches(queryClient, context);
      toast.error(err.response?.data?.message || 'Gagal memulihkan pesanan');
    },
    onSuccess: (data) => {
      toast.success(data.message || 'Pesanan berhasil dipulihkan!');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['admin_orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin_orders_trash'] });
      queryClient.invalidateQueries({ queryKey: ['admin_orders_recap'] });
      queryClient.invalidateQueries({ queryKey: ['admin_stats'] });
    }
  });

  // Mutation Permanently Delete Order (Force Delete)
  const forceDeleteMutation = useMutation({
    mutationFn: async (id) => {
      const res = await api.delete(`/admin/orders/${id}/force`);
      return res.data;
    },
    onMutate: async (id) => {
      const context = await removeOrderFromCaches(queryClient, 'admin_orders_trash', id);
      setOrderToForceDelete(null);
      return context;
    },
    onError: (err, id, context) => {
      rollbackCaches(queryClient, context);
      toast.error(err.response?.data?.message || 'Gagal menghapus permanen');
    },
    onSuccess: (data) => {
      toast.success(data.message || 'Pesanan berhasil dihapus permanen');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['admin_orders_trash'] });
    }
  });

  // Mutation Empty Trash (Empty entire Recycle Bin)
  const emptyTrashMutation = useMutation({
    mutationFn: async () => {
      const res = await api.post('/admin/orders/trash/empty');
      return res.data;
    },
    onSuccess: (data) => {
      toast.success(data.message || 'Kotak sampah berhasil dikosongkan');
      queryClient.invalidateQueries({ queryKey: ['admin_orders_trash'] });
      setShowEmptyTrashModal(false);
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || 'Gagal mengosongkan kotak sampah');
    }
  });

  // Mutation Cancel Order (Admin can cancel ANY order, including completed ones)
  const cancelOrderMutation = useMutation({
    mutationFn: async ({ id, reason }) => {
      const res = await api.put(`/admin/orders/${id}/cancel`, { reason });
      return res.data;
    },
    onMutate: async (variables) => {
      setOrderToCancel(null);
      setCancelReason('');
      return await mutateOrderInCaches(queryClient, 'admin_orders', variables.id, (order) => ({
        ...order,
        status: 'cancelled'
      }));
    },
    onError: (err, variables, context) => {
      rollbackCaches(queryClient, context);
      toast.error(err.response?.data?.message || 'Gagal membatalkan pesanan');
    },
    onSuccess: (data) => {
      toast.success(data.message || 'Pesanan berhasil dibatalkan');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['admin_orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin_orders_recap'] });
      queryClient.invalidateQueries({ queryKey: ['admin_stats'] });
      queryClient.invalidateQueries({ queryKey: ['courier_orders'] });
    }
  });

  // Mutation Update Order Status & Payment Status & Schedule Date
  const updateStatusMutation = useMutation({
    mutationFn: async ({ id, status, payment_status, courier_id, clear_courier, target_date }) => {
      const res = await api.put(`/admin/orders/${id}/status`, { status, payment_status, courier_id, clear_courier, target_date });
      return res.data;
    },
    onMutate: async (variables) => {
      setOrderToChangeStatus(null);
      return await mutateOrderInCaches(queryClient, 'admin_orders', variables.id, (order) => {
        const nextStatus = variables.status
          ? variables.status
          : (variables.payment_status === 'paid' && order.status === 'pending' ? 'processing' : order.status);
        const nextCourierPatch = variables.clear_courier
          ? { courier_id: null, courier: null }
          : (variables.courier_id ? { courier_id: variables.courier_id } : {});
        return {
          ...order,
          status: nextStatus,
          ...(variables.payment_status ? { payment_status: variables.payment_status } : {}),
          ...nextCourierPatch
        };
      });
    },
    onError: (err, variables, context) => {
      rollbackCaches(queryClient, context);
      toast.error(err.response?.data?.message || 'Gagal mengubah status pesanan');
    },
    onSuccess: (data) => {
      toast.success(data.message || 'Status pesanan berhasil diperbarui');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['admin_orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin_orders_recap'] });
      queryClient.invalidateQueries({ queryKey: ['admin_stats'] });
      queryClient.invalidateQueries({ queryKey: ['courier_orders'] });
      queryClient.invalidateQueries({ queryKey: ['canteen_orders'] });
    }
  });

  // Mutation Batch Update Order Status (Lanjutkan semua pesanan pending di wadah / update wadah 1 kesatuan)
  const batchUpdateStatusMutation = useMutation({
    mutationFn: async ({ order_ids, status, payment_status, courier_id, target_date }) => {
      const payload = { order_ids };
      if (status && status !== 'keep') payload.status = status;
      if (payment_status && payment_status !== 'keep') payload.payment_status = payment_status;
      if (courier_id) payload.courier_id = courier_id;
      if (target_date) payload.target_date = target_date;

      const res = await api.post('/admin/orders/batch-status', payload);
      return res.data;
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || 'Gagal memperbarui status wadah');
    },
    onSuccess: (data) => {
      toast.success(data.message || 'Status pesanan wadah berhasil diperbarui');
      setGroupToChangeStatus(null);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['admin_orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin_orders_recap'] });
      queryClient.invalidateQueries({ queryKey: ['admin_stats'] });
      queryClient.invalidateQueries({ queryKey: ['courier_orders'] });
      queryClient.invalidateQueries({ queryKey: ['canteen_orders'] });
    }
  });

  // Mutation Batch Move to Trash (Soft Delete seluruh wadah gabungan)
  const batchDeleteOrderMutation = useMutation({
    mutationFn: async ({ order_ids }) => {
      const res = await api.post('/admin/orders/batch-delete', { order_ids });
      return res.data;
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || 'Gagal menghapus seluruh pesanan wadah');
    },
    onSuccess: (data) => {
      toast.success(data.message || 'Seluruh pesanan dalam wadah berhasil dipindahkan ke Kotak Sampah');
      setGroupToDelete(null);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['admin_orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin_orders_trash'] });
      queryClient.invalidateQueries({ queryKey: ['admin_orders_recap'] });
      queryClient.invalidateQueries({ queryKey: ['admin_stats'] });
      queryClient.invalidateQueries({ queryKey: ['courier_orders'] });
      queryClient.invalidateQueries({ queryKey: ['canteen_orders'] });
    }
  });

  // Mutation Update Admin & Product & Courier Notes
  const updateAdminNotesMutation = useMutation({
    mutationFn: async ({ id, recipient_santri_name, recipient_santri_room, recipient_santri_class, recipient_santri_level, delivery_location, admin_notes, custom_notes, order_notes, items, sync_checkout }) => {
      const res = await api.put(`/admin/orders/${id}/notes`, {
        recipient_santri_name,
        recipient_santri_room,
        recipient_santri_class,
        recipient_santri_level,
        delivery_location,
        admin_notes,
        custom_notes,
        order_notes,
        items,
        sync_checkout
      });
      return res.data;
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || 'Gagal menyimpan catatan pesanan');
    },
    onSuccess: (data) => {
      toast.success(data.message || 'Catatan & data santri berhasil diperbarui');
      setOrderToEditNotes(null);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['admin_orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin_orders_recap'] });
      queryClient.invalidateQueries({ queryKey: ['admin_stats'] });
      queryClient.invalidateQueries({ queryKey: ['activity_logs'] });
    }
  });

  // Mutation Upload Payment Proof by Admin
  const uploadPaymentProofMutation = useMutation({
    mutationFn: async ({ id, formData }) => {
      const res = await api.post(`/admin/orders/${id}/payment-proof`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 45000,
      });
      return res.data;
    },
    onSuccess: (data) => {
      toast.success(data.message || 'Bukti pembayaran berhasil diunggah!');
      queryClient.invalidateQueries({ queryKey: ['admin_orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin_orders_recap'] });
      queryClient.invalidateQueries({ queryKey: ['admin_stats'] });
      queryClient.invalidateQueries({ queryKey: ['courier_orders'] });
      queryClient.invalidateQueries({ queryKey: ['canteen_orders'] });
      setOrderToUploadProof(null);
      setProofFiles([]);
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || 'Gagal mengunggah bukti pembayaran');
    }
  });

  // Mutation Delete Proof Photo by Admin
  const deleteProofMutation = useMutation({
    mutationFn: async ({ id, type, path }) => {
      const res = await api.delete(`/admin/orders/${id}/proof`, {
        data: { type, path }
      });
      return { ...res.data, deletedPath: path };
    },
    onSuccess: (data) => {
      toast.success(data.message || 'Berkas bukti berhasil dihapus');
      queryClient.invalidateQueries({ queryKey: ['admin_orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin_orders_recap'] });
      if (data.order && orderToUploadProof && orderToUploadProof.id === data.order.id) {
        setOrderToUploadProof(data.order);
      }
      setSelectedProofs((prev) => prev.filter((p) => !p.includes(data.deletedPath || '')));
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || 'Gagal menghapus berkas bukti');
    }
  });

  // Mutation Set Custom Order Price by Superadmin
  const setCustomPriceMutation = useMutation({
    mutationFn: async ({ id, price, canteen_id }) => {
      const res = await api.put(`/admin/orders/${id}/custom-price`, {
        total_price: price,
        canteen_id: canteen_id || undefined
      });
      return res.data;
    },
    onSuccess: (data) => {
      toast.success(data?.message || 'Harga pesanan khusus berhasil ditetapkan!');
      setShowSetPriceModal(false);
      setActiveOrderForSetPrice(null);
      setNewPriceInput('');
      queryClient.invalidateQueries({ queryKey: ['admin_orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin_orders_recap'] });
      queryClient.invalidateQueries({ queryKey: ['admin_stats'] });
      queryClient.invalidateQueries({ queryKey: ['canteen_orders'] });
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || 'Gagal menetapkan harga pesanan khusus');
    }
  });

  const handleOpenSetPriceModal = (order) => {
    setActiveOrderForSetPrice(order);
    setSelectedCanteenForSetPrice(order.canteen_id ? String(order.canteen_id) : '');
    const deliveryFee = parseFloat(order.delivery_fee || 0);
    const adminFee = parseFloat(order.admin_fee || 0);
    const curProductPrice = Math.max(0, parseFloat(order.total_price || 0) - deliveryFee - adminFee);
    setNewPriceInput(curProductPrice > 0 ? Math.round(curProductPrice).toString() : '');
    setShowSetPriceModal(true);
  };

  // Mutation Upload Bukti Antar oleh Superadmin (khususnya untuk Pesanan Khusus)
  const deliveryProofTargetOrderRef = React.useRef(null);
  const deliveryProofFileInputRef = React.useRef(null);

  const uploadDeliveryProofMutation = useMutation({
    mutationFn: async ({ orderId, files }) => {
      const formData = new FormData();
      Array.from(files).forEach((f) => formData.append('proof_of_delivery[]', f));
      const res = await api.post(`/orders/${orderId}/delivery-proof`, formData);
      return res.data;
    },
    onSuccess: (data) => {
      toast.success(data?.message || 'Bukti antar berhasil diunggah!');
      queryClient.invalidateQueries({ queryKey: ['admin_orders'] });
      queryClient.invalidateQueries({ queryKey: ['courier_orders'] });
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || 'Gagal mengunggah bukti antar');
    },
  });

  const handleTriggerDeliveryProofUpload = (order) => {
    deliveryProofTargetOrderRef.current = order;
    if (deliveryProofFileInputRef.current) {
      deliveryProofFileInputRef.current.value = '';
      deliveryProofFileInputRef.current.click();
    }
  };

  const handleDeliveryProofFileSelected = (e) => {
    const files = e.target.files;
    const target = deliveryProofTargetOrderRef.current;
    if (files && files.length > 0 && target) {
      uploadDeliveryProofMutation.mutate({ orderId: target.id, files });
    }
  };

  const handleDeleteConfirm = () => {
    if (!orderToDelete) return;
    deleteOrderMutation.mutate(orderToDelete.id);
  };

  return (
    <div className="space-y-1.5 pb-28 sm:pb-32 animate-fade-in-up font-sans max-w-7xl mx-auto px-1 sm:px-2">
      {/* GOJEK / GOBIZ STYLE UNIFIED TOP PANEL */}
      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-none shadow-xs">
        
        {/* Baris 1: Segmented Navigasi Utama */}
        <div className="grid grid-cols-3 w-full bg-gray-100 dark:bg-gray-800/80 p-0.5 border-b border-gray-200 dark:border-gray-800">
          <button
            onClick={() => setActiveTab('orders')}
            className={`py-1.5 px-2 text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'orders'
                ? 'bg-white dark:bg-gray-900 text-green-700 dark:text-green-400 shadow-xs border-b-2 border-green-600'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
            }`}
          >
            <ShoppingBag className="w-3.5 h-3.5 text-green-600 dark:text-green-400" />
            <span className="truncate">Pesanan ({orders.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('recap')}
            className={`py-2 px-2 text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'recap'
                ? 'bg-white dark:bg-gray-900 text-green-700 dark:text-green-400 shadow-xs border-b-2 border-green-600'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
            }`}
          >
            <FileText className="w-3.5 h-3.5 text-green-600 dark:text-green-400" />
            <span className="truncate">Rekap & Laporan</span>
          </button>

          <button
            onClick={() => setActiveTab('trash')}
            className={`py-2 px-2 text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'trash'
                ? 'bg-white dark:bg-gray-900 text-amber-600 dark:text-amber-400 shadow-xs border-b-2 border-amber-500'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5 text-amber-500" />
            <span className="truncate">Sampah ({trashedOrders.length})</span>
          </button>
        </div>

        {/* Baris 2: Period Switcher & Aksi Cepat */}
        <div className="px-2.5 py-1.5 flex items-center justify-between gap-1.5 bg-gray-50/70 dark:bg-gray-950/50 border-b border-gray-200 dark:border-gray-800">
          {/* Mode Switcher Buttons */}
          <div className="inline-flex border border-gray-200 dark:border-gray-700 divide-x divide-gray-200 dark:divide-gray-700 bg-white dark:bg-gray-900">
            {[
              { id: 'day', label: 'Hari' },
              { id: 'week', label: 'Minggu' },
              { id: 'month', label: 'Bulan' },
              { id: 'year', label: 'Tahun' },
              { id: 'all', label: 'Semua' }
            ].map((m) => (
              <button
                key={m.id}
                onClick={() => {
                  setFilterMode(m.id);
                  if (m.id === 'week') {
                    setFilterWeekIndex(getCurrentWeekIndex(filterYear, filterMonth));
                  }
                }}
                className={`px-2.5 py-1 text-[10px] font-bold whitespace-nowrap transition-colors cursor-pointer ${
                  filterMode === m.id
                    ? 'bg-green-600 text-white'
                    : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Kelola Penyimpanan Google Drive Button */}
            <button
              type="button"
              onClick={() => setIsDriveModalOpen(true)}
              className="py-1 px-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-none text-[11px] font-bold transition-all flex items-center gap-1 shadow-2xs cursor-pointer"
              title="Kelola & Ganti Akun Email Penyimpanan Google Drive"
            >
              <HardDrive className="w-3 h-3 text-emerald-200" />
              <span className="hidden sm:inline">Kelola Drive</span>
            </button>

            {/* Print Batch Button (Thermal) */}
            {activeTab === 'orders' && orders.length > 0 && (
              <button
                onClick={handlePrintBatchReceipt}
                className="py-1 px-2.5 bg-gray-900 hover:bg-black text-white dark:bg-gray-800 dark:hover:bg-gray-700 rounded-none text-[11px] font-bold transition-all flex items-center gap-1 shadow-2xs cursor-pointer"
                title="Cetak Rekap Seluruh Pesanan ke Printer Thermal"
              >
                <Printer className="w-3 h-3 text-green-400" />
                <span className="hidden sm:inline">Cetak ({orders.length})</span>
              </button>
            )}

            {/* Refresh Data Button */}
            <button
              onClick={() => {
                if (activeTab === 'orders') refetchOrders();
                else if (activeTab === 'recap') refetchRecap();
                else if (activeTab === 'trash') refetchTrash();
              }}
              title="Perbarui Data"
              className="p-1 text-gray-600 hover:text-green-600 dark:text-gray-400 dark:hover:text-green-400 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isFetchingOrders || isFetchingRecap || isFetchingTrash ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Baris 3: Toolbar Filter Terstruktur (Padat & Flat) */}
        <div className="p-1.5 sm:p-2 bg-white dark:bg-gray-900">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-1 text-xs">
            {/* 1. Date / Period Selector */}
            {filterMode === 'day' && (
              <div className="relative group w-full col-span-1">
                <input
                  type="date"
                  value={filterDate}
                  onChange={(e) => setFilterDate(e.target.value)}
                  onClick={(e) => {
                    try {
                      e.target.showPicker();
                    } catch {
                      // Fallback
                    }
                  }}
                  className="absolute inset-0 opacity-0 cursor-pointer w-full h-full z-10"
                  title="Klik untuk memilih hari / tanggal"
                />
                <div className="flex items-center justify-between h-[29px] px-2 border rounded-none text-xs bg-gray-50 dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-800 dark:text-white font-bold group-hover:border-green-500 transition-colors">
                  <span className="truncate text-[11px]">
                    📅 {new Date(filterDate).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}
                  </span>
                  <Calendar className="w-3 h-3 text-green-600 dark:text-green-400 shrink-0 ml-1" />
                </div>
              </div>
            )}

            {filterMode === 'week' && (
              <div className="grid grid-cols-2 gap-0.5 w-full col-span-1">
                <select
                  value={filterMonth}
                  onChange={(e) => {
                    const newMonth = parseInt(e.target.value);
                    setFilterMonth(newMonth);
                    setFilterWeekIndex(getCurrentWeekIndex(filterYear, newMonth));
                  }}
                  className="h-[29px] px-1 border rounded-none text-[11px] bg-gray-50 dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-800 dark:text-white font-bold focus:outline-none"
                >
                  {['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'].map(
                    (m, i) => (
                      <option key={i} value={i}>
                        {m}
                      </option>
                    )
                  )}
                </select>

                <select
                  value={filterWeekIndex < getWeeksInMonth(filterYear, filterMonth).length ? filterWeekIndex : 0}
                  onChange={(e) => setFilterWeekIndex(parseInt(e.target.value))}
                  className="h-[29px] px-0.5 border rounded-none text-[11px] bg-gray-50 dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-800 dark:text-white font-bold focus:outline-none truncate"
                >
                  {getWeeksInMonth(filterYear, filterMonth).map((w, i) => (
                    <option key={i} value={i}>
                      M{i + 1}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {filterMode === 'month' && (
              <div className="w-full col-span-1">
                <select
                  value={filterMonth}
                  onChange={(e) => {
                    const newMonth = parseInt(e.target.value);
                    setFilterMonth(newMonth);
                    setFilterWeekIndex(getCurrentWeekIndex(filterYear, newMonth));
                  }}
                  className="w-full h-[29px] px-2 border rounded-none text-[11px] bg-gray-50 dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-800 dark:text-white font-bold focus:outline-none truncate"
                >
                  {['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'].map(
                    (m, i) => (
                      <option key={i} value={i}>
                        🗓️ {m}
                      </option>
                    )
                  )}
                </select>
              </div>
            )}

            {filterMode === 'year' && (
              <div className="w-full col-span-1">
                <select
                  value={filterYear}
                  onChange={(e) => {
                    const newYear = parseInt(e.target.value);
                    setFilterYear(newYear);
                    setFilterWeekIndex(getCurrentWeekIndex(newYear, filterMonth));
                  }}
                  className="w-full h-[29px] px-2 border rounded-none text-[11px] bg-gray-50 dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-800 dark:text-white font-bold focus:outline-none truncate"
                >
                  {[2024, 2025, 2026, 2027, 2028].map((y) => (
                    <option key={y} value={y}>
                      🗓️ Thn {y}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {filterMode === 'all' && (
              <div className="h-[29px] px-2 flex items-center justify-center bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-[11px] font-bold text-gray-600 dark:text-gray-300 truncate col-span-1">
                🗓️ Semua Waktu
              </div>
            )}

            {/* 2. Toko Filter */}
            <div className="w-full col-span-1">
              <select
                value={selectedCanteenFilter}
                onChange={(e) => setSelectedCanteenFilter(e.target.value)}
                className="w-full h-[29px] px-2 border rounded-none text-[11px] font-bold bg-gray-50 text-gray-800 border-gray-300 dark:bg-gray-800 dark:text-gray-200 dark:border-gray-700 focus:outline-none truncate cursor-pointer"
              >
                <option value="all">🏪 Semua Toko ({canteensList.length})</option>
                {canteensList.map((c) => (
                  <option key={c.id} value={c.id}>
                    🏪 {c.name}
                  </option>
                ))}
              </select>
            </div>

            {/* 3. Status Filter */}
            <div className="w-full col-span-1">
              <select
                value={selectedStatusFilter}
                onChange={(e) => setSelectedStatusFilter(e.target.value)}
                className="w-full h-[29px] px-2 border rounded-none text-[11px] font-bold bg-gray-50 text-gray-800 border-gray-300 dark:bg-gray-800 dark:text-gray-200 dark:border-gray-700 focus:outline-none truncate cursor-pointer"
              >
                <option value="all">📋 Semua Status</option>
                <option value="waiting_confirmation">⏳ Verifikasi Bayar</option>
                <option value="paid">💳 Lunas</option>
                <option value="unpaid">⚠️ Belum Bayar</option>
                <option value="pending">⏳ Pending (Baru)</option>
                <option value="processing">🚚 Diproses</option>
                <option value="completed">✅ Selesai</option>
                <option value="cancelled">❌ Dibatalkan</option>
              </select>
            </div>

            {/* 4. Courier Filter */}
            <div className="w-full col-span-1">
              <select
                value={selectedCourierFilter}
                onChange={(e) => setSelectedCourierFilter(e.target.value)}
                className="w-full h-[29px] px-2 border rounded-none text-[11px] font-bold bg-gray-50 text-gray-800 border-gray-300 dark:bg-gray-800 dark:text-gray-200 dark:border-gray-700 focus:outline-none truncate cursor-pointer"
              >
                <option value="all">🛵 Semua Kurir</option>
                <option value="unassigned">🚫 Antar Sendiri</option>
                {couriersList.map((c) => (
                  <option key={c.id} value={c.id}>
                    🛵 {c.name}
                  </option>
                ))}
              </select>
            </div>

            {/* 5. Search Box */}
            <div className="relative w-full col-span-2 sm:col-span-2 lg:col-span-1">
              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Cari santri, toko, ID, nominal..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full h-[29px] pl-7 pr-2.5 border rounded-none text-xs bg-gray-50 dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-800 dark:text-white focus:ring-1 focus:ring-green-500 focus:outline-none font-medium placeholder:text-gray-400"
              />
            </div>
          </div>
        </div>
      </div>

      {/* TAB 1: DAFTAR SEMUA PESANAN */}
      {activeTab === 'orders' && (
        <div className="space-y-1.5">

          {/* Orders List */}
          {isLoadingOrders ? (
            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 shadow-xs">
              <LoadingSpinner 
                text="Memuat Data Pesanan Admin..." 
                subtext="Menghubungkan ke database seluruh transaksi" 
                minHeight="min-h-[160px]"
              />
            </div>
          ) : orders.length === 0 ? (
            <div className="bg-white dark:bg-gray-900 rounded-none p-8 text-center border border-gray-200 dark:border-gray-700 shadow-xs">
              <ShoppingBag className="w-12 h-12 mx-auto mb-2 text-gray-300 dark:text-gray-700" />
              <h3 className="font-bold text-gray-700 dark:text-gray-300 text-sm">Tidak ada pesanan ditemukan</h3>
              <p className="text-xs text-gray-400 mt-0.5">
                Tidak ada pesanan yang sesuai dengan filter tanggal <strong>{getFilterLabel()}</strong>.
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400 px-0.5">
                <span className="font-bold text-[11px] text-gray-700 dark:text-gray-300">
                  Total {orderGroups.length} Wadah ({orders.length} Pesanan Toko)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const allOpen = orderGroups.every(g => expandedGroupOrders[g.key]);
                    setExpandedGroupOrders(prev => {
                      const next = { ...prev };
                      orderGroups.forEach(g => {
                        next[g.key] = !allOpen;
                      });
                      return next;
                    });
                  }}
                  className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 hover:underline flex items-center gap-1 cursor-pointer bg-white dark:bg-gray-800 px-2 py-1 border border-gray-300 dark:border-gray-700 rounded-none shadow-2xs"
                  title="Buka atau tutup seluruh rincian pesanan toko di semua wadah"
                >
                  <span>{orderGroups.every(g => expandedGroupOrders[g.key]) ? 'Tutup Semua Rincian' : 'Buka Semua Rincian'}</span>
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${orderGroups.every(g => expandedGroupOrders[g.key]) ? 'rotate-180' : ''}`} />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 sm:gap-2.5">
              {orderGroups.map((group) => {
                const firstOrder = group.orders[0];
                const isTeacherOrder = group.order_for === 'guru' || (group.is_priority && !group.user?.santri_name);
                const isPriority = group.is_priority || isTeacherOrder;
                const hasCustomRecipient = Boolean(firstOrder?.recipient_santri_name);
                const santriName = isTeacherOrder ? (group.user?.name || 'Guru / Staff') : (firstOrder?.recipient_santri_name || group.user?.santri_name || group.user?.name || 'Santri');
                const waliName = isTeacherOrder ? 'Guru / Staff Yayasan' : (group.user?.name || 'Wali');
                let santriClass = isTeacherOrder ? `Unit ${group.user?.teacher_unit || 'Yayasan'}` : (firstOrder?.recipient_santri_class || (hasCustomRecipient ? '' : group.user?.santri_class) || '');
                let santriLevel = isTeacherOrder ? (group.user?.niy ? `NIY: ${group.user.niy}` : 'Staff') : (firstOrder?.recipient_santri_level || (hasCustomRecipient ? '' : group.user?.santri_level) || '');
                let santriRoom = firstOrder?.recipient_santri_room || group.delivery_location || (isTeacherOrder ? `Ruang Guru ${group.user?.teacher_unit || ''}` : ((hasCustomRecipient ? '' : group.user?.santri_room) || ''));

                if (!isTeacherOrder && santriName && santriData?.data) {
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
                    if (!santriClass || (hasCustomRecipient && !firstOrder?.recipient_santri_class)) {
                      santriClass = fullClass || santriClass;
                    }
                    if (!santriRoom || santriRoom === '-' || (hasCustomRecipient && !firstOrder?.recipient_santri_room)) {
                      santriRoom = match[10] || santriRoom;
                    }
                  }
                }

                const customerPhone = firstOrder?.recipient_phone || group.user?.phone || '';
                const waNumber = customerPhone ? customerPhone.replace(/\D/g, '').replace(/^0/, '62') : '';

                // Perhitungan akumulasi seluruh pesanan di wadah ini
                const grandTotal = group.orders.reduce((sum, o) => sum + parseFloat(o.total_price || 0), 0);
                const totalDeliveryFee = group.orders.reduce((sum, o) => sum + parseFloat(o.delivery_fee || 0), 0);
                const totalAdminFee = group.orders.reduce((sum, o) => sum + parseFloat(o.admin_fee || 0), 0);
                const totalProducts = group.orders.reduce((sum, o) => sum + Math.max(0, parseFloat(o.total_price || 0) - parseFloat(o.delivery_fee || 0) - parseFloat(o.admin_fee || 0)), 0);
                const totalItemsCount = group.orders.reduce((sum, o) => sum + (o.items?.length || 1), 0);

                const isAllPaid = group.orders.every(o => o.payment_status === 'paid');
                const isAnyWaiting = group.orders.some(o => o.payment_status === 'waiting_confirmation');

                // Status Pemesanan Wadah (Overall Order Status)
                const isAllCompleted = group.orders.length > 0 && group.orders.every(o => o.status === 'completed');
                const isAllCancelled = group.orders.length > 0 && group.orders.every(o => o.status === 'cancelled');
                const isAnyProcessing = group.orders.some(o => o.status === 'processing');
                const isAnyPending = group.orders.some(o => o.status === 'pending');

                let groupOrderStatus = 'pending';
                if (isAllCompleted) {
                  groupOrderStatus = 'completed';
                } else if (isAllCancelled) {
                  groupOrderStatus = 'cancelled';
                } else if (isAnyProcessing) {
                  groupOrderStatus = 'processing';
                } else if (isAnyPending) {
                  groupOrderStatus = 'pending';
                } else {
                  groupOrderStatus = firstOrder?.status || 'pending';
                }

                // Kumpulkan bukti pembayaran dari wadah (deduplikasi agar file sama dari multi-toko tidak terhitung ganda)
                const allPaymentProofs = Array.from(new Set(
                  group.orders.flatMap(o => {
                    if (!o.proof_of_payment) return [];
                    return Array.isArray(o.proof_of_payment) ? o.proof_of_payment : [o.proof_of_payment];
                  }).filter(Boolean)
                ));

                const isMultiStore = group.orders.length > 1;

                // Data OCR dan Catatan AI untuk Wadah
                const ocrOrder = group.orders.find(o => o.payment_ocr_data);
                const ocr = ocrOrder?.payment_ocr_data;
                const mainProof = (Array.isArray(ocr?.proofs) && ocr.proofs.length > 0) ? ocr.proofs[0] : (ocr || {});
                let transDate = mainProof.date || ocr?.date || null;
                let transTime = mainProof.time || ocr?.time || null;
                let detectedBank = mainProof.source_bank || ocr?.source_bank || null;
                let refNo = mainProof.ref_number || ocr?.ref_number || ocrOrder?.payment_ref_number || null;
                const detectedAmount = typeof ocr?.total_accumulated === 'number'
                  ? ocr.total_accumulated
                  : (typeof ocr?.amount === 'number' ? ocr.amount : (typeof mainProof.amount === 'number' ? mainProof.amount : null));

                const isShortage = detectedAmount !== null && detectedAmount < (grandTotal - 50);
                const shortageAmount = isShortage ? (grandTotal - detectedAmount) : 0;
                const isOverpaid = detectedAmount !== null && detectedAmount > (grandTotal + 50);
                const overpaidAmount = isOverpaid ? (detectedAmount - grandTotal) : 0;

                const aiNoteText = ocr?.condition_note || ocr?.ai_note || mainProof.ai_note || (
                  isShortage
                    ? `Nominal transfer terbaca Rp ${detectedAmount.toLocaleString('id-ID')}, kurang Rp ${shortageAmount.toLocaleString('id-ID')} dari total tagihan Rp ${grandTotal.toLocaleString('id-ID')}.`
                    : !transDate
                    ? 'Tanggal transaksi tidak tertera atau buram pada struk transfer.'
                    : 'Struk transfer valid dan sesuai dengan total tagihan pesanan.'
                );

                // Smart fallback ekstraksi tanggal jika belum tertera langsung di field date
                if (!transDate && aiNoteText) {
                  const mIso = aiNoteText.match(/(\d{4}-\d{2}-\d{2})/);
                  const mIndo = aiNoteText.match(/(\d{1,2})\s+(Jan(?:uari)?|Feb(?:ruari)?|Mar(?:et)?|Apr(?:il)?|Mei|Jun(?:i)?|Jul(?:i)?|Agu(?:stus)?|Sep(?:tember)?|Okt(?:ober)?|Nov(?:ember)?|Des(?:ember)?)\s+(\d{4})/i);
                  if (mIso) {
                    transDate = mIso[1];
                  } else if (mIndo) {
                    transDate = `${mIndo[1]} ${mIndo[2]} ${mIndo[3]}`;
                  } else if (group.isAllPaid) {
                    transDate = group.date;
                  }
                }

                // Smart fallback deteksi nama bank / e-wallet jika belum tertera
                if (!detectedBank && aiNoteText) {
                  if (/mandiri|livin/i.test(aiNoteText)) detectedBank = 'Mandiri';
                  else if (/brimo|bri/i.test(aiNoteText)) detectedBank = 'BRI';
                  else if (/byond|bsi/i.test(aiNoteText)) detectedBank = 'BSI';
                  else if (/bca/i.test(aiNoteText)) detectedBank = 'BCA';
                  else if (/dana/i.test(aiNoteText)) detectedBank = 'Dana';
                  else if (/qris/i.test(aiNoteText)) detectedBank = 'QRIS';
                  else if (/gopay/i.test(aiNoteText)) detectedBank = 'GoPay';
                  else if (/shopee/i.test(aiNoteText)) detectedBank = 'ShopeePay';
                }

                const isTransferReceipt = mainProof.is_transfer_receipt !== false && ocr?.is_transfer_receipt !== false && (detectedAmount > 0 || mainProof.status === 'SUCCESS' || (ocr?.valid_receipts_count || 0) > 0);

                const santriDetails = [];
                if (santriClass) santriDetails.push(`Kelas: ${santriClass}`);
                if (santriLevel) santriDetails.push(`Jenjang: ${santriLevel}`);
                if (santriRoom && santriRoom !== '-') santriDetails.push(`Kamar: ${santriRoom}`);
                const santriDetailStr = santriDetails.length > 0 ? ` (${santriDetails.join(', ')})` : '';

                const santriLine = isTeacherOrder
                  ? `Guru / Staff: ${group.user?.name || santriName}${group.user?.teacher_unit ? ` (Unit: ${group.user.teacher_unit})` : ''}`
                  : `Nama Santri: ${santriName}${santriDetailStr}`;

                let itemsText = '';
                if (group.orders.length > 1) {
                  const storeBlocks = group.orders.map(o => {
                    const storeName = o.canteen?.name || `Kantin #${o.canteen_id}`;
                    const items = (o.items && o.items.length > 0)
                      ? o.items.map(item => {
                          const cleanNote = item.notes ? cleanItemNotes(item.notes) : '';
                          const noteStr = cleanNote ? ` (${cleanNote})` : '';
                          return `- ${item.quantity}x ${item.product?.name || 'Produk'}${noteStr}`;
                        })
                      : (o.custom_notes ? [`- ${o.custom_notes}`] : []);
                    return `*${storeName}:*\n${items.join('\n')}`;
                  }).filter(block => block.trim());

                  if (storeBlocks.length > 0) {
                    itemsText = `\n\nPesanan:\n${storeBlocks.join('\n\n')}`;
                  }
                } else {
                  const first = group.orders[0];
                  const singleItems = (first?.items && first.items.length > 0)
                    ? first.items.map(item => {
                        const cleanNote = item.notes ? cleanItemNotes(item.notes) : '';
                        const noteStr = cleanNote ? ` (${cleanNote})` : '';
                        return `- ${item.quantity}x ${item.product?.name || 'Produk'}${noteStr}`;
                      })
                    : (first?.custom_notes ? [`- ${first.custom_notes}`] : []);

                  if (singleItems.length > 0) {
                    itemsText = `\n\nPesanan:\n${singleItems.join('\n')}`;
                  }
                }

                const waMessage = `Assalamu'alaikum Warahmatullahi Wabarakatuh.\n\n${santriLine}${itemsText}`;

                return (
                  <div
                    key={group.key}
                    className={`bg-white dark:bg-gray-900 rounded-none border shadow-xs transition-all flex flex-col justify-between ${
                      isPriority
                        ? 'border-indigo-500 dark:border-indigo-400 ring-2 ring-indigo-500/30 bg-indigo-50/10 dark:bg-indigo-950/10'
                        : isMultiStore
                        ? 'border-emerald-300 dark:border-emerald-800/80 hover:border-green-600'
                        : 'border-gray-200 dark:border-gray-800 hover:border-green-500 dark:hover:border-green-600'
                    }`}
                  >
                    {/* Priority Banner for Teacher / Staff */}
                    {isPriority && (
                      <div className="bg-gradient-to-r from-indigo-700 via-purple-700 to-indigo-800 text-white px-2 py-0.5 rounded-none flex items-center justify-between text-[10px] font-black tracking-tight shadow-xs">
                        <span className="flex items-center gap-1">
                          ⚡ PRIORITAS GURU/STAFF • DIANTAR LANGSUNG
                        </span>
                        <span className="bg-amber-400 text-indigo-950 px-1.5 py-0.2 rounded-none uppercase text-[9px] font-mono font-black">
                          UNIT {group.user?.teacher_unit || 'YAYASAN'}
                        </span>
                      </div>
                    )}

                    <div className="p-2 sm:p-2.5 space-y-2">
                      {/* 1. Header Wadah Pemesan (1 User dalam 1 Wadah) */}
                      <div className="border-b border-gray-200 dark:border-gray-700/80 pb-1.5">
                        <div className="flex items-center justify-between gap-1 flex-wrap">
                          <div className="flex items-center gap-1 flex-wrap min-w-0">
                            <span className="text-[10px] font-mono font-bold px-1.5 py-0.2 rounded-none bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200 border border-gray-300 dark:border-gray-700">
                              {group.checkoutId ? `🔖 ${group.checkoutId}` : `#ORD-${firstOrder.id}`}
                            </span>
                            <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded-none border ${
                              isMultiStore
                                ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700'
                                : 'bg-blue-50 text-blue-800 dark:bg-blue-950/50 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
                            }`}>
                              {isMultiStore ? `🏬 ${group.orders.length} Toko (Gabungan)` : `🏪 1 Toko`}
                            </span>
                            {renderOrderDateTime(firstOrder)}
                          </div>

                          {/* Status Pemesanan & Status Bayar Wadah */}
                          <div className="flex items-center gap-1 shrink-0 flex-wrap">
                            {/* Status Pemesanan (Sekedar Status) */}
                            <span
                              className={`px-1.5 py-0.5 rounded-none text-[10px] font-bold flex items-center gap-1 border shadow-2xs select-none ${
                                groupOrderStatus === 'processing' || groupOrderStatus === 'partial_processing'
                                  ? 'bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border-blue-300 dark:border-blue-700'
                                  : groupOrderStatus === 'completed'
                                  ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700'
                                  : groupOrderStatus === 'cancelled'
                                  ? 'bg-red-50 text-red-800 dark:bg-red-950/60 dark:text-red-300 border-red-300 dark:border-red-800'
                                  : 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-300 dark:border-amber-700'
                              }`}
                              title={`Status Pemesanan: ${
                                groupOrderStatus === 'partial_processing'
                                  ? `${group.orders.filter(o => o.status === 'processing' || o.status === 'completed').length} dari ${group.orders.length} Toko Sedang Proses`
                                  : groupOrderStatus === 'processing'
                                  ? 'Sedang Diproses'
                                  : groupOrderStatus === 'completed'
                                  ? 'Selesai'
                                  : groupOrderStatus === 'cancelled'
                                  ? 'Dibatalkan'
                                  : 'Menunggu'
                              }`}
                            >
                              {groupOrderStatus === 'partial_processing' ? (
                                <>
                                  <Truck className="w-2.5 h-2.5 text-blue-600 dark:text-blue-400" />
                                  <span>{group.orders.filter(o => o.status === 'processing' || o.status === 'completed').length}/{group.orders.length} Proses</span>
                                </>
                              ) : groupOrderStatus === 'processing' ? (
                                <>
                                  <Truck className="w-2.5 h-2.5 text-blue-600 dark:text-blue-400" />
                                  <span>Sedang Proses</span>
                                </>
                              ) : groupOrderStatus === 'completed' ? (
                                <>
                                  <CheckCircle className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400" />
                                  <span>Selesai</span>
                                </>
                              ) : groupOrderStatus === 'cancelled' ? (
                                <>
                                  <X className="w-2.5 h-2.5 text-red-600 dark:text-red-400" />
                                  <span>Dibatalkan</span>
                                </>
                              ) : (
                                <>
                                  <Clock className="w-2.5 h-2.5 text-amber-600 dark:text-amber-400" />
                                  <span>Menunggu</span>
                                </>
                              )}
                            </span>

                            {/* Status Bayar Wadah Interaktif Tunggal (Bebas Duplikasi) */}
                            <button
                              type="button"
                              onClick={() => handleTogglePaymentStatus(firstOrder, group, !isAllPaid)}
                              disabled={updateStatusMutation.isPending}
                              title={isAllPaid ? 'Status: LUNAS (Klik untuk batalkan ke Belum Bayar)' : 'Status: BELUM BAYAR (Klik untuk tandai Lunas)'}
                              className={`px-2 py-0.5 rounded-none text-[10px] font-bold transition-all flex items-center gap-1 shadow-2xs cursor-pointer disabled:opacity-50 ${
                                isAllPaid
                                  ? 'bg-green-600 hover:bg-green-700 text-white'
                                  : isAnyWaiting
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 ring-1 ring-amber-300 hover:bg-amber-200 animate-pulse'
                                  : 'bg-red-100 hover:bg-red-200 text-red-700 dark:bg-red-900/40 dark:text-red-300 border border-red-300 dark:border-red-800'
                              }`}
                            >
                              {isAllPaid ? (
                                <>
                                  <CheckCircle className="w-2.5 h-2.5" />
                                  <span>Lunas</span>
                                </>
                              ) : isAnyWaiting ? (
                                <>
                                  <Clock className="w-2.5 h-2.5" />
                                  <span>Verifikasi</span>
                                </>
                              ) : (
                                <>
                                  <X className="w-2.5 h-2.5" />
                                  <span>Belum Bayar</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>

                        {/* Customer / Santri Info Box (Tampil 1 kali di atas wadah) */}
                        <div className="mt-1.5 pt-1 border-t border-dashed border-gray-100 dark:border-gray-800 text-xs space-y-0.5">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-bold text-gray-900 dark:text-white truncate flex items-center gap-1 min-w-0">
                              <User className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                              <span className="truncate">{santriName}</span>
                              <button
                                type="button"
                                onClick={() => handleOpenEditNotesModal(firstOrder, group.orders)}
                                className="text-gray-400 hover:text-green-600 dark:hover:text-green-400 p-0.5 rounded-none cursor-pointer transition-colors shrink-0"
                                title="Edit nama santri / kamar untuk pesanan ini"
                              >
                                <Edit2 className="w-3 h-3" />
                              </button>
                            </span>
                            <span className="text-[11px] font-bold text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 px-1.5 py-0.2 border border-gray-300 dark:border-gray-700 shrink-0">
                              📍 {santriRoom || '-'}
                            </span>
                          </div>
                          {group.user?.santri_dietary_notes && (
                            <div className="mt-1 px-2 py-0.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-[10px] font-bold text-amber-900 dark:text-amber-200">
                              ⚠️ Pantangan Santri: {group.user.santri_dietary_notes}
                            </div>
                          )}
                          <div className="flex items-center justify-between text-[10px] text-gray-500 dark:text-gray-400 pt-0.5 flex-wrap gap-1">
                            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                              <span className="truncate">Wali: {waliName}</span>
                              {waNumber && (
                                <a
                                  href={`https://wa.me/${waNumber}?text=${encodeURIComponent(waMessage)}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-none bg-emerald-50 hover:bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700 text-[10px] font-bold transition-all shadow-2xs hover:scale-102 shrink-0 cursor-pointer"
                                  title="Chat WhatsApp Wali Santri (Pesan konfirmasi otomatis)"
                                >
                                  <MessageCircle className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                  <span>{customerPhone}</span>
                                </a>
                              )}
                              {(santriLevel || santriClass) && (
                                <span className="inline-flex items-center px-1.5 py-0.2 rounded-none bg-green-50 dark:bg-green-950/60 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-800 text-[10px] font-bold">
                                  🎓 {santriLevel ? `${santriLevel} ` : ''}{santriClass ? `Kelas ${santriClass}` : ''}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1">
                              {/* Bukti Transfer Wadah (Tampil hanya jika sudah ada bukti) */}
                              {allPaymentProofs.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedProofs(allPaymentProofs.map(p => getStorageUrl(p)));
                                    setSelectedProofOrder(firstOrder);
                                  }}
                                  className="px-1.5 py-0.5 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300 hover:bg-indigo-100 rounded-none text-[10px] font-semibold flex items-center gap-1 border border-indigo-200 dark:border-indigo-800 cursor-pointer"
                                  title="Lihat berkas bukti transfer tersimpan"
                                >
                                  <ImageIcon className="w-3 h-3" /> Bukti ({allPaymentProofs.length})
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Info Struk & Catatan Kondisi AI (Hasil Ekstraksi Bukti Transfer AI Gemini) */}
                          {(ocr || allPaymentProofs.length > 0) && (
                            (() => {
                              const cardBorder = isShortage
                                ? 'bg-red-50/80 dark:bg-red-950/30 border-red-300 dark:border-red-800 text-red-950 dark:text-red-200'
                                : !transDate
                                ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800 text-amber-950 dark:text-amber-200'
                                : 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-950 dark:text-emerald-200';

                              return (
                                <div className={`mt-1.5 p-1.5 rounded-none border text-[10px] space-y-1 ${cardBorder}`}>
                                  <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                                    <span className="font-bold flex items-center gap-0.5">
                                      <span>🤖 Catatan AI:</span>
                                    </span>
                                    {detectedBank && (
                                      <span className="font-mono font-bold bg-white dark:bg-gray-900 px-1 border border-current">
                                        {detectedBank}
                                      </span>
                                    )}
                                    {detectedAmount !== null && (
                                      <span className="font-mono font-bold bg-white/70 dark:bg-gray-900/70 px-1 border border-current">
                                        Terbaca: Rp {detectedAmount.toLocaleString('id-ID')}
                                      </span>
                                    )}
                                    {isShortage && (
                                      <span className="bg-red-600 text-white px-1 py-0.2 font-bold animate-pulse text-[9.5px]">
                                        ⚠️ Kurang Rp {shortageAmount.toLocaleString('id-ID')}
                                      </span>
                                    )}
                                    {isOverpaid && (
                                      <span className="bg-blue-600 text-white px-1 py-0.2 font-bold text-[9.5px]">
                                        💡 Lebih Rp {overpaidAmount.toLocaleString('id-ID')}
                                      </span>
                                    )}
                                    {!isTransferReceipt ? (
                                      <span className="text-red-700 dark:text-red-400 font-bold bg-white dark:bg-gray-900 px-1 border border-red-300 dark:border-red-800">
                                        ⚠️ Bukan Struk Resmi
                                      </span>
                                    ) : transDate ? (
                                      <span className="font-mono">📅 {transDate}{transTime ? ` ${transTime}` : ''}</span>
                                    ) : (
                                      <span className="text-amber-700 dark:text-amber-400 font-bold bg-white dark:bg-gray-900 px-1 border border-amber-300 dark:border-amber-800">
                                        ⚠️ Tgl tidak tertera
                                      </span>
                                    )}
                                    {refNo && <span className="font-mono text-[9px] text-gray-500 dark:text-gray-400">Ref: {refNo}</span>}
                                  </div>

                                  <div className="text-[10px] leading-relaxed bg-white/70 dark:bg-gray-900/60 p-1 border border-current/20 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                                    <div>
                                      <strong>Kondisi Gambar/Bukti:</strong> {aiNoteText}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => handleOpenUploadPaymentModal(firstOrder)}
                                      className="px-1.5 py-0.5 bg-green-600 hover:bg-green-700 text-white rounded-none text-[9.5px] font-bold inline-flex items-center gap-1 shrink-0 self-start sm:self-auto shadow-2xs transition-colors cursor-pointer"
                                      title="Bantu unggah / ganti berkas bukti pembayaran baru"
                                    >
                                      <UploadCloud className="w-2.5 h-2.5" /> Bantu Upload Bukti
                                    </button>
                                  </div>
                                </div>
                              );
                            })()
                          )}

                          {/* Seksi Tampilan Catatan Kurir & Pesanan di Level Wadah Utama (Hanya jika ADA catatan) */}
                          {(() => {
                            const orderNotesList = Array.from(new Set(group.orders.map(o => o.order_notes?.trim()).filter(Boolean)));
                            // Jangan tampilkan custom_notes jika teksnya sama persis dengan order_notes agar tidak duplikat 2x
                            const customNotesList = Array.from(new Set(group.orders.map(o => o.custom_notes?.trim()).filter(Boolean)))
                              .filter(note => !orderNotesList.includes(note));
                            const adminNotesList = Array.from(new Set(group.orders.map(o => o.admin_notes?.trim()).filter(Boolean)));
                            const itemNotesList = group.orders.flatMap(o => (o.items || []).filter(it => it.notes).map(it => `${it.product?.name || 'Item'}: ${cleanItemNotes(it.notes)}`));
                            const hasCourierSpecificNote = customNotesList.length > 0 || adminNotesList.length > 0 || itemNotesList.length > 0;
                            const hasAnyCourierNote = orderNotesList.length > 0 || hasCourierSpecificNote;

                            if (!hasAnyCourierNote) return null;

                            return (
                              <div className="mt-1.5 p-1.5 bg-amber-50/90 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-[10.5px] text-amber-950 dark:text-amber-200 space-y-1">
                                {orderNotesList.length > 0 && (
                                  <div className="p-1.5 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800 text-emerald-950 dark:text-emerald-200 space-y-0.5 mb-1">
                                    <div className="flex items-center gap-1 font-bold text-emerald-900 dark:text-emerald-300 text-[10.5px] border-b border-emerald-200 dark:border-emerald-800 pb-0.5">
                                      <span>💌</span>
                                      <span>Pesan & Doa untuk Santri (Tercetak di Struk):</span>
                                    </div>
                                    {orderNotesList.map((note, nIdx) => (
                                      <div key={nIdx} className="font-semibold italic break-words flex items-start gap-1 text-emerald-950 dark:text-emerald-100">
                                        <span>"{note}"</span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {hasCourierSpecificNote && (
                                  <>
                                    <div className="flex items-center gap-1 font-bold text-amber-900 dark:text-amber-300 text-[10.5px] border-b border-amber-200 dark:border-amber-800 pb-0.5">
                                      <Truck className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
                                      <span>Catatan Pengantaran Kurir:</span>
                                    </div>
                                    {customNotesList.length > 0 && (
                                      <div className="space-y-0.5">
                                        {customNotesList.map((note, nIdx) => (
                                          <div key={nIdx} className="font-semibold break-words flex items-start gap-1 text-gray-900 dark:text-gray-100">
                                            <span className="text-amber-600 shrink-0">📌</span>
                                            <span>{note}</span>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                    {adminNotesList.length > 0 && (
                                      <div className="text-[10px] text-amber-800 dark:text-amber-300 break-words flex items-start gap-1">
                                        <span className="text-blue-600 dark:text-blue-400 shrink-0">ℹ️</span>
                                        <span><strong>Internal Admin:</strong> {adminNotesList.join(' • ')}</span>
                                      </div>
                                    )}
                                    {itemNotesList.length > 0 && (
                                      <div className="text-[10px] text-gray-700 dark:text-gray-300 break-words flex items-start gap-1 pt-0.5 border-t border-amber-200/60 dark:border-amber-800/60">
                                        <span className="shrink-0">📝</span>
                                        <span><strong>Catatan Item:</strong> {itemNotesList.join('; ')}</span>
                                      </div>
                                    )}
                                  </>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      </div>

                      {/* 2. Daftar Pesanan Tiap Toko (Collapsible / Minimized by Default) */}
                      {(() => {
                        const isGroupExpanded = !!expandedGroupOrders[group.key];
                        const tokoNames = group.orders.map(o => o.canteen?.name || `Kantin #${o.canteen_id}`).join(', ');

                        return (
                          <div className="border border-gray-200/90 dark:border-gray-700/80 rounded-none bg-gray-50/70 dark:bg-gray-800/40 shadow-2xs">
                            {/* Tombol Header Accordion Rincian Pesanan Toko */}
                            <button
                              type="button"
                              onClick={() => toggleExpandGroupOrders(group.key)}
                              className="w-full px-2 py-1.5 flex items-center justify-between text-left hover:bg-gray-100 dark:hover:bg-gray-800/80 transition-colors cursor-pointer select-none"
                              title={isGroupExpanded ? 'Tutup rincian pesanan toko' : 'Klik untuk membuka rincian toko & pesanan'}
                            >
                              <div className="flex items-center gap-1.5 min-w-0 pr-1">
                                <Store className="w-3.5 h-3.5 text-gray-500 dark:text-gray-400 shrink-0" />
                                <span className="text-[11px] font-bold text-gray-800 dark:text-gray-200 uppercase tracking-wider shrink-0">
                                  Rincian Pesanan ({group.orders.length} Toko • {totalItemsCount} Item)
                                </span>
                                {!isGroupExpanded && (
                                  <span className="text-[10px] text-gray-500 dark:text-gray-400 font-normal truncate hidden xs:inline">
                                    : {tokoNames}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1 shrink-0 text-emerald-700 dark:text-emerald-400 font-bold text-[10.5px]">
                                <span>{isGroupExpanded ? 'Tutup Rincian' : 'Buka Rincian'}</span>
                                <ChevronDown
                                  className={`w-3.5 h-3.5 transition-transform duration-200 ${
                                    isGroupExpanded ? 'rotate-180 text-emerald-600' : 'text-gray-400'
                                  }`}
                                />
                              </div>
                            </button>

                            {/* Konten Daftar Toko (Hanya Tampil Saat Dibuka / Expand) */}
                            {isGroupExpanded && (
                              <div className="p-2 pt-1.5 space-y-2 border-t border-gray-200 dark:border-gray-700/80 bg-white/60 dark:bg-gray-900/60 animate-in fade-in duration-150">
                                {group.orders.map((order) => {
                          const orderTotal = parseFloat(order.total_price || 0);
                          const deliveryFee = parseFloat(order.delivery_fee || 0);
                          const adminFee = parseFloat(order.admin_fee || 0);
                          const productSubtotal = Math.max(0, orderTotal - deliveryFee - adminFee);
                          return (
                            <div
                              key={order.id}
                              className="bg-gray-50/80 dark:bg-gray-800/40 border border-gray-200 dark:border-gray-700/80 rounded-none p-2 space-y-1.5 shadow-2xs"
                            >
                              {/* Header Toko & Status */}
                              <div className="flex items-center justify-between gap-1 flex-wrap pb-1 border-b border-gray-200 dark:border-gray-700/60">
                                <div className="flex items-center gap-1 min-w-0">
                                  <span className="text-[11px] font-bold text-gray-900 dark:text-white truncate">
                                    🏪 {order.canteen?.name || `Kantin #${order.canteen_id}`}
                                  </span>
                                  <span className="text-[10px] font-mono text-gray-500 dark:text-gray-400">
                                    #{order.id}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setTransferCustomOrder(order)}
                                    title="Klik untuk atur / oper kurir pesanan ini (Admin / Super Admin)"
                                    className={`font-bold flex items-center gap-1 text-[9.5px] px-1.5 py-0.5 border rounded-none cursor-pointer transition-colors ${
                                      order.courier?.name
                                        ? 'text-green-800 dark:text-green-300 bg-green-50 hover:bg-green-100 dark:bg-green-950/50 dark:hover:bg-green-900/60 border-green-300 dark:border-green-700'
                                        : 'text-amber-800 dark:text-amber-300 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 dark:hover:bg-amber-900/60 border-amber-300 dark:border-amber-700'
                                    }`}
                                  >
                                    <ArrowRightLeft className={`w-2.5 h-2.5 ${order.courier?.name ? 'text-green-600 dark:text-green-400' : 'text-amber-600 dark:text-amber-400'}`} />
                                    <span>{order.courier?.name || 'Pilih Kurir'}</span>
                                    {Number(order.courier_transfers_count) > 0 && (
                                      <span className="px-1 bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-mono text-[9px]">
                                        {order.courier_transfers_count}x
                                      </span>
                                    )}
                                  </button>
                                </div>

                                {/* Badge Status Toko (Clickable untuk Edit) */}
                                <button
                                  type="button"
                                  onClick={() => handleOpenChangeStatusModal(order)}
                                  title="Klik untuk ubah status pesanan toko ini"
                                  className={`px-1.5 py-0.5 rounded-none text-[10px] font-bold transition-all hover:scale-105 active:scale-95 cursor-pointer ${
                                    order.status === 'completed'
                                      ? 'bg-green-100 text-green-800 dark:bg-green-950/60 dark:text-green-300 border border-green-200 dark:border-green-800'
                                      : order.status === 'processing'
                                      ? 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
                                      : order.status === 'cancelled'
                                      ? 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300 border border-red-200 dark:border-red-800'
                                      : 'bg-gray-200 text-gray-800 dark:bg-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-600'
                                  }`}
                                >
                                  {order.status === 'completed'
                                    ? '✅ Selesai'
                                    : order.status === 'processing'
                                    ? '🚚 Proses'
                                    : order.status === 'cancelled'
                                    ? '❌ Batal'
                                    : '⏳ Pending'}
                                </button>
                              </div>

                              {/* Items List Toko (Langsung Ditampilkan Saat Rincian Pesanan Dibuka) */}
                              <div className="border border-gray-200/80 dark:border-gray-700/80 bg-white dark:bg-gray-900 rounded-none overflow-hidden">
                                {/* Header Rincian Produk */}
                                <div className="px-2 py-1 bg-gray-50/70 dark:bg-gray-800/50 flex items-center gap-1.5 border-b border-gray-100 dark:border-gray-800">
                                  <Package className="w-3.5 h-3.5 text-gray-500 dark:text-gray-400 shrink-0" />
                                  <span className="text-[11px] font-bold text-gray-900 dark:text-white">
                                    Rincian Produk ({order.items?.length || 1} Item):
                                  </span>
                                </div>

                                {/* Konten Rincian Produk */}
                                <div className="p-1.5 pt-1 space-y-0.5 text-xs bg-white dark:bg-gray-900">
                                  {order.custom_notes && (order.is_custom || (order.custom_notes.trim() !== order.order_notes?.trim() && !group.orders.some(o => o.order_notes?.trim() === order.custom_notes?.trim()))) && (
                                    <div className="text-[10px] font-medium text-purple-800 dark:text-purple-300 pb-0.5 border-b border-purple-100 dark:border-purple-900/40">
                                      ✨ {order.custom_notes}
                                    </div>
                                  )}
                                    {order.price_history?.found && (
                                      <div className="text-[10px] text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 px-2 py-1 border border-amber-300 dark:border-amber-800 flex items-start gap-1.5 my-1 rounded-none shadow-2xs">
                                        <span className="shrink-0 text-amber-600 dark:text-amber-400 font-bold">💡</span>
                                        <span className="break-words">
                                          <strong>Catatan sistem:</strong> {order.price_history.system_note || `Barang ini terakhir dibeli seharga ${order.price_history.formatted_price} pada ${order.price_history.formatted_date}.`}
                                        </span>
                                      </div>
                                    )}
                                  {order.admin_notes && (
                                    <div className="text-[10px] font-semibold text-amber-900 dark:text-amber-200 bg-amber-50/80 dark:bg-amber-950/60 p-1 border border-amber-200 dark:border-amber-800 flex items-start justify-between gap-1">
                                      <div className="flex items-start gap-1 min-w-0">
                                        <FileText className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                                        <span className="break-words"><strong>Catatan:</strong> {order.admin_notes}</span>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => handleOpenEditNotesModal(order)}
                                        className="text-[9.5px] text-amber-700 dark:text-amber-300 hover:underline shrink-0 font-bold ml-1 cursor-pointer"
                                      >
                                        Edit
                                      </button>
                                    </div>
                                  )}
                                  {order.items && order.items.length > 0 ? (
                                    order.items.map((item) => (
                                      <div key={item.id} className="flex justify-between items-center text-[10.5px]">
                                        <span className="text-gray-700 dark:text-gray-300 truncate pr-2 flex items-center gap-1">
                                          <strong className="text-gray-900 dark:text-white font-bold">{item.quantity}x</strong> {item.product?.name || 'Produk'}
                                          {item.notes && (
                                            <span className="text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/60 px-1 py-0.2 border border-amber-300 dark:border-amber-800 italic text-[9.5px] font-semibold rounded-none shrink-0">
                                              📝 {cleanItemNotes(item.notes)}
                                            </span>
                                          )}
                                        </span>
                                        <span className="font-bold text-gray-900 dark:text-white shrink-0 font-mono">
                                          Rp {parseFloat(item.subtotal).toLocaleString('id-ID')}
                                        </span>
                                      </div>
                                    ))
                                  ) : (
                                    <div className="flex justify-between items-center text-[10.5px] text-gray-500">
                                      <span className="font-semibold text-purple-700 dark:text-purple-300">1x Pesanan Khusus</span>
                                      <span className="font-bold text-gray-900 dark:text-white font-mono">
                                        Rp {parseFloat(order.total_price || 0).toLocaleString('id-ID')}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              </div>

                              {/* Bukti Khusus Toko Ini (Struk & Antar) */}
                              <div className="flex gap-1 flex-wrap items-center">
                                {order.proof_of_purchase && order.proof_of_purchase.length > 0 && (
                                  <button
                                    onClick={() => {
                                      const proofs = Array.isArray(order.proof_of_purchase)
                                        ? order.proof_of_purchase.map((p) => getStorageUrl(p))
                                        : [getStorageUrl(order.proof_of_purchase)];
                                      setSelectedProofs(proofs);
                                    }}
                                    className="px-1.5 py-0.5 bg-purple-50 text-purple-700 dark:bg-purple-950/40 dark:text-purple-300 hover:bg-purple-100 rounded-none text-[9.5px] font-semibold flex items-center gap-1 border border-purple-200 dark:border-purple-800 cursor-pointer"
                                  >
                                    <ImageIcon className="w-2.5 h-2.5" /> Struk Toko
                                  </button>
                                )}
                                {order.proof_of_delivery && order.proof_of_delivery.length > 0 && (
                                  <button
                                    onClick={() => {
                                      const proofs = Array.isArray(order.proof_of_delivery)
                                        ? order.proof_of_delivery.map((p) => getStorageUrl(p))
                                        : [getStorageUrl(order.proof_of_delivery)];
                                      setSelectedProofs(proofs);
                                    }}
                                    className="px-1.5 py-0.5 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 hover:bg-blue-100 rounded-none text-[9.5px] font-semibold flex items-center gap-1 border border-blue-200 dark:border-blue-800 cursor-pointer"
                                  >
                                    <ImageIcon className="w-2.5 h-2.5" /> Bukti Antar
                                  </button>
                                )}
                              </div>

                              {/* Subtotal Toko & Rincian Lengkap untuk Superadmin */}
                              <div className="pt-1.5 border-t border-gray-200 dark:border-gray-700/60 space-y-1">
                                <div className="bg-white/90 dark:bg-gray-900/80 p-1.5 border border-gray-200 dark:border-gray-700 rounded-none text-[10.5px] flex items-center justify-between flex-wrap gap-1">
                                  <div className="flex items-center gap-1.5 flex-wrap text-gray-600 dark:text-gray-300">
                                    <span>Produk: <strong className="text-gray-900 dark:text-white font-mono font-bold">Rp {productSubtotal.toLocaleString('id-ID')}</strong></span>
                                    <span className="text-gray-300 dark:text-gray-600">•</span>
                                    <span>Ongkir: <strong className="text-blue-600 dark:text-blue-400 font-mono font-bold">Rp {deliveryFee.toLocaleString('id-ID')}</strong></span>
                                    <span className="text-gray-300 dark:text-gray-600">•</span>
                                    <span>Admin: <strong className="text-purple-600 dark:text-purple-400 font-mono font-bold">Rp {adminFee.toLocaleString('id-ID')}</strong></span>
                                  </div>
                                  <div className="flex items-baseline gap-1">
                                    <span className="text-[10px] text-gray-500 font-medium">Subtotal Toko:</span>
                                    <span className="text-xs font-black text-green-700 dark:text-green-400 font-mono">
                                      Rp {orderTotal.toLocaleString('id-ID')}
                                    </span>
                                    <span className="text-[9px] text-gray-400 font-mono">
                                      ({order.items?.length || 0} Item)
                                    </span>
                                  </div>
                                </div>

                                {/* Tombol Aksi Lengkap Toko Ini (Kompak dengan Dropdown Menu) */}
                                <div className="flex items-center justify-between gap-1 w-full pt-0.5">
                                  <div className="flex items-center gap-1 flex-1 min-w-0">
                                    {order.status === 'pending' && (
                                      <button
                                        type="button"
                                        onClick={() => handleProceedOrder(order)}
                                        disabled={updateStatusMutation.isPending || batchUpdateStatusMutation.isPending}
                                        className="h-6.5 px-2 bg-green-600 hover:bg-green-700 active:scale-95 text-white rounded-none text-[10px] font-bold transition-all flex items-center gap-1 shadow-2xs shrink-0 cursor-pointer disabled:opacity-50"
                                        title="Lanjutkan pesanan toko ini ke proses pengantaran kurir"
                                      >
                                        <CheckCircle className="w-2.5 h-2.5" />
                                        <span>Lanjutkan</span>
                                      </button>
                                    )}
                                    {order.is_custom && (
                                      <button
                                        type="button"
                                        onClick={() => handleOpenSetPriceModal(order)}
                                        className="h-6.5 px-2 bg-purple-600 hover:bg-purple-700 active:scale-95 text-white rounded-none text-[10px] font-bold transition-all flex items-center gap-1 shadow-2xs shrink-0 cursor-pointer"
                                        title="Tentukan / ubah harga pesanan khusus ini"
                                      >
                                        <Tag className="w-2.5 h-2.5" />
                                        <span>{parseFloat(order.total_price || 0) === 0 ? 'Set Harga' : 'Edit Harga'}</span>
                                      </button>
                                    )}
                                    {order.is_custom && (
                                      <button
                                        type="button"
                                        onClick={() => handleTriggerDeliveryProofUpload(order)}
                                        disabled={uploadDeliveryProofMutation.isPending}
                                        className="h-6.5 px-2 bg-green-700 hover:bg-green-800 active:scale-95 text-white rounded-none text-[10px] font-bold transition-all flex items-center gap-1 shadow-2xs shrink-0 cursor-pointer disabled:opacity-50"
                                        title="Unggah foto bukti pengantaran pesanan khusus"
                                      >
                                        <UploadCloud className="w-2.5 h-2.5" />
                                        <span>+ Bukti Antar</span>
                                      </button>
                                    )}
                                  </div>

                                  {/* Dropdown Menu Aksi Toko */}
                                  <div className="relative shrink-0" data-dropdown-container="true">
                                    <button
                                      type="button"
                                      onClick={() => setOpenOrderActionDropdown(openOrderActionDropdown === order.id ? null : order.id)}
                                      className="h-6.5 px-2 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 border border-gray-300 dark:border-gray-700 rounded-none text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
                                      title="Buka menu aksi toko ini"
                                    >
                                      <span>Menu Toko</span>
                                      <ChevronDown className={`w-3 h-3 transition-transform ${openOrderActionDropdown === order.id ? 'rotate-180' : ''}`} />
                                    </button>

                                    {openOrderActionDropdown === order.id && (
                                      <div className="absolute right-0 bottom-full mb-1 z-50 w-52 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 shadow-xl rounded-none py-1 animate-in fade-in zoom-in-95 duration-100 text-xs">
                                        {order.is_custom && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setOpenOrderActionDropdown(null);
                                              handleOpenSetPriceModal(order);
                                            }}
                                            className="w-full text-left px-3 py-1.5 hover:bg-purple-50 dark:hover:bg-purple-950/40 text-purple-700 dark:text-purple-300 font-bold flex items-center gap-2 cursor-pointer border-b border-gray-100 dark:border-gray-800"
                                          >
                                            <Tag className="w-3.5 h-3.5 text-purple-600" />
                                            <span>{parseFloat(order.total_price || 0) === 0 ? 'Set Harga Pesanan' : 'Ubah Harga Pesanan'}</span>
                                          </button>
                                        )}

                                        {order.is_custom && order.status !== 'completed' && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setOpenOrderActionDropdown(null);
                                              setTransferCustomOrder(order);
                                            }}
                                            className="w-full text-left px-3 py-1.5 hover:bg-green-50 dark:hover:bg-green-950/40 text-green-700 dark:text-green-300 flex items-center gap-2 cursor-pointer font-bold border-b border-gray-100 dark:border-gray-800"
                                          >
                                            <ArrowRightLeft className="w-3.5 h-3.5 text-green-600" />
                                            <span>Oper / Pindah Kurir (Khusus)</span>
                                          </button>
                                        )}

                                        <button
                                          type="button"
                                          onClick={() => {
                                            setOpenOrderActionDropdown(null);
                                            handleOpenChangeStatusModal(order);
                                          }}
                                          className="w-full text-left px-3 py-1.5 hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-200 flex items-center gap-2 cursor-pointer font-medium"
                                        >
                                          <RotateCcw className="w-3.5 h-3.5 text-blue-600" />
                                          <span>Edit Status / Kurir / Jadwal</span>
                                        </button>

                                        <button
                                          type="button"
                                          onClick={() => {
                                            setOpenOrderActionDropdown(null);
                                            handleOpenChangeStatusModal(order, 'processing', 'tomorrow');
                                          }}
                                          className="w-full text-left px-3 py-1.5 hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-200 flex items-center gap-2 cursor-pointer font-medium"
                                        >
                                          <Calendar className="w-3.5 h-3.5 text-amber-600" />
                                          <span>Jadwalkan ke Besok</span>
                                        </button>

                                        <button
                                          type="button"
                                          onClick={() => {
                                            setOpenOrderActionDropdown(null);
                                            handleOpenUploadPaymentModal(order);
                                          }}
                                          className="w-full text-left px-3 py-1.5 hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-200 flex items-center gap-2 cursor-pointer font-medium"
                                        >
                                          <UploadCloud className="w-3.5 h-3.5 text-emerald-600" />
                                          <span>Unggah Bukti Bayar</span>
                                        </button>

                                        <button
                                          type="button"
                                          onClick={() => {
                                            setOpenOrderActionDropdown(null);
                                            handlePrintSingleReceipt(order);
                                          }}
                                          className="w-full text-left px-3 py-1.5 hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-200 flex items-center gap-2 cursor-pointer font-medium"
                                        >
                                          <Printer className="w-3.5 h-3.5 text-amber-600" />
                                          <span>Cetak Struk Toko Ini</span>
                                        </button>

                                        {order.status !== 'cancelled' && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setOpenOrderActionDropdown(null);
                                              setOrderToCancel(order);
                                              setCancelReason('');
                                            }}
                                            className="w-full text-left px-3 py-1.5 hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 dark:text-red-400 flex items-center gap-2 cursor-pointer font-medium border-t border-gray-100 dark:border-gray-800"
                                          >
                                            <X className="w-3.5 h-3.5" />
                                            <span>Batalkan Pesanan Toko</span>
                                          </button>
                                        )}

                                        <button
                                          type="button"
                                          onClick={() => {
                                            setOpenOrderActionDropdown(null);
                                            setOrderToDelete(order);
                                          }}
                                          className="w-full text-left px-3 py-1.5 hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 dark:text-red-400 flex items-center gap-2 cursor-pointer font-medium border-t border-gray-100 dark:border-gray-800"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                          <span>Hapus ke Kotak Sampah</span>
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>

                    {/* 3. Footer Wadah: Ringkasan Total Rinci Superadmin */}
                    <div className="p-2 sm:p-2.5 bg-gray-100/70 dark:bg-gray-800/60 border-t border-gray-200 dark:border-gray-700 space-y-1.5">
                      {/* Baris Informasi Akumulasi Wadah */}
                      <div className="space-y-1">
                        <div className="text-[10px] text-gray-500 dark:text-gray-400 flex items-center justify-between flex-wrap gap-1">
                          <span className="font-bold uppercase tracking-wider">
                            Akumulasi Wadah ({group.orders.length} Toko • {totalItemsCount} Item):
                          </span>
                          <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
                            <span>Produk: <strong className="font-mono text-gray-800 dark:text-gray-200 font-bold">Rp {totalProducts.toLocaleString('id-ID')}</strong></span>
                            <span>•</span>
                            <span className="text-blue-700 dark:text-blue-300">Ongkir: <strong className="font-mono font-bold">Rp {totalDeliveryFee.toLocaleString('id-ID')}</strong></span>
                            <span>•</span>
                            <span className="text-purple-700 dark:text-purple-300">Admin: <strong className="font-mono font-bold">Rp {totalAdminFee.toLocaleString('id-ID')}</strong></span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-700 px-2 py-1 rounded-none">
                          <span className="text-[10px] sm:text-[11px] font-bold text-emerald-900 dark:text-emerald-300 uppercase tracking-wider">
                            Grand Total Wadah:
                          </span>
                          <span className="font-mono text-xs sm:text-sm font-black text-green-700 dark:text-green-400">
                            Rp {grandTotal.toLocaleString('id-ID')}
                          </span>
                        </div>
                      </div>

                      {/* Tombol Aksi Footer Wadah (Kompak dengan Dropdown Menu) */}
                      <div className="flex items-center justify-between gap-1 w-full pt-0.5">
                        <div className="flex items-center gap-1 flex-1 min-w-0">
                          {group.orders.some(o => o.status === 'pending') && (
                            <button
                              type="button"
                              onClick={() => handleProceedGroup(group)}
                              disabled={batchUpdateStatusMutation.isPending || updateStatusMutation.isPending}
                              className="h-7 px-2.5 bg-green-600 hover:bg-green-700 active:scale-95 text-white rounded-none text-[10px] sm:text-[11px] font-bold flex items-center justify-center gap-1 transition-all shadow-2xs cursor-pointer disabled:opacity-50 shrink-0 whitespace-nowrap"
                              title="Lanjutkan semua pesanan pending dalam wadah ini ke kurir"
                            >
                              <CheckCircle className="w-3 h-3 shrink-0" />
                              <span>Lanjutkan Wadah</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => handlePrintGroupReceipt(group)}
                            className="h-7 px-2.5 bg-amber-600 hover:bg-amber-700 text-white rounded-none text-[10px] sm:text-[11px] font-bold flex items-center justify-center gap-1 transition-colors shadow-2xs cursor-pointer shrink-0 whitespace-nowrap"
                            title={isMultiStore ? "Cetak struk gabungan semua toko dalam wadah ini" : "Cetak struk pesanan ini"}
                          >
                            <Printer className="w-3 h-3 shrink-0" />
                            <span>Struk</span>
                          </button>
                        </div>

                        {/* Dropdown Menu Aksi Wadah / Per Pesanan */}
                        <div className="relative shrink-0" data-dropdown-container="true">
                          <button
                            type="button"
                            onClick={() => setOpenGroupActionDropdown(openGroupActionDropdown === group.key ? null : group.key)}
                            className="h-7 px-2.5 bg-blue-50 hover:bg-blue-100 text-blue-800 dark:bg-blue-950/40 dark:text-blue-300 border border-blue-200 dark:border-blue-800 rounded-none text-[10px] sm:text-[11px] font-bold flex items-center justify-center gap-1 transition-colors shadow-2xs cursor-pointer shrink-0 whitespace-nowrap"
                            title="Menu Aksi Seluruh Pesanan di Wadah Ini"
                          >
                            <RotateCcw className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                            <span>Menu Pesanan</span>
                            <ChevronDown className={`w-3 h-3 transition-transform ${openGroupActionDropdown === group.key ? 'rotate-180' : ''}`} />
                          </button>

                          {openGroupActionDropdown === group.key && (
                            <div className="absolute right-0 bottom-full mb-1 z-50 w-60 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 shadow-xl rounded-none py-1 animate-in fade-in zoom-in-95 duration-100 text-xs">
                              {/* 1. Edit Catatan Kurir & Data Santri */}
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenGroupActionDropdown(null);
                                  handleOpenEditNotesModal(firstOrder, group.orders);
                                }}
                                className="w-full text-left px-3 py-1.5 hover:bg-amber-50 dark:hover:bg-amber-950/40 text-amber-800 dark:text-amber-300 flex items-center gap-2 cursor-pointer font-bold border-b border-gray-100 dark:border-gray-800"
                              >
                                <FileText className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                <span>Edit Catatan Kurir & Santri</span>
                              </button>

                              {/* 2. Unggah / Tambah Bukti Bayar */}
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenGroupActionDropdown(null);
                                  handleOpenUploadPaymentModal(firstOrder);
                                }}
                                className="w-full text-left px-3 py-1.5 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 flex items-center gap-2 cursor-pointer font-medium"
                              >
                                <UploadCloud className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                <span>{allPaymentProofs.length > 0 ? '+ Tambah Bukti Bayar' : 'Unggah Bukti Bayar'}</span>
                              </button>

                              {/* 3. Lihat Bukti Transfer (Jika Ada) */}
                              {allPaymentProofs.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenGroupActionDropdown(null);
                                    setSelectedProofs(allPaymentProofs.map(p => getStorageUrl(p)));
                                    setSelectedProofOrder(firstOrder);
                                  }}
                                  className="w-full text-left px-3 py-1.5 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 flex items-center gap-2 cursor-pointer font-medium"
                                >
                                  <ImageIcon className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                                  <span>Lihat Bukti Transfer ({allPaymentProofs.length})</span>
                                </button>
                              )}

                              {/* 4. Ubah Status Wadah */}
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenGroupActionDropdown(null);
                                  handleOpenGroupChangeStatusModal(group);
                                }}
                                className="w-full text-left px-3 py-1.5 hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-200 flex items-center gap-2 cursor-pointer font-medium border-t border-gray-100 dark:border-gray-800"
                              >
                                <RotateCcw className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                                <span>Ubah Status Wadah (1 Kesatuan)</span>
                              </button>

                              {/* 5. Cetak Struk Gabungan Wadah */}
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenGroupActionDropdown(null);
                                  handlePrintGroupReceipt(group);
                                }}
                                className="w-full text-left px-3 py-1.5 hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-200 flex items-center gap-2 cursor-pointer font-medium"
                              >
                                <Printer className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                <span>Cetak Struk Gabungan Wadah</span>
                              </button>

                              {/* 6. Tandai / Batal Lunas */}
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenGroupActionDropdown(null);
                                  const isAllPaid = group.orders.every(o => o.payment_status === 'paid');
                                  handleTogglePaymentStatus(group.orders[0], group, !isAllPaid);
                                }}
                                className="w-full text-left px-3 py-1.5 hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-200 flex items-center gap-2 cursor-pointer font-medium border-t border-gray-100 dark:border-gray-800"
                              >
                                <CreditCard className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                <span>
                                  {group.orders.every(o => o.payment_status === 'paid')
                                    ? 'Batalkan Status Lunas Wadah'
                                    : 'Tandai Lunas Seluruh Wadah'}
                                </span>
                              </button>

                              {/* 8. Hapus Seluruh Pesanan Wadah */}
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenGroupActionDropdown(null);
                                  setGroupToDelete(group);
                                }}
                                className="w-full text-left px-3 py-1.5 hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 dark:text-red-400 flex items-center gap-2 cursor-pointer font-medium border-t border-gray-100 dark:border-gray-800"
                              >
                                <Trash2 className="w-3.5 h-3.5 text-red-500 shrink-0" />
                                <span>Hapus Seluruh Pesanan Wadah</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
        </div>
      )}

      {/* TAB 2: REKAPITULASI & STATISTIK */}
      {activeTab === 'recap' && (
        <div className="space-y-1.5 sm:space-y-2">
          {/* Header Ringkasan Periode Aktif */}
          <div className="bg-white dark:bg-gray-900 p-1.5 sm:p-2 rounded-none shadow-xs border border-gray-200 dark:border-gray-800 flex flex-wrap items-center justify-between gap-1.5">
            <h2 className="text-xs sm:text-sm font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-green-600 shrink-0" />
              <span className="truncate">Rekapitulasi Penjualan & Keuangan ({getFilterLabel()})</span>
            </h2>
            <div className="flex items-center gap-1.5 ml-auto">
              <button
                type="button"
                onClick={() => exportRecapToDriveMutation.mutate()}
                disabled={exportRecapToDriveMutation.isPending || isLoadingRecap}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 active:bg-emerald-900 text-white text-[11px] font-bold rounded-none shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
                title="Ekspor laporan rekap ini langsung ke Google Drive folder 04_laporan_keuangan"
              >
                {exportRecapToDriveMutation.isPending ? (
                  <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
                ) : (
                  <HardDrive className="w-3 h-3 shrink-0" />
                )}
                <span>{exportRecapToDriveMutation.isPending ? 'Mengekspor...' : 'Ekspor ke Drive'}</span>
              </button>
              <button
                type="button"
                onClick={() => refetchRecap()}
                className="flex items-center gap-1 text-[11px] text-green-600 dark:text-green-400 hover:underline font-semibold"
              >
                <RefreshCw className={`w-3 h-3 ${isFetchingRecap ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Refresh Rekap</span>
              </button>
            </div>
          </div>

          {isLoadingRecap ? (
            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 shadow-xs">
              <LoadingSpinner 
                text="Memuat Rekapitulasi Admin..." 
                subtext="Menghitung total transaksi, laba, dan data toko" 
                minHeight="min-h-[160px]"
              />
            </div>
          ) : (
            <>
              {/* Metric Cards - Ultra Dense (Terpisah Hari Ini dan Pindahan jika ada) */}
              {(() => {
                const hasPindahan = Boolean(recapData?.summary?.has_pindahan);
                const hasCustom = Boolean(recapData?.summary?.has_custom);
                const customSummary = recapData?.summary?.custom_summary || {
                  total_orders: recapData?.summary?.custom_orders_count || 0,
                  total_products: recapData?.summary?.custom_products || 0,
                  total_hpp: recapData?.summary?.custom_hpp || 0,
                  total_profit: recapData?.summary?.custom_profit || 0,
                  total_delivery_fee: recapData?.summary?.custom_delivery_fee || 0,
                  total_courier_net_delivery_fee: recapData?.summary?.custom_delivery_fee || 0,
                  total_courier_cut_to_admin: 0,
                  total_delivery_discount: 0,
                  total_admin_fee: recapData?.summary?.custom_admin_fee || 0,
                  total_base_admin_fee: recapData?.summary?.custom_admin_fee || 0,
                  total_voucher_discount: 0,
                  net_admin_fee: recapData?.summary?.custom_admin_fee || 0,
                  grand_total: recapData?.summary?.custom_grand_total || 0,
                };
                const todaySummary = recapData?.summary?.today_summary || {
                  total_orders: recapData?.summary?.today_orders_count ?? recapData?.summary?.total_orders,
                  total_products: recapData?.summary?.today_products ?? recapData?.summary?.total_products,
                  total_hpp: recapData?.summary?.today_hpp ?? (recapData?.summary?.total_hpp - (recapData?.summary?.pindahan_hpp || 0)),
                  total_profit: recapData?.summary?.today_profit ?? recapData?.summary?.total_profit,
                  total_delivery_fee: recapData?.summary?.today_delivery_fee ?? recapData?.summary?.total_delivery_fee,
                  total_courier_net_delivery_fee: recapData?.summary?.today_courier_net_delivery_fee ?? recapData?.summary?.total_courier_net_delivery_fee ?? recapData?.summary?.total_delivery_fee,
                  total_courier_cut_to_admin: recapData?.summary?.today_courier_cut_to_admin ?? recapData?.summary?.total_courier_cut_to_admin,
                  total_delivery_discount: recapData?.summary?.today_delivery_discount ?? recapData?.summary?.total_delivery_discount,
                  total_admin_fee: recapData?.summary?.today_admin_fee ?? recapData?.summary?.total_admin_fee,
                  total_base_admin_fee: recapData?.summary?.today_base_admin_fee ?? recapData?.summary?.total_base_admin_fee,
                  total_voucher_discount: recapData?.summary?.today_voucher_discount ?? recapData?.summary?.total_voucher_discount,
                  net_admin_fee: recapData?.summary?.today_net_admin_fee ?? recapData?.summary?.net_admin_fee,
                  grand_total: recapData?.summary?.today_grand_total ?? recapData?.summary?.grand_total,
                };

                const pindahanSummary = recapData?.summary?.pindahan_summary || {
                  total_orders: recapData?.summary?.pindahan_orders_count || 0,
                  total_products: recapData?.summary?.pindahan_products || 0,
                  total_hpp: recapData?.summary?.pindahan_hpp || 0,
                  total_profit: recapData?.summary?.pindahan_profit || 0,
                  total_delivery_fee: recapData?.summary?.pindahan_delivery_fee || 0,
                  total_courier_net_delivery_fee: recapData?.summary?.pindahan_courier_net_delivery_fee || recapData?.summary?.pindahan_delivery_fee || 0,
                  total_courier_cut_to_admin: recapData?.summary?.pindahan_courier_cut_to_admin || 0,
                  total_delivery_discount: recapData?.summary?.pindahan_delivery_discount || 0,
                  total_admin_fee: recapData?.summary?.pindahan_admin_fee || 0,
                  total_base_admin_fee: recapData?.summary?.pindahan_base_admin_fee || 0,
                  total_voucher_discount: recapData?.summary?.pindahan_voucher_discount || 0,
                  net_admin_fee: recapData?.summary?.pindahan_net_admin_fee || 0,
                  grand_total: recapData?.summary?.pindahan_grand_total || 0,
                };

                const renderCardsGrid = (s, isPind = false, label = null) => (
                  <div className={`space-y-1.5 ${isPind ? 'p-2 sm:p-2.5 bg-amber-50/40 dark:bg-amber-950/20 border-2 border-amber-300 dark:border-amber-700/80 rounded-none' : ''}`}>
                    {label && (
                      <div className="flex items-center justify-between pb-1 border-b border-gray-200 dark:border-gray-800">
                        <h3 className={`text-xs sm:text-sm font-bold flex items-center gap-1.5 ${isPind ? 'text-amber-900 dark:text-amber-200 font-extrabold' : 'text-gray-900 dark:text-white'}`}>
                          {isPind ? <span>📅</span> : <span>🍽️</span>}
                          <span>{label}</span>
                        </h3>
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-none font-mono ${
                          isPind 
                            ? 'bg-amber-200 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200 border border-amber-400' 
                            : 'bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-green-300 border border-green-300'
                        }`}>
                          {s.total_orders || 0} Order
                        </span>
                      </div>
                    )}

                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-1 sm:gap-1.5">
                      {/* 1. Belanja */}
                      <div className="bg-white dark:bg-gray-900 p-1.5 sm:p-2 rounded-none border border-gray-200 dark:border-gray-800 shadow-xs">
                        <span className="text-[9px] sm:text-[9.5px] text-gray-500 font-medium block truncate">
                          {isPind ? 'Belanja Pindahan (HPJ)' : 'Total Belanja (HPJ)'}
                        </span>
                        <span className="text-xs sm:text-sm font-black text-gray-900 dark:text-white block mt-0.5 font-mono truncate">
                          Rp {(s.total_products || 0).toLocaleString('id-ID')}
                        </span>
                      </div>

                      {/* 2. Modal HPP */}
                      <div className="bg-amber-50/60 dark:bg-amber-950/20 p-1.5 sm:p-2 rounded-none border border-amber-200/80 dark:border-amber-800/40 shadow-xs flex flex-col justify-between">
                        <div>
                          <span className="text-[9px] sm:text-[9.5px] text-amber-700 dark:text-amber-400 font-medium block truncate">
                            {isPind ? 'Modal Pindahan (HPP)' : 'Total Modal (HPP)'}
                          </span>
                          <span className="text-xs sm:text-sm font-black text-amber-700 dark:text-amber-300 block mt-0.5 font-mono truncate">
                            Rp {(s.total_hpp || 0).toLocaleString('id-ID')}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[8.5px] text-slate-600 dark:text-slate-300 font-medium truncate">
                          HPP+Ongkir: <span className="font-mono font-bold text-slate-800 dark:text-slate-100">
                            Rp {((s.total_hpp || 0) + (s.total_courier_net_delivery_fee ?? s.total_delivery_fee ?? 0)).toLocaleString('id-ID')}
                          </span>
                        </div>
                      </div>

                      {/* 3. Laba Toko */}
                      <div className="bg-emerald-50 dark:bg-emerald-950/40 p-1.5 sm:p-2 rounded-none border border-emerald-200 dark:border-emerald-800/50 shadow-xs">
                        <span className="text-[9px] sm:text-[9.5px] text-emerald-700 dark:text-emerald-300 font-bold block truncate">
                          {isPind ? 'Laba Toko Pindahan' : 'Total Laba Toko'}
                        </span>
                        <span className="text-xs sm:text-sm font-black text-emerald-700 dark:text-emerald-300 block mt-0.5 font-mono truncate">
                          Rp {(s.total_profit || 0).toLocaleString('id-ID')}
                        </span>
                      </div>

                      {/* 4. Ongkir Kurir */}
                      <div className="bg-white dark:bg-gray-900 p-1.5 sm:p-2 rounded-none border border-gray-200 dark:border-gray-800 shadow-xs flex flex-col justify-between">
                        <div>
                          <span className="text-[9px] sm:text-[9.5px] text-gray-500 font-medium block truncate">
                            {isPind ? 'Ongkir Kurir Pindahan' : 'Total Ongkir Kurir'}
                          </span>
                          <span className="text-xs sm:text-sm font-black text-blue-600 dark:text-blue-400 block mt-0.5 font-mono truncate">
                            Rp {(s.total_courier_net_delivery_fee ?? s.total_delivery_fee ?? 0).toLocaleString('id-ID')}
                          </span>
                        </div>
                        <div className="mt-0.5 space-y-0.5">
                          {(s.total_courier_cut_to_admin || 0) > 0 && (
                            <div className="text-purple-600 dark:text-purple-400 text-[8.5px] font-medium truncate">
                              → Admin: <span className="font-mono font-bold">Rp {(s.total_courier_cut_to_admin).toLocaleString('id-ID')}</span>
                            </div>
                          )}
                          {(s.total_delivery_discount || 0) > 0 && (
                            <div className="text-emerald-600 dark:text-emerald-400 text-[8.5px] font-medium truncate">
                              Subsidi: +Rp {(s.total_delivery_discount).toLocaleString('id-ID')}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* 5. Biaya Admin */}
                      <div className="bg-white dark:bg-gray-900 p-1.5 sm:p-2 rounded-none border border-purple-200/60 dark:border-purple-800/40 shadow-xs flex flex-col justify-between">
                        <div>
                          <span className="text-[9px] sm:text-[9.5px] text-purple-700 dark:text-purple-400 font-medium block truncate">
                            {isPind ? 'Biaya Admin Pindahan' : 'Total Biaya Admin'}
                          </span>
                          <span className="text-xs sm:text-sm font-black text-purple-600 dark:text-purple-400 block mt-0.5 font-mono truncate">
                            Rp {(s.total_admin_fee || 0).toLocaleString('id-ID')}
                          </span>
                        </div>
                        <div className="mt-0.5 space-y-0.5 text-[8.5px]">
                          <div className="text-gray-500 truncate">
                            Pokok: Rp {(s.total_base_admin_fee || 0).toLocaleString('id-ID')}
                          </div>
                          {(s.total_voucher_discount || 0) > 0 && (
                            <div className="text-rose-600 dark:text-rose-400 font-bold truncate">
                              Subsidi: -Rp {(s.total_voucher_discount).toLocaleString('id-ID')}
                            </div>
                          )}
                          {(s.total_voucher_discount || 0) > 0 && (
                            <div className="text-emerald-700 dark:text-emerald-400 font-bold truncate">
                              Bersih: Rp {(s.net_admin_fee || 0).toLocaleString('id-ID')}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* 6. Grand Total */}
                      <div className={`p-1.5 sm:p-2 rounded-none border shadow-xs flex flex-col justify-between ${
                        isPind 
                          ? 'bg-amber-100/70 dark:bg-amber-900/40 border-amber-300 dark:border-amber-700' 
                          : 'bg-green-50 dark:bg-green-950/40 border-green-200 dark:border-green-800/50'
                      }`}>
                        <div>
                          <span className={`text-[9px] sm:text-[9.5px] font-medium block truncate ${
                            isPind ? 'text-amber-800 dark:text-amber-300' : 'text-green-700 dark:text-green-300'
                          }`}>
                            {isPind ? `Grand Total (${s.total_orders || 0} Pindahan)` : `Grand Total (${s.total_orders || 0} Order)`}
                          </span>
                          <span className={`text-xs sm:text-sm font-black block mt-0.5 font-mono truncate ${
                            isPind ? 'text-amber-900 dark:text-amber-200' : 'text-green-700 dark:text-green-300'
                          }`}>
                            Rp {(s.grand_total || 0).toLocaleString('id-ID')}
                          </span>
                        </div>
                        {(s.total_voucher_discount || 0) > 0 && (
                          <div className="mt-0.5 text-[8.5px] text-amber-700 dark:text-amber-400 font-bold truncate">
                            Diskon: -Rp {(s.total_voucher_discount).toLocaleString('id-ID')}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );

                return (
                  <div className="space-y-2">
                    {/* Blok 1: Rekapan Hari Ini / Reguler */}
                    {renderCardsGrid(
                      hasPindahan ? todaySummary : (recapData?.summary || todaySummary), 
                      false, 
                      hasPindahan ? "Rekapitulasi Pesanan Hari Ini (Reguler)" : null
                    )}

                    {/* Blok 2: Rekapan Khusus Pindahan (Kemarin / Dari Tanggal Lain) dengan Format Yang Sama */}
                    {hasPindahan && (
                      renderCardsGrid(
                        pindahanSummary, 
                        true, 
                        `Rekapitulasi Pesanan Pindahan (Dari Tanggal Lain / Kemarin)`
                      )
                    )}

                    {/* Blok 2b: Rekapan Khusus Pesanan Khusus / Titip Beli (Terpisah seperti Pindahan) */}
                    {hasCustom && (
                      <div className="p-2 sm:p-2.5 bg-emerald-50/40 dark:bg-emerald-950/20 border-2 border-emerald-400 dark:border-emerald-700/80 rounded-none">
                        {renderCardsGrid(
                          customSummary,
                          false,
                          '✨ Rekapitulasi Pesanan Khusus / Titip Beli (Terpisah)'
                        )}
                      </div>
                    )}

                    {/* Blok 3: Total Akumulasi Gabungan jika ada pesanan pindahan */}
                    {hasPindahan && (
                      <div className="bg-gray-100 dark:bg-gray-800/80 p-2 border border-gray-300 dark:border-gray-700 rounded-none flex flex-wrap items-center justify-between gap-1.5 text-xs font-mono shadow-xs">
                        <div className="flex items-center gap-1.5 font-bold text-gray-800 dark:text-gray-200">
                          <span>📊 TOTAL AKUMULASI (HARI INI + PINDAHAN):</span>
                          <span className="text-gray-500 font-normal font-sans">({recapData.summary.total_orders} Total Pesanan)</span>
                        </div>
                        <div className="flex items-center gap-2 flex-wrap text-[11px] font-bold">
                          <span className="text-gray-700 dark:text-gray-300">Belanja: Rp {recapData.summary.total_products.toLocaleString('id-ID')}</span>
                          <span>•</span>
                          <span className="text-emerald-700 dark:text-emerald-400">Laba: +Rp {recapData.summary.total_profit.toLocaleString('id-ID')}</span>
                          <span>•</span>
                          <span className="text-blue-700 dark:text-blue-400">Ongkir: Rp {recapData.summary.total_delivery_fee.toLocaleString('id-ID')}</span>
                          <span>•</span>
                          <span className="bg-green-700 text-white px-1.5 py-0.5 rounded-none font-black">Grand Total: Rp {recapData.summary.grand_total.toLocaleString('id-ID')}</span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Rekapitulasi Per Toko / Kantin */}
              <div className="bg-white dark:bg-gray-900 rounded-none shadow-xs border border-gray-200 dark:border-gray-800 overflow-hidden">
                <div className="p-1.5 sm:p-2 border-b border-gray-200 dark:border-gray-800 bg-blue-50/40 dark:bg-blue-950/20 flex items-center justify-between">
                  <h3 className="font-bold text-gray-900 dark:text-white text-xs sm:text-sm flex items-center gap-1.5">
                    <Store className="w-3.5 h-3.5 text-blue-600" />
                    Rekapitulasi Per Toko / Kantin
                  </h3>
                  <span className="text-[9.5px] sm:text-[10px] text-gray-500 font-medium">
                    {recapData?.canteen_recap?.length || 0} Toko Terlibat
                  </span>
                </div>
                
                <div>
                  {!recapData?.canteen_recap || recapData.canteen_recap.length === 0 ? (
                    <div className="p-6 text-center text-gray-500 text-sm">
                      Belum ada transaksi pada periode <strong>{getFilterLabel()}</strong>.
                    </div>
                  ) : (
                    <>
                      {/* TAMPILAN MOBILE (md:hidden): Tidak Perlu Geser ke Kanan, Rincian di Bawahnya Rapi & Tertata */}
                      <div className="md:hidden divide-y divide-gray-200 dark:divide-gray-800">
                        {recapData.canteen_recap.map((c) => (
                          <div key={c.canteen_id} className="p-1.5 sm:p-2 space-y-1 hover:bg-gray-50/50 dark:hover:bg-gray-800/40 transition-colors">
                            {/* Header Toko & Total Omzet */}
                            <div className="flex items-center justify-between gap-1">
                              <div className="min-w-0">
                                <h4 className="font-bold text-gray-900 dark:text-white text-xs flex items-center gap-1 truncate leading-tight">
                                  <span>🏪 {c.canteen_name}</span>
                                  <span className="text-[9px] bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-bold px-1 py-0.2 rounded-none border border-blue-200 dark:border-blue-800 capitalize shrink-0">
                                    {c.category}
                                  </span>
                                </h4>
                                <span className="text-[9.5px] text-gray-400 font-medium leading-tight">
                                  {c.order_count} pesanan
                                </span>
                              </div>
                              <div className="text-right shrink-0">
                                <span className="bg-green-100 dark:bg-green-950/70 px-1.5 py-0.5 rounded-none border border-green-300 dark:border-green-800 text-green-800 dark:text-green-300 font-bold font-mono text-[10.5px]">
                                  Rp {c.grand_total.toLocaleString('id-ID')}
                                </span>
                              </div>
                            </div>

                            {/* Rincian Angka Tertata Rapi di Bawahnya (Ultra Padat & Flat) */}
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 text-[10px]">
                              {/* 1. Belanja & Modal */}
                              <div className="bg-gray-50 dark:bg-gray-800/60 p-1 px-1.5 rounded-none border border-gray-200/70 dark:border-gray-700/70 flex flex-col justify-between">
                                <span className="text-[8.5px] text-gray-400 font-bold uppercase leading-none">Belanja (HPJ)</span>
                                <div className="font-mono text-gray-900 dark:text-gray-100 font-bold mt-0.5">
                                  Rp {c.total_products.toLocaleString('id-ID')}
                                </div>
                                <div className="text-[8.5px] text-amber-600 dark:text-amber-400 font-mono mt-0.5">
                                  HPP: Rp {(c.total_hpp || 0).toLocaleString('id-ID')}
                                </div>
                              </div>

                              {/* 2. Laba Toko */}
                              <div className="bg-emerald-50/70 dark:bg-emerald-950/30 p-1 px-1.5 rounded-none border border-emerald-200/70 dark:border-emerald-800/50 flex flex-col justify-between">
                                <span className="text-[8.5px] text-emerald-700 dark:text-emerald-400 font-bold uppercase leading-none">Laba Bersih Toko</span>
                                <div className="font-mono text-emerald-700 dark:text-emerald-300 font-black mt-0.5">
                                  {(c.total_profit || 0) >= 0 ? '+' : ''}Rp {(c.total_profit || 0).toLocaleString('id-ID')}
                                </div>
                                <span className="text-[8.5px] text-emerald-600/80 font-normal mt-0.5">100% Hak Toko</span>
                              </div>

                              {/* 3. Ongkir Kurir */}
                              <div className="bg-blue-50/70 dark:bg-blue-950/30 p-1 px-1.5 rounded-none border border-blue-200/70 dark:border-blue-800/50 flex flex-col justify-between">
                                <span className="text-[8.5px] text-blue-700 dark:text-blue-400 font-bold uppercase leading-none">Ongkir Kurir</span>
                                <div className="font-mono text-blue-700 dark:text-blue-300 font-bold mt-0.5">
                                  Rp {c.total_delivery_fee.toLocaleString('id-ID')}
                                </div>
                                <span className="text-[8.5px] text-blue-500/80 font-normal mt-0.5">Hak Kurir</span>
                              </div>

                              {/* 4. Biaya Admin */}
                              <div className="bg-purple-50/70 dark:bg-purple-950/30 p-1 px-1.5 rounded-none border border-purple-200/70 dark:border-purple-800/50 flex flex-col justify-between">
                                <span className="text-[8.5px] text-purple-700 dark:text-purple-400 font-bold uppercase leading-none">Biaya Admin</span>
                                <div className="font-mono text-purple-700 dark:text-purple-300 font-bold mt-0.5">
                                  Rp {c.total_admin_fee.toLocaleString('id-ID')}
                                </div>
                                {(c.total_courier_cut_to_admin || 0) > 0 ? (
                                  <span className="text-[8.5px] text-amber-600 dark:text-amber-400 font-mono mt-0.5">
                                    +{(c.total_courier_cut_to_admin || 0).toLocaleString('id-ID')}
                                  </span>
                                ) : (
                                  <span className="text-[8.5px] text-purple-400 font-normal mt-0.5">Aplikasi</span>
                                )}
                              </div>
                            </div>
                          </div>
                        ))}

                        {/* Ringkasan Total Seluruh Toko (Mobile) */}
                        <div className="p-1.5 sm:p-2 bg-gray-50/80 dark:bg-gray-950/80 border-t-2 border-gray-300 dark:border-gray-700 space-y-1">
                          <div className="flex items-center justify-between text-xs font-bold text-gray-900 dark:text-white">
                            <span>Total ({recapData.canteen_recap.length} Toko)</span>
                            <span className="text-green-700 dark:text-green-300 font-mono font-black text-xs sm:text-sm">
                              Rp {recapData.canteen_recap.reduce((sum, c) => sum + (c.grand_total || 0), 0).toLocaleString('id-ID')}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-1 text-[10px] font-mono">
                            <div className="bg-white dark:bg-gray-900 p-1 px-1.5 border border-gray-200 dark:border-gray-800 flex justify-between">
                              <span className="text-gray-500 font-sans">Belanja:</span>
                              <span className="font-bold text-gray-800 dark:text-gray-200">
                                Rp {recapData.canteen_recap.reduce((sum, c) => sum + (c.total_products || 0), 0).toLocaleString('id-ID')}
                              </span>
                            </div>
                            <div className="bg-white dark:bg-gray-900 p-1 px-1.5 border border-gray-200 dark:border-gray-800 flex justify-between">
                              <span className="text-gray-500 font-sans">Modal:</span>
                              <span className="font-bold text-amber-600 dark:text-amber-400">
                                Rp {recapData.canteen_recap.reduce((sum, c) => sum + (c.total_hpp || 0), 0).toLocaleString('id-ID')}
                              </span>
                            </div>
                            <div className="bg-white dark:bg-gray-900 p-1 px-1.5 border border-gray-200 dark:border-gray-800 flex justify-between">
                              <span className="text-gray-500 font-sans">Laba:</span>
                              <span className="font-bold text-emerald-600 dark:text-emerald-400">
                                +Rp {recapData.canteen_recap.reduce((sum, c) => sum + (c.total_profit || 0), 0).toLocaleString('id-ID')}
                              </span>
                            </div>
                            <div className="bg-white dark:bg-gray-900 p-1 px-1.5 border border-gray-200 dark:border-gray-800 flex justify-between">
                              <span className="text-gray-500 font-sans">Ongkir:</span>
                              <span className="font-bold text-blue-600 dark:text-blue-400">
                                Rp {recapData.canteen_recap.reduce((sum, c) => sum + (c.total_delivery_fee || 0), 0).toLocaleString('id-ID')}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* TAMPILAN DESKTOP (hidden md:block): Tabel Lurus & Rata di Layar Lebar */}
                      <div className="hidden md:block overflow-x-auto no-scrollbar">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead>
                            <tr className="border-b border-gray-200 dark:border-gray-800 bg-gray-50/80 dark:bg-gray-950/60 text-[11px] font-bold text-gray-500 dark:text-gray-400">
                              <th className="py-2 px-2.5 text-left whitespace-nowrap">Toko / Kantin</th>
                              <th className="py-2 px-2 text-right whitespace-nowrap">Belanja (HPJ)</th>
                              <th className="py-2 px-2 text-right whitespace-nowrap">Modal (HPP)</th>
                              <th className="py-2 px-2 text-right whitespace-nowrap">Laba Toko</th>
                              <th className="py-2 px-2 text-right whitespace-nowrap">Ongkir</th>
                              <th className="py-2 px-2 text-right whitespace-nowrap">Biaya Admin</th>
                              <th className="py-2 px-2.5 text-right whitespace-nowrap">Total Omzet</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                            {recapData.canteen_recap.map((c) => (
                              <tr
                                key={c.canteen_id}
                                className="hover:bg-gray-50/60 dark:hover:bg-gray-800/40 transition-colors"
                              >
                                <td className="py-1.5 px-2.5 whitespace-nowrap">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-bold text-gray-900 dark:text-white text-xs">
                                      🏪 {c.canteen_name}
                                    </span>
                                    <span className="text-[10px] bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-bold px-1.5 py-0.2 rounded-none border border-blue-200 dark:border-blue-800 capitalize">
                                      Zona {c.category}
                                    </span>
                                    <span className="text-[11px] text-gray-400 font-medium">
                                      • {c.order_count} pesanan
                                    </span>
                                  </div>
                                </td>
                                <td className="py-1.5 px-2 text-right whitespace-nowrap font-mono text-[11px] text-gray-800 dark:text-gray-200 font-medium">
                                  Rp {c.total_products.toLocaleString('id-ID')}
                                  {(c.total_voucher_discount || 0) > 0 && (
                                    <span className="text-[9px] text-red-500 font-normal block">
                                      (-Rp {(c.total_voucher_discount || 0).toLocaleString('id-ID')})
                                    </span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2 text-right whitespace-nowrap font-mono text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                                  Rp {(c.total_hpp || 0).toLocaleString('id-ID')}
                                </td>
                                <td className="py-1.5 px-2 text-right whitespace-nowrap font-mono text-[11px]">
                                  <span className={`px-1.5 py-0.2 rounded-none border font-bold ${
                                    (c.total_profit || 0) >= 0 
                                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60'
                                      : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800/60'
                                  }`}>
                                    {(c.total_profit || 0) >= 0 ? '+' : ''}Rp {(c.total_profit || 0).toLocaleString('id-ID')}
                                  </span>
                                </td>
                                <td className="py-1.5 px-2 text-right whitespace-nowrap font-mono text-[11px] text-blue-600 dark:text-blue-400 font-medium">
                                  Rp {c.total_delivery_fee.toLocaleString('id-ID')}
                                </td>
                                <td className="py-1.5 px-2 text-right whitespace-nowrap font-mono text-[11px]">
                                  <span className="text-purple-600 dark:text-purple-400 font-medium">
                                    Rp {c.total_admin_fee.toLocaleString('id-ID')}
                                  </span>
                                  {(c.total_courier_cut_to_admin || 0) > 0 && (
                                    <span className="text-[9px] text-amber-500 font-normal block">
                                      (+{(c.total_courier_cut_to_admin || 0).toLocaleString('id-ID')})
                                    </span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2.5 text-right whitespace-nowrap font-mono text-[11px]">
                                  <span className="bg-green-100 dark:bg-green-950/70 px-1.5 py-0.5 rounded-none border border-green-300 dark:border-green-800 text-green-800 dark:text-green-300 font-bold">
                                    Rp {c.grand_total.toLocaleString('id-ID')}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                          <tfoot className="border-t-2 border-gray-300 dark:border-gray-700 bg-gray-50/80 dark:bg-gray-950/70 font-bold text-xs">
                            <tr>
                              <td className="py-2 px-2.5 text-gray-900 dark:text-white">
                                Total ({recapData.canteen_recap.length} Toko)
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-[11px] text-gray-900 dark:text-white">
                                Rp {recapData.canteen_recap.reduce((sum, c) => sum + (c.total_products || 0), 0).toLocaleString('id-ID')}
                                {(recapData.summary?.total_voucher_discount || 0) > 0 && (
                                  <span className="text-[9.5px] text-red-500 font-normal block">
                                    Diskon: -Rp {(recapData.summary?.total_voucher_discount || 0).toLocaleString('id-ID')}
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-[11px] text-amber-600 dark:text-amber-400">
                                Rp {recapData.canteen_recap.reduce((sum, c) => sum + (c.total_hpp || 0), 0).toLocaleString('id-ID')}
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                                +Rp {recapData.canteen_recap.reduce((sum, c) => sum + (c.total_profit || 0), 0).toLocaleString('id-ID')}
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-[11px] text-blue-600 dark:text-blue-400">
                                Rp {recapData.canteen_recap.reduce((sum, c) => sum + (c.total_delivery_fee || 0), 0).toLocaleString('id-ID')}
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-[11px] text-purple-600 dark:text-purple-400">
                                Rp {recapData.canteen_recap.reduce((sum, c) => sum + (c.total_admin_fee || 0), 0).toLocaleString('id-ID')}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono text-[11px] text-green-700 dark:text-green-300 font-black">
                                Rp {recapData.canteen_recap.reduce((sum, c) => sum + (c.grand_total || 0), 0).toLocaleString('id-ID')}
                              </td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Rekapitulasi Per Kurir */}
              <div className="bg-white dark:bg-gray-900 rounded-none shadow-xs border border-gray-200 dark:border-gray-800 overflow-hidden">
                <div className="p-1.5 sm:p-2 border-b border-gray-200 dark:border-gray-800 bg-emerald-50/50 dark:bg-emerald-950/20 flex items-center justify-between">
                  <div>
                    <h3 className="font-bold text-gray-900 dark:text-white text-xs sm:text-sm flex items-center gap-1.5">
                      <Truck className="w-3.5 h-3.5 text-green-600" />
                      Rekapitulasi Per Kurir
                    </h3>
                  </div>
                  {selectedCourierFilter !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setSelectedCourierFilter('all')}
                      className="text-[11px] font-bold text-green-600 dark:text-green-400 hover:underline cursor-pointer"
                    >
                      Reset Filter Kurir
                    </button>
                  )}
                </div>
                <div className="divide-y divide-gray-200 dark:divide-gray-800">
                  {!recapData?.courier_recap || recapData.courier_recap.length === 0 ? (
                    <div className="p-4 text-center text-gray-500 text-xs">
                      Belum ada data kurir pada periode <strong>{getFilterLabel()}</strong>.
                    </div>
                  ) : (
                    recapData.courier_recap.map((cr) => (
                      <div
                        key={cr.courier_id}
                        className={`p-1.5 sm:p-2 flex flex-col md:flex-row md:items-center justify-between gap-1 hover:bg-gray-50/50 dark:hover:bg-gray-800/40 transition-colors ${
                          String(selectedCourierFilter) === String(cr.courier_id) ||
                          (selectedCourierFilter === 'unassigned' && cr.is_unassigned)
                            ? 'bg-green-50/60 dark:bg-green-950/30 border-l-4 border-green-500'
                            : ''
                        }`}
                      >
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h4 className="font-bold text-gray-900 dark:text-white text-xs sm:text-sm flex items-center gap-1">
                            {cr.is_unassigned ? '🚫' : '🛵'} {cr.courier_name}
                          </h4>
                          {cr.is_unassigned && (
                            <span className="text-[9.5px] bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 font-bold px-1.5 py-0.2 rounded-none border border-amber-200 dark:border-amber-800">
                              Antar Sendiri
                            </span>
                          )}
                          <span className="text-[10px] text-gray-500 dark:text-gray-400 font-medium">
                            • {cr.order_count} Pesanan Diantar
                          </span>
                        </div>
                        <div className="flex items-center gap-1 flex-wrap text-xs font-semibold">
                          <span className="bg-blue-50 dark:bg-blue-950/30 px-1.5 py-0.5 rounded-none border border-blue-200 dark:border-blue-800/50 text-blue-700 dark:text-blue-300 text-[10.5px]">
                            Ongkir: Rp {(cr.total_delivery_fee || 0).toLocaleString('id-ID')}
                          </span>
                          {(cr.subsidized_delivery_discount || 0) > 0 && (
                            <span className="bg-emerald-50 dark:bg-emerald-950/30 px-1.5 py-0.5 rounded-none border border-emerald-200 dark:border-emerald-800/50 text-emerald-700 dark:text-emerald-300 text-[10.5px] font-bold">
                              Subsidi: +Rp {(cr.subsidized_delivery_discount || 0).toLocaleString('id-ID')}
                            </span>
                          )}
                          {(cr.total_courier_cut_to_admin || 0) > 0 && (
                            <span className="bg-amber-50 dark:bg-amber-950/30 px-1.5 py-0.5 rounded-none border border-amber-200 dark:border-amber-800/50 text-amber-700 dark:text-amber-300 text-[10.5px]">
                              Admin: -Rp {(cr.total_courier_cut_to_admin || 0).toLocaleString('id-ID')}
                            </span>
                          )}
                          <span className="bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5 rounded-none border border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-300 font-bold text-[10.5px]">
                            Bersih: Rp {(cr.net_delivery_fee || 0).toLocaleString('id-ID')}
                          </span>
                          <span className="bg-gray-50 dark:bg-gray-800 px-1.5 py-0.5 rounded-none border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 text-[10.5px] ml-auto md:ml-0 font-mono">
                            Belanja: Rp {(cr.grand_total || 0).toLocaleString('id-ID')}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Rekapitulasi Per Santri / Pemesan */}
              <div className="bg-white dark:bg-gray-900 rounded-none shadow-xs border border-gray-200 dark:border-gray-800 overflow-hidden">
                <div className="p-1.5 sm:p-2 border-b border-gray-200 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-800/30 flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <User className="w-4 h-4 text-green-600 dark:text-green-400" />
                    <div>
                      <h3 className="font-bold text-gray-900 dark:text-white text-xs sm:text-sm">
                        Rekapitulasi Transaksi Per Pemesan
                      </h3>
                      <p className="text-[10px] text-gray-500">
                        Rincian akumulasi pesanan berdasarkan akun wali pada periode ini
                      </p>
                    </div>
                  </div>
                </div>
                <div className="divide-y divide-gray-200 dark:divide-gray-800 max-h-96 overflow-y-auto">
                  {!recapData?.user_recap || recapData.user_recap.length === 0 ? (
                    <div className="p-4 text-center text-gray-500 text-xs">
                      Belum ada transaksi pada periode <strong>{getFilterLabel()}</strong>.
                    </div>
                  ) : (
                    recapData.user_recap.map((u) => (
                      <div
                        key={u.user_id}
                        className="p-1.5 sm:p-2 flex flex-col md:flex-row md:items-center justify-between gap-1.5 hover:bg-gray-50/50 dark:hover:bg-gray-800/40 transition-colors"
                      >
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <h4 className="font-bold text-gray-900 dark:text-white text-xs sm:text-sm flex items-center gap-1">
                              <User className="w-3.5 h-3.5 text-gray-400" />
                              <span>{u.wali_name || 'Wali Santri'}</span>
                            </h4>
                          </div>
                          <div className="flex items-center gap-1 text-[10px] text-gray-500 dark:text-gray-400 flex-wrap">
                            <span className="font-semibold text-gray-700 dark:text-gray-300">
                              Santri:
                            </span>
                            <span className="text-gray-600 dark:text-gray-400 italic font-medium">
                              {u.santri_names || u.santri_name}
                            </span>
                            <span>• ({u.order_count} pesanan)</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 flex-wrap text-xs font-semibold shrink-0">
                          <span className="bg-gray-50 dark:bg-gray-800 px-1.5 py-0.5 rounded-none border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 text-[10.5px] font-mono">
                            Produk: Rp {u.total_products.toLocaleString('id-ID')}
                          </span>
                          {(u.total_voucher_discount || 0) > 0 && (
                            <span className="bg-red-50 dark:bg-red-950/30 px-1.5 py-0.5 rounded-none border border-red-200 dark:border-red-800/50 text-red-700 dark:text-red-300 text-[10.5px] font-bold font-mono">
                              Diskon: -Rp {(u.total_voucher_discount || 0).toLocaleString('id-ID')}
                            </span>
                          )}
                          <span className="bg-blue-50 dark:bg-blue-950/30 px-1.5 py-0.5 rounded-none border border-blue-200 dark:border-blue-800/50 text-blue-700 dark:text-blue-300 text-[10.5px] font-mono">
                            Ongkir: Rp {u.total_delivery_fee.toLocaleString('id-ID')}
                          </span>
                          <span className="bg-purple-50 dark:bg-purple-950/30 px-1.5 py-0.5 rounded-none border border-purple-200 dark:border-purple-800/50 text-purple-700 dark:text-purple-300 text-[10.5px] font-mono">
                            Admin: Rp {u.total_admin_fee.toLocaleString('id-ID')}
                          </span>
                          <span className="bg-green-100 dark:bg-green-950/60 px-1.5 py-0.5 rounded-none border border-green-300 dark:border-green-800 text-green-800 dark:text-green-300 font-bold text-[10.5px] ml-auto md:ml-0 font-mono">
                            Total: Rp {u.grand_total.toLocaleString('id-ID')}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Rekapitulasi Produk Terjual (Pesanan Hari Ini) */}
              <div className="bg-white dark:bg-gray-900 rounded-none shadow-xs border border-gray-200 dark:border-gray-800 overflow-hidden">
                <div className="p-1.5 sm:p-2 border-b border-gray-200 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-800/30 flex items-center justify-between">
                  <div>
                    <h3 className="font-bold text-gray-900 dark:text-white text-xs sm:text-sm flex items-center gap-1.5">
                      <span>🍽️</span>
                      <span>Rekapitulasi Produk Terjual (Pesanan Hari Ini)</span>
                    </h3>
                    <p className="text-[10px] text-gray-500">Khusus menu dari pesanan reguler hari ini</p>
                  </div>
                  {recapData?.summary?.today_products !== undefined && (
                    <span className="text-[10px] font-mono font-bold text-green-700 dark:text-green-300 bg-green-50 dark:bg-green-900/40 px-2 py-0.5 rounded-none border border-green-200 dark:border-green-800">
                      Total: Rp {(recapData.summary.today_products || 0).toLocaleString('id-ID')}
                    </span>
                  )}
                </div>
                <div className="divide-y divide-gray-200 dark:divide-gray-800 max-h-96 overflow-y-auto">
                  {(!(recapData?.today_product_breakdown || recapData?.product_breakdown) || (recapData?.today_product_breakdown || recapData?.product_breakdown).length === 0) ? (
                    <div className="p-4 text-center text-gray-500 text-xs">
                      Belum ada produk terjual pada periode <strong>{getFilterLabel()}</strong>.
                    </div>
                  ) : (
                    (recapData.today_product_breakdown || recapData.product_breakdown).map((p) => (
                      <div key={p.product_id} className="p-1.5 sm:p-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
                        <div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-gray-900 dark:text-white text-xs sm:text-sm">{p.name}</span>
                            {p.is_custom && (
                              <span className="text-[10px] bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 px-1.5 py-0.2 rounded-none border border-purple-200 dark:border-purple-800 font-bold">
                                Titip Beli
                              </span>
                            )}
                            {p.canteen_name && (
                              <span className="text-[10px] text-gray-500 dark:text-gray-400 font-semibold bg-gray-100 dark:bg-gray-800 px-1.5 py-0.2 rounded-none border border-gray-200 dark:border-gray-700">
                                {p.canteen_name}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 flex items-center gap-1.5">
                            <span>HPJ: <strong className="text-gray-700 dark:text-gray-300">Rp {(p.hpj || 0).toLocaleString('id-ID')}</strong></span>
                            <span>•</span>
                            <span>HPP: <strong className="text-amber-700 dark:text-amber-400">Rp {(p.hpp || 1000).toLocaleString('id-ID')}</strong></span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 flex-wrap">
                          <span className="font-bold text-green-700 dark:text-green-400 bg-green-50 dark:bg-green-950/40 border border-green-200 dark:border-green-800/60 px-1.5 py-0.5 rounded-none text-[11px] font-mono">
                            {p.total_quantity}x terjual
                          </span>
                          <span className="bg-gray-50 dark:bg-gray-800 text-gray-800 dark:text-gray-200 border border-gray-200 dark:border-gray-700 px-1.5 py-0.5 rounded-none text-[11px] font-semibold font-mono">
                            Subtotal: Rp {p.total_subtotal.toLocaleString('id-ID')}
                          </span>
                          <span className="bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60 px-1.5 py-0.5 rounded-none text-[11px] font-bold font-mono">
                            Laba: +Rp {(p.total_profit || 0).toLocaleString('id-ID')}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Rekapitulasi Produk Terjual (KHUSUS PESANAN PINDAHAN DARI TANGGAL LAIN) */}
              {recapData?.pindahan_product_breakdown && recapData.pindahan_product_breakdown.length > 0 && (
                <div className="bg-amber-50/30 dark:bg-amber-950/20 rounded-none shadow-xs border-2 border-amber-300 dark:border-amber-700/80 overflow-hidden">
                  <div className="p-1.5 sm:p-2 border-b border-amber-200 dark:border-amber-800/80 bg-amber-100/70 dark:bg-amber-900/40 flex items-center justify-between">
                    <div>
                      <h3 className="font-extrabold text-amber-900 dark:text-amber-200 text-xs sm:text-sm flex items-center gap-1.5">
                        <span>📅</span>
                        <span>Rekapitulasi Produk Pesanan Pindahan (Dari Tanggal Lain)</span>
                      </h3>
                      <p className="text-[10px] text-amber-800 dark:text-amber-300">
                        Pesanan dari checkout hari sebelumnya yang baru diproses / dijadwalkan ulang pada hari ini
                      </p>
                    </div>
                    <div className="text-right">
                      <span className="text-[10px] font-mono font-bold text-amber-900 dark:text-amber-200 bg-amber-200/80 dark:bg-amber-800/60 px-2 py-0.5 rounded-none border border-amber-400 dark:border-amber-600 block">
                        Rp {(recapData.summary?.pindahan_products || 0).toLocaleString('id-ID')}
                      </span>
                      {recapData.summary?.pindahan_profit > 0 && (
                        <span className="text-[9px] font-mono text-emerald-700 dark:text-emerald-400 font-bold block mt-0.5">
                          Laba: +Rp {(recapData.summary.pindahan_profit || 0).toLocaleString('id-ID')}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="divide-y divide-amber-200/60 dark:divide-amber-900/40 max-h-96 overflow-y-auto">
                    {recapData.pindahan_product_breakdown.map((p) => (
                      <div key={p.product_id} className="p-1.5 sm:p-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs bg-white/60 dark:bg-gray-900/60">
                        <div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-gray-900 dark:text-white text-xs sm:text-sm">{p.name}</span>
                            <span className="text-[9px] bg-amber-200 text-amber-900 dark:bg-amber-900/60 dark:text-amber-300 font-bold px-1.5 py-0.2 rounded-none border border-amber-300">
                              📅 Pindahan
                            </span>
                            {p.is_custom && (
                              <span className="text-[10px] bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 px-1.5 py-0.2 rounded-none border border-purple-200 dark:border-purple-800 font-bold">
                                Titip Beli
                              </span>
                            )}
                            {p.canteen_name && (
                              <span className="text-[10px] text-gray-500 dark:text-gray-400 font-semibold bg-gray-100 dark:bg-gray-800 px-1.5 py-0.2 rounded-none border border-gray-200 dark:border-gray-700">
                                {p.canteen_name}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 flex items-center gap-1.5">
                            <span>HPJ: <strong className="text-gray-700 dark:text-gray-300">Rp {(p.hpj || 0).toLocaleString('id-ID')}</strong></span>
                            <span>•</span>
                            <span>HPP: <strong className="text-amber-700 dark:text-amber-400">Rp {(p.hpp || 1000).toLocaleString('id-ID')}</strong></span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 flex-wrap">
                          <span className="font-bold text-amber-800 dark:text-amber-300 bg-amber-100 dark:bg-amber-900/40 border border-amber-300 dark:border-amber-700 px-1.5 py-0.5 rounded-none text-[11px] font-mono">
                            {p.total_quantity}x terjual
                          </span>
                          <span className="bg-gray-50 dark:bg-gray-800 text-gray-800 dark:text-gray-200 border border-gray-200 dark:border-gray-700 px-1.5 py-0.5 rounded-none text-[11px] font-semibold font-mono">
                            Subtotal: Rp {p.total_subtotal.toLocaleString('id-ID')}
                          </span>
                          <span className="bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60 px-1.5 py-0.5 rounded-none text-[11px] font-bold font-mono">
                            Laba: +Rp {(p.total_profit || 0).toLocaleString('id-ID')}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Rekapitulasi Audit Voucher & Promo (Beban Subsidi Kas Admin) */}
              <div className="bg-white dark:bg-gray-900 rounded-none shadow-xs border border-gray-200 dark:border-gray-800 overflow-hidden">
                <div className="p-1.5 sm:p-2 border-b border-gray-200 dark:border-gray-800 bg-rose-50/50 dark:bg-rose-950/20 flex items-center justify-between">
                  <h3 className="font-bold text-gray-900 dark:text-white text-xs sm:text-sm flex items-center gap-1.5">
                    <Ticket className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                    Audit Beban Subsidi Voucher (Kas Admin)
                  </h3>
                  <span className="text-[9.5px] sm:text-[10px] text-rose-700 dark:text-rose-300 font-bold font-mono">
                    Total: -Rp {(recapData?.summary?.total_voucher_discount || 0).toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="divide-y divide-gray-200 dark:divide-gray-800 max-h-80 overflow-y-auto">
                  {!recapData?.voucher_breakdown || recapData.voucher_breakdown.length === 0 ? (
                    <div className="p-4 text-center text-gray-500 text-xs">
                      Tidak ada voucher yang digunakan pada periode <strong>{getFilterLabel()}</strong>.
                    </div>
                  ) : (
                    recapData.voucher_breakdown.map((vb, idx) => (
                      <div key={idx} className="p-1.5 sm:p-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs hover:bg-gray-50/50 dark:hover:bg-gray-800/40 transition-colors">
                        <div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-bold text-gray-900 dark:text-white text-xs">
                              Order #{vb.order_id}
                            </span>
                            <span className="bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 px-1.5 py-0.2 rounded-none font-bold font-mono text-[10px]">
                              🏷️ {vb.voucher_code}
                            </span>
                            <span className="text-[10.5px] text-gray-700 dark:text-gray-300 font-medium">
                              {vb.santri_name} {vb.santri_room ? `(${vb.santri_room})` : ''}
                            </span>
                            <span className="text-[10px] text-gray-400">
                              • 🏪 {vb.canteen_name}
                            </span>
                          </div>
                          <div className="text-[10px] text-gray-500 dark:text-gray-400 mt-0.5">
                            Jenis Subsidi: <span className="capitalize font-semibold text-gray-700 dark:text-gray-300">{vb.discount_type === 'delivery_fee' ? 'Gratis / Diskon Ongkir' : vb.discount_type}</span>
                            {vb.order_date && ` • ${vb.order_date}`}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="bg-rose-100 dark:bg-rose-950/80 text-rose-800 dark:text-rose-200 border border-rose-300 dark:border-rose-800 px-2 py-0.5 rounded-none font-mono font-bold text-xs">
                            -Rp {(vb.discount_amount || 0).toLocaleString('id-ID')}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 3: KOTAK SAMPAH / RECYCLE BIN */}
      {activeTab === 'trash' && (
        <div className="space-y-2 animate-fade-in-up">
          {/* Header Notice Card */}
          <div className="bg-white dark:bg-gray-900 p-2.5 sm:p-3 rounded-none border border-gray-200 dark:border-gray-800 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2.5 shadow-xs">
            <div>
              <div className="flex items-center gap-2">
                <span className="px-1.5 py-0.2 bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-[10px] font-bold uppercase tracking-wider rounded-none">
                  Recycle Bin
                </span>
                <h3 className="text-xs sm:text-sm font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
                  <Trash2 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  Kotak Sampah ({trashedOrders.length} Pesanan)
                </h3>
              </div>
              <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1 leading-snug">
                Pesanan yang dihapus sementara tersimpan di sini. Anda dapat memulihkannya kapan saja atau menghapusnya secara permanen.
              </p>
            </div>

            <div className="flex items-center gap-1.5 shrink-0 w-full sm:w-auto justify-end">
              <button
                type="button"
                onClick={() => refetchTrash()}
                className="px-2.5 py-1 bg-gray-50 hover:bg-gray-100 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-gray-700 font-bold text-xs rounded-none flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isFetchingTrash ? 'animate-spin' : ''}`} /> Refresh
              </button>

              {trashedOrders.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowEmptyTrashModal(true)}
                  disabled={emptyTrashMutation.isPending}
                  className="px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white font-bold text-xs rounded-none flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Kosongkan Sampah
                </button>
              )}
            </div>
          </div>

          {/* Trashed Orders List */}
          {isLoadingTrash ? (
            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 shadow-xs">
              <LoadingSpinner 
                text="Memuat Kotak Sampah..." 
                subtext="Mengambil arsip pesanan yang dibatalkan/dihapus" 
                minHeight="min-h-[160px]"
              />
            </div>
          ) : trashedOrders.length === 0 ? (
            <div className="bg-white dark:bg-gray-900 rounded-none p-10 text-center border border-gray-200 dark:border-gray-800 shadow-xs space-y-2">
              <div className="w-12 h-12 rounded-none bg-gray-50 dark:bg-gray-800/80 border border-gray-200 dark:border-gray-700 text-gray-400 flex items-center justify-center mx-auto mb-2">
                <Trash2 className="w-5 h-5 text-gray-400" />
              </div>
              <h4 className="text-xs sm:text-sm font-bold text-gray-800 dark:text-gray-200">Kotak Sampah Bersih</h4>
              <p className="text-xs text-gray-400 max-w-sm mx-auto">
                Tidak ada pesanan yang tersimpan di dalam kotak sampah saat ini.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {trashedOrders.map((order) => {
                const deletedDate = order.deleted_at 
                  ? new Date(order.deleted_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) 
                  : '-';

                return (
                  <div
                    key={order.id}
                    className="bg-white dark:bg-gray-900 rounded-none p-3 border border-amber-200 dark:border-amber-950/60 shadow-xs space-y-2.5 relative overflow-hidden"
                  >
                    <div className="flex justify-between items-start gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-extrabold text-xs sm:text-sm text-gray-900 dark:text-white">
                            Pesanan #{order.id}
                          </span>
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-none bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300">
                            Di Kotak Sampah
                          </span>
                        </div>
                        <p className="text-xs font-semibold text-gray-700 dark:text-gray-300 mt-0.5">
                          🏪 {order.canteen?.name || 'Toko / Kantin'}
                        </p>
                      </div>

                      <div className="text-right">
                        <div className="font-extrabold text-xs sm:text-sm text-gray-900 dark:text-white">
                          Rp {parseFloat(order.total_price || 0).toLocaleString('id-ID')}
                        </div>
                        <div className="text-[10px] text-gray-500">
                          {order.payment_status === 'paid' ? '💳 Lunas' : '⚠️ Belum Lunas'}
                        </div>
                      </div>
                    </div>

                    {/* Customer & Item details */}
                    <div className="bg-gray-50 dark:bg-gray-800/60 p-2 rounded-none text-xs space-y-1 border border-gray-100 dark:border-gray-800">
                      <div className="flex justify-between">
                        <span className="text-gray-500">Pemesan / Santri:</span>
                        <strong className="text-gray-800 dark:text-gray-200">
                          {order.user?.santri_name || order.user?.name || 'Santri'}
                        </strong>
                      </div>
                      {order.user?.santri_room && (
                        <div className="flex justify-between text-[11px]">
                          <span className="text-gray-500">Asrama / Kamar:</span>
                          <span className="text-gray-700 dark:text-gray-300">{order.user.santri_room}</span>
                        </div>
                      )}
                      <div className="flex justify-between text-[11px] pt-1 border-t border-gray-200/60 dark:border-gray-700/60">
                        <span className="text-gray-500">Waktu Dihapus:</span>
                        <span className="text-amber-700 dark:text-amber-300 font-medium">🕒 {deletedDate}</span>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-1.5 pt-1 border-t border-gray-200 dark:border-gray-800">
                      <button
                        type="button"
                        onClick={() => restoreOrderMutation.mutate(order.id)}
                        disabled={restoreOrderMutation.isPending}
                        className="flex-1 py-1.5 px-2.5 bg-green-50 hover:bg-green-100 dark:bg-green-950/40 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-800 font-bold text-xs rounded-none flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Pulihkan (Restore)
                      </button>

                      <button
                        type="button"
                        onClick={() => setOrderToForceDelete(order)}
                        className="py-1.5 px-2.5 bg-red-50 hover:bg-red-100 dark:bg-red-950/40 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800 font-bold text-xs rounded-none flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        title="Hapus Permanen"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Permanen
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* MODAL KONFIRMASI PINDAHKAN KE SAMPAH (SOFT DELETE) */}
      {orderToDelete && createPortal(
        <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-gray-900 rounded-none max-w-md w-full p-3.5 sm:p-4 border border-gray-200 dark:border-gray-800 shadow-2xl space-y-3 animate-in zoom-in-95 duration-150 my-auto">
            <div className="w-9 h-9 bg-amber-100 dark:bg-amber-900/30 text-amber-600 rounded-none flex items-center justify-center mx-auto border border-amber-300 dark:border-amber-800">
              <Trash2 className="w-4 h-4" />
            </div>

            <div className="text-center space-y-1">
              <h3 className="text-sm font-bold text-gray-900 dark:text-white">Pindahkan ke Kotak Sampah?</h3>
              <p className="text-xs text-gray-500 leading-relaxed">
                Pesanan <strong>#{orderToDelete.id}</strong> atas nama{' '}
                <strong className="text-gray-800 dark:text-gray-200">
                  {orderToDelete.user?.santri_name || orderToDelete.user?.name}
                </strong>{' '}
                dari toko{' '}
                <strong className="text-gray-800 dark:text-gray-200">{orderToDelete.canteen?.name}</strong> senilai{' '}
                <strong className="text-green-600 font-mono">
                  Rp {parseFloat(orderToDelete.total_price || 0).toLocaleString('id-ID')}
                </strong>{' '}
                akan dipindahkan ke <strong>Kotak Sampah (Recycle Bin)</strong>.
              </p>
              <p className="text-[10px] text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 p-1.5 rounded-none border border-amber-200 dark:border-amber-800 text-left">
                💡 Pesanan tidak akan muncul di daftar aktif atau rekap, namun dapat Anda <strong>pulihkan (restore)</strong> kapan saja.
              </p>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setOrderToDelete(null)}
                disabled={deleteOrderMutation.isPending}
                className="flex-1 py-1.5 rounded-none font-bold text-xs text-gray-700 dark:text-gray-300 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 transition-colors border border-gray-200 dark:border-gray-700"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleDeleteConfirm}
                disabled={deleteOrderMutation.isPending}
                className="flex-1 py-1.5 rounded-none font-bold text-xs text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 transition-colors flex items-center justify-center gap-1 shadow-xs cursor-pointer"
              >
                {deleteOrderMutation.isPending ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    Memindahkan...
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" /> Pindahkan ke Sampah
                  </>
                )}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL KONFIRMASI HAPUS PERMANEN (FORCE DELETE) */}
      {orderToForceDelete && createPortal(
        <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-gray-900 rounded-none max-w-md w-full p-3.5 sm:p-4 border border-gray-200 dark:border-gray-800 shadow-2xl space-y-3 animate-in zoom-in-95 duration-150 my-auto">
            <div className="w-9 h-9 bg-red-100 dark:bg-red-900/30 text-red-600 rounded-none flex items-center justify-center mx-auto border border-red-300 dark:border-red-800">
              <AlertTriangle className="w-4 h-4" />
            </div>

            <div className="text-center space-y-1">
              <h3 className="text-sm font-bold text-gray-900 dark:text-white">Hapus Permanen Pesanan #{orderToForceDelete.id}?</h3>
              <p className="text-xs text-gray-500 leading-relaxed">
                Tindakan ini akan <strong>menghapus permanen</strong> data pesanan dan seluruh berkas bukti transfer/foto dari server. Tindakan ini <strong>tidak dapat dibatalkan</strong>.
              </p>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setOrderToForceDelete(null)}
                disabled={forceDeleteMutation.isPending}
                className="flex-1 py-1.5 rounded-none font-bold text-xs text-gray-700 dark:text-gray-300 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 transition-colors border border-gray-200 dark:border-gray-700"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => forceDeleteMutation.mutate(orderToForceDelete.id)}
                disabled={forceDeleteMutation.isPending}
                className="flex-1 py-1.5 rounded-none font-bold text-xs text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 transition-colors flex items-center justify-center gap-1 shadow-xs cursor-pointer"
              >
                {forceDeleteMutation.isPending ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    Menghapus...
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" /> Ya, Hapus Permanen
                  </>
                )}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL KONFIRMASI KOSONGKAN SELURUH KOTAK SAMPAH */}
      {showEmptyTrashModal && createPortal(
        <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-gray-900 rounded-none max-w-md w-full p-3.5 sm:p-4 border border-gray-200 dark:border-gray-800 shadow-2xl space-y-3 animate-in zoom-in-95 duration-150 my-auto">
            <div className="w-9 h-9 bg-red-100 dark:bg-red-900/30 text-red-600 rounded-none flex items-center justify-center mx-auto border border-red-300 dark:border-red-800">
              <AlertTriangle className="w-4 h-4" />
            </div>

            <div className="text-center space-y-1">
              <h3 className="text-sm font-bold text-gray-900 dark:text-white">Kosongkan Kotak Sampah?</h3>
              <p className="text-xs text-gray-500 leading-relaxed">
                Seluruh <strong>{trashedOrders.length} pesanan</strong> di dalam kotak sampah akan dihapus secara permanen beserta berkas buktinya. Tindakan ini <strong>tidak dapat dibatalkan</strong>.
              </p>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowEmptyTrashModal(false)}
                disabled={emptyTrashMutation.isPending}
                className="flex-1 py-1.5 rounded-none font-bold text-xs text-gray-700 dark:text-gray-300 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 transition-colors border border-gray-200 dark:border-gray-700"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => emptyTrashMutation.mutate()}
                disabled={emptyTrashMutation.isPending}
                className="flex-1 py-1.5 rounded-none font-bold text-xs text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 transition-colors flex items-center justify-center gap-1 shadow-xs cursor-pointer"
              >
                {emptyTrashMutation.isPending ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    Mengosongkan...
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" /> Ya, Kosongkan Semua
                  </>
                )}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL VIEWER GAMBAR / BUKTI */}
      {selectedProofs.length > 0 && createPortal(
        <div className="fixed inset-0 z-[110] bg-black/90 backdrop-blur-xs flex flex-col animate-in fade-in duration-200">
          <div className="flex justify-between items-center px-3 py-2 bg-black/80 border-b border-white/10 shrink-0">
            <span className="text-white font-bold text-xs flex items-center gap-1.5">
              <ImageIcon className="w-3.5 h-3.5 text-green-400" />
              {selectedProofs.length} Foto / Berkas Bukti
            </span>
            <div className="flex items-center gap-2">
              {selectedProofOrder && (
                <button
                  type="button"
                  onClick={() => {
                    const targetOrder = selectedProofOrder;
                    setSelectedProofs([]);
                    setSelectedProofOrder(null);
                    handleOpenUploadPaymentModal(targetOrder);
                  }}
                  className="px-2 py-1 bg-green-600 hover:bg-green-700 text-white rounded-none text-xs font-bold transition-all shadow-xs flex items-center gap-1 cursor-pointer"
                  title="Bantu unggah bukti baru / tambah bukti pesanan ini"
                >
                  <UploadCloud className="w-3.5 h-3.5" /> + Unggah Bukti Baru
                </button>
              )}
              <button
                onClick={() => {
                  setSelectedProofs([]);
                  setSelectedProofOrder(null);
                }}
                className="w-7 h-7 bg-white/10 rounded-none flex items-center justify-center text-white hover:bg-white/20 transition-all border border-white/20 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3 flex flex-col items-center gap-3 pb-8">
            {selectedProofs.map((proof, idx) => {
              const displayUrl = getStorageUrl(proof);
              const fileType = getFileType(displayUrl);
              const fileName = getFileNameFromPath(proof);

              return (
                <div key={idx} className="w-full max-w-lg bg-gray-900 border border-gray-800 rounded-none p-2 flex flex-col items-center gap-1.5">
                  <div className="w-full flex items-center justify-between px-1 text-xs text-gray-400">
                    <span className="font-medium text-[11px]">Bukti {idx + 1} dari {selectedProofs.length}</span>
                    <button 
                      type="button"
                      onClick={() => openFullResolutionMedia(displayUrl, `Bukti ${idx + 1} - Pesanan #${selectedProofOrder?.id || ''}`)} 
                      className="text-green-400 hover:text-green-300 flex items-center gap-1 text-[11px] cursor-pointer bg-transparent border-0 p-0 font-medium"
                    >
                      Buka Resolusi Penuh <ExternalLink className="w-3 h-3" />
                    </button>
                  </div>

                  {fileType === 'pdf' ? (
                    <iframe 
                      src={displayUrl} 
                      title={`Bukti ${idx + 1}`} 
                      className="w-full h-[60vh] rounded-none bg-white border border-gray-800" 
                    />
                  ) : (
                    <img
                      src={displayUrl}
                      alt={`Bukti ${idx + 1}`}
                      className="w-full rounded-none object-contain max-h-[75vh] bg-black/40 border border-gray-800"
                      onError={(e) => {
                        e.target.onerror = null;
                        e.target.style.display = 'none';
                        if (e.target.nextSibling) {
                          e.target.nextSibling.style.display = 'flex';
                        }
                      }}
                    />
                  )}

                  <div
                    style={{ display: 'none' }}
                    className="w-full h-40 rounded-none bg-gray-800 border border-gray-700 flex flex-col items-center justify-center text-gray-400 text-sm gap-2"
                  >
                    <FileText className="w-8 h-8 opacity-40 text-green-400" />
                    <span className="text-xs">Pratinjau langsung tidak tersedia untuk format ini</span>
                    <a href={displayUrl} target="_blank" rel="noreferrer" className="text-green-400 text-xs underline break-all px-4 text-center">Buka Berkas ({fileName})</a>
                  </div>
                </div>
              );
            })}
          </div>
        </div>,
        document.body
      )}

      {/* MODAL KONFIRMASI BATALKAN PESANAN */}
      {orderToCancel && createPortal(
        <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-gray-900 rounded-none max-w-md w-full p-3.5 sm:p-4 border border-gray-200 dark:border-gray-800 shadow-2xl space-y-3 animate-in zoom-in-95 duration-150 my-auto">
            <div className="w-9 h-9 bg-red-100 dark:bg-red-900/30 text-red-600 rounded-none flex items-center justify-center mx-auto border border-red-300 dark:border-red-800">
              <AlertTriangle className="w-4 h-4" />
            </div>

            <div className="text-center space-y-1">
              <h3 className="text-sm font-bold text-gray-900 dark:text-white">
                Batalkan Pesanan #{orderToCancel.id}?
              </h3>
              <p className="text-xs text-gray-500 leading-relaxed">
                {orderToCancel.status === 'completed' ? (
                  <>
                    Pesanan ini <strong>sudah diselesaikan oleh kurir</strong>. Membatalkannya akan mengubah status menjadi <span className="text-red-600 font-bold">Dibatalkan</span> dan mengembalikan stok produk.
                  </>
                ) : (
                  <>
                    Status pesanan <strong>#{orderToCancel.id}</strong> ({orderToCancel.canteen?.name}) milik <strong>{orderToCancel.user?.santri_name || orderToCancel.user?.name}</strong> akan diubah menjadi <span className="text-red-600 font-bold">Dibatalkan</span>.
                  </>
                )}
              </p>
            </div>

            {/* Input Alasan Pembatalan */}
            <div className="space-y-1 text-left">
              <label className="text-[11px] font-semibold text-gray-700 dark:text-gray-300">
                Alasan Pembatalan (Opsional):
              </label>
              <input
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Contoh: Kesalahan input kurir, salah tujuan, dll."
                className="w-full px-2.5 py-1.5 rounded-none border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white text-xs focus:ring-1 focus:ring-red-500 focus:outline-hidden"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setOrderToCancel(null);
                  setCancelReason('');
                }}
                disabled={cancelOrderMutation.isPending}
                className="flex-1 py-1.5 rounded-none font-bold text-xs text-gray-700 dark:text-gray-300 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 transition-colors border border-gray-200 dark:border-gray-700"
              >
                Kembali
              </button>
              <button
                type="button"
                onClick={() => cancelOrderMutation.mutate({ id: orderToCancel.id, reason: cancelReason })}
                disabled={cancelOrderMutation.isPending}
                className="flex-1 py-1.5 rounded-none font-bold text-xs text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 transition-colors flex items-center justify-center gap-1 shadow-xs cursor-pointer"
              >
                {cancelOrderMutation.isPending ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    Membatalkan...
                  </>
                ) : (
                  <>
                    <X className="w-3.5 h-3.5" /> Ya, Batalkan
                  </>
                )}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL UBAH STATUS PESANAN & PEMBAYARAN */}
      {orderToChangeStatus && createPortal(
        <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-gray-900 rounded-none max-w-md w-full p-3.5 sm:p-4 border border-gray-200 dark:border-gray-800 shadow-2xl space-y-2.5 animate-in zoom-in-95 duration-150 my-auto">
            <div className="w-9 h-9 bg-green-100 dark:bg-green-900/40 text-green-600 dark:text-green-400 rounded-none flex items-center justify-center mx-auto border border-green-300 dark:border-green-800">
              <RotateCcw className="w-4 h-4" />
            </div>

            <div className="text-center space-y-0.5">
              <h3 className="text-sm font-bold text-gray-900 dark:text-white">
                Ubah Status Pesanan #{orderToChangeStatus.id}
              </h3>
              <p className="text-[11px] text-gray-500 font-medium">
                {orderToChangeStatus.canteen?.name} • {orderToChangeStatus.user?.santri_name || orderToChangeStatus.user?.name}
              </p>
            </div>

            {/* Kotak Ringkasan Status Saat Ini */}
            <div className="bg-gray-50 dark:bg-gray-800/80 p-2 rounded-none border border-gray-200 dark:border-gray-700/60 flex items-center justify-between text-xs">
              <div>
                <span className="text-gray-400 block text-[9px] uppercase font-bold tracking-wider mb-0.5">Status Saat Ini:</span>
                <span className={`inline-flex items-center px-1.5 py-0.5 rounded-none font-bold text-[10px] ${
                  orderToChangeStatus.status === 'completed'
                    ? 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300'
                    : orderToChangeStatus.status === 'processing'
                    ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300'
                    : orderToChangeStatus.status === 'cancelled'
                    ? 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300'
                    : 'bg-gray-200 text-gray-800 dark:bg-gray-700 dark:text-gray-300'
                }`}>
                  {orderToChangeStatus.status === 'completed'
                    ? '✅ Selesai'
                    : orderToChangeStatus.status === 'processing'
                    ? '🚚 Sedang Diproses'
                    : orderToChangeStatus.status === 'cancelled'
                    ? '❌ Dibatalkan'
                    : '⏳ Pending'}
                </span>
              </div>

              <div className="text-right">
                <span className="text-gray-400 block text-[9px] uppercase font-bold tracking-wider mb-0.5">Pembayaran:</span>
                <span className={`inline-flex items-center px-1.5 py-0.5 rounded-none font-bold text-[10px] ${
                  orderToChangeStatus.payment_status === 'paid'
                    ? 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300'
                    : orderToChangeStatus.payment_status === 'waiting_confirmation'
                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                    : 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                }`}>
                  {orderToChangeStatus.payment_status === 'paid'
                    ? '💳 Lunas'
                    : orderToChangeStatus.payment_status === 'waiting_confirmation'
                    ? '⏳ Menunggu Validasi'
                    : '⚠️ Belum Bayar'}
                </span>
              </div>
            </div>

            {/* 1. Dropdown Status Pesanan */}
            <div className="space-y-1 text-left">
              <label className="text-[11px] font-semibold text-gray-700 dark:text-gray-300 flex items-center justify-between">
                <span>Pilih Status Pesanan:</span>
                <span className="text-[10px] font-normal text-gray-400">Default: status saat ini</span>
              </label>
              <select
                value={selectedNewStatus}
                onChange={(e) => setSelectedNewStatus(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-none border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white text-xs font-semibold focus:ring-1 focus:ring-green-500 focus:outline-hidden"
              >
                <option value="pending">⏳ Belum Dikonfirmasi (Pending / Menunggu)</option>
                <option value="processing">🚚 Sedang Diproses / Diantar (Processing)</option>
                <option value="completed">✅ Selesai (Completed)</option>
                <option value="cancelled">❌ Dibatalkan (Cancelled)</option>
              </select>
            </div>

            {/* 2. Dropdown Status Pembayaran */}
            <div className="space-y-1 text-left">
              <label className="text-[11px] font-semibold text-gray-700 dark:text-gray-300 flex items-center justify-between">
                <span>Pilih Status Pembayaran:</span>
                <span className="text-[10px] font-normal text-gray-400">Default: status bayar saat ini</span>
              </label>
              <select
                value={selectedNewPaymentStatus}
                onChange={(e) => setSelectedNewPaymentStatus(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-none border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white text-xs font-semibold focus:ring-1 focus:ring-green-500 focus:outline-hidden"
              >
                <option value="unpaid">⚠️ Belum Bayar (Unpaid)</option>
                <option value="waiting_confirmation">⏳ Menunggu Validasi (Waiting Confirmation)</option>
                <option value="paid">💳 Sudah Bayar / Lunas (Paid)</option>
              </select>
            </div>

            {/* Courier info / assignment box */}
            {orderToChangeStatus.is_custom ? (
              <div className="pt-0.5">
                <div className="p-2 bg-green-50 dark:bg-green-950/40 border border-green-300 dark:border-green-800 text-left text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-bold text-green-800 dark:text-green-300">
                      <ArrowRightLeft className="w-3.5 h-3.5 text-green-600 dark:text-green-400" />
                      <span>Kurir Pesanan Khusus (Lintas Status)</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const target = orderToChangeStatus;
                        setOrderToChangeStatus(null);
                        setTransferCustomOrder(target);
                      }}
                      className="px-1.5 py-0.5 bg-white dark:bg-gray-900 border border-green-400 dark:border-green-700 text-[10px] font-bold text-green-700 dark:text-green-300 hover:bg-green-100 rounded-none cursor-pointer"
                    >
                      Riwayat / Alasan
                    </button>
                  </div>
                  <select
                    value={selectedNewCourierId}
                    onChange={(e) => setSelectedNewCourierId(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-none border border-green-300 dark:border-green-700 bg-white dark:bg-gray-800 text-xs font-semibold text-gray-900 dark:text-white"
                  >
                    <option value="">-- Lepas ke Antrean Bebas (Tanpa Kurir) --</option>
                    {couriersList.map((k) => (
                      <option key={k.id} value={String(k.id)}>
                        {k.name} {k.is_working === false ? '(Istirahat)' : '(Online)'}
                      </option>
                    ))}
                  </select>
                  <p className="text-[10px] text-green-700 dark:text-green-400">
                    Pesanan khusus dapat dipindahkan ke kurir mana saja pada status selain Selesai.
                  </p>
                </div>
              </div>
            ) : selectedNewStatus === 'processing' && !orderToChangeStatus.is_custom && (
              <div className="pt-0.5">
                {orderToChangeStatus.canteen?.couriers && orderToChangeStatus.canteen.couriers.length > 0 ? (
                  <div className="p-2 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-left text-xs space-y-1">
                    <div className="flex items-center gap-1.5 font-bold text-emerald-800 dark:text-emerald-300">
                      <Truck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>Kurir Toko ({orderToChangeStatus.canteen?.name}):</span>
                    </div>
                    {orderToChangeStatus.canteen.couriers.length === 1 ? (
                      <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                        Pesanan otomatis akan diterima oleh kurir <strong>{orderToChangeStatus.canteen.couriers[0].name}</strong>.
                      </p>
                    ) : (
                      <div className="space-y-1">
                        <label className="text-[10px] text-emerald-700 dark:text-emerald-300 block">Pilih Kurir Toko:</label>
                        <select
                          value={selectedNewCourierId || orderToChangeStatus.canteen.couriers[0]?.id}
                          onChange={(e) => setSelectedNewCourierId(e.target.value)}
                          className="w-full px-2 py-1 rounded-none border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-gray-800 text-xs font-semibold text-gray-900 dark:text-white"
                        >
                          {orderToChangeStatus.canteen.couriers.map((k) => (
                            <option key={k.id} value={k.id}>🛵 {k.name}</option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="p-2 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-left text-xs space-y-1">
                    <div className="flex items-center gap-1.5 font-bold text-amber-800 dark:text-amber-300">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Toko Belum Ada Kurirnya!</span>
                    </div>
                    <p className="text-[11px] text-amber-700 dark:text-amber-400 leading-snug">
                      Toko <strong>{orderToChangeStatus.canteen?.name}</strong> belum memiliki kurir yang ditugaskan. Pesanan tidak dapat dilanjutkan sebelum ada kurir di toko ini.
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* 3. Pilihan Jadwal / Tanggal Pesanan Dilanjutkan */}
            <div className="space-y-1.5 text-left border-t border-gray-100 dark:border-gray-800 pt-2">
              <label className="text-[11px] font-semibold text-gray-700 dark:text-gray-300 flex items-center justify-between">
                <span className="flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-green-600 dark:text-green-400" />
                  Jadwalkan / Tanggal Pesanan:
                </span>
                <span className="text-[9.5px] text-gray-400 font-mono">
                  {orderToChangeStatus.created_at ? new Date(orderToChangeStatus.created_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }) : ''}
                </span>
              </label>

              <div className="grid grid-cols-4 gap-1">
                <button
                  type="button"
                  onClick={() => setSelectedOrderDateMode('keep')}
                  className={`py-1 px-1 text-[10px] font-bold border rounded-none transition-colors cursor-pointer ${
                    selectedOrderDateMode === 'keep'
                      ? 'bg-gray-800 text-white dark:bg-gray-200 dark:text-gray-900 border-gray-800 dark:border-gray-200'
                      : 'bg-gray-50 text-gray-700 dark:bg-gray-800 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-gray-100'
                  }`}
                >
                  Asli
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedOrderDateMode('today')}
                  className={`py-1 px-1 text-[10px] font-bold border rounded-none transition-colors flex items-center justify-center gap-0.5 cursor-pointer ${
                    selectedOrderDateMode === 'today'
                      ? 'bg-green-600 text-white border-green-600'
                      : 'bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-300 border-green-200 dark:border-green-800 hover:bg-green-100'
                  }`}
                >
                  ⚡ Hari Ini
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedOrderDateMode('tomorrow')}
                  className={`py-1 px-1 text-[10px] font-bold border rounded-none transition-colors flex items-center justify-center gap-0.5 cursor-pointer ${
                    selectedOrderDateMode === 'tomorrow'
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 border-amber-200 dark:border-amber-800 hover:bg-amber-100'
                  }`}
                >
                  ☀️ Besok
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedOrderDateMode('custom')}
                  className={`py-1 px-1 text-[10px] font-bold border rounded-none transition-colors flex items-center justify-center gap-0.5 cursor-pointer ${
                    selectedOrderDateMode === 'custom'
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 border-blue-200 dark:border-blue-800 hover:bg-blue-100'
                  }`}
                >
                  📅 Lainnya
                </button>
              </div>

              {selectedOrderDateMode === 'custom' && (
                <div className="pt-1">
                  <input
                    type="date"
                    value={selectedOrderCustomDate}
                    onChange={(e) => setSelectedOrderCustomDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-none border border-blue-300 dark:border-blue-700 bg-blue-50/50 dark:bg-blue-950/30 text-gray-900 dark:text-white text-xs font-semibold focus:ring-1 focus:ring-blue-500 focus:outline-hidden"
                  />
                  <p className="text-[9.5px] text-blue-600 dark:text-blue-400 mt-0.5">
                    Pilih tanggal kapan pesanan ini ingin dilanjutkan dan masuk ke rekap.
                  </p>
                </div>
              )}

              {selectedOrderDateMode === 'tomorrow' && (
                <p className="text-[9.5px] text-amber-700 dark:text-amber-400">
                  Pesanan akan dijadwalkan untuk <strong>Besok</strong> ({(() => {
                    const d = new Date();
                    d.setDate(d.getDate() + 1);
                    return d.toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short' });
                  })()}) dan masuk antrean besok.
                </p>
              )}

              {selectedOrderDateMode === 'today' && (
                <p className="text-[9.5px] text-green-700 dark:text-green-400">
                  Pesanan akan dipindahkan ke <strong>Hari Ini</strong> ({new Date().toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short' })}).
                </p>
              )}
            </div>

            {/* Shortcut Unggah Bukti Bayar */}
            <div className="pt-0.5">
              <button
                type="button"
                onClick={() => {
                  const targetOrder = orderToChangeStatus;
                  setOrderToChangeStatus(null);
                  handleOpenUploadPaymentModal(targetOrder);
                }}
                className="w-full py-1.5 px-2 bg-green-50 hover:bg-green-100 dark:bg-green-950/40 dark:hover:bg-green-900/50 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-800 rounded-none text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <UploadCloud className="w-3.5 h-3.5 text-green-600 dark:text-green-400" />
                <span>Unggah / Tambah Bukti Transfer</span>
              </button>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setOrderToChangeStatus(null)}
                disabled={updateStatusMutation.isPending}
                className="flex-1 py-1.5 rounded-none font-bold text-xs text-gray-700 dark:text-gray-300 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 transition-colors border border-gray-200 dark:border-gray-700"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  if (selectedNewStatus === 'processing' && !orderToChangeStatus.is_custom) {
                    const couriers = orderToChangeStatus.canteen?.couriers || [];
                    if (couriers.length === 0) {
                      toast.error(`Toko "${orderToChangeStatus.canteen?.name || 'ini'}" belum ada kurirnya. Silakan tugaskan kurir ke toko ini terlebih dahulu.`);
                      return;
                    }
                  }

                  let targetDateVal = undefined;
                  if (selectedOrderDateMode === 'today') {
                    const d = new Date();
                    targetDateVal = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                  } else if (selectedOrderDateMode === 'tomorrow') {
                    const d = new Date();
                    d.setDate(d.getDate() + 1);
                    targetDateVal = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                  } else if (selectedOrderDateMode === 'custom' && selectedOrderCustomDate) {
                    targetDateVal = selectedOrderCustomDate;
                  }

                  const isCustomNonCompleted = Boolean(orderToChangeStatus.is_custom) && selectedNewStatus !== 'completed';
                  updateStatusMutation.mutate({
                    id: orderToChangeStatus.id,
                    status: selectedNewStatus,
                    payment_status: selectedNewPaymentStatus,
                    courier_id: selectedNewCourierId ? parseInt(selectedNewCourierId) : undefined,
                    clear_courier: isCustomNonCompleted && selectedNewCourierId === '' ? true : undefined,
                    target_date: targetDateVal
                  });
                }}
                disabled={updateStatusMutation.isPending}
                className="flex-1 py-1.5 rounded-none font-bold text-xs text-white bg-green-600 hover:bg-green-700 disabled:opacity-50 transition-colors flex items-center justify-center gap-1 shadow-xs cursor-pointer"
              >
                {updateStatusMutation.isPending ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    Menyimpan...
                  </>
                ) : (
                  <>
                    <CheckCircle className="w-3.5 h-3.5" /> Simpan Perubahan
                  </>
                )}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL UBAH STATUS & JADWAL 1 KESATUAN WADAH GABUNGAN */}
      {groupToChangeStatus && createPortal(
        <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-gray-900 rounded-none max-w-md w-full p-3.5 sm:p-4 border border-gray-200 dark:border-gray-800 shadow-2xl space-y-2.5 animate-in zoom-in-95 duration-150 my-auto">
            <div className="w-9 h-9 bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 rounded-none flex items-center justify-center mx-auto border border-blue-300 dark:border-blue-800">
              <RotateCcw className="w-4 h-4" />
            </div>

            <div className="text-center space-y-0.5">
              <h3 className="text-sm font-bold text-gray-900 dark:text-white">
                Ubah Status & Jadwal Wadah ({groupToChangeStatus.orders.length} Toko)
              </h3>
              <p className="text-[11px] text-gray-500 font-medium truncate">
                {groupToChangeStatus.checkoutId ? `🔖 ${groupToChangeStatus.checkoutId}` : `#ORD-${groupToChangeStatus.orders[0]?.id}`} • {groupToChangeStatus.user?.santri_name || groupToChangeStatus.user?.name}
              </p>
            </div>

            {/* List Toko Dalam Wadah */}
            <div className="bg-gray-50 dark:bg-gray-800/80 p-2 rounded-none border border-gray-200 dark:border-gray-700/60 text-xs space-y-1">
              <span className="text-gray-400 block text-[9px] uppercase font-bold tracking-wider">Toko Dalam Wadah Ini:</span>
              <div className="flex flex-wrap gap-1">
                {groupToChangeStatus.orders.map((o) => (
                  <span
                    key={o.id}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-none text-[10px] font-semibold bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300"
                  >
                    <span>{o.canteen?.name || 'Toko'}</span>
                    <span className="font-mono text-[9px] text-gray-400">#{o.id}</span>
                  </span>
                ))}
              </div>
            </div>

            {/* 1. Dropdown Status Seluruh Pesanan di Wadah */}
            <div className="space-y-1 text-left">
              <label className="text-[11px] font-semibold text-gray-700 dark:text-gray-300 flex items-center justify-between">
                <span>Pilih Status Pesanan (Semua Toko):</span>
                <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 font-bold">
                  Status Saat Ini: {(groupToChangeStatus.orders[0]?.status || 'pending').toUpperCase()}
                </span>
              </label>
              <select
                value={selectedGroupStatus}
                onChange={(e) => setSelectedGroupStatus(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-none border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white text-xs font-semibold focus:ring-1 focus:ring-green-500 focus:outline-hidden"
              >
                <option value="pending">⏳ Belum Dikonfirmasi (Pending)</option>
                <option value="processing">🚚 Sedang Diproses / Diantar (Processing)</option>
                <option value="completed">✅ Selesai Semua (Completed)</option>
                <option value="cancelled">❌ Batalkan Semua (Cancelled)</option>
              </select>
            </div>

            {/* 2. Dropdown Status Pembayaran Seluruh Wadah */}
            <div className="space-y-1 text-left">
              <label className="text-[11px] font-semibold text-gray-700 dark:text-gray-300 flex items-center justify-between">
                <span>Pilih Status Pembayaran Wadah:</span>
                <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 font-bold">
                  Saat Ini: {groupToChangeStatus.orders.every(o => o.payment_status === 'paid') ? 'LUNAS (PAID)' : groupToChangeStatus.orders.some(o => o.payment_status === 'waiting_confirmation') ? 'VERIFIKASI' : 'BELUM BAYAR (UNPAID)'}
                </span>
              </label>
              <select
                value={selectedGroupPaymentStatus}
                onChange={(e) => setSelectedGroupPaymentStatus(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-none border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white text-xs font-semibold focus:ring-1 focus:ring-green-500 focus:outline-hidden"
              >
                <option value="unpaid">⚠️ Belum Bayar (Unpaid)</option>
                <option value="waiting_confirmation">⏳ Menunggu Validasi (Waiting Confirmation)</option>
                <option value="paid">💳 Sudah Bayar / Lunas Semua (Paid)</option>
              </select>
            </div>

            {/* 3. Jadwalkan / Tanggal Pesanan Wadah */}
            <div className="space-y-1 text-left border-t border-dashed border-gray-200 dark:border-gray-700 pt-2">
              <label className="text-[11px] font-semibold text-gray-700 dark:text-gray-300 flex items-center justify-between">
                <span className="flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-green-600 dark:text-green-400" />
                  Jadwalkan Seluruh Wadah:
                </span>
                <span className="text-[9.5px] text-gray-400 font-mono">
                  {groupToChangeStatus.orders[0]?.created_at ? new Date(groupToChangeStatus.orders[0].created_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }) : ''}
                </span>
              </label>

              <div className="grid grid-cols-4 gap-1">
                <button
                  type="button"
                  onClick={() => setSelectedGroupDateMode('keep')}
                  className={`py-1 px-1 text-[10px] font-bold border rounded-none transition-colors cursor-pointer ${
                    selectedGroupDateMode === 'keep'
                      ? 'bg-gray-800 text-white dark:bg-gray-200 dark:text-gray-900 border-gray-800 dark:border-gray-200'
                      : 'bg-gray-50 text-gray-700 dark:bg-gray-800 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-gray-100'
                  }`}
                >
                  Asli
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedGroupDateMode('today')}
                  className={`py-1 px-1 text-[10px] font-bold border rounded-none transition-colors flex items-center justify-center gap-0.5 cursor-pointer ${
                    selectedGroupDateMode === 'today'
                      ? 'bg-green-600 text-white border-green-600'
                      : 'bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-300 border-green-200 dark:border-green-800 hover:bg-green-100'
                  }`}
                >
                  ⚡ Hari Ini
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedGroupDateMode('tomorrow')}
                  className={`py-1 px-1 text-[10px] font-bold border rounded-none transition-colors flex items-center justify-center gap-0.5 cursor-pointer ${
                    selectedGroupDateMode === 'tomorrow'
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 border-amber-200 dark:border-amber-800 hover:bg-amber-100'
                  }`}
                >
                  ☀️ Besok
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedGroupDateMode('custom')}
                  className={`py-1 px-1 text-[10px] font-bold border rounded-none transition-colors flex items-center justify-center gap-0.5 cursor-pointer ${
                    selectedGroupDateMode === 'custom'
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 border-blue-200 dark:border-blue-800 hover:bg-blue-100'
                  }`}
                >
                  📅 Lainnya
                </button>
              </div>

              {selectedGroupDateMode === 'custom' && (
                <div className="pt-1">
                  <input
                    type="date"
                    value={selectedGroupCustomDate}
                    onChange={(e) => setSelectedGroupCustomDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-none border border-blue-300 dark:border-blue-700 bg-blue-50/50 dark:bg-blue-950/30 text-gray-900 dark:text-white text-xs font-semibold focus:ring-1 focus:ring-blue-500 focus:outline-hidden"
                  />
                  <p className="text-[9.5px] text-blue-600 dark:text-blue-400 mt-0.5">
                    Pilih tanggal target antrean dan rekap untuk seluruh pesanan di wadah ini.
                  </p>
                </div>
              )}

              {selectedGroupDateMode === 'tomorrow' && (
                <p className="text-[9.5px] text-amber-700 dark:text-amber-400">
                  Seluruh pesanan dalam wadah akan dijadwalkan untuk <strong>Besok</strong> ({(() => {
                    const d = new Date();
                    d.setDate(d.getDate() + 1);
                    return d.toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short' });
                  })()}).
                </p>
              )}

              {selectedGroupDateMode === 'today' && (
                <p className="text-[9.5px] text-green-700 dark:text-green-400">
                  Seluruh pesanan dalam wadah akan dipindahkan ke antrean <strong>Hari Ini</strong>.
                </p>
              )}
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setGroupToChangeStatus(null)}
                disabled={batchUpdateStatusMutation.isPending}
                className="flex-1 py-1.5 rounded-none font-bold text-xs text-gray-700 dark:text-gray-300 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 transition-colors border border-gray-200 dark:border-gray-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  let targetDateVal = undefined;
                  if (selectedGroupDateMode === 'today') {
                    const d = new Date();
                    targetDateVal = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                  } else if (selectedGroupDateMode === 'tomorrow') {
                    const d = new Date();
                    d.setDate(d.getDate() + 1);
                    targetDateVal = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                  } else if (selectedGroupDateMode === 'custom' && selectedGroupCustomDate) {
                    targetDateVal = selectedGroupCustomDate;
                  }

                  batchUpdateStatusMutation.mutate({
                    order_ids: groupToChangeStatus.orders.map(o => o.id),
                    status: selectedGroupStatus,
                    payment_status: selectedGroupPaymentStatus,
                    target_date: targetDateVal
                  });
                }}
                disabled={batchUpdateStatusMutation.isPending}
                className="flex-1 py-1.5 rounded-none font-bold text-xs text-white bg-green-600 hover:bg-green-700 disabled:opacity-50 transition-colors flex items-center justify-center gap-1 shadow-xs cursor-pointer"
              >
                {batchUpdateStatusMutation.isPending ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    Menerapkan...
                  </>
                ) : (
                  <>
                    <CheckCircle className="w-3.5 h-3.5" /> Terapkan ke Wadah
                  </>
                )}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL KONFIRMASI HAPUS 1 KESATUAN WADAH (SOFT DELETE BATCH) */}
      {groupToDelete && createPortal(
        <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-gray-900 rounded-none max-w-md w-full p-3.5 sm:p-4 border border-gray-200 dark:border-gray-800 shadow-2xl space-y-3 animate-in zoom-in-95 duration-150 my-auto">
            <div className="w-9 h-9 bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400 rounded-none flex items-center justify-center mx-auto border border-amber-300 dark:border-amber-800">
              <Trash2 className="w-4 h-4" />
            </div>

            <div className="text-center space-y-1">
              <h3 className="text-sm font-bold text-gray-900 dark:text-white">
                Hapus Seluruh Wadah ({groupToDelete.orders.length} Toko)?
              </h3>
              <p className="text-xs text-gray-500">
                Wadah <strong className="text-gray-800 dark:text-gray-200">{groupToDelete.checkoutId || `#ORD-${groupToDelete.orders[0]?.id}`}</strong> atas nama{' '}
                <strong className="text-gray-800 dark:text-gray-200">{groupToDelete.user?.santri_name || groupToDelete.user?.name}</strong> senilai{' '}
                <strong className="text-green-600 font-mono">
                  Rp {groupToDelete.orders.reduce((sum, o) => sum + parseFloat(o.total_price || 0), 0).toLocaleString('id-ID')}
                </strong>{' '}
                akan dipindahkan ke <strong>Kotak Sampah</strong>.
              </p>
              
              <div className="bg-gray-50 dark:bg-gray-800/80 p-2 rounded-none border border-gray-200 dark:border-gray-700/60 text-left text-[11px] space-y-1">
                <span className="text-gray-400 block text-[9px] uppercase font-bold tracking-wider">Toko yang terdampak:</span>
                <div className="flex flex-wrap gap-1">
                  {groupToDelete.orders.map(o => (
                    <span key={o.id} className="px-1.5 py-0.5 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 text-[10px]">
                      {o.canteen?.name} (#{o.id})
                    </span>
                  ))}
                </div>
              </div>

              <p className="text-[10px] text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 p-1.5 rounded-none border border-amber-200 dark:border-amber-800 text-left">
                💡 Seluruh pesanan di dalam wadah ini tidak akan muncul di daftar aktif atau rekap toko, dan dapat Anda <strong>pulihkan (restore)</strong> kapan saja dari tab Kotak Sampah.
              </p>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setGroupToDelete(null)}
                disabled={batchDeleteOrderMutation.isPending}
                className="flex-1 py-1.5 rounded-none font-bold text-xs text-gray-700 dark:text-gray-300 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 transition-colors border border-gray-200 dark:border-gray-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  batchDeleteOrderMutation.mutate({
                    order_ids: groupToDelete.orders.map(o => o.id)
                  });
                }}
                disabled={batchDeleteOrderMutation.isPending}
                className="flex-1 py-1.5 rounded-none font-bold text-xs text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 transition-colors flex items-center justify-center gap-1 shadow-xs cursor-pointer"
              >
                {batchDeleteOrderMutation.isPending ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    Memindahkan...
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" /> Pindahkan ke Sampah
                  </>
                )}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL UNGGAH BUKTI PEMBAYARAN OLEH ADMIN */}
      {orderToUploadProof && createPortal(
        <div className="fixed inset-0 z-[105] bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-gray-900 rounded-none max-w-md w-full p-3.5 sm:p-4 border border-gray-200 dark:border-gray-800 shadow-2xl space-y-2.5 animate-in zoom-in-95 duration-150 my-auto">
            {/* Header Modal */}
            <div className="flex items-center justify-between pb-2 border-b border-gray-100 dark:border-gray-800">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-none bg-green-100 dark:bg-green-900/40 text-green-600 dark:text-green-400 flex items-center justify-center border border-green-300 dark:border-green-800">
                  <UploadCloud className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-gray-900 dark:text-white leading-tight">
                    Unggah Bukti Bayar
                  </h3>
                  <p className="text-[10px] text-gray-500 dark:text-gray-400">
                    Pesanan #{orderToUploadProof.id} • {orderToUploadProof.canteen?.name || 'Toko'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setOrderToUploadProof(null);
                  setProofFiles([]);
                }}
                className="w-7 h-7 rounded-none bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-500 flex items-center justify-center transition-colors border border-gray-200 dark:border-gray-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Info Santri & Tagihan */}
            <div className="bg-gray-50 dark:bg-gray-800/60 rounded-none p-2.5 border border-gray-200 dark:border-gray-700/60 space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-gray-500 dark:text-gray-400 text-[11px]">Santri / Pemesan:</span>
                <span className="font-bold text-gray-900 dark:text-white truncate max-w-[200px] text-right text-[11px]">
                  {orderToUploadProof.user?.santri_name || orderToUploadProof.user?.name}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-gray-500 dark:text-gray-400 text-[11px]">Kamar / Lokasi:</span>
                <span className="font-semibold text-gray-700 dark:text-gray-300 text-[11px]">
                  {orderToUploadProof.user?.santri_room || orderToUploadProof.delivery_location || '-'}
                </span>
              </div>
              <div className="pt-1.5 border-t border-gray-200 dark:border-gray-700/60 flex items-center justify-between">
                <span className="text-xs font-bold text-gray-700 dark:text-gray-300">Total Tagihan:</span>
                <span className="text-sm font-black text-green-600 dark:text-green-400 font-mono">
                  Rp {parseFloat(orderToUploadProof.total_price || 0).toLocaleString('id-ID')}
                </span>
              </div>
            </div>

            {/* Bukti Yang Sudah Ada (Jika Ada) */}
            {orderToUploadProof.proof_of_payment && orderToUploadProof.proof_of_payment.length > 0 && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-bold text-gray-700 dark:text-gray-300">
                  <span>Bukti Tersimpan ({orderToUploadProof.proof_of_payment.length}):</span>
                  <span className="text-[9px] text-gray-400 font-normal">Klik tombol hapus untuk membatalkan</span>
                </div>
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {(Array.isArray(orderToUploadProof.proof_of_payment) 
                    ? orderToUploadProof.proof_of_payment 
                    : [orderToUploadProof.proof_of_payment]
                  ).map((p, pIdx) => (
                    <div key={pIdx} className="relative group shrink-0 w-14 h-14 rounded-none overflow-hidden border border-gray-200 dark:border-gray-700 bg-black/10">
                      <img src={getStorageUrl(p)} alt="Bukti" className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm('Hapus berkas bukti ini?')) {
                            deleteProofMutation.mutate({
                              id: orderToUploadProof.id,
                              type: 'proof_of_payment',
                              path: p
                            });
                          }
                        }}
                        disabled={deleteProofMutation.isPending}
                        className="absolute inset-0 bg-red-600/80 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                        title="Hapus berkas ini"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Tombol Pilih File & Kamera */}
            <div className="space-y-1.5">
              <input
                type="file"
                ref={proofFileInputRef}
                multiple
                accept="image/*,application/pdf"
                className="hidden"
                onChange={(e) => handleProofFilesSelected(e.target.files)}
              />
              <input
                type="file"
                ref={proofCameraInputRef}
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => handleProofFilesSelected(e.target.files)}
              />

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={isCompressingProof || uploadPaymentProofMutation.isPending}
                  onClick={() => proofCameraInputRef.current?.click()}
                  className="py-2 px-2 bg-gray-50 hover:bg-green-50/80 dark:bg-gray-800/80 dark:hover:bg-green-950/40 border border-gray-200 dark:border-gray-700 hover:border-green-400 rounded-none text-gray-700 dark:text-gray-200 flex flex-col items-center justify-center gap-1 transition-all text-xs font-bold cursor-pointer"
                >
                  <Camera className="w-4 h-4 text-green-600 dark:text-green-400" />
                  <span>Ambil Foto</span>
                </button>

                <button
                  type="button"
                  disabled={isCompressingProof || uploadPaymentProofMutation.isPending}
                  onClick={() => proofFileInputRef.current?.click()}
                  className="py-2 px-2 bg-gray-50 hover:bg-green-50/80 dark:bg-gray-800/80 dark:hover:bg-green-950/40 border border-gray-200 dark:border-gray-700 hover:border-green-400 rounded-none text-gray-700 dark:text-gray-200 flex flex-col items-center justify-center gap-1 transition-all text-xs font-bold cursor-pointer"
                >
                  <FileUp className="w-4 h-4 text-green-600 dark:text-green-400" />
                  <span>Pilih dari Galeri</span>
                </button>
              </div>

              <p className="text-[9px] text-gray-400 text-center">
                Mendukung JPG, PNG, WEBP, PDF (Maks 15MB/berkas, auto kompresi cerdas)
              </p>
            </div>

            {/* List Berkas Yang Dipilih */}
            {proofFiles.length > 0 && (
              <div className="space-y-1">
                <span className="text-[11px] font-bold text-gray-700 dark:text-gray-300 block">
                  Berkas Terpilih ({proofFiles.length}):
                </span>
                <div className="grid grid-cols-2 gap-1.5 max-h-40 overflow-y-auto pr-1">
                  {proofFiles.map((file, fIdx) => {
                    const isImg = isImageFile(file);
                    return (
                      <div key={fIdx} className="relative rounded-none border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 p-1.5 flex flex-col justify-between">
                        {isImg ? (
                          <div className="aspect-video w-full rounded-none overflow-hidden bg-black/5 mb-1">
                            <img src={URL.createObjectURL(file)} alt="Preview" className="w-full h-full object-cover" />
                          </div>
                        ) : (
                          <div className="aspect-video w-full rounded-none bg-green-50 dark:bg-green-950/40 flex flex-col items-center justify-center text-green-600 dark:text-green-400 mb-1">
                            <FileText className="w-4 h-4" />
                            <span className="text-[8px] font-bold uppercase mt-0.5">PDF</span>
                          </div>
                        )}
                        <p className="text-[10px] font-semibold text-gray-800 dark:text-gray-200 truncate" title={file.name}>
                          {file.name}
                        </p>
                        <div className="flex items-center justify-between text-[9px] text-gray-400 mt-0.5">
                          <span className="font-mono">{formatFileSize(file.size)}</span>
                          {file.originalSize && file.originalSize > file.size && (
                            <span className="text-green-600 font-bold font-mono">
                              (-{Math.round((1 - file.size / file.originalSize) * 100)}%)
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => setProofFiles((prev) => prev.filter((_, i) => i !== fIdx))}
                          className="absolute top-1 right-1 bg-red-600 hover:bg-red-700 text-white p-0.5 rounded-none shadow-xs cursor-pointer"
                          title="Hapus berkas"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Pilihan Status Pembayaran */}
            <div className="space-y-1 text-left">
              <label className="text-[11px] font-semibold text-gray-700 dark:text-gray-300 block">
                Ubah Status Pembayaran Menjadi:
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setUploadPaymentStatus('paid')}
                  className={`p-1.5 rounded-none border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    uploadPaymentStatus === 'paid'
                      ? 'bg-green-50 dark:bg-green-950/60 border-green-500 text-green-700 dark:text-green-300 ring-1 ring-green-500'
                      : 'bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400'
                  }`}
                >
                  <CheckCircle className="w-3.5 h-3.5 text-green-600" />
                  <span>Langsung Lunas</span>
                </button>
                <button
                  type="button"
                  onClick={() => setUploadPaymentStatus('waiting_confirmation')}
                  className={`p-1.5 rounded-none border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    uploadPaymentStatus === 'waiting_confirmation'
                      ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-500 text-amber-800 dark:text-amber-300 ring-1 ring-amber-500'
                      : 'bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5 text-amber-600" />
                  <span>Menunggu Validasi</span>
                </button>
              </div>
            </div>

            {/* Input Catatan Tambahan Bukti Bayar */}
            <div className="space-y-1 text-left">
              <label className="text-[11px] font-semibold text-gray-700 dark:text-gray-300 flex items-center justify-between">
                <span>Catatan / Keterangan (Opsional):</span>
                <span className="text-[9.5px] text-gray-400">Jika tanggal struk beda/kurang</span>
              </label>
              <input
                type="text"
                value={uploadProofNotes}
                onChange={(e) => setUploadProofNotes(e.target.value)}
                placeholder="Contoh: Tanggal bukti tidak tertera / mutasi valid via BCA"
                className="w-full px-2.5 py-1.5 rounded-none border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white text-xs focus:ring-1 focus:ring-green-500 focus:outline-hidden"
              />
            </div>

            {/* Action Buttons */}
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setOrderToUploadProof(null);
                  setProofFiles([]);
                }}
                disabled={uploadPaymentProofMutation.isPending || isCompressingProof}
                className="flex-1 py-1.5 rounded-none font-bold text-xs text-gray-700 dark:text-gray-300 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 transition-colors border border-gray-200 dark:border-gray-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={proofFiles.length === 0 || uploadPaymentProofMutation.isPending || isCompressingProof}
                onClick={() => {
                  const formData = new FormData();
                  proofFiles.forEach((file) => {
                    formData.append('proof_of_payment[]', file);
                  });
                  formData.append('payment_status', uploadPaymentStatus);
                  if (uploadProofNotes) {
                    formData.append('admin_notes', uploadProofNotes);
                  }
                  uploadPaymentProofMutation.mutate({
                    id: orderToUploadProof.id,
                    formData
                  });
                }}
                className="flex-1 py-1.5 rounded-none font-bold text-xs text-white bg-green-600 hover:bg-green-700 disabled:opacity-50 transition-colors flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
              >
                {uploadPaymentProofMutation.isPending ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    <span>Mengunggah...</span>
                  </>
                ) : isCompressingProof ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    <span>Mengompresi...</span>
                  </>
                ) : (
                  <>
                    <UploadCloud className="w-3.5 h-3.5" />
                    <span>Unggah ({proofFiles.length}) Bukti</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL EDIT CATATAN PRODUK & KURIR OLEH SUPERADMIN */}
      {orderToEditNotes && createPortal(
        <div className="fixed inset-0 z-[110] bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-gray-900 rounded-none max-w-lg w-full p-3.5 sm:p-4 border border-gray-200 dark:border-gray-800 shadow-2xl space-y-3.5 animate-in zoom-in-95 duration-150 my-auto max-h-[92vh] flex flex-col">
            {/* Header Modal */}
            <div className="flex items-center justify-between pb-2.5 border-b border-gray-100 dark:border-gray-800 shrink-0">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-none bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 flex items-center justify-center border border-amber-300 dark:border-amber-800 shrink-0">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-gray-900 dark:text-white leading-tight flex items-center gap-1.5">
                    <span>Penerima & Catatan Pesanan</span>
                    <span className="text-[9px] bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 px-1 py-0.2 border border-amber-300 dark:border-amber-800 uppercase font-bold">
                      Bantuan Admin
                    </span>
                  </h3>
                  <p className="text-[10.5px] text-gray-500 dark:text-gray-400 mt-0.5">
                    Pesanan #{orderToEditNotes.id} • {orderToEditNotes.canteen?.name || 'Toko'} • Santri: {recipientSantriNameText || orderToEditNotes.recipient_santri_name || orderToEditNotes.user?.santri_name || orderToEditNotes.user?.name} ({recipientSantriRoomText || orderToEditNotes.delivery_location || orderToEditNotes.recipient_santri_room || 'Kamar Santri'})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOrderToEditNotes(null)}
                className="w-7 h-7 rounded-none bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-500 flex items-center justify-center transition-colors border border-gray-200 dark:border-gray-700 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Body Scrollable */}
            <div className="overflow-y-auto space-y-3.5 pr-1 text-left flex-1 min-h-0">
              {/* 0. SEKSI PILIH SANTRI, KELAS, & KAMAR (KHUSUS PESANAN INI) */}
              <div className="space-y-2 p-2 bg-blue-50/70 dark:bg-blue-950/30 border border-blue-300 dark:border-blue-700/80 rounded-none relative">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-black uppercase tracking-wider text-blue-950 dark:text-blue-200 flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>Pilih Santri & Lokasi Antar (Pesanan #{orderToEditNotes.id})</span>
                  </label>
                  <span className="text-[9.5px] bg-blue-200 dark:bg-blue-900 text-blue-950 dark:text-blue-200 font-bold px-1.5 py-0.2 rounded-none">
                    Profil Akun Tetap Aman
                  </span>
                </div>

                {/* Searchable Picker dari Database Master Santri */}
                <div className="relative" ref={santriDropdownRef}>
                  <label className="block text-[10px] font-bold text-blue-900 dark:text-blue-300 mb-0.5 flex items-center justify-between">
                    <span className="flex items-center gap-1">
                      <Search className="w-3 h-3 text-blue-600" />
                      Cari Santri dari Database (1.713 Santri):
                    </span>
                    <span className="text-[9px] font-normal text-blue-700 dark:text-blue-400">
                      Pilih nama untuk otomatis mengisi Kelas &amp; Asrama
                    </span>
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      value={santriSearchQuery}
                      onChange={(e) => {
                        setSantriSearchQuery(e.target.value);
                        setIsSantriDropdownOpen(true);
                      }}
                      onFocus={() => {
                        if (santriSearchQuery.trim()) setIsSantriDropdownOpen(true);
                      }}
                      placeholder="Ketik nama ananda (contoh: Tsuroya, Zidan, dsb)..."
                      className="w-full pl-7 pr-7 py-1 rounded-none border border-blue-400 dark:border-blue-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-xs font-bold focus:ring-1 focus:ring-blue-500 focus:outline-hidden"
                    />
                    <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2 top-1.5" />
                    {santriSearchQuery && (
                      <button
                        type="button"
                        onClick={() => {
                          setSantriSearchQuery('');
                          setIsSantriDropdownOpen(false);
                        }}
                        className="absolute right-2 top-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Dropdown Hasil Pencarian Santri */}
                  {isSantriDropdownOpen && santriSearchQuery.trim() && (
                    <div className="absolute z-50 left-0 right-0 mt-1 max-h-52 overflow-y-auto bg-white dark:bg-gray-900 border-2 border-blue-500 dark:border-blue-600 shadow-xl rounded-none divide-y divide-gray-100 dark:divide-gray-800">
                      {filteredMasterSantri.length === 0 ? (
                        <div className="p-2 text-center text-xs text-gray-500 font-sans">
                          Tidak ditemukan santri dengan nama &quot;{santriSearchQuery}&quot;
                        </div>
                      ) : (
                        filteredMasterSantri.map((s, idx) => (
                          <button
                            key={`${s.nis || idx}_${s.cleanName}`}
                            type="button"
                            onClick={() => handleSelectMasterSantri(s)}
                            className="w-full text-left p-1.5 hover:bg-blue-50 dark:hover:bg-blue-950/50 cursor-pointer flex items-center justify-between gap-1.5 transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-xs text-gray-900 dark:text-white flex items-center gap-1 truncate">
                                <span>{s.gender === 'Perempuan' ? '👧' : '👦'}</span>
                                <span className="truncate">{s.cleanName}</span>
                              </div>
                              <div className="flex items-center gap-1.5 mt-0.5 text-[9.5px] text-gray-500 dark:text-gray-400 font-mono flex-wrap">
                                <span className="bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-200 px-1 font-bold">
                                  🎓 {s.level ? `${s.level} ` : ''}{s.fullClass ? `Kelas ${s.fullClass}` : ''}
                                </span>
                                <span className="bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 px-1 font-bold">
                                  📍 {s.room}
                                </span>
                                {s.nis && <span>NIS: {s.nis}</span>}
                              </div>
                            </div>
                            <span className="text-[10px] text-blue-600 dark:text-blue-400 font-bold bg-blue-50 dark:bg-blue-950/60 px-1.5 py-0.5 shrink-0 border border-blue-200 dark:border-blue-800">
                              Pilih
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {/* Form Nilai Detail Santri: Nama, Asrama, Kelas, Jenjang */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-0.5">
                  <div>
                    <span className="block text-[10px] font-bold text-gray-700 dark:text-gray-300 mb-0.5">
                      Nama Santri:
                    </span>
                    <input
                      type="text"
                      value={recipientSantriNameText}
                      onChange={(e) => setRecipientSantriNameText(e.target.value)}
                      placeholder="Nama ananda santri..."
                      className="w-full px-2 py-1 rounded-none border border-blue-300 dark:border-blue-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-xs font-bold focus:ring-1 focus:ring-blue-500 focus:outline-hidden"
                    />
                  </div>
                  <div>
                    <span className="block text-[10px] font-bold text-gray-700 dark:text-gray-300 mb-0.5">
                      Kamar / Asrama / Lokasi:
                    </span>
                    <input
                      type="text"
                      value={recipientSantriRoomText}
                      onChange={(e) => setRecipientSantriRoomText(e.target.value)}
                      placeholder="Contoh: ASMAH / Kamar 20..."
                      className="w-full px-2 py-1 rounded-none border border-blue-300 dark:border-blue-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-xs font-semibold focus:ring-1 focus:ring-blue-500 focus:outline-hidden"
                    />
                  </div>
                  <div>
                    <span className="block text-[10px] font-bold text-gray-700 dark:text-gray-300 mb-0.5">
                      Kelas Santri:
                    </span>
                    <input
                      type="text"
                      value={recipientSantriClassText}
                      onChange={(e) => setRecipientSantriClassText(e.target.value)}
                      placeholder="Contoh: 12 / XII B IPA..."
                      className="w-full px-2 py-1 rounded-none border border-blue-300 dark:border-blue-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-xs font-semibold focus:ring-1 focus:ring-blue-500 focus:outline-hidden"
                    />
                  </div>
                  <div>
                    <span className="block text-[10px] font-bold text-gray-700 dark:text-gray-300 mb-0.5">
                      Jenjang (Tingkat):
                    </span>
                    <input
                      type="text"
                      value={recipientSantriLevelText}
                      onChange={(e) => setRecipientSantriLevelText(e.target.value)}
                      placeholder="Contoh: MA / SMP / SD..."
                      className="w-full px-2 py-1 rounded-none border border-blue-300 dark:border-blue-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-xs font-semibold focus:ring-1 focus:ring-blue-500 focus:outline-hidden"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between text-[9.5px] pt-0.5 flex-wrap gap-1">
                  <p className="text-blue-800 dark:text-blue-300 leading-tight">
                    💡 Memilih santri otomatis memperbarui nama, kelas, jenjang &amp; kamar pada pesanan ini tanpa mengubah profil akun wali ({orderToEditNotes.user?.name || 'Wali'}).
                  </p>
                  {orderToEditNotes.user?.santri_name && (
                    <button
                      type="button"
                      onClick={() => {
                        setRecipientSantriNameText(orderToEditNotes.user?.santri_name || '');
                        setRecipientSantriRoomText(orderToEditNotes.user?.santri_room || '');
                        setRecipientSantriClassText(orderToEditNotes.user?.santri_class || '');
                        setRecipientSantriLevelText(orderToEditNotes.user?.santri_level || '');
                        toast.success('Dikembalikan ke profil asli wali.');
                      }}
                      className="text-blue-700 dark:text-blue-300 underline font-bold hover:text-blue-900 shrink-0 cursor-pointer"
                    >
                      Reset ke Profil Asli
                    </button>
                  )}
                </div>
              </div>

              {/* 1. SEKSI PESAN & DOA UNTUK SANTRI (TERCETAK DI STRUK) */}
              <div className="space-y-1.5 p-2 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-700/80 rounded-none">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-black uppercase tracking-wider text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                    <span className="text-sm">💌</span>
                    <span>Pesan & Doa untuk Santri (Tercetak di Struk)</span>
                  </label>
                  <span className="text-[9.5px] bg-emerald-200 dark:bg-emerald-900 text-emerald-900 dark:text-emerald-200 font-bold px-1.5 py-0.2 rounded-none">
                    Tercetak di Struk
                  </span>
                </div>
                <p className="text-[10px] text-emerald-800 dark:text-emerald-300 leading-tight">
                  Tuliskan kata-kata semangat, doa, atau pujian dari wali untuk ananda santri.
                </p>
                <textarea
                  rows={2}
                  value={orderNotesText}
                  onChange={(e) => setOrderNotesText(e.target.value)}
                  placeholder="Contoh: Semangat belajarnya ya nak, hafalan Qur'annya dimuraja'ah terus. Dari Ummi & Abi 🤍..."
                  className="w-full px-2.5 py-1.5 rounded-none border border-emerald-300 dark:border-emerald-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-xs font-medium focus:ring-1 focus:ring-emerald-500 focus:outline-hidden"
                />

                {/* Template Cepat Santri */}
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {[
                    "Semangat belajarnya ya nak! 🤍",
                    "Barakallah fikum, sehat selalu sayang 🤲",
                    "Alhamdulillah, selamat ya nak! 🌟",
                    "Makan yang kenyang & jangan telat makan ya 🍱",
                    "Doa terbaik dari Ummi & Abi di rumah ✨"
                  ].map((sTpl, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setOrderNotesText(sTpl)}
                      className="text-[9.5px] px-1.5 py-0.5 bg-white hover:bg-emerald-100 text-emerald-900 dark:bg-gray-800 dark:hover:bg-emerald-950 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 rounded-none transition-colors cursor-pointer"
                    >
                      + {sTpl}
                    </button>
                  ))}
                </div>
              </div>

              {/* 2. SEKSI CATATAN PESANAN UNTUK KURIR (DARI USER/WALI) - UTAMA */}
              <div className="space-y-1.5 p-2 bg-amber-50/70 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700/80 rounded-none">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-black uppercase tracking-wider text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                    <Truck className="w-4 h-4 text-amber-600" />
                    <span>Catatan Pengantaran untuk Kurir (Dari User / Wali)</span>
                  </label>
                  <span className="text-[9.5px] bg-amber-200 dark:bg-amber-900 text-amber-900 dark:text-amber-200 font-bold px-1.5 py-0.2 rounded-none">
                    Dilihat Kurir
                  </span>
                </div>
                <textarea
                  rows={2}
                  value={customNotesText}
                  onChange={(e) => setCustomNotesText(e.target.value)}
                  placeholder="Tulis instruksi pengantaran kurir jika user lupa menulis (misal: Titipkan ke santri Ahmad kamar C03, santri ada di asrama, antar sebelum jam 8 malam)..."
                  className="w-full px-2.5 py-1.5 rounded-none border border-amber-300 dark:border-amber-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-xs font-medium focus:ring-1 focus:ring-amber-500 focus:outline-hidden"
                />

                {/* Template Cepat Kurir */}
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {[
                    'Titipkan ke teman sekamar',
                    'Titipkan di pos satpam / pengurus',
                    'Wali sudah konfirmasi via WA',
                    'Antar sebelum jam 8 malam',
                    'Santri sedang berada di asrama',
                    'Tolong pastikan serah terima langsung'
                  ].map((cTpl, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setCustomNotesText(prev => prev ? `${prev}. ${cTpl}` : cTpl)}
                      className="text-[9.5px] px-1.5 py-0.5 bg-white hover:bg-amber-100 text-amber-900 dark:bg-gray-800 dark:hover:bg-amber-950 dark:text-amber-200 border border-amber-200 dark:border-amber-800 rounded-none transition-colors cursor-pointer"
                    >
                      + {cTpl}
                    </button>
                  ))}
                </div>
              </div>

              {/* 2. SEKSI CATATAN PER PRODUK (UNTUK KURIR & TOKO) */}
              {(() => {
                const ordersList = orderToEditNotes._groupOrders || [orderToEditNotes];
                const allItems = ordersList.flatMap(o => (o.items || []).map(it => ({ ...it, _canteenName: o.canteen?.name })));
                const isMulti = ordersList.length > 1;

                return (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between pb-1 border-b border-gray-200 dark:border-gray-700">
                      <span className="text-[11px] font-black uppercase tracking-wider text-green-700 dark:text-green-400 flex items-center gap-1">
                        <ShoppingBag className="w-3.5 h-3.5" />
                        Catatan Per Produk (Porsi / Rasa / Sajian)
                      </span>
                      <span className="text-[10px] text-gray-500 font-mono">
                        {allItems.length} Item {isMulti ? `(${ordersList.length} Toko)` : ''}
                      </span>
                    </div>

                    {allItems.length > 0 ? (
                      <div className="space-y-2">
                        {allItems.map((item) => (
                          <div key={item.id} className="p-2 bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700 rounded-none space-y-1.5">
                            <div className="flex justify-between items-center text-xs">
                              <span className="font-bold text-gray-900 dark:text-white truncate pr-2">
                                <span className="text-green-700 dark:text-green-400 font-black">{item.quantity}x</span> {item.product?.name || 'Produk'}
                                {isMulti && item._canteenName && (
                                  <span className="ml-1 text-[9.5px] text-gray-500 font-normal">({item._canteenName})</span>
                                )}
                              </span>
                              <span className="text-[10px] text-gray-500 font-mono shrink-0">
                                Rp {parseFloat(item.subtotal || 0).toLocaleString('id-ID')}
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <span className="text-xs text-gray-400 shrink-0">📝</span>
                              <input
                                type="text"
                                value={orderItemNotes[item.id] || ''}
                                onChange={(e) => setOrderItemNotes(prev => ({ ...prev, [item.id]: e.target.value }))}
                                placeholder="Tulis catatan produk (misal: pedas level 1, kuah dipisah, tanpa seledri)..."
                                className="flex-1 px-2 py-1 text-xs rounded-none border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-white focus:ring-1 focus:ring-green-500 focus:outline-hidden"
                              />
                              {(orderItemNotes[item.id] || '') && (
                                <button
                                  type="button"
                                  onClick={() => setOrderItemNotes(prev => ({ ...prev, [item.id]: '' }))}
                                  className="p-1 text-gray-400 hover:text-red-500 transition-colors cursor-pointer"
                                  title="Hapus Catatan Produk Ini"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>

                            {/* Template Cepat Catatan Produk */}
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {['Tidak Pedas', 'Pedas Sedang', 'Tanpa Bawang/Seledri', 'Kuah Dipisah', 'Dingin/Es Sedikit', 'Hangat', 'Manis Sedang'].map((pChip, cIdx) => (
                                <button
                                  key={cIdx}
                                  type="button"
                                  onClick={() => setOrderItemNotes(prev => {
                                    const current = (prev[item.id] || '').trim();
                                    return { ...prev, [item.id]: current ? `${current} • ${pChip}` : pChip };
                                  })}
                                  className="text-[9px] px-1.5 py-0.2 bg-white dark:bg-gray-800 hover:bg-green-50 hover:text-green-800 dark:hover:bg-green-950 text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-gray-700 rounded-none transition-colors cursor-pointer"
                                >
                                  + {pChip}
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="p-2.5 bg-gray-50 dark:bg-gray-800/40 border border-gray-200 dark:border-gray-700 text-center text-xs text-gray-500">
                        Tidak ada item katalog (Pesanan Khusus / Titip Beli).
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* 3. SEKSI CATATAN INTERNAL ADMIN (VALIDASI KENDALA) */}
              <div className="space-y-1.5 pt-2 border-t border-gray-100 dark:border-gray-800">
                <label className="text-[10.5px] font-bold text-gray-600 dark:text-gray-400 flex items-center gap-1 uppercase tracking-wider">
                  <FileText className="w-3 h-3 text-gray-500" />
                  Catatan Internal Admin / Validasi Bank (Opsional)
                </label>
                <textarea
                  rows={2}
                  value={adminNotesText}
                  onChange={(e) => setAdminNotesText(e.target.value)}
                  placeholder="Catatan internal pengelola (misal: bukti transfer kemarin divalidasi hari ini)..."
                  className="w-full px-2.5 py-1.5 rounded-none border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white text-xs font-medium focus:ring-1 focus:ring-green-500 focus:outline-hidden"
                />

                {/* Template Cepat Admin */}
                <div className="flex flex-wrap gap-1">
                  {[
                    'Tanggal struk tidak tertera/terpotong',
                    'Transfer tertanggal kemarin, pesanan diproses hari ini',
                    'Nominal mutasi bank sudah cocok & divalidasi manual',
                    'Ada kekurangan bayar, dilunasi tunai saat pengantaran',
                    'Kelebihan bayar disimpan sebagai deposit wali'
                  ].map((tpl, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setAdminNotesText(prev => prev ? `${prev}. ${tpl}` : tpl)}
                      className="text-[9.5px] px-1.5 py-0.5 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-gray-700 rounded-none transition-colors cursor-pointer"
                    >
                      + {tpl}
                    </button>
                  ))}
                </div>
              </div>

              {orderToEditNotes.checkout_id && (
                <label className="flex items-center gap-2 pt-2 cursor-pointer select-none border-t border-gray-100 dark:border-gray-800">
                  <input
                    type="checkbox"
                    checked={syncCheckoutNotes}
                    onChange={(e) => setSyncCheckoutNotes(e.target.checked)}
                    className="w-3.5 h-3.5 text-green-600 rounded-none focus:ring-0 cursor-pointer"
                  />
                  <span className="text-[11px] font-semibold text-gray-700 dark:text-gray-300">
                    Terapkan perubahan nama santri, kamar, dan catatan ini ke seluruh toko dalam wadah ({orderToEditNotes.checkout_id})
                  </span>
                </label>
              )}
            </div>

            {/* Footer Modal */}
            <div className="flex gap-2 pt-2 border-t border-gray-100 dark:border-gray-800 shrink-0">
              <button
                type="button"
                onClick={() => setOrderToEditNotes(null)}
                disabled={updateAdminNotesMutation.isPending}
                className="flex-1 py-1.5 rounded-none font-bold text-xs text-gray-700 dark:text-gray-300 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 transition-colors border border-gray-200 dark:border-gray-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  updateAdminNotesMutation.mutate({
                    id: orderToEditNotes.id,
                    recipient_santri_name: recipientSantriNameText,
                    recipient_santri_room: recipientSantriRoomText,
                    recipient_santri_class: recipientSantriClassText,
                    recipient_santri_level: recipientSantriLevelText,
                    delivery_location: recipientSantriRoomText,
                    admin_notes: adminNotesText,
                    custom_notes: customNotesText,
                    order_notes: orderNotesText,
                    items: Object.entries(orderItemNotes).map(([id, notes]) => ({
                      id: Number(id),
                      notes: notes
                    })),
                    sync_checkout: syncCheckoutNotes
                  });
                }}
                disabled={updateAdminNotesMutation.isPending}
                className="flex-1 py-1.5 rounded-none font-bold text-xs text-white bg-green-600 hover:bg-green-700 disabled:opacity-50 transition-colors flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
              >
                {updateAdminNotesMutation.isPending ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    <span>Menyimpan...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle className="w-3.5 h-3.5" />
                    <span>Simpan Catatan Produk & Kurir</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL CETAK STRUK THERMAL IWARE UNTUK ADMIN */}
      <ThermalReceiptModal
        isOpen={receiptModalConfig.isOpen}
        onClose={() => setReceiptModalConfig(prev => ({ ...prev, isOpen: false }))}
        mode={receiptModalConfig.mode}
        order={receiptModalConfig.order}
        orders={receiptModalConfig.orders}
        courierName={receiptModalConfig.order?.courier?.name || 'Administrator'}
        title={receiptModalConfig.title}
      />

      {/* MODAL KONFIRMASI LANJUTKAN PESANAN BELUM LUNAS UNTUK SUPERADMIN */}
      {unpaidProceedOrder && createPortal(
        <div className="fixed inset-0 z-[110] bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-200">
          <div className="bg-white dark:bg-gray-900 rounded-none w-full max-w-md overflow-hidden shadow-2xl border border-gray-200 dark:border-gray-800 p-3.5 sm:p-4 space-y-3 animate-in zoom-in-95 duration-200 my-auto text-left">
            {/* Header Modal */}
            <div className="flex items-start gap-2.5">
              <div className="w-8 h-8 rounded-none bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 border border-amber-300 dark:border-amber-800">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div className="flex-1">
                <h3 className="text-sm font-bold text-gray-900 dark:text-white leading-tight">
                  Konfirmasi Lanjutkan Pesanan
                </h3>
                <p className="text-[10px] text-gray-500 dark:text-gray-400">
                  Pembayaran pesanan ini belum lunas
                </p>
              </div>
              <button 
                type="button"
                onClick={() => setUnpaidProceedOrder(null)}
                className="w-7 h-7 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 rounded-none border border-gray-200 dark:border-gray-700 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Info Card Pesanan */}
            <div className="bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/50 rounded-none p-2.5 space-y-1.5">
              <div className="flex justify-between items-center text-xs">
                <span className="text-gray-600 dark:text-gray-400 text-[11px]">Nomor Pesanan:</span>
                <span className="font-bold text-gray-900 dark:text-white text-[11px] font-mono">
                  {unpaidProceedOrder._groupOrders?.length > 1
                    ? `#${unpaidProceedOrder._groupOrders.map(o => o.id).join(', #')} (${unpaidProceedOrder._groupOrders.length} Toko)`
                    : `#${unpaidProceedOrder.id}`}
                </span>
              </div>
              {unpaidProceedOrder._isSingleOrder && (
                <div className="flex justify-between items-center text-xs">
                  <span className="text-gray-600 dark:text-gray-400 text-[11px]">Toko / Kantin:</span>
                  <span className="font-bold text-gray-900 dark:text-white text-[11px] truncate max-w-[200px]">
                    🏪 {unpaidProceedOrder.canteen?.name || `Kantin #${unpaidProceedOrder.canteen_id}`}
                  </span>
                </div>
              )}
              <div className="flex justify-between items-center text-xs">
                <span className="text-gray-600 dark:text-gray-400 text-[11px]">Nama Pemesan:</span>
                <span className="font-semibold text-gray-900 dark:text-white text-[11px]">
                  {unpaidProceedOrder.user?.santri_name || unpaidProceedOrder.user?.name || 'Santri'}
                </span>
              </div>
              <div className="flex justify-between items-center text-xs">
                <span className="text-gray-600 dark:text-gray-400 text-[11px]">Status Bayar Saat Ini:</span>
                <span className={`px-1.5 py-0.5 rounded-none font-bold text-[10px] ${
                  unpaidProceedOrder.payment_status === 'waiting_confirmation'
                    ? 'bg-amber-200 text-amber-900 dark:bg-amber-900 dark:text-amber-200 border border-amber-400'
                    : 'bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200 border border-red-300'
                }`}>
                  {unpaidProceedOrder.payment_status === 'waiting_confirmation'
                    ? '⏳ Menunggu Validasi'
                    : '⚠️ Belum Bayar'}
                </span>
              </div>
              <div className="flex justify-between items-center pt-1.5 border-t border-amber-200/60 dark:border-amber-900/50 text-xs font-bold text-gray-900 dark:text-white font-mono">
                <span className="font-sans">Total Tagihan:</span>
                <span className="text-green-600 dark:text-green-400">
                  Rp {parseFloat(unpaidProceedOrder._groupGrandTotal || unpaidProceedOrder.total_price || 0).toLocaleString('id-ID')}
                </span>
              </div>
            </div>

            <p className="text-[11px] text-gray-600 dark:text-gray-400 leading-relaxed">
              Pesanan ini belum dikonfirmasi lunas. Apakah Anda ingin menandai lunas sekarang atau tetap melanjutkannya ke kurir?
            </p>

            {/* Tombol Aksi */}
            <div className="space-y-1.5 pt-1">
              <button
                type="button"
                disabled={batchUpdateStatusMutation.isPending || updateStatusMutation.isPending}
                onClick={async () => {
                  const ord = unpaidProceedOrder;
                  setUnpaidProceedOrder(null);
                  if (ord._isSingleOrder) {
                    updateStatusMutation.mutate({
                      id: ord.id,
                      payment_status: 'paid',
                      status: 'processing'
                    });
                    return;
                  }
                  const targetOrders = ord._groupOrders || [ord];
                  const pendingOrders = targetOrders.filter(o => o.status === 'pending');
                  try {
                    await updateStatusMutation.mutateAsync({ id: ord.id, payment_status: 'paid' });
                    if (pendingOrders.length > 1) {
                      batchUpdateStatusMutation.mutate({
                        order_ids: pendingOrders.map(o => o.id),
                        status: 'processing'
                      });
                    } else if (pendingOrders.length === 1) {
                      updateStatusMutation.mutate({
                        id: pendingOrders[0].id,
                        status: 'processing'
                      });
                    }
                  } catch (e) {
                    console.error(e);
                  }
                }}
                className="w-full py-1.5 px-3 bg-green-600 hover:bg-green-700 text-white rounded-none text-xs font-bold transition-all shadow-xs flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle className="w-3.5 h-3.5" /> Tandai Lunas & Lanjutkan
              </button>

              <button
                type="button"
                disabled={batchUpdateStatusMutation.isPending || updateStatusMutation.isPending}
                onClick={() => {
                  const ord = unpaidProceedOrder;
                  setUnpaidProceedOrder(null);
                  if (ord._isSingleOrder) {
                    updateStatusMutation.mutate({
                      id: ord.id,
                      status: 'processing'
                    });
                    return;
                  }
                  const targetOrders = ord._groupOrders || [ord];
                  const pendingOrders = targetOrders.filter(o => o.status === 'pending');
                  if (pendingOrders.length > 1) {
                    batchUpdateStatusMutation.mutate({
                      order_ids: pendingOrders.map(o => o.id),
                      status: 'processing'
                    });
                  } else if (pendingOrders.length === 1) {
                    updateStatusMutation.mutate({
                      id: pendingOrders[0].id,
                      status: 'processing'
                    });
                  }
                }}
                className="w-full py-1.5 px-3 bg-amber-500 hover:bg-amber-600 text-white rounded-none text-xs font-bold transition-all shadow-xs flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                Tetap Lanjutkan (Belum Lunas)
              </button>

              <button
                type="button"
                onClick={() => {
                  const ord = unpaidProceedOrder;
                  setUnpaidProceedOrder(null);
                  handleOpenUploadPaymentModal(ord._isSingleOrder ? ord : (ord._groupOrders?.[0] || ord));
                }}
                className="w-full py-1.5 px-3 bg-blue-600 hover:bg-blue-700 text-white rounded-none text-xs font-bold transition-all shadow-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <UploadCloud className="w-3.5 h-3.5" /> Bantu Upload Bukti Bayar Sekarang
              </button>

              <button
                type="button"
                onClick={() => setUnpaidProceedOrder(null)}
                className="w-full py-1.5 px-3 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-none text-xs font-semibold transition-colors flex items-center justify-center cursor-pointer border border-gray-200 dark:border-gray-700"
              >
                Batal
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL TENTUKAN HARGA PESANAN KHUSUS (SUPERADMIN) */}
      {showSetPriceModal && activeOrderForSetPrice && createPortal(
        <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-gray-900 rounded-none w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-150 shadow-2xl my-auto border border-gray-200 dark:border-gray-800">
            <div className="flex justify-between items-center p-3 sm:p-4 border-b border-gray-100 dark:border-gray-800">
              <div className="flex items-center gap-2">
                <Tag className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                <h3 className="text-sm font-bold text-gray-900 dark:text-white">
                  Tentukan Harga Pesanan Khusus #{activeOrderForSetPrice.id}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowSetPriceModal(false)}
                className="w-7 h-7 rounded-none bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-500 flex items-center justify-center transition-colors border border-gray-200 dark:border-gray-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="p-3 sm:p-4 space-y-3">
              {/* Info Santri & Kamar */}
              <div className="bg-gray-50 dark:bg-gray-800/60 p-2 border border-gray-200 dark:border-gray-700 rounded-none text-xs flex justify-between items-center">
                <div>
                  <span className="text-gray-500 block text-[10px]">Santri Penerima:</span>
                  <strong className="text-gray-900 dark:text-white font-bold">
                    {activeOrderForSetPrice.recipient_santri_name || activeOrderForSetPrice.user?.name || '-'}
                  </strong>
                </div>
                <div className="text-right">
                  <span className="text-gray-500 block text-[10px]">Asrama / Kamar:</span>
                  <span className="font-semibold text-gray-800 dark:text-gray-200">
                    {activeOrderForSetPrice.recipient_santri_room || activeOrderForSetPrice.delivery_location || '-'}
                  </span>
                </div>
              </div>

              {/* Catatan / Request dari Santri / Wali */}
              <div className="bg-purple-50 dark:bg-purple-900/20 p-2.5 rounded-none border border-purple-200 dark:border-purple-800">
                <span className="text-[10px] font-bold text-purple-700 dark:text-purple-300 uppercase block mb-1">
                  Catatan Permintaan Barang:
                </span>
                <p className="text-xs font-medium text-purple-900 dark:text-purple-200 whitespace-pre-wrap">
                  {activeOrderForSetPrice.custom_notes || 'Tidak ada catatan.'}
                </p>
              </div>

              {/* Rincian Item Checklist (jika ada) */}
              {Array.isArray(activeOrderForSetPrice.custom_items) && activeOrderForSetPrice.custom_items.length > 0 && (
                <div className="space-y-1">
                  <span className="text-[10px] font-bold text-gray-500 uppercase block">Rincian Barang Terdeteksi:</span>
                  <div className="max-h-32 overflow-y-auto space-y-1 border border-gray-200 dark:border-gray-700 p-1.5 bg-gray-50/50 dark:bg-gray-800/40">
                    {activeOrderForSetPrice.custom_items.map((it, idx) => (
                      <div key={idx} className="flex justify-between items-center text-xs bg-white dark:bg-gray-800 p-1.5 border border-gray-100 dark:border-gray-700">
                        <div className="min-w-0 pr-2">
                          <span className="font-bold text-gray-900 dark:text-white">{it.item}</span>
                          {it.notes && <span className="text-[10px] text-gray-500 italic block">{it.notes}</span>}
                        </div>
                        <span className="text-xs font-mono font-semibold text-purple-700 dark:text-purple-400 shrink-0">
                          {it.quantity || 1} {it.unit || 'pcs'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Pilih Toko / Kantin Penanggung Jawab */}
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                  🏪 Toko / Kantin Pelaksana:
                </label>
                <select
                  value={selectedCanteenForSetPrice}
                  onChange={(e) => setSelectedCanteenForSetPrice(e.target.value)}
                  className="w-full text-xs p-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-none text-gray-900 dark:text-white focus:outline-hidden focus:ring-1 focus:ring-green-500 cursor-pointer"
                >
                  {canteensList.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.id === activeOrderForSetPrice.canteen_id ? '(Toko Saat Ini)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Rekomendasi Riwayat Harga Terakhir (Smart Price History) */}
              {activeOrderForSetPrice.price_history?.found && (
                <div className="bg-amber-50 dark:bg-amber-950/40 p-2 border border-amber-300 dark:border-amber-800 rounded-none flex items-center justify-between gap-2 shadow-2xs">
                  <div className="flex items-start gap-1.5 min-w-0">
                    <span className="text-amber-600 dark:text-amber-400 font-bold shrink-0 text-sm">💡</span>
                    <div className="text-[11px] text-amber-900 dark:text-amber-200 min-w-0">
                      <span className="block text-[9.5px] font-bold text-amber-700 dark:text-amber-400 uppercase">
                        Riwayat Terakhir Ditemukan:
                      </span>
                      <div className="font-bold">
                        <span className="font-mono text-xs text-amber-950 dark:text-amber-100">
                          {activeOrderForSetPrice.price_history.formatted_price}
                        </span>
                        <span className="text-[10px] text-amber-700 dark:text-amber-300 font-normal ml-1">
                          ({activeOrderForSetPrice.price_history.formatted_date})
                        </span>
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setNewPriceInput(String(Math.round(activeOrderForSetPrice.price_history.product_price)))}
                    className="px-2 py-1 bg-amber-600 hover:bg-amber-700 active:scale-95 text-white font-bold text-[10px] rounded-none shrink-0 cursor-pointer shadow-2xs"
                    title="Gunakan nominal ini langsung ke input harga"
                  >
                    Pakai Harga Ini
                  </button>
                </div>
              )}

              {/* Input Harga Produk */}
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                  💰 Total Harga Barang / Produk Saja (Rp):
                </label>
                <div className="relative">
                  <span className="absolute left-2.5 top-2 text-xs font-bold text-gray-400">Rp</span>
                  <input
                    type="number"
                    min="0"
                    step="500"
                    value={newPriceInput}
                    onChange={(e) => setNewPriceInput(e.target.value)}
                    placeholder="Contoh: 15000"
                    className="w-full pl-9 pr-3 py-1.5 text-sm font-mono font-bold bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-none text-gray-900 dark:text-white focus:outline-hidden focus:ring-1 focus:ring-green-500"
                    autoFocus
                  />
                </div>
                <p className="text-[10px] text-gray-500 mt-1">
                  *Masukkan total harga belanja riil barang (belum termasuk ongkir kurir & biaya admin).
                </p>
              </div>

              {/* Rincian Akumulasi Biaya */}
              {(() => {
                const prodPrice = parseFloat(newPriceInput || 0);
                const defaultDelFee = activeOrderForSetPrice.is_custom 
                  ? (PRICING_CONFIG.CUSTOM_DELIVERY_FEE || 3500) 
                  : PRICING_CONFIG.BASE_DELIVERY_FEE;
                const defaultAdmFee = activeOrderForSetPrice.is_custom 
                  ? (PRICING_CONFIG.CUSTOM_ADMIN_FEE || 2500) 
                  : PRICING_CONFIG.BASE_ADMIN_FEE;
                const delFee = parseFloat(activeOrderForSetPrice.delivery_fee) > 0 
                  ? parseFloat(activeOrderForSetPrice.delivery_fee) 
                  : defaultDelFee;
                const admFee = parseFloat(activeOrderForSetPrice.admin_fee) > 0 
                  ? parseFloat(activeOrderForSetPrice.admin_fee) 
                  : defaultAdmFee;
                const grandTotal = prodPrice > 0 ? (prodPrice + delFee + admFee) : 0;

                return (
                  <div className="bg-gray-50 dark:bg-gray-800/60 p-2.5 rounded-none border border-gray-200 dark:border-gray-700 space-y-1 text-xs text-gray-600 dark:text-gray-400">
                    <div className="flex justify-between items-center">
                      <span>Harga Barang:</span>
                      <span className="font-mono font-bold text-gray-900 dark:text-white">
                        Rp {prodPrice.toLocaleString('id-ID')}
                      </span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span>Ongkir Kurir (Titip Beli):</span>
                      <span className="font-mono text-blue-600 dark:text-blue-400 font-semibold">
                        Rp {delFee.toLocaleString('id-ID')}
                      </span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span>Biaya Layanan Admin:</span>
                      <span className="font-mono text-purple-600 dark:text-purple-400 font-semibold">
                        Rp {admFee.toLocaleString('id-ID')}
                      </span>
                    </div>
                    <div className="pt-1.5 mt-1 border-t border-gray-200 dark:border-gray-700 flex justify-between items-center text-xs font-black">
                      <span className="text-gray-900 dark:text-white">Grand Total Tagihan:</span>
                      <span className="font-mono text-green-600 dark:text-green-400 text-sm">
                        Rp {grandTotal.toLocaleString('id-ID')}
                      </span>
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="p-3 sm:p-4 pt-0 flex gap-2">
              <button 
                type="button"
                onClick={() => setShowSetPriceModal(false)}
                className="flex-1 py-1.5 rounded-none font-bold text-xs text-gray-600 bg-gray-100 dark:bg-gray-800 dark:text-gray-300 hover:bg-gray-200 transition-colors border border-gray-200 dark:border-gray-700 cursor-pointer"
              >
                Batal
              </button>
              <button 
                type="button"
                disabled={!newPriceInput || setCustomPriceMutation.isPending || activeOrderForSetPrice.payment_status === 'paid'}
                onClick={() => {
                  setCustomPriceMutation.mutate({
                    id: activeOrderForSetPrice.id,
                    price: newPriceInput,
                    canteen_id: selectedCanteenForSetPrice ? parseInt(selectedCanteenForSetPrice) : activeOrderForSetPrice.canteen_id
                  });
                }}
                className="flex-[2] py-1.5 rounded-none font-bold text-xs text-white bg-green-600 hover:bg-green-700 disabled:opacity-50 transition-colors flex justify-center items-center gap-1.5 shadow-xs cursor-pointer"
              >
                {setCustomPriceMutation.isPending ? 'Menyimpan...' : 'Set & Simpan Harga'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL OPER / PINDAH KURIR PESANAN KHUSUS */}
      <input
        ref={deliveryProofFileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={handleDeliveryProofFileSelected}
      />

      <TransferCourierModal
        isOpen={Boolean(transferCustomOrder)}
        order={transferCustomOrder}
        currentUser={currentUser}
        onClose={() => setTransferCustomOrder(null)}
      />

      {/* MODAL MANAJEMEN PENYIMPANAN GOOGLE DRIVE */}
      <GoogleDriveManagerModal
        isOpen={isDriveModalOpen}
        onClose={() => setIsDriveModalOpen(false)}
      />
    </div>
  );
}
