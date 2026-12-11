import React, { useEffect, useState } from 'react';

function detectRestrictedInAppBrowser(ua: string): string | null {
  if (!ua) return null;
  // LINE 內建瀏覽器本身支援 LIFF，不需警示
  if (/Line\//i.test(ua)) return null;
  if (/FBAN|FBAV|FB_IAB|Messenger/i.test(ua)) return 'Facebook / Messenger';
  if (/Instagram/i.test(ua)) return 'Instagram';
  if (/Barcelona/i.test(ua)) return 'Threads';
  return null;
}

export default function InAppBrowserWarning() {
  const [appName, setAppName] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (typeof navigator !== 'undefined') {
      setAppName(detectRestrictedInAppBrowser(navigator.userAgent || ''));
    }
  }, []);

  if (!appName) return null;

  const handleCopyUrl = async () => {
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      const input = document.createElement('input');
      input.value = url;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    }
  };

  return (
    <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 text-left space-y-2.5 shadow-2xs">
      <div className="flex items-start gap-2">
        <span className="text-base leading-none mt-0.5 shrink-0">⚠️</span>
        <div className="text-xs text-amber-900 leading-relaxed space-y-1">
          <p className="font-bold">
            偵測到您正在使用 {appName} 內建瀏覽器
          </p>
          <p className="text-amber-800">
            此環境可能無法完成 LINE 登入，請點畫面右上角（或右下角）<span className="font-bold underline">「⋯」</span>並選擇<span className="font-bold">「在瀏覽器中開啟」</span>（Safari 或 Chrome）。
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={handleCopyUrl}
        className="w-full py-2 px-3 rounded-lg bg-white hover:bg-amber-100/70 border border-amber-300 text-amber-900 font-bold text-xs transition-colors flex items-center justify-center gap-1.5"
      >
        <span>{copied ? '✅ 已複製連結！請貼到 Safari / Chrome 開啟' : '📋 複製頁面連結（貼到外部瀏覽器開啟）'}</span>
      </button>
    </div>
  );
}
