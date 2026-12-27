#!/usr/bin/env python3
"""
安全壓縮不遠山莊 (not_far_web) Supabase `room-images` 房型照片為高畫質 WebP (max-width: 1200px, q=82)
零破圖安全保證：
1. 讀取 nf_items 所有包含 room-images 的圖片網址（支援逗號分隔多圖）
2. 下載原圖 -> EXIF 方向校正 -> 等比縮放至寬度 <= 1200px -> 轉 WebP (q=82)
3. 上傳新 .webp 檔案至同路徑
4. 發送 HEAD 請求實測新 .webp 公開網址必須回傳 HTTP 200，否則保留原網址不動！
5. 更新 nf_items.image_url 為驗證通過的新 .webp 網址，最後才清理舊原圖
"""

import io
import json
import os
import sys
import urllib.parse
import urllib.request
from PIL import Image, ImageOps

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load_env():
    for p in [os.path.join(BASE_DIR, ".env"), "/Users/chun-chiehchin/WorkingSpace/car-camping-map/.env"]:
        if os.path.exists(p):
            with open(p, "r", encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if line and not line.startswith("#") and "=" in line:
                        k, v = line.split("=", 1)
                        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


load_env()

SUPABASE_URL = os.environ.get("PUBLIC_SUPABASE_URL", "").rstrip("/")
SERVICE_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
BUCKET = "room-images"
MAX_WIDTH = 1200
WEBP_QUALITY = 82

if not SUPABASE_URL or not SERVICE_KEY:
    print("❌ 缺少 PUBLIC_SUPABASE_URL 或 SUPABASE_SERVICE_ROLE_KEY")
    sys.exit(1)

HEADERS = {
    "apikey": SERVICE_KEY,
    "Authorization": f"Bearer {SERVICE_KEY}",
}


def extract_object_path(url: str):
    marker = f"/storage/v1/object/public/{BUCKET}/"
    if not url or marker not in url:
        return None
    return urllib.parse.unquote(url.split(marker, 1)[1].split("?", 1)[0])


def convert_to_webp(raw_bytes: bytes) -> bytes:
    with Image.open(io.BytesIO(raw_bytes)) as img:
        img = ImageOps.exif_transpose(img)
        if img.mode == "P":
            img = img.convert("RGBA")
        elif img.mode not in ("RGB", "RGBA"):
            img = img.convert("RGB")

        w, h = img.size
        if w > MAX_WIDTH:
            new_h = max(1, int(h * (MAX_WIDTH / w)))
            img = img.resize((MAX_WIDTH, new_h), Image.Resampling.LANCZOS)

        out = io.BytesIO()
        img.save(out, format="WEBP", quality=WEBP_QUALITY, method=4)
        return out.getvalue()


def main():
    req = urllib.request.Request(
        f"{SUPABASE_URL}/rest/v1/nf_items?select=id,name,image_url&order=sort_order.asc",
        headers=HEADERS,
    )
    items = json.loads(urllib.request.urlopen(req, timeout=15).read().decode("utf-8"))
    print(f"🔍 共讀取 {len(items)} 筆 nf_items")

    total_orig = 0
    total_new = 0
    converted_files = 0
    old_paths_to_delete = []

    for item in items:
        raw_image_url = item.get("image_url") or ""
        if not raw_image_url.strip():
            continue

        urls = [u.strip() for u in raw_image_url.split(",") if u.strip()]
        new_urls = []
        changed = False

        for u in urls:
            old_path = extract_object_path(u)
            if not old_path or old_path.lower().endswith(".webp"):
                new_urls.append(u)
                continue

            try:
                dl_req = urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"})
                raw_bytes = urllib.request.urlopen(dl_req, timeout=20).read()
                orig_sz = len(raw_bytes)
                webp_bytes = convert_to_webp(raw_bytes)
                new_sz = len(webp_bytes)

                base_no_ext = os.path.splitext(old_path)[0]
                new_path = f"{base_no_ext}.webp"
                encoded_new_path = "/".join(urllib.parse.quote(seg) for seg in new_path.split("/"))
                upload_url = f"{SUPABASE_URL}/storage/v1/object/{BUCKET}/{encoded_new_path}"

                up_req = urllib.request.Request(
                    upload_url,
                    data=webp_bytes,
                    headers={
                        **HEADERS,
                        "Content-Type": "image/webp",
                        "Cache-Control": "31536000",
                        "x-upsert": "true",
                    },
                    method="POST",
                )
                with urllib.request.urlopen(up_req, timeout=20) as up_resp:
                    if up_resp.status not in (200, 201):
                        raise RuntimeError(f"Upload HTTP {up_resp.status}")

                new_public_url = f"{SUPABASE_URL}/storage/v1/object/public/{BUCKET}/{encoded_new_path}"

                # 嚴格驗證新網址必須 HTTP 200 才允許替換！
                head_req = urllib.request.Request(new_public_url, method="HEAD")
                with urllib.request.urlopen(head_req, timeout=10) as head_resp:
                    if head_resp.status != 200:
                        raise RuntimeError(f"Verify HEAD HTTP {head_resp.status}")

                new_urls.append(new_public_url)
                changed = True
                total_orig += orig_sz
                total_new += new_sz
                converted_files += 1
                if old_path != new_path:
                    old_paths_to_delete.append(old_path)
                print(
                    f"  ✅ [{item['name']}] {os.path.basename(old_path)} ({orig_sz/1024:.0f} KB) -> "
                    f"{os.path.basename(new_path)} ({new_sz/1024:.0f} KB)"
                )
            except Exception as e:
                print(f"  ⚠️ [{item['name']}] {u} 轉檔略過（保留原圖確保不破圖）: {e}")
                new_urls.append(u)

        if changed:
            joined = ", ".join(new_urls)
            patch_req = urllib.request.Request(
                f"{SUPABASE_URL}/rest/v1/nf_items?id=eq.{item['id']}",
                data=json.dumps({"image_url": joined}).encode("utf-8"),
                headers={**HEADERS, "Content-Type": "application/json", "Prefer": "return=minimal"},
                method="PATCH",
            )
            with urllib.request.urlopen(patch_req, timeout=15) as p_resp:
                if p_resp.status not in (200, 204):
                    raise RuntimeError(f"DB PATCH failed for {item['id']}: HTTP {p_resp.status}")

    # DB 全數安全更新完畢後，刪除已被取代的舊大圖
    if old_paths_to_delete:
        del_req = urllib.request.Request(
            f"{SUPABASE_URL}/storage/v1/object/{BUCKET}",
            data=json.dumps({"prefixes": old_paths_to_delete}).encode("utf-8"),
            headers={**HEADERS, "Content-Type": "application/json"},
            method="DELETE",
        )
        try:
            urllib.request.urlopen(del_req, timeout=20).read()
            print(f"🗑️  已清理 {len(old_paths_to_delete)} 張舊原圖")
        except Exception as e:
            print(f"⚠️ 舊圖清理略過: {e}")

    saved_pct = (1 - total_new / total_orig) * 100 if total_orig else 0
    print("\n" + "=" * 60)
    print(f"🎉 不遠山莊房型照片壓縮完成！共轉檔 {converted_files} 張")
    print(f"   容量變化：{total_orig/1024/1024:.2f} MB -> {total_new/1024/1024:.2f} MB（節省 {saved_pct:.1f}%！）")
    print("=" * 60)


if __name__ == "__main__":
    main()
