/* ==========================================================================
   Lightweight SVG Charts for Admin Sales Reports — Atelier Véra
   ========================================================================== */

window.Charts = {
  revenueTimeline(data) {
    if (!data || !data.length) {
      return `<p style="color:var(--muted);font-size:0.88rem;padding:24px 0;">No revenue data recorded yet.</p>`;
    }
    const width = 560;
    const height = 220;
    const padL = 54;
    const padR = 20;
    const padT = 20;
    const padB = 34;
    const maxVal = Math.max(...data.map((d) => d.revenue), 100) * 1.15;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    const xFor = (i) =>
      data.length === 1 ? padL + plotW / 2 : padL + (i / (data.length - 1)) * plotW;
    const yFor = (v) => padT + plotH - (v / maxVal) * plotH;

    const points = data.map((d, i) => `${xFor(i).toFixed(1)},${yFor(d.revenue).toFixed(1)}`).join(" ");
    const areaPoints = `${xFor(0).toFixed(1)},${(padT + plotH).toFixed(1)} ${points} ${xFor(data.length - 1).toFixed(1)},${(padT + plotH).toFixed(1)}`;

    const gridLines = [0, 0.25, 0.5, 0.75, 1]
      .map((f) => {
        const val = maxVal * f;
        const y = yFor(val);
        return `
          <line x1="${padL}" y1="${y}" x2="${width - padR}" y2="${y}" stroke="#E6E0D6" stroke-dasharray="3 3" />
          <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#7C756C">$${Math.round(val)}</text>
        `;
      })
      .join("");

    const labels = data
      .map((d, i) => {
        const show = data.length <= 7 || i === 0 || i === data.length - 1 || i % Math.ceil(data.length / 5) === 0;
        if (!show) return "";
        const label = d.date.slice(5);
        return `<text x="${xFor(i)}" y="${height - 10}" text-anchor="middle" font-size="10.5" fill="#7C756C">${UI.esc(label)}</text>`;
      })
      .join("");

    const dots = data
      .map(
        (d, i) => `
          <circle cx="${xFor(i)}" cy="${yFor(d.revenue)}" r="4.5" fill="#FFFFFF" stroke="#9C6442" stroke-width="2.5">
            <title>${UI.esc(d.date)}: ${UI.money(d.revenue)}</title>
          </circle>
        `
      )
      .join("");

    return `
      <svg viewBox="0 0 ${width} ${height}" style="width:100%;height:auto;display:block;" role="img" aria-label="Revenue timeline chart">
        <defs>
          <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#9C6442" stop-opacity="0.28"/>
            <stop offset="100%" stop-color="#9C6442" stop-opacity="0.02"/>
          </linearGradient>
        </defs>
        ${gridLines}
        <polygon points="${areaPoints}" fill="url(#revGrad)" />
        <polyline points="${points}" fill="none" stroke="#9C6442" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />
        ${dots}
        ${labels}
      </svg>
    `;
  },

  categoryBars(data) {
    if (!data || !data.length) {
      return `<p style="color:var(--muted);font-size:0.88rem;padding:24px 0;">No category sales yet.</p>`;
    }
    const maxVal = Math.max(...data.map((d) => d.revenue), 1);
    const colors = ["#161513", "#9C6442", "#5E7082", "#7D917B", "#B58D63", "#6B4E3D"];
    return `
      <div style="display:flex;flex-direction:column;gap:14px;padding-top:6px;">
        ${data
          .map((d, idx) => {
            const pct = Math.max(4, Math.round((d.revenue / maxVal) * 100));
            return `
              <div>
                <div style="display:flex;justify-content:space-between;font-size:0.84rem;margin-bottom:5px;">
                  <span style="font-weight:600;">${UI.esc(d.category)}</span>
                  <span style="color:var(--muted);">${UI.money(d.revenue)} · ${d.units} unit${d.units === 1 ? "" : "s"}</span>
                </div>
                <div style="height:10px;background:var(--surface-alt);border-radius:999px;overflow:hidden;">
                  <div style="height:100%;width:${pct}%;background:${colors[idx % colors.length]};border-radius:999px;transition:width 0.4s ease;"></div>
                </div>
              </div>
            `;
          })
          .join("")}
      </div>
    `;
  },

  statusBreakdown(statusCounts) {
    const order = ["Pending", "Confirmed", "Shipped", "Delivered", "Cancelled"];
    const total = Math.max(1, order.reduce((sum, s) => sum + Number(statusCounts[s] || 0), 0));
    const palette = {
      Pending: "#C78A2E",
      Confirmed: "#265178",
      Shipped: "#9C6442",
      Delivered: "#256448",
      Cancelled: "#A6262C",
    };
    return `
      <div style="display:flex;height:14px;border-radius:999px;overflow:hidden;background:var(--surface-alt);margin:14px 0 18px;">
        ${order
          .map((s) => {
            const count = Number(statusCounts[s] || 0);
            if (!count) return "";
            const pct = (count / total) * 100;
            return `<div style="width:${pct}%;background:${palette[s]};" title="${s}: ${count}"></div>`;
          })
          .join("")}
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px;">
        ${order
          .map(
            (s) => `
            <div style="display:flex;align-items:center;gap:8px;font-size:0.84rem;">
              <span style="width:10px;height:10px;border-radius:50%;background:${palette[s]};display:inline-block;"></span>
              <span style="color:var(--ink-soft);">${s}</span>
              <strong style="margin-left:auto;">${Number(statusCounts[s] || 0)}</strong>
            </div>
          `
          )
          .join("")}
      </div>
    `;
  },
};
