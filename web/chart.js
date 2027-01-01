/* Small SVG line chart with a crosshair tooltip. */
(function () {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  const svg = (tag, attrs, text) => {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (text !== undefined) n.textContent = text;
    return n;
  };

  function ticks(max, count) {
    const raw = max / count, mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].find((s) => s * mag >= raw) * mag;
    const out = [];
    for (let v = 0; v < max + step * 0.999; v += step) out.push(v);
    return out;
  }

  /**
   * host: element to draw in. d: { xs, xLabel, series: [{name, color, values}], marker: {x, label}, label, fmt, fmtFull }
   * series values may be shorter than xs. Returns update(d).
   */
  window.lineChart = function (host) {
    let data = null, drawnWidth = 0;
    host.classList.add("chart");

    function draw() {
      const W = Math.max(280, host.clientWidth), H = 290;
      drawnWidth = host.clientWidth;
      const L = 62, R = 16, T = 24, B = 40;
      const { xs, series, marker, fmt } = data;
      const top = Math.max(1, ...series.flatMap((s) => s.values));
      const ys = ticks(top, 5), yMax = ys[ys.length - 1];
      const x0 = xs[0], x1 = Math.max(x0 + 1, xs[xs.length - 1]);
      const X = (v) => L + ((v - x0) / (x1 - x0)) * (W - L - R);
      const Y = (v) => H - B - (v / yMax) * (H - T - B);

      const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": data.label });
      for (const v of ys) {
        s.append(svg("line", { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: "var(--line)" }),
          svg("text", { x: L - 8, y: Y(v) + 4, "text-anchor": "end" }, fmt(v)));
      }
      const every = [1, 2, 5, 10, 20, 50].find((e) => (x1 - x0) / e <= W / 70) || 50;
      for (let v = Math.ceil(x0 / every) * every; v <= x1; v += every) {
        s.append(svg("text", { x: X(v), y: H - B + 18, "text-anchor": "middle" }, v));
      }
      s.append(svg("text", { x: (L + W - R) / 2, y: H - 4, "text-anchor": "middle" }, data.xLabel));
      if (marker && marker.x > x0 && marker.x < x1) {
        const right = X(marker.x) > W * 0.7;
        s.append(svg("line", { x1: X(marker.x), x2: X(marker.x), y1: T - 8, y2: H - B, stroke: "var(--muted)", "stroke-dasharray": "3 4" }),
          svg("text", { x: X(marker.x) + (right ? -6 : 6), y: T - 10, "text-anchor": right ? "end" : "start" }, marker.label));
      }
      for (const se of series) {
        s.append(svg("polyline", {
          points: se.values.map((v, i) => `${X(xs[i]).toFixed(1)},${Y(v).toFixed(1)}`).join(" "),
          fill: "none", stroke: se.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round",
        }));
      }

      const hover = svg("g", { visibility: "hidden" });
      const cross = svg("line", { y1: T, y2: H - B, stroke: "var(--muted)" });
      const dots = series.map((se) => svg("circle", { r: 4.5, fill: se.color, stroke: "var(--surface)", "stroke-width": 2 }));
      hover.append(cross, ...dots);
      s.append(hover);

      const tip = document.createElement("div");
      tip.className = "tip";
      tip.hidden = true;
      const move = (ev) => {
        const px = (ev.clientX - s.getBoundingClientRect().left) * (W / s.getBoundingClientRect().width);
        const i = Math.max(0, Math.min(xs.length - 1, Math.round(((px - L) / (W - L - R)) * (x1 - x0))));
        const cx = X(xs[i]);
        cross.setAttribute("x1", cx);
        cross.setAttribute("x2", cx);
        tip.replaceChildren(Object.assign(document.createElement("div"), { textContent: `${data.xLabel} ${xs[i]}` }));
        series.forEach((se, k) => {
          const v = se.values[i];
          dots[k].setAttribute("visibility", v === undefined ? "hidden" : "inherit");
          if (v === undefined) return;
          dots[k].setAttribute("cx", cx);
          dots[k].setAttribute("cy", Y(v));
          const line = document.createElement("div"), key = document.createElement("i"), b = document.createElement("b");
          key.style.background = se.color;
          b.textContent = data.fmtFull(v);
          line.append(key, se.name + " ", b);
          tip.append(line);
        });
        hover.setAttribute("visibility", "visible");
        tip.hidden = false;
        const w = tip.offsetWidth;
        tip.style.top = s.getBoundingClientRect().top - host.getBoundingClientRect().top + 4 + "px";
        tip.style.left = Math.max(0, cx + 12 + w > W ? cx - w - 12 : cx + 12) + "px";
      };
      const leave = () => { hover.setAttribute("visibility", "hidden"); tip.hidden = true; };
      s.addEventListener("pointermove", move);
      s.addEventListener("pointerdown", move);
      s.addEventListener("pointerleave", leave);

      const nodes = [s, tip];
      if (series.length > 1) {
        const legend = document.createElement("div");
        legend.className = "legend";
        for (const se of series) {
          const item = document.createElement("span"), key = document.createElement("i");
          key.style.background = se.color;
          item.append(key, se.name);
          legend.append(item);
        }
        nodes.unshift(legend);
      }
      host.replaceChildren(...nodes);
    }

    new ResizeObserver(() => { if (data && host.clientWidth !== drawnWidth) draw(); }).observe(host);
    return (d) => { data = d; draw(); };
  };
})();
