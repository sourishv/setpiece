"""Composes the demo video from tools/record.mjs's footage: title card, the app with captions and the mouse drawn in,
how it works, how it was built (with the real test and IDE output), closing card. Silent, 1920x1080, 30 fps, H.264.

    python tools/make_video.py
    (needs Pillow and imageio-ffmpeg, both free: python -m pip install pillow imageio-ffmpeg)

Input:  build/video/record.json and build/video/frames/ (from node tools/record.mjs)
        build/video/e2e.txt and build/video/idea.txt (output of node tools/e2e.mjs and tools/idea-check.ps1), optional
Output: build/video/setpiece-demo.mp4
"""
from __future__ import annotations

import json
import subprocess
import textwrap
from pathlib import Path

import imageio_ffmpeg
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
VID = ROOT / "build" / "video"
W, H, FPS = 1920, 1080, 30
FONT, FONT_BOLD, MONO = "C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/segoeuib.ttf", "C:/Windows/Fonts/consola.ttf"
BG, PANEL, LINE = (11, 15, 23), (18, 24, 38), (34, 43, 61)
TEXT, DIM, ACCENT, OP = (232, 237, 246), (139, 151, 173), (94, 200, 242), (255, 194, 75)
LAG = 0.12  # screencast frames arrive a little after the page paints them


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(FONT_BOLD if bold else FONT, size)


def mono(size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(MONO, size)


def wrap(d: ImageDraw.ImageDraw, text: str, f: ImageFont.FreeTypeFont, width: int) -> list[str]:
    lines: list[str] = []
    for para in text.split("\n"):
        line = ""
        for word in para.split(" "):
            test = (line + " " + word).strip()
            if d.textlength(test, font=f) <= width:
                line = test
            else:
                lines.append(line)
                line = word
        lines.append(line)
    return lines


def background() -> Image.Image:
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    for y in range(H):
        c = y / H
        d.line([(0, y), (W, y)], fill=(int(11 + 8 * c), int(15 + 10 * c), int(23 + 16 * c)))
    return img


def spaced(d: ImageDraw.ImageDraw, xy: tuple[int, int], text: str, f: ImageFont.FreeTypeFont, gap: int, fill) -> None:
    x, y = xy
    for ch in text:
        d.text((x, y), ch, font=f, fill=fill)
        x += d.textlength(ch, font=f) + gap


def title_card() -> Image.Image:
    img = background()
    d = ImageDraw.Draw(img)
    spaced(d, (160, 330), "SETPIECE", font(120, True), 22, TEXT)
    d.text((164, 500), "Scout a VALORANT opponent from real pro and Game Changers matches:", font=font(46), fill=TEXT)
    d.text((164, 562), "utility setups, the Operator, sites, economy and players, by callout.", font=font(46), fill=TEXT)
    d.text((164, 680), "Runs on your machine, on the GRID match data from the hackathon's data repository.", font=font(32), fill=DIM)
    d.text((164, 940), "Cloud9 × JetBrains \u201cSky's The Limit\u201d hackathon · Category 1: VALORANT tactical scouting",
           font=font(28), fill=DIM)
    return img


def box(d: ImageDraw.ImageDraw, xy, label: str, body: str, accent) -> None:
    x0, y0, x1, y1 = xy
    d.rounded_rectangle(xy, 14, fill=PANEL, outline=LINE, width=2)
    d.rectangle((x0, y0 + 14, x0 + 5, y1 - 14), fill=accent)
    d.text((x0 + 26, y0 + 22), label, font=font(30, True), fill=TEXT)
    for i, line in enumerate(wrap(d, body, font(24), x1 - x0 - 50)):
        d.text((x0 + 26, y0 + 70 + i * 34), line, font=font(24), fill=DIM)


def how_card() -> Image.Image:
    img = background()
    d = ImageDraw.Draw(img)
    d.text((120, 90), "How it works", font=font(64, True), fill=TEXT)
    steps = [
        ("GRID event feed", "Each series file is streamed from its .zst archive, never unpacked to disk.", ACCENT),
        ("Ability supplement", "Where the caster stood and aimed, joined to the feed on the GRID event ID.", ACCENT),
        ("Round records", "Casts, kills, plants, buys, damage and how each round ended, cached on your machine.", OP),
        ("Riot's map data", "Sites and callouts by position: the feed's coordinates are the game's own.", OP),
        ("Scouting sheet", "Minimap, report and tables, served only on 127.0.0.1.", (79, 224, 176)),
    ]
    bw, gap, y0 = 300, 50, 300
    for i, (label, body, accent) in enumerate(steps):
        x = 120 + i * (bw + gap)
        box(d, (x, y0, x + bw, y0 + 330), label, body, accent)
        if i < len(steps) - 1:
            ax = x + bw + 8
            d.line([(ax, y0 + 165), (ax + gap - 18, y0 + 165)], fill=DIM, width=4)
            d.polygon([(ax + gap - 16, y0 + 155), (ax + gap - 4, y0 + 165), (ax + gap - 16, y0 + 175)], fill=DIM)
    notes = [
        "Setups: same player and ability, within 4.5 m, aimed within 25°, in 2 or more rounds.",
        "Every plant is named by its nearest site, every spot by its nearest callout (valorant-api.com).",
        "Buy types from the team's loadout when the buy phase ends: eco under 5,000 credits, full buy 20,000+.",
    ]
    for i, n in enumerate(notes):
        d.text((120, 720 + i * 56), "•  " + n, font=font(30), fill=TEXT)
    return img


def tail(path: Path, n: int) -> list[str]:
    if not path.exists():
        return []
    lines = [l.rstrip() for l in path.read_text(encoding="utf-8", errors="replace").splitlines() if l.strip()]
    return lines[-n:]


def built_card() -> Image.Image:
    img = background()
    d = ImageDraw.Draw(img)
    d.text((120, 80), "How it was built", font=font(64, True), fill=TEXT)
    bullets = [
        "Claude Code, an AI coding agent, wrote the Kotlin, the web page and the tests from the hackathon brief and the "
        "data's documentation. It checked each step on the real data.",
        "IntelliJ IDEA is the quality gate: its formatter and inspections run headless on every change.",
        "A browser test drives the real page on the real data: 26 checks, from opening on Cloud9 to every tab and filter.",
    ]
    y = 200
    for b in bullets:
        for i, line in enumerate(wrap(d, b, font(32), 1640)):
            d.text((150 if i else 120, y), ("•  " if i == 0 else "") + line, font=font(32), fill=TEXT)
            y += 46
        y += 14
    e2e = [l for l in tail(VID / "e2e.txt", 40)
           if (l.startswith(("ok", "FAIL")) or "checks passed" in l) and "server starts" not in l]
    idea = tail(VID / "idea.txt", 1)
    out = ["> node tools/e2e.mjs"] + e2e[:6] + (["  …"] if len(e2e) > 7 else []) + e2e[-1:] + \
          ["", "> tools/idea-check.ps1"] + idea
    top = max(y + 20, 560)
    d.rounded_rectangle((120, top, W - 120, H - 70), 14, fill=(8, 11, 17), outline=LINE, width=2)
    f = mono(25)
    for i, line in enumerate(out[:13]):
        col = ACCENT if line.startswith(">") else ((79, 224, 176) if line.startswith("ok") or "passed" in line or "clean" in line else DIM)
        d.text((150, top + 24 + i * 32), line[:118], font=f, fill=col)
    return img


def end_card() -> Image.Image:
    img = background()
    d = ImageDraw.Draw(img)
    d.text((120, 110), "Run it on your machine", font=font(64, True), fill=TEXT)
    code = [
        "git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git",
        "cd stl-hackathon-2026-grid-starter && git sparse-checkout set val val-ability-supplements meta && cd ..",
        "git clone https://github.com/sourishv/setpiece.git",
        "cd setpiece && ./gradlew run          # opens http://127.0.0.1:7979",
    ]
    d.rounded_rectangle((120, 240, W - 120, 470), 14, fill=(8, 11, 17), outline=LINE, width=2)
    for i, line in enumerate(code):
        d.text((150, 268 + i * 46), line, font=mono(27), fill=ACCENT if i == 3 else TEXT)
    d.text((120, 530), "github.com/sourishv/setpiece", font=font(52, True), fill=TEXT)
    d.text((120, 610), "The match data stays on your machine: Setpiece reads your local clone and serves only on 127.0.0.1.",
           font=font(30), fill=TEXT)
    d.text((120, 660), "Open source (MIT). The license covers the code, not the match data.", font=font(30), fill=DIM)
    d.text((120, 924), "Match data: GRID esports data from the Cloud9 × JetBrains hackathon starter.", font=font(24), fill=DIM)
    d.text((120, 960), "Map callouts, minimaps and agent icons: Riot's game data via valorant-api.com.", font=font(24), fill=DIM)
    d.text((120, 996), "VALORANT is a trademark of Riot Games, Inc. Setpiece is not endorsed by Riot Games.", font=font(24), fill=DIM)
    return img


# ------------------------------------------------------------------ overlays on the footage
def caption_layer(text: str) -> tuple[Image.Image, tuple[int, int]]:
    probe = ImageDraw.Draw(Image.new("RGBA", (1, 1)))
    f = font(34)
    lines = wrap(probe, text, f, 1000)
    w = int(max(probe.textlength(l, font=f) for l in lines)) + 80
    h = 30 + 48 * len(lines)
    layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.rounded_rectangle((0, 0, w - 1, h - 1), 16, fill=(6, 9, 15, 232), outline=(94, 200, 242, 150), width=2)
    for i, l in enumerate(lines):
        d.text((40, 14 + i * 48), l, font=f, fill=TEXT)
    # Over the map column (x 250-1380), so the side panels the mouse is pointing at stay visible.
    return layer, (815 - w // 2, H - h - 60)


def overlay_layer(text: str) -> tuple[Image.Image, tuple[int, int]]:
    f = mono(21)
    lines: list[str] = []
    for l in text.splitlines():
        lines += textwrap.wrap(l, 96, subsequent_indent="    ") or [""]
    lines = lines[:26]
    w, h = 1240, 110 + 29 * len(lines)
    layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.rounded_rectangle((0, 0, w - 1, h - 1), 16, fill=(10, 14, 22, 246), outline=ACCENT, width=2)
    d.text((34, 24), "Copied to the clipboard", font=font(30, True), fill=ACCENT)
    for i, l in enumerate(lines):
        d.text((34, 80 + i * 29), l, font=f, fill=TEXT)
    return layer, ((W - w) // 2, max(40, (H - 200 - h) // 2))


def badge_layer(text: str) -> tuple[Image.Image, tuple[int, int]]:
    f = font(30, True)
    w = int(ImageDraw.Draw(Image.new("RGBA", (1, 1))).textlength(text, font=f)) + 56
    layer = Image.new("RGBA", (w, 58), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.rounded_rectangle((0, 0, w - 1, 57), 29, fill=(255, 194, 75, 240))
    d.text((28, 9), text, font=f, fill=(26, 18, 5))
    return layer, ((W - w) // 2, 90)


CURSOR = [(0, 0), (0, 30), (8, 23), (14, 36), (19, 34), (13, 21), (23, 21)]


def draw_cursor(img: Image.Image, x: float, y: float, ripple: float | None) -> None:
    d = ImageDraw.Draw(img, "RGBA")
    if ripple is not None:
        r = 10 + 34 * ripple
        a = int(220 * (1 - ripple))
        d.ellipse((x - r, y - r, x + r, y + r), outline=(94, 200, 242, a), width=4)
    pts = [(x + px * 1.15, y + py * 1.15) for px, py in CURSOR]
    d.polygon([(px + 2, py + 2) for px, py in pts], fill=(0, 0, 0, 90))
    d.polygon(pts, fill=(255, 255, 255, 255), outline=(0, 0, 0, 255))


# ------------------------------------------------------------------ output
class Writer:
    def __init__(self, out: Path):
        self.proc = subprocess.Popen(
            [imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
             "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p",
             "-preset", "medium", "-crf", "18", "-movflags", "+faststart", str(out)], stdin=subprocess.PIPE)
        self.frames = 0

    def put(self, img: Image.Image) -> None:
        self.proc.stdin.write(img.convert("RGB").tobytes())
        self.frames += 1

    def hold(self, img: Image.Image, seconds: float, fade: float = 0.4) -> None:
        n, nf = int(seconds * FPS), int(fade * FPS)
        black = Image.new("RGB", (W, H), (0, 0, 0))
        for i in range(n):
            k = min(1.0, (i + 1) / nf, (n - i) / nf) if nf else 1.0
            self.put(img if k >= 1 else Image.blend(black, img, k))

    def close(self) -> None:
        self.proc.stdin.close()
        self.proc.wait()


def footage(w: Writer) -> float:
    rec = json.loads((VID / "record.json").read_text(encoding="utf-8"))
    frames = sorted(rec["frames"], key=lambda f: f["t"])
    cursor = rec["cursor"]
    marks = rec["marks"]
    t0, end = rec["t0"], rec["end"]
    speeds = [(m["t"], m["speed"]) for m in marks if "speed" in m]
    caps = [(m["t"], m.get("caption", ""), m.get("overlay")) for m in marks if "caption" in m]
    clicks = [c["t"] for c in cursor if c.get("click")]
    cache: dict[str, Image.Image] = {}
    layers: dict[str, tuple[Image.Image, tuple[int, int]]] = {}

    def layer(kind: str, text: str):
        key = kind + "\0" + text
        if key not in layers:
            layers[key] = {"cap": caption_layer, "over": overlay_layer, "badge": badge_layer}[kind](text)
        return layers[key]

    def frame_at(t: float) -> Image.Image:
        f = frames[0]
        for x in frames:
            if x["t"] - LAG <= t:
                f = x
            else:
                break
        if f["file"] not in cache:
            cache.clear()
            cache[f["file"]] = Image.open(VID / "frames" / f["file"]).convert("RGBA")
        return cache[f["file"]]

    def mouse_at(t: float) -> tuple[float, float]:
        prev = cursor[0]
        for c in cursor:
            if c["t"] > t:
                if c["t"] - prev["t"] > 0.2 or c["t"] == prev["t"]:
                    return prev["x"], prev["y"]
                k = (t - prev["t"]) / (c["t"] - prev["t"])
                return prev["x"] + (c["x"] - prev["x"]) * k, prev["y"] + (c["y"] - prev["y"]) * k
            prev = c
        return prev["x"], prev["y"]

    t, out_frames = t0, 0
    first_cap = caps[0][0] if caps else t0
    while t < end:
        speed = 1
        for st, sp in speeds:
            if st <= t:
                speed = sp
        img = frame_at(t).copy()
        cap = next((c for c in reversed(caps) if c[0] <= max(t, first_cap)), None)
        if cap and cap[2]:
            lay, pos = layer("over", cap[2])
            img.alpha_composite(lay, pos)
        if cap and cap[1]:
            lay, pos = layer("cap", cap[1])
            img.alpha_composite(lay, pos)
        if speed > 1:
            lay, pos = layer("badge", f"{speed}× speed: reading the data files")
            img.alpha_composite(lay, pos)
        ripple = next(((t - c) / 0.45 for c in clicks if 0 <= t - c < 0.45), None)
        draw_cursor(img, *mouse_at(t), ripple)
        if out_frames < 12:  # fade in from the title card
            img = Image.blend(Image.new("RGBA", (W, H), (0, 0, 0, 255)), img, (out_frames + 1) / 12)
        w.put(img)
        out_frames += 1
        t += speed / FPS
    return out_frames / FPS


def main() -> None:
    out = VID / "setpiece-demo.mp4"
    w = Writer(out)
    w.hold(title_card(), 5.0)
    app = footage(w)
    w.hold(how_card(), 11.0)
    w.hold(built_card(), 11.0)
    w.hold(end_card(), 9.0)
    w.close()
    total = w.frames / FPS
    print(f"{out}  {total:.1f} s  (footage {app:.1f} s)")
    if total >= 180:
        raise SystemExit("too long: the hackathon allows under 3 minutes")


if __name__ == "__main__":
    main()
