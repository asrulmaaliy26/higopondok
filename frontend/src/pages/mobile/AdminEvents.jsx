import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import axios, { getStorageUrl } from '../../lib/axios';
import { toast } from 'react-hot-toast';
import { 
  Calendar, 
  Plus, 
  Upload, 
  Eye, 
  Trash2, 
  Edit3, 
  CheckCircle, 
  XCircle, 
  X, 
  Image as ImageIcon, 
  ExternalLink,
  Sparkles,
  Info,
  Power
} from 'lucide-react';

export default function AdminEvents() {
  const queryClient = useQueryClient();
  const [showModal, setShowModal] = useState(false);
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [previewEvent, setPreviewEvent] = useState(null);
  const [editingEvent, setEditingEvent] = useState(null);

  // Form State
  const [title, setTitle] = useState('');
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState('');
  const [isActive, setIsActive] = useState(false);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [actionUrl, setActionUrl] = useState('');
  const [description, setDescription] = useState('');

  // 1. Fetch Daftar Event
  const { data: eventsData, isLoading } = useQuery({
    queryKey: ['admin-app-events'],
    queryFn: async () => {
      const res = await axios.get('/admin/app-events');
      return res.data?.data || [];
    },
  });

  const events = eventsData || [];
  const activeEvent = events.find(e => e.is_active);

  // 2. Mutation: Simpan / Update Event
  const saveMutation = useMutation({
    mutationFn: async () => {
      const formData = new FormData();
      formData.append('title', title);
      formData.append('is_active', isActive ? '1' : '0');
      if (startDate) formData.append('start_date', startDate);
      if (endDate) formData.append('end_date', endDate);
      if (actionUrl) formData.append('action_url', actionUrl);
      if (description) formData.append('description', description);

      if (imageFile) {
        formData.append('image', imageFile);
      }

      if (editingEvent) {
        // Gunakan POST dengan form data untuk update di Laravel
        return await axios.post(`/admin/app-events/${editingEvent.id}`, formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
      } else {
        return await axios.post('/admin/app-events', formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-app-events'] });
      queryClient.invalidateQueries({ queryKey: ['active-app-event'] });
      toast.success(editingEvent ? 'Event berhasil diperbarui!' : 'Event baru berhasil dibuat & disimpan!');
      handleCloseModal();
    },
    onError: (err) => {
      const msg = err.response?.data?.message || err.response?.data?.error || 'Gagal menyimpan event';
      toast.error(msg);
    },
  });

  // 3. Mutation: Toggle Status Aktif Cepat
  const toggleMutation = useMutation({
    mutationFn: async (id) => {
      const res = await axios.patch(`/admin/app-events/${id}/toggle`);
      return res.data;
    },
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: ['admin-app-events'] });
      const previous = queryClient.getQueryData(['admin-app-events']);
      queryClient.setQueryData(['admin-app-events'], (old = []) =>
        old.map(item => {
          if (item.id === id) {
            return { ...item, is_active: !item.is_active };
          }
          // Jika diaktifkan, event lain dinonaktifkan
          return { ...item, is_active: false };
        })
      );
      return { previous };
    },
    onError: (err, id, context) => {
      if (context?.previous) {
        queryClient.setQueryData(['admin-app-events'], context.previous);
      }
      toast.error('Gagal mengubah status aktif event');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-app-events'] });
      queryClient.invalidateQueries({ queryKey: ['active-app-event'] });
    },
    onSuccess: (data) => {
      toast.success(data.message || 'Status event diperbarui');
    },
  });

  // 4. Mutation: Hapus Event
  const deleteMutation = useMutation({
    mutationFn: async (id) => {
      const res = await axios.delete(`/admin/app-events/${id}`);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-app-events'] });
      queryClient.invalidateQueries({ queryKey: ['active-app-event'] });
      toast.success('Event & banner berhasil dihapus');
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || 'Gagal menghapus event');
    },
  });

  const handleOpenCreateModal = () => {
    setEditingEvent(null);
    setTitle('');
    setImageFile(null);
    setImagePreview('');
    setIsActive(events.length === 0); // Default aktif jika belum ada event
    setStartDate('');
    setEndDate('');
    setActionUrl('');
    setDescription('');
    setShowModal(true);
  };

  const handleOpenEditModal = (event) => {
    setEditingEvent(event);
    setTitle(event.title || '');
    setImageFile(null);
    setImagePreview(event.image_url || '');
    setIsActive(Boolean(event.is_active));
    setStartDate(event.start_date || '');
    setEndDate(event.end_date || '');
    setActionUrl(event.action_url || '');
    setDescription(event.description || '');
    setShowModal(true);
  };

  const handleCloseModal = () => {
    setShowModal(false);
    setEditingEvent(null);
    setImageFile(null);
    setImagePreview('');
  };

  const handleImageChange = (e) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 5 * 1024 * 1024) {
        toast.error('Ukuran gambar maksimal 5 MB');
        return;
      }
      setImageFile(file);
      setImagePreview(URL.createObjectURL(file));
    }
  };

  const handleOpenPreview = (event) => {
    setPreviewEvent(event);
    setShowPreviewModal(true);
  };

  return (
    <div className="space-y-3 pb-24 font-sans max-w-5xl mx-auto px-2 sm:px-4 pt-2">
      {/* Header Halaman Flat Sharp */}
      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-none p-3 sm:p-4 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Calendar className="w-5 h-5 text-green-600 dark:text-green-400 shrink-0" />
              <h1 className="text-base sm:text-lg font-black text-gray-900 dark:text-white uppercase tracking-tight">
                Pengaturan Event & Banner Liburan
              </h1>
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              Atur banner popup informasi libur santri, hari libur pondok, atau event khusus yang otomatis muncul saat membuka Beranda.
            </p>
          </div>

          <button
            type="button"
            onClick={handleOpenCreateModal}
            className="px-3 py-2 bg-green-600 hover:bg-green-700 active:scale-95 text-white font-bold text-xs rounded-none transition-all flex items-center justify-center gap-1.5 shadow-xs shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Buat Event Baru</span>
          </button>
        </div>

        {/* Status Indikator Event Aktif Saat Ini */}
        <div className="mt-3 pt-3 border-t border-gray-100 dark:border-gray-800 flex items-center justify-between flex-wrap gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-gray-500 font-medium">Status Popup Beranda Saat Ini:</span>
            {activeEvent ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-green-100 dark:bg-green-950/60 text-green-800 dark:text-green-300 border border-green-300 dark:border-green-700 font-bold text-[11px] rounded-none">
                <CheckCircle className="w-3 h-3 text-green-600" />
                Aktif: "{activeEvent.title}"
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 border border-gray-300 dark:border-gray-700 font-semibold text-[11px] rounded-none">
                <XCircle className="w-3 h-3 text-gray-400" />
                Tidak Ada Popup Aktif (Normal)
              </span>
            )}
          </div>

          {activeEvent && (
            <button
              type="button"
              onClick={() => handleOpenPreview(activeEvent)}
              className="text-xs text-green-700 dark:text-green-400 hover:underline flex items-center gap-1 font-bold cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Preview Tampilan Santri</span>
            </button>
          )}
        </div>
      </div>

      {/* Daftar Event Banner */}
      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-none overflow-hidden shadow-2xs">
        <div className="p-3 border-b border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/60 flex items-center justify-between">
          <h2 className="text-xs font-black uppercase text-gray-700 dark:text-gray-300 tracking-wider">
            Daftar Event & Riwayat Banner ({events.length})
          </h2>
        </div>

        {isLoading ? (
          <div className="p-8 text-center text-xs text-gray-500 animate-pulse">
            Memuat daftar event liburan...
          </div>
        ) : events.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <Calendar className="w-8 h-8 text-gray-300 dark:text-gray-600 mx-auto" />
            <p className="text-xs text-gray-500">Belum ada banner event liburan yang dibuat.</p>
            <button
              type="button"
              onClick={handleOpenCreateModal}
              className="px-3 py-1.5 bg-green-600 hover:bg-green-700 text-white font-bold text-xs rounded-none transition-colors inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Buat Event Pertama</span>
            </button>
          </div>
        ) : (
          <div className="divide-y divide-gray-200 dark:divide-gray-800">
            {events.map((event) => (
              <div 
                key={event.id}
                className={`p-3 sm:p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 transition-colors ${
                  event.is_active ? 'bg-green-50/40 dark:bg-green-950/20' : 'hover:bg-gray-50/60 dark:hover:bg-gray-800/40'
                }`}
              >
                {/* Info & Thumbnail */}
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  {/* Thumbnail Banner */}
                  <div 
                    onClick={() => handleOpenPreview(event)}
                    className="w-20 h-14 sm:w-24 sm:h-16 bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shrink-0 overflow-hidden relative cursor-pointer group"
                    title="Klik untuk melihat pratinjau"
                  >
                    {(event.image_path || event.image_url) ? (
                      <img 
                        src={getStorageUrl(event.image_path || event.image_url)} 
                        alt={event.title} 
                        onError={(e) => {
                          const p = event.image_path || event.image_url;
                          if (p && !e.target.dataset.fallback) {
                            e.target.dataset.fallback = 'true';
                            const clean = p.replace(/^https?:\/\/[^\/]+/, '').replace(/^\/?(api\/media\/|storage\/)/, '');
                            e.target.src = `/api/media/${clean}`;
                          }
                        }}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform" 
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-gray-400">
                        <ImageIcon className="w-5 h-5" />
                      </div>
                    )}
                    <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                      <Eye className="w-4 h-4" />
                    </div>
                  </div>

                  {/* Detail Judul & Tanggal */}
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-xs sm:text-sm font-bold text-gray-900 dark:text-white truncate">
                        {event.title}
                      </h3>

                      {event.is_active ? (
                        <span className="px-1.5 py-0.2 bg-green-600 text-white font-black text-[9.5px] uppercase tracking-wider rounded-none">
                          AKTIF DI BERANDA
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.2 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 font-semibold text-[9.5px] uppercase rounded-none">
                          NONAKTIF
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 text-[11px] text-gray-500 dark:text-gray-400 flex-wrap">
                      <span className="flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-gray-400" />
                        {event.start_date ? `${event.start_date} ${event.end_date ? `s/d ${event.end_date}` : ''}` : 'Tanpa Batasan Tanggal'}
                      </span>

                      {event.action_url && (
                        <>
                          <span>•</span>
                          <span className="text-blue-600 dark:text-blue-400 truncate max-w-[200px]" title={event.action_url}>
                            Link: {event.action_url}
                          </span>
                        </>
                      )}
                    </div>

                    {event.description && (
                      <p className="text-[11px] text-gray-600 dark:text-gray-400 line-clamp-1 italic">
                        "{event.description}"
                      </p>
                    )}
                  </div>
                </div>

                {/* Tombol Aksi Kanan */}
                <div className="flex items-center gap-1.5 w-full sm:w-auto justify-end border-t sm:border-t-0 pt-2 sm:pt-0 border-gray-100 dark:border-gray-800">
                  {/* Toggle Aktif / Nonaktif */}
                  <button
                    type="button"
                    onClick={() => toggleMutation.mutate(event.id)}
                    disabled={toggleMutation.isPending}
                    className={`h-7 px-2.5 rounded-none text-xs font-bold transition-all flex items-center gap-1 cursor-pointer border ${
                      event.is_active
                        ? 'bg-amber-500 hover:bg-amber-600 text-white border-amber-600'
                        : 'bg-green-600 hover:bg-green-700 text-white border-green-700'
                    }`}
                    title={event.is_active ? 'Nonaktifkan popup ini' : 'Aktifkan popup ini di Beranda'}
                  >
                    <Power className="w-3 h-3" />
                    <span>{event.is_active ? 'Nonaktifkan' : 'Aktifkan'}</span>
                  </button>

                  {/* Preview Button */}
                  <button
                    type="button"
                    onClick={() => handleOpenPreview(event)}
                    className="h-7 px-2 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 border border-gray-300 dark:border-gray-700 rounded-none text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                    title="Pratinjau tampilan popup santri"
                  >
                    <Eye className="w-3 h-3" />
                    <span className="hidden sm:inline">Preview</span>
                  </button>

                  {/* Edit Button */}
                  <button
                    type="button"
                    onClick={() => handleOpenEditModal(event)}
                    className="h-7 px-2 bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/60 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 rounded-none text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                    title="Ubah data event"
                  >
                    <Edit3 className="w-3 h-3" />
                    <span className="hidden sm:inline">Edit</span>
                  </button>

                  {/* Delete Button */}
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm(`Hapus event "${event.title}" beserta file bannernya?`)) {
                        deleteMutation.mutate(event.id);
                      }
                    }}
                    disabled={deleteMutation.isPending}
                    className="h-7 w-7 bg-red-50 hover:bg-red-100 dark:bg-red-950/60 dark:hover:bg-red-900/60 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800 rounded-none flex items-center justify-center transition-colors cursor-pointer"
                    title="Hapus event permanen"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Panduan Informasi SOP */}
      <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-none p-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
        <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <strong className="block font-bold">Petunjuk Penggunaan Fitur Event Liburan:</strong>
          <ul className="list-disc pl-4 space-y-0.5 text-[11.5px] text-amber-800 dark:text-amber-300">
            <li>Saat event diaktifkan, setiap santri atau wali yang membuka halaman Beranda Higo Pondok akan melihat banner popup otomatis.</li>
            <li>Hanya ada <strong>1 event popup utama</strong> yang aktif dalam satu waktu agar tampilan layar santri tetap fokus dan tidak bertumpuk.</li>
            <li>Gunakan gambar format landscape atau poster tegak (JPG, PNG, atau WEBP, maks 5MB) dengan teks pengumuman yang jelas.</li>
          </ul>
        </div>
      </div>

      {/* MODAL FORM TAMBAH / EDIT EVENT */}
      {showModal && createPortal(
        <div className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white dark:bg-gray-900 rounded-none border border-gray-300 dark:border-gray-700 shadow-2xl max-w-md w-full overflow-hidden my-auto animate-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="flex justify-between items-center p-3 sm:p-4 border-b border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/60">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-green-600 dark:text-green-400" />
                <h3 className="text-sm font-bold text-gray-900 dark:text-white uppercase">
                  {editingEvent ? 'Edit Event Liburan' : 'Buat Event & Banner Liburan Baru'}
                </h3>
              </div>
              <button
                type="button"
                onClick={handleCloseModal}
                className="w-7 h-7 rounded-none bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-300 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <form 
              onSubmit={(e) => {
                e.preventDefault();
                if (!title) {
                  toast.error('Judul event wajib diisi');
                  return;
                }
                if (!editingEvent && !imageFile) {
                  toast.error('File gambar banner wajib diunggah');
                  return;
                }
                saveMutation.mutate();
              }}
              className="p-3 sm:p-4 space-y-3"
            >
              {/* Judul Event */}
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Judul Event / Liburan <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Contoh: Pemberitahuan Libur Santri Semester Ganjil"
                  className="w-full text-xs p-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-none text-gray-900 dark:text-white focus:outline-hidden focus:ring-1 focus:ring-green-500"
                />
              </div>

              {/* Upload Gambar Banner */}
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Upload Gambar Banner Popup {editingEvent ? '(Opsional jika tidak ganti)' : '<span className="text-red-500">*</span>'}
                </label>
                <div className="border-2 border-dashed border-gray-300 dark:border-gray-700 p-2 text-center rounded-none hover:border-green-500 transition-colors bg-gray-50/50 dark:bg-gray-800/30 relative">
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleImageChange}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                  />
                  {imagePreview ? (
                    <div className="space-y-1">
                      <img
                        src={imagePreview}
                        alt="Preview"
                        className="max-h-36 mx-auto object-contain border border-gray-200 dark:border-gray-700"
                      />
                      <p className="text-[10px] text-green-600 dark:text-green-400 font-bold">
                        {imageFile ? `File baru: ${imageFile.name}` : 'Banner saat ini (klik untuk mengganti)'}
                      </p>
                    </div>
                  ) : (
                    <div className="py-4 space-y-1">
                      <Upload className="w-6 h-6 text-gray-400 mx-auto" />
                      <p className="text-xs text-gray-600 dark:text-gray-300 font-medium">
                        Klik atau seret file gambar banner ke sini
                      </p>
                      <p className="text-[10px] text-gray-400">JPG, PNG, atau WEBP (Maksimal 5 MB)</p>
                    </div>
                  )}
                </div>
              </div>

              {/* Toggle Aktifkan */}
              <div className="bg-gray-50 dark:bg-gray-800/70 p-2.5 border border-gray-200 dark:border-gray-700 rounded-none flex items-center justify-between">
                <div>
                  <span className="block text-xs font-bold text-gray-900 dark:text-white">
                    Langsung Aktifkan di Beranda?
                  </span>
                  <span className="text-[10px] text-gray-500">
                    Popup akan langsung tampil saat pengguna membuka aplikasi Higo.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="w-4 h-4 rounded-none border-gray-300 text-green-600 focus:ring-0 cursor-pointer"
                />
              </div>

              {/* Rentang Tanggal (Opsional) */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-gray-700 dark:text-gray-300 mb-0.5">
                    Tanggal Mulai (Opsional)
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full text-xs p-1.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-none text-gray-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-700 dark:text-gray-300 mb-0.5">
                    Tanggal Selesai (Opsional)
                  </label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full text-xs p-1.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-none text-gray-900 dark:text-white"
                  />
                </div>
              </div>

              {/* Link Tujuan (Opsional) */}
              <div>
                <label className="block text-[11px] font-bold text-gray-700 dark:text-gray-300 mb-0.5">
                  Link Informasi Tambahan (Opsional)
                </label>
                <input
                  type="text"
                  value={actionUrl}
                  onChange={(e) => setActionUrl(e.target.value)}
                  placeholder="Contoh: https://... atau /panduan"
                  className="w-full text-xs p-1.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-none text-gray-900 dark:text-white"
                />
              </div>

              {/* Deskripsi / Catatan Internal */}
              <div>
                <label className="block text-[11px] font-bold text-gray-700 dark:text-gray-300 mb-0.5">
                  Catatan Keterangan (Opsional)
                </label>
                <textarea
                  rows="2"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Catatan pengumuman..."
                  className="w-full text-xs p-1.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-none text-gray-900 dark:text-white"
                />
              </div>

              {/* Modal Footer Buttons */}
              <div className="pt-2 flex gap-2 border-t border-gray-200 dark:border-gray-800">
                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="flex-1 py-2 text-xs font-bold text-gray-700 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300 rounded-none border border-gray-300 dark:border-gray-700 transition-colors cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saveMutation.isPending}
                  className="flex-[2] py-2 text-xs font-bold text-white bg-green-600 hover:bg-green-700 disabled:opacity-50 rounded-none transition-colors shadow-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {saveMutation.isPending ? 'Menyimpan...' : (editingEvent ? 'Simpan Perubahan' : 'Terbitkan Event')}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL PREVIEW TAMPILAN POPUP SANTRI (SESUAI GAMBAR UIN MALANG) */}
      {showPreviewModal && previewEvent && createPortal(
        <div className="fixed inset-0 z-[110] bg-black/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150">
          <div className="bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-none shadow-2xl max-w-lg w-full relative overflow-hidden animate-in zoom-in-95 duration-150 flex flex-col">
            {/* Top Close Button (X) Kotak Tegas */}
            <button
              type="button"
              onClick={() => setShowPreviewModal(false)}
              className="absolute top-2 right-2 z-20 w-8 h-8 rounded-none bg-black/60 hover:bg-black/90 text-white flex items-center justify-center border border-white/40 shadow-md transition-all active:scale-95 cursor-pointer"
              title="Tutup Preview"
            >
              <X className="w-5 h-5" />
            </button>

            {/* Banner Image */}
            <div className="relative w-full overflow-hidden bg-gray-100 dark:bg-gray-950 flex items-center justify-center">
              <img
                src={getStorageUrl(previewEvent.image_path || previewEvent.image_url)}
                alt={previewEvent.title}
                onError={(e) => {
                  const p = previewEvent.image_path || previewEvent.image_url;
                  if (p && !e.target.dataset.fallback) {
                    e.target.dataset.fallback = 'true';
                    const clean = p.replace(/^https?:\/\/[^\/]+/, '').replace(/^\/?(api\/media\/|storage\/)/, '');
                    e.target.src = `/api/media/${clean}`;
                  }
                }}
                className="w-full h-auto max-h-[75vh] object-contain"
              />

              {previewEvent.start_date && (
                <div className="absolute bottom-2 left-2 z-10 bg-black/75 text-white text-[10px] px-2 py-0.5 rounded-none font-bold border border-white/20 flex items-center gap-1">
                  <Calendar className="w-3 h-3 text-green-400" />
                  <span>
                    {previewEvent.start_date} {previewEvent.end_date ? `s/d ${previewEvent.end_date}` : ''}
                  </span>
                </div>
              )}
            </div>

            {/* Preview Footer */}
            <div className="p-2 sm:p-2.5 bg-gray-50 dark:bg-gray-800/90 border-t border-gray-200 dark:border-gray-800 flex items-center justify-between text-xs gap-2">
              <span className="text-[11px] text-gray-500 italic">
                *Pratinjau bagaimana banner ini muncul di layar santri
              </span>

              <button
                type="button"
                onClick={() => setShowPreviewModal(false)}
                className="px-3 py-1 bg-gray-800 hover:bg-gray-900 text-white rounded-none text-xs font-bold transition-colors cursor-pointer"
              >
                Tutup Preview
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
