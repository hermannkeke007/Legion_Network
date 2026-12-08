"""Zero-dependency A4 Landscape PDF 1.4 generator for Legion_Network SLA reports."""

from __future__ import annotations

import zlib
from datetime import datetime, timezone
from typing import Any

# A4 Landscape dimensions in PDF points (72 pt = 1 inch)
PAGE_W = 841.89
PAGE_H = 595.28


def _pdf_escape(text: Any) -> str:
    """Encode text to PDF WinAnsi (cp1252) and escape PDF string delimiters."""
    s = str(text if text is not None else "")
    replacements = {
        "\u2014": "-",
        "\u2013": "-",
        "\u2265": ">=",
        "\u2264": "<=",
        "\u2192": "->",
        "\u2022": "-",
        "\u00a0": " ",
        "\u2019": "'",
        "\u2018": "'",
        "\u201c": '"',
        "\u201d": '"',
    }
    for k, v in replacements.items():
        s = s.replace(k, v)
    raw = s.encode("cp1252", errors="replace")
    out: list[str] = []
    for b in raw:
        if b in (0x5C, 0x28, 0x29):  # \, (, )
            out.append("\\" + chr(b))
        elif 32 <= b <= 126:
            out.append(chr(b))
        else:
            out.append(f"\\{b:03o}")
    return "".join(out)


def _truncate(text: Any, max_chars: int) -> str:
    s = str(text if text is not None else "")
    return s if len(s) <= max_chars else s[: max(1, max_chars - 1)] + "."


def _rgb(hex_color: str) -> str:
    h = hex_color.lstrip("#")
    r = int(h[0:2], 16) / 255.0
    g = int(h[2:4], 16) / 255.0
    b = int(h[4:6], 16) / 255.0
    return f"{r:.3f} {g:.3f} {b:.3f}"


class _PageCanvas:
    def __init__(self) -> None:
        self.ops: list[str] = []

    def rect(
        self,
        x: float,
        y_top: float,
        w: float,
        h: float,
        fill: str | None = None,
        stroke: str | None = None,
        line_w: float = 0.8,
    ) -> None:
        y = PAGE_H - y_top - h
        parts: list[str] = ["q"]
        if fill:
            parts.append(f"{_rgb(fill)} rg")
        if stroke:
            parts.append(f"{_rgb(stroke)} RG {line_w:.2f} w")
        parts.append(f"{x:.2f} {y:.2f} {w:.2f} {h:.2f} re")
        if fill and stroke:
            parts.append("B")
        elif fill:
            parts.append("f")
        elif stroke:
            parts.append("S")
        parts.append("Q")
        self.ops.append(" ".join(parts))

    def line(self, x1: float, y1_top: float, x2: float, y2_top: float, color: str, line_w: float = 0.7) -> None:
        y1 = PAGE_H - y1_top
        y2 = PAGE_H - y2_top
        self.ops.append(
            f"q {_rgb(color)} RG {line_w:.2f} w {x1:.2f} {y1:.2f} m {x2:.2f} {y2:.2f} l S Q"
        )

    def text(
        self,
        x: float,
        y_top: float,
        value: Any,
        size: float = 9.0,
        font: str = "F1",
        color: str = "#0f172a",
    ) -> None:
        y = PAGE_H - y_top
        esc = _pdf_escape(value)
        self.ops.append(
            f"BT /{font} {size:.1f} Tf {_rgb(color)} rg 1 0 0 1 {x:.2f} {y:.2f} Tm ({esc}) Tj ET"
        )

    def stream_bytes(self) -> bytes:
        return "\n".join(self.ops).encode("ascii")


def _status_colors(status: str) -> tuple[str, str]:
    st = (status or "").upper()
    if st in ("OK", "UP"):
        return "#dcfce7", "#15803d"
    if st == "WARNING":
        return "#fef3c7", "#b45309"
    if st in ("CRITICAL", "DOWN"):
        return "#ffe4e6", "#be123c"
    return "#e2e8f0", "#475569"


def build_sla_pdf(report: dict[str, Any]) -> bytes:
    """Build a styled A4 landscape PDF report from `compute_sla_report(...)` output."""
    period_hours = int(report.get("period_hours", 24))
    sla_target = float(report.get("sla_target", 99.5))
    summary = report.get("summary") or {}
    services: list[dict[str, Any]] = report.get("services") or []
    generated_at = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")

    if period_hours == 24:
        period_label = "Dernières 24 heures"
    elif period_hours == 168:
        period_label = "7 derniers jours"
    elif period_hours == 720:
        period_label = "30 derniers jours"
    else:
        period_label = f"{period_hours} heures"

    margin_x = 34.0
    content_w = PAGE_W - 2 * margin_x

    # Column definitions: (header, x_offset, width, max_chars) — sum fits strictly within content_w (773.89 pt)
    cols = [
        ("Groupe", 0, 78, 13),
        ("Hôte", 78, 104, 18),
        ("Service", 182, 102, 18),
        ("Sonde", 284, 48, 8),
        ("Statut", 332, 64, 10),
        ("Disponibilité", 396, 100, 12),
        ("Indispo", 496, 58, 9),
        ("Incid.", 554, 40, 6),
        ("Checks", 594, 46, 7),
        ("Moyenne", 640, 66, 11),
        ("SLA", 706, content_w - 706, 10),
    ]

    pages: list[_PageCanvas] = []

    def draw_header(p: _PageCanvas, is_first: bool) -> float:
        # Dark slate banner
        banner_h = 62.0 if is_first else 44.0
        p.rect(0, 0, PAGE_W, banner_h, fill="#0f172a")
        p.rect(0, banner_h, PAGE_W, 3.0, fill="#0284c7")

        p.text(margin_x, 26, "LEGION_NETWORK", size=14, font="F2", color="#38bdf8")
        p.text(
            margin_x + 150,
            26,
            "Rapport de Disponibilité & SLA",
            size=13,
            font="F2",
            color="#f8fafc",
        )
        p.text(
            margin_x,
            46 if is_first else 38,
            f"Période : {period_label}   |   Objectif SLA : >= {sla_target:.1f}%   |   Généré le : {generated_at}",
            size=8.5,
            font="F1",
            color="#cbd5e1",
        )

        y = banner_h + 16.0
        if is_first:
            # 4 KPI Summary Cards
            card_gap = 12.0
            card_w = (content_w - 3 * card_gap) / 4.0
            card_h = 58.0
            global_avail = float(summary.get("global_availability_pct", 100.0))
            compliant = int(summary.get("compliant_services", 0))
            total_svcs = int(summary.get("total_services", len(services)))
            total_inc = int(summary.get("total_incidents", 0))
            avg_mttr = summary.get("avg_mttr_minutes", 0)

            kpis = [
                (
                    "Disponibilité Globale",
                    f"{global_avail:.2f}%",
                    f"Objectif : {sla_target:.1f}%",
                    "#10b981" if global_avail >= sla_target else "#f59e0b",
                ),
                (
                    "Conformité Services",
                    f"{compliant} / {total_svcs}",
                    f"Services >= {sla_target:.1f}%",
                    "#0284c7",
                ),
                (
                    "Incidents (HARD)",
                    str(total_inc),
                    "Alertes confirmées",
                    "#f43f5e" if total_inc > 0 else "#10b981",
                ),
                (
                    "MTTR Moyen",
                    f"{avg_mttr} min",
                    "Temps moyen de résolution",
                    "#6366f1",
                ),
            ]

            for idx, (label, val, sub, accent) in enumerate(kpis):
                cx = margin_x + idx * (card_w + card_gap)
                p.rect(cx, y, card_w, card_h, fill="#f8fafc", stroke="#cbd5e1", line_w=0.7)
                p.rect(cx, y, card_w, 3.0, fill=accent)
                p.text(cx + 10, y + 17, label, size=8.0, font="F1", color="#64748b")
                p.text(cx + 10, y + 37, val, size=15.0, font="F2", color="#0f172a")
                p.text(cx + 10, y + 50, sub, size=7.5, font="F1", color="#64748b")

            y += card_h + 18.0
            p.text(margin_x, y, "Disponibilité détaillée par service", size=10.5, font="F2", color="#0f172a")
            y += 10.0

        # Table header row
        th_h = 22.0
        p.rect(margin_x, y, content_w, th_h, fill="#1e293b")
        for title, ox, _w, _mc in cols:
            p.text(margin_x + ox + 5, y + 14.5, title, size=8.0, font="F2", color="#f1f5f9")
        return y + th_h

    page = _PageCanvas()
    pages.append(page)
    cur_y = draw_header(page, is_first=True)
    row_h = 22.0
    max_y = PAGE_H - 42.0

    if not services:
        page.rect(margin_x, cur_y, content_w, 30.0, fill="#f8fafc", stroke="#e2e8f0")
        page.text(
            margin_x + 12,
            cur_y + 18,
            "Aucun service supervisé trouvé sur la période sélectionnée.",
            size=9.0,
            font="F1",
            color="#64748b",
        )
    else:
        for idx, s in enumerate(services):
            if cur_y + row_h > max_y:
                page = _PageCanvas()
                pages.append(page)
                cur_y = draw_header(page, is_first=False)

            bg = "#ffffff" if idx % 2 == 0 else "#f8fafc"
            page.rect(margin_x, cur_y, content_w, row_h, fill=bg)
            page.line(margin_x, cur_y + row_h, margin_x + content_w, cur_y + row_h, "#e2e8f0", 0.5)

            ty = cur_y + 14.0
            page.text(margin_x + cols[0][1] + 5, ty, _truncate(s.get("host_group", ""), cols[0][3]), size=8.0, color="#475569")
            page.text(margin_x + cols[1][1] + 5, ty, _truncate(s.get("host_name", ""), cols[1][3]), size=8.2, font="F2", color="#0f172a")
            page.text(margin_x + cols[2][1] + 5, ty, _truncate(s.get("service_name", ""), cols[2][3]), size=8.0, color="#0369a1")
            page.text(margin_x + cols[3][1] + 5, ty, str(s.get("check_type", "")).upper(), size=7.5, font="F3", color="#334155")

            # Status pill
            st_str = str(s.get("current_status", "UNKNOWN")).upper()
            st_bg, st_fg = _status_colors(st_str)
            page.rect(margin_x + cols[4][1] + 4, cur_y + 4.5, 54, 13, fill=st_bg)
            page.text(margin_x + cols[4][1] + 8, ty - 0.5, _truncate(st_str, 8), size=7.2, font="F2", color=st_fg)

            # Availability % + mini bar
            avail = float(s.get("availability_pct", 0.0))
            compliant = bool(s.get("sla_compliant", False))
            bar_color = "#10b981" if compliant else "#e11d48"
            ax = margin_x + cols[5][1] + 5
            page.text(ax, cur_y + 10.5, f"{avail:.2f}%", size=8.0, font="F2", color=bar_color)
            page.rect(ax, cur_y + 14.5, 86, 4.0, fill="#e2e8f0")
            page.rect(ax, cur_y + 14.5, max(0.0, min(86.0, 86.0 * avail / 100.0)), 4.0, fill=bar_color)

            # Downtime, Incidents, Checks, Avg Metric
            page.text(margin_x + cols[6][1] + 5, ty, f"{s.get('downtime_minutes', 0)} min", size=8.0, font="F3", color="#334155")
            page.text(margin_x + cols[7][1] + 5, ty, str(s.get("incident_count", 0)), size=8.0, font="F3", color="#334155")
            page.text(margin_x + cols[8][1] + 5, ty, str(s.get("total_checks", 0)), size=8.0, font="F3", color="#334155")
            avg_m = s.get("avg_metric")
            unit = s.get("unit") or ""
            avg_str = f"{avg_m} {unit}".strip() if avg_m is not None else "-"
            page.text(margin_x + cols[9][1] + 5, ty, _truncate(avg_str, 12), size=7.8, font="F3", color="#334155")

            # SLA badge
            sla_bg = "#dcfce7" if compliant else "#ffe4e6"
            sla_fg = "#15803d" if compliant else "#be123c"
            sla_lbl = "CONFORME" if compliant else "HORS SLA"
            sx = margin_x + cols[10][1] + 4
            page.rect(sx, cur_y + 4.5, 58, 13, fill=sla_bg)
            page.text(sx + 6, ty - 0.5, sla_lbl, size=7.0, font="F2", color=sla_fg)

            cur_y += row_h

    # Footers on all pages
    total_pages = len(pages)
    for i, p in enumerate(pages, start=1):
        p.line(margin_x, PAGE_H - 28, PAGE_W - margin_x, PAGE_H - 28, "#cbd5e1", 0.6)
        p.text(
            margin_x,
            PAGE_H - 15,
            "Legion_Network - Plateforme de Supervision IT & Réseau",
            size=7.5,
            font="F1",
            color="#64748b",
        )
        p.text(
            PAGE_W - margin_x - 52,
            PAGE_H - 15,
            f"Page {i} / {total_pages}",
            size=7.5,
            font="F2",
            color="#475569",
        )

    # Assemble valid PDF 1.4 binary with FlateDecode compressed content streams
    objects: list[bytes] = []

    def add_obj(body: bytes) -> int:
        objects.append(body)
        return len(objects)

    # 1: Catalog (placeholder, patched after Pages)
    # 2: Pages (placeholder)
    # 3, 4, 5: Built-in Type1 Fonts with WinAnsiEncoding
    catalog_id = add_obj(b"")
    pages_id = add_obj(b"")
    f1_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
    f2_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")
    f3_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>")

    page_ids: list[int] = []
    for p in pages:
        compressed = zlib.compress(p.stream_bytes(), level=6)
        stream_obj = (
            f"<< /Length {len(compressed)} /Filter /FlateDecode >>\nstream\n".encode("ascii")
            + compressed
            + b"\nendstream"
        )
        content_id = add_obj(stream_obj)
        page_dict = (
            f"<< /Type /Page /Parent {pages_id} 0 R "
            f"/MediaBox [0 0 {PAGE_W:.2f} {PAGE_H:.2f}] "
            f"/Resources << /Font << /F1 {f1_id} 0 R /F2 {f2_id} 0 R /F3 {f3_id} 0 R >> >> "
            f"/Contents {content_id} 0 R >>"
        ).encode("ascii")
        page_ids.append(add_obj(page_dict))

    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    objects[pages_id - 1] = f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode("ascii")
    objects[catalog_id - 1] = f"<< /Type /Catalog /Pages {pages_id} 0 R >>".encode("ascii")

    # Serialize with exact byte offsets in xref table
    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets: list[int] = [0]
    for idx, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out.extend(f"{idx} 0 obj\n".encode("ascii"))
        out.extend(body)
        out.extend(b"\nendobj\n")

    xref_pos = len(out)
    out.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    out.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))

    out.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\n"
        f"startxref\n{xref_pos}\n%%EOF\n".encode("ascii")
    )
    return bytes(out)


def build_inventory_pdf(items: list[dict[str, Any]]) -> bytes:
    """Build a styled A4 landscape PDF Hardware & Asset Inventory report."""
    generated_at = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    margin_x = 34.0
    content_w = PAGE_W - 2 * margin_x

    cols = [
        ("Hôte", 0, 96, 17),
        ("Adresse IP", 96, 82, 15),
        ("Statut", 178, 52, 8),
        ("Constructeur", 230, 74, 13),
        ("Modèle", 304, 112, 19),
        ("Version OS", 416, 108, 18),
        ("N° Série", 524, 92, 15),
        ("Uptime", 616, 74, 12),
        ("CPU", 690, 40, 6),
        ("Ports", 730, content_w - 730, 6),
    ]

    pages: list[_PageCanvas] = []
    snmp_ok_n = sum(1 for x in items if x.get("snmp_ok") == 1)
    up_n = sum(1 for x in items if x.get("status") == "UP")

    def draw_header(p: _PageCanvas, is_first: bool) -> float:
        banner_h = 56.0 if is_first else 42.0
        p.rect(0, 0, PAGE_W, banner_h, fill="#0f172a")
        p.rect(0, banner_h, PAGE_W, 3.0, fill="#10b981")
        p.text(margin_x, 24, "LEGION_NETWORK", size=14, font="F2", color="#38bdf8")
        p.text(margin_x + 150, 24, "Inventaire Matériel & Santé du Parc (SNMP)", size=13, font="F2", color="#f8fafc")
        p.text(
            margin_x,
            43 if is_first else 36,
            f"Équipements : {len(items)} ({up_n} UP)   |   Inventaire SNMP OK : {snmp_ok_n}/{len(items)}   |   Généré le : {generated_at}",
            size=8.5,
            font="F1",
            color="#cbd5e1",
        )
        y = banner_h + 16.0
        th_h = 22.0
        p.rect(margin_x, y, content_w, th_h, fill="#1e293b")
        for title, ox, _w, _mc in cols:
            p.text(margin_x + ox + 5, y + 14.5, title, size=8.0, font="F2", color="#f1f5f9")
        return y + th_h

    page = _PageCanvas()
    pages.append(page)
    cur_y = draw_header(page, is_first=True)
    row_h = 22.0
    max_y = PAGE_H - 42.0

    for idx, x in enumerate(items):
        if cur_y + row_h > max_y:
            page = _PageCanvas()
            pages.append(page)
            cur_y = draw_header(page, is_first=False)

        bg = "#ffffff" if idx % 2 == 0 else "#f8fafc"
        page.rect(margin_x, cur_y, content_w, row_h, fill=bg)
        page.line(margin_x, cur_y + row_h, margin_x + content_w, cur_y + row_h, "#e2e8f0", 0.5)
        ty = cur_y + 14.0

        page.text(margin_x + cols[0][1] + 5, ty, _truncate(x.get("name", ""), cols[0][3]), size=8.2, font="F2", color="#0f172a")
        page.text(margin_x + cols[1][1] + 5, ty, _truncate(x.get("address", ""), cols[1][3]), size=7.8, font="F3", color="#0369a1")

        st_str = str(x.get("status") or "PENDING").upper()
        st_bg, st_fg = _status_colors(st_str)
        page.rect(margin_x + cols[2][1] + 4, cur_y + 4.5, 42, 13, fill=st_bg)
        page.text(margin_x + cols[2][1] + 8, ty - 0.5, _truncate(st_str, 7), size=7.0, font="F2", color=st_fg)

        page.text(margin_x + cols[3][1] + 5, ty, _truncate(x.get("vendor") or x.get("os_type") or "-", cols[3][3]), size=8.0, color="#334155")
        page.text(margin_x + cols[4][1] + 5, ty, _truncate(x.get("model") or "-", cols[4][3]), size=8.0, font="F2", color="#0f172a")
        page.text(margin_x + cols[5][1] + 5, ty, _truncate(x.get("os_version") or "-", cols[5][3]), size=7.8, color="#334155")
        page.text(margin_x + cols[6][1] + 5, ty, _truncate(x.get("serial_number") or "-", cols[6][3]), size=7.5, font="F3", color="#475569")
        page.text(margin_x + cols[7][1] + 5, ty, _truncate(x.get("uptime_human") or "-", cols[7][3]), size=7.8, font="F3", color="#334155")
        cpu_str = f"{x['cpu_pct']}%" if x.get("cpu_pct") is not None else "-"
        page.text(margin_x + cols[8][1] + 5, ty, cpu_str, size=7.8, font="F3", color="#334155")
        ports_str = str(x["interface_count"]) if x.get("interface_count") is not None else "-"
        page.text(margin_x + cols[9][1] + 5, ty, ports_str, size=7.8, font="F3", color="#334155")
        cur_y += row_h

    total_pages = len(pages)
    for i, p in enumerate(pages, start=1):
        p.line(margin_x, PAGE_H - 28, PAGE_W - margin_x, PAGE_H - 28, "#cbd5e1", 0.6)
        p.text(margin_x, PAGE_H - 15, "Legion_Network - Inventaire Matériel SNMP", size=7.5, font="F1", color="#64748b")
        p.text(PAGE_W - margin_x - 52, PAGE_H - 15, f"Page {i} / {total_pages}", size=7.5, font="F2", color="#475569")

    objects: list[bytes] = []

    def add_obj(body: bytes) -> int:
        objects.append(body)
        return len(objects)

    catalog_id = add_obj(b"")
    pages_id = add_obj(b"")
    f1_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
    f2_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")
    f3_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>")

    page_ids: list[int] = []
    for p in pages:
        compressed = zlib.compress(p.stream_bytes(), level=6)
        content_id = add_obj(
            f"<< /Length {len(compressed)} /Filter /FlateDecode >>\nstream\n".encode("ascii")
            + compressed
            + b"\nendstream"
        )
        page_ids.append(
            add_obj(
                f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 {PAGE_W:.2f} {PAGE_H:.2f}] "
                f"/Resources << /Font << /F1 {f1_id} 0 R /F2 {f2_id} 0 R /F3 {f3_id} 0 R >> >> "
                f"/Contents {content_id} 0 R >>".encode("ascii")
            )
        )

    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    objects[pages_id - 1] = f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode("ascii")
    objects[catalog_id - 1] = f"<< /Type /Catalog /Pages {pages_id} 0 R >>".encode("ascii")

    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets: list[int] = [0]
    for idx, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out.extend(f"{idx} 0 obj\n".encode("ascii"))
        out.extend(body)
        out.extend(b"\nendobj\n")

    xref_pos = len(out)
    out.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    out.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\n"
        f"startxref\n{xref_pos}\n%%EOF\n".encode("ascii")
    )
    return bytes(out)
