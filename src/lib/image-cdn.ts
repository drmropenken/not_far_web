/**
 * 將 Supabase Storage 公開圖片網址轉換為 Cloudflare Worker 快取網域 (img.car-camping-tw.com)
 * 快取 30 天（immutable），避免重複消耗 Supabase Egress 流量；
 * 非 Supabase 公開儲存桶網址則原樣回傳。
 */
const SUPABASE_PUBLIC_PREFIX =
  "https://ennwjjgnxlzqnwveqbkx.supabase.co/storage/v1/object/public/";
const CDN_PUBLIC_PREFIX =
  "https://img.car-camping-tw.com/storage/v1/object/public/";

export function toCdnImageUrl(url?: string | null): string {
  if (!url) return "";
  if (url.startsWith(SUPABASE_PUBLIC_PREFIX)) {
    return CDN_PUBLIC_PREFIX + url.slice(SUPABASE_PUBLIC_PREFIX.length);
  }
  return url;
}
