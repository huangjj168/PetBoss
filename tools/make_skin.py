#!/usr/bin/env python3
"""
监工小宠 PetBoss — 一键自定义皮肤包制作工具
用法：
  1) 推荐绿幕视频（零白边最干净）：
     python make_skin.py --input ./my_videos --name "我家布偶" --mode green
  2) 白底视频 + AI 影视级抠像（需 pip install rembg onnxruntime）：
     python make_skin.py --input ./my_videos --name "我家布偶" --mode rembg
  3) 白底视频快速 OpenCV 抠像（无需下载 AI 模型）：
     python make_skin.py --input ./my_videos --name "我家布偶" --mode white

输入目录中请按动作命名 8 个 mp4 视频（缺失的会自动回退到 idle.mp4）：
  idle.mp4, walk.mp4, knock.mp4, slam.mp4,
  kegel_squeeze.mp4, kegel_relax.mp4, groom.mp4, sleep.mp4
"""
import argparse
import json
import os
import shutil
import subprocess
import tempfile
import zipfile
import cv2
import numpy as np
from PIL import Image

ACTIONS = [
    "idle", "walk", "knock", "slam",
    "kegel_squeeze", "kegel_relax", "groom", "sleep"
]


def matte_green(bgr: np.ndarray) -> Image.Image:
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    # Standard chroma green screen mask
    mask_green = cv2.inRange(hsv, (35, 65, 50), (85, 255, 255))
    alpha = 255 - mask_green
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    alpha = cv2.erode(alpha, kernel, iterations=1)
    alpha = cv2.GaussianBlur(alpha, (3, 3), 0.7)
    # Simple green spill suppression
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB).astype(np.float32)
    rb_avg = (rgb[:, :, 0] + rgb[:, :, 2]) * 0.5
    rgb[:, :, 1] = np.minimum(rgb[:, :, 1], rb_avg + 15.0)
    rgba = np.dstack([np.clip(rgb, 0, 255).astype(np.uint8), alpha])
    return Image.fromarray(rgba, mode="RGBA")


def matte_rembg(bgr: np.ndarray, session) -> Image.Image:
    from rembg import remove
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
    pil_in = Image.fromarray(rgb)
    return remove(pil_in, session=session, alpha_matting=True)


def matte_white_opencv(bgr: np.ndarray) -> Image.Image:
    h, w = bgr.shape[:2]
    bgr = bgr.copy()
    bgr[0:32, 0:78] = 255
    bgr[h - 32:h, w - 78:w] = 255
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY).astype(np.float32)
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    grad = np.sqrt(gx * gx + gy * gy)
    r, g, b = rgb[:, :, 0].astype(int), rgb[:, :, 1].astype(int), rgb[:, :, 2].astype(int)
    min_c = np.minimum(np.minimum(r, g), b)
    sat = np.maximum(np.maximum(r, g), b) - min_c
    rb_diff = r - b
    yy = np.arange(h)[:, None]
    bg_cand = (
        ((min_c >= 236) & (sat <= 14))
        | ((yy >= int(h * 0.62)) & (min_c >= 178) & (sat <= 14) & (rb_diff <= 7) & (grad < 32))
        | ((yy < int(h * 0.62)) & (min_c >= 218) & (sat <= 12) & (rb_diff <= 7) & (grad < 22))
    ).astype(np.uint8)
    ff = bg_cand.copy()
    mask = np.zeros((h + 2, w + 2), np.uint8)
    for x in range(w):
        if ff[0, x] == 1: cv2.floodFill(ff, mask, (x, 0), 2)
        if ff[h - 1, x] == 1: cv2.floodFill(ff, mask, (x, h - 1), 2)
    for y in range(h):
        if ff[y, 0] == 1: cv2.floodFill(ff, mask, (0, y), 2)
        if ff[y, w - 1] == 1: cv2.floodFill(ff, mask, (w - 1, y), 2)
    bg = (ff == 2)
    alpha = np.where(bg, 0, 255).astype(np.uint8)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    alpha = cv2.GaussianBlur(cv2.erode(alpha, kernel, iterations=1), (3, 3), 0.7)
    return Image.fromarray(np.dstack([rgb, alpha]), mode="RGBA")


def convert_video_to_webp(vid_path: str, out_webp: str, mode: str, size: int, fps: int, session=None):
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run(
            ["ffmpeg", "-y", "-i", vid_path, "-vf", f"fps={fps},scale={size}:{size}:flags=lanczos",
             os.path.join(tmp, "f_%03d.png")],
            check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
        )
        frames = []
        for f in sorted(os.listdir(tmp)):
            if not f.endswith(".png"):
                continue
            bgr = cv2.imread(os.path.join(tmp, f))
            if mode == "green":
                frames.append(matte_green(bgr))
            elif mode == "rembg":
                frames.append(matte_rembg(bgr, session))
            else:
                frames.append(matte_white_opencv(bgr))
        frames[0].save(
            out_webp, format="WEBP", save_all=True, append_images=frames[1:],
            duration=int(1000 / fps), loop=0, quality=75, method=4, minimize_size=True
        )


def main():
    parser = argparse.ArgumentParser(description="PetBoss 自定义宠物皮肤包打包工具")
    parser.add_argument("--input", required=True, help="存放 8 个动作 mp4 的目录")
    parser.add_argument("--name", required=True, help="皮肤显示名称（如：我家布偶）")
    parser.add_argument("--mode", choices=["green", "rembg", "white"], default="green", help="抠像模式")
    parser.add_argument("--size", type=int, default=256, help="输出尺寸（默认 256）")
    parser.add_argument("--fps", type=int, default=12, help="输出帧率（默认 12）")
    parser.add_argument("--output", default=None, help="输出 zip 路径")
    args = parser.parse_args()

    session = None
    if args.mode == "rembg":
        from rembg import new_session
        session = new_session("birefnet-general")

    slug = f"custom_{abs(hash(args.name)) % 100000}"
    out_zip = args.output or f"{args.name}_skin.zip"

    with tempfile.TemporaryDirectory() as pkg:
        assets_dir = os.path.join(pkg, "assets")
        os.makedirs(assets_dir, exist_ok=True)
        assets_map = {}

        for act in ACTIONS:
            src_mp4 = os.path.join(args.input, f"{act}.mp4")
            if not os.path.exists(src_mp4):
                src_mp4 = os.path.join(args.input, "idle.mp4")
            if not os.path.exists(src_mp4):
                raise FileNotFoundError(f"未找到 {act}.mp4 或 idle.mp4")
            print(f"[{act}] 正在抠图转换 ({args.mode})...")
            out_webp = os.path.join(assets_dir, f"{act}.webp")
            convert_video_to_webp(src_mp4, out_webp, args.mode, args.size, args.fps, session)
            assets_map[act] = f"assets/{act}.webp"

        manifest = {
            "id": slug,
            "name": args.name,
            "author": "Custom",
            "version": "1.0.0",
            "petSize": 176,
            "assets": assets_map,
            "sounds": {}
        }
        with open(os.path.join(pkg, "skin.json"), "w", encoding="utf-8") as f:
            json.dump(manifest, f, ensure_ascii=False, indent=2)

        with zipfile.ZipFile(out_zip, "w", zipfile.ZIP_DEFLATED) as zf:
            for root, _, files in os.walk(pkg):
                for fn in files:
                    full = os.path.join(root, fn)
                    zf.write(full, os.path.relpath(full, pkg))

    print(f"完成！皮肤包已生成：{out_zip}（可在 PetBoss 设置面板中直接导入）")


if __name__ == "__main__":
    main()
