"""
Corpus Compare -- desktop GUI
=============================
Two contribution-and-withdrawal scenarios, side by side, with a live
comparison table and chart. Same math as the web version: contribute
for a run of years, pause for a gap, contribute again, then draw an
equal amount every year until the corpus is used up.

Setup:
    pip install customtkinter matplotlib

Run:
    python corpus_compare_gui.py
"""

try:
    import customtkinter as ctk
except ImportError:
    raise SystemExit(
        "This app needs customtkinter. Install it with:\n\n    pip install customtkinter matplotlib\n"
    )

try:
    import numpy as np
    import matplotlib
    matplotlib.use("TkAgg")
    from matplotlib.figure import Figure
    from matplotlib.backends.backend_tkagg import FigureCanvasTkAgg
    from matplotlib.ticker import FuncFormatter
    from matplotlib.patches import Polygon
    from matplotlib.colors import to_rgb
except ImportError:
    raise SystemExit(
        "This app needs matplotlib. Install it with:\n\n    pip install customtkinter matplotlib\n"
    )

ctk.set_appearance_mode("System")

# ---------------------------------------------------------------- theme ----

BORDER = ("#DCE3D8", "#2B332E")
SURFACE_2 = ("#EBEFE9", "#212824")
MUTED = ("#63705F", "#93A090")
TEAL = ("#2E6F63", "#6CBBA9")
TEAL_SOFT = ("#E4EFEC", "#1C2E2A")
GOLD = ("#B37F2A", "#E3B563")
GOLD_SOFT = ("#F5EBD9", "#332A18")

# chart card is always rendered on a fixed light surface for reliable contrast
CHART_BG = "#FFFFFF"
AXIS_TEXT = "#63705F"
AXIS_LINE = "#DCE3D8"
INK_STRONG = "#1A211D"

FIELD_DEFS = [
    ("c1", "Phase 1 · ₹/yr"),
    ("y1", "Phase 1 · years"),
    ("c2", "Phase 2 · ₹/yr"),
    ("y2", "Phase 2 · years"),
    ("gap", "Gap years"),
    ("roi", "Annual ROI %"),
    ("wyears", "Withdrawal · years"),
]

DEFAULTS = {
    "a": {"label": "Conservative · 7%", "c1": 50000, "y1": 10, "gap": 1, "c2": 75000, "y2": 10, "roi": 7, "wyears": 10},
    "b": {"label": "Growth · 12%", "c1": 50000, "y1": 10, "gap": 1, "c2": 75000, "y2": 10, "roi": 12, "wyears": 10},
}


# ------------------------------------------------------------ formatting ----

def fmt_inr(n):
    n = round(n)
    neg = n < 0
    n = abs(n)
    s = str(n)
    if len(s) <= 3:
        grouped = s
    else:
        last3 = s[-3:]
        rest = s[:-3]
        parts = []
        while len(rest) > 2:
            parts.insert(0, rest[-2:])
            rest = rest[:-2]
        if rest:
            parts.insert(0, rest)
        grouped = ",".join(parts) + "," + last3
    return ("-" if neg else "") + "₹" + grouped


def fmt_short(n):
    a = abs(n)
    if a >= 100000:
        l = n / 100000
        return f"₹{l:.0f}L" if l == int(l) else f"₹{l:.1f}L"
    if a >= 1000:
        k = n / 1000
        return f"₹{k:.0f}K" if k == int(k) else f"₹{k:.1f}K"
    return f"₹{round(n)}"


# -------------------------------------------------------------- the math ----

def simulate(c1, y1, gap, c2, y2, roi, w_years):
    r = roi / 100
    accum_years = y1 + gap + y2
    corpus = 0.0
    timeline = [(0, 0.0)]
    for yr in range(1, accum_years + 1):
        if yr <= y1:
            c = c1
        elif yr <= y1 + gap:
            c = 0
        else:
            c = c2
        corpus = corpus * (1 + r) + c
        timeline.append((yr, corpus))

    total_invested = c1 * y1 + c2 * y2
    corpus_at_start = corpus

    if abs(r) < 1e-9:
        withdrawal = corpus_at_start / w_years
    else:
        withdrawal = corpus_at_start * r / (1 - (1 + r) ** (-w_years))
    withdrawal = max(withdrawal, 0)

    for i in range(1, w_years + 1):
        corpus = corpus * (1 + r) - withdrawal
        timeline.append((accum_years + i, max(corpus, 0)))

    return {
        "total_invested": total_invested,
        "corpus_at_start": corpus_at_start,
        "withdrawal": withdrawal,
        "total_withdrawn": withdrawal * w_years,
        "accum_years": accum_years,
        "total_years": accum_years + w_years,
        "timeline": timeline,
    }


# ------------------------------------------------------------- panels  -----

class ScenarioPanel(ctk.CTkFrame):
    def __init__(self, master, key, accent, accent_soft, defaults, on_change):
        super().__init__(master, corner_radius=14, border_width=1, border_color=BORDER)
        self.key = key
        self.defaults = defaults
        self.on_change = on_change
        self.vars = {}

        bar = ctk.CTkFrame(self, width=4, fg_color=accent, corner_radius=0)
        bar.pack(side="left", fill="y")

        body = ctk.CTkFrame(self, fg_color="transparent")
        body.pack(side="left", fill="both", expand=True, padx=18, pady=16)
        body.grid_columnconfigure(0, weight=1, uniform="f")
        body.grid_columnconfigure(1, weight=1, uniform="f")

        head = ctk.CTkFrame(body, fg_color="transparent")
        head.grid(row=0, column=0, columnspan=2, sticky="ew", pady=(0, 14))
        head.grid_columnconfigure(0, weight=1)

        self.name_var = ctk.StringVar(value=defaults["label"])
        name_entry = ctk.CTkEntry(
            head, textvariable=self.name_var,
            font=ctk.CTkFont(family="Georgia", size=15, weight="bold"),
            border_width=0, fg_color="transparent",
        )
        name_entry.grid(row=0, column=0, sticky="ew")
        self.name_var.trace_add("write", lambda *_: self.on_change())

        reset_btn = ctk.CTkButton(
            head, text="Reset", width=60, height=28, corner_radius=8,
            font=ctk.CTkFont(size=11),
            fg_color=SURFACE_2, text_color=MUTED, hover_color=accent_soft,
            command=self.reset,
        )
        reset_btn.grid(row=0, column=1, padx=(8, 0))

        n = len(FIELD_DEFS)
        for i, (fkey, flabel) in enumerate(FIELD_DEFS):
            r = 1 + i // 2
            c = i % 2
            alone = (i == n - 1) and (n % 2 == 1)
            col = ctk.CTkFrame(body, fg_color="transparent")
            if alone:
                col.grid(row=r, column=0, columnspan=2, sticky="ew", padx=4, pady=6)
            else:
                col.grid(row=r, column=c, sticky="ew", padx=4, pady=6)
            ctk.CTkLabel(col, text=flabel, font=ctk.CTkFont(size=10, weight="bold"), text_color=MUTED).pack(anchor="w")
            var = ctk.StringVar(value=str(defaults[fkey]))
            entry = ctk.CTkEntry(
                col, textvariable=var, font=ctk.CTkFont(family="Consolas", size=13),
                fg_color=SURFACE_2, border_width=1, border_color=BORDER,
            )
            entry.pack(fill="x", pady=(2, 0))
            var.trace_add("write", lambda *_: self.on_change())
            self.vars[fkey] = var

        sep_row = 1 + (n + 1) // 2
        sep = ctk.CTkFrame(body, height=1, fg_color=BORDER)
        sep.grid(row=sep_row, column=0, columnspan=2, sticky="ew", pady=(12, 10))

        ctk.CTkLabel(
            body, text="EQUAL ANNUAL WITHDRAWAL", font=ctk.CTkFont(size=10, weight="bold"), text_color=MUTED
        ).grid(row=sep_row + 1, column=0, columnspan=2, sticky="w")

        self.hero_label = ctk.CTkLabel(
            body, text="—", font=ctk.CTkFont(family="Georgia", size=24, weight="bold"), text_color=accent
        )
        self.hero_label.grid(row=sep_row + 2, column=0, columnspan=2, sticky="w", pady=(0, 10))

        sub_defs = [
            ("invested", "TOTAL INVESTED"),
            ("corpus", "CORPUS AT START"),
            ("totalw", "TOTAL WITHDRAWN"),
            ("years", "FULL TIMELINE"),
        ]
        self.sub_labels = {}
        for i, (k, txt) in enumerate(sub_defs):
            r = sep_row + 3 + i // 2
            c = i % 2
            f = ctk.CTkFrame(body, fg_color="transparent")
            f.grid(row=r, column=c, sticky="w", padx=4, pady=4)
            ctk.CTkLabel(f, text=txt, font=ctk.CTkFont(size=9, weight="bold"), text_color=MUTED).pack(anchor="w")
            lbl = ctk.CTkLabel(f, text="—", font=ctk.CTkFont(family="Consolas", size=12, weight="bold"))
            lbl.pack(anchor="w")
            self.sub_labels[k] = lbl

    def get_label(self):
        return self.name_var.get().strip() or ("Scenario A" if self.key == "a" else "Scenario B")

    def get_values(self):
        def read(key, cast, default):
            try:
                return cast(self.vars[key].get())
            except (ValueError, TypeError):
                return default

        return dict(
            c1=read("c1", float, 0.0),
            y1=max(0, read("y1", int, 0)),
            gap=max(0, read("gap", int, 0)),
            c2=read("c2", float, 0.0),
            y2=max(0, read("y2", int, 0)),
            roi=read("roi", float, 0.0),
            w_years=max(1, read("wyears", int, 1)),
        )

    def update_results(self, res):
        extra = res["total_years"] - res["accum_years"]
        self.hero_label.configure(text=f"{fmt_inr(res['withdrawal'])} / yr")
        self.sub_labels["invested"].configure(text=fmt_inr(res["total_invested"]))
        self.sub_labels["corpus"].configure(text=fmt_inr(res["corpus_at_start"]))
        self.sub_labels["totalw"].configure(text=fmt_inr(res["total_withdrawn"]))
        self.sub_labels["years"].configure(text=f"{res['total_years']} yrs ({res['accum_years']}+{extra})")

    def reset(self):
        self.name_var.set(self.defaults["label"])
        for k, _ in FIELD_DEFS:
            self.vars[k].set(str(self.defaults[k]))
        self.on_change()


class CompareFrame(ctk.CTkFrame):
    def __init__(self, master):
        super().__init__(master, corner_radius=14, border_width=1, border_color=BORDER)
        self.grid_columnconfigure(0, weight=1)

        ctk.CTkLabel(
            self, text="Side by side", font=ctk.CTkFont(family="Georgia", size=17, weight="bold")
        ).grid(row=0, column=0, sticky="w", padx=20, pady=(18, 0))
        ctk.CTkLabel(
            self, text="The same shape of contributions, ending up in very different places.",
            font=ctk.CTkFont(size=11), text_color=MUTED,
        ).grid(row=1, column=0, sticky="w", padx=20, pady=(2, 12))

        self.verdict_label = ctk.CTkLabel(
            self, text="", font=ctk.CTkFont(size=12), justify="left", anchor="w",
            fg_color=SURFACE_2, corner_radius=10,
        )
        self.verdict_label.grid(row=2, column=0, sticky="ew", padx=20, pady=(0, 16), ipady=10, ipadx=12)

        table = ctk.CTkFrame(self, fg_color="transparent")
        table.grid(row=3, column=0, sticky="ew", padx=20, pady=(0, 14))
        table.grid_columnconfigure(0, weight=2)
        for c in range(1, 4):
            table.grid_columnconfigure(c, weight=1)

        headers = ["Metric", "A", "B", "Difference"]
        self.header_labels = []
        for c, h in enumerate(headers):
            lbl = ctk.CTkLabel(
                table, text=h, font=ctk.CTkFont(size=10, weight="bold"), text_color=MUTED,
                anchor="w" if c == 0 else "e",
            )
            lbl.grid(row=0, column=c, sticky="ew", pady=(0, 8))
            self.header_labels.append(lbl)

        metric_rows = ["Total invested", "Final corpus", "Annual withdrawal", "Total withdrawn"]
        self.cell_labels = []
        for r, metric in enumerate(metric_rows, start=1):
            row_labels = []
            m_lbl = ctk.CTkLabel(table, text=metric, font=ctk.CTkFont(size=11), anchor="w")
            m_lbl.grid(row=r, column=0, sticky="ew", pady=5)
            row_labels.append(m_lbl)
            for c in range(1, 4):
                cell = ctk.CTkLabel(
                    table, text="—", font=ctk.CTkFont(family="Consolas", size=11, weight="bold"), anchor="e"
                )
                cell.grid(row=r, column=c, sticky="ew", pady=5)
                row_labels.append(cell)
            self.cell_labels.append(row_labels)

        self.fig = Figure(figsize=(7.6, 3.1), dpi=100)
        self.fig.patch.set_facecolor(CHART_BG)
        self.ax = self.fig.add_subplot(111)
        self.ax.set_facecolor(CHART_BG)
        self.canvas = FigureCanvasTkAgg(self.fig, master=self)
        self.canvas.get_tk_widget().grid(row=4, column=0, sticky="ew", padx=20, pady=(0, 20))

        self._timeline_a, self._timeline_b = [], []
        self._label_a, self._label_b = "", ""
        self._hover_vline = None
        self._hover_dot_a = None
        self._hover_dot_b = None
        self._hover_annot = None
        self.canvas.mpl_connect("motion_notify_event", self._on_hover)
        self.canvas.get_tk_widget().bind("<Leave>", self._on_leave)

    def update(self, a, b, label_a, label_b):
        corpus_diff = b["corpus_at_start"] - a["corpus_at_start"]
        lines = []
        if abs(corpus_diff) < 1:
            lines.append("Both scenarios land on close to the same final corpus.")
        else:
            if corpus_diff > 0:
                winner_label, base, diff = label_b, a["corpus_at_start"], corpus_diff
            else:
                winner_label, base, diff = label_a, b["corpus_at_start"], -corpus_diff
            pct = (diff / base * 100) if base > 1 else 0
            lines.append(f"{winner_label} builds {fmt_inr(diff)} more corpus, about {pct:.0f}% higher.")

        w_diff = b["withdrawal"] - a["withdrawal"]
        if abs(w_diff) >= 1:
            w_label = label_b if w_diff > 0 else label_a
            lines.append(f"{w_label} pays {fmt_inr(abs(w_diff))} more per year during withdrawal.")
        self.verdict_label.configure(text="\n".join(lines))

        self.header_labels[1].configure(text=label_a)
        self.header_labels[2].configure(text=label_b)
        rows_data = [
            ("Total invested", a["total_invested"], b["total_invested"]),
            ("Final corpus", a["corpus_at_start"], b["corpus_at_start"]),
            ("Annual withdrawal", a["withdrawal"], b["withdrawal"]),
            ("Total withdrawn", a["total_withdrawn"], b["total_withdrawn"]),
        ]
        for row_labels, (_, av, bv) in zip(self.cell_labels, rows_data):
            diff = bv - av
            sign = "+" if diff > 0.5 else ("−" if diff < -0.5 else "")
            row_labels[1].configure(text=fmt_inr(av), text_color=TEAL)
            row_labels[2].configure(text=fmt_inr(bv), text_color=GOLD)
            row_labels[3].configure(text=f"{sign}{fmt_inr(abs(diff))}", text_color=MUTED)

        self.ax.clear()
        ta, tb = a["timeline"], b["timeline"]
        self._timeline_a, self._timeline_b = ta, tb
        self._label_a, self._label_b = label_a, label_b
        xa, ya = [p[0] for p in ta], [p[1] for p in ta]
        xb, yb = [p[0] for p in tb], [p[1] for p in tb]

        self._gradient_fill(xa, ya, "#2E6F63", zorder=1)
        self._gradient_fill(xb, yb, "#B37F2A", zorder=1)

        self.ax.plot(xa, ya, color="#2E6F63", linewidth=2.4, label=label_a,
                     zorder=3, solid_capstyle="round", solid_joinstyle="round")
        self.ax.plot(xb, yb, color="#B37F2A", linewidth=2.4, label=label_b,
                     zorder=3, solid_capstyle="round", solid_joinstyle="round")

        peak_a = max(ta, key=lambda p: p[1])
        peak_b = max(tb, key=lambda p: p[1])
        self.ax.scatter([peak_a[0]], [peak_a[1]], color="#2E6F63", zorder=5, s=38, edgecolor="white", linewidth=1.6)
        self.ax.scatter([peak_b[0]], [peak_b[1]], color="#B37F2A", zorder=5, s=38, edgecolor="white", linewidth=1.6)
        self.ax.annotate(fmt_short(peak_a[1]), xy=(peak_a[0], peak_a[1]), xytext=(0, 9),
                          textcoords="offset points", fontsize=8, color="#2E6F63",
                          fontweight="bold", ha="center", zorder=6)
        self.ax.annotate(fmt_short(peak_b[1]), xy=(peak_b[0], peak_b[1]), xytext=(0, 9),
                          textcoords="offset points", fontsize=8, color="#B37F2A",
                          fontweight="bold", ha="center", zorder=6)

        self.ax.set_facecolor(CHART_BG)
        self.ax.set_axisbelow(True)
        self.ax.set_xlabel("Year", fontsize=9, color=AXIS_TEXT)
        self.ax.yaxis.set_major_formatter(FuncFormatter(lambda v, pos: fmt_short(v)))
        self.ax.tick_params(colors=AXIS_TEXT, labelsize=9, length=0)
        self.ax.grid(True, axis="y", linewidth=0.7, alpha=0.5, color=AXIS_LINE, linestyle=(0, (4, 3)))
        for side in ("top", "right", "left", "bottom"):
            self.ax.spines[side].set_visible(False)
        legend = self.ax.legend(fontsize=9, loc="upper left", frameon=True,
                                 framealpha=0.92, edgecolor=AXIS_LINE, facecolor=CHART_BG)
        for text in legend.get_texts():
            text.set_color(AXIS_TEXT)

        self.ax.margins(x=0.01)
        _, ymax = self.ax.get_ylim()
        self.ax.set_ylim(0, ymax * 1.15)

        self._hover_vline = self.ax.axvline(
            x=xa[0], color=INK_STRONG, linewidth=1, linestyle="--", alpha=0.5, visible=False, zorder=7
        )
        self._hover_dot_a, = self.ax.plot(
            [], [], marker="o", markersize=7, color="#2E6F63",
            markeredgecolor="white", markeredgewidth=1.5, linestyle="None", visible=False, zorder=8,
        )
        self._hover_dot_b, = self.ax.plot(
            [], [], marker="o", markersize=7, color="#B37F2A",
            markeredgecolor="white", markeredgewidth=1.5, linestyle="None", visible=False, zorder=8,
        )
        self._hover_annot = self.ax.text(
            0, 0, "", fontsize=9, color=INK_STRONG, visible=False, zorder=9, linespacing=1.5,
            bbox=dict(boxstyle="round,pad=0.45", facecolor="white", edgecolor=AXIS_LINE, linewidth=1),
        )

        self.fig.tight_layout()
        self.canvas.draw()

    def _gradient_fill(self, x, y, color, zorder=1):
        rgb = to_rgb(color)
        n = 256
        z = np.zeros((n, 1, 4))
        z[:, :, 0], z[:, :, 1], z[:, :, 2] = rgb
        z[:, :, 3] = np.linspace(0, 0.32, n)[:, None]
        xmin, xmax = min(x), max(x)
        ymax = max(max(y), 1)
        im = self.ax.imshow(
            z, aspect="auto", extent=[xmin, xmax, 0, ymax],
            origin="lower", zorder=zorder, interpolation="bilinear",
        )
        poly_xy = list(zip(x, y)) + [(xmax, 0), (xmin, 0)]
        clip_poly = Polygon(poly_xy, closed=True, facecolor="none", edgecolor="none")
        self.ax.add_patch(clip_poly)
        im.set_clip_path(clip_poly)
        return im

    def _on_hover(self, event):
        if event.inaxes != self.ax or event.xdata is None or self._hover_vline is None:
            self._hide_hover()
            return
        year_idx = int(round(event.xdata))
        ta, tb = self._timeline_a, self._timeline_b
        val_a = ta[year_idx][1] if 0 <= year_idx < len(ta) else None
        val_b = tb[year_idx][1] if 0 <= year_idx < len(tb) else None
        if val_a is None and val_b is None:
            self._hide_hover()
            return

        self._hover_vline.set_xdata([year_idx, year_idx])
        self._hover_vline.set_visible(True)

        lines = [f"Year {year_idx}"]
        if val_a is not None:
            self._hover_dot_a.set_data([year_idx], [val_a])
            self._hover_dot_a.set_visible(True)
            lines.append(f"{self._label_a}: {fmt_inr(val_a)}")
        else:
            self._hover_dot_a.set_visible(False)

        if val_b is not None:
            self._hover_dot_b.set_data([year_idx], [val_b])
            self._hover_dot_b.set_visible(True)
            lines.append(f"{self._label_b}: {fmt_inr(val_b)}")
        else:
            self._hover_dot_b.set_visible(False)

        xmin, xmax = self.ax.get_xlim()
        _, ymax = self.ax.get_ylim()
        right_half = year_idx > (xmin + xmax) / 2
        ha = "right" if right_half else "left"
        pad = (xmax - xmin) * 0.02
        tx = year_idx - pad if right_half else year_idx + pad
        self._hover_annot.set_position((tx, ymax * 0.97))
        self._hover_annot.set_text("\n".join(lines))
        self._hover_annot.set_ha(ha)
        self._hover_annot.set_va("top")
        self._hover_annot.set_visible(True)

        self.canvas.draw_idle()

    def _hide_hover(self):
        changed = False
        for artist in (self._hover_vline, self._hover_dot_a, self._hover_dot_b, self._hover_annot):
            if artist is not None and artist.get_visible():
                artist.set_visible(False)
                changed = True
        if changed:
            self.canvas.draw_idle()

    def _on_leave(self, _event):
        self._hide_hover()


class CorpusCompareApp(ctk.CTk):
    def __init__(self):
        super().__init__()
        self.title("Corpus Compare")
        self.geometry("1180x840")
        self.minsize(820, 560)

        scroll = ctk.CTkScrollableFrame(self, fg_color="transparent")
        scroll.pack(fill="both", expand=True)

        header = ctk.CTkFrame(scroll, fg_color="transparent")
        header.pack(fill="x", padx=24, pady=(20, 12))
        ctk.CTkLabel(
            header, text="Corpus Compare", font=ctk.CTkFont(family="Georgia", size=24, weight="bold")
        ).pack(anchor="w")
        ctk.CTkLabel(
            header,
            text="Two contribution-and-withdrawal plans, side by side. Change any number — both sides recalculate instantly.",
            font=ctk.CTkFont(size=12), text_color=MUTED, wraplength=1000, justify="left",
        ).pack(anchor="w", pady=(4, 0))

        scenarios = ctk.CTkFrame(scroll, fg_color="transparent")
        scenarios.pack(fill="x", padx=24, pady=(0, 14))
        scenarios.grid_columnconfigure(0, weight=1, uniform="s")
        scenarios.grid_columnconfigure(1, weight=1, uniform="s")

        self.panel_a = ScenarioPanel(scenarios, "a", TEAL, TEAL_SOFT, DEFAULTS["a"], self.recalculate)
        self.panel_a.grid(row=0, column=0, sticky="nsew", padx=(0, 8))

        self.panel_b = ScenarioPanel(scenarios, "b", GOLD, GOLD_SOFT, DEFAULTS["b"], self.recalculate)
        self.panel_b.grid(row=0, column=1, sticky="nsew", padx=(8, 0))

        self.compare_frame = CompareFrame(scroll)
        self.compare_frame.pack(fill="x", padx=24, pady=(0, 20))

        footer = ctk.CTkLabel(
            scroll,
            text=("Assumes contributions and withdrawals fall at year-end and compound annually at the entered ROI, "
                  "with the withdrawal sized to fully exhaust the corpus over the chosen withdrawal years. "
                  "A planning estimate, not a guarantee."),
            font=ctk.CTkFont(size=10), text_color=MUTED, wraplength=1100, justify="left",
        )
        footer.pack(fill="x", padx=24, pady=(0, 24))

        self.recalculate()

    def recalculate(self):
        a = simulate(**self.panel_a.get_values())
        b = simulate(**self.panel_b.get_values())
        self.panel_a.update_results(a)
        self.panel_b.update_results(b)
        self.compare_frame.update(a, b, self.panel_a.get_label(), self.panel_b.get_label())


if __name__ == "__main__":
    app = CorpusCompareApp()
    app.mainloop()