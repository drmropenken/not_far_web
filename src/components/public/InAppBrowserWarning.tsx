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
    <div className="bg-amber-50/90 border border-amber-200/80 rounded-xl p-4 text-center space-y-2.5">
      <p className="text-xs font-bold text-amber-900">
        ⚠️ 請改用 Safari 或 Chrome 開啟
      </p>
      <p className="text-xs text-amber-800/90 leading-relaxed">
        {appName} 內建瀏覽器無法完成 LINE 登入，請點「⋯」選擇在外部瀏覽器開啟。
      </p>
      <button
        type="button"
        onClick={handleCopyUrl}
        className="w-full py-2 px-3 rounded-lg bg-white hover:bg-amber-100/60 border border-amber-200 text-amber-900 font-bold text-xs transition-colors"
      >
        {copied ? '✅ 已複製連結' : '📋 複製連結'}
      </button>
    </div>
  );
}
