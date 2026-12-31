import React, { useState } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';
import { FIRESTORE_RULES_TEXT, getFirestoreRulesConsoleUrl } from '../../constants/firestoreRules';
import { getFirebaseDatabaseId, getFirebaseProjectId } from '../../services/firebaseService';
import { openSafeExternalLink } from '../../services/kpiService';

interface FirestoreRulesActionsProps {
  onNotify?: (msg: string, type?: 'success' | 'error' | 'info') => void;
  compact?: boolean;
}

export const FirestoreRulesActions: React.FC<FirestoreRulesActionsProps> = ({
  onNotify,
  compact = false,
}) => {
  const [copied, setCopied] = useState(false);
  const projectId = getFirebaseProjectId();
  const databaseId = getFirebaseDatabaseId();
  const consoleUrl = getFirestoreRulesConsoleUrl(projectId, databaseId);

  const handleCopyRules = async () => {
    try {
      await navigator.clipboard.writeText(FIRESTORE_RULES_TEXT);
      setCopied(true);
      onNotify?.(
        `Đã sao chép Firestore Rules chuẩn! Hãy dán vào dự án ${projectId} (${databaseId}) rồi nhấn Publish.`,
        'success'
      );
      window.setTimeout(() => setCopied(false), 2600);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = FIRESTORE_RULES_TEXT;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      onNotify?.('Đã sao chép Firestore Rules chuẩn.', 'success');
      window.setTimeout(() => setCopied(false), 2600);
    }
  };

  return (
    <div className={`flex flex-wrap items-center gap-2 ${compact ? '' : 'pt-1'}`}>
      <button
        type="button"
        onClick={() => void handleCopyRules()}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C1272D] hover:bg-[#A02025] text-white text-xs font-bold transition-colors whitespace-nowrap"
      >
        {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
        <span>{copied ? 'Đã sao chép Rules' : 'Sao chép Firestore Rules chuẩn'}</span>
      </button>
      <button
        type="button"
        onClick={() => openSafeExternalLink(consoleUrl)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold transition-colors whitespace-nowrap"
      >
        <ExternalLink className="w-3.5 h-3.5" />
        <span>
          Mở Rules ({projectId || 'Firebase'} · {databaseId}) ↗
        </span>
      </button>
    </div>
  );
};
