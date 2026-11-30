import React, { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import axios, { getStorageUrl } from '../../lib/axios';
import { X, ExternalLink, Calendar } from 'lucide-react';
import { createPortal } from 'react-dom';

export default function EventPopupModal() {
  const [isOpen, setIsOpen] = useState(false);
  const [dontShowToday, setDontShowToday] = useState(false);

  // Ambil event aktif dari API
  const { data: eventData } = useQuery({
    queryKey: ['active-app-event'],
    queryFn: async () => {
      const res = await axios.get('/app-events/active');
      return res.data;
    },
    staleTime: 1000 * 60 * 5, // 5 menit cache
    refetchOnWindowFocus: false,
  });

  const activeEvent = eventData?.active ? eventData?.event : null;

  useEffect(() => {
    if (!activeEvent || !activeEvent.image_url) {
      setIsOpen(false);
      return;
    }

    const eventId = activeEvent.id;
    const todayStr = new Date().toISOString().split('T')[0];

    // Cek apakah user sudah menutup event ini hari ini atau pada sesi ini
    const dismissedToday = localStorage.getItem(`higo_event_dismissed_${eventId}`);
    const dismissedSession = sessionStorage.getItem(`higo_event_dismissed_${eventId}`);

    if (dismissedToday === todayStr || dismissedSession === 'true') {
      setIsOpen(false);
      return;
    }

    // Tampilkan popup setelah delay singkat agar animasi halaman selesai
    const timer = setTimeout(() => {
      setIsOpen(true);
    }, 600);

    return () => clearTimeout(timer);
  }, [activeEvent]);

  const handleClose = () => {
    if (activeEvent) {
      const eventId = activeEvent.id;
      sessionStorage.setItem(`higo_event_dismissed_${eventId}`, 'true');

      if (dontShowToday) {
        const todayStr = new Date().toISOString().split('T')[0];
        localStorage.setItem(`higo_event_dismissed_${eventId}`, todayStr);
      }
    }
    setIsOpen(false);
  };

  const handleBannerClick = () => {
    if (activeEvent?.action_url) {
      if (activeEvent.action_url.startsWith('http://') || activeEvent.action_url.startsWith('https://')) {
        window.open(activeEvent.action_url, '_blank', 'noopener,noreferrer');
      } else {
        window.location.href = activeEvent.action_url;
      }
    }
  };

  if (!isOpen || !activeEvent) return null;

  return createPortal(
    <div className="fixed inset-0 z-[999] bg-black/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
      {/* Container Modal Sharp & Flat (ala UIN Malang) */}
      <div 
        className="bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-none shadow-2xl max-w-lg w-full relative overflow-hidden animate-in zoom-in-95 duration-200 flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Tombol Tutup Kotak Tegas di Pojok Kanan Atas (Sesuai Referensi) */}
        <button
          type="button"
          onClick={handleClose}
          className="absolute top-2 right-2 z-20 w-8 h-8 rounded-none bg-black/60 hover:bg-black/90 text-white flex items-center justify-center border border-white/40 shadow-md transition-all active:scale-95 cursor-pointer"
          aria-label="Tutup Banner Liburan"
          title="Tutup (Esc)"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Gambar Banner Event */}
        <div 
          className={`relative w-full overflow-hidden bg-gray-100 dark:bg-gray-950 flex items-center justify-center ${activeEvent.action_url ? 'cursor-pointer group' : ''}`}
          onClick={activeEvent.action_url ? handleBannerClick : undefined}
        >
          <img
            src={getStorageUrl(activeEvent.image_path || activeEvent.image_url)}
            alt={activeEvent.title || 'Event Liburan Higo Pondok'}
            onError={(e) => {
              const p = activeEvent.image_path || activeEvent.image_url;
              if (p && !e.target.dataset.fallback) {
                e.target.dataset.fallback = 'true';
                const clean = p.replace(/^https?:\/\/[^\/]+/, '').replace(/^\/?(api\/media\/|storage\/)/, '');
                e.target.src = `/api/media/${clean}`;
              }
            }}
            className="w-full h-auto max-h-[75vh] object-contain transition-transform duration-300 group-hover:scale-[1.01]"
            loading="eager"
          />

          {/* Badge Tanggal / Overlay jika ada */}
          {activeEvent.start_date && (
            <div className="absolute bottom-2 left-2 z-10 bg-black/75 text-white text-[10px] px-2 py-0.5 rounded-none font-bold border border-white/20 flex items-center gap-1">
              <Calendar className="w-3 h-3 text-green-400" />
              <span>
                {activeEvent.start_date} {activeEvent.end_date ? `s/d ${activeEvent.end_date}` : ''}
              </span>
            </div>
          )}

          {activeEvent.action_url && (
            <div className="absolute bottom-2 right-2 z-10 bg-green-700/90 text-white text-[10px] px-2 py-0.5 rounded-none font-bold border border-green-400 flex items-center gap-1 shadow-xs">
              <span>Buka Info</span>
              <ExternalLink className="w-3 h-3" />
            </div>
          )}
        </div>

        {/* Footer Aksi Bawah */}
        <div className="p-2 sm:p-2.5 bg-gray-50 dark:bg-gray-800/90 border-t border-gray-200 dark:border-gray-800 flex items-center justify-between text-xs gap-2">
          {/* Checkbox Jangan Tampilkan Lagi Hari Ini */}
          <label className="flex items-center gap-1.5 text-[11px] text-gray-600 dark:text-gray-300 select-none cursor-pointer">
            <input
              type="checkbox"
              checked={dontShowToday}
              onChange={(e) => setDontShowToday(e.target.checked)}
              className="w-3.5 h-3.5 rounded-none border-gray-300 dark:border-gray-600 text-green-600 focus:ring-0 cursor-pointer"
            />
            <span>Jangan tampilkan lagi hari ini</span>
          </label>

          {/* Tombol Tutup Flat Sharp */}
          <button
            type="button"
            onClick={handleClose}
            className="px-3 py-1 bg-gray-800 hover:bg-gray-900 text-white dark:bg-gray-700 dark:hover:bg-gray-600 rounded-none text-xs font-bold transition-colors cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
