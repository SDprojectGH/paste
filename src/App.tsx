import React, { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { usePWAInstall } from './usePWAInstall';

interface ClipboardItem {
  text: string;
  time: string;
}

interface ClipboardData {
  latest: ClipboardItem;
  history: ClipboardItem[];
  success?: boolean;
  message?: string;
  error?: string;
}

type ToastType = 'success' | 'error' | 'warning' | 'info';

interface ToastMessage {
  id: number;
  message: string;
  type: ToastType;
  exiting: boolean;
}

type SyncState = 'checking' | 'synced' | 'local' | 'syncing' | 'deleting';

function formatLocalTimestamp(): string {
  return new Date().toISOString();
}

function formatRelativeTime(dateStr: string): string {
  if (!dateStr) return 'Unknown';
  const isIso = dateStr.includes('T') || dateStr.includes('Z') || /[+-]\d{2}:\d{2}$/.test(dateStr);
  const date = isIso ? new Date(dateStr) : new Date(dateStr.replace(/-/g, '/'));
  if (isNaN(date.getTime())) return dateStr;

  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHr = Math.floor(diffMin / 60);
  const diffDays = Math.floor(diffHr / 24);

  if (diffSec < 5) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${diffDays}d ago`;
}

export default function App() {
  const [displayText, setDisplayText] = useState<string>('Loading shared clipboard...');
  const [displayTime, setDisplayTime] = useState<string>('Syncing...');
  const [charCount, setCharCount] = useState<number>(0);
  const [isTextUpdating, setIsTextUpdating] = useState<boolean>(false);

  const [history, setHistory] = useState<ClipboardItem[]>([]);
  const [serverMode, setServerMode] = useState<boolean>(false);
  const [syncState, setSyncState] = useState<SyncState>('checking');

  const [autoSync, setAutoSync] = useState<boolean>(() => {
    const localAutoSync = localStorage.getItem('lg_auto_sync');
    return localAutoSync !== null ? localAutoSync === 'true' : true;
  });

  const [syncInterval, setSyncInterval] = useState<number>(() => {
    const localInterval = localStorage.getItem('lg_sync_interval');
    return localInterval !== null ? parseInt(localInterval, 10) : 5000;
  });

  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [modalInput, setModalInput] = useState<string>('');
  const [qrModalOpen, setQrModalOpen] = useState<boolean>(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrText, setQrText] = useState<string>('');
  const [installGuideOpen, setInstallGuideOpen] = useState<boolean>(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const currentTextRef = useRef<string>('');
  const historyRef = useRef<ClipboardItem[]>([]);
  const serverModeRef = useRef<boolean>(false);
  const textBoxRef = useRef<HTMLDivElement | null>(null);
  const sideDrawerRef = useRef<HTMLElement | null>(null);
  const menuToggleBtnRef = useRef<HTMLButtonElement | null>(null);
  const modalPasteInputRef = useRef<HTMLTextAreaElement | null>(null);
  const toastIdRef = useRef<number>(0);
  const isFetchingRef = useRef<boolean>(false);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const consecutiveFetchErrorsRef = useRef<number>(0);
  const hasShownDisconnectToastRef = useRef<boolean>(false);

  const showToast = useCallback((message: string, type: ToastType = 'success') => {
    const id = ++toastIdRef.current;
    setToasts((prev) => [...prev, { id, message, type, exiting: false }]);

    setTimeout(() => {
      setToasts((prev) =>
        prev.map((t) => (t.id === id ? { ...t, exiting: true } : t))
      );
    }, 2800);
  }, []);

  const handlePWAInstalled = useCallback(() => {
    setInstallGuideOpen(false);
    showToast('Liquid Glass installed!', 'success');
  }, [showToast]);

  const { isInstalled, platform, install } = usePWAInstall(handlePWAInstalled);

  const removeToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const animateTextChange = useCallback((text: string, time: string) => {
    setIsTextUpdating(true);

    setTimeout(() => {
      setDisplayText(text);
      setDisplayTime(`Synced: ${formatRelativeTime(time)}`);
      setCharCount(text.length);

      const container = textBoxRef.current;
      if (container) {
        container.style.borderColor = 'rgba(99, 102, 241, 0.4)';
        container.style.boxShadow =
          '0 30px 70px rgba(0, 0, 0, 0.5), 0 0 40px rgba(99, 102, 241, 0.25), inset 0 1px 1px rgba(255, 255, 255, 0.15)';
      }

      setTimeout(() => {
        setIsTextUpdating(false);
        setTimeout(() => {
          if (container) {
            container.style.borderColor = '';
            container.style.boxShadow = '';
          }
        }, 1000);
      }, 50);
    }, 350);
  }, []);

  const handleDataResponse = useCallback(
    (data: ClipboardData) => {
      if (!data || !data.latest) return;

      const newText = data.latest.text;
      const newTime = data.latest.time;
      const newHistory = data.history || [];

      if (newText !== currentTextRef.current) {
        animateTextChange(newText, newTime);
      } else {
        setDisplayTime(`Synced: ${formatRelativeTime(newTime)}`);
      }

      currentTextRef.current = newText;

      const historyChanged =
        JSON.stringify(newHistory) !== JSON.stringify(historyRef.current);
      if (historyChanged) {
        historyRef.current = newHistory;
        setHistory(newHistory);
      }
    },
    [animateTextChange]
  );

  const getEndpointUrl = useCallback((file: string) => {
    const pathname = window.location.pathname;
    if (pathname.endsWith('/paste')) {
      return `${pathname}/${file}`;
    }
    return `./${file}`;
  }, []);

  const fetchData = useCallback(
    async (_useServer?: boolean) => {
      if (isFetchingRef.current) return;
      isFetchingRef.current = true;

      const controller = new AbortController();
      fetchAbortRef.current = controller;

      try {
        const response = await fetch(getEndpointUrl('fetch.php'), {
          method: 'GET',
          cache: 'no-store',
          signal: controller.signal,
        });
        if (response.ok) {
          const data = (await response.json()) as ClipboardData;
          if (data && data.latest) {
            if (!serverModeRef.current) {
              serverModeRef.current = true;
              setServerMode(true);
            }
            consecutiveFetchErrorsRef.current = 0;
            hasShownDisconnectToastRef.current = false;
            setSyncState('synced');
            handleDataResponse(data);
            return;
          }
        }
        throw new Error(`Server returned status ${response.status}`);
      } catch (e) {
        if ((e instanceof DOMException && e.name === 'AbortError') || controller.signal.aborted) {
          return;
        }
        if (serverModeRef.current) {
          consecutiveFetchErrorsRef.current += 1;
          console.warn('Sync temporarily unavailable, retrying...', e);
          if (consecutiveFetchErrorsRef.current >= 2 && !hasShownDisconnectToastRef.current) {
            hasShownDisconnectToastRef.current = true;
            showToast('Sync connection lost. Retrying...', 'warning');
          }
        } else {
          setSyncState('local');
          let localData = localStorage.getItem('lg_data');
          if (!localData) {
            const defaultData: ClipboardData = {
              latest: {
                text: 'Welcome to Liquid Glass. Paste your text here to instantly sync it across all your devices.',
                time: formatLocalTimestamp(),
              },
              history: [],
            };
            localStorage.setItem('lg_data', JSON.stringify(defaultData));
            localData = JSON.stringify(defaultData);
          }
          handleDataResponse(JSON.parse(localData) as ClipboardData);
        }
      } finally {
        isFetchingRef.current = false;
        if (fetchAbortRef.current === controller) {
          fetchAbortRef.current = null;
        }
      }
    },
    [getEndpointUrl, handleDataResponse, showToast]
  );

  const saveLocally = useCallback(
    (text: string) => {
      const localData = localStorage.getItem('lg_data');
      const data: ClipboardData = localData
        ? (JSON.parse(localData) as ClipboardData)
        : { latest: { text: '', time: '' }, history: [] };

      if (data.latest.text === text) {
        setSyncState(serverModeRef.current ? 'synced' : 'local');
        return;
      }

      if (data.latest.text) {
        const duplicate =
          data.history.length > 0 && data.history[0].text === data.latest.text;
        if (!duplicate) {
          data.history.unshift(data.latest);
          if (data.history.length > 30) data.history.pop();
        }
      }

      data.latest = {
        text,
        time: formatLocalTimestamp(),
      };

      localStorage.setItem('lg_data', JSON.stringify(data));
      handleDataResponse(data);
    },
    [handleDataResponse]
  );

  const saveText = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text) {
        showToast('Cannot save empty text!', 'error');
        return;
      }

      setSyncState('syncing');

      try {
        const response = await fetch(getEndpointUrl('save.php'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }),
        });

        if (!response.ok) {
          throw new Error('Server save failed');
        }

        const result = (await response.json()) as ClipboardData;
        if (result.success) {
          if (!serverModeRef.current) {
            serverModeRef.current = true;
            setServerMode(true);
          }
          showToast('Clipboard synchronized!', 'success');
          handleDataResponse(result);
          setSyncState('synced');
          return;
        } else {
          showToast(result.error || 'Failed to sync text.', 'error');
        }
      } catch (e) {
        console.error('Save error:', e);
        showToast('Network error, saving locally...', 'warning');
        saveLocally(text);
      }

      setSyncState(serverModeRef.current ? 'synced' : 'local');
    },
    [getEndpointUrl, handleDataResponse, saveLocally, showToast]
  );

  const clearHistory = useCallback(async () => {
    try {
      const response = await fetch(getEndpointUrl('save.php'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clear_history' }),
      });

      if (!response.ok) {
        throw new Error('Server clear failed');
      }

      const result = (await response.json()) as ClipboardData;
      if (result.success) {
        if (!serverModeRef.current) {
          serverModeRef.current = true;
          setServerMode(true);
        }
        showToast('History cleared!', 'success');
        handleDataResponse(result);
      } else {
        showToast(result.error || 'Failed to clear history.', 'error');
      }
    } catch (e) {
      console.error('Clear history error:', e);
      if (!serverModeRef.current) {
        const localData = localStorage.getItem('lg_data');
        if (localData) {
          const data = JSON.parse(localData) as ClipboardData;
          data.history = [];
          localStorage.setItem('lg_data', JSON.stringify(data));
          handleDataResponse(data);
        }
        showToast('Local history cleared!', 'success');
      } else {
        showToast('Error communicating with server.', 'error');
      }
    }
  }, [getEndpointUrl, handleDataResponse, showToast]);

  const deleteHistoryItem = useCallback(
    async (time: string) => {
      if (!time) return;

      setSyncState('deleting');

      try {
        const response = await fetch(getEndpointUrl('save.php'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'delete_item', time }),
        });

        if (!response.ok) {
          throw new Error('Server delete failed');
        }

        const result = (await response.json()) as ClipboardData;
        if (result.success) {
          if (!serverModeRef.current) {
            serverModeRef.current = true;
            setServerMode(true);
          }
          showToast('Item deleted from history.', 'success');
          handleDataResponse(result);
        } else {
          showToast(result.error || 'Failed to delete item.', 'error');
        }
      } catch (e) {
        console.error('Delete item error:', e);
        if (!serverModeRef.current) {
          const localData = localStorage.getItem('lg_data');
          if (localData) {
            const data = JSON.parse(localData) as ClipboardData;
            data.history = data.history.filter((item) => item.time !== time);
            localStorage.setItem('lg_data', JSON.stringify(data));
            handleDataResponse(data);
          }
          showToast('Item deleted from local history.', 'success');
        } else {
          showToast('Error communicating with server.', 'error');
        }
      }

      setSyncState(serverModeRef.current ? 'synced' : 'local');
    },
    [getEndpointUrl, handleDataResponse, showToast]
  );

  const copyToClipboard = useCallback(
    async (text: string, showNotification = true) => {
      if (!text) return;

      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          if (showNotification) showToast('Copied to clipboard!', 'success');
        } else {
          const textarea = document.createElement('textarea');
          textarea.value = text;
          textarea.style.position = 'fixed';
          textarea.style.opacity = '0';
          document.body.appendChild(textarea);
          textarea.select();
          const successful = document.execCommand('copy');
          document.body.removeChild(textarea);

          if (successful) {
            if (showNotification)
              showToast('Copied to clipboard (fallback)!', 'success');
          } else {
            throw new Error('Fallback copy failed');
          }
        }
      } catch (err) {
        console.error('Copy failed:', err);
        showToast('Unable to copy. Please select and copy manually.', 'error');
      }
    },
    [showToast]
  );

  const openModal = useCallback(() => {
    setModalOpen(true);
    setModalInput('');
    setTimeout(() => modalPasteInputRef.current?.focus(), 100);
  }, []);

  const closeModal = useCallback(() => {
    setModalOpen(false);
  }, []);

  const pasteFromClipboard = useCallback(async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        const text = await navigator.clipboard.readText();
        if (text && text.trim() !== '') {
          await saveText(text);
        } else {
          showToast(
            'Clipboard is empty or contains non-text content.',
            'warning'
          );
        }
      } else {
        openModal();
      }
    } catch (err) {
      console.warn(
        'Clipboard read blocked or unsupported. Opening manual paste modal.',
        err
      );
      openModal();
    }
  }, [openModal, saveText, showToast]);

  // Initialization, Service Worker, and iOS gesture zoom blocking
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      const registerSW = () => {
        navigator.serviceWorker
          .register(getEndpointUrl('sw.js'))
          .then((reg) => {
            console.log('Liquid Glass SW: Registered successfully.', reg.scope);
          })
          .catch((err) => {
            console.warn('Liquid Glass SW: Registration failed.', err);
          });
      };

      if (document.readyState === 'complete') {
        registerSW();
      } else {
        window.addEventListener('load', registerSW, { once: true });
      }
    }

    const handleGestureStart = (e: Event) => {
      e.preventDefault();
    };
    document.addEventListener('gesturestart', handleGestureStart);

    void fetchData();

    return () => {
      fetchAbortRef.current?.abort();
      document.removeEventListener('gesturestart', handleGestureStart);
    };
  }, [fetchData, getEndpointUrl]);

  // Auto-sync loop (pauses when tab is hidden, refreshes immediately on return)
  useEffect(() => {
    if (!autoSync) return;

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void fetchData(serverMode);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const intervalId = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchData(serverMode);
      }
    }, syncInterval);

    return () => {
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [autoSync, syncInterval, serverMode, fetchData]);

  // Outside click and Escape key handling for drawer & modal
  useEffect(() => {
    const handleDocumentClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        drawerOpen &&
        sideDrawerRef.current &&
        !sideDrawerRef.current.contains(target) &&
        menuToggleBtnRef.current &&
        !menuToggleBtnRef.current.contains(target)
      ) {
        setDrawerOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDrawerOpen(false);
        setModalOpen(false);
        setQrModalOpen(false);
        setInstallGuideOpen(false);
      }
    };

    document.addEventListener('click', handleDocumentClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('click', handleDocumentClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [drawerOpen]);

  const handleToggleAutoSync = () => {
    const next = !autoSync;
    setAutoSync(next);
    localStorage.setItem('lg_auto_sync', String(next));
    showToast(`Auto sync turned ${next ? 'ON' : 'OFF'}`, 'info');
  };

  const handleSelectInterval = (value: number) => {
    setSyncInterval(value);
    localStorage.setItem('lg_sync_interval', String(value));
    showToast(`Sync interval set to ${value / 1000}s`, 'info');
  };

  const handleClearHistory = () => {
    if (
      window.confirm(
        'Are you sure you want to clear your clipboard history? The current clipboard will be kept.'
      )
    ) {
      void clearHistory();
    }
  };

  const handleModalSync = async () => {
    if (modalInput && modalInput.trim() !== '') {
      await saveText(modalInput);
      closeModal();
    } else {
      showToast('Please enter some text first.', 'warning');
    }
  };

  const handleOpenQR = async () => {
    const text = currentTextRef.current || displayText;
    if (!text || text === 'Loading shared clipboard...') {
      showToast('No text to generate QR code.', 'warning');
      return;
    }

    try {
      const url = await QRCode.toDataURL(text, {
        width: 280,
        margin: 2,
        errorCorrectionLevel: 'M',
        color: {
          dark: '#06060c',
          light: '#ffffff',
        },
      });
      setQrDataUrl(url);
      setQrText(text);
      setQrModalOpen(true);
    } catch (err) {
      console.error('QR generation failed:', err);
      showToast('Text is too long for a QR code.', 'error');
    }
  };

  const handleInstallClick = async () => {
    const result = await install();
    if (result === 'unavailable') {
      setInstallGuideOpen(true);
    }
  };

  const getStatusLabel = () => {
    switch (syncState) {
      case 'checking':
        return 'Checking...';
      case 'synced':
        return 'Synced';
      case 'local':
        return 'Local Mode';
      case 'syncing':
        return 'Syncing...';
      case 'deleting':
        return 'Deleting...';
    }
  };

  const getStatusDotClass = () => {
    switch (syncState) {
      case 'checking':
      case 'synced':
        return 'w-1.5 h-1.5 rounded-full bg-emerald-500 status-pulse';
      case 'local':
        return 'w-1.5 h-1.5 rounded-full bg-amber-500 status-pulse';
      case 'syncing':
        return 'w-1.5 h-1.5 rounded-full bg-blue-400 animate-ping';
      case 'deleting':
        return 'w-1.5 h-1.5 rounded-full bg-rose-400 animate-ping';
    }
  };

  const intervals = [
    { value: 1000, label: '1s' },
    { value: 5000, label: '5s' },
    { value: 15000, label: '15s' },
    { value: 30000, label: '30s' },
  ];

  return (
    <>
      {/* Ambient Glowing Background (Liquid Glass Effect) */}
      <div className="fixed inset-0 -z-10 bg-[#06060c] overflow-hidden">
        {/* Ambient Glowing Orbs */}
        <div className="absolute w-[80vw] h-[80vw] md:w-[50vw] md:h-[50vw] rounded-full top-[-10%] left-[-10%] bg-indigo-600/10 blur-[120px] animate-orbit"></div>
        <div className="absolute w-[90vw] h-[90vw] md:w-[60vw] md:h-[60vw] rounded-full bottom-[-15%] right-[-15%] bg-purple-600/10 blur-[140px] animate-orbit-reverse"></div>
        <div className="absolute w-[70vw] h-[70vw] md:w-[40vw] md:h-[40vw] rounded-full top-[30%] right-[10%] bg-cyan-600/8 blur-[100px] animate-orbit"></div>

        {/* Premium Fine Grid Overlay */}
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#ffffff02_1px,transparent_1px),linear-gradient(to_bottom,#ffffff02_1px,transparent_1px)] bg-[size:32px_32px] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_50%,#000_70%,transparent_100%)]"></div>
      </div>

      {/* MAIN UI CONTAINER (Single-screen, zero scroll, iPhone safe-area aware) */}
      <main className="flex flex-col items-center justify-center gap-4 md:gap-6 h-[100dvh] max-h-[100dvh] overflow-hidden pt-[calc(env(safe-area-inset-top)+4.25rem)] md:pt-[calc(env(safe-area-inset-top)+5rem)] pb-[calc(env(safe-area-inset-bottom)+1.25rem)] md:pb-[calc(env(safe-area-inset-bottom)+2rem)] pl-[calc(env(safe-area-inset-left)+1rem)] pr-[calc(env(safe-area-inset-right)+1rem)] md:pl-[calc(env(safe-area-inset-left)+2rem)] md:pr-[calc(env(safe-area-inset-right)+2rem)] max-w-4xl mx-auto w-full relative z-10 box-border">
        {/* 1. CENTER GLASS BOX */}
        <div
          id="text-box-container"
          ref={textBoxRef}
          className="w-full max-w-2xl border border-white/8 bg-white/[0.03] backdrop-blur-[30px] rounded-[32px] p-5 md:p-8 relative overflow-hidden transition-all duration-500 glass-card-glow flex flex-col flex-1 min-h-0 max-h-[58dvh] md:max-h-[62dvh]"
        >
          {/* Glass Inner Highlights */}
          <div className="absolute inset-0 bg-gradient-to-b from-white/3 to-transparent pointer-events-none"></div>

          {/* Header elements inside the Glass Card: Text label, Copy + QR buttons, and Sync status */}
          <div className="flex items-center justify-between mb-4 md:mb-5 relative z-10 shrink-0 gap-1.5">
            {/* Left: Label */}
            <span className="text-[10px] md:text-xs font-light text-white/40 tracking-wider uppercase truncate">
              Clipboard Content
            </span>

            {/* Center: 2. COPY BUTTON + QR ICON BUTTON */}
            <div className="flex items-center space-x-1.5 shrink-0">
              <button
                id="copy-btn"
                onClick={() => void copyToClipboard(currentTextRef.current)}
                className="shimmer-btn flex items-center space-x-1.5 px-3.5 md:px-4 py-1.5 rounded-full border border-white/8 bg-white/3 backdrop-blur-md text-white/70 hover:text-white hover:bg-white/8 hover:border-white/15 active:scale-95 transition-all duration-300 shadow-[0_4px_15px_rgba(0,0,0,0.15)] cursor-pointer text-xs font-light tracking-wide relative overflow-hidden group shrink-0"
              >
                <svg
                  className="w-3.5 h-3.5"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                  strokeWidth="2"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3"
                  />
                </svg>
                <span>Copy</span>
              </button>

              <button
                id="qr-btn"
                onClick={() => void handleOpenQR()}
                className="shimmer-btn flex items-center justify-center w-8 h-8 rounded-full border border-white/8 bg-white/3 backdrop-blur-md text-white/70 hover:text-white hover:bg-white/8 hover:border-white/15 active:scale-95 transition-all duration-300 shadow-[0_4px_15px_rgba(0,0,0,0.15)] cursor-pointer relative overflow-hidden shrink-0"
                aria-label="Show QR Code"
                title="Show QR Code"
              >
                <svg
                  className="w-3.5 h-3.5"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                  strokeWidth="2"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M3.75 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 013.75 9.375v-4.5zM3.75 14.625c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5a1.125 1.125 0 01-1.125-1.125v-4.5zM13.5 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 0113.5 9.375v-4.5z"
                  />
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M6.75 6.75h.75v.75h-.75v-.75zM6.75 16.5h.75v.75h-.75v-.75zM16.5 6.75h.75v.75h-.75v-.75zM13.5 13.5h.75v.75h-.75v-.75zM13.5 19.5h.75v.75h-.75v-.75zM19.5 13.5h.75v.75h-.75v-.75zM19.5 19.5h.75v.75h-.75v-.75zM16.5 16.5h.75v.75h-.75v-.75z"
                  />
                </svg>
              </button>
            </div>

            {/* Right: Status indicator */}
            <div className="flex items-center space-x-2 px-2.5 py-1.5 rounded-full bg-white/5 border border-white/5 text-[10px] text-white/50 font-medium tracking-wide shrink-0">
              <span id="sync-dot" className={getStatusDotClass()}></span>
              <span id="sync-status">{getStatusLabel()}</span>
            </div>
          </div>

          {/* Content Area (Internal scroll only when text overflows box) */}
          <div className="relative z-10 flex-1 overflow-hidden min-h-0">
            <pre
              id="text-display"
              className={`transition-text w-full h-full overflow-y-auto text-white/90 font-light text-sm md:text-base leading-relaxed whitespace-pre-wrap break-words pr-2 font-sans select-text scrollbar-thin outline-none ${
                isTextUpdating ? 'text-updating' : ''
              }`}
            >
              {displayText}
            </pre>
          </div>

          {/* Footer elements inside the Glass Card */}
          <div className="flex items-center justify-between mt-3 md:mt-4 pt-3 border-t border-white/5 relative z-10 shrink-0">
            <span
              id="time-display"
              className="text-[10px] md:text-xs text-white/35 font-light font-mono"
            >
              {displayTime}
            </span>
            <span
              id="char-count"
              className="text-[10px] md:text-xs text-white/35 font-light font-mono"
            >
              {`${charCount} char${charCount !== 1 ? 's' : ''}`}
            </span>
          </div>
        </div>

        {/* 3. PASTE BUTTON (BELOW) */}
        <button
          id="paste-btn"
          onClick={() => void pasteFromClipboard()}
          className="shimmer-btn flex items-center space-x-2 px-9 py-3.5 md:py-4 rounded-full border border-indigo-500/20 bg-indigo-500/5 hover:bg-indigo-500/12 hover:border-indigo-500/35 text-indigo-200 hover:text-white active:scale-95 transition-all duration-300 shadow-[0_10px_30px_rgba(99,102,241,0.08),inset_0_1px_1px_rgba(255,255,255,0.05)] hover:shadow-[0_15px_40px_rgba(99,102,241,0.18)] cursor-pointer text-base font-light tracking-wide relative overflow-hidden group shrink-0"
        >
          <svg
            className="w-5 h-5"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            strokeWidth="2"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4"
            />
          </svg>
          <span>Paste</span>
        </button>
      </main>

      {/* FLOATING TOP-LEFT PWA INSTALL BUTTON (Hidden automatically once installed) */}
      {!isInstalled && (
        <button
          id="pwa-install-btn"
          onClick={() => void handleInstallClick()}
          className="shimmer-btn fixed left-[calc(env(safe-area-inset-left)+1rem)] top-[calc(env(safe-area-inset-top)+0.75rem)] md:left-[calc(env(safe-area-inset-left)+2rem)] md:top-[calc(env(safe-area-inset-top)+1.5rem)] z-30 h-12 md:h-14 px-4 md:px-5 rounded-full border border-white/8 bg-white/3 hover:bg-white/8 hover:border-white/15 active:scale-95 backdrop-blur-md flex items-center space-x-2 text-white/80 hover:text-white shadow-[0_10px_30px_rgba(0,0,0,0.3)] transition-all duration-300 cursor-pointer text-xs md:text-sm font-light tracking-wide overflow-hidden"
          aria-label="Install PWA App"
        >
          <svg
            className="w-4 h-4 text-indigo-300"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            strokeWidth="2"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
            />
          </svg>
          <span>Install App</span>
        </button>
      )}

      {/* 4. FLOATING HAMBURGER MENU (TOP RIGHT, safe-area aware) */}
      <button
        id="menu-toggle-btn"
        ref={menuToggleBtnRef}
        onClick={() => setDrawerOpen((prev) => !prev)}
        className={`fixed right-[calc(env(safe-area-inset-right)+1rem)] top-[calc(env(safe-area-inset-top)+0.75rem)] md:right-[calc(env(safe-area-inset-right)+2rem)] md:top-[calc(env(safe-area-inset-top)+1.5rem)] z-50 w-12 h-12 md:w-14 md:h-14 rounded-full border border-white/8 bg-white/3 hover:bg-white/8 hover:border-white/15 active:scale-95 backdrop-blur-md flex flex-col items-center justify-center space-y-1.5 shadow-[0_10px_30px_rgba(0,0,0,0.3)] transition-all duration-300 cursor-pointer ${
          drawerOpen ? 'menu-open' : ''
        }`}
        aria-label="Toggle History Drawer"
      >
        <span
          className="w-5 h-[2px] bg-white/80 rounded transition-all duration-300 origin-center"
          id="bar1"
        ></span>
        <span
          className="w-5 h-[2px] bg-white/80 rounded transition-all duration-300 origin-center"
          id="bar2"
        ></span>
        <span
          className="w-5 h-[2px] bg-white/80 rounded transition-all duration-300 origin-center"
          id="bar3"
        ></span>
      </button>

      {/* FLOATING DRAWER (SIDE MENU - single screen height, header buttons aligned next to X) */}
      <aside
        id="side-drawer"
        ref={sideDrawerRef}
        className={`fixed top-0 right-0 h-[100dvh] max-h-[100dvh] overflow-hidden w-80 md:w-96 max-w-[100vw] z-40 border-l border-white/8 bg-[#0b0b10]/60 backdrop-blur-[40px] shadow-[-20px_0_50px_rgba(0,0,0,0.5)] transform transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] flex flex-col ${
          drawerOpen ? '' : 'translate-x-full'
        }`}
      >
        {/* Header aligned with top-right menu button */}
        <div className="flex items-center justify-between gap-2 px-5 pt-[calc(env(safe-area-inset-top)+0.75rem)] md:pt-[calc(env(safe-area-inset-top)+1.5rem)] pb-3.5 pr-[calc(env(safe-area-inset-right)+4.75rem)] md:pr-[calc(env(safe-area-inset-right)+6rem)] border-b border-white/5 shrink-0">
          <div className="min-h-12 md:min-h-14 flex items-center justify-between w-full gap-2">
            <h2 className="text-lg md:text-xl font-light tracking-wide text-white/95">
              History
            </h2>
            <button
              id="clear-history-btn"
              onClick={handleClearHistory}
              className="text-xs font-light text-rose-400/80 hover:text-rose-400 active:scale-95 transition-all bg-rose-500/5 hover:bg-rose-500/10 border border-rose-500/10 px-3 py-1.5 rounded-full cursor-pointer shrink-0"
            >
              Clear All
            </button>
          </div>
        </div>

        {/* History List (Internal Scrollable) */}
        <div
          id="history-list"
          className="flex-1 min-h-0 overflow-y-auto px-5 py-3 space-y-2.5 scrollbar-thin"
        >
          {history.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-center space-y-3 opacity-40">
              <svg
                className="w-10 h-10 stroke-1 stroke-white"
                fill="none"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25"
                />
              </svg>
              <p className="text-xs font-light text-white tracking-wide">
                No history items yet
              </p>
            </div>
          ) : (
            history.map((item) => {
              const maxLen = 80;
              const previewText =
                item.text.length > maxLen
                  ? item.text.substring(0, maxLen) + '...'
                  : item.text;

              return (
                <div
                  key={`${item.time}-${item.text.slice(0, 24)}`}
                  onClick={async (e) => {
                    const target = e.target as HTMLElement;
                    if (
                      target.closest('.restore-btn') ||
                      target.closest('.history-delete-btn')
                    ) {
                      return;
                    }
                    await saveText(item.text);
                    void copyToClipboard(item.text, false);
                    showToast('Clipboard restored to selected item!', 'success');
                    setDrawerOpen(false);
                  }}
                  className="history-card p-3.5 rounded-2xl border border-white/5 bg-white/[0.02] flex flex-col justify-between space-y-2.5 cursor-pointer relative overflow-hidden group/card"
                >
                  <p className="text-xs font-light text-white/80 leading-relaxed whitespace-pre-wrap break-words pr-12 select-none font-sans">
                    {previewText}
                  </p>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[10px] text-white/35 font-mono">
                      {formatRelativeTime(item.time)}
                    </span>
                    <div className="flex items-center space-x-1.5">
                      {/* Individual Delete Button */}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void deleteHistoryItem(item.time);
                        }}
                        className="history-delete-btn p-1.5 rounded-lg bg-white/5 border border-white/5 text-white/40 transition-all active:scale-90 cursor-pointer"
                        title="Delete from history"
                      >
                        <svg
                          className="w-3.5 h-3.5"
                          fill="none"
                          stroke="currentColor"
                          viewBox="0 0 24 24"
                          strokeWidth="2"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                          />
                        </svg>
                      </button>
                      {/* Copy/Restore Button */}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void copyToClipboard(item.text, true);
                        }}
                        className="restore-btn p-1.5 rounded-lg bg-white/5 hover:bg-indigo-500/20 hover:text-indigo-200 border border-white/5 hover:border-indigo-500/30 text-white/40 transition-all active:scale-90 cursor-pointer"
                        title="Restore and Copy"
                      >
                        <svg
                          className="w-3.5 h-3.5"
                          fill="none"
                          stroke="currentColor"
                          viewBox="0 0 24 24"
                          strokeWidth="2"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M8 7v8a2 2 0 002 2h6M8 7V5a2 2 0 012-2h4.586a1 1 0 01.707.293l4.414 4.414a1 1 0 01.293.707V15a2 2 0 01-2 2h-2M8 7H6a2 2 0 00-2 2v10a2 2 0 002 2h8a2 2 0 002-2v-2"
                          />
                        </svg>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Settings & Footer (Compact, single-screen, safe-area aware) */}
        <div className="px-5 pt-3.5 pb-[calc(env(safe-area-inset-bottom)+0.875rem)] pr-[calc(env(safe-area-inset-right)+1.25rem)] border-t border-white/5 bg-black/20 space-y-3 shrink-0">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs md:text-sm text-white/70 font-light tracking-wide">
              Auto-Sync Devices
            </span>
            {/* iOS Style Switch */}
            <button
              id="auto-sync-toggle"
              onClick={handleToggleAutoSync}
              className={`w-11 h-6 rounded-full ${
                autoSync ? 'bg-indigo-600/80' : 'bg-white/10'
              } p-0.5 transition-colors duration-300 focus:outline-none cursor-pointer relative shrink-0`}
              aria-label="Toggle Auto-Sync"
            >
              <span
                id="auto-sync-dot"
                className={`block w-5 h-5 rounded-full bg-white shadow transform transition-transform duration-300 ${
                  autoSync ? 'translate-x-5' : 'translate-x-0'
                }`}
              ></span>
            </button>
          </div>

          <div className="flex flex-col space-y-1.5">
            <span className="text-[10px] md:text-xs text-white/40 font-light tracking-wide">
              Sync Interval
            </span>
            <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-white/5 border border-white/5">
              {intervals.map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => handleSelectInterval(opt.value)}
                  className={
                    opt.value === syncInterval
                      ? 'interval-opt text-xs text-center py-1 rounded text-white/95 bg-white/10 shadow border border-white/5 font-medium cursor-pointer transition-all'
                      : 'interval-opt text-xs text-center py-1 rounded text-white/40 hover:text-white/70 cursor-pointer transition-all'
                  }
                  data-value={opt.value}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="text-center text-[10px] text-white/20 pt-0.5 font-mono tracking-widest">
            LIQUID GLASS • PWA ENABLED • 2026
          </div>
        </div>
      </aside>

      {/* TOAST NOTIFICATION CONTAINER (safe-area aware) */}
      <div
        id="toast-container"
        className="fixed top-[calc(env(safe-area-inset-top)+0.75rem)] left-1/2 -translate-x-1/2 z-50 flex flex-col space-y-3 items-center pointer-events-none"
      >
        {toasts.map((toast) => {
          let colorClasses = 'border-white/10 text-white/95';
          if (toast.type === 'success') {
            colorClasses = 'border-emerald-500/25 text-emerald-200';
          } else if (toast.type === 'error') {
            colorClasses = 'border-rose-500/25 text-rose-200';
          } else if (toast.type === 'warning') {
            colorClasses = 'border-amber-500/25 text-amber-200';
          }

          return (
            <div
              key={toast.id}
              onAnimationEnd={() => {
                if (toast.exiting) removeToast(toast.id);
              }}
              className={`${
                toast.exiting ? 'toast-exit' : 'toast-active'
              } flex items-center space-x-2.5 px-5 py-3 rounded-full border bg-[#12121c]/80 backdrop-blur-xl text-sm font-medium shadow-[0_10px_25px_rgba(0,0,0,0.35)] pointer-events-auto transition-all duration-300 ${colorClasses}`}
            >
              {toast.type === 'success' && (
                <svg
                  className="w-4 h-4 text-emerald-400"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                  strokeWidth="2.5"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M5 13l4 4L19 7"
                  />
                </svg>
              )}
              {toast.type === 'error' && (
                <svg
                  className="w-4 h-4 text-rose-400"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                  strokeWidth="2.5"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              )}
              {toast.type === 'warning' && (
                <svg
                  className="w-4 h-4 text-amber-400"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                  strokeWidth="2.5"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                  />
                </svg>
              )}
              {toast.type === 'info' && (
                <svg
                  className="w-4 h-4 text-white/80"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                  strokeWidth="2.5"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
              )}
              <span>{toast.message}</span>
            </div>
          );
        })}
      </div>

      {/* FALLBACK PASTE MODAL */}
      <div
        id="paste-modal"
        onClick={(e) => {
          if (e.target === e.currentTarget) closeModal();
        }}
        className={`fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md transition-opacity duration-300 pt-[calc(env(safe-area-inset-top)+1rem)] pb-[calc(env(safe-area-inset-bottom)+1rem)] px-4 ${
          modalOpen
            ? 'opacity-100 pointer-events-auto'
            : 'opacity-0 pointer-events-none'
        }`}
      >
        <div
          className={`w-full max-w-md border border-white/8 bg-[#12121c]/85 backdrop-blur-2xl rounded-3xl p-6 shadow-[0_30px_60px_rgba(0,0,0,0.6)] transform transition-transform duration-300 ${
            modalOpen ? 'scale-100' : 'scale-95'
          }`}
        >
          <h3 className="text-lg font-light text-white mb-1.5">
            Paste Clipboard Text
          </h3>
          <p className="text-xs text-white/50 mb-4 font-light leading-normal">
            Your browser requires manual paste permissions. Please insert your
            clipboard text below to synchronize:
          </p>

          <textarea
            id="modal-paste-input"
            ref={modalPasteInputRef}
            value={modalInput}
            onChange={(e) => setModalInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                void handleModalSync();
              }
            }}
            className="w-full h-36 rounded-xl bg-white/5 border border-white/8 text-white p-3.5 text-sm focus:outline-none focus:border-indigo-500/50 resize-none font-light leading-relaxed mb-4 scrollbar-thin placeholder-white/20"
            placeholder="Paste your text here... (Ctrl+V or long tap)"
          ></textarea>

          <div className="flex justify-end space-x-3">
            <button
              id="modal-cancel-btn"
              onClick={closeModal}
              className="px-4 py-2 rounded-full border border-white/5 bg-white/3 hover:bg-white/5 text-white/70 hover:text-white text-xs cursor-pointer transition-colors"
            >
              Cancel
            </button>
            <button
              id="modal-sync-btn"
              onClick={() => void handleModalSync()}
              className="px-5 py-2 rounded-full border border-indigo-500/20 bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-200 hover:text-white text-xs font-medium cursor-pointer transition-all active:scale-95"
            >
              Sync Text
            </button>
          </div>
        </div>
      </div>

      {/* QR CODE MODAL */}
      <div
        id="qr-modal"
        onClick={(e) => {
          if (e.target === e.currentTarget) setQrModalOpen(false);
        }}
        className={`fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md transition-opacity duration-300 pt-[calc(env(safe-area-inset-top)+1rem)] pb-[calc(env(safe-area-inset-bottom)+1rem)] px-4 ${
          qrModalOpen
            ? 'opacity-100 pointer-events-auto'
            : 'opacity-0 pointer-events-none'
        }`}
      >
        <div
          className={`w-full max-w-xs border border-white/8 bg-[#12121c]/90 backdrop-blur-2xl rounded-3xl p-6 shadow-[0_30px_60px_rgba(0,0,0,0.6)] transform transition-transform duration-300 flex flex-col items-center text-center ${
            qrModalOpen ? 'scale-100' : 'scale-95'
          }`}
        >
          <h3 className="text-base font-light text-white mb-4 tracking-wide">
            Clipboard QR Code
          </h3>

          {qrDataUrl && (
            <div className="p-3 bg-white rounded-2xl shadow-lg mb-4">
              <img
                src={qrDataUrl}
                alt="Clipboard QR Code"
                className="w-52 h-52 block"
              />
            </div>
          )}

          <p className="text-xs text-white/45 font-light line-clamp-2 break-all mb-5 w-full">
            {qrText}
          </p>

          <button
            onClick={() => setQrModalOpen(false)}
            className="w-full py-2.5 rounded-full border border-white/8 bg-white/5 hover:bg-white/10 text-white/80 hover:text-white text-xs font-light tracking-wide cursor-pointer transition-all active:scale-95"
          >
            Close
          </button>
        </div>
      </div>

      {/* PWA INSTALL GUIDE MODAL (Fallback when browser prompt isn't triggered directly) */}
      <div
        id="install-guide-modal"
        onClick={(e) => {
          if (e.target === e.currentTarget) setInstallGuideOpen(false);
        }}
        className={`fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md transition-opacity duration-300 pt-[calc(env(safe-area-inset-top)+1rem)] pb-[calc(env(safe-area-inset-bottom)+1rem)] px-4 ${
          installGuideOpen
            ? 'opacity-100 pointer-events-auto'
            : 'opacity-0 pointer-events-none'
        }`}
      >
        <div
          className={`w-full max-w-sm border border-white/8 bg-[#12121c]/90 backdrop-blur-2xl rounded-3xl p-6 shadow-[0_30px_60px_rgba(0,0,0,0.6)] transform transition-transform duration-300 ${
            installGuideOpen ? 'scale-100' : 'scale-95'
          }`}
        >
          <h3 className="text-lg font-light text-white mb-2">
            Install Liquid Glass
          </h3>
          {platform === 'samsung' ? (
            <p className="text-xs text-white/65 font-light leading-relaxed mb-5">
              1. Tap the menu (<strong className="text-white">≡</strong>) at the bottom right corner (or the <strong className="text-white">↓</strong> icon in the address bar).<br />
              2. Tap <strong className="text-white">Add page to</strong> → <strong className="text-white">App screen</strong> (or <strong className="text-white">Home screen</strong>).
            </p>
          ) : platform === 'android' ? (
            <p className="text-xs text-white/65 font-light leading-relaxed mb-5">
              1. Tap the browser menu (<strong className="text-white">⋮</strong>) in the top right corner.<br />
              2. Tap <strong className="text-white">Install app</strong> or <strong className="text-white">Add to Home screen</strong>.
            </p>
          ) : platform === 'windows' ? (
            <p className="text-xs text-white/65 font-light leading-relaxed mb-5">
              Click the <strong className="text-white">Install</strong> icon in the right side of the Chrome or Edge address bar, or open the browser menu and select <strong className="text-white">Install Liquid Glass</strong>.
            </p>
          ) : platform === 'ios' ? (
            <p className="text-xs text-white/65 font-light leading-relaxed mb-5">
              1. Tap the <strong className="text-white">Share</strong> button in Safari.<br />
              2. Scroll down and tap <strong className="text-white">Add to Home Screen</strong>.
            </p>
          ) : (
            <p className="text-xs text-white/65 font-light leading-relaxed mb-5">
              Open your browser menu and select <strong className="text-white">Install app</strong> or <strong className="text-white">Add to Home screen</strong> to install Liquid Glass.
            </p>
          )}

          <button
            onClick={() => setInstallGuideOpen(false)}
            className="w-full py-2.5 rounded-full border border-indigo-500/20 bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-200 hover:text-white text-xs font-medium cursor-pointer transition-all active:scale-95"
          >
            Got it
          </button>
        </div>
      </div>
    </>
  );
}
