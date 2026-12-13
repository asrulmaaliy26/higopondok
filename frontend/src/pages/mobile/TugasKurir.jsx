import React, { useState, useMemo, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { 
  Package, Camera, CheckCircle, Upload, X, MessageCircle, Trash2, 
  FileText, Image as ImageIcon, Search, Store, User, MapPin, 
  ChevronDown, ChevronRight, Layers, Clock, Truck, RefreshCw, 
  Phone, CheckSquare, Square, Copy, AlertCircle, ShoppingBag, Filter, Calendar,
  Download, ExternalLink, Printer, Flame, Wifi, WifiOff, AlertTriangle, ArrowRightLeft
} from 'lucide-react';
import toast from 'react-hot-toast';
import api, { getStorageUrl } from '../../lib/axios';
import { useAuthStore } from '../../store/authStore';
import { getFileType, isImageFile, isHeifFile, isPdfFile, formatFileSize, getFileNameFromPath, compressImageFiles, openFullResolutionMedia } from '../../lib/fileUtils';
import { enqueueOfflineProof, getOfflineProofQueue, removeOfflineProof } from '../../lib/offlineProofQueue';
import ThermalReceiptModal, { cleanItemNotes } from '../../components/receipt/ThermalReceiptModal';
import TransferCourierModal from '../../components/courier/TransferCourierModal';
import LoadingSpinner from '../../components/common/LoadingSpinner';
import { renderOrderDateTime, isOrderPindahan, getOrderOrigDate } from '../../lib/orderUtils';
import santriData from '../../data/santri.json';

function getSantriGender(santriName = '', santriRoom = '') {
  const sName = (santriName || '').toLowerCase().trim();
  const sRoom = (santriRoom || '').toLowerCase().trim();

  // 1. Match against santri.json if exists
  if (sName && santriData?.data) {
    const match = santriData.data.find(r => {
      if (!r || !r[1]) return false;
      const rawName = r[1].toLowerCase().replace(/\s+(laki-laki|perempuan)$/i, '').trim();
      return rawName === sName || sName.includes(rawName) || rawName.includes(sName);
    });

    if (match && match[1]) {
      if (match[1].toLowerCase().includes('perempuan')) return 'putri';
      if (match[1].toLowerCase().includes('laki-laki')) return 'putra';
    }
  }

  // 2. Check room / dormitory name
  if (sRoom.includes('asmah') || sRoom.includes('aminah') || sRoom.includes('putri') || sRoom.includes('akhwat') || sRoom.includes('khadijah') || sRoom.includes('fatimah') || sRoom.includes('aisyah')) {
    return 'putri';
  }
  if (sRoom.includes('majid') || sRoom.includes('malik') || sRoom.includes('putra') || sRoom.includes('ikhwan') || sRoom.includes('mannan') || sRoom.includes('ali') || sRoom.includes('umar') || sRoom.includes('utsman')) {
    return 'putra';
  }

  // 3. Heuristics
  if (/\b(binti|putri|siti|shofiya|nida|zahra|khadijah|aisyah|nurul|dewi|ayu|anisa|annisa|fatimah|salma|nayla)\b/i.test(sName)) {
    return 'putri';
  }

  return 'putra';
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

const formatRupiah = (val) => {
  const num = Math.round(Number(val) || 0);
  return num.toLocaleString('id-ID');
};

// Helper Modal Belanja (HPP) satuan per item
export const getItemModalHpp = (item) => {
  if (item.hpp !== undefined && item.hpp !== null && parseFloat(item.hpp) > 0) {
    return parseFloat(item.hpp);
  }
  const rawProductHpp = item.product?.hpp;
  if (rawProductHpp !== undefined && rawProductHpp !== null && parseFloat(rawProductHpp) > 0) {
    return parseFloat(rawProductHpp);
  }
  const price = parseFloat(item.price || 0);
  return price > 1000 ? (price - 1000) : price;
};

// Helper Total Modal Belanja (HPP * qty) per baris item
export const getItemModalTotalHpp = (item) => {
  if (item.total_hpp !== undefined && item.total_hpp !== null && parseFloat(item.total_hpp) > 0) {
    return parseFloat(item.total_hpp);
  }
  const qty = parseInt(item.quantity || 1, 10);
  return getItemModalHpp(item) * qty;
};

// Helper konsistensi hitung keuangan/modal: sinkron dengan Order::forRecap() di Super Admin
// Pesanan 'cancelled' selalu dikecualikan; 'pending' hanya dihitung jika kurir sedang membuka tab 'pending'
const isOrderCountableForFinance = (order, currentStatusTab) => {
  if (!order || order.status === 'cancelled') return false;
  if (currentStatusTab !== 'pending' && order.status === 'pending') return false;
  return true;
};

// Helper Total Modal Belanja (HPP) per pesanan untuk dibelanjakan kurir di kasir toko
export const getOrderModalBelanja = (order) => {
  if (order.hpp !== undefined && order.hpp !== null && parseFloat(order.hpp) > 0) {
    return parseFloat(order.hpp);
  }
  if (order.items && order.items.length > 0) {
    return order.items.reduce((sum, it) => sum + getItemModalTotalHpp(it), 0);
  }
  const deliveryFee = parseFloat(order.delivery_fee || 0);
  const adminFee = parseFloat(order.admin_fee || 0);
  const subtotal = Math.max(0, parseFloat(order.total_price || 0) - deliveryFee - adminFee);
  return subtotal > 1000 ? (subtotal - 1000) : subtotal;
};

// Helper Normalisasi Kategori Produk (Makanan, Minuman, Camilan, Custom)
export const normalizeCategory = (category, productName = '') => {
  const cat = (category || '').toLowerCase();
  const name = (productName || '').toLowerCase();
  
  if (cat.includes('minum') || name.includes('es ') || name.includes('teh') || name.includes('milo') || name.includes('kopi') || name.includes('jus') || name.includes('air') || name.includes('susu') || name.includes('drink')) {
    return 'minuman';
  }
  if (cat.includes('camilan') || cat.includes('snack') || name.includes('pangsit') || name.includes('udang keju') || name.includes('udang rambutan') || name.includes('dimsum') || name.includes('kentang') || name.includes('siomay') || name.includes('roti') || name.includes('kerupuk') || name.includes('gorengan')) {
    return 'camilan';
  }
  return 'makanan';
};

// Helper Normalisasi Label Varian & Pisahkan Catatan Bebas
// Contoh: "[Level 3] • tidak pedas cabe 1 aja" => baseLabel: "[Level 3]", customNote: "tidak pedas cabe 1 aja"
export const splitVariantAndNote = (str = '') => {
  if (!str) return { baseLabel: 'Standar / Original', customNote: null };
  const cleaned = str.trim();
  const match = cleaned.match(/^\[(.*?)\]\s*(?:•\s*(.*))?$/);
  if (match) {
    const varPart = match[1].trim();
    const notePart = (match[2] || '').trim();
    if (notePart) {
      const vNorm = varPart.toLowerCase().replace(/[\s_-]+/g, '');
      const nNorm = notePart.toLowerCase().replace(/[\s_-]+/g, '').replace(/^level/i, 'lv');
      if (vNorm === nNorm || vNorm.includes(nNorm) || nNorm.includes(vNorm)) {
        return { baseLabel: `[${varPart}]`, customNote: null };
      }
      return { baseLabel: `[${varPart}]`, customNote: notePart };
    }
    return { baseLabel: `[${varPart}]`, customNote: null };
  }
  return { baseLabel: cleaned, customNote: null };
};

// Helper Normalisasi Label Varian (Cegah duplikasi seperti "[Lv 0] • LV 0" menjadi "[Lv 0]")
export const cleanVariantLabel = (str = '') => {
  const { baseLabel, customNote } = splitVariantAndNote(str);
  return customNote ? `${baseLabel} • ${customNote}` : baseLabel;
};

// Helper Level Kepedasan (e.g. Mie Gacoan Level 1, 2, 3, 4, 6, 8)
export const getSpicyLevelNumber = (str = '') => {
  const match = (str || '').match(/(?:level|lv|lvl)\s*(\d+)/i) || (str || '').match(/\b(\d+)\b/);
  return match ? parseInt(match[1], 10) : null;
};

// Helper Badge Style Varian / Tingkat Pedas / Catatan
export const getVariantBadgeStyle = (label = '') => {
  const lower = (label || '').toLowerCase();
  const lvl = getSpicyLevelNumber(label);

  if (lvl !== null) {
    if (lvl === 0 || lvl === 1) {
      return {
        badge: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
        dot: 'bg-emerald-500',
        icon: '🌶️',
        levelText: `Level ${lvl}`
      };
    }
    if (lvl === 2) {
      return {
        badge: 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
        dot: 'bg-amber-500',
        icon: '🌶️',
        levelText: `Level ${lvl}`
      };
    }
    if (lvl >= 3 && lvl <= 5) {
      return {
        badge: 'bg-orange-100 text-orange-950 border-orange-400 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800',
        dot: 'bg-orange-500',
        icon: '🔥',
        levelText: `Level ${lvl}`
      };
    }
    if (lvl >= 6) {
      return {
        badge: 'bg-red-100 text-red-950 border-red-500 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800',
        dot: 'bg-red-600',
        icon: '💥',
        levelText: `Level ${lvl}`
      };
    }
  }

  if (lower.includes('pedas') || lower.includes('mercon') || lower.includes('hot')) {
    return {
      badge: 'bg-red-100 text-red-900 border-red-300 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800',
      dot: 'bg-red-500',
      icon: '🌶️',
      levelText: 'Pedas'
    };
  }
  if (lower.includes('es') || lower.includes('dingin') || lower.includes('manis')) {
    return {
      badge: 'bg-sky-100 text-sky-900 border-sky-300 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
      dot: 'bg-sky-500',
      icon: '🧊',
      levelText: 'Dingin / Manis'
    };
  }
  return {
    badge: 'bg-gray-100 text-gray-800 border-gray-300 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-700',
    dot: 'bg-gray-400',
    icon: '📝',
    levelText: 'Catatan'
  };
};

// Helper Deteksi Pesanan Guru / Tenaga Pendidik
export const checkIsTeacherOrder = (order) => {
  return Boolean(
    order?.order_for === 'guru' ||
    order?.user?.is_teacher ||
    (order?.is_priority && !order?.user?.santri_name)
  );
};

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

const rollbackCaches = (queryClient, context) => {
  if (context?.previousQueries) {
    context.previousQueries.forEach(([queryKey, previousData]) => {
      queryClient.setQueryData(queryKey, previousData);
    });
  }
};

export default function TugasKurir() {
  const queryClient = useQueryClient();
  const currentUser = useAuthStore(state => state.user);
  const fileInputRef = useRef(null);
  
  // Period & Filter States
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

  const currentParams = getFilterParams();

  // View & Filter States
  const [viewMode, setViewMode] = useState('list'); // 'list' | 'canteen'
  const [statusTab, setStatusTab] = useState('processing'); // Default: 'processing' (Sedang Diantar)
  const [recipientFilter, setRecipientFilter] = useState('all'); // 'all' | 'guru' | 'santri'
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCanteenFilter, setSelectedCanteenFilter] = useState('all');
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState('all'); // 'all' | 'makanan' | 'minuman' | 'camilan' | 'custom'
  const [selectedVariantFilter, setSelectedVariantFilter] = useState({}); // { [canteenId]: variantNameOrNull }
  const [expandedCanteen, setExpandedCanteen] = useState({});

  // Modals States
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [selectedOrderGroup, setSelectedOrderGroup] = useState([]);
  const [uploadType, setUploadType] = useState('purchase'); // 'purchase' | 'delivery'
  const [photoPreviews, setPhotoPreviews] = useState([]);
  const [photoFiles, setPhotoFiles] = useState([]);
  const [selectedProofs, setSelectedProofs] = useState([]);
  const [confirmCompleteOrder, setConfirmCompleteOrder] = useState(null);
  const [confirmCancelOrder, setConfirmCancelOrder] = useState(null);
  const [transferOrder, setTransferOrder] = useState(null);

  const isCustomOrderItem = (o) =>
    Boolean(o?.is_custom) || (Boolean(o?.custom_notes) && (!o?.items || o.items.length === 0));

  const canTransferCustomOrder = (o) => {
    if (!o || !isCustomOrderItem(o) || o.status === 'completed') return false;
    const isAdminUser = currentUser?.role === 'admin' || currentUser?.role === 'super_admin';
    const isHolder = o.courier_id != null && Number(o.courier_id) === Number(currentUser?.id);
    const isFreeQueue = o.courier_id == null;
    return isAdminUser || isHolder || isFreeQueue;
  };
  const [receiptModalConfig, setReceiptModalConfig] = useState({
    isOpen: false,
    mode: 'single', // 'single' | 'batch' | 'bundle'
    order: null,
    orders: [],
    title: ''
  });
  const [isManualRefreshing, setIsManualRefreshing] = useState(false);

  const handleManualRefresh = async () => {
    setIsManualRefreshing(true);
    await refetch();
    setTimeout(() => setIsManualRefreshing(false), 400);
  };

  // #1 Checklist "Sudah Dibeli / Masuk Tas" per item di Rekap Per Toko (simpan di localStorage per tanggal)
  const bagStorageKey = `higo_kurir_bag_checked_${filterMode === 'day' ? filterDate : `${filterMode}_${filterYear}_${filterMonth}`}`;
  const [bagChecked, setBagChecked] = useState({});

  useEffect(() => {
    try {
      const saved = localStorage.getItem(bagStorageKey);
      setBagChecked(saved ? JSON.parse(saved) : {});
    } catch {
      setBagChecked({});
    }
  }, [bagStorageKey]);

  const toggleBagCheck = (canteenId, itemName) => {
    const key = `${canteenId}::${itemName}`;
    setBagChecked((prev) => {
      const next = { ...prev };
      if (next[key]) delete next[key];
      else next[key] = true;
      try {
        localStorage.setItem(bagStorageKey, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  const resetCanteenBagChecks = (canteenId) => {
    setBagChecked((prev) => {
      const next = { ...prev };
      Object.keys(next).forEach((k) => {
        if (k.startsWith(`${canteenId}::`)) delete next[k];
      });
      try {
        localStorage.setItem(bagStorageKey, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  // #3 Salin WA / Cetak Rekap Dapur (Daftar Belanja Kasir Toko)
  const buildCanteenKitchenText = (canteen) => {
    const lines = [
      `*DAFTAR BELANJA TOKO: ${canteen.canteenName.toUpperCase()}*`,
      `Tanggal: ${filterMode === 'day' ? filterDate : filterMode.toUpperCase()} • ${canteen.orders.length} Order • Total Modal: Rp ${formatRupiah(canteen.totalCost)}`,
      `--------------------------------`,
    ];
    (canteen.itemRecapList || []).forEach((item) => {
      lines.push(`• *${item.quantity}x ${item.name}* [${String(item.category || '').toUpperCase()}]`);
      (item.variantsList || []).forEach((v) => {
        lines.push(`   - ${v.label}: ${v.quantity}x`);
        (v.customNotesList || []).forEach((cn) => {
          lines.push(`     ⚠️ ${cn.qty}x a.n. ${cn.buyerName}: "${cn.note}"`);
        });
      });
    });
    return lines.join('\n');
  };

  const handleCopyCanteenKitchenList = async (canteen) => {
    const text = buildCanteenKitchenText(canteen);
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`Daftar belanja ${canteen.canteenName} disalin!`);
    } catch {
      toast.error('Gagal menyalin teks');
    }
  };

  const handlePrintCanteenKitchenList = (canteen) => {
    const win = window.open('', '_blank', 'width=420,height=680');
    if (!win) {
      toast.error('Izinkan pop-up browser untuk mencetak rekap dapur.');
      return;
    }
    const itemsHtml = (canteen.itemRecapList || []).map((item) => {
      const variantsHtml = (item.variantsList || []).map((v) => {
        const notesHtml = (v.customNotesList || []).map((cn) =>
          `<div style="margin-left:12px;color:#b45309;font-size:11px;font-weight:bold;">⚠️ ${cn.qty}x (${cn.buyerName}): "${cn.note}"</div>`
        ).join('');
        return `<div style="margin-left:10px;font-size:12px;">- ${v.label}: <strong>${v.quantity}x</strong>${notesHtml}</div>`;
      }).join('');
      return `
        <div style="border-bottom:1px dashed #ccc;padding:6px 0;">
          <div style="font-weight:bold;font-size:13px;">[ ] ${item.quantity}x ${item.name} <span style="font-size:10px;color:#555;">(${item.category})</span></div>
          ${variantsHtml}
        </div>`;
    }).join('');
    win.document.write(`<!DOCTYPE html><html><head><title>Rekap Dapur - ${canteen.canteenName}</title>
      <style>body{font-family:monospace,sans-serif;padding:14px;color:#111;max-width:380px;margin:0 auto;}h3{margin:0 0 4px 0;}</style>
      </head><body>
      <h3>REKAP BELANJA: ${canteen.canteenName}</h3>
      <div style="font-size:11px;color:#444;border-bottom:2px solid #000;padding-bottom:6px;margin-bottom:8px;">
        Tgl: ${filterMode === 'day' ? filterDate : filterMode.toUpperCase()} | ${canteen.orders.length} Order | Modal: <strong>Rp ${formatRupiah(canteen.totalCost)}</strong>
      </div>
      ${itemsHtml}
      <script>window.onload=function(){window.print();}</script></body></html>`);
    win.document.close();
  };

  const handlePrintSingleReceipt = (orderToPrint) => {
    setReceiptModalConfig({
      isOpen: true,
      mode: 'single',
      order: orderToPrint,
      orders: [],
      title: `Struk Pesanan #ORD-${orderToPrint.id}`
    });
  };

  const handlePrintBundleReceipt = (group) => {
    setReceiptModalConfig({
      isOpen: true,
      mode: 'bundle',
      order: group.primaryOrder,
      orders: group.orders,
      title: `Struk Wadah Pengantaran (${group.orders.length} Toko)`
    });
  };

  const handlePrintBatchReceipt = () => {
    // Cetak pesanan aktif sesuai filter & tab status yang sedang dibuka (kecuali dibatalkan)
    const targetOrders = filteredOrders.filter(o => o.status !== 'cancelled');

    if (targetOrders.length === 0) {
      toast.error('Tidak ada pesanan aktif pada filter saat ini.');
      return;
    }

    let tabLabel = 'Pesanan';
    if (statusTab === 'all') tabLabel = 'Semua Pesanan';
    else if (statusTab === 'my_tasks') tabLabel = 'Tugas Saya';
    else if (statusTab === 'pending') tabLabel = 'Pesanan Menunggu';
    else if (statusTab === 'processing') tabLabel = 'Pesanan Sedang Diantar';
    else if (statusTab === 'completed') tabLabel = 'Pesanan Selesai';

    setReceiptModalConfig({
      isOpen: true,
      mode: 'batch',
      order: null,
      orders: targetOrders,
      title: `Rekap ${tabLabel} (${targetOrders.length} Pesanan)`
    });
  };

  const [isFetchingAllStores, setIsFetchingAllStores] = useState(false);

  const handlePrintAllStoresReceipt = async () => {
    setIsFetchingAllStores(true);
    const toastId = toast.loading('Mengambil data seluruh toko untuk cetak...');
    try {
      const dateParams = currentParams.start_date ? `start_date=${currentParams.start_date}&end_date=${currentParams.end_date}&` : '';
      const periodParam = currentParams.period ? `period=${currentParams.period}&` : '';
      let statusParam = '';
      if (statusTab === 'processing') statusParam = 'scope=processing&';
      else if (statusTab === 'pending') statusParam = 'scope=pending&';
      else if (statusTab === 'completed') statusParam = 'scope=completed&';

      const res = await api.get(`/courier/orders?${dateParams}${periodParam}${statusParam}all_stores=1`);
      const allOrders = res.data?.data || res.data || [];
      const targetOrders = (Array.isArray(allOrders) ? allOrders : []).filter(o => o.status !== 'cancelled');

      if (targetOrders.length === 0) {
        toast.error('Tidak ada pesanan aktif pada filter saat ini.', { id: toastId });
        return;
      }

      toast.success(`Berhasil memuat ${targetOrders.length} pesanan seluruh toko`, { id: toastId });

      let tabLabel = 'Seluruh Toko';
      if (statusTab === 'all') tabLabel = 'Semua Toko';
      else if (statusTab === 'processing') tabLabel = 'Sedang Diantar (Semua Toko)';
      else if (statusTab === 'pending') tabLabel = 'Menunggu (Semua Toko)';
      else if (statusTab === 'completed') tabLabel = 'Selesai (Semua Toko)';

      setReceiptModalConfig({
        isOpen: true,
        mode: 'batch',
        order: null,
        orders: targetOrders,
        title: `Rekap Pesanan ${tabLabel} (${targetOrders.length} Pesanan)`
      });
    } catch (err) {
      toast.error('Gagal mengambil data pesanan seluruh toko', { id: toastId });
    } finally {
      setIsFetchingAllStores(false);
    }
  };

  // Fetch all orders for courier
  const { data: rawOrders, isLoading, isRefetching, refetch } = useQuery({
    queryKey: ['courier_orders', currentParams.start_date, currentParams.end_date, currentParams.period],
    queryFn: async () => {
      const dateParams = currentParams.start_date ? `start_date=${currentParams.start_date}&end_date=${currentParams.end_date}&` : '';
      const periodParam = currentParams.period ? `period=${currentParams.period}` : '';
      const res = await api.get(`/courier/orders?${dateParams}${periodParam}`);
      return res.data?.data || res.data || [];
    },
    refetchInterval: 6000 // auto refresh every 6s
  });

  const orders = useMemo(() => {
    if (Array.isArray(rawOrders)) return rawOrders;
    if (rawOrders && Array.isArray(rawOrders.data)) return rawOrders.data;
    return [];
  }, [rawOrders]);

  // Fetch Canteens list for filter dropdown
  const { data: rawCanteens } = useQuery({
    queryKey: ['public_canteens_list'],
    queryFn: async () => {
      const res = await api.get('/canteens');
      return res.data?.data || res.data || [];
    },
    staleTime: 10 * 60 * 1000
  });

  const canteens = useMemo(() => {
    if (Array.isArray(rawCanteens)) return rawCanteens;
    if (rawCanteens && Array.isArray(rawCanteens.data)) return rawCanteens.data;
    return [];
  }, [rawCanteens]);

  // Take / Claim Order Mutation (Support Single or Batch Array)
  const takeOrderMutation = useMutation({
    mutationFn: async (idOrIds) => {
      const ids = Array.isArray(idOrIds) ? idOrIds : [idOrIds];
      let lastRes = null;
      for (const targetId of ids) {
        const res = await api.post(`/courier/orders/${targetId}/take`);
        lastRes = res.data;
      }
      return lastRes;
    },
    onMutate: async (idOrIds) => {
      const ids = Array.isArray(idOrIds) ? idOrIds : [idOrIds];
      const contexts = [];
      for (const targetId of ids) {
        const ctx = await mutateOrderInCaches(queryClient, 'courier_orders', targetId, (order) => ({
          ...order,
          courier_id: currentUser?.id,
          courier: currentUser || order.courier,
          status: 'processing'
        }));
        contexts.push(ctx);
      }
      return contexts;
    },
    onError: (err, idOrIds, context) => {
      if (Array.isArray(context)) {
        context.forEach(ctx => rollbackCaches(queryClient, ctx));
      } else {
        rollbackCaches(queryClient, context);
      }
      toast.error(err.response?.data?.message || 'Gagal mengambil pesanan');
    },
    onSuccess: (data) => {
      toast.success(data?.message || 'Pesanan berhasil diambil!');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['courier_orders'] });
    }
  });

  // Offline / Batch Queue States (IndexedDB)
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [batchOfflineMode, setBatchOfflineMode] = useState(false);
  const [offlineQueue, setOfflineQueue] = useState([]);
  const [isSyncingOffline, setIsSyncingOffline] = useState(false);

  const refreshOfflineQueue = async () => {
    try {
      const items = await getOfflineProofQueue();
      setOfflineQueue(items);
    } catch {
      // Ignore IndexedDB unsupported errors
    }
  };

  useEffect(() => {
    refreshOfflineQueue();
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const handleSyncOfflineQueue = async () => {
    if (!navigator.onLine) {
      toast.error('Masih offline. Cari sinyal / WiFi terlebih dahulu.');
      return;
    }
    const items = await getOfflineProofQueue();
    if (!items.length) {
      toast.success('Semua bukti sudah tersinkron!');
      return;
    }
    setIsSyncingOffline(true);
    let successCount = 0;
    let failCount = 0;
    let reassignedCount = 0;
    for (const item of items) {
      try {
        const fd = new FormData();
        const fileObj = new File([item.fileBlob], item.fileName || 'proof.jpg', { type: item.fileBlob.type || 'image/jpeg' });
        fd.append('proof_of_delivery[]', fileObj);
        if (item.extraOrderIds?.length > 0) {
          item.extraOrderIds.forEach(oid => fd.append('order_ids[]', oid));
        }
        await api.post(`/courier/orders/${item.orderId}/upload-delivery`, fd, {
          headers: { 'Content-Type': 'multipart/form-data' },
          timeout: 30000,
        });
        await removeOfflineProof(item.id);
        successCount++;
      } catch (err) {
        if (err?.response?.status === 403) {
          await removeOfflineProof(item.id);
          reassignedCount++;
        } else {
          failCount++;
        }
      }
    }
    await refreshOfflineQueue();
    setIsSyncingOffline(false);
    queryClient.invalidateQueries({ queryKey: ['courier_orders'] });
    if (successCount > 0) {
      toast.success(`Berhasil sinkron ${successCount} bukti foto pengantaran!`);
    }
    if (reassignedCount > 0) {
      toast(`${reassignedCount} foto offline dilewati karena pesanan sudah dialihkan ke kurir lain.`, { icon: '⚠️' });
    }
    if (failCount > 0) {
      toast.error(`${failCount} bukti gagal diunggah, coba lagi saat sinyal stabil.`);
    }
  };

  // Upload Proof (Receipt / Delivery) Mutation (Single-Request Batch Sync + Offline Queue Support)
  const uploadProofMutation = useMutation({
    mutationFn: async ({ id, orderIds, files, type }) => {
      if (type === 'delivery' && (!navigator.onLine || batchOfflineMode)) {
        for (const f of files) {
          await enqueueOfflineProof({
            orderId: id,
            extraOrderIds: orderIds || [],
            santriName: selectedOrder?.recipient_santri_name || selectedOrder?.user?.santri_name || `#${id}`,
            canteenName: selectedOrder?.canteen?.name || 'Kantin',
            fileBlob: f,
            fileName: f.name,
          });
        }
        await refreshOfflineQueue();
        return { offlineQueued: true };
      }

      const fieldName = type === 'delivery' ? 'proof_of_delivery[]' : 'proof_of_purchase[]';
      const formData = new FormData();
      
      files.forEach(file => {
        formData.append(fieldName, file);
      });

      // Kirim order_ids tambahan agar server menyinkronkan seluruh pesanan dalam 1 kali request
      if (orderIds && orderIds.length > 0) {
        orderIds.forEach(orderId => {
          formData.append('order_ids[]', orderId);
        });
      }

      const endpoint = type === 'delivery' 
        ? `/courier/orders/${id}/upload-delivery` 
        : `/courier/orders/${id}/upload-receipt`;
      
      const res = await api.post(endpoint, formData, {
        headers: {
          'Content-Type': 'multipart/form-data'
        },
        timeout: 30000
      });
      return res.data;
    },
    onSuccess: (data, variables) => {
      if (data?.offlineQueued) {
        toast.success('📸 Disimpan di antrean offline! Tekan "Sinkronkan" saat sinyal stabil.');
        handleCloseModal();
        return;
      }
      queryClient.invalidateQueries({ queryKey: ['courier_orders'] });
      toast.success(variables.type === 'delivery' ? 'Bukti serah terima berhasil ditambahkan!' : 'Struk pembelian berhasil ditambahkan!');
      handleCloseModal();
    },
    onError: () => {
      toast.error('Gagal mengunggah bukti foto');
    }
  });

  // Delete Proof Mutation
  const deleteProofMutation = useMutation({
    mutationFn: async ({ id, type, path }) => {
      const res = await api.delete(`/courier/orders/${id}/proof`, {
        data: { type, path }
      });
      return res.data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['courier_orders'] });
      toast.success('Foto berhasil dihapus!');
      if (selectedOrder && data.order) {
        setSelectedOrder(data.order);
      }
    },
    onError: () => {
      toast.error('Gagal menghapus foto');
    }
  });

  // Complete Order Mutation (Support Single or Batch Array)
  const markCompleteMutation = useMutation({
    mutationFn: async (idOrIds) => {
      const ids = Array.isArray(idOrIds) ? idOrIds : [idOrIds];
      let lastRes = null;
      for (const targetId of ids) {
        const res = await api.post(`/courier/orders/${targetId}/complete`);
        lastRes = res.data;
      }
      return lastRes;
    },
    onMutate: async (idOrIds) => {
      const ids = Array.isArray(idOrIds) ? idOrIds : [idOrIds];
      const contexts = [];
      for (const targetId of ids) {
        const ctx = await mutateOrderInCaches(queryClient, 'courier_orders', targetId, (order) => ({
          ...order,
          status: 'completed'
        }));
        contexts.push(ctx);
      }
      return contexts;
    },
    onError: (err, idOrIds, context) => {
      if (Array.isArray(context)) {
        context.forEach(ctx => rollbackCaches(queryClient, ctx));
      } else {
        rollbackCaches(queryClient, context);
      }
      toast.error('Gagal menyelesaikan pesanan');
    },
    onSuccess: () => {
      toast.success('Pesanan berhasil diselesaikan!');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['courier_orders'] });
    }
  });

  // Cancel Order Mutation (Courier)
  const courierCancelOrderMutation = useMutation({
    mutationFn: async (id) => {
      const res = await api.put(`/courier/orders/${id}/cancel`);
      return res.data;
    },
    onMutate: async (id) => {
      setConfirmCancelOrder(null);
      return await mutateOrderInCaches(queryClient, 'courier_orders', id, (order) => ({
        ...order,
        status: 'cancelled'
      }));
    },
    onError: (err, id, context) => {
      rollbackCaches(queryClient, context);
      toast.error(err.response?.data?.message || 'Gagal membatalkan pesanan');
    },
    onSuccess: () => {
      toast.success('Pesanan berhasil dibatalkan!');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['courier_orders'] });
    }
  });

  // Update Checklist Barang Pesanan Khusus / Titip Beli
  const updateCustomItemsMutation = useMutation({
    mutationFn: async ({ orderId, customItems }) => {
      const res = await api.put(`/orders/${orderId}/custom-items`, { custom_items: customItems });
      return { orderId, customItems: res.data?.custom_items || customItems };
    },
    onMutate: async ({ orderId, customItems }) => {
      return await mutateOrderInCaches(queryClient, 'courier_orders', orderId, (order) => ({
        ...order,
        custom_items: customItems
      }));
    },
    onError: (err, variables, context) => {
      rollbackCaches(queryClient, context);
      toast.error('Gagal memperbarui checklist belanja');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['courier_orders'] });
    }
  });

  // Parse Ulang Catatan Titip Beli via AI / Rule-based Parser
  const parseCustomNotesMutation = useMutation({
    mutationFn: async (orderId) => {
      const res = await api.post(`/orders/${orderId}/parse-custom`);
      return res.data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['courier_orders'] });
      toast.success(data?.message || 'Checklist belanja berhasil diparsing!');
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || 'Gagal mem-parsing catatan');
    }
  });

  const handleToggleCustomCheck = (order, itemIdx, e) => {
    e?.stopPropagation?.();
    if (!order?.custom_items) return;
    const currentItems = Array.isArray(order.custom_items) ? [...order.custom_items] : [];
    if (!currentItems[itemIdx]) return;
    currentItems[itemIdx] = {
      ...currentItems[itemIdx],
      is_checked: !currentItems[itemIdx].is_checked
    };
    updateCustomItemsMutation.mutate({ orderId: order.id, customItems: currentItems });
  };

  const [isCompressing, setIsCompressing] = useState(false);

  const handleFileChange = async (e) => {
    const files = Array.from(e.target.files);
    if (files.length > 0) {
      setIsCompressing(true);
      const toastId = toast.loading('Mengompresi foto...');
      try {
        const compressed = await compressImageFiles(files, { maxWidth: 1080, maxHeight: 1080, quality: 0.75, outputType: 'image/jpeg' });
        setPhotoFiles(prev => [...prev, ...compressed]);
        setPhotoPreviews(prev => [...prev, ...compressed.map(file => URL.createObjectURL(file))]);
        toast.success('Foto berhasil disiapkan & dikompresi', { id: toastId });
      } catch (err) {
        setPhotoFiles(prev => [...prev, ...files]);
        setPhotoPreviews(prev => [...prev, ...files.map(file => URL.createObjectURL(file))]);
        toast.dismiss(toastId);
      } finally {
        setIsCompressing(false);
      }
    }
    e.target.value = '';
  };

  const handleRemoveNewPhoto = (index, e) => {
    e.stopPropagation();
    setPhotoFiles(prev => prev.filter((_, idx) => idx !== index));
    setPhotoPreviews(prev => prev.filter((_, idx) => idx !== index));
  };

  const handleCloseModal = () => {
    setSelectedOrder(null);
    setSelectedOrderGroup([]);
    setPhotoFiles([]);
    setPhotoPreviews([]);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleContact = (phone, name) => {
    if (!phone) {
      toast.error(`Nomor WhatsApp ${name} tidak tersedia`);
      return;
    }
    let cleaned = phone.toString().replace(/\D/g, '');
    if (cleaned.startsWith('08')) {
      cleaned = '628' + cleaned.substring(2);
    } else if (cleaned.startsWith('8')) {
      cleaned = '628' + cleaned.substring(1);
    } else if (cleaned.startsWith('0')) {
      cleaned = '62' + cleaned.substring(1);
    } else if (!cleaned.startsWith('62') && cleaned.length > 5) {
      cleaned = '62' + cleaned;
    }
    window.open(`https://wa.me/${cleaned}`, '_blank');
  };

  const handleSubmitProof = () => {
    if (photoFiles.length === 0 || !selectedOrder) {
      toast.error('Silakan pilih atau ambil foto terlebih dahulu');
      return;
    }
    const orderIds = (selectedOrderGroup && selectedOrderGroup.length > 0)
      ? selectedOrderGroup.map(o => o.id)
      : [selectedOrder.id];

    uploadProofMutation.mutate({ 
      id: selectedOrder.id, 
      orderIds, 
      files: photoFiles, 
      type: uploadType 
    });
  };

  const toggleCanteenExpand = (canteenId) => {
    setExpandedCanteen(prev => ({
      ...prev,
      [canteenId]: !prev[canteenId]
    }));
  };

  const getStatusPriority = (status) => {
    switch (status) {
      case 'processing': return 1; // Sedang Diantar (paling atas / prioritas utama kurir)
      case 'pending': return 2;    // Menunggu Diambil
      case 'completed': return 3;  // Selesai
      case 'cancelled': return 4;  // Dibatalkan
      default: return 5;
    }
  };

  // Filter & Sort Orders (Yang belum diselesaikan tampil paling atas)
  const filteredOrders = useMemo(() => {
    const list = orders.filter(order => {
      // 1. Status / Tab Filter
      if (statusTab === 'my_tasks') {
        if (order.courier_id !== currentUser?.id) return false;
      } else if (statusTab === 'pending') {
        if (order.status !== 'pending') return false;
      } else if (statusTab === 'processing') {
        if (order.status !== 'processing') return false;
      } else if (statusTab === 'completed') {
        if (order.status !== 'completed') return false;
      } else if (statusTab === 'pindahan') {
        if (!isOrderPindahan(order)) return false;
      } else if (statusTab === 'custom') {
        if (!isCustomOrderItem(order)) return false;
      }

      // 1b. Recipient Type Filter (Semua / Guru / Santri)
      const isTeacher = checkIsTeacherOrder(order);
      if (recipientFilter === 'guru' && !isTeacher) return false;
      if (recipientFilter === 'santri' && isTeacher) return false;

      // 2. Canteen Filter
      if (selectedCanteenFilter !== 'all') {
        if (order.canteen_id?.toString() !== selectedCanteenFilter.toString()) return false;
      }

      // 3. Category Filter
      if (selectedCategoryFilter !== 'all') {
        if (selectedCategoryFilter === 'custom') {
          if (!order.is_custom && !order.custom_notes) return false;
        } else {
          const hasMatchingCat = order.items?.some(i => {
            const cat = normalizeCategory(i.product?.category, i.product?.name);
            return cat === selectedCategoryFilter;
          });
          if (!hasMatchingCat) return false;
        }
      }

      // 4. Search Query Filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const cleanQ = q.replace(/^#/, '').trim();
        const matchesId = (cleanQ && order.id?.toString().includes(cleanQ)) || (order.checkout_id && order.checkout_id.toLowerCase().includes(q));
        const matchesSantri = (order.recipient_santri_name || order.user?.santri_name)?.toLowerCase().includes(q);
        const matchesWali = order.user?.name?.toLowerCase().includes(q);
        const matchesRoom = (order.recipient_santri_room || order.user?.santri_room)?.toLowerCase().includes(q);
        const matchesPhone = (order.recipient_phone || order.user?.phone)?.toLowerCase().includes(q);
        const matchesCanteen = order.canteen?.name?.toLowerCase().includes(q);
        const matchesLocation = order.delivery_location?.toLowerCase().includes(q);
        const matchesNiy = order.user?.niy?.toLowerCase().includes(q);
        const matchesTeacherUnit = order.user?.teacher_unit?.toLowerCase().includes(q);
        const matchesOrderFor = order.order_for?.toLowerCase().includes(q);
        const matchesCustom = order.custom_notes?.toLowerCase().includes(q);
        const matchesItems = order.items?.some(i => i.product?.name?.toLowerCase().includes(q) || i.notes?.toLowerCase().includes(q));

        if (!matchesId && !matchesSantri && !matchesWali && !matchesRoom && !matchesPhone && !matchesCanteen && !matchesLocation && !matchesCustom && !matchesItems && !matchesNiy && !matchesTeacherUnit && !matchesOrderFor) {
          return false;
        }
      }

      return true;
    });

    return [...list].sort((a, b) => {
      const priorityA = getStatusPriority(a.status);
      const priorityB = getStatusPriority(b.status);

      if (priorityA !== priorityB) {
        return priorityA - priorityB;
      }

      // Prioritas Guru/Staff diantar lebih dulu di status yang sama
      const isPriorityA = (a.is_priority || checkIsTeacherOrder(a)) ? 1 : 0;
      const isPriorityB = (b.is_priority || checkIsTeacherOrder(b)) ? 1 : 0;
      if (isPriorityA !== isPriorityB) {
        return isPriorityB - isPriorityA;
      }

      // If same status priority: sort newest first
      const dateA = a.created_at ? new Date(a.created_at).getTime() : 0;
      const dateB = b.created_at ? new Date(b.created_at).getTime() : 0;
      if (dateB !== dateA) return dateB - dateA;

      return (b.id || 0) - (a.id || 0);
    });
  }, [orders, statusTab, recipientFilter, selectedCanteenFilter, selectedCategoryFilter, searchQuery, currentUser?.id]);

  // Grouping pesanan per kurir (Kurir-Level Grouping / Wadah Pengantaran Kurir)
  // Pesanan dalam 1 checkout atau 1 santri/asrama di hari yang sama disatukan jadi 1 wadah pengantaran
  const groupedCourierOrders = useMemo(() => {
    if (!filteredOrders || filteredOrders.length === 0) return [];

    const map = new Map();

    filteredOrders.forEach(order => {
      const dateKey = order.created_at ? order.created_at.substring(0, 10) : '';
      const sName = (order.recipient_santri_name || order.user?.santri_name || order.user?.name || '').trim().toLowerCase();
      const sRoom = (order.delivery_location || order.recipient_santri_room || order.user?.santri_room || '').trim().toLowerCase();

      // Kunci grouping kurir: checkout_id jika ada, fallback ke user_id + santri + asrama + tanggal
      const groupKey = order.checkout_id
        ? `chk_${order.checkout_id}_${dateKey}`
        : (order.user_id && (sName || sRoom))
          ? `usr_${order.user_id}_${sName}_${sRoom}_${dateKey}`
          : `ord_${order.id}_${dateKey}`;

      if (!map.has(groupKey)) {
        map.set(groupKey, {
          groupKey,
          checkoutId: order.checkout_id || null,
          orders: []
        });
      }

      map.get(groupKey).orders.push(order);
    });

    return Array.from(map.values()).map(group => {
      group.orders.sort((a, b) => a.id - b.id);
      group.primaryOrder = group.orders[0];
      group.isMultiStore = group.orders.length > 1;
      return group;
    });
  }, [filteredOrders]);

  // Recipient Counts for Filter Switcher
  const recipientCounts = useMemo(() => {
    let guru = 0;
    let santri = 0;
    orders.forEach(order => {
      if (checkIsTeacherOrder(order)) guru++;
      else santri++;
    });
    return { all: orders.length, guru, santri };
  }, [orders]);

  // Grouped by Toko / Kantin with Variant & Category Details
  const groupedByCanteen = useMemo(() => {
    const map = {};

    filteredOrders.forEach(order => {
      if (!isOrderCountableForFinance(order, statusTab)) return;
      const canteen = order.canteen;
      const canteenId = order.canteen_id || canteen?.id || 'unknown';
      const canteenName = canteen?.name || 'Toko / Kantin';
      const canteenCategory = canteen?.category || 'kauman';
      const canteenPhone = canteen?.whatsapp_number || canteen?.phone;

      if (!map[canteenId]) {
        map[canteenId] = {
          canteenId,
          canteenName,
          canteenCategory,
          canteenPhone,
          orders: [],
          customersMap: {},
          itemRecap: {},
          todayItemRecap: {},
          pindahanItemRecap: {},
          categoryStats: { makanan: 0, minuman: 0, camilan: 0, custom: 0 },
          totalCost: 0,
          todayCost: 0,
          pindahanCost: 0,
          totalDeliveryFee: 0,
          totalItemCount: 0,
          hasPending: false,
          hasProcessing: false,
          allCompleted: true,
          hasPindahan: false,
        };
      }

      // Deteksi apakah pesanan ini merupakan pesanan pindahan dari tanggal sebelumnya
      const isPindahan = isOrderPindahan(order);
      const orderOrigDate = isPindahan ? getOrderOrigDate(order) : null;

      // Pure product modal cost (total modal belanja at store)
      const orderModalCost = getOrderModalBelanja(order);

      map[canteenId].orders.push(order);
      map[canteenId].totalCost += orderModalCost;
      map[canteenId].totalDeliveryFee += parseFloat(order.delivery_fee || 0);

      if (isPindahan) {
        map[canteenId].hasPindahan = true;
        map[canteenId].pindahanCost += orderModalCost;
      } else {
        map[canteenId].todayCost += orderModalCost;
      }

      if (order.status === 'pending') {
        map[canteenId].hasPending = true;
        map[canteenId].allCompleted = false;
      } else if (order.status === 'processing') {
        map[canteenId].hasProcessing = true;
        map[canteenId].allCompleted = false;
      } else if (order.status !== 'completed') {
        map[canteenId].allCompleted = false;
      }

      // Group customer info for "siapa aja"
      const u = order.user;
      const isTeacherOrder = checkIsTeacherOrder(order);
      const santriName = isTeacherOrder ? (u?.name || 'Guru / Staff') : (order.recipient_santri_name || u?.santri_name || u?.name || 'Santri Tanpa Nama');
      const custKey = `${u?.id || 0}_${santriName}_${isTeacherOrder ? 'guru' : 'santri'}`;
      const gender = isTeacherOrder ? 'guru' : getSantriGender(santriName, order.recipient_santri_room || u?.santri_room);

      let santriClass = isTeacherOrder ? `Unit ${u?.teacher_unit || 'Yayasan'}` : (order.recipient_santri_class || u?.santri_class || '');
      let santriLevel = isTeacherOrder ? (u?.niy ? `NIY: ${u.niy}` : 'Staff') : (order.recipient_santri_level || u?.santri_level || '');
      let santriRoom = order.delivery_location || (isTeacherOrder ? `Ruang Guru / Kantor ${u?.teacher_unit || ''}` : (order.recipient_santri_room || u?.santri_room || 'Kamar belum diisi'));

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
          if (!santriClass || santriClass === tingkat) {
            santriClass = fullClass || santriClass;
          }
          if ((!santriRoom || santriRoom === 'Kamar belum diisi') && match[10]) {
            santriRoom = match[10];
          }
        }
      }

      if (!map[canteenId].customersMap[custKey]) {
        map[canteenId].customersMap[custKey] = {
          custKey,
          userId: u?.id,
          santriName,
          gender,
          isTeacher: isTeacherOrder,
          teacherUnit: u?.teacher_unit,
          niy: u?.niy,
          waliName: isTeacherOrder ? null : (u?.name || 'Wali Santri'),
          santriRoom,
          santriClass,
          santriLevel,
          phone: u?.phone,
          orders: [],
          items: [],
          totalCost: 0,
          totalItemCount: 0,
          hasPindahan: false,
          pindahanOrigDate: null,
        };
      }

      if (isPindahan) {
        map[canteenId].customersMap[custKey].hasPindahan = true;
        if (orderOrigDate) {
          map[canteenId].customersMap[custKey].pindahanOrigDate = orderOrigDate;
        }
      }

      map[canteenId].customersMap[custKey].orders.push(order);
      map[canteenId].customersMap[custKey].totalCost += orderModalCost;

      // Helper untuk menambahkan item ke target recap map (kelompokkan berdasarkan varian utama, simpan catatan bebas terpisah)
      const pushItemToRecap = (targetMap, name, itemCat, qty, costTotal, variantLabel, buyerName, customNote = null) => {
        if (!targetMap[name]) {
          targetMap[name] = { 
            name, 
            category: itemCat,
            quantity: 0, 
            total: 0,
            variants: {} 
          };
        }
        targetMap[name].quantity += qty;
        targetMap[name].total += costTotal;

        if (!targetMap[name].variants[variantLabel]) {
          targetMap[name].variants[variantLabel] = {
            label: variantLabel,
            quantity: 0,
            total: 0,
            santriNames: [],
            customNotesList: []
          };
        }
        targetMap[name].variants[variantLabel].quantity += qty;
        targetMap[name].variants[variantLabel].total += costTotal;
        if (!targetMap[name].variants[variantLabel].santriNames.includes(buyerName)) {
          targetMap[name].variants[variantLabel].santriNames.push(buyerName);
        }
        if (customNote) {
          targetMap[name].variants[variantLabel].customNotesList.push({
            qty,
            note: customNote,
            buyerName
          });
        }
      };

      if (order.items && order.items.length > 0) {
        order.items.forEach(item => {
          const qty = parseInt(item.quantity || 1, 10);
          const name = item.product?.name || 'Makanan';
          const itemCat = normalizeCategory(item.product?.category, item.product?.name);
          const itemHppTotal = getItemModalTotalHpp(item);
          const { baseLabel: variantLabel, customNote } = splitVariantAndNote(item.notes);

          map[canteenId].totalItemCount += qty;
          map[canteenId].categoryStats[itemCat] = (map[canteenId].categoryStats[itemCat] || 0) + qty;
          map[canteenId].customersMap[custKey].totalItemCount += qty;
          map[canteenId].customersMap[custKey].items.push({
            ...item,
            category: itemCat,
            variantLabel: cleanVariantLabel(item.notes),
            orderId: order.id,
            orderStatus: order.status,
            isPindahan,
          });

          // 1. Masukkan ke rekap gabungan
          pushItemToRecap(map[canteenId].itemRecap, name, itemCat, qty, itemHppTotal, variantLabel, santriName, customNote);

          // 2. Masukkan ke rekap spesifik: Pindahan vs Hari Ini
          if (isPindahan) {
            pushItemToRecap(map[canteenId].pindahanItemRecap, name, itemCat, qty, itemHppTotal, variantLabel, santriName, customNote);
          } else {
            pushItemToRecap(map[canteenId].todayItemRecap, name, itemCat, qty, itemHppTotal, variantLabel, santriName, customNote);
          }
        });
      } else if (order.is_custom || order.custom_notes) {
        const customModalPrice = getOrderModalBelanja(order);
        map[canteenId].totalItemCount += 1;
        map[canteenId].categoryStats.custom += 1;
        map[canteenId].customersMap[custKey].totalItemCount += 1;
        const customItem = {
          id: `custom_${order.id}`,
          orderId: order.id,
          orderStatus: order.status,
          quantity: 1,
          product: { name: order.custom_notes || 'Pesanan Khusus' },
          price: customModalPrice,
          subtotal: customModalPrice,
          notes: 'Pesanan Khusus',
          category: 'custom',
          variantLabel: 'Pesanan Khusus',
          isPindahan,
          custom_items: order.custom_items,
          custom_notes: order.custom_notes,
          order: order,
        };
        map[canteenId].customersMap[custKey].items.push(customItem);

        const customName = `Titip Beli: ${order.custom_notes || 'Pesanan Khusus'}`;
        pushItemToRecap(map[canteenId].itemRecap, customName, 'custom', 1, customModalPrice, 'Pesanan Khusus', santriName);

        if (isPindahan) {
          pushItemToRecap(map[canteenId].pindahanItemRecap, customName, 'custom', 1, customModalPrice, 'Pesanan Khusus', santriName);
        } else {
          pushItemToRecap(map[canteenId].todayItemRecap, customName, 'custom', 1, customModalPrice, 'Pesanan Khusus', santriName);
        }
      }
    });

    return Object.values(map).map(c => {
      let customers = Object.values(c.customersMap);

      // Check if specific variant is filtered for this canteen
      const activeVariant = selectedVariantFilter[c.canteenId];
      if (activeVariant) {
        customers = customers.filter(cust => 
          cust.items.some(it => it.variantLabel === activeVariant || it.notes === activeVariant)
        );
      }

      const customersGuru = customers.filter(cust => cust.isTeacher);
      const customersPutra = customers.filter(cust => !cust.isTeacher && cust.gender === 'putra');
      const customersPutri = customers.filter(cust => !cust.isTeacher && cust.gender === 'putri');

      // Helper untuk membangun dan memfilter daftar rekap item
      const buildRecapList = (recapSource) => {
        let list = Object.keys(recapSource).map(k => {
          const item = recapSource[k];
          const variantsList = Object.values(item.variants || {}).sort((va, vb) => {
            const lvA = getSpicyLevelNumber(va.label);
            const lvB = getSpicyLevelNumber(vb.label);
            if (lvA !== null && lvB !== null) return lvA - lvB;
            if (lvA !== null) return -1;
            if (lvB !== null) return 1;
            return vb.quantity - va.quantity;
          });

          return {
            name: k,
            ...item,
            variantsList
          };
        }).sort((a, b) => b.quantity - a.quantity);

        if (selectedCategoryFilter !== 'all') {
          list = list.filter(it => {
            if (selectedCategoryFilter === 'custom') return it.category === 'custom';
            return it.category === selectedCategoryFilter;
          });
        }
        return list;
      };

      // Build item recap lists
      const itemRecapList = buildRecapList(c.itemRecap);
      const todayItemRecapList = buildRecapList(c.todayItemRecap);
      const pindahanItemRecapList = buildRecapList(c.pindahanItemRecap);

      return {
        ...c,
        customers,
        customersGuru,
        customersPutra,
        customersPutri,
        itemRecapList,
        todayItemRecapList,
        pindahanItemRecapList,
        hasPindahan: c.hasPindahan && pindahanItemRecapList.length > 0
      };
    }).filter(c => {
      // If category filter is active, only show canteens that have items matching the category
      if (selectedCategoryFilter !== 'all') {
        return c.itemRecapList.length > 0;
      }
      return true;
    }).sort((a, b) => {
      // Prioritaskan toko yang masih memiliki antaran aktif (Sedang Diantar > Menunggu > Selesai)
      const scoreA = (a.hasProcessing ? 2 : 0) + (a.hasPending ? 1 : 0);
      const scoreB = (b.hasProcessing ? 2 : 0) + (b.hasPending ? 1 : 0);
      if (scoreB !== scoreA) return scoreB - scoreA;
      return b.orders.length - a.orders.length;
    });
  }, [filteredOrders, selectedCategoryFilter, selectedVariantFilter, statusTab]);

  // Counts for tabs (aware of recipientFilter)
  const tabCounts = useMemo(() => {
    const baseOrders = orders.filter(o => {
      const isTeacher = checkIsTeacherOrder(o);
      if (recipientFilter === 'guru' && !isTeacher) return false;
      if (recipientFilter === 'santri' && isTeacher) return false;
      return true;
    });

    return {
      all: baseOrders.length,
      my_tasks: baseOrders.filter(o => o.courier_id === currentUser?.id).length,
      pending: baseOrders.filter(o => o.status === 'pending').length,
      processing: baseOrders.filter(o => o.status === 'processing').length,
      completed: baseOrders.filter(o => o.status === 'completed').length,
      pindahan: baseOrders.filter(o => isOrderPindahan(o)).length,
      custom: baseOrders.filter(o => isCustomOrderItem(o)).length,
    };
  }, [orders, currentUser?.id, recipientFilter]);

  // Counts for categories (across current filtered status, recipient, canteen & date)
  const categoryCounts = useMemo(() => {
    let makanan = 0;
    let minuman = 0;
    let camilan = 0;
    let custom = 0;

    const baseOrders = orders.filter(order => {
      if (statusTab === 'my_tasks' && order.courier_id !== currentUser?.id) return false;
      if (statusTab === 'pending' && order.status !== 'pending') return false;
      if (statusTab === 'processing' && order.status !== 'processing') return false;
      if (statusTab === 'completed' && order.status !== 'completed') return false;
      if (statusTab === 'pindahan' && !isOrderPindahan(order)) return false;
      if (statusTab === 'custom' && !isCustomOrderItem(order)) return false;
      if (selectedCanteenFilter !== 'all' && order.canteen_id?.toString() !== selectedCanteenFilter.toString()) return false;
      const isTeacher = checkIsTeacherOrder(order);
      if (recipientFilter === 'guru' && !isTeacher) return false;
      if (recipientFilter === 'santri' && isTeacher) return false;
      return true;
    });

    baseOrders.forEach(order => {
      if (order.items && order.items.length > 0) {
        order.items.forEach(it => {
          const qty = parseInt(it.quantity || 1, 10);
          const cat = normalizeCategory(it.product?.category, it.product?.name);
          if (cat === 'minuman') minuman += qty;
          else if (cat === 'camilan') camilan += qty;
          else makanan += qty;
        });
      }
      if (order.is_custom || order.custom_notes) {
        custom += 1;
      }
    });

    return {
      all: makanan + minuman + camilan + custom,
      makanan,
      minuman,
      camilan,
      custom
    };
  }, [orders, statusTab, recipientFilter, selectedCanteenFilter, currentUser?.id]);

  // Printable orders count for current filter
  const printableOrdersCount = useMemo(() => {
    return filteredOrders.filter(o => o.status !== 'cancelled').length;
  }, [filteredOrders]);

  // Financial summary for filtered orders (modal belanja & ongkir, dengan deteksi pindahan terpisah)
  const filteredSummary = useMemo(() => {
    let totalProducts = 0;
    let totalDeliveryFee = 0;
    let todayProducts = 0;
    let todayDeliveryFee = 0;
    let pindahanProducts = 0;
    let pindahanDeliveryFee = 0;
    let todayOrdersCount = 0;
    let pindahanOrdersCount = 0;
    let customOrdersCount = 0;
    let customProducts = 0;
    let customDeliveryFee = 0;
    let excludedCancelledCount = 0;
    let excludedPendingCount = 0;

    filteredOrders.forEach(order => {
      if (order.status === 'cancelled') {
        excludedCancelledCount++;
        return;
      }
      if (statusTab !== 'pending' && order.status === 'pending') {
        excludedPendingCount++;
        return;
      }

      const deliveryFee = parseFloat(order.delivery_fee || 0);
      const modalBelanja = getOrderModalBelanja(order);
      const isPind = isOrderPindahan(order);
      const isCust = isCustomOrderItem(order);

      totalDeliveryFee += deliveryFee;
      totalProducts += modalBelanja;

      if (isCust) {
        customOrdersCount++;
        customProducts += modalBelanja;
        customDeliveryFee += deliveryFee;
      }

      if (isPind) {
        pindahanOrdersCount++;
        pindahanProducts += modalBelanja;
        pindahanDeliveryFee += deliveryFee;
      } else {
        todayOrdersCount++;
        todayProducts += modalBelanja;
        todayDeliveryFee += deliveryFee;
      }
    });

    const grandTotal = totalProducts + totalDeliveryFee;
    const hasPindahan = pindahanOrdersCount > 0;
    const hasCustom = customOrdersCount > 0;

    return {
      totalProducts,
      totalDeliveryFee,
      grandTotal,
      todayProducts,
      todayDeliveryFee,
      todayGrandTotal: todayProducts + todayDeliveryFee,
      pindahanProducts,
      pindahanDeliveryFee,
      pindahanGrandTotal: pindahanProducts + pindahanDeliveryFee,
      customOrdersCount,
      customProducts,
      customDeliveryFee,
      customGrandTotal: customProducts + customDeliveryFee,
      todayOrdersCount,
      pindahanOrdersCount,
      excludedCancelledCount,
      excludedPendingCount,
      hasPindahan,
      hasCustom,
      totalOrders: todayOrdersCount + pindahanOrdersCount
    };
  }, [filteredOrders, statusTab]);


  return (
    <div className="bg-gray-50 dark:bg-gray-950 min-h-screen pb-28 font-sans">
      {/* STICKY TOP HEADER */}
      <div className="bg-white dark:bg-gray-900 sticky top-0 z-20 shadow-sm border-b border-gray-200 dark:border-gray-700 px-4 py-3">
        <div className="flex items-center justify-between gap-2 max-w-7xl mx-auto">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-400 flex items-center justify-center shadow-xs">
              <Package className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-gray-900 dark:text-white leading-tight flex items-center gap-2">
                Tugas Kurir
              </h1>
              <p className="text-[11px] text-gray-500 dark:text-gray-400 font-medium">
                {orders.length} Total Pesanan Terdaftar
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setBatchOfflineMode(v => !v)}
              className={`px-2 py-1 text-[10.5px] font-bold border rounded-none cursor-pointer flex items-center gap-1 ${
                batchOfflineMode
                  ? 'bg-amber-500 text-white border-amber-600'
                  : 'bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-300 dark:border-gray-700'
              }`}
              title="Simpan foto di HP dulu saat sinyal susah di asrama, upload barengan nanti"
            >
              {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5 text-red-500" />}
              <span>{batchOfflineMode ? 'Antre Offline: ON' : 'Antre Offline'}</span>
            </button>
            <button
              onClick={handleManualRefresh}
              className="p-2 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-xl transition-colors"
              title="Refresh Data"
            >
              <RefreshCw className={`w-4 h-4 ${isManualRefreshing ? 'animate-spin text-green-600' : ''}`} />
            </button>
            <div className="flex items-center gap-1.5 px-2.5 py-1 bg-green-50 dark:bg-green-950/50 border border-green-200 dark:border-green-800/60 rounded-full">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500"></span>
              </span>
              <span className="text-[11px] font-bold text-green-700 dark:text-green-300">Live</span>
            </div>
          </div>
        </div>
        {(offlineQueue.length > 0 || !isOnline) && (
          <div className="max-w-7xl mx-auto mt-2 p-2 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 rounded-none flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 text-amber-900 dark:text-amber-200 font-bold">
              {isOnline ? <Upload className="w-3.5 h-3.5 text-amber-600 shrink-0" /> : <WifiOff className="w-3.5 h-3.5 text-red-600 shrink-0" />}
              <span>
                {!isOnline ? 'Koneksi Offline • ' : ''}
                {offlineQueue.length > 0
                  ? `${offlineQueue.length} foto bukti antar tersimpan di antrean HP.`
                  : 'Foto baru akan otomatis masuk antrean sampai sinyal kembali.'}
              </span>
            </div>
            {offlineQueue.length > 0 && isOnline && (
              <button
                type="button"
                disabled={isSyncingOffline}
                onClick={handleSyncOfflineQueue}
                className="px-2.5 py-1 bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white text-[11px] font-black rounded-none cursor-pointer shrink-0"
              >
                {isSyncingOffline ? 'Mengunggah...' : `Sinkronkan (${offlineQueue.length})`}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="p-2 sm:p-3 max-w-7xl mx-auto space-y-2">
        {/* UNIFIED COMPACT FILTER CARD: ALL DROPDOWNS */}
        <div className="bg-white dark:bg-gray-900 p-1.5 sm:p-2 rounded-none border border-green-600/30 dark:border-green-800 shadow-xs space-y-1.5">
          {/* Row 1: Periode + Toko dalam 2 kolom */}
          <div className="grid grid-cols-2 gap-1.5">
            {/* Dropdown Periode */}
            <div>
              <label className="block text-[9px] font-bold text-gray-500 uppercase tracking-wider mb-0.5 flex items-center gap-1">
                <Calendar className="w-2.5 h-2.5 text-green-600" /> Periode
              </label>
              <select
                value={filterMode}
                onChange={(e) => {
                  const val = e.target.value;
                  setFilterMode(val);
                  if (val === 'week') setFilterWeekIndex(getCurrentWeekIndex(filterYear, filterMonth));
                }}
                className="w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded-none text-xs bg-gray-50 dark:bg-gray-800 text-gray-800 dark:text-white font-semibold focus:outline-none focus:border-green-500"
              >
                <option value="day">📅 Harian</option>
                <option value="week">📆 Mingguan</option>
                <option value="month">🗓️ Bulanan</option>
                <option value="year">📊 Tahunan</option>
                <option value="all">⏳ Semua Waktu</option>
              </select>
            </div>

            {/* Dropdown Kantin / Toko */}
            <div>
              <label className="block text-[9px] font-bold text-gray-500 uppercase tracking-wider mb-0.5 flex items-center gap-1">
                <Store className="w-2.5 h-2.5 text-green-600" /> Kantin / Toko
              </label>
              <select
                value={selectedCanteenFilter}
                onChange={(e) => setSelectedCanteenFilter(e.target.value)}
                className="w-full px-2 py-1 bg-gray-50 dark:bg-gray-800 dark:border-gray-700 border border-gray-200 rounded-none text-xs font-semibold text-gray-700 dark:text-gray-300 focus:outline-none focus:border-green-500 truncate"
              >
                <option value="all">🏪 Semua ({canteens.length} Toko)</option>
                {canteens.map(c => (
                  <option key={c.id} value={c.id}>🏪 {c.name}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Row 2: Sub-selector Tanggal / Minggu / Bulan / Tahun (muncul kondisional) */}
          {filterMode === 'day' && (
            <div className="relative group">
              <input
                type="date"
                value={filterDate}
                onChange={(e) => setFilterDate(e.target.value)}
                onClick={(e) => { try { e.target.showPicker(); } catch {} }}
                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full z-10"
              />
              <div className="w-full flex items-center justify-between px-2 py-1 border border-gray-200 dark:border-gray-700 rounded-none text-xs bg-gray-50 dark:bg-gray-800 text-gray-800 dark:text-white font-semibold group-hover:border-green-500 transition-all">
                <span className="truncate">📅 {formatFullDate(filterDate)}</span>
                <Calendar className="w-3 h-3 text-green-600 shrink-0 ml-1" />
              </div>
            </div>
          )}

          {filterMode === 'week' && (
            <div className="grid grid-cols-2 gap-1">
              <select value={filterMonth} onChange={(e) => { const m = parseInt(e.target.value); setFilterMonth(m); setFilterWeekIndex(getCurrentWeekIndex(filterYear, m)); }}
                className="w-full px-1.5 py-1 border border-gray-200 dark:border-gray-700 rounded-none text-xs bg-gray-50 dark:bg-gray-800 text-gray-800 dark:text-white font-semibold focus:outline-none">
                {['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'].map((m,i)=>(
                  <option key={i} value={i}>{m}</option>
                ))}
              </select>
              <select value={filterWeekIndex < getWeeksInMonth(filterYear, filterMonth).length ? filterWeekIndex : 0} onChange={(e) => setFilterWeekIndex(parseInt(e.target.value))}
                className="w-full px-1.5 py-1 border border-gray-200 dark:border-gray-700 rounded-none text-xs bg-gray-50 dark:bg-gray-800 text-gray-800 dark:text-white font-semibold focus:outline-none">
                {getWeeksInMonth(filterYear, filterMonth).map((w,i)=>(
                  <option key={i} value={i}>{w.name}</option>
                ))}
              </select>
            </div>
          )}

          {(filterMode === 'month' || filterMode === 'year') && (
            <div className="grid grid-cols-2 gap-1">
              {filterMode === 'month' && (
                <select value={filterMonth} onChange={(e) => { const m = parseInt(e.target.value); setFilterMonth(m); setFilterWeekIndex(getCurrentWeekIndex(filterYear, m)); }}
                  className="w-full px-1.5 py-1 border border-gray-200 dark:border-gray-700 rounded-none text-xs bg-gray-50 dark:bg-gray-800 text-gray-800 dark:text-white font-semibold focus:outline-none">
                  {['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'].map((m,i)=>(
                    <option key={i} value={i}>{m}</option>
                  ))}
                </select>
              )}
              <select value={filterYear} onChange={(e) => { const y = parseInt(e.target.value); setFilterYear(y); setFilterWeekIndex(getCurrentWeekIndex(y, filterMonth)); }}
                className="w-full px-1.5 py-1 border border-gray-200 dark:border-gray-700 rounded-none text-xs bg-gray-50 dark:bg-gray-800 text-gray-800 dark:text-white font-semibold focus:outline-none font-mono">
                {[2024, 2025, 2026, 2027, 2028].map(y=>(
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </div>
          )}

          {/* Row 3: Kategori + Penerima dalam 2 kolom */}
          <div className="grid grid-cols-2 gap-1.5">
            {/* Dropdown Kategori */}
            <div>
              <label className="block text-[9px] font-bold text-gray-500 uppercase tracking-wider mb-0.5 flex items-center gap-1">
                <Filter className="w-2.5 h-2.5 text-green-600" /> Kategori
              </label>
              <select
                value={selectedCategoryFilter}
                onChange={(e) => setSelectedCategoryFilter(e.target.value)}
                className="w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded-none text-xs bg-gray-50 dark:bg-gray-800 text-gray-800 dark:text-white font-semibold focus:outline-none focus:border-green-500"
              >
                <option value="all">🍽️ Semua ({categoryCounts.all})</option>
                <option value="makanan">🍜 Makanan ({categoryCounts.makanan})</option>
                <option value="minuman">🥤 Minuman ({categoryCounts.minuman})</option>
                <option value="camilan">🥟 Camilan ({categoryCounts.camilan})</option>
                {categoryCounts.custom > 0 && (
                  <option value="custom">⚡ Titip Beli ({categoryCounts.custom})</option>
                )}
              </select>
            </div>

            {/* Dropdown Penerima */}
            <div>
              <label className="block text-[9px] font-bold text-gray-500 uppercase tracking-wider mb-0.5 flex items-center gap-1">
                <User className="w-2.5 h-2.5 text-green-600" /> Penerima
              </label>
              <select
                value={recipientFilter}
                onChange={(e) => setRecipientFilter(e.target.value)}
                className="w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded-none text-xs bg-gray-50 dark:bg-gray-800 text-gray-800 dark:text-white font-semibold focus:outline-none focus:border-green-500"
              >
                <option value="all">👥 Semua ({recipientCounts.all})</option>
                <option value="guru">🎓 Guru / Staff ({recipientCounts.guru})</option>
                <option value="santri">👦 Santri & Wali ({recipientCounts.santri})</option>
              </select>
            </div>
          </div>

          {/* Row 4: Search Bar */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari santri, kamar, toko, makanan, varian..."
              className="w-full pl-7 pr-7 py-1 bg-gray-50 dark:bg-gray-800 dark:border-gray-700 border border-gray-200 rounded-none text-xs text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:border-green-500 font-medium"
            />
            {searchQuery && (
              <button onClick={() => setSearchQuery('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 p-0.5">
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* VIEW MODE TOGGLE & STATUS TABS & FINANCIAL SUMMARY */}
        <div className="space-y-1.5">
          {/* Dual Mode Switcher (Daftar Pesanan vs Rekap Per Toko) */}
          <div className="grid grid-cols-2 gap-1 bg-gray-200 dark:bg-gray-800 p-0.5 rounded-none border border-gray-300 dark:border-gray-700">
            <button
              onClick={() => setViewMode('list')}
              className={`py-1.5 px-2 text-xs font-bold transition-all rounded-none flex items-center justify-center gap-1.5 ${
                viewMode === 'list' 
                  ? 'bg-white dark:bg-gray-900 text-green-700 dark:text-green-400 border border-gray-300 dark:border-gray-700 shadow-xs' 
                  : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>Daftar Pesanan ({groupedCourierOrders.length !== filteredOrders.length ? `${groupedCourierOrders.length} Wadah` : filteredOrders.length})</span>
            </button>
            <button
              onClick={() => setViewMode('canteen')}
              className={`py-1.5 px-2 text-xs font-bold transition-all rounded-none flex items-center justify-center gap-1.5 ${
                viewMode === 'canteen' 
                  ? 'bg-white dark:bg-gray-900 text-green-700 dark:text-green-400 border border-gray-300 dark:border-gray-700 shadow-xs' 
                  : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              <Store className="w-3.5 h-3.5" />
              <span>Rekap Per Toko ({groupedByCanteen.length})</span>
            </button>
          </div>

          {/* Recipient indicator (sudah pindah ke filter card atas) */}
          {recipientCounts.guru > 0 && recipientFilter !== 'guru' && (
            <div className="flex items-center gap-1 px-2 py-0.5 bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800 text-[10px] font-bold text-purple-700 dark:text-purple-300">
              <span>⚡</span>
              <span>Ada {recipientCounts.guru} pesanan guru prioritas meja</span>
            </div>
          )}

          {/* Status Filter + Summary Row */}
          <div className="grid grid-cols-2 gap-1.5 items-end">
            {/* Dropdown Status */}
            <div>
              <label className="block text-[9px] font-bold text-gray-500 uppercase tracking-wider mb-0.5 flex items-center gap-1">
                <Clock className="w-2.5 h-2.5 text-green-600" /> Status
              </label>
              <select
                value={statusTab}
                onChange={(e) => setStatusTab(e.target.value)}
                className="w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded-none text-xs bg-gray-50 dark:bg-gray-800 text-gray-800 dark:text-white font-semibold focus:outline-none focus:border-green-500"
              >
                <option value="all">📋 Semua ({tabCounts.all})</option>
                <option value="my_tasks">🙋 Tugas Saya ({tabCounts.my_tasks})</option>
                <option value="pending">⏳ Menunggu ({tabCounts.pending})</option>
                <option value="processing">🚴 Sedang Diantar ({tabCounts.processing})</option>
                {tabCounts.pindahan > 0 && (
                  <option value="pindahan">📅 Pindahan ({tabCounts.pindahan})</option>
                )}
                {tabCounts.custom > 0 && (
                  <option value="custom">✨ Pesanan Khusus ({tabCounts.custom})</option>
                )}
                <option value="completed">✅ Selesai ({tabCounts.completed})</option>
              </select>
            </div>

            {/* Tombol Cetak Kurir & Cetak All (Semua Toko) */}
            <div className="flex items-center gap-1">
              <button
                onClick={handlePrintBatchReceipt}
                className="flex-1 py-1 px-1 bg-gray-900 hover:bg-black text-white dark:bg-gray-800 dark:hover:bg-gray-700 rounded-none text-[11px] font-bold transition-all flex items-center justify-center gap-1 shadow-xs border border-gray-700 h-[26px] cursor-pointer"
                title={`Cetak Rekap Pesanan Toko Kurir (${printableOrdersCount} Pesanan)`}
              >
                <Printer className="w-3 h-3 text-green-400 shrink-0" />
                <span className="truncate">Cetak ({printableOrdersCount})</span>
              </button>

              <button
                onClick={handlePrintAllStoresReceipt}
                disabled={isFetchingAllStores}
                className="flex-1 py-1 px-1 bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-800 dark:hover:bg-emerald-700 rounded-none text-[11px] font-bold transition-all flex items-center justify-center gap-1 shadow-xs border border-emerald-600 h-[26px] cursor-pointer disabled:opacity-50"
                title="Cetak Seluruh Pesanan Semua Toko Per Santri (Seperti Admin)"
              >
                {isFetchingAllStores ? (
                  <div className="animate-spin rounded-full h-3 w-3 border-2 border-white border-t-transparent"></div>
                ) : (
                  <>
                    <Printer className="w-3 h-3 text-amber-300 shrink-0" />
                    <span className="truncate">Cetak All</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Financial Summary Row (Responsive High-Density ala Gojek Driver) */}
          <div className="grid grid-cols-3 gap-1 sm:gap-1.5">
            <div className="px-1.5 py-1 sm:px-2 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-none text-center flex flex-col justify-center shadow-2xs">
              <span className="text-[9px] sm:text-[10px] text-gray-500 dark:text-gray-400 font-bold uppercase tracking-wider leading-none mb-0.5">
                Modal Toko
              </span>
              <span className="font-black font-mono text-[11px] sm:text-xs md:text-sm text-gray-900 dark:text-white leading-tight whitespace-nowrap">
                Rp {formatRupiah(filteredSummary.totalProducts)}
              </span>
              {filteredSummary.hasPindahan && (
                <span className="text-[8px] text-gray-500 dark:text-gray-400 font-mono block leading-none mt-0.5">
                  Reg: {formatRupiah(filteredSummary.todayProducts)} • Pind: {formatRupiah(filteredSummary.pindahanProducts)}
                </span>
              )}
              {(filteredSummary.excludedCancelledCount > 0 || filteredSummary.excludedPendingCount > 0) && (
                <span className="text-[8px] text-amber-600 dark:text-amber-400 font-mono block leading-none mt-0.5">
                  Kecuali:{filteredSummary.excludedCancelledCount > 0 ? ` ${filteredSummary.excludedCancelledCount} batal` : ''}{filteredSummary.excludedPendingCount > 0 ? ` ${filteredSummary.excludedPendingCount} pending` : ''}
                </span>
              )}
            </div>
            <div className="px-1.5 py-1 sm:px-2 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 rounded-none text-center flex flex-col justify-center shadow-2xs">
              <span className="text-[9px] sm:text-[10px] text-emerald-700 dark:text-emerald-300 font-bold uppercase tracking-wider leading-none mb-0.5">
                Ongkir Kurir
              </span>
              <span className="font-black font-mono text-[11px] sm:text-xs md:text-sm text-emerald-700 dark:text-emerald-300 leading-tight whitespace-nowrap">
                Rp {formatRupiah(filteredSummary.totalDeliveryFee)}
              </span>
              {filteredSummary.hasPindahan && (
                <span className="text-[8px] text-emerald-600 dark:text-emerald-400 font-mono block leading-none mt-0.5">
                  Reg: {formatRupiah(filteredSummary.todayDeliveryFee)} • Pind: {formatRupiah(filteredSummary.pindahanDeliveryFee)}
                </span>
              )}
            </div>
            <div className="px-1.5 py-1 sm:px-2 bg-green-100 dark:bg-green-950/60 border border-green-400 dark:border-green-800 rounded-none text-center flex flex-col justify-center shadow-2xs">
              <span className="text-[9px] sm:text-[10px] text-green-800 dark:text-green-300 font-bold uppercase tracking-wider leading-none mb-0.5">
                Total Uang
              </span>
              <span className="font-black font-mono text-[11px] sm:text-xs md:text-sm text-green-800 dark:text-green-400 leading-tight whitespace-nowrap">
                Rp {formatRupiah(filteredSummary.grandTotal)}
              </span>
            </div>
          </div>

          {/* Banner Ramping Pesanan Pindahan (Jika Ada) */}
          {filteredSummary.hasPindahan && (
            <div className="flex items-center justify-between px-2 py-1 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700/80 text-[10px] font-bold text-amber-900 dark:text-amber-200">
              <span className="flex items-center gap-1 truncate">
                <span>📅</span>
                <span className="truncate">Ada {filteredSummary.pindahanOrdersCount} pesanan pindahan tgl lain (Modal: Rp {formatRupiah(filteredSummary.pindahanProducts)})</span>
              </span>
              <button
                type="button"
                onClick={() => setStatusTab(statusTab === 'pindahan' ? 'all' : 'pindahan')}
                className="px-1.5 py-0.2 bg-amber-200 dark:bg-amber-900 text-amber-950 dark:text-amber-100 border border-amber-400 dark:border-amber-700 text-[9px] font-black cursor-pointer uppercase shrink-0 hover:bg-amber-300 transition-colors"
              >
                {statusTab === 'pindahan' ? 'Semua' : 'Filter Pindahan'}
              </button>
            </div>
          )}

          {/* Banner Ramping Pesanan Khusus (Jika Ada, Terpisah seperti Pindahan) */}
          {filteredSummary.hasCustom && (
            <div className="flex items-center justify-between px-2 py-1 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-700/80 text-[10px] font-bold text-emerald-900 dark:text-emerald-200">
              <span className="flex items-center gap-1 truncate">
                <span>✨</span>
                <span className="truncate">Ada {filteredSummary.customOrdersCount} pesanan khusus / titip beli (Modal: Rp {formatRupiah(filteredSummary.customProducts)} • Ongkir: Rp {formatRupiah(filteredSummary.customDeliveryFee)})</span>
              </span>
              <button
                type="button"
                onClick={() => setStatusTab(statusTab === 'custom' ? 'all' : 'custom')}
                className="px-1.5 py-0.2 bg-emerald-200 dark:bg-emerald-900 text-emerald-950 dark:text-emerald-100 border border-emerald-400 dark:border-emerald-700 text-[9px] font-black cursor-pointer uppercase shrink-0 hover:bg-emerald-300 transition-colors"
              >
                {statusTab === 'custom' ? 'Semua' : 'Filter Khusus'}
              </button>
            </div>
          )}
        </div>


        {isLoading ? (
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 shadow-xs">
            <LoadingSpinner 
              text="Memuat Tugas Kurir..." 
              subtext="Mengambil antrean pesanan siap antar & riwayat pengiriman" 
              minHeight="min-h-[160px]"
            />
          </div>
        ) : (
          <>
            {/* ======================================================== */}
            {/* MODE 1: DAFTAR PESANAN LENGKAP (LIST MODE) */}
            {/* ======================================================== */}
            {viewMode === 'list' && (
          <div>
            {groupedCourierOrders.length === 0 ? (
              <div className="bg-white dark:bg-gray-900 rounded-none p-8 text-center border border-gray-200 dark:border-gray-700 shadow-xs">
                <Package className="w-12 h-12 text-gray-300 dark:text-gray-700 mx-auto mb-2" />
                <p className="text-gray-500 dark:text-gray-400 font-semibold text-sm">Tidak ada pesanan tugas untuk Anda.</p>
                <p className="text-xs text-gray-400 mt-1">
                  {orders.length === 0 
                    ? 'Jika Anda belum memiliki toko yang ditugaskan oleh Admin, hubungi Admin untuk penugasan toko.' 
                    : 'Coba ganti filter tab status atau ubah kata kunci pencarian.'}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-2.5">
                {groupedCourierOrders.map(group => {
                  if (group.isMultiStore) {
                    const primaryOrder = group.primaryOrder;
                    const isTeacherOrder = checkIsTeacherOrder(primaryOrder);
                    const isPriority = group.orders.some(o => o.is_priority) || isTeacherOrder;
                    const isAllCompleted = group.orders.every(o => o.status === 'completed');
                    const isAnyProcessing = group.orders.some(o => o.status === 'processing');
                    const isAllPending = group.orders.every(o => o.status === 'pending');
                    const isAllCancelled = group.orders.every(o => o.status === 'cancelled');

                    const isAllPaid = group.orders.every(o => o.payment_status === 'paid');
                    const isAnyWaiting = group.orders.some(o => o.payment_status === 'waiting_confirmation');

                    const santriName = primaryOrder.recipient_santri_name || primaryOrder.user?.santri_name || primaryOrder.user?.name || 'Santri';
                    const waliName = primaryOrder.user?.name || 'Wali';
                    let santriClass = primaryOrder.recipient_santri_class || primaryOrder.user?.santri_class || '';
                    let santriLevel = primaryOrder.recipient_santri_level || primaryOrder.user?.santri_level || '';
                    let santriRoom = primaryOrder.delivery_location || primaryOrder.recipient_santri_room || primaryOrder.user?.santri_room || '';

                    // Fallback match from santri.json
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
                        if (!santriClass || santriClass === tingkat) {
                          santriClass = fullClass || santriClass;
                        }
                        if ((!santriRoom || santriRoom === 'Kamar Santri') && match[10]) {
                          santriRoom = match[10];
                        }
                      }
                    }

                    const allPurchaseProofs = Array.from(new Set(group.orders.flatMap(o => Array.isArray(o.proof_of_purchase) ? o.proof_of_purchase : (o.proof_of_purchase ? [o.proof_of_purchase] : []))));
                    const allDeliveryProofs = Array.from(new Set(group.orders.flatMap(o => Array.isArray(o.proof_of_delivery) ? o.proof_of_delivery : (o.proof_of_delivery ? [o.proof_of_delivery] : []))));
                    const allPaymentProofs = Array.from(new Set(group.orders.flatMap(o => Array.isArray(o.proof_of_payment) ? o.proof_of_payment : (o.proof_of_payment ? [o.proof_of_payment] : []))));

                    const countableGroupOrders = group.orders.filter(o => isOrderCountableForFinance(o, statusTab));
                    const totalGroupModal = countableGroupOrders.reduce((sum, o) => sum + getOrderModalBelanja(o), 0);
                    const totalGroupDeliveryFee = countableGroupOrders.reduce((sum, o) => sum + (o.delivery_fee > 0 ? parseFloat(o.delivery_fee) : (o.voucher_id ? 3000 : 0)), 0);

                    const hasUnassigned = group.orders.some(o => !o.courier_id);

                    return (
                      <div 
                        key={group.groupKey} 
                        className={`bg-white dark:bg-gray-900 rounded-none border shadow-sm hover:shadow-md transition-all p-3 sm:p-3.5 flex flex-col justify-between gap-2.5 ${
                          isTeacherOrder
                            ? 'border-purple-600 dark:border-purple-500 ring-2 ring-purple-600/30 bg-purple-50/15 dark:bg-purple-950/15'
                            : isPriority
                            ? 'border-indigo-500 dark:border-indigo-400 ring-2 ring-indigo-500/30 bg-indigo-50/15 dark:bg-indigo-950/10'
                            : isAnyProcessing 
                            ? 'border-green-500 dark:border-green-600 ring-1 ring-green-500/30' 
                            : isAllPending 
                            ? 'border-amber-400 dark:border-amber-700 ring-1 ring-amber-500/30' 
                            : isAllCompleted
                            ? 'border-green-200 dark:border-green-900/50'
                            : 'border-green-300/80 dark:border-green-800'
                        }`}
                      >
                        {/* Priority Strip for Teacher Orders */}
                        {isTeacherOrder ? (
                          <div className="bg-gradient-to-r from-purple-800 via-indigo-900 to-purple-800 text-white px-2.5 py-1 rounded-none flex items-center justify-between text-[11px] font-black tracking-tight -mx-3 -mt-3 mb-1 shadow-xs border-b border-purple-700">
                            <span className="flex items-center gap-1.5">
                              <span>🎓</span>
                              <span>PESANAN GURU / STAFF</span>
                              <span className="bg-amber-400 text-purple-950 px-1 py-0.2 rounded-none text-[9px] font-black shadow-2xs">
                                ⚡ PRIORITAS MEJA
                              </span>
                            </span>
                            <span className="bg-white/20 text-white px-1.5 py-0.2 rounded-none uppercase text-[10px] font-mono font-bold">
                              UNIT {primaryOrder.user?.teacher_unit || 'YAYASAN'}
                            </span>
                          </div>
                        ) : isPriority ? (
                          <div className="bg-gradient-to-r from-indigo-700 via-purple-700 to-indigo-800 text-white px-2.5 py-1 rounded-none flex items-center justify-between text-[11px] font-black tracking-tight -mx-3 -mt-3 mb-1 shadow-xs">
                            <span className="flex items-center gap-1.5">
                              <span>⚡</span>
                              <span>PRIORITAS ANTAR LANGSUNG</span>
                            </span>
                          </div>
                        ) : null}

                        {/* 1. CARD HEADER: BUNDLE BADGE, CODE & STATUS */}
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-1.5 border-b border-gray-200 dark:border-gray-700/80 pb-1.5">
                            <div className="flex items-center gap-1 flex-wrap min-w-0">
                              <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded-none bg-emerald-100 text-emerald-900 dark:bg-emerald-950/80 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700 flex items-center gap-1">
                                <span>📦</span>
                                <span>PAKET GABUNGAN ({group.orders.length} TOKO)</span>
                              </span>
                              <span className="text-[11px] font-bold text-gray-800 dark:text-gray-200 font-mono">
                                {group.checkoutId ? `#${group.checkoutId}` : group.orders.map(o => `#${o.id}`).join(' ')}
                              </span>
                              {renderOrderDateTime(primaryOrder)}
                            </div>

                            {/* Status Badges */}
                            <div className="flex items-center gap-1 shrink-0">
                              {isOrderPindahan(primaryOrder) && (
                                <span className="px-1.5 py-0.5 bg-amber-100 dark:bg-amber-950/80 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700 text-[10px] font-bold rounded-none flex items-center gap-0.5 shadow-2xs shrink-0">
                                  <Calendar className="w-2.5 h-2.5 text-amber-600 dark:text-amber-400" />
                                  <span>Pindahan ({getOrderOrigDate(primaryOrder) || 'Tgl Lain'})</span>
                                </span>
                              )}
                              {isAllPending && (
                                <span className="px-1.5 py-0.5 bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800 text-[10px] font-bold rounded-none flex items-center gap-0.5">
                                  <Clock className="w-2.5 h-2.5" /> Menunggu
                                </span>
                              )}
                              {isAnyProcessing && !isAllCompleted && (
                                <span className="px-1.5 py-0.5 bg-green-50 dark:bg-green-950/60 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-800 text-[10px] font-bold rounded-none flex items-center gap-0.5">
                                  <Truck className="w-2.5 h-2.5" /> Diantar
                                </span>
                              )}
                              {isAllCompleted && (
                                <span className="px-1.5 py-0.5 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[10px] font-bold rounded-none flex items-center gap-0.5">
                                  <CheckCircle className="w-2.5 h-2.5" /> Selesai
                                </span>
                              )}
                              {isAllCancelled && (
                                <span className="px-1.5 py-0.5 bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800 text-[10px] font-bold rounded-none">
                                  Batal
                                </span>
                              )}

                              <span className={`px-1.5 py-0.5 text-[10px] font-bold rounded-none ${
                                isAllPaid
                                  ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300'
                                  : isAnyWaiting
                                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 ring-1 ring-amber-300'
                                    : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400'
                              }`}>
                                {isAllPaid ? 'Lunas' : isAnyWaiting ? 'Verifikasi' : 'COD'}
                              </span>
                            </div>
                          </div>

                          {/* 2. SANTRI / TEACHER & ROOM INFO */}
                          {isTeacherOrder ? (
                            <div className="text-xs space-y-1 bg-purple-50/60 dark:bg-purple-950/40 p-2 border border-purple-200 dark:border-purple-800 rounded-none">
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="font-extrabold text-purple-950 dark:text-purple-100 truncate flex items-center gap-1 text-xs">
                                  <span className="text-sm">🎓</span>
                                  <span className="truncate">{primaryOrder.user?.name || 'Guru / Staff'}</span>
                                </span>
                                <span className="text-[11px] font-black text-purple-950 dark:text-purple-100 bg-purple-200 dark:bg-purple-900 px-2 py-0.5 rounded-none border border-purple-300 dark:border-purple-700 shrink-0 flex items-center gap-1 shadow-2xs">
                                  <span>📍</span>
                                  <span className="font-mono">{santriRoom || `Ruang Guru ${primaryOrder.user?.teacher_unit || ''}`}</span>
                                </span>
                              </div>

                              <div className="flex items-center gap-1.5 flex-wrap text-[11px] pt-0.5">
                                <span className="font-mono text-purple-900 dark:text-purple-200 font-bold bg-white dark:bg-purple-900/60 px-1.5 py-0.2 border border-purple-300 dark:border-purple-700">
                                  NIY: {primaryOrder.user?.niy || '-'}
                                </span>
                                <span className="inline-flex items-center px-1.5 py-0.2 rounded-none bg-purple-100 dark:bg-purple-900/60 text-purple-800 dark:text-purple-200 border border-purple-300 dark:border-purple-700 text-[10px] font-bold">
                                  Unit {primaryOrder.user?.teacher_unit || 'Yayasan'}
                                </span>
                                {primaryOrder.user?.phone && (
                                  <a
                                    href={`https://wa.me/${primaryOrder.user.phone.replace(/^0/, '62')}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="font-mono text-green-700 dark:text-green-400 font-bold hover:underline flex items-center gap-1 bg-green-50 dark:bg-green-950/40 px-1.5 py-0.2 border border-green-200 dark:border-green-800 text-[10px]"
                                    title="Chat WhatsApp Guru"
                                  >
                                    <MessageCircle className="w-3 h-3 text-green-600" />
                                    <span>+{primaryOrder.user.phone}</span>
                                  </a>
                                )}
                              </div>
                            </div>
                          ) : (
                            <div className="text-xs space-y-1">
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="font-bold text-gray-900 dark:text-white truncate flex items-center gap-1">
                                  <User className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                                  <span className="truncate">{santriName}</span>
                                </span>
                                <span className="text-xs sm:text-sm font-extrabold text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50 px-2 py-0.5 rounded-none border border-rose-200 dark:border-rose-800 shrink-0 flex items-center gap-1 shadow-2xs">
                                  <span>📍</span>
                                  <span className="font-black">{santriRoom || 'Kamar Santri'}</span>
                                </span>
                              </div>

                              <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-gray-500 dark:text-gray-400 pt-0.5">
                                <span className="truncate">Wali: {waliName}</span>
                                {(santriLevel || santriClass) && (
                                  <span className="inline-flex items-center px-1.5 py-0.2 rounded-none bg-green-50 dark:bg-green-950/60 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-800 text-[10px] font-bold">
                                    🎓 {santriLevel ? `${santriLevel} ` : ''}{santriClass ? `Kelas ${santriClass}` : ''}
                                  </span>
                                )}
                              </div>
                              {primaryOrder?.user?.santri_dietary_notes && (
                                <div className="mt-1 px-2 py-1 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-[10.5px] font-bold text-amber-900 dark:text-amber-200 flex items-start gap-1">
                                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                                  <span>Pantangan: {primaryOrder.user.santri_dietary_notes}</span>
                                </div>
                              )}
                            </div>
                          )}

                          {/* 3. BREAKDOWN PER TOKO DALAM WADAH PENGANTARAN */}
                          <div className="space-y-1.5 pt-1">
                            {group.orders.map(order => (
                              <div key={order.id} className="bg-gray-50/70 dark:bg-gray-800/40 rounded-none p-2 space-y-1 text-xs border border-gray-200 dark:border-gray-700/80">
                                {/* Header Toko Kecil */}
                                <div className="flex items-center justify-between gap-1 text-[11px] pb-1 border-b border-gray-200 dark:border-gray-700">
                                  <div className="flex items-center gap-1 truncate">
                                    <span className="font-extrabold text-gray-900 dark:text-gray-100 truncate">
                                      🏪 {order.canteen?.name || 'Toko'}
                                    </span>
                                    {order.canteen?.category && (
                                      <span className="text-[8.5px] font-black uppercase px-1 py-0.1 bg-emerald-100 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700">
                                        {order.canteen.category === 'kota' ? 'Kota' : 'Kauman'}
                                      </span>
                                    )}
                                    {isOrderPindahan(order) && (
                                      <span className="text-[8.5px] font-black uppercase px-1 py-0.1 bg-amber-100 dark:bg-amber-950/80 text-amber-900 dark:text-amber-300 border border-amber-300 dark:border-amber-700">
                                        📅 Pindahan ({getOrderOrigDate(order) || 'Tgl Lain'})
                                      </span>
                                    )}
                                  </div>
                                  <span className="font-mono text-[10px] text-gray-500 dark:text-gray-400 font-bold">
                                    #ORD-{order.id}
                                  </span>
                                </div>

                                {isCustomOrderItem(order) && (parseFloat(order.total_price || 0) === 0 || order.payment_status !== 'paid') && (
                                  <div className={`px-2 py-0.5 text-[9.5px] font-black uppercase border flex items-center justify-between ${
                                    parseFloat(order.total_price || 0) === 0
                                      ? 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border-red-300 dark:border-red-700'
                                      : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700'
                                  }`}>
                                    <span>
                                      {parseFloat(order.total_price || 0) === 0 ? '⏳ PESANAN KHUSUS: BELUM SET HARGA (UNPAID)' : '⚠️ PESANAN KHUSUS: MENUNGGU BAYAR'}
                                    </span>
                                  </div>
                                )}

                                {/* Items per toko */}
                                {order.order_notes && (
                                  <div className="text-[11px] font-bold text-emerald-950 dark:text-emerald-100 bg-emerald-100/90 dark:bg-emerald-950/80 px-2 py-1 border border-emerald-400 dark:border-emerald-700 mb-1 rounded-none flex items-start gap-1">
                                    <span className="shrink-0 text-emerald-700 dark:text-emerald-400">💌</span>
                                    <span className="break-words"><strong>Pesan Wali untuk Santri:</strong> "{order.order_notes}"</span>
                                  </div>
                                )}
                                {order.custom_notes && order.custom_notes.trim() !== order.order_notes?.trim() && (
                                  <div className="text-[11px] font-bold text-amber-950 dark:text-amber-100 bg-amber-100/90 dark:bg-amber-950/80 px-2 py-1 border border-amber-300 dark:border-amber-700 mb-1 rounded-none flex items-start gap-1">
                                    <span className="shrink-0 text-amber-700 dark:text-amber-400">📌</span>
                                    <span className="break-words"><strong>Catatan Kurir:</strong> {order.custom_notes}</span>
                                  </div>
                                )}
                                {order.price_history?.found && (
                                  <div className="text-[10.5px] text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 px-2 py-1 border border-amber-300 dark:border-amber-800 flex items-start gap-1.5 mb-1 rounded-none shadow-2xs">
                                    <span className="shrink-0 text-amber-600 dark:text-amber-400 font-bold">💡</span>
                                    <span className="break-words">
                                      <strong>Catatan sistem:</strong> {order.price_history.system_note || `Barang ini terakhir dibeli seharga ${order.price_history.formatted_price} pada ${order.price_history.formatted_date}.`}
                                    </span>
                                  </div>
                                )}
                                {order.admin_notes && (
                                  <div className="text-[10.5px] font-semibold text-blue-900 dark:text-blue-200 bg-blue-50 dark:bg-blue-950/40 px-1.5 py-0.5 border border-blue-200 dark:border-blue-800 mb-1 rounded-none">
                                    📌 <strong>Catatan Admin/User:</strong> {order.admin_notes}
                                  </div>
                                )}
                                {order.items && order.items.length > 0 ? (
                                  order.items.map(item => (
                                    <div key={item.id} className="flex justify-between items-center text-[11px]">
                                      <span className="text-gray-800 dark:text-gray-200 truncate pr-2 flex items-center gap-1">
                                        <strong className="text-gray-900 dark:text-white font-bold">{item.quantity}x</strong> {item.product?.name || 'Produk'}
                                        {item.notes && (
                                          <span className="text-amber-900 dark:text-amber-200 bg-amber-100/90 dark:bg-amber-950/70 px-1 py-0.2 border border-amber-300 dark:border-amber-700 font-bold italic text-[9.5px] rounded-none shrink-0">
                                            📝 {cleanItemNotes(item.notes)}
                                          </span>
                                        )}
                                      </span>
                                      <span className="font-bold text-gray-900 dark:text-white shrink-0 font-mono text-[10px]">
                                        Rp {formatRupiah(getItemModalTotalHpp(item))}
                                      </span>
                                    </div>
                                  ))
                                ) : (
                                  <div className="text-[11px] text-amber-800 dark:text-amber-300">
                                    • 1x {order.custom_notes || 'Pesanan Khusus / Titip Beli'}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>

                          {/* 4. PROOF CHIPS (AGGREGATED ACROSS STORES) */}
                          {(allPurchaseProofs.length > 0 || allDeliveryProofs.length > 0 || allPaymentProofs.length > 0) && (
                            <div className="flex gap-1 flex-wrap pt-0.5">
                              {allPurchaseProofs.length > 0 && (
                                <button
                                  onClick={() => setSelectedProofs(allPurchaseProofs.map(p => getStorageUrl(p)))}
                                  className="px-1.5 py-0.5 bg-purple-50 hover:bg-purple-100 text-purple-700 dark:bg-purple-950/40 dark:text-purple-300 rounded-none text-[10px] font-semibold flex items-center gap-1 transition-colors border border-purple-200 dark:border-purple-800"
                                >
                                  📄 Struk ({allPurchaseProofs.length})
                                </button>
                              )}

                              {allDeliveryProofs.length > 0 && (
                                <button
                                  onClick={() => setSelectedProofs(allDeliveryProofs.map(p => getStorageUrl(p)))}
                                  className="px-1.5 py-0.5 bg-blue-50 hover:bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 rounded-none text-[10px] font-semibold flex items-center gap-1 transition-colors border border-blue-200 dark:border-blue-800"
                                >
                                  📷 Antar ({allDeliveryProofs.length})
                                </button>
                              )}

                              {allPaymentProofs.length > 0 && (
                                <button
                                  onClick={() => setSelectedProofs(allPaymentProofs.map(p => getStorageUrl(p)))}
                                  className="px-1.5 py-0.5 bg-gray-100 hover:bg-gray-200 text-gray-700 dark:bg-gray-800 dark:text-gray-300 rounded-none text-[10px] font-semibold flex items-center gap-1 transition-colors border border-gray-200 dark:border-gray-700"
                                >
                                  💳 Transfer
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {/* 5. FOOTER: TOTAL MODAL BELANJA & COURIER ACTIONS */}
                        <div className="pt-1.5 border-t border-gray-200 dark:border-gray-700/80 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <span className="text-sm font-black text-green-700 dark:text-green-400 block leading-tight">
                                Rp {formatRupiah(totalGroupModal)}
                              </span>
                              <span className="text-[10px] text-gray-400 font-medium truncate block">
                                Modal {group.orders.length} Toko • Ongkir: Rp {formatRupiah(totalGroupDeliveryFee)}
                              </span>
                            </div>

                            {/* Mini Actions: Print Bundle Receipt */}
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                onClick={() => handlePrintBundleReceipt(group)}
                                className="p-1 bg-amber-50 hover:bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300 border border-amber-200 dark:border-amber-800 rounded-none text-xs font-bold transition-colors"
                                title="Cetak Struk Gabungan Wadah Ini (Hanya Toko Anda)"
                              >
                                <Printer className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                              </button>
                            </div>
                          </div>

                          {/* Tombol Oper Kurir khusus Pesanan Khusus (semua status selain completed) */}
                          {group.orders.some(o => canTransferCustomOrder(o)) && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {group.orders.filter(o => canTransferCustomOrder(o)).map((customOrd) => (
                                <button
                                  key={`transfer-bundle-${customOrd.id}`}
                                  type="button"
                                  onClick={() => setTransferOrder(customOrd)}
                                  className="flex-1 min-w-[140px] py-1.5 px-2.5 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-900/50 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 font-bold rounded-none text-[11px] transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                                >
                                  <ArrowRightLeft className="w-3.5 h-3.5 shrink-0" />
                                  <span>
                                    {customOrd.courier_id ? `Oper Kurir #${customOrd.id}` : `Ambil / Pilih Kurir #${customOrd.id}`}
                                  </span>
                                  {Number(customOrd.courier_transfers_count) > 0 && (
                                    <span className="px-1 bg-amber-200 dark:bg-amber-900 text-amber-900 dark:text-amber-200 font-mono text-[9.5px]">
                                      {customOrd.courier_transfers_count}x
                                    </span>
                                  )}
                                </button>
                              ))}
                            </div>
                          )}

                          {/* Courier Operational Action Buttons */}
                          {!isAllCompleted && !isAllCancelled && (
                            <div className="space-y-1 pt-0.5">
                              {hasUnassigned ? (
                                <button
                                  onClick={() => takeOrderMutation.mutate(group.orders.map(o => o.id))}
                                  disabled={takeOrderMutation.isPending}
                                  className="w-full py-1.5 px-3 bg-green-600 hover:bg-green-700 text-white font-bold rounded-none text-xs transition-colors flex items-center justify-center gap-1 shadow-xs disabled:opacity-50"
                                >
                                  {takeOrderMutation.isPending ? (
                                    <div className="animate-spin rounded-full h-3.5 w-3.5 border-2 border-white border-t-transparent"></div>
                                  ) : (
                                    <>
                                      <Truck className="w-3.5 h-3.5" />
                                      Ambil & Antar Seluruh Pesanan ({group.orders.length} Toko)
                                    </>
                                  )}
                                </button>
                              ) : (
                                <>
                                  <div className="grid grid-cols-2 gap-1">
                                    <button 
                                      onClick={() => {
                                        setSelectedOrder(primaryOrder);
                                        setSelectedOrderGroup(group.orders);
                                        setUploadType('purchase');
                                        setPhotoFiles([]);
                                        setPhotoPreviews([]);
                                      }}
                                      className="py-1.5 px-2 bg-purple-600 hover:bg-purple-700 text-white font-bold rounded-none text-xs transition-colors flex items-center justify-center gap-1 shadow-2xs"
                                    >
                                      <Camera className="w-3 h-3" />
                                      + Struk Toko
                                    </button>

                                    <button 
                                      onClick={() => {
                                        setSelectedOrder(primaryOrder);
                                        setSelectedOrderGroup(group.orders);
                                        setUploadType('delivery');
                                        setPhotoFiles([]);
                                        setPhotoPreviews([]);
                                      }}
                                      className="py-1.5 px-2 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-none text-xs transition-colors flex items-center justify-center gap-1 shadow-2xs"
                                    >
                                      <Upload className="w-3 h-3" />
                                      + Bukti Antar
                                    </button>
                                  </div>

                                  <button 
                                    onClick={() => setConfirmCompleteOrder({
                                      ...primaryOrder,
                                      isBundle: true,
                                      orderIds: group.orders.map(o => o.id),
                                      bundleOrders: group.orders
                                    })}
                                    disabled={markCompleteMutation.isPending}
                                    className="w-full py-1.5 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-none text-xs transition-colors flex items-center justify-center gap-1 shadow-xs disabled:opacity-50"
                                  >
                                    {markCompleteMutation.isPending ? (
                                      <div className="animate-spin rounded-full h-3.5 w-3.5 border-2 border-white border-t-transparent"></div>
                                    ) : (
                                      <>
                                        <CheckCircle className="w-3.5 h-3.5" /> 
                                        Selesaikan Paket ({group.orders.length} Toko)
                                      </>
                                    )}
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  }

                  // Single Order Mode
                  const order = group.primaryOrder;
                  const isProcessing = order.status === 'processing';
                  const isPending = order.status === 'pending';
                  const isCompleted = order.status === 'completed';
                  const isCancelled = order.status === 'cancelled';
                  const isMyTask = order.courier_id === currentUser?.id;
                  const isTeacherOrder = checkIsTeacherOrder(order);
                  const isPriority = order.is_priority || isTeacherOrder;
                  const santriName = order.recipient_santri_name || order.user?.santri_name || order.user?.name || 'Santri';
                  const waliName = order.user?.name || 'Wali';
                  let santriClass = order.recipient_santri_class || order.user?.santri_class || '';
                  let santriLevel = order.recipient_santri_level || order.user?.santri_level || '';
                  let santriRoom = order.delivery_location || order.recipient_santri_room || order.user?.santri_room || '';

                  // Fallback match from santri.json if class/level missing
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
                      if (!santriClass || santriClass === tingkat) {
                        santriClass = fullClass || santriClass;
                      }
                      if ((!santriRoom || santriRoom === 'Kamar Santri') && match[10]) {
                        santriRoom = match[10];
                      }
                    }
                  }

                  return (
                    <div 
                      key={order.id} 
                      className={`bg-white dark:bg-gray-900 rounded-none border shadow-sm hover:shadow-md transition-all p-3 sm:p-3.5 flex flex-col justify-between gap-2 ${
                        isTeacherOrder
                          ? 'border-purple-600 dark:border-purple-500 ring-2 ring-purple-600/30 bg-purple-50/15 dark:bg-purple-950/15'
                          : isPriority
                          ? 'border-indigo-500 dark:border-indigo-400 ring-2 ring-indigo-500/30 bg-indigo-50/15 dark:bg-indigo-950/10'
                          : isProcessing 
                          ? 'border-green-400 dark:border-green-600 ring-1 ring-green-500/20' 
                          : isPending 
                          ? 'border-amber-300 dark:border-amber-700 ring-1 ring-amber-500/20' 
                          : isCompleted
                          ? 'border-green-200 dark:border-green-900/50'
                          : 'border-green-300/80 dark:border-green-800'
                      }`}
                    >
                      {/* Priority Strip for Teacher Orders */}
                      {isTeacherOrder ? (
                        <div className="bg-gradient-to-r from-purple-800 via-indigo-900 to-purple-800 text-white px-2.5 py-1 rounded-none flex items-center justify-between text-[11px] font-black tracking-tight -mx-3 -mt-3 mb-1 shadow-xs border-b border-purple-700">
                          <span className="flex items-center gap-1.5">
                            <span>🎓</span>
                            <span>PESANAN GURU / STAFF</span>
                            <span className="bg-amber-400 text-purple-950 px-1 py-0.2 rounded-none text-[9px] font-black shadow-2xs">
                              ⚡ PRIORITAS MEJA
                            </span>
                          </span>
                          <span className="bg-white/20 text-white px-1.5 py-0.2 rounded-none uppercase text-[10px] font-mono font-bold">
                            UNIT {order.user?.teacher_unit || 'YAYASAN'}
                          </span>
                        </div>
                      ) : isPriority ? (
                        <div className="bg-gradient-to-r from-indigo-700 via-purple-700 to-indigo-800 text-white px-2.5 py-1 rounded-none flex items-center justify-between text-[11px] font-black tracking-tight -mx-3 -mt-3 mb-1 shadow-xs">
                          <span className="flex items-center gap-1.5">
                            <span>⚡</span>
                            <span>PRIORITAS ANTAR LANGSUNG</span>
                          </span>
                        </div>
                      ) : null}

                      {/* 1. CARD HEADER: TOKO, ID, TIME & STATUS BADGES */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-1.5 border-b border-gray-200 dark:border-gray-700/80 pb-1.5">
                          <div className="flex items-center gap-1 flex-wrap min-w-0">
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-none bg-blue-50 text-blue-800 dark:bg-blue-950/50 dark:text-blue-300 border border-blue-200 dark:border-blue-800 truncate max-w-[120px]">
                              🏪 {order.canteen?.name || 'Kantin'}
                            </span>
                            {order.canteen?.category && (
                              <span className={`text-[9px] font-black px-1.5 py-0.5 uppercase rounded-none border ${
                                order.canteen.category === 'kota'
                                    ? 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300 border-amber-300 dark:border-amber-700'
                                    : 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700'
                              }`}>
                                {order.canteen.category === 'kota' ? '🛵 Kota' : '📍 Kauman'}
                              </span>
                            )}
                            <span className="text-[11px] font-bold text-gray-800 dark:text-gray-200">
                              #{order.id}
                            </span>
                            {renderOrderDateTime(order)}
                          </div>

                          {/* Status Badges */}
                          <div className="flex items-center gap-1 shrink-0">
                            {isOrderPindahan(order) && (
                              <span className="px-1.5 py-0.5 bg-amber-100 dark:bg-amber-950/80 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700 text-[10px] font-bold rounded-none flex items-center gap-0.5 shadow-2xs shrink-0">
                                <Calendar className="w-2.5 h-2.5 text-amber-600 dark:text-amber-400" />
                                <span>Pindahan ({getOrderOrigDate(order) || 'Tgl Lain'})</span>
                              </span>
                            )}
                            {isPending && (
                              <span className="px-1.5 py-0.5 bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800 text-[10px] font-bold rounded-none flex items-center gap-0.5">
                                <Clock className="w-2.5 h-2.5" /> Menunggu
                              </span>
                            )}
                            {isProcessing && (
                              <span className="px-1.5 py-0.5 bg-green-50 dark:bg-green-950/60 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-800 text-[10px] font-bold rounded-none flex items-center gap-0.5">
                                <Truck className="w-2.5 h-2.5" /> Diantar
                              </span>
                            )}
                            {isCompleted && (
                              <span className="px-1.5 py-0.5 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[10px] font-bold rounded-none flex items-center gap-0.5">
                                <CheckCircle className="w-2.5 h-2.5" /> Selesai
                              </span>
                            )}
                            {isCancelled && (
                              <span className="px-1.5 py-0.5 bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800 text-[10px] font-bold rounded-none">
                                Batal
                              </span>
                            )}

                            <span className={`px-1.5 py-0.5 text-[10px] font-bold rounded-none ${
                              order.payment_status === 'paid'
                                ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300'
                                : order.payment_status === 'waiting_confirmation'
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 ring-1 ring-amber-300'
                                  : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400'
                            }`}>
                              {order.payment_status === 'paid' 
                                ? 'Lunas' 
                                : order.payment_status === 'waiting_confirmation' 
                                  ? 'Verifikasi' 
                                  : 'COD'}
                            </span>
                          </div>
                        </div>

                        {/* 2. SANTRI / TEACHER & ROOM INFO */}
                        {isTeacherOrder ? (
                          <div className="text-xs space-y-1 bg-purple-50/60 dark:bg-purple-950/40 p-2 border border-purple-200 dark:border-purple-800 rounded-none">
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="font-extrabold text-purple-950 dark:text-purple-100 truncate flex items-center gap-1 text-xs">
                                <span className="text-sm">🎓</span>
                                <span className="truncate">{order.user?.name || 'Guru / Staff'}</span>
                              </span>
                              <span className="text-[11px] font-black text-purple-950 dark:text-purple-100 bg-purple-200 dark:bg-purple-900 px-2 py-0.5 rounded-none border border-purple-300 dark:border-purple-700 shrink-0 flex items-center gap-1 shadow-2xs">
                                <span>📍</span>
                                <span className="font-mono">{santriRoom || `Ruang Guru ${order.user?.teacher_unit || ''}`}</span>
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5 flex-wrap text-[11px] pt-0.5">
                              <span className="font-mono text-purple-900 dark:text-purple-200 font-bold bg-white dark:bg-purple-900/60 px-1.5 py-0.2 border border-purple-300 dark:border-purple-700">
                                NIY: {order.user?.niy || '-'}
                              </span>
                              <span className="inline-flex items-center px-1.5 py-0.2 rounded-none bg-purple-100 dark:bg-purple-900/60 text-purple-800 dark:text-purple-200 border border-purple-300 dark:border-purple-700 text-[10px] font-bold">
                                Unit {order.user?.teacher_unit || 'Yayasan'}
                              </span>
                              {order.user?.phone && (
                                <a
                                  href={`https://wa.me/${order.user.phone.replace(/^0/, '62')}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="font-mono text-green-700 dark:text-green-400 font-bold hover:underline flex items-center gap-1 bg-green-50 dark:bg-green-950/40 px-1.5 py-0.2 border border-green-200 dark:border-green-800 text-[10px]"
                                  title="Chat WhatsApp Guru"
                                >
                                  <MessageCircle className="w-3 h-3 text-green-600" />
                                  <span>+{order.user.phone}</span>
                                </a>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="text-xs space-y-1">
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="font-bold text-gray-900 dark:text-white truncate flex items-center gap-1">
                                <User className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                                <span className="truncate">{santriName}</span>
                              </span>
                              <span className="text-xs sm:text-sm font-extrabold text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50 px-2 py-0.5 rounded-none border border-rose-200 dark:border-rose-800 shrink-0 flex items-center gap-1 shadow-2xs">
                                <span>📍</span>
                                <span className="font-black">{santriRoom || 'Kamar Santri'}</span>
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-gray-500 dark:text-gray-400 pt-0.5">
                              <span className="truncate">Wali: {waliName}</span>
                              {(santriLevel || santriClass) && (
                                <span className="inline-flex items-center px-1.5 py-0.2 rounded-none bg-green-50 dark:bg-green-950/60 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-800 text-[10px] font-bold">
                                  🎓 {santriLevel ? `${santriLevel} ` : ''}{santriClass ? `Kelas ${santriClass}` : ''}
                                </span>
                              )}
                            </div>
                          </div>
                        )}

                        {/* 3. COMPACT FOOD ITEMS BOX */}
                        <div className="bg-green-50/30 dark:bg-gray-800/50 rounded-lg p-2 space-y-0.5 text-xs border border-green-100/60 dark:border-gray-800">
                          {isCustomOrderItem(order) && (parseFloat(order.total_price || 0) === 0 || order.payment_status !== 'paid') && (
                            <div className={`px-2 py-0.5 mb-1 text-[9.5px] font-black uppercase border ${
                              parseFloat(order.total_price || 0) === 0
                                ? 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border-red-300 dark:border-red-700'
                                : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700'
                            }`}>
                              {parseFloat(order.total_price || 0) === 0 ? '⏳ PESANAN KHUSUS: BELUM SET HARGA (UNPAID)' : '⚠️ PESANAN KHUSUS: MENUNGGU BAYAR'}
                            </div>
                          )}
                          {order.order_notes && (
                            <div className="text-[11.5px] font-bold text-emerald-950 dark:text-emerald-100 bg-emerald-100/90 dark:bg-emerald-950/80 p-1.5 border border-emerald-400 dark:border-emerald-700 mb-1 rounded-none flex items-start gap-1">
                              <span className="shrink-0 text-emerald-700 dark:text-emerald-400">💌</span>
                              <span className="break-words"><strong>Pesan Wali untuk Santri:</strong> "{order.order_notes}"</span>
                            </div>
                          )}
                          {order.custom_notes && order.custom_notes.trim() !== order.order_notes?.trim() && (
                            <div className="text-[11.5px] font-bold text-amber-950 dark:text-amber-100 bg-amber-100/90 dark:bg-amber-950/80 p-1.5 border border-amber-300 dark:border-amber-700 mb-1 rounded-none flex items-start gap-1">
                              <span className="shrink-0 text-amber-700 dark:text-amber-400">📌</span>
                              <span className="break-words"><strong>Catatan Kurir:</strong> {order.custom_notes}</span>
                            </div>
                          )}
                                {order.price_history?.found && (
                                  <div className="text-[10.5px] text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 px-2 py-1 border border-amber-300 dark:border-amber-800 flex items-start gap-1.5 mb-1 rounded-none shadow-2xs">
                                    <span className="shrink-0 text-amber-600 dark:text-amber-400 font-bold">💡</span>
                                    <span className="break-words">
                                      <strong>Catatan sistem:</strong> {order.price_history.system_note || `Barang ini terakhir dibeli seharga ${order.price_history.formatted_price} pada ${order.price_history.formatted_date}.`}
                                    </span>
                                  </div>
                                )}
                          {order.admin_notes && (
                            <div className="text-[10.5px] font-semibold text-blue-900 dark:text-blue-200 bg-blue-50 dark:bg-blue-950/40 p-1.5 border border-blue-200 dark:border-blue-800 rounded-none mb-1">
                              📌 <strong>Catatan Admin/User:</strong> {order.admin_notes}
                            </div>
                          )}
                          {order.items && order.items.length > 0 ? (
                            order.items.map(item => (
                              <div key={item.id} className="flex justify-between items-center text-[11px]">
                                <span className="text-gray-800 dark:text-gray-200 truncate pr-2 flex items-center gap-1">
                                  {item.product?.category && (
                                    <span className={`text-[8.5px] font-extrabold px-1 py-0.2 rounded-none uppercase shrink-0 border ${
                                      item.product.category.toLowerCase().includes('minum')
                                        ? 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 border-sky-300 dark:border-sky-800'
                                        : item.product.category.toLowerCase().includes('snack') || item.product.category.toLowerCase().includes('camilan')
                                        ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border-rose-300 dark:border-rose-800'
                                        : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                                    }`}>
                                      {item.product.category}
                                    </span>
                                  )}
                                  <span className="truncate">
                                    <strong className="text-gray-900 dark:text-white font-bold">{item.quantity}x</strong> {item.product?.name || 'Produk'}
                                    {item.notes && (
                                      <span className="text-amber-900 dark:text-amber-200 bg-amber-100/90 dark:bg-amber-950/70 px-1 py-0.2 border border-amber-300 dark:border-amber-700 font-bold italic text-[9.5px] rounded-none shrink-0">
                                        📝 {cleanItemNotes(item.notes)}
                                      </span>
                                    )}
                                  </span>
                                </span>
                                <span className="font-bold text-gray-900 dark:text-white shrink-0">
                                  Rp {formatRupiah(getItemModalTotalHpp(item))}
                                </span>
                              </div>
                            ))
                          ) : (
                            <div className="space-y-1.5 pt-0.5">
                              <div className="flex justify-between items-center text-[11px] text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 p-1.5 border border-amber-200 dark:border-amber-800">
                                <span className="font-bold flex items-center gap-1">
                                  <span>⚡ Titip Beli / Khusus</span>
                                  <span className="text-[9px] font-normal text-amber-700 dark:text-amber-300">
                                    (Ongkir Rp 3.500 • Admin Rp 2.500)
                                  </span>
                                </span>
                                <span className="font-bold font-mono text-gray-900 dark:text-white">
                                  Rp {formatRupiah(getOrderModalBelanja(order))}
                                </span>
                              </div>

                              {/* CHECKLIST BELANJA TERSTRUKTUR */}
                              {order.custom_items && Array.isArray(order.custom_items) && order.custom_items.length > 0 ? (
                                <div className="space-y-1 bg-white dark:bg-gray-900 p-1.5 border border-amber-200 dark:border-amber-800/80 rounded-none">
                                  <div className="flex items-center justify-between text-[10px] font-black uppercase text-amber-900 dark:text-amber-300 px-0.5">
                                    <span>📋 Checklist Belanja ({order.custom_items.length} Item):</span>
                                    <span className="text-[9px] text-gray-400 font-normal">Klik untuk centang</span>
                                  </div>
                                  <div className="space-y-1">
                                    {order.custom_items.map((cItem, cIdx) => (
                                      <label
                                        key={cItem.id || cIdx}
                                        onClick={(e) => e.stopPropagation()}
                                        className={`flex items-start justify-between gap-2 p-1.5 border rounded-none cursor-pointer transition-colors ${
                                          cItem.is_checked
                                            ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-gray-400 dark:text-gray-500 line-through'
                                            : 'bg-gray-50 dark:bg-gray-800/60 border-gray-200 dark:border-gray-750 text-gray-900 dark:text-white hover:border-amber-400'
                                        }`}
                                      >
                                        <div className="flex items-start gap-1.5 min-w-0">
                                          <input
                                            type="checkbox"
                                            checked={Boolean(cItem.is_checked)}
                                            onChange={(e) => handleToggleCustomCheck(order, cIdx, e)}
                                            className="mt-0.5 rounded-none text-green-600 focus:ring-0 cursor-pointer"
                                          />
                                          <div className="min-w-0">
                                            <span className="text-xs font-bold leading-tight block">
                                              {cItem.item}
                                            </span>
                                            {cItem.notes && (
                                              <span className="text-[10px] text-gray-500 dark:text-gray-400 italic block">
                                                {cItem.notes}
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                        <span className="shrink-0 text-[10px] font-mono font-black px-1.5 py-0.2 bg-amber-100 dark:bg-amber-900/60 text-amber-950 dark:text-amber-200 border border-amber-300 dark:border-amber-700">
                                          {cItem.quantity}x {cItem.unit || 'pcs'}
                                        </span>
                                      </label>
                                    ))}
                                  </div>
                                </div>
                              ) : (
                                <div className="flex items-center justify-between gap-1 p-1.5 bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700">
                                  <span className="text-[11px] text-gray-600 dark:text-gray-300 truncate">
                                    "{order.custom_notes || 'Belum ada catatan'}"
                                  </span>
                                  {order.custom_notes && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        parseCustomNotesMutation.mutate(order.id);
                                      }}
                                      disabled={parseCustomNotesMutation.isPending}
                                      className="px-2 py-1 bg-amber-500 hover:bg-amber-600 text-gray-950 font-bold text-[10px] rounded-none shrink-0 flex items-center gap-1 cursor-pointer"
                                    >
                                      <span>🤖 Parse Checklist</span>
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        {/* 4. PROOF CHIPS (ONLY IF UPLOADED) */}
                        {((order.proof_of_purchase && order.proof_of_purchase.length > 0) ||
                          (order.proof_of_delivery && order.proof_of_delivery.length > 0) ||
                          (order.proof_of_payment && order.proof_of_payment.length > 0)) && (
                          <div className="flex gap-1 flex-wrap pt-0.5">
                            {order.proof_of_purchase && order.proof_of_purchase.length > 0 && (
                              <button
                                onClick={() => {
                                  const proofs = Array.isArray(order.proof_of_purchase)
                                    ? order.proof_of_purchase.map(p => getStorageUrl(p))
                                    : [getStorageUrl(order.proof_of_purchase)];
                                  setSelectedProofs(proofs);
                                }}
                                className="px-1.5 py-0.5 bg-purple-50 hover:bg-purple-100 text-purple-700 dark:bg-purple-950/40 dark:text-purple-300 rounded-md text-[10px] font-semibold flex items-center gap-1 transition-colors border border-purple-200 dark:border-purple-800"
                              >
                                📄 Struk ({Array.isArray(order.proof_of_purchase) ? order.proof_of_purchase.length : 1})
                              </button>
                            )}

                            {order.proof_of_delivery && order.proof_of_delivery.length > 0 && (
                              <button
                                onClick={() => {
                                  const proofs = Array.isArray(order.proof_of_delivery)
                                    ? order.proof_of_delivery.map(p => getStorageUrl(p))
                                    : [getStorageUrl(order.proof_of_delivery)];
                                  setSelectedProofs(proofs);
                                }}
                                className="px-1.5 py-0.5 bg-blue-50 hover:bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 rounded-md text-[10px] font-semibold flex items-center gap-1 transition-colors border border-blue-200 dark:border-blue-800"
                              >
                                📷 Antar ({Array.isArray(order.proof_of_delivery) ? order.proof_of_delivery.length : 1})
                              </button>
                            )}

                            {order.proof_of_payment && order.proof_of_payment.length > 0 && (
                              <button
                                onClick={() => {
                                  const proofs = Array.isArray(order.proof_of_payment)
                                    ? order.proof_of_payment.map(p => getStorageUrl(p))
                                    : [getStorageUrl(order.proof_of_payment)];
                                  setSelectedProofs(proofs);
                                }}
                                className="px-1.5 py-0.5 bg-gray-100 hover:bg-gray-200 text-gray-700 dark:bg-gray-800 dark:text-gray-300 rounded-md text-[10px] font-semibold flex items-center gap-1 transition-colors border border-gray-200 dark:border-gray-700"
                              >
                                💳 Transfer
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {/* 5. FOOTER: TOTAL MODAL BELANJA & COURIER ACTIONS */}
                      <div className="pt-1.5 border-t border-gray-200 dark:border-gray-700/80 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <span className="text-sm font-black text-green-700 dark:text-green-400 block leading-tight">
                              Rp {formatRupiah(getOrderModalBelanja(order))}
                            </span>
                            <span className="text-[10px] text-gray-400 font-medium truncate block">
                              Modal Toko • Ongkir: Rp {formatRupiah(order.delivery_fee > 0 ? order.delivery_fee : (order.voucher_id ? 3000 : 0))}
                              {order.delivery_fee <= 0 && order.voucher_id && (
                                <span className="text-emerald-600 dark:text-emerald-400 font-bold ml-1">(Subsidi)</span>
                              )}
                            </span>
                          </div>

                          {/* Mini Actions (Struk & Cancel) */}
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              onClick={() => handlePrintSingleReceipt(order)}
                              className="p-1 bg-amber-50 hover:bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300 border border-amber-200 dark:border-amber-800 rounded-lg text-xs font-bold transition-colors"
                              title="Cetak Struk Thermal / A4"
                            >
                              <Printer className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                            </button>

                            {isCompleted && (
                              <button
                                onClick={() => setConfirmCancelOrder(order)}
                                className="p-1 bg-red-50 hover:bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300 rounded-lg text-xs font-bold transition-colors border border-red-200 dark:border-red-800"
                                title="Batalkan Pesanan yang Sudah Selesai Ini"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Tombol Oper Kurir untuk Pesanan Khusus pada semua status selain completed */}
                        {canTransferCustomOrder(order) && (
                          <div className="pt-0.5">
                            <button
                              type="button"
                              onClick={() => setTransferOrder(order)}
                              className="w-full py-1.5 px-3 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-900/50 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 font-bold rounded-none text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <ArrowRightLeft className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                {order.courier_id ? 'Oper / Pindah Kurir' : 'Ambil / Tugaskan Kurir'}
                              </span>
                              {Number(order.courier_transfers_count) > 0 && (
                                <span className="px-1 bg-amber-200 dark:bg-amber-900 text-amber-900 dark:text-amber-200 font-mono text-[10px]">
                                  Oper {order.courier_transfers_count}x
                                </span>
                              )}
                            </button>
                          </div>
                        )}

                        {/* Courier Operational Action Buttons */}
                        {!isCompleted && !isCancelled && (
                          <div className="space-y-1 pt-0.5">
                            {/* If order is pending or not yet assigned to this courier */}
                            {(!order.courier_id || (isPending && !isMyTask)) ? (
                              <button
                                onClick={() => takeOrderMutation.mutate(order.id)}
                                disabled={takeOrderMutation.isPending}
                                className="w-full py-1.5 px-3 bg-green-600 hover:bg-green-700 text-white font-bold rounded-lg text-xs transition-colors flex items-center justify-center gap-1 shadow-xs disabled:opacity-50"
                              >
                                {takeOrderMutation.isPending ? (
                                  <div className="animate-spin rounded-full h-3.5 w-3.5 border-2 border-white border-t-transparent"></div>
                                ) : (
                                  <>
                                    <Truck className="w-3.5 h-3.5" />
                                    Ambil & Antar Pesanan
                                  </>
                                )}
                              </button>
                            ) : (
                              <>
                                <div className="grid grid-cols-2 gap-1">
                                  <button 
                                    onClick={() => {
                                      setSelectedOrder(order);
                                      setUploadType('purchase');
                                      setPhotoFiles([]);
                                      setPhotoPreviews([]);
                                    }}
                                    className="py-1.5 px-2 bg-purple-600 hover:bg-purple-700 text-white font-bold rounded-lg text-xs transition-colors flex items-center justify-center gap-1 shadow-2xs"
                                  >
                                    <Camera className="w-3 h-3" />
                                    + Struk Toko
                                  </button>

                                  <button 
                                    onClick={() => {
                                      setSelectedOrder(order);
                                      setUploadType('delivery');
                                      setPhotoFiles([]);
                                      setPhotoPreviews([]);
                                    }}
                                    className="py-1.5 px-2 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg text-xs transition-colors flex items-center justify-center gap-1 shadow-2xs"
                                  >
                                    <Upload className="w-3 h-3" />
                                    + Bukti Antar
                                  </button>
                                </div>

                                <button 
                                  onClick={() => setConfirmCompleteOrder(order)}
                                  disabled={markCompleteMutation.isPending}
                                  className="w-full py-1.5 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-xs transition-colors flex items-center justify-center gap-1 shadow-xs disabled:opacity-50"
                                >
                                  {markCompleteMutation.isPending ? (
                                    <div className="animate-spin rounded-full h-3.5 w-3.5 border-2 border-white border-t-transparent"></div>
                                  ) : (
                                    <>
                                      <CheckCircle className="w-3.5 h-3.5" /> 
                                      Selesaikan Pesanan #{order.id}
                                    </>
                                  )}
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ======================================================== */}
        {/* MODE 2: REKAP PER TOKO / KANTIN (CANTEEN GROUPED VIEW) */}
        {/* ======================================================== */}
        {viewMode === 'canteen' && (
          <div className="space-y-2 animate-fade-in-up">
            {/* 1-Line Compact Mode Info */}
            <div className="bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-1.5 border border-emerald-300 dark:border-emerald-800 text-[11px] text-emerald-900 dark:text-emerald-300 flex items-center justify-between gap-2 rounded-none">
              <div className="flex items-center gap-1.5 min-w-0">
                <Store className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span className="truncate">
                  <strong>Mode Rekap Per Toko:</strong> Rekapitulasi belanja & rincian varian level kepedasan per toko.
                </span>
              </div>
              <span className="text-[10px] font-bold uppercase tracking-wider shrink-0 text-emerald-700 dark:text-emerald-400">
                {groupedByCanteen.length} Toko
              </span>
            </div>

            {groupedByCanteen.length === 0 ? (
              <div className="bg-white dark:bg-gray-900 rounded-none p-6 text-center border border-gray-300 dark:border-gray-700 shadow-xs">
                <Store className="w-10 h-10 text-gray-300 dark:text-gray-700 mx-auto mb-1.5" />
                <p className="text-gray-500 dark:text-gray-400 font-semibold text-xs">Tidak ada data toko/pesanan pada filter saat ini.</p>
                <p className="text-[11px] text-gray-400 mt-0.5">Coba ganti filter tanggal, toko, atau kategori di atas.</p>
              </div>
            ) : (
              groupedByCanteen.map(canteen => {
                const isExpanded = !!expandedCanteen[canteen.canteenId];
                const activeVariant = selectedVariantFilter[canteen.canteenId];

                return (
                  <div 
                    key={canteen.canteenId}
                    className="bg-white dark:bg-gray-900 rounded-none border border-gray-300 dark:border-gray-700 shadow-xs overflow-hidden transition-all"
                  >
                    {/* CANTEEN COMPACT HEADER BAR */}
                    <div 
                      onClick={() => toggleCanteenExpand(canteen.canteenId)}
                      className="p-2 sm:p-2.5 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/40 transition-colors flex items-start justify-between gap-2"
                    >
                      <div className="flex items-start gap-2.5 flex-1 min-w-0">
                        <div className="w-8 h-8 rounded-none bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 flex items-center justify-center font-bold text-xs shrink-0 border border-emerald-300 dark:border-emerald-800">
                          <Store className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <h3 className="font-extrabold text-gray-900 dark:text-white text-sm leading-tight">
                              {canteen.canteenName}
                            </h3>
                            <span className="text-[9px] font-bold px-1.5 py-0.2 rounded-none bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300 border border-gray-300 dark:border-gray-700 uppercase">
                              {canteen.canteenCategory === 'kota' ? 'Kota' : 'Kauman'}
                            </span>
                            {canteen.hasPending && (
                              <span className="px-1.5 py-0.2 bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300 text-[9px] font-bold rounded-none border border-amber-300 dark:border-amber-800">
                                Perlu Diambil
                              </span>
                            )}
                            {canteen.hasProcessing && (
                              <span className="px-1.5 py-0.2 bg-green-100 text-green-900 dark:bg-green-950/60 dark:text-green-300 text-[9px] font-bold rounded-none border border-green-400 dark:border-green-800">
                                Sedang Diantar
                              </span>
                            )}
                            {canteen.allCompleted && (
                              <span className="px-1.5 py-0.2 bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300 text-[9px] font-bold rounded-none border border-gray-300 dark:border-gray-700">
                                Selesai
                              </span>
                            )}
                          </div>
                          
                          <p className="text-[11px] text-gray-600 dark:text-gray-300 mt-0.5 flex items-center gap-1 flex-wrap">
                            <span>🛍️ <strong>{canteen.totalItemCount} Item</strong></span>
                            {canteen.categoryStats?.makanan > 0 && (
                              <span className="text-gray-500 font-medium">🍜 {canteen.categoryStats.makanan} Mkn</span>
                            )}
                            {canteen.categoryStats?.minuman > 0 && (
                              <span className="text-gray-500 font-medium">🥤 {canteen.categoryStats.minuman} Mnm</span>
                            )}
                            {canteen.categoryStats?.camilan > 0 && (
                              <span className="text-gray-500 font-medium">🥟 {canteen.categoryStats.camilan} Cmln</span>
                            )}
                            <span>•</span>
                            <span>📦 <strong>{canteen.orders.length} Order</strong></span>
                            <span>•</span>
                            <span>👥 <strong>{canteen.customers.length} Santri</strong></span>
                          </p>

                          <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 font-mono">
                            Modal Belanja Toko: <strong className="text-green-700 dark:text-green-400 font-bold">Rp {formatRupiah(canteen.totalCost)}</strong>
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {/* #3 Salin WA Daftar Belanja Dapur */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleCopyCanteenKitchenList(canteen);
                          }}
                          className="px-1.5 py-1 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-900/50 text-amber-800 dark:text-amber-300 rounded-none border border-amber-300 dark:border-amber-700 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                          title={`Salin daftar belanja dapur ${canteen.canteenName}`}
                        >
                          <Copy className="w-3 h-3" />
                          <span className="hidden sm:inline">Salin Dapur</span>
                        </button>

                        {/* #3 Cetak Daftar Belanja Dapur */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handlePrintCanteenKitchenList(canteen);
                          }}
                          className="px-1.5 py-1 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300 rounded-none border border-emerald-300 dark:border-emerald-700 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                          title={`Cetak daftar belanja kasir/dapur ${canteen.canteenName}`}
                        >
                          <Printer className="w-3 h-3" />
                          <span className="hidden sm:inline">Dapur</span>
                        </button>

                        {/* Print Canteen Manifest */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const canteenOrders = canteen.orders.filter(o => o.status !== 'cancelled');
                            if (canteenOrders.length === 0) {
                              toast.error('Tidak ada pesanan aktif untuk toko ini.');
                              return;
                            }
                            setReceiptModalConfig({
                              isOpen: true,
                              mode: 'batch',
                              order: null,
                              orders: canteenOrders,
                              title: `Rekap Toko ${canteen.canteenName} (${canteenOrders.length} Pesanan)`
                            });
                          }}
                          className="p-1.5 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-none border border-gray-300 dark:border-gray-700 transition-colors"
                          title={`Cetak Rekap Toko ${canteen.canteenName}`}
                        >
                          <Printer className="w-3.5 h-3.5 text-green-600 dark:text-green-400" />
                        </button>

                        {canteen.canteenPhone && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const phone = canteen.canteenPhone.replace(/^0/, '62');
                              window.open(`https://wa.me/${phone}`, '_blank');
                            }}
                            className="p-1.5 bg-green-50 hover:bg-green-100 dark:bg-green-900/30 text-green-600 dark:text-green-400 rounded-none border border-green-300 dark:border-green-800 transition-colors"
                            title="Hubungi Toko via WA"
                          >
                            <Phone className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <div className="p-0.5 text-gray-400">
                          {isExpanded ? <ChevronDown className="w-4 h-4 text-green-600" /> : <ChevronRight className="w-4 h-4" />}
                        </div>
                      </div>
                    </div>

                    {/* EXPANDED CONTENT: SUMMARY OF FOOD TO PICK UP + WHO ORDERED WHAT */}
                    {isExpanded && (
                      <div className="p-2 sm:p-2.5 bg-gray-50/70 dark:bg-gray-800/40 border-t border-gray-300 dark:border-gray-700 space-y-2.5">
                        
                        {/* 1. REKAP TOTAL MAKANAN DI TOKO INI (DIPISAHKAN ANTARA PESANAN HARI INI & PINDAHAN) */}
                        {(() => {
                          const totalItemsInCanteen = (canteen.itemRecapList || []).length;
                          const checkedCount = (canteen.itemRecapList || []).filter((it) => bagChecked[`${canteen.canteenId}::${it.name}`]).length;

                          const renderRecapItemsList = (itemsList, isPindahanSection = false) => {
                            return (
                              <div className="divide-y divide-gray-200 dark:divide-gray-800">
                                {itemsList.map((item, idx) => {
                                  const isBagChecked = !!bagChecked[`${canteen.canteenId}::${item.name}`];
                                  return (
                                  <div key={idx} className={`py-2 first:pt-1 last:pb-1 space-y-1.5 transition-opacity ${isBagChecked ? 'opacity-55 bg-green-50/40 dark:bg-green-950/20' : ''}`}>
                                    {/* Main Product Row */}
                                    <div className="flex items-center justify-between gap-2">
                                      <div className="flex items-center gap-2 min-w-0">
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            toggleBagCheck(canteen.canteenId, item.name);
                                          }}
                                          className={`p-0.5 rounded-none border cursor-pointer shrink-0 ${
                                            isBagChecked
                                              ? 'bg-green-600 border-green-600 text-white'
                                              : 'bg-white dark:bg-gray-900 border-gray-300 dark:border-gray-600 text-gray-400 hover:border-green-500'
                                          }`}
                                          title={isBagChecked ? 'Sudah masuk tas (klik untuk batal)' : 'Tandai sudah dibeli / masuk tas'}
                                        >
                                          {isBagChecked ? <CheckSquare className="w-3.5 h-3.5" /> : <Square className="w-3.5 h-3.5" />}
                                        </button>
                                        <span className={`px-2 py-0.5 text-xs font-mono font-black shrink-0 rounded-none ${
                                          isPindahanSection ? 'bg-amber-600 text-white' : 'bg-green-700 text-white'
                                        }`}>
                                          {item.quantity}x
                                        </span>
                                        <div className="min-w-0">
                                          <div className="flex items-center gap-1.5 flex-wrap">
                                            <span className={`text-xs font-black uppercase tracking-tight ${isBagChecked ? 'line-through text-gray-500 dark:text-gray-400' : 'text-gray-900 dark:text-white'}`}>
                                              {item.name}
                                            </span>
                                            <span className="text-[9px] font-bold px-1.5 py-0.2 bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 border border-gray-300 dark:border-gray-700 uppercase">
                                              {item.category}
                                            </span>
                                          </div>
                                        </div>
                                      </div>
                                      <div className="text-right shrink-0">
                                        <span className="text-xs font-black font-mono text-gray-900 dark:text-white">
                                          Rp {formatRupiah(item.total)}
                                        </span>
                                      </div>
                                    </div>

                                    {/* Variant / Spicy Level Breakdown Grid / Table */}
                                    {item.variantsList && item.variantsList.length > 0 && (
                                      <div className="pl-6 sm:pl-7">
                                        <div className="bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700 p-1.5 rounded-none space-y-1">
                                          <div className="text-[9px] font-bold text-gray-500 uppercase tracking-wider flex items-center justify-between px-1">
                                            <span>Rincian Varian / Level ({item.variantsList.length} Pilihan):</span>
                                            <span className="font-mono text-gray-400">Klik varian untuk filter santri</span>
                                          </div>

                                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1">
                                            {item.variantsList.map((v, vIdx) => {
                                              const badgeStyle = getVariantBadgeStyle(v.label);
                                              const isVariantActive = activeVariant === v.label;

                                              return (
                                                <button
                                                  key={vIdx}
                                                  type="button"
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    setSelectedVariantFilter(prev => ({
                                                      ...prev,
                                                      [canteen.canteenId]: prev[canteen.canteenId] === v.label ? null : v.label
                                                    }));
                                                  }}
                                                  className={`px-1.5 py-1 text-left border rounded-none flex items-center justify-between gap-1 transition-all ${
                                                    isVariantActive 
                                                      ? 'bg-amber-100 dark:bg-amber-950/80 border-amber-500 ring-1 ring-amber-500 font-bold' 
                                                      : 'bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-750 hover:border-gray-400'
                                                  }`}
                                                  title={`Klik untuk filter santri pemesan ${v.label}`}
                                                >
                                                  <div className="flex items-center gap-1 min-w-0">
                                                    <span className="text-xs shrink-0">{badgeStyle.icon}</span>
                                                    <span className={`text-[10px] truncate ${isVariantActive ? 'text-amber-950 dark:text-amber-200 font-black' : 'text-gray-800 dark:text-gray-200'}`}>
                                                      {v.label}
                                                    </span>
                                                  </div>
                                                  <div className="flex items-center gap-1 shrink-0">
                                                    <span className={`px-1 py-0.2 text-[10px] font-mono font-black rounded-none ${
                                                      isVariantActive ? 'bg-amber-500 text-gray-950' : 'bg-gray-100 dark:bg-gray-800 text-gray-900 dark:text-white'
                                                    }`}>
                                                      {v.quantity}x
                                                    </span>
                                                  </div>
                                                </button>
                                              );
                                            })}
                                          </div>

                                          {/* Catatan Khusus Per Varian (Misal: Level 3 tapi cabe 1 aja) */}
                                          {item.variantsList.some(v => v.customNotesList && v.customNotesList.length > 0) && (
                                            <div className="space-y-1 pt-1 border-t border-dashed border-amber-300 dark:border-amber-800/70">
                                              {item.variantsList.flatMap((v, vIdx) =>
                                                (v.customNotesList || []).map((cn, cnIdx) => (
                                                  <div
                                                    key={`cn-${vIdx}-${cnIdx}`}
                                                    className="px-2 py-1 bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 text-[10px] text-amber-900 dark:text-amber-200 flex items-start gap-1.5"
                                                  >
                                                    <span className="shrink-0 font-black">⚠️</span>
                                                    <span className="leading-snug">
                                                      <strong className="font-mono">{cn.qty}x</strong> ({v.label}) a.n. <strong>{cn.buyerName}</strong>: <span className="italic font-semibold">"{cn.note}"</span>
                                                    </span>
                                                  </div>
                                                ))
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                  );
                                })}
                              </div>
                            );
                          };

                          const bagProgressBanner = totalItemsInCanteen > 0 && (
                            <div className="flex items-center justify-between px-2 py-1 bg-green-50 dark:bg-green-950/40 border border-green-200 dark:border-green-800 text-[10px]">
                              <span className="font-bold text-green-800 dark:text-green-300 flex items-center gap-1.5">
                                <CheckSquare className="w-3.5 h-3.5 text-green-600" />
                                <span>Checklist Masuk Tas: <strong className="font-mono">{checkedCount}/{totalItemsInCanteen}</strong> item</span>
                              </span>
                              {checkedCount > 0 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    resetCanteenBagChecks(canteen.canteenId);
                                  }}
                                  className="px-1.5 py-0.2 bg-white dark:bg-gray-900 border border-green-300 dark:border-green-700 text-[9.5px] font-bold text-green-700 dark:text-green-300 hover:bg-green-100 cursor-pointer"
                                >
                                  Reset
                                </button>
                              )}
                            </div>
                          );

                          if (canteen.hasPindahan && canteen.pindahanItemRecapList.length > 0) {
                            return (
                              <div className="space-y-2">
                                {bagProgressBanner}
                                {/* BAGIAN ATAS: REKAP MENU HARI INI */}
                                <div className="bg-white dark:bg-gray-900 p-2 sm:p-2.5 rounded-none border border-gray-300 dark:border-gray-700 shadow-xs space-y-1.5">
                                  <div className="flex items-center justify-between border-b border-gray-200 dark:border-gray-800 pb-1 flex-wrap gap-1">
                                    <div className="flex items-center gap-1.5">
                                      <h4 className="text-[11px] font-bold text-gray-900 dark:text-white uppercase tracking-wider flex items-center gap-1">
                                        🍽️ Menu Pesanan Hari Ini di {canteen.canteenName}:
                                      </h4>
                                      <span className="px-1.5 py-0.2 text-[9px] font-bold bg-green-100 text-green-800 dark:bg-green-950/60 dark:text-green-300 border border-green-300 dark:border-green-800 rounded-none">
                                        Hari Ini
                                      </span>
                                    </div>
                                    <span className="text-[10px] text-gray-500 font-mono">
                                      {canteen.todayItemRecapList.length} Menu
                                    </span>
                                  </div>

                                  {renderRecapItemsList(canteen.todayItemRecapList, false)}

                                  <div className="pt-1.5 border-t border-gray-200 dark:border-gray-800 flex items-center justify-between text-[11px] font-bold">
                                    <span className="text-gray-500">Subtotal Modal Hari Ini:</span>
                                    <span className="text-green-700 dark:text-green-400 font-mono font-black">
                                      Rp {formatRupiah(canteen.todayCost)}
                                    </span>
                                  </div>
                                </div>

                                {/* BAGIAN BAWAH: REKAP PESANAN PINDAHAN (DIPISAHKAN AGAR TIDAK JADI SATU) */}
                                <div className="bg-amber-50/70 dark:bg-amber-950/30 p-2 sm:p-2.5 rounded-none border-2 border-amber-400 dark:border-amber-700 shadow-xs space-y-1.5">
                                  <div className="flex items-center justify-between border-b border-amber-200 dark:border-amber-800/80 pb-1 flex-wrap gap-1">
                                    <div className="flex items-center gap-1.5">
                                      <h4 className="text-[11px] font-black text-amber-950 dark:text-amber-200 uppercase tracking-wider flex items-center gap-1">
                                        📅 Rekap Pesanan Pindahan (Dari Tanggal Lain):
                                      </h4>
                                      <span className="px-1.5 py-0.2 text-[9px] font-black bg-amber-400 text-gray-950 rounded-none uppercase">
                                        Pindahan
                                      </span>
                                    </div>
                                    <span className="text-[10px] text-amber-800 dark:text-amber-300 font-mono font-bold">
                                      {canteen.pindahanItemRecapList.length} Menu Pindahan
                                    </span>
                                  </div>
                                  <p className="text-[10px] text-amber-800/90 dark:text-amber-300/90 italic">
                                    💡 Pesanan pindahan dari kemarin/sebelumnya dipisahkan di bawah agar kantin tidak salah menyiapkan stok porsi hari ini.
                                  </p>

                                  {renderRecapItemsList(canteen.pindahanItemRecapList, true)}

                                  <div className="pt-1.5 border-t border-amber-200 dark:border-amber-800 flex items-center justify-between text-[11px] font-bold">
                                    <span className="text-amber-900 dark:text-amber-300">Subtotal Modal Pindahan:</span>
                                    <span className="text-amber-900 dark:text-amber-300 font-mono font-black">
                                      Rp {formatRupiah(canteen.pindahanCost)}
                                    </span>
                                  </div>
                                </div>

                                {/* TOTAL KESELURUHAN MODAL BELANJA TOKO */}
                                <div className="p-2 bg-gray-100 dark:bg-gray-800/80 border border-gray-300 dark:border-gray-700 flex items-center justify-between text-xs font-bold rounded-none">
                                  <div>
                                    <span className="text-gray-700 dark:text-gray-300">Total Seluruh Modal Belanja Toko:</span>
                                    <span className="text-[10px] text-gray-400 font-normal block font-mono">
                                      (Hari Ini: Rp {formatRupiah(canteen.todayCost)} + Pindahan: Rp {formatRupiah(canteen.pindahanCost)})
                                    </span>
                                  </div>
                                  <span className="text-green-700 dark:text-green-400 text-sm font-mono font-black">
                                    Rp {formatRupiah(canteen.totalCost)}
                                  </span>
                                </div>
                              </div>
                            );
                          }

                          return (
                            <div className="bg-white dark:bg-gray-900 p-2 sm:p-2.5 rounded-none border border-gray-300 dark:border-gray-700 shadow-xs space-y-1.5">
                              <div className="flex items-center justify-between border-b border-gray-200 dark:border-gray-800 pb-1 flex-wrap gap-1">
                                <h4 className="text-[11px] font-bold text-gray-900 dark:text-white uppercase tracking-wider flex items-center gap-1.5">
                                  🍽️ Total Menu yang Harus Diambil di {canteen.canteenName}:
                                </h4>
                                <span className="text-[10px] text-gray-500 font-mono">
                                  {canteen.itemRecapList.length} Menu Berbeda
                                </span>
                              </div>

                              {bagProgressBanner}

                              {renderRecapItemsList(canteen.itemRecapList, false)}

                              <div className="pt-2 border-t border-gray-200 dark:border-gray-800 flex items-center justify-between text-xs font-bold">
                                <span className="text-gray-600 dark:text-gray-400">Total Modal Belanja Toko:</span>
                                <span className="text-green-700 dark:text-green-400 text-sm font-mono font-black">
                                  Rp {formatRupiah(canteen.totalCost)}
                                </span>
                              </div>
                            </div>
                          );
                        })()}

                        {/* 2. SIAPA AJA YANG PESAN DI TOKO INI (DIPISAHKAN PUTRA & PUTRI) */}
                        <div className="space-y-2 pt-0.5">
                          {/* Active Variant Filter Notification Bar */}
                          {activeVariant && (
                            <div className="bg-amber-400 text-gray-950 px-2.5 py-1 text-xs font-bold flex items-center justify-between rounded-none shadow-xs">
                              <span className="flex items-center gap-1.5 truncate">
                                <span>🔍</span>
                                <span>Memfilter santri yang pesan: <strong>{activeVariant}</strong></span>
                              </span>
                              <button
                                type="button"
                                onClick={() => setSelectedVariantFilter(prev => ({ ...prev, [canteen.canteenId]: null }))}
                                className="underline text-[10px] font-black hover:text-white shrink-0 ml-2"
                              >
                                Tampilkan Semua
                              </button>
                            </div>
                          )}

                          <div className="flex items-center justify-between flex-wrap gap-1">
                            <h4 className="text-[11px] font-bold text-gray-900 dark:text-white uppercase tracking-wider flex items-center gap-1.5">
                              👥 Siapa Aja yang Pesan ({canteen.customers.length} Pemesan):
                            </h4>
                            <div className="flex items-center gap-1 text-[10px] font-bold flex-wrap">
                              {canteen.customersGuru && canteen.customersGuru.length > 0 && (
                                <span className="px-1.5 py-0.2 rounded-none bg-purple-100 dark:bg-purple-900/40 text-purple-900 dark:text-purple-300 border border-purple-200 dark:border-purple-800">
                                  🎓 Guru: {canteen.customersGuru.length}
                                </span>
                              )}
                              <span className="px-1.5 py-0.2 rounded-none bg-blue-100 dark:bg-blue-900/40 text-blue-900 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                                👦 Putra: {canteen.customersPutra.length}
                              </span>
                              <span className="px-1.5 py-0.2 rounded-none bg-pink-100 dark:bg-pink-900/40 text-pink-900 dark:text-pink-300 border border-pink-200 dark:border-pink-800">
                                👧 Putri: {canteen.customersPutri.length}
                              </span>
                            </div>
                          </div>

                          {/* KELOMPOK 0: GURU / TENAGA PENDIDIK (PRIORITAS ANTAR LANGSUNG) */}
                          {canteen.customersGuru && canteen.customersGuru.length > 0 && (
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between bg-purple-100/70 dark:bg-purple-950/60 px-2 py-1 rounded-none border border-purple-300 dark:border-purple-800">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs">🎓</span>
                                  <span className="text-[11px] font-black text-purple-950 dark:text-purple-200 flex items-center gap-1.5">
                                    <span>Guru & Tenaga Pendidik</span>
                                    <span className="bg-purple-700 text-white text-[9px] px-1 py-0.2 rounded-none uppercase font-bold tracking-tight">
                                      ⚡ Prioritas Meja
                                    </span>
                                  </span>
                                </div>
                                <span className="text-[10px] font-bold px-1.5 py-0.2 rounded-none bg-purple-200 dark:bg-purple-900 text-purple-950 dark:text-purple-200 font-mono">
                                  {canteen.customersGuru.length} Guru / Staff
                                </span>
                              </div>

                              <div className="space-y-1.5">
                                {canteen.customersGuru.map(cust => (
                                  <div 
                                    key={cust.custKey}
                                    className="bg-purple-50/20 dark:bg-gray-900 rounded-none p-2 border-2 border-purple-300 dark:border-purple-800/80 shadow-xs space-y-1.5"
                                  >
                                    {/* Customer Header */}
                                    <div className="flex items-start justify-between gap-1.5">
                                      <div className="flex items-start gap-2 min-w-0">
                                        <div className="w-6 h-6 rounded-none bg-purple-200 text-purple-900 dark:bg-purple-900/60 dark:text-purple-200 flex items-center justify-center font-bold text-xs shrink-0 border border-purple-300 dark:border-purple-700">
                                          🎓
                                        </div>
                                        <div className="min-w-0">
                                          <div className="flex items-center gap-1 flex-wrap">
                                            <h5 className="font-extrabold text-gray-900 dark:text-white text-xs">
                                              {cust.santriName}
                                            </h5>
                                            {cust.hasPindahan && (
                                              <span className="text-[9px] font-bold px-1.5 py-0.2 rounded-none bg-amber-100 text-amber-900 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-300 dark:border-amber-700">
                                                📅 Pindahan ({cust.pindahanOrigDate || 'Kemarin'})
                                              </span>
                                            )}
                                            <span className="text-[9px] font-bold px-1 py-0.2 rounded-none bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300 border border-purple-200">
                                              Unit {cust.teacherUnit || 'Yayasan'}
                                            </span>
                                            {cust.niy && (
                                              <span className="text-[9px] text-purple-800 dark:text-purple-300 bg-purple-50 dark:bg-purple-950/60 px-1 py-0.2 rounded-none border border-purple-200 dark:border-purple-800 font-mono">
                                                NIY: {cust.niy}
                                              </span>
                                            )}
                                          </div>
                                          <p className="text-[10px] text-purple-950 dark:text-purple-200 font-bold mt-0.5 flex items-center gap-1">
                                            <span>📍</span>
                                            <span>{cust.santriRoom}</span>
                                          </p>
                                        </div>
                                      </div>

                                      {cust.phone && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const phone = cust.phone.replace(/^0/, '62');
                                            window.open(`https://wa.me/${phone}`, '_blank');
                                          }}
                                          className="text-green-600 hover:text-green-700 bg-green-50 hover:bg-green-100 dark:bg-green-900/30 p-1 rounded-none border border-green-300 dark:border-green-800 shrink-0"
                                          title="Hubungi Guru"
                                        >
                                          <MessageCircle className="w-3 h-3" />
                                        </button>
                                      )}
                                    </div>

                                    {/* Customer's items from this store */}
                                    <div className="bg-purple-50/40 dark:bg-gray-800/60 p-1.5 rounded-none space-y-1 border border-purple-100 dark:border-gray-700 text-xs">
                                      {cust.items.map((it, idx) => (
                                        <div key={idx} className="flex justify-between items-start gap-1">
                                          <div className="min-w-0">
                                            <span className="font-bold text-gray-900 dark:text-white text-[11px]">
                                              {it.quantity}x {it.product?.name || 'Makanan'}
                                            </span>
                                            {it.notes && (
                                              <p className="text-[10px] text-amber-700 dark:text-amber-400 font-semibold flex items-center gap-1 mt-0.5">
                                                <span>📝</span>
                                                <span>{it.notes}</span>
                                              </p>
                                            )}
                                          </div>
                                          <span className="font-mono font-bold text-gray-900 dark:text-white shrink-0 text-[11px]">
                                            Rp {formatRupiah(it.subtotal || it.price || 0)}
                                          </span>
                                        </div>
                                      ))}
                                    </div>

                                    {/* Order IDs and Actions */}
                                    <div className="flex items-center justify-between pt-1 border-t border-purple-200 dark:border-gray-700 text-xs flex-wrap gap-1">
                                      <div className="flex items-center gap-1 flex-wrap">
                                        <span className="text-[10px] text-gray-500 font-medium">Order:</span>
                                        {cust.orders.map(o => (
                                          <span key={o.id} className="font-bold text-gray-800 dark:text-gray-200 bg-gray-100 dark:bg-gray-800 px-1 py-0.2 rounded-none text-[10px] font-mono">
                                            #{o.id} ({o.status})
                                          </span>
                                        ))}
                                      </div>

                                      <div className="flex items-center gap-1">
                                        {cust.orders.map(o => (
                                          <React.Fragment key={o.id}>
                                            {o.status === 'pending' && (!o.courier_id || o.courier_id !== currentUser?.id) && (
                                              <button
                                                type="button"
                                                onClick={() => takeOrderMutation.mutate(o.id)}
                                                disabled={takeOrderMutation.isPending}
                                                className="px-1.5 py-0.5 bg-green-700 hover:bg-green-800 text-white rounded-none text-[10px] font-bold flex items-center gap-1 shadow-xs"
                                              >
                                                <CheckCircle className="w-2.5 h-2.5" /> Ambil #{o.id}
                                              </button>
                                            )}
                                            {o.status === 'processing' && o.courier_id === currentUser?.id && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setSelectedOrder(o);
                                                  setUploadType('delivery');
                                                }}
                                                className="px-1.5 py-0.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-none text-[10px] font-bold flex items-center gap-1 shadow-xs"
                                              >
                                                <Camera className="w-2.5 h-2.5" /> + Bukti #{o.id}
                                              </button>
                                            )}
                                            {canTransferCustomOrder(o) && (
                                              <button
                                                type="button"
                                                onClick={() => setTransferOrder(o)}
                                                className="px-1.5 py-0.5 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 rounded-none text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                                                title="Oper / Pindah Kurir Pesanan Khusus"
                                              >
                                                <ArrowRightLeft className="w-2.5 h-2.5" /> Oper #{o.id}
                                              </button>
                                            )}
                                          </React.Fragment>
                                        ))}
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* KELOMPOK 1: SANTRI PUTRA (LAKI-LAKI) */}
                          {canteen.customersPutra.length > 0 && (
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between bg-blue-50 dark:bg-blue-950/40 px-2 py-1 rounded-none border border-blue-200 dark:border-blue-800">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs">👦</span>
                                  <span className="text-[11px] font-bold text-blue-900 dark:text-blue-300">
                                    Santri Putra (Laki-laki)
                                  </span>
                                </div>
                                <span className="text-[10px] font-bold px-1.5 py-0.2 rounded-none bg-blue-200 dark:bg-blue-900 text-blue-900 dark:text-blue-200 font-mono">
                                  {canteen.customersPutra.length} Santri
                                </span>
                              </div>

                              <div className="space-y-1.5">
                                {canteen.customersPutra.map(cust => (
                                  <div 
                                    key={cust.custKey}
                                    className="bg-white dark:bg-gray-900 rounded-none p-2 border border-blue-200 dark:border-blue-900/40 shadow-xs space-y-1.5"
                                  >
                                    {/* Customer Header */}
                                    <div className="flex items-start justify-between gap-1.5">
                                      <div className="flex items-start gap-2 min-w-0">
                                        <div className="w-6 h-6 rounded-none bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-300 flex items-center justify-center font-bold text-xs shrink-0 border border-blue-300 dark:border-blue-800">
                                          👦
                                        </div>
                                        <div className="min-w-0">
                                          <div className="flex items-center gap-1 flex-wrap">
                                            <h5 className="font-extrabold text-gray-900 dark:text-white text-xs">
                                              {cust.santriName}
                                            </h5>
                                            <span className="text-[9px] font-bold px-1 py-0.2 rounded-none bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 border border-blue-200">
                                              Putra
                                            </span>
                                            <span className="text-[9px] text-gray-500 bg-gray-100 dark:bg-gray-800 px-1 py-0.2 rounded-none">
                                              Wali: {cust.waliName}
                                            </span>
                                            {cust.hasPindahan && (
                                              <span className="text-[9px] font-bold px-1 py-0.2 rounded-none bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 border border-amber-300">
                                                📅 Pindahan ({cust.pindahanOrigDate || 'Kemarin'})
                                              </span>
                                            )}
                                          </div>
                                          <p className="text-[10px] text-gray-600 dark:text-gray-400 mt-0.5">
                                            🏠 {cust.santriRoom} {cust.santriClass ? `• Kelas ${cust.santriClass}` : ''}
                                          </p>
                                        </div>
                                      </div>

                                      {cust.phone && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const phone = cust.phone.replace(/^0/, '62');
                                            window.open(`https://wa.me/${phone}`, '_blank');
                                          }}
                                          className="text-green-600 hover:text-green-700 bg-green-50 hover:bg-green-100 dark:bg-green-900/30 p-1 rounded-none border border-green-300 dark:border-green-800 shrink-0"
                                          title="Hubungi Wali Santri"
                                        >
                                          <MessageCircle className="w-3 h-3" />
                                        </button>
                                      )}
                                    </div>

                                    {/* Customer's items from this store */}
                                    <div className="bg-gray-50 dark:bg-gray-800/60 p-1.5 rounded-none space-y-1 border border-gray-200 dark:border-gray-700 text-xs">
                                      {cust.items.map((it, idx) => (
                                        <div key={idx} className="flex justify-between items-start gap-1">
                                          <div className="min-w-0">
                                            <span className="font-bold text-gray-900 dark:text-white text-[11px]">
                                              {it.quantity}x {it.product?.name || 'Makanan'}
                                            </span>
                                            {it.notes && (
                                              <p className="text-[10px] text-amber-700 dark:text-amber-400 font-semibold flex items-center gap-1 mt-0.5">
                                                <span>📝</span>
                                                <span>{it.notes}</span>
                                              </p>
                                            )}
                                          </div>
                                          <span className="font-mono font-bold text-gray-900 dark:text-white shrink-0 text-[11px]">
                                            Rp {formatRupiah(it.subtotal || it.price || 0)}
                                          </span>
                                        </div>
                                      ))}
                                    </div>

                                    {/* Order IDs and Actions */}
                                    <div className="flex items-center justify-between pt-1 border-t border-gray-200 dark:border-gray-700 text-xs flex-wrap gap-1">
                                      <div className="flex items-center gap-1 flex-wrap">
                                        <span className="text-[10px] text-gray-500 font-medium">Order:</span>
                                        {cust.orders.map(o => (
                                          <span key={o.id} className="font-bold text-gray-800 dark:text-gray-200 bg-gray-100 dark:bg-gray-800 px-1 py-0.2 rounded-none text-[10px] font-mono">
                                            #{o.id} ({o.status})
                                          </span>
                                        ))}
                                      </div>

                                      <div className="flex items-center gap-1">
                                        {cust.orders.map(o => (
                                          <React.Fragment key={o.id}>
                                            {o.status === 'pending' && (!o.courier_id || o.courier_id !== currentUser?.id) && (
                                              <button
                                                type="button"
                                                onClick={() => takeOrderMutation.mutate(o.id)}
                                                disabled={takeOrderMutation.isPending}
                                                className="px-1.5 py-0.5 bg-green-700 hover:bg-green-800 text-white rounded-none text-[10px] font-bold flex items-center gap-1 shadow-xs"
                                              >
                                                <CheckCircle className="w-2.5 h-2.5" /> Ambil #{o.id}
                                              </button>
                                            )}
                                            {o.status === 'processing' && o.courier_id === currentUser?.id && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setSelectedOrder(o);
                                                  setUploadType('delivery');
                                                }}
                                                className="px-1.5 py-0.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-none text-[10px] font-bold flex items-center gap-1 shadow-xs"
                                              >
                                                <Camera className="w-2.5 h-2.5" /> + Bukti #{o.id}
                                              </button>
                                            )}
                                            {canTransferCustomOrder(o) && (
                                              <button
                                                type="button"
                                                onClick={() => setTransferOrder(o)}
                                                className="px-1.5 py-0.5 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 rounded-none text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                                                title="Oper / Pindah Kurir Pesanan Khusus"
                                              >
                                                <ArrowRightLeft className="w-2.5 h-2.5" /> Oper #{o.id}
                                              </button>
                                            )}
                                          </React.Fragment>
                                        ))}
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* KELOMPOK 2: SANTRI PUTRI (PEREMPUAN) */}
                          {canteen.customersPutri.length > 0 && (
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between bg-pink-50 dark:bg-pink-950/40 px-2 py-1 rounded-none border border-pink-200 dark:border-pink-800">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs">👧</span>
                                  <span className="text-[11px] font-bold text-pink-900 dark:text-pink-300">
                                    Santri Putri (Perempuan)
                                  </span>
                                </div>
                                <span className="text-[10px] font-bold px-1.5 py-0.2 rounded-none bg-pink-200 dark:bg-pink-900 text-pink-900 dark:text-pink-200 font-mono">
                                  {canteen.customersPutri.length} Santri
                                </span>
                              </div>

                              <div className="space-y-1.5">
                                {canteen.customersPutri.map(cust => (
                                  <div 
                                    key={cust.custKey}
                                    className="bg-white dark:bg-gray-900 rounded-none p-2 border border-pink-200 dark:border-pink-900/40 shadow-xs space-y-1.5"
                                  >
                                    {/* Customer Header */}
                                    <div className="flex items-start justify-between gap-1.5">
                                      <div className="flex items-start gap-2 min-w-0">
                                        <div className="w-6 h-6 rounded-none bg-pink-100 text-pink-800 dark:bg-pink-900/50 dark:text-pink-300 flex items-center justify-center font-bold text-xs shrink-0 border border-pink-300 dark:border-pink-800">
                                          👧
                                        </div>
                                        <div className="min-w-0">
                                          <div className="flex items-center gap-1 flex-wrap">
                                            <h5 className="font-extrabold text-gray-900 dark:text-white text-xs">
                                              {cust.santriName}
                                            </h5>
                                            <span className="text-[9px] font-bold px-1 py-0.2 rounded-none bg-pink-50 text-pink-700 dark:bg-pink-900/30 dark:text-pink-300 border border-pink-200">
                                              Putri
                                            </span>
                                            <span className="text-[9px] text-gray-500 bg-gray-100 dark:bg-gray-800 px-1 py-0.2 rounded-none">
                                              Wali: {cust.waliName}
                                            </span>
                                            {cust.hasPindahan && (
                                              <span className="text-[9px] font-bold px-1 py-0.2 rounded-none bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 border border-amber-300">
                                                📅 Pindahan ({cust.pindahanOrigDate || 'Kemarin'})
                                              </span>
                                            )}
                                          </div>
                                          <p className="text-[10px] text-gray-600 dark:text-gray-400 mt-0.5">
                                            🏠 {cust.santriRoom} {cust.santriClass ? `• Kelas ${cust.santriClass}` : ''}
                                          </p>
                                        </div>
                                      </div>

                                      {cust.phone && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const phone = cust.phone.replace(/^0/, '62');
                                            window.open(`https://wa.me/${phone}`, '_blank');
                                          }}
                                          className="text-green-600 hover:text-green-700 bg-green-50 hover:bg-green-100 dark:bg-green-900/30 p-1 rounded-none border border-green-300 dark:border-green-800 shrink-0"
                                          title="Hubungi Wali Santri"
                                        >
                                          <MessageCircle className="w-3 h-3" />
                                        </button>
                                      )}
                                    </div>

                                    {/* Customer's items from this store */}
                                    <div className="bg-gray-50 dark:bg-gray-800/60 p-1.5 rounded-none space-y-1 border border-gray-200 dark:border-gray-700 text-xs">
                                      {cust.items.map((it, idx) => (
                                        <div key={idx} className="flex justify-between items-start gap-1">
                                          <div className="min-w-0">
                                            <span className="font-bold text-gray-900 dark:text-white text-[11px]">
                                              {it.quantity}x {it.product?.name || 'Makanan'}
                                            </span>
                                            {it.notes && (
                                              <p className="text-[10px] text-amber-700 dark:text-amber-400 font-semibold flex items-center gap-1 mt-0.5">
                                                <span>📝</span>
                                                <span>{it.notes}</span>
                                              </p>
                                            )}
                                          </div>
                                          <span className="font-mono font-bold text-gray-900 dark:text-white shrink-0 text-[11px]">
                                            Rp {formatRupiah(it.subtotal || it.price || 0)}
                                          </span>
                                        </div>
                                      ))}
                                    </div>

                                    {/* Order IDs and Actions */}
                                    <div className="flex items-center justify-between pt-1 border-t border-gray-200 dark:border-gray-700 text-xs flex-wrap gap-1">
                                      <div className="flex items-center gap-1 flex-wrap">
                                        <span className="text-[10px] text-gray-500 font-medium">Order:</span>
                                        {cust.orders.map(o => (
                                          <span key={o.id} className="font-bold text-gray-800 dark:text-gray-200 bg-gray-100 dark:bg-gray-800 px-1 py-0.2 rounded-none text-[10px] font-mono">
                                            #{o.id} ({o.status})
                                          </span>
                                        ))}
                                      </div>

                                      <div className="flex items-center gap-1">
                                        {cust.orders.map(o => (
                                          <React.Fragment key={o.id}>
                                            {o.status === 'pending' && (!o.courier_id || o.courier_id !== currentUser?.id) && (
                                              <button
                                                type="button"
                                                onClick={() => takeOrderMutation.mutate(o.id)}
                                                disabled={takeOrderMutation.isPending}
                                                className="px-1.5 py-0.5 bg-green-700 hover:bg-green-800 text-white rounded-none text-[10px] font-bold flex items-center gap-1 shadow-xs"
                                              >
                                                <CheckCircle className="w-2.5 h-2.5" /> Ambil #{o.id}
                                              </button>
                                            )}
                                            {o.status === 'processing' && o.courier_id === currentUser?.id && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setSelectedOrder(o);
                                                  setUploadType('delivery');
                                                }}
                                                className="px-1.5 py-0.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-none text-[10px] font-bold flex items-center gap-1 shadow-xs"
                                              >
                                                <Camera className="w-2.5 h-2.5" /> + Bukti #{o.id}
                                              </button>
                                            )}
                                            {canTransferCustomOrder(o) && (
                                              <button
                                                type="button"
                                                onClick={() => setTransferOrder(o)}
                                                className="px-1.5 py-0.5 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 rounded-none text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                                                title="Oper / Pindah Kurir Pesanan Khusus"
                                              >
                                                <ArrowRightLeft className="w-2.5 h-2.5" /> Oper #{o.id}
                                              </button>
                                            )}
                                          </React.Fragment>
                                        ))}
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {canteen.customers.length === 0 && (
                            <div className="text-center py-3 text-xs text-gray-500 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700">
                              {activeVariant ? `Tidak ada santri yang memesan varian "${activeVariant}".` : 'Belum ada pemesan di toko ini.'}
                            </div>
                          )}
                        </div>

                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
        </>
        )}


      </div>

      {/* ======================================================== */}
      {/* UPLOAD PROOF MODAL (RECEIPT / DELIVERY PROOF) */}
      {/* ======================================================== */}
      {selectedOrder && createPortal(
        <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 overflow-y-auto">
          <div className="bg-white dark:bg-gray-900 rounded-none w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200 shadow-2xl my-auto border border-gray-300 dark:border-gray-700">
            <div className="flex justify-between items-center p-3 border-b border-gray-200 dark:border-gray-700">
              <h3 className="text-sm font-bold text-gray-900 dark:text-white">
                Upload Foto Bukti {selectedOrderGroup && selectedOrderGroup.length > 1 ? `Wadah (${selectedOrderGroup.length} Toko)` : `#${selectedOrder.id}`}
              </h3>
              <button onClick={handleCloseModal} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 p-1">
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="p-3 sm:p-4 space-y-3">
              {/* Type Switcher */}
              <div className="grid grid-cols-2 gap-1.5 bg-gray-100 dark:bg-gray-800 p-0.5 rounded-none border border-gray-200 dark:border-gray-700">
                <button
                  type="button"
                  onClick={() => setUploadType('purchase')}
                  className={`py-1.5 text-xs font-bold rounded-none transition-all flex items-center justify-center gap-1 ${
                    uploadType === 'purchase' 
                      ? 'bg-purple-700 text-white shadow-xs' 
                      : 'text-gray-600 dark:text-gray-400 hover:text-gray-900'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" /> Struk Kantin
                </button>
                <button
                  type="button"
                  onClick={() => setUploadType('delivery')}
                  className={`py-1.5 text-xs font-bold rounded-none transition-all flex items-center justify-center gap-1 ${
                    uploadType === 'delivery' 
                      ? 'bg-emerald-700 text-white shadow-xs' 
                      : 'text-gray-600 dark:text-gray-400 hover:text-gray-900'
                  }`}
                >
                  <Camera className="w-3.5 h-3.5" /> Bukti Serah Terima
                </button>
              </div>

              <p className="text-xs text-gray-600 dark:text-gray-300 leading-relaxed">
                Upload <span className="font-bold text-gray-900 dark:text-white">{uploadType === 'delivery' ? 'Bukti Serah Terima' : 'Struk Pembelian'}</span> untuk <span className="font-bold text-green-700 dark:text-green-400">{checkIsTeacherOrder(selectedOrder) ? (selectedOrder.user?.name || 'Guru') : (selectedOrder.recipient_santri_name || selectedOrder.user?.santri_name || selectedOrder.user?.name)}</span> ({checkIsTeacherOrder(selectedOrder) ? (selectedOrder.delivery_location || `Ruang Guru ${selectedOrder.user?.teacher_unit || ''}`) : (selectedOrder.recipient_santri_room || selectedOrder.user?.santri_room || 'Asrama')}).
              </p>

              {selectedOrderGroup && selectedOrderGroup.length > 1 && (
                <div className="bg-emerald-50 dark:bg-emerald-950/40 p-2 rounded-none border border-emerald-300 dark:border-emerald-800 text-[11px] text-emerald-900 dark:text-emerald-200">
                  📦 <strong>Paket Gabungan ({selectedOrderGroup.length} Toko):</strong> Foto yang diunggah akan otomatis disimpan untuk seluruh pesanan toko dalam wadah ini ({selectedOrderGroup.map(o => o.canteen?.name).filter(Boolean).join(', ')}).
                </div>
              )}

              {/* CURRENTLY SAVED PHOTOS FOR THIS TYPE */}
              {(() => {
                const currentField = uploadType === 'delivery' ? 'proof_of_delivery' : 'proof_of_purchase';
                const currentPhotos = Array.isArray(selectedOrder[currentField]) 
                  ? selectedOrder[currentField] 
                  : (selectedOrder[currentField] ? [selectedOrder[currentField]] : []);
                
                if (currentPhotos.length === 0) return null;

                return (
                  <div className="bg-gray-50 dark:bg-gray-800/60 p-2.5 rounded-none border border-gray-200 dark:border-gray-700 space-y-1.5">
                    <span className="text-xs font-bold text-gray-700 dark:text-gray-300">
                      Berkas Tersimpan ({currentPhotos.length}):
                    </span>
                    <div className="grid grid-cols-3 gap-1.5 max-h-36 overflow-y-auto">
                      {currentPhotos.map((path, idx) => {
                        const fileType = getFileType(path);
                        const isImg = fileType === 'image';

                        return (
                          <div key={idx} className="relative aspect-square rounded-none overflow-hidden border border-gray-300 dark:border-gray-600 bg-black/10 flex items-center justify-center group">
                            {isImg ? (
                              <img src={getStorageUrl(path)} alt={`Saved ${idx + 1}`} className="w-full h-full object-cover" />
                            ) : (
                              <div className="flex flex-col items-center justify-center p-1 text-center text-gray-600 dark:text-gray-300">
                                <FileText className="w-5 h-5" />
                                <span className="text-[9px] font-mono mt-0.5 uppercase truncate max-w-full px-1">{fileType}</span>
                              </div>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                if (window.confirm('Hapus berkas ini dari database?')) {
                                  deleteProofMutation.mutate({ id: selectedOrder.id, type: currentField, path });
                                }
                              }}
                              className="absolute top-1 right-1 bg-red-600 hover:bg-red-700 text-white p-1 rounded-none shadow-md transition-transform active:scale-95 z-10"
                              title="Hapus berkas ini"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
              
              {/* NEW PREVIEWS */}
              <div className="space-y-2">
                {photoFiles.length > 0 && (
                  <div className="border border-dashed border-green-500 bg-green-50/50 dark:bg-green-900/10 rounded-none p-2.5">
                    <p className="text-xs font-bold text-gray-700 dark:text-gray-300 mb-1.5">
                      Berkas Baru Dipilih ({photoFiles.length}):
                    </p>
                    <div className="grid grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
                      {photoFiles.map((file, idx) => {
                        const isImg = isImageFile(file);
                        const isPdf = isPdfFile(file);
                        const isHeif = isHeifFile(file);

                        return (
                          <div key={idx} className="relative rounded-none overflow-hidden border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-1.5 flex flex-col justify-between group shadow-xs">
                            {isImg ? (
                              <div className="aspect-video w-full rounded-none overflow-hidden bg-black/5 mb-1">
                                <img src={URL.createObjectURL(file)} alt={`Preview ${idx + 1}`} className="w-full h-full object-cover" />
                              </div>
                            ) : (
                              <div className="aspect-video w-full rounded-none bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/40 flex flex-col items-center justify-center text-blue-600 dark:text-blue-400 mb-1">
                                <FileText className="w-5 h-5" />
                                <span className="text-[10px] font-mono font-bold mt-0.5 uppercase">
                                  {isPdf ? 'PDF' : isHeif ? 'HEIF' : file.name.split('.').pop() || 'FILE'}
                                </span>
                              </div>
                            )}

                            <div className="pr-5">
                              <p className="text-xs font-semibold text-gray-800 dark:text-gray-200 truncate" title={file.name}>
                                {file.name}
                              </p>
                              <p className="text-[10px] text-gray-400 font-mono flex items-center gap-1">
                                <span>{formatFileSize(file.size)}</span>
                                {file.originalSize && file.originalSize > file.size && (
                                  <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                                    (Hemat {Math.round((1 - file.size / file.originalSize) * 100)}%)
                                  </span>
                                )}
                              </p>
                            </div>

                            <button
                              type="button"
                              onClick={(e) => handleRemoveNewPhoto(idx, e)}
                              className="absolute top-1 right-1 bg-red-600 hover:bg-red-700 text-white p-1 rounded-none shadow-md transition-transform active:scale-95 z-10"
                              title="Hapus"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => document.getElementById('cameraInput').click()}
                    className="flex flex-col items-center justify-center gap-1 p-2.5 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-none hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                  >
                    <div className="w-7 h-7 bg-blue-100 dark:bg-blue-900/30 text-blue-600 rounded-none flex items-center justify-center">
                      <Camera className="w-3.5 h-3.5" />
                    </div>
                    <span className="text-[11px] font-bold text-gray-700 dark:text-gray-300">Kamera Langsung</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => document.getElementById('galleryInput').click()}
                    className="flex flex-col items-center justify-center gap-1 p-2.5 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-none hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                  >
                    <div className="w-7 h-7 bg-purple-100 dark:bg-purple-900/30 text-purple-600 rounded-none flex items-center justify-center">
                      <ImageIcon className="w-3.5 h-3.5" />
                    </div>
                    <span className="text-[11px] font-bold text-gray-700 dark:text-gray-300">Pilih Galeri</span>
                  </button>
                </div>

                <input 
                  id="cameraInput"
                  type="file" 
                  accept="image/*"
                  capture="environment"
                  onChange={handleFileChange} 
                  className="hidden"
                />
                <input 
                  id="galleryInput"
                  type="file" 
                  accept="image/*,.heic,.heif"
                  multiple
                  onChange={handleFileChange} 
                  className="hidden"
                />
              </div>
            </div>
            
            <div className="p-3 sm:p-4 pt-0 flex gap-2">
              <button 
                onClick={handleCloseModal}
                className="flex-1 py-2 rounded-none font-bold text-gray-600 bg-gray-100 dark:bg-gray-800 dark:text-gray-300 hover:bg-gray-200 transition-colors text-xs border border-gray-300 dark:border-gray-700"
              >
                Batal
              </button>
              <button 
                type="button"
                onClick={handleSubmitProof}
                disabled={photoFiles.length === 0 || uploadProofMutation.isPending || isCompressing}
                className={`flex-[2] py-2 rounded-none font-bold text-white disabled:opacity-50 transition-colors flex justify-center items-center gap-1.5 text-xs ${
                  uploadType === 'delivery' ? 'bg-emerald-700 hover:bg-emerald-800' : 'bg-purple-700 hover:bg-purple-800'
                }`}
              >
                {uploadProofMutation.isPending || isCompressing ? (
                  <span className="flex items-center gap-1.5">
                    <span className="animate-spin rounded-full h-3.5 w-3.5 border-2 border-white border-t-transparent inline-block"></span>
                    <span>{isCompressing ? 'Mengompresi...' : 'Mengunggah...'}</span>
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{`Simpan Berkas (${photoFiles.length})`}</span>
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ======================================================== */}
      {/* FULL SCREEN PHOTO / DOCUMENT VIEWER MODAL */}
      {/* ======================================================== */}
      {selectedProofs.length > 0 && createPortal(
        <div className="fixed inset-0 z-[110] bg-black/95 flex flex-col animate-in fade-in duration-200">
          <div className="flex justify-between items-center px-3 py-2 bg-black/80 shrink-0 border-b border-gray-800">
            <span className="text-white font-bold text-xs flex items-center gap-2">
              <FileText className="w-3.5 h-3.5 text-green-400" />
              Berkas Bukti ({selectedProofs.length})
            </span>
            <button 
              onClick={() => setSelectedProofs([])}
              className="w-7 h-7 bg-white/10 rounded-none flex items-center justify-center text-white hover:bg-white/20 active:scale-95 transition-all"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          
          <div className="flex-1 overflow-y-auto flex flex-col items-center gap-3 p-3 pb-10">
            {selectedProofs.map((proof, idx) => {
              const displayUrl = getStorageUrl(proof);
              const fileType = getFileType(displayUrl);
              const fileName = getFileNameFromPath(proof);

              if (fileType === 'pdf') {
                return (
                  <div key={idx} className="w-full max-w-2xl bg-gray-900 border border-gray-800 rounded-none p-3 flex flex-col items-center gap-2.5 shadow-xl">
                    <div className="w-full flex items-center justify-between text-xs text-gray-400 border-b border-gray-800 pb-1.5">
                      <span className="font-semibold text-white flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-red-400" /> Bukti {idx + 1}: {fileName}
                      </span>
                      <span className="px-1.5 py-0.2 bg-red-900/40 text-red-300 rounded-none font-mono text-[10px]">PDF</span>
                    </div>
                    <iframe 
                      src={displayUrl} 
                      title={`Bukti PDF ${idx + 1}`} 
                      className="w-full h-[55vh] rounded-none bg-white border border-gray-700" 
                    />
                    <a
                      href={displayUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full py-2 px-3 bg-green-700 hover:bg-green-800 active:scale-98 text-white rounded-none text-xs font-bold flex items-center justify-center gap-2 transition-all shadow-md"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Buka / Unduh Dokumen PDF
                    </a>
                  </div>
                );
              }

              if (fileType === 'image') {
                return (
                  <div key={idx} className="w-full max-w-lg bg-gray-900 border border-gray-800 rounded-none p-2 flex flex-col items-center gap-1.5">
                    <div className="w-full flex items-center justify-between px-1 text-xs text-gray-400">
                      <span className="font-medium">Bukti {idx + 1} dari {selectedProofs.length}</span>
                      <button 
                        type="button"
                        onClick={() => openFullResolutionMedia(displayUrl, `Bukti ${idx + 1}`)} 
                        className="text-green-400 hover:text-green-300 flex items-center gap-1 text-[11px] cursor-pointer bg-transparent border-0 p-0 font-medium"
                      >
                        Buka Penuh <ExternalLink className="w-3 h-3" />
                      </button>
                    </div>
                    <img 
                      src={displayUrl}
                      alt={`Foto ${idx + 1}`}
                      className="w-full rounded-none shadow-2xl object-contain bg-black/40"
                      style={{ maxHeight: '75vh' }}
                    />
                  </div>
                );
              }

              // HEIF / Document / Other
              return (
                <div key={idx} className="w-full max-w-lg bg-gray-900 border border-gray-800 rounded-none p-4 flex flex-col items-center gap-3 text-center shadow-xl">
                  <div className="w-12 h-12 rounded-none bg-green-950/60 border border-green-800/50 flex items-center justify-center text-green-400">
                    <FileText className="w-6 h-6" />
                  </div>
                  <div>
                    <p className="text-white font-bold text-xs break-all">{fileName}</p>
                    <p className="text-gray-400 text-[10px] mt-0.5">Berkas Bukti #{idx + 1}</p>
                  </div>
                  <a
                    href={proof}
                    target="_blank"
                    download
                    rel="noopener noreferrer"
                    className="w-full py-2 px-3 bg-green-700 hover:bg-green-800 active:scale-98 text-white rounded-none text-xs font-bold flex items-center justify-center gap-2 transition-all shadow-md"
                  >
                    <Download className="w-3.5 h-3.5" /> Unduh / Buka Berkas
                  </a>
                </div>
              );
            })}
          </div>
        </div>,
        document.body
      )}

      {/* ======================================================== */}
      {/* CONFIRMATION MODAL FOR COMPLETING ORDER */}
      {/* ======================================================== */}
      {confirmCompleteOrder && createPortal(
        <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 overflow-y-auto">
          <div className="bg-white dark:bg-gray-900 rounded-none w-full max-w-sm overflow-hidden animate-in zoom-in-95 duration-200 shadow-2xl p-4 text-center space-y-2.5 my-auto border border-gray-300 dark:border-gray-700">
            {(() => {
              const hasProof = confirmCompleteOrder.isBundle
                ? confirmCompleteOrder.bundleOrders?.some(o => (o.proof_of_purchase?.length > 0 || o.proof_of_delivery?.length > 0))
                : (confirmCompleteOrder.proof_of_purchase?.length > 0 || confirmCompleteOrder.proof_of_delivery?.length > 0);

              return !hasProof ? (
                <div className="w-10 h-10 bg-amber-100 dark:bg-amber-900/30 text-amber-600 rounded-none flex items-center justify-center mx-auto border border-amber-300">
                  <AlertCircle className="w-5 h-5" />
                </div>
              ) : (
                <div className="w-10 h-10 bg-green-100 dark:bg-green-900/30 text-green-600 rounded-none flex items-center justify-center mx-auto border border-green-300">
                  <CheckCircle className="w-5 h-5" />
                </div>
              );
            })()}
            
            <h3 className="text-sm font-bold text-gray-900 dark:text-white">
              {confirmCompleteOrder.isBundle 
                ? `Selesaikan Paket Wadah (${confirmCompleteOrder.bundleOrders?.length} Toko)?` 
                : `Selesaikan Pesanan #${confirmCompleteOrder.id}?`}
            </h3>
            
            {(() => {
              const hasProof = confirmCompleteOrder.isBundle
                ? confirmCompleteOrder.bundleOrders?.some(o => (o.proof_of_purchase?.length > 0 || o.proof_of_delivery?.length > 0))
                : (confirmCompleteOrder.proof_of_purchase?.length > 0 || confirmCompleteOrder.proof_of_delivery?.length > 0);

              if (!hasProof) {
                return (
                  <p className="text-[11px] text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 p-2 rounded-none border border-amber-200 dark:border-amber-800 text-left font-medium">
                    ⚠️ <strong>Perhatian:</strong> Anda belum mengunggah foto struk ataupun bukti serah terima santri. Pastikan pesanan benar-benar sudah diserahkan.
                  </p>
                );
              }

              return (
                <p className="text-xs text-gray-600 dark:text-gray-300">
                  Pesanan atas nama <strong className="text-gray-900 dark:text-white">{confirmCompleteOrder.recipient_santri_name || confirmCompleteOrder.user?.santri_name || confirmCompleteOrder.user?.name}</strong>
                  {confirmCompleteOrder.isBundle ? ` (${confirmCompleteOrder.bundleOrders?.map(o => o.canteen?.name).filter(Boolean).join(', ')})` : ''} akan ditandai selesai.
                </p>
              );
            })()}

            <div className="flex gap-2 pt-1">
              <button 
                onClick={() => setConfirmCompleteOrder(null)}
                className="flex-1 py-1.5 rounded-none font-bold text-gray-600 bg-gray-100 dark:bg-gray-800 dark:text-gray-300 hover:bg-gray-200 transition-colors text-xs border border-gray-300 dark:border-gray-700"
              >
                Batal
              </button>
              <button 
                onClick={() => {
                  markCompleteMutation.mutate(confirmCompleteOrder.orderIds || confirmCompleteOrder.id);
                  setConfirmCompleteOrder(null);
                }}
                className="flex-1 py-1.5 rounded-none font-bold text-white bg-green-700 hover:bg-green-800 transition-colors text-xs shadow-xs"
              >
                Ya, Selesaikan!
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ======================================================== */}
      {/* CONFIRMATION MODAL FOR CANCELLING ORDER (COURIER) */}
      {/* ======================================================== */}
      {confirmCancelOrder && createPortal(
        <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 overflow-y-auto">
          <div className="bg-white dark:bg-gray-900 rounded-none w-full max-w-sm overflow-hidden animate-in zoom-in-95 duration-200 shadow-2xl p-4 text-center space-y-2.5 my-auto border border-gray-300 dark:border-gray-700">
            <div className="w-10 h-10 bg-red-100 dark:bg-red-900/30 text-red-600 rounded-none flex items-center justify-center mx-auto border border-red-300">
              <AlertCircle className="w-5 h-5" />
            </div>
            
            <h3 className="text-sm font-bold text-gray-900 dark:text-white">
              Batalkan Pesanan #{confirmCancelOrder.id}?
            </h3>
            
            <p className="text-xs text-gray-600 dark:text-gray-300">
              Pesanan atas nama <strong>{confirmCancelOrder.recipient_santri_name || confirmCancelOrder.user?.santri_name || confirmCancelOrder.user?.name}</strong> akan diubah statusnya menjadi <strong className="text-red-600">Dibatalkan</strong>.
            </p>

            <div className="flex gap-2 pt-1">
              <button 
                onClick={() => setConfirmCancelOrder(null)}
                disabled={courierCancelOrderMutation.isPending}
                className="flex-1 py-1.5 rounded-none font-bold text-gray-600 bg-gray-100 dark:bg-gray-800 dark:text-gray-300 hover:bg-gray-200 transition-colors text-xs border border-gray-300 dark:border-gray-700"
              >
                Batal
              </button>
              <button 
                onClick={() => courierCancelOrderMutation.mutate(confirmCancelOrder.id)}
                disabled={courierCancelOrderMutation.isPending}
                className="flex-1 py-1.5 rounded-none font-bold text-white bg-red-700 hover:bg-red-800 transition-colors text-xs shadow-xs disabled:opacity-50 flex items-center justify-center gap-1.5"
              >
                {courierCancelOrderMutation.isPending ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    Membatalkan...
                  </>
                ) : (
                  <>
                    <X className="w-3.5 h-3.5" /> Ya, Batalkan!
                  </>
                )}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
      {/* MODAL OPER / PINDAH KURIR PESANAN KHUSUS */}
      <TransferCourierModal
        isOpen={Boolean(transferOrder)}
        order={transferOrder}
        currentUser={currentUser}
        onClose={() => setTransferOrder(null)}
      />
      {/* MODAL CETAK STRUK THERMAL IWARE */}
      <ThermalReceiptModal
        isOpen={receiptModalConfig.isOpen}
        onClose={() => setReceiptModalConfig(prev => ({ ...prev, isOpen: false }))}
        mode={receiptModalConfig.mode}
        order={receiptModalConfig.order}
        orders={receiptModalConfig.orders}
        courierName={currentUser?.name || 'Petugas Kurir'}
        title={receiptModalConfig.title}
      />
    </div>
  );
}
