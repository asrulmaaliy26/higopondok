import React, { useState, useRef, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  Search,
  MapPin,
  Store,
  ShoppingCart,
  ChevronRight,
  UtensilsCrossed,
  Plus,
  Minus,
  Check,
  Star,
  Clock,
  Sparkles,
  BookOpen,
  LogIn,
  User,
  Coffee,
  ShoppingBag,
  ArrowRight,
  ShieldCheck,
  Bike,
  Ticket,
  Activity,
  Bot
} from 'lucide-react';
import toast from 'react-hot-toast';
import axios, { getStorageUrl } from '../../lib/axios';
import { useAuthStore } from '../../store/authStore';
import { useCartStore } from '../../store/cartStore';
import { usePwaStore } from '../../store/pwaStore';
import AppImage from '../../components/common/AppImage';
import PromoBannerCarousel from '../../components/common/PromoBannerCarousel';
import ThemeToggle from '../../components/ui/ThemeToggle';
import PublicBottomNav from '../../components/layout/mobile/PublicBottomNav';
import { ProductOptionModal } from '../../components/modals/ProductOptionModal';
import EventPopupModal from '../../components/common/EventPopupModal';

const hasVariants = (product) => {
  const cfg = product?.variant_config;
  if (!cfg) return false;
  return !!(
    cfg.spicy?.enabled ||
    cfg.temperature?.enabled ||
    cfg.portion?.enabled ||
    cfg.sugar?.enabled ||
    (cfg.custom?.enabled && cfg.custom?.groups?.length > 0)
  );
};

export default function Home() {
  const navigate = useNavigate();
  const token = useAuthStore((state) => state.token);
  const user = useAuthStore((state) => state.user);
  const { isStandalone, installApp } = usePwaStore();

  const { cart, addItem, removeItem, getCanteenItems, getTotalItems } = useCartStore();
  const totalCartItems = getTotalItems();

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('semua');
  const [selectedOptionProduct, setSelectedOptionProduct] = useState(null);
  const [selectedOptionCanteen, setSelectedOptionCanteen] = useState(null);
  const [isOptionModalOpen, setIsOptionModalOpen] = useState(false);

  // 1. Fetch Banners (Approved)
  const { data: banners = [], isLoading: loadingBanners } = useQuery({
    queryKey: ['canteen-banners'],
    queryFn: async () => {
      const res = await axios.get('/banners');
      return res.data || [];
    }
  });

  // 2. Fetch Canteens with products
  const { data: canteens = [], isLoading: loadingCanteens } = useQuery({
    queryKey: ['canteens'],
    queryFn: async () => {
      const res = await axios.get('/canteens');
      return res.data.data || res.data || [];
    }
  });

  // Flatten popular products across open canteens
  const allProducts = React.useMemo(() => {
    if (!Array.isArray(canteens)) return [];
    const list = [];
    canteens.forEach((canteen) => {
      if (Array.isArray(canteen.products)) {
        canteen.products.forEach((prod) => {
          list.push({
            ...prod,
            canteen
          });
        });
      }
    });
    return list;
  }, [canteens]);

  // Filter canteens
  const filteredCanteens = React.useMemo(() => {
    if (!Array.isArray(canteens)) return [];
    return canteens.filter((c) => {
      const matchSearch =
        !searchQuery ||
        c.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (c.description && c.description.toLowerCase().includes(searchQuery.toLowerCase()));

      if (!matchSearch) return false;

      if (selectedCategory === 'buka') {
        return Boolean(c.is_open);
      }
      return true;
    });
  }, [canteens, searchQuery, selectedCategory]);

  // Filter products by search & category
  const filteredProducts = React.useMemo(() => {
    return allProducts.filter((p) => {
      const matchSearch =
        !searchQuery ||
        p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (p.description && p.description.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (p.canteen?.name && p.canteen.name.toLowerCase().includes(searchQuery.toLowerCase()));

      if (!matchSearch) return false;

      if (selectedCategory === 'makanan') {
        if (p.category && p.category.toLowerCase().includes('makan')) return true;
        const text = (p.name + ' ' + (p.description || '')).toLowerCase();
        return text.includes('nasi') || text.includes('mie') || text.includes('ayam') || text.includes('soto') || text.includes('makan') || text.includes('geprek');
      }
      if (selectedCategory === 'minuman') {
        if (p.category && p.category.toLowerCase().includes('minum')) return true;
        const text = (p.name + ' ' + (p.description || '')).toLowerCase();
        return text.includes('es') || text.includes('teh') || text.includes('kopi') || text.includes('jus') || text.includes('susu') || text.includes('air') || text.includes('drink');
      }
      if (selectedCategory === 'snack') {
        if (p.category && p.category.toLowerCase().includes('snack')) return true;
        const text = (p.name + ' ' + (p.description || '')).toLowerCase();
        return text.includes('snack') || text.includes('roti') || text.includes('keripik') || text.includes('gorengan') || text.includes('camilan');
      }
      return true;
    });
  }, [allProducts, searchQuery, selectedCategory]);

  const handleAddToCart = (canteen, product) => {
    if (hasVariants(product)) {
      setSelectedOptionCanteen(canteen);
      setSelectedOptionProduct(product);
      setIsOptionModalOpen(true);
      return;
    }
    addItem(canteen, product);
    toast.success(`${product.name} dimasukkan ke keranjang`, {
      duration: 1800,
      position: 'bottom-center'
    });
  };

  const handleConfirmVariant = ({ quantity, options, notes, extraPrice, variantKey }) => {
    if (!selectedOptionProduct || !selectedOptionCanteen) return;
    addItem(selectedOptionCanteen, selectedOptionProduct, quantity, { variantKey, extraPrice, labels: options }, notes);
    toast.success(`${selectedOptionProduct.name} dimasukkan ke keranjang`, {
      duration: 1800,
      position: 'bottom-center'
    });
    setIsOptionModalOpen(false);
    setSelectedOptionProduct(null);
    setSelectedOptionCanteen(null);
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-gray-950 font-sans pb-28 selection:bg-green-200">
      {/* 1. TOP HEADER NAVIGATION (Compact & Flat Sharp) */}
      <header className="sticky top-0 z-40 bg-white/95 dark:bg-gray-900/95 backdrop-blur-md border-b border-gray-200 dark:border-gray-800">
        <div className="max-w-5xl mx-auto px-3 sm:px-4 h-14 flex items-center justify-between gap-2">
          {/* Logo & Brand */}
          <Link to="/" className="flex items-center gap-2 shrink-0">
            <img src="/logo-transparent.png" alt="HiGO" className="h-8 w-8 object-contain" />
            <div>
              <span className="font-black text-lg text-gray-900 dark:text-white tracking-tight">
                Hi<span className="text-green-600">GO</span> <span className="font-semibold text-sm text-gray-600 dark:text-gray-300">Pondok</span>
              </span>
              <p className="text-[10px] text-gray-500 dark:text-gray-400 leading-none font-medium hidden sm:block">
                Kantin & Jajanan Al-Mannan
              </p>
            </div>
          </Link>

          {/* Room Location Bar (Santri / Guest) */}
          <div className="hidden md:flex items-center gap-1.5 px-3 py-1 bg-green-50 dark:bg-green-950/40 border border-green-200 dark:border-green-800 text-xs font-semibold text-green-800 dark:text-green-300">
            <MapPin className="w-3.5 h-3.5 text-green-600 shrink-0" />
            <span className="truncate max-w-[200px]">
              {user?.santri_room ? `Kamar: ${user.santri_room}` : 'Pesantren Al-Mannan'}
            </span>
          </div>

          {/* Right Action Icons */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            <ThemeToggle size="sm" />

            {/* Cart Button */}
            <Link
              to="/keranjang"
              className="relative p-2 text-gray-700 hover:text-green-600 dark:text-gray-300 dark:hover:text-green-400 border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-800 transition-colors"
              title="Keranjang Belanja"
            >
              <ShoppingCart className="w-4 h-4" />
              {totalCartItems > 0 && (
                <span className="absolute -top-1.5 -right-1.5 bg-green-600 text-white font-mono text-[10px] font-black w-4 h-4 flex items-center justify-center border border-white dark:border-gray-900 leading-none">
                  {totalCartItems > 99 ? '99+' : totalCartItems}
                </span>
              )}
            </Link>

            {/* Auth CTA */}
            {token ? (
              <Link
                to="/dashboard"
                className="bg-green-600 hover:bg-green-700 text-white text-xs font-bold px-3 py-2 rounded-none transition-colors shadow-sm flex items-center gap-1.5"
              >
                <User className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{user?.name ? user.name.split(' ')[0] : 'Akun'}</span>
                <span className="sm:hidden">Dashboard</span>
              </Link>
            ) : (
              <div className="flex items-center gap-1">
                <Link
                  to="/login"
                  className="bg-green-600 hover:bg-green-700 text-white text-xs font-bold px-3 py-2 rounded-none transition-colors shadow-sm flex items-center gap-1"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Masuk</span>
                </Link>
                <Link
                  to="/register"
                  className="hidden sm:inline-block border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 text-xs font-semibold px-2.5 py-2 rounded-none transition-colors"
                >
                  Daftar
                </Link>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* 2. SUB-BANNER / INFO STATUS PENGANTARAN (ala Lokasi Pengantaran Gojek) */}
      <div className="bg-green-700 dark:bg-green-950 text-white px-3 py-2 text-xs border-b border-green-800">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-2">
          <Link
            to={token ? "/dashboard/profile" : "/login"}
            className="flex items-center gap-2 overflow-hidden truncate hover:opacity-90 transition-opacity"
          >
            <span className="px-1.5 py-0.5 bg-green-800 text-[10px] font-bold uppercase tracking-wider shrink-0 flex items-center gap-1">
              <MapPin className="w-3 h-3 text-green-300" />
              Antar ke
            </span>
            <span className="truncate text-green-100 font-medium">
              {user?.santri_room
                ? `Kamar ${user.santri_room} • ${user.santri_name || user.name}`
                : 'Pilih Kamar / Asrama Santri Al-Mannan'}
            </span>
          </Link>
          <Link
            to={token ? "/dashboard/profile" : "/login"}
            className="text-[11px] underline font-bold shrink-0 text-white hover:text-green-200"
          >
            {token ? 'Ubah' : 'Masuk'}
          </Link>
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-3 sm:px-4 pt-3.5 space-y-3.5">
        {/* 3. SEARCH INPUT (Flat Sharp & High Density ala GoFood di Foto 5) */}
        <div className="relative">
          <div className="bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 px-3 py-2.5 flex items-center gap-2 shadow-xs">
            <Search className="w-4 h-4 text-gray-400 shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Lagi mau jajan apa hari ini di pondok? (Cari menu / kantin...)"
              className="flex-1 bg-transparent text-xs sm:text-sm outline-none text-gray-800 dark:text-gray-100 placeholder-gray-400"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-xs text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 px-1 font-bold cursor-pointer"
              >
                ✕
              </button>
            ) : (
              <UtensilsCrossed className="w-4 h-4 text-green-600 shrink-0" />
            )}
          </div>
        </div>

        {/* 4. PROMO BANNER CAROUSEL (Focused in Center with Left & Right Peek, Widescreen) */}
        <PromoBannerCarousel
          banners={banners}
          isLoading={loadingBanners}
          heightClass="h-40 sm:h-52 md:h-56"
          mobileRatio={0.92}
          tabletRatio={0.88}
          desktopRatio={0.82}
          onBannerClick={(banner) => {
            if (banner?.canteen_id) {
              navigate({ to: '/kantin/$canteenId', params: { canteenId: String(banner.canteen_id) } });
            }
          }}
        />

        {/* 5. SHORTCUT LAYANAN 4 KOLOM (ala Gojek di Foto 4 & 5) */}
        <div className="grid grid-cols-4 gap-2 pt-0.5">
          <button
            type="button"
            onClick={() => navigate({ to: '/kantin', search: { category: 'makanan' } })}
            className="flex flex-col items-center justify-center p-2.5 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 hover:border-green-500 transition-all cursor-pointer group"
          >
            <div className="w-10 h-10 bg-red-50 dark:bg-red-950/50 text-red-600 flex items-center justify-center mb-1 text-lg group-hover:scale-105 transition-transform">
              🍜
            </div>
            <span className="text-[11px] font-bold text-gray-900 dark:text-white">Makanan</span>
            <span className="text-[9px] text-green-700 dark:text-green-400 font-semibold font-mono">HiFood</span>
          </button>

          <button
            type="button"
            onClick={() => navigate({ to: '/kantin', search: { category: 'minuman' } })}
            className="flex flex-col items-center justify-center p-2.5 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 hover:border-green-500 transition-all cursor-pointer group"
          >
            <div className="w-10 h-10 bg-blue-50 dark:bg-blue-950/50 text-blue-600 flex items-center justify-center mb-1 text-lg group-hover:scale-105 transition-transform">
              🥤
            </div>
            <span className="text-[11px] font-bold text-gray-900 dark:text-white">Minuman</span>
            <span className="text-[9px] text-blue-600 dark:text-blue-400 font-semibold font-mono">Segar</span>
          </button>

          <button
            type="button"
            onClick={() => navigate({ to: '/kantin', search: { category: 'snack' } })}
            className="flex flex-col items-center justify-center p-2.5 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 hover:border-green-500 transition-all cursor-pointer group"
          >
            <div className="w-10 h-10 bg-amber-50 dark:bg-amber-950/50 text-amber-600 flex items-center justify-center mb-1 text-lg group-hover:scale-105 transition-transform">
              🍿
            </div>
            <span className="text-[11px] font-bold text-gray-900 dark:text-white">Camilan</span>
            <span className="text-[9px] text-amber-600 dark:text-amber-400 font-semibold font-mono">Snack</span>
          </button>

          <button
            type="button"
            onClick={() => navigate({ to: '/kantin', search: { category: 'semua' } })}
            className="flex flex-col items-center justify-center p-2.5 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 hover:border-green-500 transition-all cursor-pointer group"
          >
            <div className="w-10 h-10 bg-green-50 dark:bg-green-950/50 text-green-600 flex items-center justify-center mb-1 text-lg group-hover:scale-105 transition-transform">
              🏪
            </div>
            <span className="text-[11px] font-bold text-gray-900 dark:text-white">Semua Toko</span>
            <span className="text-[9px] text-green-700 dark:text-green-400 font-semibold font-mono">Kantin</span>
          </button>
        </div>

        {/* 5.1 BANNER PESANAN KHUSUS / TITIP BELI 24 JAM */}
        <div
          onClick={() => navigate({ to: '/kantin', search: { open_custom: 'true' } })}
          className="flex items-center justify-between p-2.5 sm:p-3 bg-purple-700 hover:bg-purple-800 text-white border border-purple-800 shadow-2xs cursor-pointer transition-all active:scale-[0.99] group"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 bg-purple-800 border border-purple-600 flex items-center justify-center shrink-0 text-base shadow-inner">
              <Sparkles className="w-4 h-4 text-purple-200" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-extrabold text-xs sm:text-sm tracking-tight text-white truncate">
                  Pesanan Khusus / Titip Beli
                </span>
                <span className="px-1.5 py-0.2 bg-purple-900 border border-purple-500 text-purple-200 text-[9px] font-mono font-bold">
                  Buka 24 Jam
                </span>
              </div>
              <p className="text-[10px] sm:text-[11px] text-purple-200 leading-tight mt-0.5 truncate">
                Titip belanja barang di luar menu, pesan kapan saja diantar jam kurir (17:00–21:00)
              </p>
            </div>
          </div>
          <span className="text-xs font-black text-purple-200 group-hover:translate-x-0.5 transition-transform shrink-0 ml-2">
            Pesan ➔
          </span>
        </div>

        {/* 6. AI SMART ORDERING BANNER CARD */}
        <Link
          to={token ? "/dashboard/pesan-chat" : "/login"}
          search={!token ? { redirect: '/dashboard/pesan-chat' } : undefined}
          onClick={!token ? () => {
            toast('Silakan login terlebih dahulu untuk menggunakan Asisten AI.', {
              icon: '🔒',
              id: 'login-required-ai-home',
            });
          } : undefined}
          className="flex items-center justify-between p-3 bg-gradient-to-r from-emerald-800 via-green-700 to-teal-800 text-white border border-green-700 shadow-sm cursor-pointer hover:opacity-95 transition-all group"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 bg-white text-green-700 flex items-center justify-center font-bold shrink-0 shadow-xs group-hover:scale-105 transition-transform">
              <Bot className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-black uppercase tracking-tight">Chat Asisten Belanja AI</span>
                <span className="px-1 py-0.2 bg-emerald-400 text-gray-900 text-[9px] font-black uppercase font-mono">Baru</span>
              </div>
              <p className="text-[11px] text-green-100 leading-tight mt-0.5">
                Cukup ketik santai seperti chat WA, AI langsung buatkan pesanan ke kamarmu!
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 bg-white/20 hover:bg-white/30 px-2 py-1.5 text-[11px] font-bold shrink-0 transition-colors">
            <span>Chat</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </div>
        </Link>

        {/* 7. VOUCHER PROMO STRIP (ala Gojek Banner di Foto 4) */}
        <Link
          to="/vouchers"
          className="flex items-center justify-between p-2.5 bg-gradient-to-r from-green-700 via-emerald-600 to-green-800 text-white border border-green-800 shadow-xs cursor-pointer hover:opacity-95 transition-opacity"
        >
          <div className="flex items-center gap-2">
            <span className="text-base">🎟️</span>
            <div>
              <p className="text-xs font-bold leading-tight">Kupon Diskon Ongkir & Layanan Santri</p>
              <p className="text-[10px] text-green-200 leading-tight">Hemat biaya admin dan potongan harga tiap hari</p>
            </div>
          </div>
          <div className="flex items-center gap-1 text-[11px] font-bold shrink-0 bg-white/20 px-2 py-1">
            <span>Klaim</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </div>
        </Link>

        {/* 7. KATEGORI FILTER TABS (Beautified) */}
        <div className="flex items-center gap-1.5 overflow-x-auto hide-scrollbar pb-1 text-xs">
          {[
            { id: 'semua', label: 'Semua Menu', icon: Store, iconColor: 'text-emerald-500 dark:text-emerald-400' },
            { id: 'buka', label: 'Kantin Buka', icon: Clock, iconColor: 'text-green-500 dark:text-green-400', isLive: true },
            { id: 'makanan', label: 'Makanan Berat', icon: UtensilsCrossed, iconColor: 'text-amber-500 dark:text-amber-400' },
            { id: 'minuman', label: 'Minuman Segar', icon: Coffee, iconColor: 'text-sky-500 dark:text-sky-400' },
            { id: 'snack', label: 'Snack & Camilan', icon: Sparkles, iconColor: 'text-rose-500 dark:text-rose-400' }
          ].map((cat) => {
            const Icon = cat.icon;
            const isActive = selectedCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                className={`flex items-center gap-1.5 px-3 py-1.5 shrink-0 text-xs font-black uppercase tracking-wider border rounded-none transition-all cursor-pointer select-none active:scale-[0.98] ${
                  isActive
                    ? 'bg-green-600 text-white border-green-500 shadow-sm shadow-green-900/30 ring-1 ring-green-400/50'
                    : 'bg-white dark:bg-gray-900/95 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-800 hover:border-green-500/60 hover:bg-gray-50 dark:hover:bg-gray-800/90 hover:text-green-600 dark:hover:text-green-400'
                }`}
              >
                {cat.isLive && (
                  <span className="relative flex h-2 w-2">
                    <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${isActive ? 'bg-white' : 'bg-green-400'}`} />
                    <span className={`relative inline-flex rounded-full h-2 w-2 ${isActive ? 'bg-white' : 'bg-green-500'}`} />
                  </span>
                )}
                <Icon className={`w-3.5 h-3.5 shrink-0 transition-transform ${isActive ? 'text-white scale-110' : cat.iconColor}`} />
                <span>{cat.label}</span>
              </button>
            );
          })}
        </div>

        {/* 6. DAFTAR KANTIN / TOKO SANTRI */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5">
              <Store className="w-4 h-4 text-green-600" />
              <h2 className="font-bold text-sm text-gray-900 dark:text-white uppercase tracking-wider">
                Daftar Kantin Pondok
              </h2>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-gray-500 dark:text-gray-400 font-mono">
                {filteredCanteens.length} Toko
              </span>
              <Link
                to="/kantin"
                className="text-xs font-bold text-green-600 dark:text-green-400 hover:underline flex items-center gap-0.5"
              >
                <span>Selengkapnya</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>

          {loadingCanteens ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-24 bg-gray-200 dark:bg-gray-800 border border-gray-200 dark:border-gray-800 animate-pulse" />
              ))}
            </div>
          ) : filteredCanteens.length === 0 ? (
            <div className="p-6 text-center bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800">
              <p className="text-xs text-gray-500">Tidak ada kantin yang sesuai pencarian.</p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {filteredCanteens.slice(0, 5).map((canteen) => (
                  <Link
                    key={canteen.id}
                    to={`/kantin/${canteen.id}`}
                    className="flex bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 hover:border-green-500 dark:hover:border-green-600 transition-colors p-2.5 group relative"
                  >
                    <div className="w-20 h-20 bg-gray-100 dark:bg-gray-800 overflow-hidden shrink-0 border border-gray-200 dark:border-gray-700 flex items-center justify-center">
                      <AppImage
                        src={canteen.image}
                        alt={canteen.name}
                        type="store"
                        fallbackIcon={<Store className="w-8 h-8 text-gray-400 dark:text-gray-500 opacity-60" />}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                      />
                    </div>

                    <div className="ml-2.5 flex-1 flex flex-col justify-between overflow-hidden">
                      <div>
                        <div className="flex items-center justify-between gap-1 mb-0.5">
                          <h3 className="font-bold text-xs sm:text-sm text-gray-900 dark:text-white truncate">
                            {canteen.name}
                          </h3>
                          <span
                            className={`text-[9px] font-black px-1.5 py-0.5 uppercase tracking-wider shrink-0 ${
                              canteen.is_open
                                ? 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300 border border-green-300 dark:border-green-800'
                                : 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300 border border-red-300 dark:border-red-800'
                            }`}
                          >
                            {canteen.is_open ? 'Buka' : 'Tutup'}
                          </span>
                        </div>
                        <p className="text-[11px] text-gray-500 dark:text-gray-400 line-clamp-1">
                          {canteen.description || 'Penyedia jajan & makanan santri Al-Mannan'}
                        </p>
                      </div>

                      <div className="flex items-center justify-between pt-1 border-t border-gray-100 dark:border-gray-800 text-[10px] text-gray-500 dark:text-gray-400">
                        <span>{canteen.products?.length || 0} Menu Tersedia</span>
                        <span className="text-green-600 dark:text-green-400 font-bold flex items-center gap-0.5">
                          Buka Toko <ChevronRight className="w-3 h-3" />
                        </span>
                      </div>
                    </div>
                  </Link>
                ))}
              </div>

              {filteredCanteens.length > 5 && (
                <div className="pt-2">
                  <Link
                    to="/kantin"
                    className="flex items-center justify-center gap-1.5 w-full py-2.5 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 hover:border-green-600 dark:hover:border-green-500 text-gray-800 dark:text-gray-200 font-bold text-xs uppercase tracking-wider transition-colors shadow-xs rounded-none group cursor-pointer"
                  >
                    <span>Lihat Semua Kantin ({filteredCanteens.length} Toko)</span>
                    <ChevronRight className="w-4 h-4 text-green-600 group-hover:translate-x-0.5 transition-transform" />
                  </Link>
                </div>
              )}
            </>
          )}
        </div>

        {/* 7. PILIHAN MENU JAJANAN TERPOPULER */}
        <div>
          <div className="flex items-center justify-between mb-2 pt-2">
            <div className="flex items-center gap-1.5">
              <UtensilsCrossed className="w-4 h-4 text-green-600" />
              <h2 className="font-bold text-sm text-gray-900 dark:text-white uppercase tracking-wider">
                Menu & Jajanan Santri
              </h2>
            </div>
            <span className="text-xs text-gray-500 dark:text-gray-400 font-mono">
              {filteredProducts.length} Item
            </span>
          </div>

          {filteredProducts.length === 0 ? (
            <div className="p-6 text-center bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800">
              <p className="text-xs text-gray-500">Tidak ada produk menu yang cocok dengan filter saat ini.</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 sm:gap-2.5">
              {filteredProducts.slice(0, 16).map((product) => {
                const canteen = product.canteen;
                const canteenCart = canteen ? getCanteenItems(canteen.id) : {};
                const currentInCart = canteenCart[String(product.id)]?.quantity || 0;

                return (
                  <div
                    key={product.id}
                    className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 p-2 flex flex-col justify-between hover:border-green-500 dark:hover:border-green-600 transition-colors"
                  >
                    <div>
                      <div className="aspect-square bg-gray-100 dark:bg-gray-800 overflow-hidden mb-2 relative border border-gray-200 dark:border-gray-700">
                        <AppImage
                          src={product.image}
                          alt={product.name}
                          type="food"
                          fallbackIcon={<UtensilsCrossed className="w-8 h-8 text-gray-400 dark:text-gray-500 opacity-40" />}
                          className="w-full h-full object-cover"
                        />
                        {currentInCart > 0 && (
                          <span className="absolute top-1 right-1 bg-green-600 text-white font-mono text-[10px] font-black px-1.5 py-0.5 border border-white dark:border-gray-900">
                            {currentInCart}x di Keranjang
                          </span>
                        )}
                      </div>

                      <h4 className="font-bold text-xs text-gray-900 dark:text-white line-clamp-1 mb-0.5">
                        {product.name}
                      </h4>
                      <p className="text-[10px] text-gray-500 dark:text-gray-400 line-clamp-1 mb-1.5 flex items-center gap-1">
                        <Store className="w-2.5 h-2.5 shrink-0" />
                        <span className="truncate">{canteen?.name || 'Kantin'}</span>
                      </p>
                    </div>

                    <div className="pt-1.5 border-t border-gray-100 dark:border-gray-800 flex items-center justify-between gap-1">
                      <span className="text-xs font-mono font-bold text-green-700 dark:text-green-400">
                        Rp {parseFloat(product.price).toLocaleString('id-ID')}
                      </span>

                      {hasVariants(product) ? (
                        <button
                          type="button"
                          onClick={() => handleAddToCart(canteen, product)}
                          className="px-2 py-1 bg-green-600 hover:bg-green-700 active:scale-95 text-white text-[10px] font-bold uppercase tracking-wider rounded-none flex items-center gap-1 transition-all cursor-pointer"
                        >
                          <Sparkles className="w-3 h-3 text-yellow-300" />
                          <span>{currentInCart > 0 ? `+ Opsi (${currentInCart})` : 'Pilih Opsi'}</span>
                        </button>
                      ) : currentInCart > 0 ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => removeItem(canteen.id, product.id)}
                            className="w-6 h-6 bg-gray-100 dark:bg-gray-800 hover:bg-red-50 text-gray-700 dark:text-gray-200 hover:text-red-600 flex items-center justify-center border border-gray-200 dark:border-gray-700 text-xs font-bold cursor-pointer"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="text-xs font-mono font-bold px-1">{currentInCart}</span>
                          <button
                            type="button"
                            onClick={() => handleAddToCart(canteen, product)}
                            className="w-6 h-6 bg-green-600 text-white hover:bg-green-700 flex items-center justify-center border border-green-700 text-xs font-bold cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleAddToCart(canteen, product)}
                          className="px-2 py-1 bg-green-600 hover:bg-green-700 active:scale-95 text-white text-[10px] font-bold uppercase tracking-wider rounded-none flex items-center gap-1 transition-all cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Pesan</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 8. FOOTER / DOKUMENTASI PONDOK */}
        <div className="pt-6 pb-4 border-t border-gray-200 dark:border-gray-800 text-center space-y-2">
          <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-gray-600 dark:text-gray-400">
            <Link to="/buku-panduan" className="hover:text-green-600 flex items-center gap-1 underline font-semibold">
              <BookOpen className="w-3.5 h-3.5" /> Panduan Pemesanan Santri
            </Link>
            <span>•</span>
            <Link to="/login" className="hover:text-green-600 font-semibold underline">
              Masuk Akun Santri / Wali
            </Link>
            {!isStandalone && (
              <>
                <span>•</span>
                <button
                  type="button"
                  onClick={installApp}
                  className="hover:text-green-600 font-semibold underline"
                >
                  Pasang Aplikasi di HP
                </button>
              </>
            )}
          </div>
          <p className="text-[11px] text-gray-400 dark:text-gray-500 font-mono">
            HiGO Pondok Pesantren Al-Mannan © {new Date().getFullYear()}
          </p>
        </div>
      </div>

      {/* 9. MOBILE BOTTOM NAVIGATION */}
      <PublicBottomNav />

      {/* Modal Popup Banner Event Liburan (Sesuai Konfigurasi Superadmin) */}
      <EventPopupModal />

      {/* Product Option Modal (Varian Dinamis & Preset) */}
      <ProductOptionModal
        isOpen={isOptionModalOpen}
        onClose={() => {
          setIsOptionModalOpen(false);
          setSelectedOptionProduct(null);
          setSelectedOptionCanteen(null);
        }}
        product={selectedOptionProduct}
        onConfirm={handleConfirmVariant}
      />
    </div>
  );
}
