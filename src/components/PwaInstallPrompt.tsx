import React, { useCallback, useEffect, useState } from 'react';
import { Download, PlusSquare, Share, Smartphone, X } from 'lucide-react';
import { isDesktopRuntime } from '../services/desktopBridge';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt: () => Promise<void>;
}

const DISMISS_STORAGE_KEY = 'my_work_pwa_banner_dismissed_at';
const SNOOZE_DURATION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function checkIsStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const mediaMatch = window.matchMedia?.('(display-mode: standalone)').matches;
  const iosStandalone = Boolean((window.navigator as { standalone?: boolean }).standalone);
  return Boolean(mediaMatch || iosStandalone);
}

function checkIsIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIosDevice =
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!isIosDevice) return false;
  // Exclude third-party iOS browsers (Chrome, Firefox, Edge on iOS)
  const isOtherBrowser = /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i.test(ua);
  const isSafari = /Safari/i.test(ua);
  return isSafari && !isOtherBrowser;
}

function isBannerSnoozed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(DISMISS_STORAGE_KEY);
    if (!raw) return false;
    const timestamp = Number(raw);
    if (!Number.isFinite(timestamp)) return false;
    return Date.now() - timestamp < SNOOZE_DURATION_MS;
  } catch {
    return false;
  }
}

function saveBannerSnooze(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now()));
  } catch {
    // Ignore storage quota errors
  }
}

// Module-level shared store so Header button & bottom banner stay perfectly synced
type Listener = () => void;
const listeners = new Set<Listener>();
let sharedDeferredPrompt: BeforeInstallPromptEvent | null = null;
let sharedIsInstalled = false;
let sharedDismissed = false;
let sharedShowIosGuide = false;
let listenersBound = false;

function notifyListeners(): void {
  listeners.forEach((fn) => fn());
}

function bindGlobalListeners(): void {
  if (listenersBound || typeof window === 'undefined') return;
  if (isDesktopRuntime()) return;
  listenersBound = true;
  sharedIsInstalled = checkIsStandalone();
  sharedDismissed = isBannerSnoozed();

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    sharedDeferredPrompt = event as BeforeInstallPromptEvent;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    sharedDeferredPrompt = null;
    sharedIsInstalled = true;
    sharedShowIosGuide = false;
    notifyListeners();
  });

  const media = window.matchMedia?.('(display-mode: standalone)');
  if (media?.addEventListener) {
    media.addEventListener('change', (e) => {
      if (e.matches) {
        sharedIsInstalled = true;
        sharedDeferredPrompt = null;
        sharedShowIosGuide = false;
        notifyListeners();
      }
    });
  }
}

function usePwaInstallState() {
  const [, forceUpdate] = useState(0);
  const desktop = typeof window !== 'undefined' && isDesktopRuntime();
  const isIosSafari = !desktop && checkIsIosSafari();

  useEffect(() => {
    if (desktop) return;
    bindGlobalListeners();
    const listener = () => forceUpdate((n) => n + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [desktop]);

  const canPromptNative = !desktop && !sharedIsInstalled && Boolean(sharedDeferredPrompt);
  const canShowIosGuide = !desktop && !sharedIsInstalled && isIosSafari && !canPromptNative;
  const visible = !desktop && !sharedIsInstalled && (canPromptNative || canShowIosGuide);

  const triggerInstall = useCallback(async () => {
    if (desktop || sharedIsInstalled) return;
    if (sharedDeferredPrompt) {
      const promptEvent = sharedDeferredPrompt;
      try {
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        if (choice.outcome === 'accepted') {
          sharedIsInstalled = true;
        }
      } catch {
        // Ignore cancelled prompt errors
      } finally {
        sharedDeferredPrompt = null;
        notifyListeners();
      }
      return;
    }
    if (isIosSafari) {
      sharedShowIosGuide = true;
      notifyListeners();
    }
  }, [desktop, isIosSafari]);

  const dismissBanner = useCallback(() => {
    sharedDismissed = true;
    saveBannerSnooze();
    notifyListeners();
  }, []);

  const closeIosGuide = useCallback(() => {
    sharedShowIosGuide = false;
    notifyListeners();
  }, []);

  return {
    visible,
    canPromptNative,
    canShowIosGuide,
    isBannerDismissed: sharedDismissed,
    showIosGuide: sharedShowIosGuide,
    triggerInstall,
    dismissBanner,
    closeIosGuide,
  };
}

/**
 * Compact Header button for installing MY WORK as a native-like PWA.
 * Hidden automatically on Desktop (.exe / Tauri) and when already running standalone.
 */
export const PwaInstallButton: React.FC = () => {
  const { visible, canShowIosGuide, triggerInstall } = usePwaInstallState();
  if (!visible) return null;

  const label = canShowIosGuide ? 'Cài lên iPhone' : 'Cài lên điện thoại';

  return (
    <button
      type="button"
      onClick={() => void triggerInstall()}
      title={label}
      aria-label={label}
      className="inline-flex items-center gap-1 p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-[#C1272D] text-xs font-bold transition-colors whitespace-nowrap shrink-0"
    >
      {canShowIosGuide ? (
        <Smartphone className="w-3.5 h-3.5 shrink-0" />
      ) : (
        <Download className="w-3.5 h-3.5 shrink-0" />
      )}
      <span className="hidden lg:inline">{label}</span>
    </button>
  );
};

/**
 * Dismissible mobile bottom banner + iOS Safari 2-step installation modal.
 * Hidden automatically on Desktop (.exe / Tauri) and when already installed standalone.
 */
export const PwaInstallBanner: React.FC = () => {
  const {
    visible,
    canShowIosGuide,
    isBannerDismissed,
    showIosGuide,
    triggerInstall,
    dismissBanner,
    closeIosGuide,
  } = usePwaInstallState();

  return (
    <>
      {visible && !isBannerDismissed && !showIosGuide && (
        <div
          role="region"
          aria-label="Cài đặt ứng dụng MY WORK"
          className="md:hidden fixed left-3 right-3 z-40 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] bg-white border border-slate-200 shadow-2xl rounded-2xl p-3 flex items-center gap-2.5"
        >
          <img
            src="./icons/icon-192.png"
            alt="MY WORK"
            className="w-10 h-10 rounded-xl border border-slate-100 bg-white object-contain shrink-0"
          />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-extrabold text-slate-900 truncate">
              Cài MY WORK lên màn hình chính
            </p>
            <p className="text-[11px] text-slate-500 leading-snug line-clamp-1">
              {canShowIosGuide
                ? 'Mở nhanh như ứng dụng trên iPhone / iPad'
                : 'Mở toàn màn hình, nhanh và mượt hơn'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void triggerInstall()}
            className="shrink-0 inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[#C1272D] hover:bg-[#A02025] text-white text-[11px] font-bold transition-colors whitespace-nowrap"
          >
            {canShowIosGuide ? 'Hướng dẫn' : 'Cài ngay'}
          </button>
          <button
            type="button"
            onClick={dismissBanner}
            aria-label="Ẩn gợi ý cài đặt trong 7 ngày"
            className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {showIosGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-ios-guide-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
          onClick={closeIosGuide}
        >
          <div
            className="w-full max-w-sm bg-white rounded-2xl border border-slate-200 shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src="./icons/apple-touch-icon.png"
                  alt="MY WORK"
                  className="w-10 h-10 rounded-xl border border-slate-200 object-contain shrink-0"
                />
                <div className="min-w-0">
                  <h3
                    id="pwa-ios-guide-title"
                    className="text-sm font-extrabold text-slate-900 leading-snug"
                  >
                    Cài MY WORK lên iPhone / iPad
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Chỉ 2 bước trên trình duyệt Safari
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeIosGuide}
                aria-label="Đóng hướng dẫn"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ol className="space-y-3 text-xs text-slate-700">
              <li className="flex items-start gap-3 p-3 rounded-xl bg-slate-50 border border-slate-100">
                <span className="w-6 h-6 rounded-full bg-[#C1272D] text-white font-bold flex items-center justify-center shrink-0 text-[11px]">
                  1
                </span>
                <div className="space-y-1">
                  <p className="font-semibold text-slate-900">
                    Nhấn biểu tượng Chia sẻ trên Safari
                  </p>
                  <p className="text-[11px] text-slate-500 inline-flex items-center gap-1 flex-wrap">
                    Tìm nút <Share className="w-3.5 h-3.5 text-blue-600 inline" /> ở thanh dưới cùng của màn hình.
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-3 p-3 rounded-xl bg-slate-50 border border-slate-100">
                <span className="w-6 h-6 rounded-full bg-[#C1272D] text-white font-bold flex items-center justify-center shrink-0 text-[11px]">
                  2
                </span>
                <div className="space-y-1">
                  <p className="font-semibold text-slate-900">
                    Chọn &ldquo;Thêm vào Màn hình chính&rdquo;
                  </p>
                  <p className="text-[11px] text-slate-500 inline-flex items-center gap-1 flex-wrap">
                    Cuộn xuống chọn <PlusSquare className="w-3.5 h-3.5 text-slate-700 inline" />{' '}
                    và nhấn <strong>Thêm</strong> ở góc phải.
                  </p>
                </div>
              </li>
            </ol>

            <button
              type="button"
              onClick={closeIosGuide}
              className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-colors"
            >
              Đã hiểu
            </button>
          </div>
        </div>
      )}
    </>
  );
};
