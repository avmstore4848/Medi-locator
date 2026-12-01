import React, { useMemo, useState } from 'react';
import { ExternalLink, MessageCircle, Navigation, Phone, Search, Star } from 'lucide-react';
import { MedicalStore } from '../types';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { buildGoogleMapsDirectionsUrl, formatTelLink, formatWhatsAppLink } from '../lib/geo';

interface FavoritesViewProps {
  onSelectMedical: (med: MedicalStore) => void;
}

export const FavoritesView: React.FC<FavoritesViewProps> = ({ onSelectMedical }) => {
  const { activeMedicals, toggleFavorite } = useAuthWorkspace();
  const [search, setSearch] = useState('');

  const favorites = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeMedicals.filter((m) => {
      if (!m.isFavorite) return false;
      if (!q) return true;
      return `${m.name} ${m.city} ${m.district} ${m.state} ${m.phone}`.toLowerCase().includes(q);
    });
  }, [activeMedicals, search]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Favorite Medical Stores</h1>
          <p className="text-xs text-slate-500">Quick-access priority stores for instant calling and navigation</p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search favorites…"
            className="w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 py-2 text-xs"
          />
        </div>
      </div>

      {favorites.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center space-y-2">
          <Star className="w-8 h-8 text-amber-400 mx-auto" />
          <p className="text-sm font-semibold text-slate-900">No Favorite Medical Stores</p>
          <p className="text-xs text-slate-500">
            Star stores from your Directory or Live Map to pin them here for fast daily calling.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {favorites.map((med) => (
            <div key={med.medicalId} className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectMedical(med)}
                    className="text-left text-sm font-bold text-slate-900 hover:text-teal-700 cursor-pointer"
                  >
                    {med.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => void toggleFavorite(med.medicalId, false)}
                    className="text-amber-500 hover:text-slate-400 cursor-pointer shrink-0"
                    title="Remove from Favorites"
                  >
                    <Star className="w-4 h-4 fill-amber-500" />
                  </button>
                </div>
                <p className="text-xs text-slate-500">
                  {med.city} · {med.district} · {med.state}
                </p>
                <p className="text-xs font-mono text-slate-800">{med.phone}</p>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                <a
                  href={formatTelLink(med.phone)}
                  className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  <Phone className="w-3.5 h-3.5" /> Call
                </a>
                <a
                  href={formatWhatsAppLink(med.whatsapp || med.phone, med.name)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-slate-50"
                >
                  <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
                </a>
                <a
                  href={med.mapsLink || buildGoogleMapsDirectionsUrl(med.lat, med.lng, med.placeId, med.name)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-slate-50"
                >
                  <Navigation className="w-3.5 h-3.5" /> Maps
                </a>
                <button
                  type="button"
                  onClick={() => onSelectMedical(med)}
                  className="ml-auto rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 cursor-pointer"
                  title="Profile"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
