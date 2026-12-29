#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
쇼츠컷 (Shortscut) — 유튜브 롱폼 → 9:16 쇼츠 자동 컷편집 파이프라인

yt-dlp 로 유튜브 영상의 지정 구간(들)을 내려받고, ffmpeg 로
1080×1920 세로 쇼츠(블러 배경 또는 중앙 크롭) + 상단 훅 타이틀 + 하단 자막 번인
+ 오디오 정규화(-14 LUFS)를 만들어 output/short_N.mp4 와 meta.json 을 생성합니다.

사용 예:
  python scripts/make_shorts.py --url "https://www.youtube.com/watch?v=VIDEOID" \
      --cuts '[{"start":12,"end":42,"caption":"핵심만 정리"}]' \
      --title "이거 진짜 대박임" --style dark_news --crop-mode blur

  python scripts/make_shorts.py --payload payload.json        # 웹앱/패키지의 JSON 그대로
  python scripts/make_shorts.py --input-file test.mp4 --cuts '[{"start":0,"end":5}]'  # 로컬 파일 테스트

필요 도구: Python 3.9+, ffmpeg/ffprobe, yt-dlp (유튜브일 때)
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone

VERSION = "1.0"

# ─────────────────────────── 스타일 템플릿 (웹앱 STYLES와 동일) ───────────────────────────
STYLES = {
    "dark_news": {
        "name": "다크 게임뉴스",
        "accent": "#38bdf8", "bar_h": 14,
        "title": {"color": "#ffffff", "box": "#0b1220", "box_alpha": 0.88, "border_w": 0, "border_color": "#000000", "size": 62},
        "caption": {"color": "#ffffff", "box": "#000000", "box_alpha": 0.72, "border_w": 0, "border_color": "#000000", "size": 46},
    },
    "breaking_yellow": {
        "name": "속보 옐로우",
        "accent": "#facc15", "bar_h": 18,
        "title": {"color": "#111827", "box": "#facc15", "box_alpha": 1.0, "border_w": 0, "border_color": "#000000", "size": 68},
        "caption": {"color": "#111827", "box": "#ffffff", "box_alpha": 0.95, "border_w": 0, "border_color": "#000000", "size": 48},
    },
    "neon_viral": {
        "name": "네온 바이럴",
        "accent": "#f472b6", "bar_h": 16,
        "title": {"color": "#fdf2f8", "box": "#4c1d95", "box_alpha": 0.84, "border_w": 4, "border_color": "#22d3ee", "size": 66},
        "caption": {"color": "#ecfeff", "box": "#111827", "box_alpha": 0.74, "border_w": 3, "border_color": "#f472b6", "size": 46},
    },
    "minimal_white": {
        "name": "미니멀 화이트",
        "accent": "#0f172a", "bar_h": 0,
        "title": {"color": "#0f172a", "box": "#ffffff", "box_alpha": 0.97, "border_w": 0, "border_color": "#000000", "size": 62},
        "caption": {"color": "#0f172a", "box": "#ffffff", "box_alpha": 0.94, "border_w": 2, "border_color": "#cbd5e1", "size": 46},
    },
    "black_cinema": {
        "name": "블랙 시네마",
        "accent": "#e5e7eb", "bar_h": 8,
        "title": {"color": "#f9fafb", "box": "#000000", "box_alpha": 0.88, "border_w": 0, "border_color": "#000000", "size": 60},
        "caption": {"color": "#f9fafb", "box": "#000000", "box_alpha": 0.82, "border_w": 0, "border_color": "#000000", "size": 44},
    },
    "retro_arcade": {
        "name": "레트로 아케이드",
        "accent": "#22c55e", "bar_h": 20,
        "title": {"color": "#fde047", "box": "#1e1b4b", "box_alpha": 0.94, "border_w": 5, "border_color": "#f43f5e", "size": 66},
        "caption": {"color": "#a7f3d0", "box": "#0f172a", "box_alpha": 0.90, "border_w": 4, "border_color": "#22c55e", "size": 46},
    },
}

WIDTH, HEIGHT, FPS = 1080, 1920, 30
LUFS = -14.0
MAX_CUTS = 10
MAX_CUT_SEC = 180.0  # 유튜브 쇼츠 최대 3분


# ─────────────────────────── 유틸 ───────────────────────────
def eprint(*a):
    print(*a, file=sys.stderr)


def parse_time(v) -> float:
    """12 / 12.5 / '0:12' / '1:02:03' → 초(float)"""
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v or "").strip()
    if not s:
        raise ValueError("빈 시간값")
    if ":" not in s:
        return float(s)
    total = 0.0
    for part in s.split(":"):
        total = total * 60 + float(part)
    return total


def fmt_num(x: float) -> str:
    x = round(float(x), 1)
    return str(int(x)) if abs(x - int(x)) < 1e-6 else f"{x:.1f}"


def hex_to_ff(c: str) -> str:
    c = (c or "#000000").strip().lstrip("#")
    if len(c) == 3:
        c = "".join(ch * 2 for ch in c)
    return "0x" + c.upper()


def ff_path(p: str) -> str:
    """ffmpeg 필터 문자열 안의 파일 경로 이스케이프"""
    p = str(p).replace("\\", "/").replace(":", "\\:").replace("'", "\\'")
    return p


def char_units(ch: str) -> float:
    return 1.0 if ord(ch) > 0x2E7F else 0.55


def wrap_text(text: str, max_units: float, max_lines: int) -> list[str]:
    """한글 폭 기준 줄바꿈. max_lines 초과 시 마지막 줄을 …로 줄임."""
    t = " ".join(str(text or "").replace("\r", " ").replace("\n", " ").split())
    if not t:
        return []
    lines, cur, w = [], "", 0.0
    for ch in t:
        cw = char_units(ch)
        if w + cw > max_units and cur:
            lines.append(cur.strip())
            cur, w = "", 0.0
            if ch == " ":
                continue
        cur += ch
        w += cw
    if cur.strip():
        lines.append(cur.strip())
    if len(lines) > max_lines:
        lines = lines[:max_lines]
        last = lines[-1]
        while last and char_units(last) > max_units - 1.0:
            last = last[:-1]
        lines[-1] = last.rstrip() + "…"
    return [ln for ln in lines if ln]


def find_font(cli_font: str | None) -> str:
    if cli_font:
        if os.path.isfile(cli_font):
            return cli_font
        raise SystemExit(f"[오류] 지정한 글꼴 파일이 없습니다: {cli_font}")
    candidates = []
    if os.name == "nt":
        win = os.environ.get("WINDIR", r"C:\Windows")
        candidates += [os.path.join(win, "Fonts", "malgunbd.ttf"), os.path.join(win, "Fonts", "malgun.ttf"),
                       os.path.join(win, "Fonts", "NanumGothicBold.ttf")]
    elif sys.platform == "darwin":
        candidates += ["/System/Library/Fonts/AppleSDGothicNeo.ttc",
                       "/System/Library/Fonts/Supplemental/AppleGothic.ttf"]
    candidates += [
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc",
        "/usr/share/fonts/noto-cjk/NotoSansCJK-Bold.ttc",
        "/usr/share/fonts/truetype/nanum/NanumGothicBold.ttf",
        "/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Bold.ttf",
        "/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.ttf",
        "/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.otf",
    ]
    for c in candidates:
        if os.path.isfile(c):
            return c
    if shutil.which("fc-match"):
        try:
            r = subprocess.run(["fc-match", "-f", "%{file}", "Noto Sans CJK KR:bold"],
                               capture_output=True, text=True, timeout=15)
            p = r.stdout.strip()
            if p and os.path.isfile(p):
                return p
        except Exception:
            pass
    raise SystemExit(
        "[오류] 한글 글꼴을 찾지 못했습니다. Ubuntu: `sudo apt-get install -y fonts-noto-cjk`, "
        "Windows: 보통 C:\\Windows\\Fonts\\malgunbd.ttf 자동 사용. 또는 --font 로 지정하세요."
    )


def run(cmd, cwd=None, quiet=False) -> subprocess.CompletedProcess:
    if not quiet:
        eprint("$ " + " ".join(str(c) for c in cmd[:12]) + (" ..." if len(cmd) > 12 else ""))
    r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True)
    if r.returncode != 0:
        eprint(r.stdout[-2000:])
        eprint(r.stderr[-4000:])
        raise RuntimeError(f"명령 실패 (exit {r.returncode}): {cmd[0]}")
    return r


def have(binary: str) -> str | None:
    return shutil.which(binary)


def ytdlp_prefix() -> list[str]:
    try:
        r = subprocess.run([sys.executable, "-m", "yt_dlp", "--version"],
                           capture_output=True, text=True, timeout=60)
        if r.returncode == 0:
            return [sys.executable, "-m", "yt_dlp"]
    except Exception:
        pass
    exe = shutil.which("yt-dlp")
    if exe:
        return [exe]
    raise RuntimeError("yt-dlp가 설치되어 있지 않습니다. `python -m pip install -U yt-dlp` 후 다시 실행하세요.")


def probe_has_audio(ffprobe: str, path: str) -> bool:
    try:
        r = subprocess.run([ffprobe, "-v", "error", "-select_streams", "a", "-show_entries",
                            "stream=index", "-of", "csv=p=0", path],
                           capture_output=True, text=True, timeout=60)
        return bool(r.stdout.strip())
    except Exception:
        return True


def probe_duration(ffprobe: str, path: str) -> float:
    try:
        r = subprocess.run([ffprobe, "-v", "error", "-show_entries", "format=duration",
                            "-of", "csv=p=0", path], capture_output=True, text=True, timeout=60)
        return float(r.stdout.strip() or 0)
    except Exception:
        return 0.0


# ─────────────────────────── 자막 (SRT) ───────────────────────────
def srt_time(sec: float) -> str:
    sec = max(0.0, float(sec))
    ms = int(round(sec * 1000))
    h, ms = divmod(ms, 3600000)
    m, ms = divmod(ms, 60000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def split_caption_lines(cap: str) -> list[str]:
    raw = str(cap or "").replace("\r", "").strip()
    if not raw:
        return []
    out: list[str] = []
    for ln in [x.strip() for x in raw.split("\n") if x.strip()]:
        if len(ln) <= 26:
            out.append(ln)
            continue
        # 문장 부호 기준 분리
        buf, cur = [], ""
        for ch in ln:
            cur += ch
            if ch in ".!?~。":
                buf.append(cur.strip())
                cur = ""
        if cur.strip():
            buf.append(cur.strip())
        for s in buf:
            if len(s) <= 26:
                out.append(s)
                continue
            c2 = ""
            for w in s.split():
                if c2 and len(c2) + 1 + len(w) > 22:
                    out.append(c2)
                    c2 = w
                else:
                    c2 = (c2 + " " + w).strip()
            if c2:
                out.append(c2)
    return out


def build_srt(caption: str, dur: float) -> str:
    dur = max(0.5, float(dur))
    lines = split_caption_lines(caption)
    if not lines:
        return ""
    total = sum(max(4, len(l)) for l in lines)
    t = 0.0
    cues, n = [], 0
    for i, line in enumerate(lines):
        share = max(4, len(line)) / total
        end = dur if i == len(lines) - 1 else min(dur, t + dur * share)
        if end - t >= 0.15:
            n += 1
            cues.append(f"{n}\n{srt_time(t)} --> {srt_time(end)}\n{line}\n")
        t = end
    return "\n".join(cues)


# ─────────────────────────── ffmpeg 필터 ───────────────────────────
def build_filter_chain(style_id: str, crop_mode: str, title_text: str, caption_text: str,
                       font_path: str, title_file: str, caption_file: str) -> str:
    st = STYLES.get(style_id) or STYLES["dark_news"]
    W, H = WIDTH, HEIGHT

    if crop_mode == "crop":
        head = (f"[0:v]scale={W}:{H}:force_original_aspect_ratio=increase,"
                f"crop={W}:{H},setsar=1,format=yuv420p[base]")
    else:  # blur (기본): 블러 배경 + 원본 전체(중앙)
        head = (
            "[0:v]split=2[bgs][fgs];"
            f"[bgs]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},gblur=sigma=28[bg];"
            f"[fgs]scale={W}:{H}:force_original_aspect_ratio=decrease[fg];"
            "[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p[base]"
        )

    filters = []
    if st["bar_h"] > 0:
        filters.append(f"drawbox=x=0:y=0:w=iw:h={st['bar_h']}:color={hex_to_ff(st['accent'])}@1:t=fill")

    fp = ff_path(font_path)

    if title_text:
        t = st["title"]
        y_title = 96 + st["bar_h"]
        parts = [
            f"drawtext=fontfile='{fp}'", f"textfile={title_file}", "expansion=none",
            f"fontcolor={hex_to_ff(t['color'])}", f"fontsize={t['size']}", "line_spacing=10",
            "text_align=C", "x=(w-text_w)/2", f"y={y_title}",
        ]
        if t["box_alpha"] > 0:
            parts += ["box=1", f"boxcolor={hex_to_ff(t['box'])}@{t['box_alpha']}", "boxborderw=24"]
        if t["border_w"] > 0:
            parts += [f"borderw={t['border_w']}", f"bordercolor={hex_to_ff(t['border_color'])}"]
        filters.append(":".join(parts))

    if caption_text:
        c = st["caption"]
        parts = [
            f"drawtext=fontfile='{fp}'", f"textfile={caption_file}", "expansion=none",
            f"fontcolor={hex_to_ff(c['color'])}", f"fontsize={c['size']}", "line_spacing=8",
            "text_align=C", "x=(w-text_w)/2", "y=h-th-230",
        ]
        if c["box_alpha"] > 0:
            parts += ["box=1", f"boxcolor={hex_to_ff(c['box'])}@{c['box_alpha']}", "boxborderw=20"]
        if c["border_w"] > 0:
            parts += [f"borderw={c['border_w']}", f"bordercolor={hex_to_ff(c['border_color'])}"]
        filters.append(":".join(parts))

    chain = ",".join(filters) if filters else "null"
    return f"{head};[base]{chain}[vout]"


def render_cut(ffmpeg: str, ffprobe: str, src: str, out_path: str, tmpdir: str,
               style_id: str, crop_mode: str, title_text: str, caption_text: str,
               font_path: str, dur: float, lufs: float, is_offline_file: bool = False,
               seek_start: float = 0.0, dry_run: bool = False) -> dict:
    title_lines = wrap_text(title_text, 15.0, 3)
    caption_lines = wrap_text(caption_text, 19.0, 3)
    title_file = "title.txt"
    caption_file = "caption.txt"
    with open(os.path.join(tmpdir, title_file), "w", encoding="utf-8") as f:
        f.write("\n".join(title_lines))
    with open(os.path.join(tmpdir, caption_file), "w", encoding="utf-8") as f:
        f.write("\n".join(caption_lines))

    fc = build_filter_chain(style_id, crop_mode, "\n".join(title_lines), "\n".join(caption_lines),
                            font_path, title_file, caption_file)
    audio_ok = probe_has_audio(ffprobe, src) if not dry_run else True

    cmd = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error"]
    if is_offline_file:
        cmd += ["-ss", f"{seek_start:.3f}", "-t", f"{dur:.3f}"]
    cmd += ["-i", src, "-filter_complex", fc, "-map", "[vout]"]
    if audio_ok:
        cmd += ["-map", "0:a:0?", "-af", f"loudnorm=I={lufs}:TP=-1.5:LRA=11",
                "-c:a", "aac", "-b:a", "192k", "-ar", "48000"]
    else:
        cmd += ["-an"]
    cmd += ["-t", f"{dur:.3f}", "-r", str(FPS), "-c:v", "libx264", "-preset", "medium", "-crf", "20",
            "-pix_fmt", "yuv420p", "-movflags", "+faststart", out_path]

    if dry_run:
        print("[dry-run] " + " ".join(cmd))
        return {"file": out_path, "filter": fc}

    run(cmd, cwd=tmpdir)
    if not os.path.isfile(out_path) or os.path.getsize(out_path) < 1000:
        raise RuntimeError(f"출력 파일이 생성되지 않았습니다: {out_path}")
    return {"file": out_path}


def make_thumbnail(ffmpeg: str, video_path: str, out_jpg: str, at: float = 0.5):
    try:
        subprocess.run([ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
                        "-ss", f"{at:.2f}", "-i", video_path, "-frames:v", "1", "-q:v", "3", out_jpg],
                       capture_output=True, text=True, timeout=120)
    except Exception:
        pass


def download_section(url: str, start: float, end: float, out_base: str, tmpdir: str,
                     cookie: str | None, extra_args: list[str], dry_run: bool = False) -> str:
    prefix = ytdlp_prefix()
    section = f"*{fmt_num(start)}-{fmt_num(end)}"
    fmt = "bv*[height<=1080][ext=mp4]+ba[ext=m4a]/bv*[height<=1080]+ba/b[height<=1080]/b"
    cmd = prefix + [
        "--no-playlist", "--no-warnings", "--newline",
        "-f", fmt,
        "--download-sections", section,
        "--force-keyframes-at-cuts",
        "--merge-output-format", "mp4",
        "-o", out_base + ".%(ext)s",
    ]
    if cookie:
        cmd += ["--cookies", cookie]
    cmd += extra_args + [url]
    if dry_run:
        print("[dry-run] " + " ".join(cmd))
        return out_base + ".mp4"
    run(cmd, cwd=tmpdir)
    cands = [p for p in glob.glob(os.path.join(tmpdir, os.path.basename(out_base) + ".*"))
             if not p.endswith(".part") and not p.endswith(".ytdl")]
    if not cands:
        raise RuntimeError("yt-dlp 다운로드 결과 파일을 찾지 못했습니다 (유튜브 봇 차단/네트워크 오류일 수 있음).")
    cands.sort(key=lambda p: os.path.getsize(p), reverse=True)
    return cands[0]


# ─────────────────────────── 입력 정규화 ───────────────────────────
def load_cuts(raw) -> list[dict]:
    if isinstance(raw, str):
        raw = raw.strip()
        if not raw:
            return []
        if raw[0] not in "[{":
            # 사람이 쓰는 간단 형식: "0:12-0:42" · "0:12-0:42|하단 자막|컷 제목" (여러 개는 쉼표/줄바꿈으로 구분)
            items = []
            for chunk in re.split(r"[\n,]+", raw):
                chunk = chunk.strip()
                if not chunk:
                    continue
                parts = [p.strip() for p in chunk.split("|")]
                m = re.match(r"^\s*([\d:.]+)\s*[-~]\s*([\d:.]+)\s*$", parts[0])
                if not m:
                    raise SystemExit(f"[오류] 컷 구간 형식이 올바르지 않습니다: {chunk!r} (예: 0:12-0:42)")
                items.append({
                    "start": m.group(1), "end": m.group(2),
                    "caption": parts[1] if len(parts) > 1 else "",
                    "title": parts[2] if len(parts) > 2 else "",
                })
            raw = items
        else:
            try:
                raw = json.loads(raw)
            except json.JSONDecodeError as e:
                raise SystemExit(f"[오류] cuts_json 파싱 실패: {e}")
    if isinstance(raw, dict) and "cuts" in raw:
        raw = raw["cuts"]
    if not isinstance(raw, list):
        raise SystemExit("[오류] cuts 는 [{start, end, title?, caption?}, ...] 배열이어야 합니다.")
    cuts = []
    for i, c in enumerate(raw):
        if not isinstance(c, dict):
            raise SystemExit(f"[오류] 컷 #{i + 1} 형식이 잘못됐습니다: {c!r}")
        try:
            s = parse_time(c.get("start"))
            e = parse_time(c.get("end"))
        except Exception as ex:
            raise SystemExit(f"[오류] 컷 #{i + 1} 시간값을 읽을 수 없습니다: {ex}")
        if e <= s:
            raise SystemExit(f"[오류] 컷 #{i + 1}: 끝({e})이 시작({s})보다 커야 합니다.")
        if e - s > MAX_CUT_SEC:
            raise SystemExit(f"[오류] 컷 #{i + 1}: {e - s:.1f}초 — 쇼츠는 최대 {int(MAX_CUT_SEC)}초(3분)입니다.")
        cuts.append({
            "index": len(cuts) + 1,
            "start": round(s, 2), "end": round(e, 2),
            "title": str(c.get("title") or "").strip(),
            "caption": str(c.get("caption") or "").strip(),
        })
    return cuts[:MAX_CUTS]


def parse_args(argv):
    p = argparse.ArgumentParser(description="쇼츠컷 — 유튜브 롱폼 → 9:16 쇼츠 자동 컷편집")
    p.add_argument("--payload", help="웹앱이 내보낸 JSON 파일 (youtube_url, cuts_json, title, crop_mode, style, ...)")
    p.add_argument("--url", "--video-url", dest="url", help="유튜브 영상 URL (또는 11자 영상 ID)")
    p.add_argument("--cuts", help='컷 구간 JSON: [{"start":12,"end":42,"title":"","caption":"하단 자막"}]')
    p.add_argument("--cuts-file", help="컷 구간 JSON 파일 경로")
    p.add_argument("--title", default="", help="상단 훅 제목 (컷별 title이 비었을 때 사용)")
    p.add_argument("--crop-mode", choices=["blur", "crop"], default=None, help="blur=블러 배경+원본 전체 / crop=중앙 크롭")
    p.add_argument("--style", default=None, choices=list(STYLES.keys()), help="스타일 템플릿 6종")
    p.add_argument("--hashtags", default="")
    p.add_argument("--description", default="")
    p.add_argument("--pinned-comment", default="")
    p.add_argument("--input-file", help="유튜브 대신 로컬 영상 파일 사용 (오프라인/테스트용)")
    p.add_argument("--cookie", help="yt-dlp cookies.txt (선택, 봇 차단 우회용)")
    p.add_argument("--ytdlp-arg", action="append", default=[], help="yt-dlp에 추가로 넘길 인자 (반복 가능)")
    p.add_argument("--outdir", default="output", help="출력 폴더 (기본: output)")
    p.add_argument("--font", help="한글 글꼴 파일 경로 (선택)")
    p.add_argument("--lufs", type=float, default=LUFS, help="오디오 정규화 목표 (기본 -14 LUFS)")
    p.add_argument("--width", type=int, default=WIDTH)
    p.add_argument("--height", type=int, default=HEIGHT)
    p.add_argument("--dry-run", action="store_true", help="실제 렌더 없이 명령만 출력")
    p.add_argument("--keep-temp", action="store_true", help="임시 폴더 유지")
    return p.parse_args(argv)


def main(argv=None) -> int:
    args = parse_args(argv if argv is not None else sys.argv[1:])
    global WIDTH, HEIGHT
    WIDTH, HEIGHT = args.width, args.height

    payload = {}
    if args.payload:
        with open(args.payload, "r", encoding="utf-8") as f:
            payload = json.load(f)

    def pick(cli_val, key, default=""):
        if cli_val not in (None, "", []):
            return cli_val
        return payload.get(key, default)

    url = pick(args.url, "youtube_url", "")
    cuts_raw = args.cuts if args.cuts else (args.cuts_file if args.cuts_file else payload.get("cuts_json", ""))
    if args.cuts_file and not args.cuts:
        with open(args.cuts_file, "r", encoding="utf-8") as f:
            cuts_raw = f.read()
    title = pick(args.title, "title", "")
    crop_mode = args.crop_mode or payload.get("crop_mode", "blur")
    style = args.style or payload.get("style", "dark_news")
    if style not in STYLES:
        eprint(f"[경고] 알 수 없는 스타일 '{style}' → dark_news 사용")
        style = "dark_news"
    if crop_mode not in ("blur", "crop"):
        crop_mode = "blur"
    hashtags = pick(args.hashtags, "hashtags", "")
    description = pick(args.description, "description", "")
    pinned = pick(args.pinned_comment, "pinned_comment", "")

    cuts = load_cuts(cuts_raw)
    if not cuts:
        eprint("[오류] 컷 구간(cuts)이 비어 있습니다. 웹앱 3번 탭에서 구간을 만들어 --cuts 로 넘기거나 --payload 를 사용하세요.")
        return 2

    input_file = args.input_file
    if not input_file and not url:
        eprint("[오류] --url (유튜브 링크) 또는 --input-file (로컬 영상) 중 하나가 필요합니다.")
        return 2
    if not input_file and not url.startswith("http") and len(url) == 11:
        url = "https://www.youtube.com/watch?v=" + url

    ffmpeg = have("ffmpeg")
    ffprobe = have("ffprobe")
    if not ffmpeg or not ffprobe:
        eprint("[오류] ffmpeg / ffprobe 가 필요합니다. Windows: `winget install Gyan.FFmpeg` · Ubuntu: `sudo apt-get install -y ffmpeg`")
        return 2

    font_path = find_font(args.font)
    outdir = os.path.abspath(args.outdir)
    os.makedirs(outdir, exist_ok=True)
    tmpdir = tempfile.mkdtemp(prefix="shortscut_")
    st = STYLES[style]

    # 영상 ID 추출 (meta 용)
    video_id = ""
    if url:
        m = re.search(r"(?:v=|youtu\.be/|shorts/|live/|embed/)([A-Za-z0-9_-]{11})", url)
        video_id = m.group(1) if m else (url if len(url) == 11 else "")

    eprint(f"🎬 쇼츠컷 v{VERSION} · 스타일: {st['name']} · 배치: {crop_mode} · 컷 {len(cuts)}개")
    eprint(f"   글꼴: {font_path}")
    eprint(f"   출력: {outdir}")

    source_duration = 0.0
    if input_file:
        if not os.path.isfile(input_file):
            eprint(f"[오류] 입력 파일이 없습니다: {input_file}")
            return 2
        input_file = os.path.abspath(input_file)
        source_duration = probe_duration(ffprobe, input_file)

    results = []
    failures = []
    t0 = time.time()

    for c in cuts:
        idx = c["index"]
        start, end = c["start"], c["end"]
        dur = round(end - start, 2)
        cut_title = c["title"] or title
        caption = c["caption"]
        eprint(f"\n[{idx}/{len(cuts)}] 컷 {idx}: {fmt_num(start)}s ~ {fmt_num(end)}s ({fmt_num(dur)}초) · 제목: {cut_title or '(없음)'}")

        out_mp4 = os.path.join(outdir, f"short_{idx}.mp4")
        out_srt = os.path.join(outdir, f"short_{idx}.srt")
        out_thumb = os.path.join(outdir, f"thumbnail_{idx}.jpg")

        # 자막 파일은 렌더 전에 먼저 기록 (실패해도 남게)
        srt_text = build_srt(caption, dur)
        if srt_text:
            with open(out_srt, "w", encoding="utf-8") as f:
                f.write(srt_text)

        try:
            if input_file:
                src_path = input_file
                seek = start
            else:
                out_base = f"raw_{idx}"
                src_path = download_section(url, start, end, out_base, tmpdir, args.cookie, args.ytdlp_arg, args.dry_run)
                if not os.path.isabs(src_path):
                    src_path = os.path.abspath(src_path)
                seek = 0.0

            render_cut(ffmpeg, ffprobe, src_path, out_mp4, tmpdir, style, crop_mode,
                       cut_title, caption, font_path, dur, args.lufs,
                       is_offline_file=bool(input_file), seek_start=seek, dry_run=args.dry_run)

            if not args.dry_run:
                make_thumbnail(ffmpeg, out_mp4, out_thumb, at=min(0.5, max(0.0, dur / 2)))
                size_mb = os.path.getsize(out_mp4) / (1024 * 1024)
                eprint(f"   ✅ {out_mp4} ({size_mb:.1f} MB)")

            results.append({
                "index": idx,
                "start": start, "end": end, "durationSec": dur,
                "title": cut_title, "caption": caption,
                "file": f"output/short_{idx}.mp4",
                "srt": f"output/short_{idx}.srt" if srt_text else "",
                "thumbnail": f"output/thumbnail_{idx}.jpg",
                "style": style, "cropMode": crop_mode,
            })
        except Exception as ex:
            eprint(f"   ❌ 컷 {idx} 실패: {ex}")
            failures.append({"index": idx, "error": str(ex)})

    meta = {
        "generator": "shortscut-make_shorts.py",
        "version": VERSION,
        "createdAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": {
            "url": url, "videoId": video_id,
            "inputFile": os.path.basename(input_file) if input_file else "",
            "durationSec": round(source_duration, 1) if source_duration else None,
        },
        "style": style, "styleName": st["name"], "cropMode": crop_mode,
        "title": title, "hashtags": hashtags, "description": description, "pinnedComment": pinned,
        "render": {"width": WIDTH, "height": HEIGHT, "fps": FPS, "audioLufs": args.lufs,
                   "background": crop_mode, "videoCodec": "libx264", "audioCodec": "aac"},
        "shorts": results,
        "failures": failures,
        "elapsedSec": round(time.time() - t0, 1),
        "dryRun": bool(args.dry_run),
    }
    meta_path = os.path.join(outdir, "meta.json")
    if not args.dry_run:
        with open(meta_path, "w", encoding="utf-8") as f:
            json.dump(meta, f, ensure_ascii=False, indent=2)
        eprint(f"\n📄 meta.json → {meta_path}")
        eprint(f"🎉 완료: 성공 {len(results)}개 / 실패 {len(failures)}개 ({meta['elapsedSec']}초)")

    if not args.keep_temp:
        shutil.rmtree(tmpdir, ignore_errors=True)
    else:
        eprint(f"임시 폴더 유지: {tmpdir}")

    if failures and not results:
        return 1
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except RuntimeError as e:
        eprint(f"[오류] {e}")
        sys.exit(1)
    except KeyboardInterrupt:
        eprint("\n중단됨")
        sys.exit(130)
