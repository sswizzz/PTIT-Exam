#!/usr/bin/env python3
"""Extract exam questions, answers, explanations, and images from the 4 study PDFs."""

from __future__ import annotations

import hashlib
import json
import re
import struct
import unicodedata
import zlib
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pypdf

ROOT_DIR = Path(__file__).resolve().parent.parent
WEB_DIR = ROOT_DIR / "web"
DATA_DIR = WEB_DIR / "data"
IMG_DIR = WEB_DIR / "assets" / "images"

PDF_HDH_KEY = ROOT_DIR / "300 câu HĐH key.pdf"
PDF_HDH_RAW = ROOT_DIR / "300 câu HĐH - đề lý thuyết.pdf"
PDF_MMT_INT = ROOT_DIR / "Ngân hàng Mạng máy tính.pdf"
PDF_MMT_DHTX = ROOT_DIR / "Ngân hàng đề thi môn học Mạng máy tính.pdf"
PDF_LSD = ROOT_DIR / "Lịch sử đảng PTIT.pdf"


# ---------------------------------------------------------------------------
# Text & Image Helpers
# ---------------------------------------------------------------------------

def normalize_text(text: str) -> str:
    """Normalize Unicode (NFC), fix legacy PDF font artifacts, and tidy spacing."""
    if not text:
        return ""
    text = unicodedata.normalize("NFC", text)
    # Common Vietnamese font-encoding artifact in older PTIT/HĐH PDFs (ñ -> đ, Ñ -> Đ)
    text = text.replace("ñ", "đ").replace("Ñ", "Đ")
    text = text.replace("\u200b", "").replace("\ufeff", "").replace("\xad", "")
    return text


def clean_multiline(text: str) -> str:
    text = normalize_text(text)
    lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in text.splitlines()]
    out: list[str] = []
    for ln in lines:
        if ln or (out and out[-1] != ""):
            out.append(ln)
    return "\n".join(out).strip()


def clean_inline(text: str) -> str:
    text = normalize_text(text)
    return re.sub(r"\s+", " ", text).strip()


def _png_chunk(tag: bytes, data: bytes) -> bytes:
    return (
        struct.pack("!I", len(data))
        + tag
        + data
        + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    )


def encode_rgb_png(width: int, height: int, rgb_bytes: bytes) -> bytes:
    """Encode raw 8-bit RGB scanlines into a PNG without Pillow."""
    stride = width * 3
    raw = bytearray()
    for y in range(height):
        raw.append(0)
        start = y * stride
        raw.extend(rgb_bytes[start : start + stride])
    ihdr = struct.pack("!IIBBBBB", width, height, 8, 2, 0, 0, 0)
    idat = zlib.compress(bytes(raw), level=6)
    return (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", idat)
        + _png_chunk(b"IEND", b"")
    )


def save_pdf_image(img_obj: Any, out_stem: Path) -> Path | None:
    """Save a pypdf Image XObject to .jpg or .png using stdlib only."""
    flt = str(img_obj.get("/Filter", ""))
    width = int(img_obj.get("/Width", 0))
    height = int(img_obj.get("/Height", 0))
    if not width or not height:
        return None

    if "/DCTDecode" in flt:
        raw = getattr(img_obj, "_data", None)
        if not raw:
            return None
        out_path = out_stem.with_suffix(".jpg")
        out_path.write_bytes(raw)
        return out_path

    if "/FlateDecode" in flt:
        data = img_obj.get_data()
        cs = img_obj.get("/ColorSpace")
        if hasattr(cs, "get_object"):
            cs = cs.get_object()
        bpc = int(img_obj.get("/BitsPerComponent", 8))

        if cs == "/DeviceRGB" and bpc == 8:
            expected = width * height * 3
            if len(data) < expected:
                return None
            out_path = out_stem.with_suffix(".png")
            out_path.write_bytes(encode_rgb_png(width, height, data[:expected]))
            return out_path

        if cs == "/DeviceGray" and bpc == 8:
            rgb = bytearray(width * height * 3)
            for i, g in enumerate(data[: width * height]):
                rgb[i * 3 : i * 3 + 3] = bytes((g, g, g))
            out_path = out_stem.with_suffix(".png")
            out_path.write_bytes(encode_rgb_png(width, height, bytes(rgb)))
            return out_path

        if isinstance(cs, list) and str(cs[0]) == "/Indexed":
            hival = int(cs[2])
            lookup_obj = cs[3].get_object() if hasattr(cs[3], "get_object") else cs[3]
            palette = lookup_obj.get_data() if hasattr(lookup_obj, "get_data") else bytes(lookup_obj)
            num_colors = hival + 1
            if len(palette) < num_colors * 3:
                return None

            rgb = bytearray(width * height * 3)
            if bpc == 4:
                row_bytes = (width + 1) // 2
                for y in range(height):
                    row_off = y * row_bytes
                    for x in range(width):
                        b = data[row_off + (x // 2)]
                        idx = (b >> 4) if (x % 2 == 0) else (b & 0x0F)
                        idx = min(idx, hival)
                        dst = (y * width + x) * 3
                        src = idx * 3
                        rgb[dst : dst + 3] = palette[src : src + 3]
            elif bpc == 8:
                for i in range(width * height):
                    idx = min(data[i], hival)
                    src = idx * 3
                    rgb[i * 3 : i * 3 + 3] = palette[src : src + 3]
            else:
                return None

            out_path = out_stem.with_suffix(".png")
            out_path.write_bytes(encode_rgb_png(width, height, bytes(rgb)))
            return out_path

    return None


def extract_page_image_placements(page: Any) -> list[tuple[str, float]]:
    """Return [(xobject_name, y_center), ...] in order of appearance."""
    contents = page.get_contents()
    if contents is None:
        return []
    raw = contents.get_data().decode("latin1", errors="ignore")
    placements: list[tuple[str, float]] = []
    tokens = re.findall(
        r"(?:[-+]?\d*\.?\d+\s+){6}cm|/[A-Za-z0-9_.-]+\s+Do|\bq\b|\bQ\b",
        raw,
    )
    stack: list[float] = [0.0]
    for tok in tokens:
        if tok == "q":
            stack.append(stack[-1])
        elif tok == "Q":
            if len(stack) > 1:
                stack.pop()
        elif tok.endswith("cm"):
            nums = tok.split()
            try:
                d = float(nums[3])
                ty = float(nums[5])
                stack[-1] = ty + d * 0.5
            except (ValueError, IndexError):
                pass
        elif tok.endswith("Do"):
            name = "/" + tok.split()[0].lstrip("/")
            placements.append((name, stack[-1]))
    return placements


def extract_page_lines_with_y(page: Any) -> list[tuple[float, str]]:
    """Extract text lines grouped by Y coordinate (top-to-bottom)."""
    fragments: list[tuple[float, float, str]] = []

    def visitor(text: str, cm: list[float], tm: list[float], font_dict: Any, font_size: float) -> None:
        if text and text.strip():
            fragments.append((float(tm[5]), float(tm[4]), text))

    page.extract_text(visitor_text=visitor)
    if not fragments:
        return []

    fragments.sort(key=lambda item: (-item[0], item[1]))
    lines: list[tuple[float, list[tuple[float, str]]]] = []
    for y, x, txt in fragments:
        if lines and abs(lines[-1][0] - y) <= 3.5:
            lines[-1][1].append((x, txt))
        else:
            lines.append((y, [(x, txt)]))

    result: list[tuple[float, str]] = []
    for y, parts in lines:
        parts.sort(key=lambda p: p[0])
        joined = ""
        for _, ptxt in parts:
            if not joined:
                joined = ptxt
            elif joined.endswith(" ") or ptxt.startswith(" "):
                joined += ptxt
            else:
                joined += ptxt
        joined = normalize_text(re.sub(r"[ \t]+", " ", joined)).strip()
        if joined:
            result.append((y, joined))
    return result


# ---------------------------------------------------------------------------
# 1. Extract HĐH (300 câu HĐH key.pdf + cross-check 300 câu HĐH - đề lý thuyết.pdf)
# ---------------------------------------------------------------------------

RE_HDH_HEADER = re.compile(r"^Huy INIT và Team OS Page \d+\s*$", re.I)
RE_HDH_CHAPTER = re.compile(r"^(CHƯƠNG\s+\d+\s*:.*)$", re.I)
RE_HDH_SUBSEC = re.compile(r"^(\d+(?:\.\d+)+\.?\s+[A-ZÀ-ỸĐ0-9].*)$")
RE_HDH_SUBSEC_3 = re.compile(r"^(\d+\.\d+\.\d+\.?\s+\S.*)$")
RE_HDH_Q_CAU = re.compile(r"^Câu\s*(\d+)\s*[:.]?\s*(.*)$", re.I)
RE_HDH_Q_NUM = re.compile(r"^(\d+)\s*[.,/]\s*(.+)$")
RE_HDH_OPT_STRICT = re.compile(r"^([A-Fa-f])\s*[:.,/)]\s*(.*)$")
RE_HDH_OPT_LOOSE = re.compile(r"^([A-Fa-f])(?:\s+|(?=[A-ZĐ]))(.+)$")
RE_HDH_ANS = re.compile(r"^(?:[•\-*]\s*)?Đáp\s*b?[AÁaá]n\s*[:.]?\s*([A-Fa-f])?\b(.*)$", re.I)
RE_HDH_ANS_ARROW = re.compile(r"^=>>\s*([A-Fa-f])\b(.*)$", re.I)
RE_HDH_EXPL = re.compile(r"^(?:[•\-*]\s*)?Giải\s*thích\s*[:.]?\s*(.*)$", re.I)


def extract_hdh() -> tuple[dict[str, Any], dict[str, Any]]:
    reader = pypdf.PdfReader(str(PDF_HDH_KEY))
    raw_reader = pypdf.PdfReader(str(PDF_HDH_RAW))

    page_images: dict[int, list[tuple[str, float]]] = {}
    for pi in range(1, len(reader.pages)):
        page = reader.pages[pi]
        res = page.get("/Resources")
        if not res:
            continue
        xo = res.get_object().get("/XObject")
        if not xo:
            continue
        xo_obj = xo.get_object()
        placements = extract_page_image_placements(page)
        y_by_name = {name: y for name, y in placements}
        saved_on_page: list[tuple[str, float]] = []
        img_idx = 0
        for name, ref in xo_obj.items():
            obj = ref.get_object()
            if obj.get("/Subtype") == "/Image":
                img_idx += 1
                stem = IMG_DIR / f"hdh_p{pi + 1}_{img_idx}"
                saved = save_pdf_image(obj, stem)
                if saved:
                    rel = f"assets/images/{saved.name}"
                    saved_on_page.append((rel, y_by_name.get(name, 400.0)))
        if saved_on_page:
            page_images[pi + 1] = saved_on_page

    questions: list[dict[str, Any]] = []
    sections_order: list[str] = []
    current_chapter = "CHƯƠNG 1: GIỚI THIỆU CHUNG"
    current_subsec = ""
    current_q: dict[str, Any] | None = None
    state = "idle"  # idle | question | option | explanation
    current_opt: str | None = None
    # Track lines accumulated during explanation; None marks a blank-line paragraph break
    expl_buffer: list[tuple[str, int, float] | None] = []
    page_q_positions: dict[int, list[tuple[int, float]]] = {}

    def flush_expl_buffer() -> None:
        nonlocal expl_buffer
        if current_q is not None and expl_buffer:
            txt = "\n".join(x[0] for x in expl_buffer if x is not None)
            if txt:
                current_q["explanation"] = (
                    (current_q["explanation"] + "\n" + txt).strip()
                    if current_q["explanation"]
                    else txt
                )
        expl_buffer = []

    def finalize_q() -> None:
        nonlocal current_q, state, current_opt
        if current_q is not None:
            flush_expl_buffer()
            current_q["question"] = clean_multiline(current_q["question"])
            for k in list(current_q["options"].keys()):
                current_q["options"][k] = clean_inline(current_q["options"][k])
            expl = clean_multiline(current_q["explanation"])
            expl = re.sub(
                r"(?:\n|\s)+(?:NHÂN CỦA HỆ ĐIỀU HÀNH|Một số kiểu cấu trúc hệ điều hành|Một số hệ điều hành cụ thể|Điều độ tiến trình)$",
                "",
                expl,
            ).strip()
            current_q["explanation"] = expl
            if current_q["question"] and (len(current_q["options"]) >= 2 or current_q["answer"]):
                questions.append(current_q)
        current_q = None
        state = "idle"
        current_opt = None

    def match_option(line: str, q_obj: dict[str, Any] | None, cur_state: str) -> tuple[str, str] | None:
        m = RE_HDH_OPT_STRICT.match(line)
        if m:
            k = m.group(1).upper()
            v = m.group(2).strip()
            # Avoid treating `A. ...` inside explanation as a new question's option unless it's `A`
            if cur_state in ("idle", "explanation") and k != "A":
                return None
            return k, v
        m2 = RE_HDH_OPT_LOOSE.match(line)
        if m2 and q_obj is not None and cur_state in ("question", "option"):
            k = m2.group(1).upper()
            v = m2.group(2).strip()
            # Skip common acronyms/words when there is no whitespace after the letter (e.g. "CPU")
            if re.match(r"^[A-Fa-f][A-ZĐ]", line) and line[:3].isupper():
                return None
            # Only treat space-only `C ...` / `D ...` as option if it's the next expected letter
            expected = chr(ord("A") + len(q_obj["options"]))
            if k == expected:
                return k, v
        return None

    seen_ch1_on_p2 = False
    for pi in range(1, len(reader.pages)):
        page_num = pi + 1
        page = reader.pages[pi]
        txt = normalize_text(page.extract_text() or "")
        y_lines = extract_page_lines_with_y(page)

        def find_line_y(prefix: str) -> float:
            p_low = prefix[:24].lower()
            for y, ltxt in y_lines:
                if p_low and p_low in ltxt.lower():
                    return y
            return 500.0

        for raw_line in txt.splitlines():
            line = re.sub(r"[ \t]+", " ", raw_line).strip()
            if page_num == 2 and not seen_ch1_on_p2:
                if line.upper().startswith("CHƯƠNG 1:"):
                    seen_ch1_on_p2 = True
                else:
                    continue
            if not line:
                if state in ("explanation", "idle") and expl_buffer and expl_buffer[-1] is not None:
                    expl_buffer.append(None)
                continue
            if RE_HDH_HEADER.match(line):
                continue
            if "......" in line:
                continue

            m_ch = RE_HDH_CHAPTER.match(line)
            if m_ch and len(line) < 100:
                finalize_q()
                current_chapter = clean_inline(m_ch.group(1))
                current_subsec = ""
                if current_chapter not in sections_order:
                    sections_order.append(current_chapter)
                continue

            m_sub3 = RE_HDH_SUBSEC_3.match(line)
            if m_sub3 and len(line) < 100 and "?" not in line:
                finalize_q()
                current_subsec = clean_inline(m_sub3.group(1))
                continue

            m_sub = RE_HDH_SUBSEC.match(line)
            if m_sub and len(line) < 100 and "?" not in line:
                letters = [c for c in line if c.isalpha()]
                upper_ratio = sum(1 for c in letters if c.isupper()) / max(len(letters), 1)
                if upper_ratio > 0.7:
                    finalize_q()
                    current_subsec = clean_inline(m_sub.group(1))
                    continue

            # Answer line (`Đáp án ...` or `=>> X`)
            m_ans = RE_HDH_ANS.match(line) or RE_HDH_ANS_ARROW.match(line)
            if m_ans and current_q is not None:
                ans_letter = (m_ans.group(1) or "").upper()
                rest = m_ans.group(2).strip(" :.-")
                rest = re.sub(r"^Giải\s*thích\s*[:.]?\s*", "", rest, flags=re.I).strip()
                if ans_letter in ("A", "B", "C", "D", "E", "F"):
                    current_q["answer"] = ans_letter
                    if rest:
                        expl_buffer.append((rest, page_num, find_line_y(line)))
                elif rest:
                    expl_buffer.append((line, page_num, find_line_y(line)))
                state = "explanation"
                current_opt = None
                continue

            # Explanation line
            m_expl = RE_HDH_EXPL.match(line)
            if m_expl and current_q is not None:
                rest = m_expl.group(1).strip()
                if rest:
                    expl_buffer.append((rest, page_num, find_line_y(line)))
                state = "explanation"
                current_opt = None
                continue

            # Explicit "Câu N..." header
            m_qc = RE_HDH_Q_CAU.match(line)
            if m_qc:
                q_num = m_qc.group(1)
                q_body = m_qc.group(2).strip()
                finalize_q()
                if current_chapter not in sections_order:
                    sections_order.append(current_chapter)
                current_q = {
                    "id": f"hdh-{len(questions) + 1}",
                    "number": f"Câu {q_num}",
                    "section": current_chapter,
                    "subsection": current_subsec,
                    "question": q_body,
                    "options": {},
                    "answer": None,
                    "explanation": "",
                    "images": [],
                    "page": page_num,
                }
                page_q_positions.setdefault(page_num, []).append((len(questions), find_line_y(line)))
                state = "question"
                continue

            # Explicit "N. ..." or "N, ..." question header after previous question ended
            m_qn = RE_HDH_Q_NUM.match(line)
            if m_qn and state in ("idle", "explanation") and int(m_qn.group(1)) <= 50:
                q_num = m_qn.group(1)
                q_body = m_qn.group(2).strip()
                finalize_q()
                if current_chapter not in sections_order:
                    sections_order.append(current_chapter)
                current_q = {
                    "id": f"hdh-{len(questions) + 1}",
                    "number": f"Câu {q_num}",
                    "section": current_chapter,
                    "subsection": current_subsec,
                    "question": q_body,
                    "options": {},
                    "answer": None,
                    "explanation": "",
                    "images": [],
                    "page": page_num,
                }
                page_q_positions.setdefault(page_num, []).append((len(questions), find_line_y(line)))
                state = "question"
                continue

            # Option line (or start of an unnumbered question if we see `A/` / `A.` while in explanation!)
            opt_match = match_option(line, current_q, state)
            if opt_match:
                opt_key, opt_val = opt_match
                if state in ("idle", "explanation") and opt_key == "A":
                    # Do not split `Bước 3: / a) ... / b) ...` sub-steps inside an explanation
                    last_expl_line = next((x[0] for x in reversed(expl_buffer) if x is not None), "")
                    if re.match(r"^Bước\s*\d+\s*[:.]?", last_expl_line, re.I):
                        expl_buffer.append((line, page_num, find_line_y(line)))
                        continue
                    # Recover unnumbered question stem from the last contiguous paragraph in expl_buffer
                    while expl_buffer and expl_buffer[-1] is None:
                        expl_buffer.pop()
                    stem_lines: list[tuple[str, int, float]] = []
                    while expl_buffer:
                        item = expl_buffer[-1]
                        if item is None:
                            break
                        cand, cp, cy = item
                        # Stop pulling back if we hit explanation/answer/source lines
                        if (
                            RE_HDH_ANS.match(cand)
                            or RE_HDH_EXPL.match(cand)
                            or cand.startswith(("•", "▪", "-", "*", "Nguồn", "(Nguồn", "Trong ", "Theo ", "Vì ", "vì "))
                        ):
                            break
                        stem_lines.insert(0, expl_buffer.pop())
                        if cand.endswith(("?", ":", "…")) and len(stem_lines) > 1:
                            stem_lines.pop(0)
                            expl_buffer.append((cand, cp, cy))
                            break
                        if cand.endswith(".") and len(stem_lines) > 1 and (
                            stem_lines[1][0].endswith(("?", ":"))
                            or "gồm" in stem_lines[1][0].lower()
                            or "nào" in stem_lines[1][0].lower()
                            or "là gì" in stem_lines[1][0].lower()
                        ):
                            stem_lines.pop(0)
                            expl_buffer.append((cand, cp, cy))
                            break
                        if len(stem_lines) >= 3:
                            break
                    stem_text = "\n".join(x[0] for x in stem_lines).strip()
                    stem_page = stem_lines[0][1] if stem_lines else page_num
                    stem_y = stem_lines[0][2] if stem_lines else find_line_y(line)
                    finalize_q()
                    if current_chapter not in sections_order:
                        sections_order.append(current_chapter)
                    current_q = {
                        "id": f"hdh-{len(questions) + 1}",
                        "number": f"Câu {len(questions) + 1}",
                        "section": current_chapter,
                        "subsection": current_subsec,
                        "question": stem_text,
                        "options": {},
                        "answer": None,
                        "explanation": "",
                        "images": [],
                        "page": stem_page,
                    }
                    page_q_positions.setdefault(stem_page, []).append((len(questions), stem_y))
                    state = "question"

                if current_q is not None and opt_key not in current_q["options"]:
                    current_q["options"][opt_key] = opt_val
                    state = "option"
                    current_opt = opt_key
                    continue

            # Continuation lines
            if current_q is not None:
                if state == "question":
                    current_q["question"] = (current_q["question"] + "\n" + line).strip()
                elif state == "option" and current_opt:
                    current_q["options"][current_opt] = (
                        current_q["options"][current_opt] + " " + line
                    ).strip()
                elif state == "explanation":
                    expl_buffer.append((line, page_num, find_line_y(line)))
            elif state == "idle":
                # Keep orphaned lines in case an unnumbered question precedes the first A/
                expl_buffer.append((line, page_num, find_line_y(line)))

    finalize_q()

    for idx, q in enumerate(questions):
        q["id"] = f"hdh-{idx + 1}"

    q_by_page: dict[int, list[dict[str, Any]]] = {}
    for q in questions:
        q_by_page.setdefault(q["page"], []).append(q)

    for pnum, imgs in page_images.items():
        candidates = q_by_page.get(pnum) or q_by_page.get(pnum - 1) or []
        if not candidates:
            continue
        if len(candidates) == 1:
            for rel, _ in imgs:
                candidates[0]["images"].append(rel)
        else:
            for rel, img_y in imgs:
                pos_list = page_q_positions.get(pnum, [])
                above = [(qi, qy) for qi, qy in pos_list if qy >= img_y and qi < len(questions)]
                if above:
                    best_qi = min(above, key=lambda item: item[1])[0]
                    questions[best_qi]["images"].append(rel)
                else:
                    prev_qs = q_by_page.get(pnum - 1) or []
                    if prev_qs:
                        prev_qs[-1]["images"].append(rel)
                    else:
                        candidates[-1]["images"].append(rel)

    raw_txt = normalize_text("\n".join(p.extract_text() or "" for p in raw_reader.pages[2:]))
    raw_cau = len(re.findall(r"(?m)^\s*Câu\s*\d+", raw_txt))

    bank = {
        "id": "hdh",
        "title": "Hệ điều hành (HĐH)",
        "subtitle": "300 câu HĐH key.pdf (đối chiếu đề lý thuyết)",
        "type": "mcq",
        "hasOfficialAnswers": True,
        "sections": sections_order,
        "questions": questions,
    }
    stats = {
        "total": len(questions),
        "raw_cau_count": raw_cau,
        "with_4_opts": sum(1 for q in questions if len(q["options"]) == 4),
        "with_answer": sum(1 for q in questions if q["answer"] is not None),
        "with_explanation": sum(1 for q in questions if q["explanation"]),
        "with_images": sum(1 for q in questions if q["images"]),
    }
    return bank, stats


# ---------------------------------------------------------------------------
# 2. Extract Mạng máy tính INT1336 (296 MC + 58 Essay + Red Text Answers + Notes)
# ---------------------------------------------------------------------------

RE_INT_PART = re.compile(r"^(PHẦN\s+\d+\..+)$", re.I)
RE_INT_Q = re.compile(r"^Câu\s+hỏi\s+(1\.\d+|2\.\d+)\s*[:.]\s*(.*)$", re.I)
RE_INT_OPT = re.compile(r"^([A-D])\.\s*(.*)$")


def extract_red_text_ys(page: Any) -> list[float]:
    """Return Y-coordinates of red text blocks (`1 0 0 rg`) on a page."""
    contents = page.get_contents()
    if contents is None:
        return []
    raw = contents.get_data().decode("latin1", errors="ignore")
    ys: list[float] = []
    for bt in re.findall(r"BT\b(.*?)ET\b", raw, re.S):
        if "1 0 0 rg" in bt:
            m = re.search(
                r"[-+]?\d*\.?\d+\s+[-+]?\d*\.?\d+\s+[-+]?\d*\.?\d+\s+[-+]?\d*\.?\d+\s+[-+]?\d*\.?\d+\s+([-+]?\d*\.?\d+)\s+Tm",
                bt,
            )
            if m:
                ys.append(float(m.group(1)))
    return ys


def extract_mmt_int1336() -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    reader = pypdf.PdfReader(str(PDF_MMT_INT))

    page_images: dict[int, list[tuple[str, float]]] = {}
    for pi, page in enumerate(reader.pages):
        res = page.get("/Resources")
        if not res:
            continue
        xo = res.get_object().get("/XObject")
        if not xo:
            continue
        xo_obj = xo.get_object()
        placements = extract_page_image_placements(page)
        y_by_name = {name: y for name, y in placements}
        img_idx = 0
        for name, ref in xo_obj.items():
            obj = ref.get_object()
            if obj.get("/Subtype") == "/Image":
                img_idx += 1
                stem = IMG_DIR / f"int1336_p{pi + 1}_{img_idx}"
                saved = save_pdf_image(obj, stem)
                if saved:
                    page_images.setdefault(pi + 1, []).append(
                        (f"assets/images/{saved.name}", y_by_name.get(name, 400.0))
                    )

    mc_questions: list[dict[str, Any]] = []
    essay_questions: list[dict[str, Any]] = []
    mc_sections: list[str] = []
    essay_sections: list[str] = []

    current_section = "PHẦN 1. CÁC KHÁI NIỆM CƠ BẢN"
    mode = "mc"
    current_q: dict[str, Any] | None = None
    current_opt: str | None = None
    mc_page_items: dict[int, list[dict[str, Any]]] = {}

    def finalize_q() -> None:
        nonlocal current_q, current_opt
        if current_q is None:
            return
        current_q["question"] = clean_multiline(current_q["question"])
        if current_q["_mode"] == "mc":
            for k in list(current_q["options"].keys()):
                current_q["options"][k] = clean_inline(current_q["options"][k])
            del current_q["_mode"]
            mc_questions.append(current_q)
        else:
            del current_q["_mode"]
            del current_q["options"]
            del current_q["answer"]
            del current_q["explanation"]
            del current_q["images"]
            essay_questions.append(current_q)
        current_q = None
        current_opt = None

    for pi, page in enumerate(reader.pages):
        page_num = pi + 1
        # Standard extract_text preserves spacing between "Câu" and "hỏi 1.x"
        txt = normalize_text(page.extract_text() or "")
        # Also get visitor fragments with Y coords for option/question/red-text matching
        frags: list[tuple[float, float, str]] = []

        def visitor(t: str, cm: list[float], tm: list[float], fd: Any, fs: float) -> None:
            if t and t.strip():
                frags.append((float(tm[5]), float(tm[4]), normalize_text(t)))

        page.extract_text(visitor_text=visitor)

        # Build lookup of Y coordinates for option starts (x ~ 125.9) and question starts
        opt_y_candidates: list[tuple[float, str, str]] = []  # (y, opt_letter, text_prefix)
        q_y_candidates: list[tuple[float, str]] = [
            (ly, ltxt) for ly, ltxt in extract_page_lines_with_y(page) if RE_INT_Q.match(ltxt)
        ]
        for fy, fx, ft in frags:
            s = ft.strip()
            if re.match(r"^[A-D]\.", s) and 115 <= fx <= 140:
                opt_y_candidates.append((fy, s[0], s))

        for raw_line in txt.splitlines():
            line = re.sub(r"[ \t]+", " ", raw_line).strip()
            if not line:
                continue
            if "wayground.com/print/quiz/" in line or "Free Printable" in line:
                continue
            if line == "Mẫu 2" or line.lower() == "là 2 điểm.":
                continue
            if re.fullmatch(r"\d{1,2}", line) and len(line) <= 2:
                continue
            if page_num == 1 and not mc_questions and not RE_INT_PART.match(line):
                if any(
                    kw in line.upper()
                    for kw in (
                        "HỌC VIỆN",
                        "KHOA:",
                        "BỘ MÔN:",
                        "NGÂN HÀNG CÂU HỎI",
                        "TÊN HỌC PHẦN",
                        "NGÀNH ĐÀO TẠO",
                        "1. NGÂN HÀNG",
                        "NHAU LÀ 1 ĐIỂM",
                    )
                ):
                    continue
            if "ngân hàng câu hỏi thi dạng tự luận" in line.lower() or "mức độ đánh giá điểm" in line.lower():
                continue

            m_part = RE_INT_PART.match(line)
            if m_part:
                finalize_q()
                current_section = clean_inline(m_part.group(1))
                continue

            m_q = RE_INT_Q.match(line)
            if m_q:
                finalize_q()
                q_code = m_q.group(1)
                q_body = m_q.group(2).strip()
                is_essay = q_code.startswith("2.")
                mode = "essay" if is_essay else "mc"
                sec_list = essay_sections if is_essay else mc_sections
                if current_section not in sec_list:
                    sec_list.append(current_section)

                current_q = {
                    "_mode": mode,
                    "id": f"int1336-{'essay' if is_essay else 'mc'}-{q_code}",
                    "number": f"Câu hỏi {q_code}",
                    "section": current_section,
                    "subsection": "",
                    "question": q_body,
                    "options": {},
                    "answer": None,
                    "explanation": "",
                    "images": [],
                    "page": page_num,
                }
                if not is_essay:
                    # Find Y of this question header
                    qy = next(
                        (y for y, s in q_y_candidates if q_code in s),
                        None,
                    )
                    if qy is not None:
                        mc_page_items.setdefault(page_num, []).append(
                            {"q_id": current_q["id"], "y": qy, "kind": "question", "opt": None}
                        )
                continue

            m_opt = RE_INT_OPT.match(line)
            if m_opt and current_q is not None and current_q["_mode"] == "mc":
                opt_k = m_opt.group(1)
                opt_v = m_opt.group(2).strip()
                current_q["options"][opt_k] = opt_v
                current_opt = opt_k
                # Find Y of this option on the page
                # Match by opt_k and consume from opt_y_candidates top-to-bottom
                opt_y = None
                for idx_c, (cy, ck, cs) in enumerate(opt_y_candidates):
                    if ck == opt_k:
                        opt_y = cy
                        opt_y_candidates.pop(idx_c)
                        break
                if opt_y is not None:
                    mc_page_items.setdefault(page_num, []).append(
                        {"q_id": current_q["id"], "y": opt_y, "kind": "option", "opt": opt_k}
                    )
                continue

            if current_q is not None:
                if current_opt is not None and current_q["_mode"] == "mc":
                    current_q["options"][current_opt] = (
                        current_q["options"][current_opt] + " " + line
                    ).strip()
                else:
                    current_q["question"] = (current_q["question"] + "\n" + line).strip()

    finalize_q()

    # Restore flattened superscript exponents in 1.173 and 1.174
    mc_by_id = {q["id"]: q for q in mc_questions}
    if "int1336-mc-1.173" in mc_by_id:
        mc_by_id["int1336-mc-1.173"]["options"] = {
            "A": "2^12",
            "B": "2^22",
            "C": "2^32",
            "D": "2^42",
        }
    if "int1336-mc-1.174" in mc_by_id:
        mc_by_id["int1336-mc-1.174"]["options"] = {
            "A": "2^11 / 2^21 - 2",
            "B": "2^14 / 2^16 - 2",
            "C": "2^13 / 2^19 - 2",
            "D": "2^10 / 2^22 – 2",
        }

    # Match Red Text (`1 0 0 rg`) -> Correct Answers, and Text/FreeText -> Explanations
    red_matched = 0
    notes_matched = 0

    for pi, page in enumerate(reader.pages):
        page_num = pi + 1
        items = mc_page_items.get(page_num, [])
        opt_items = [it for it in items if it["kind"] == "option"]
        q_items = [it for it in items if it["kind"] == "question"]

        # 1. Red text answers
        red_ys = extract_red_text_ys(page)
        for ry in red_ys:
            if not opt_items:
                continue
            best_opt = min(opt_items, key=lambda it: abs(it["y"] - ry))
            if abs(best_opt["y"] - ry) <= 3.0:
                q_obj = mc_by_id.get(best_opt["q_id"])
                if q_obj and q_obj["answer"] is None:
                    q_obj["answer"] = best_opt["opt"]
                    red_matched += 1

        # 2. Sticky Notes / FreeText explanations
        annots = page.get("/Annots")
        if annots:
            for a in annots.get_object():
                obj = a.get_object()
                st = str(obj.get("/Subtype", ""))
                if st in ("/Text", "/FreeText"):
                    content = clean_multiline(str(obj.get("/Contents", "")))
                    if not content or not items:
                        continue
                    rect = obj.get("/Rect")
                    if not rect or len(rect) != 4:
                        continue
                    y_mid = (float(rect[1]) + float(rect[3])) / 2.0
                    pool = q_items if q_items else items
                    above = [it for it in pool if it["y"] >= y_mid - 15.0]
                    target = (
                        min(above, key=lambda it: abs(it["y"] - y_mid))
                        if above
                        else min(pool, key=lambda it: abs(it["y"] - y_mid))
                    )
                    q_obj = mc_by_id.get(target["q_id"])
                    if q_obj:
                        q_obj["explanation"] = (
                            (q_obj["explanation"] + "\n\n" + content).strip()
                            if q_obj["explanation"]
                            else content
                        )
                        notes_matched += 1

    # Attach images on pages 22 and 37
    for pnum, imgs in page_images.items():
        items = mc_page_items.get(pnum, [])
        q_items = [it for it in items if it["kind"] == "question"]
        for rel, img_y in imgs:
            above = [it for it in q_items if it["y"] >= img_y]
            target_id = None
            if above:
                target_id = min(above, key=lambda it: it["y"])["q_id"]
            else:
                prev_qs = [q for q in mc_questions if q["page"] == pnum - 1]
                if prev_qs:
                    target_id = prev_qs[-1]["id"]
                elif q_items:
                    target_id = q_items[0]["q_id"]
            if target_id and target_id in mc_by_id:
                mc_by_id[target_id]["images"].append(rel)

    bank_mc = {
        "id": "mmt_int1336_mcq",
        "title": "Mạng máy tính — Trắc nghiệm (INT1336)",
        "subtitle": "Ngân hàng Mạng máy tính.pdf (Phần 1)",
        "type": "mcq",
        "hasOfficialAnswers": True,
        "sections": mc_sections,
        "questions": mc_questions,
    }
    bank_essay = {
        "id": "mmt_int1336_essay",
        "title": "Mạng máy tính — Tự luận (INT1336)",
        "subtitle": "Ngân hàng Mạng máy tính.pdf (Phần 2)",
        "type": "essay",
        "hasOfficialAnswers": False,
        "sections": essay_sections,
        "questions": essay_questions,
    }
    stats = {
        "mc_total": len(mc_questions),
        "mc_with_4_opts": sum(1 for q in mc_questions if len(q["options"]) == 4),
        "mc_with_answer": sum(1 for q in mc_questions if q["answer"] is not None),
        "red_matched": red_matched,
        "mc_with_explanation": sum(1 for q in mc_questions if q["explanation"]),
        "notes_matched": notes_matched,
        "mc_with_images": sum(1 for q in mc_questions if q["images"]),
        "essay_total": len(essay_questions),
    }
    return bank_mc, bank_essay, stats


# ---------------------------------------------------------------------------
# 3. Extract Mạng máy tính ĐHTX (314 câu, ảnh bảng so khớp ở cuối)
# ---------------------------------------------------------------------------

RE_DHTX_Q = re.compile(r"^(\d+)\s*/\s*(.*)$")
# Handle both `a Text` and `aText` (missing space after option letter when PDF merges spans)
RE_DHTX_OPT = re.compile(r"^([a-e])(?:\s+|(?=[A-ZÀ-ỸĐ0-9(\"]|[1-5]-))(.+)$")


def extract_mmt_dhtx() -> tuple[dict[str, Any], dict[str, Any]]:
    reader = pypdf.PdfReader(str(PDF_MMT_DHTX))

    hash_counts: dict[str, int] = {}
    for page in reader.pages:
        xo = page.get("/Resources", {}).get_object().get("/XObject")
        if not xo:
            continue
        for _, ref in xo.get_object().items():
            obj = ref.get_object()
            if obj.get("/Subtype") == "/Image":
                raw = getattr(obj, "_data", b"")
                h = hashlib.md5(raw).hexdigest()
                hash_counts[h] = hash_counts.get(h, 0) + 1

    page_images: dict[int, list[tuple[str, float]]] = {}
    for pi, page in enumerate(reader.pages):
        if pi == 0:
            continue
        xo = page.get("/Resources", {}).get_object().get("/XObject")
        if not xo:
            continue
        xo_obj = xo.get_object()
        placements = extract_page_image_placements(page)
        y_by_name = {name: y for name, y in placements}
        img_idx = 0
        for name, ref in xo_obj.items():
            obj = ref.get_object()
            if obj.get("/Subtype") != "/Image":
                continue
            raw = getattr(obj, "_data", b"")
            h = hashlib.md5(raw).hexdigest()
            if hash_counts.get(h, 0) > 5:
                continue
            img_idx += 1
            stem = IMG_DIR / f"dhtx_p{pi + 1}_{img_idx}"
            saved = save_pdf_image(obj, stem)
            if saved:
                page_images.setdefault(pi + 1, []).append(
                    (f"assets/images/{saved.name}", y_by_name.get(name, 400.0))
                )
        if (pi + 1) in page_images:
            page_images[pi + 1].sort(key=lambda item: -item[1])

    questions: list[dict[str, Any]] = []
    current_q: dict[str, Any] | None = None
    current_opt: str | None = None
    q_y_positions: list[tuple[int, int, float]] = []

    def fix_dhtx_spacing(text: str) -> str:
        # Join Vietnamese syllables split across PDF text spans (e.g. 'Ph ương' -> 'Phương')
        def _join(m: re.Match[str]) -> str:
            w1, w2 = m.group(1), m.group(2)
            # Single-letter lowercase prefixes like 't ', 'c ', 'v ', 'd ' can be standalone/abbreviations;
            # only join safe multi-char consonant clusters or uppercase initials with >=2-char vowel tail
            if len(w1) >= 2:
                return w1 + w2
            if w1.isupper() and len(w2) >= 2:
                return w1 + w2
            return m.group(0)

        return re.sub(
            r"\b(Ph|Ch|Th|Tr|Ng|Nh|Kh|Gi|Qu|Gh|Ngh|Truy|Chuy|Ki|B|C|D|Đ|G|H|K|L|M|N|P|R|S|T|V|X)\s+([ươơôâăêà-ỹ][a-zà-ỹđ]*)\b",
            _join,
            text,
        )

    def finalize_q() -> None:
        nonlocal current_q, current_opt
        if current_q is None:
            return
        current_q["question"] = clean_multiline(current_q["question"])
        for k in list(current_q["options"].keys()):
            current_q["options"][k] = fix_dhtx_spacing(clean_inline(current_q["options"][k]))
        questions.append(current_q)
        current_q = None
        current_opt = None

    for pi, page in enumerate(reader.pages):
        page_num = pi + 1
        y_lines = extract_page_lines_with_y(page)

        for y, line in y_lines:
            if re.fullmatch(r"\d{1,2}", line) and y < 70:
                continue
            if page_num == 1 and not questions:
                if any(
                    kw in line
                    for kw in (
                        "HỌC VIỆN CÔNG NGHỆ",
                        "Nguyễn Trãi",
                        "Tel:",
                        "http://",
                        "NGÂN HÀNG ĐỀ THI",
                        "MÔN: MẠNG MÁY TÍNH",
                        "Dùng cho hệ",
                        "60 tiết",
                    )
                ):
                    continue

            m_q = RE_DHTX_Q.match(line)
            if m_q and int(m_q.group(1)) <= 400:
                finalize_q()
                q_num = int(m_q.group(1))
                q_body = m_q.group(2).strip()
                current_q = {
                    "id": f"dhtx-{q_num}",
                    "number": f"Câu {q_num}",
                    "section": "Tất cả câu hỏi (ĐHTX)",
                    "subsection": "",
                    "question": q_body,
                    "options": {},
                    "answer": None,
                    "explanation": "",
                    "images": [],
                    "page": page_num,
                }
                q_y_positions.append((len(questions), page_num, y))
                continue

            m_opt = RE_DHTX_OPT.match(line)
            if m_opt and current_q is not None:
                opt_k = m_opt.group(1).upper()
                opt_v = m_opt.group(2).strip()
                expected = chr(ord("A") + len(current_q["options"]))
                if opt_k == expected and opt_k not in current_q["options"]:
                    current_q["options"][opt_k] = opt_v
                    current_opt = opt_k
                    continue

            if current_q is not None:
                if current_opt is not None:
                    current_q["options"][current_opt] = (
                        current_q["options"][current_opt] + " " + line
                    ).strip()
                else:
                    current_q["question"] = (current_q["question"] + "\n" + line).strip()

    finalize_q()

    for pnum, imgs in page_images.items():
        same_page_qs = [(qi, qy) for qi, qp, qy in q_y_positions if qp == pnum]
        prev_page_qs = [(qi, qy) for qi, qp, qy in q_y_positions if qp < pnum]
        for rel, img_y in imgs:
            above = [(qi, qy) for qi, qy in same_page_qs if qy >= img_y]
            if above:
                best_qi = min(above, key=lambda item: item[1])[0]
                questions[best_qi]["images"].append(rel)
            elif prev_page_qs:
                best_qi = prev_page_qs[-1][0]
                questions[best_qi]["images"].append(rel)

    bank = {
        "id": "mmt_dhtx",
        "title": "Mạng máy tính — Ngân hàng ĐHTX (314 câu)",
        "subtitle": "Ngân hàng đề thi môn học Mạng máy tính.pdf (chưa có đáp án gốc)",
        "type": "mcq",
        "hasOfficialAnswers": False,
        "sections": ["Tất cả câu hỏi (ĐHTX)"],
        "questions": questions,
    }
    stats = {
        "total": len(questions),
        "with_4_opts": sum(1 for q in questions if len(q["options"]) == 4),
        "with_images": sum(1 for q in questions if q["images"]),
        "total_images_saved": sum(len(v) for v in page_images.values()),
    }
    return bank, stats


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# 4. Extract Lịch sử Đảng PTIT (288 questions + Answer Keys at end)
# ---------------------------------------------------------------------------

RE_LSD_Q = re.compile(r"^(\d+)\.\s*(.+)$")
RE_LSD_OPT = re.compile(r"^([a-d])\)\s*(.*)$")


def extract_lsd_page_text(page: Any) -> str:
    """Reconstruct clean Vietnamese text from Quizizz-exported PDF without font-switch spaces."""
    out: list[str] = []
    prev_fd_key: str | None = None

    def visitor(t: str, cm: list[float], tm: list[float], fd: Any, fs: float) -> None:
        nonlocal prev_fd_key
        if not t:
            return
        if t == "\n":
            out.append("\n")
            prev_fd_key = None
            return
        fd_key = repr(fd) if fd else ""
        if prev_fd_key is not None and fd_key != prev_fd_key and t.startswith(" "):
            t = t[1:]
        elif prev_fd_key is not None and t.startswith(" ") and out and out[-1] in ("đ", "Đ"):
            t = t[1:]
        out.append(t)
        prev_fd_key = fd_key

    page.extract_text(visitor_text=visitor)
    return normalize_text("".join(out))


def extract_lsd() -> tuple[dict[str, Any], dict[str, Any]]:
    reader = pypdf.PdfReader(str(PDF_LSD))

    # Locate Answer Keys section
    ans_start_idx = None
    for idx, page in enumerate(reader.pages):
        txt = extract_lsd_page_text(page)
        if "Answer Keys" in txt or "Answer Key" in txt:
            ans_start_idx = idx
            break
    if ans_start_idx is None:
        ans_start_idx = len(reader.pages)

    ans_txt = "\n".join(extract_lsd_page_text(p) for p in reader.pages[ans_start_idx:])
    ans_map: dict[int, str] = {}
    for qn_str, letter in re.findall(r"(?<![.\d])(\d{1,3})\.\s*([a-d])\)", ans_txt):
        ans_map[int(qn_str)] = letter.upper()

    questions: list[dict[str, Any]] = []
    current_q: dict[str, Any] | None = None
    current_opt: str | None = None
    expected_q_num = 1

    def finalize_q() -> None:
        nonlocal current_q, current_opt
        if current_q is None:
            return
        current_q["question"] = clean_multiline(current_q["question"])
        for k in list(current_q["options"].keys()):
            val = clean_inline(current_q["options"][k])
            # Strip redundant "A. " / "B. " prefix if Quizizz worksheet already had it inside option
            val = re.sub(rf"^{k}\.\s+", "", val)
            # Strip leaked next-question stem present inside the PDF itself
            val = re.sub(r"\s+(?:CÂU|câu|Caua|Câuu)\s+\d+\s*[:.].*$", "", val).strip()
            current_q["options"][k] = val
        questions.append(current_q)
        current_q = None
        current_opt = None

    for pi in range(ans_start_idx):
        page_num = pi + 1
        txt = extract_lsd_page_text(reader.pages[pi])
        for raw_line in txt.splitlines():
            line = re.sub(r"[ \t]+", " ", raw_line).strip()
            if not line:
                continue
            if "wayground.com/print/quiz/" in line or "Free Printable" in line:
                continue
            if pi == 0 and not questions:
                if line in ("Worksheets", "Lịch sử đảng PTIT", "Name", "Class", "Date") or line.startswith(
                    ("Total questions:", "Worksheet time:")
                ):
                    continue

            # Check question start: `N. ...` matching sequential numbering (allow small tolerance)
            m_q = RE_LSD_Q.match(line)
            if m_q:
                q_num = int(m_q.group(1))
                if q_num == expected_q_num or (expected_q_num < q_num <= expected_q_num + 3 and q_num <= 350):
                    finalize_q()
                    expected_q_num = q_num + 1
                    current_q = {
                        "id": f"lsd-{q_num}",
                        "number": f"Câu {q_num}",
                        "section": "Lịch sử Đảng (PTIT)",
                        "subsection": "",
                        "question": m_q.group(2).strip(),
                        "options": {},
                        "answer": ans_map.get(q_num),
                        "explanation": "",
                        "images": [],
                        "page": page_num,
                    }
                    continue

            if current_q is None:
                continue

            # Split inline two-column options (e.g. `a)... b)...` or `c)... d)...`) when inside options/question
            # First check if line starts with `a)` or next expected option
            parts = [line]
            if len(current_q["options"]) >= 1 or RE_LSD_OPT.match(line):
                # Split before `b)`, `c)`, `d)` only when not inside parentheses like `(b)`
                parts = re.split(r"(?<!\()\s*(?=[b-d]\))", line)

            for part in parts:
                part = part.strip()
                if not part:
                    continue
                m_opt = RE_LSD_OPT.match(part)
                if m_opt:
                    opt_k = m_opt.group(1).upper()
                    opt_v = m_opt.group(2).strip()
                    expected_opt = chr(ord("A") + len(current_q["options"]))
                    if opt_k == expected_opt or opt_k not in current_q["options"]:
                        current_q["options"][opt_k] = opt_v
                        current_opt = opt_k
                        continue
                if current_opt is not None:
                    current_q["options"][current_opt] = (
                        current_q["options"][current_opt] + " " + part
                    ).strip()
                else:
                    current_q["question"] = (current_q["question"] + "\n" + part).strip()

    finalize_q()

    bank = {
        "id": "lsd_ptit",
        "title": "Lịch sử Đảng (PTIT)",
        "subtitle": "Lịch sử đảng PTIT.pdf (288 câu)",
        "type": "mcq",
        "hasOfficialAnswers": True,
        "sections": ["Lịch sử Đảng (PTIT)"],
        "questions": questions,
    }
    stats = {
        "total": len(questions),
        "ans_keys_parsed": len(ans_map),
        "with_4_opts": sum(1 for q in questions if len(q["options"]) == 4),
        "with_answer": sum(1 for q in questions if q["answer"] is not None),
    }
    return bank, stats


CURATED_PATH = ROOT_DIR / "scripts" / "curated_answers.json"


def apply_curated_answers(banks: list[dict[str, Any]]) -> dict[str, int]:
    """Merge curated corrections and newly added answers/explanations if present."""
    stats = {"corrected": 0, "added_answers": 0, "added_explanations": 0}
    if not CURATED_PATH.is_file():
        return stats
    curated: dict[str, dict[str, Any]] = json.loads(CURATED_PATH.read_text(encoding="utf-8"))
    for bank in banks:
        if bank["type"] != "mcq":
            continue
        for q in bank["questions"]:
            entry = curated.get(q["id"])
            if not entry:
                if q["answer"]:
                    q["answerSource"] = "official"
                continue
            orig = q.get("answer")
            new_ans = (entry.get("answer") or "").upper() or None
            new_expl = clean_multiline(entry.get("explanation") or "")
            is_corrected = bool(entry.get("corrected")) and orig and new_ans and new_ans != orig

            if is_corrected and new_ans in q["options"]:
                q["originalAnswer"] = orig
                q["answer"] = new_ans
                q["answerSource"] = "corrected"
                stats["corrected"] += 1
            elif orig is None and new_ans in q["options"]:
                q["answer"] = new_ans
                q["answerSource"] = "added"
                stats["added_answers"] += 1
            elif orig:
                q["answerSource"] = "official"

            if new_expl and (not q.get("explanation") or is_corrected or q["id"] in ("hdh-134", "hdh-228", "int1336-mc-1.209")):
                if not q.get("explanation"):
                    stats["added_explanations"] += 1
                q["explanation"] = new_expl

        # Update bank official-answers flag if all/most questions now have answers
        if bank["id"] == "mmt_dhtx" and any(q.get("answer") for q in bank["questions"]):
            bank["hasOfficialAnswers"] = True
            bank["subtitle"] = "Ngân hàng đề thi môn học Mạng máy tính.pdf (đã bổ sung đáp án & giải thích)"
    return stats


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    IMG_DIR.mkdir(parents=True, exist_ok=True)

    for old_img in IMG_DIR.iterdir():
        if old_img.is_file():
            old_img.unlink()

    print("Extracting 1/4: Hệ điều hành (300 câu HĐH key.pdf)...")
    bank_hdh, stats_hdh = extract_hdh()

    print("Extracting 2/4: Mạng máy tính INT1336 (Ngân hàng Mạng máy tính.pdf)...")
    bank_int_mc, bank_int_essay, stats_int = extract_mmt_int1336()

    print("Extracting 3/4: Mạng máy tính ĐHTX (Ngân hàng đề thi môn học Mạng máy tính.pdf)...")
    bank_dhtx, stats_dhtx = extract_mmt_dhtx()

    print("Extracting 4/4: Lịch sử Đảng (Lịch sử đảng PTIT.pdf)...")
    bank_lsd, stats_lsd = extract_lsd()

    banks = [bank_hdh, bank_int_mc, bank_int_essay, bank_dhtx, bank_lsd]
    curated_stats = apply_curated_answers(banks)

    payload = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "banks": banks,
    }

    json_path = DATA_DIR / "questions.json"
    js_path = DATA_DIR / "questions.js"

    json_str = json.dumps(payload, ensure_ascii=False, indent=2)
    json_path.write_text(json_str, encoding="utf-8")
    js_path.write_text(f"window.EXAM_DATA = {json_str};\n", encoding="utf-8")

    print("\n" + "=" * 60)
    print("EXTRACTION QUALITY REPORT")
    print("=" * 60)
    print(f"[HĐH]         {stats_hdh}")
    print(f"[MMT INT1336] {stats_int}")
    print(f"[MMT ĐHTX]    {stats_dhtx}")
    print(f"[Lịch sử Đảng]{stats_lsd}")
    print(f"[Curated]     {curated_stats}")
    print(f"Saved JSON:   {json_path} ({json_path.stat().st_size // 1024} KB)")
    print(f"Saved JS:     {js_path} ({js_path.stat().st_size // 1024} KB)")
    print(f"Saved Images: {len(list(IMG_DIR.iterdir()))} files in {IMG_DIR}")


if __name__ == "__main__":
    main()
