import React, { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { checkLiveBuildVersion } from '../lib/appUpdater';
import { APP_VERSION } from '../lib/version';
import { useLanguage } from '../contexts/LanguageContext';

interface AppUpdateButtonProps {
  compact?: boolean;
  className?: string;
}

export const AppUpdateButton: React.FC<AppUpdateButtonProps> = ({ compact = false, className = '' }) => {
  const { lang } = useLanguage();
  const [updating, setUpdating] = useState(false);

  const handleManualUpdate = async () => {
    if (updating) return;
    setUpdating(true);
    try {
      await checkLiveBuildVersion(true);
    } finally {
      window.setTimeout(() => setUpdating(false), 1500);
    }
  };

  const label = updating
    ? lang === 'gu'
      ? 'અપડેટ...'
      : lang === 'hi'
        ? 'अपडेट...'
        : 'Updating…'
    : lang === 'gu'
      ? 'અપડેટ'
      : lang === 'hi'
        ? 'अपडेट'
        : 'Update';

  return (
    <button
      type="button"
      onClick={() => void handleManualUpdate()}
      disabled={updating}
      title={`Check & load latest app update (current v${APP_VERSION})`}
      aria-label="Update App to Latest Version"
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${className}`}
    >
      <RefreshCw className={`w-3.5 h-3.5 ${updating ? 'animate-spin' : ''}`} />
      <span>{compact ? label : `${label} (v${APP_VERSION})`}</span>
    </button>
  );
};
