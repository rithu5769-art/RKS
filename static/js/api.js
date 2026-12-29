/* ==========================================================================
   API Client & Shared UI Helpers — Atelier Véra
   ========================================================================== */

window.API = {
  async request(path, options = {}) {
    const opts = {
      credentials: "same-origin",
      headers: {},
      ...options,
    };
    if (opts.body && !(opts.body instanceof FormData) && typeof opts.body !== "string") {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(path, opts);
    const contentType = res.headers.get("content-type") || "";
    const data = contentType.includes("application/json") ? await res.json() : await res.text();
    if (!res.ok) {
      const msg = (data && data.error) ? data.error : `Request failed (${res.status})`;
      const err = new Error(msg);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  },
  get(path) {
    return this.request(path, { method: "GET" });
  },
  post(path, body) {
    return this.request(path, { method: "POST", body });
  },
  put(path, body) {
    return this.request(path, { method: "PUT", body });
  },
  del(path) {
    return this.request(path, { method: "DELETE" });
  },
};

window.UI = {
  esc(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  },

  money(val) {
    const num = Number(val || 0);
    return "$" + num.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  },

  formatDate(iso) {
    if (!iso) return "—";
    try {
      const d = new Date(iso);
      return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    } catch {
      return String(iso).slice(0, 10);
    }
  },

  formatDateTime(iso) {
    if (!iso) return "—";
    try {
      const d = new Date(iso);
      return d.toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
    } catch {
      return String(iso).slice(0, 16);
    }
  },

  statusBadge(status) {
    const map = {
      Pending: "badge-warning",
      Confirmed: "badge-info",
      Shipped: "badge-accent",
      Delivered: "badge-success",
      Cancelled: "badge-danger",
      Paid: "badge-success",
    };
    return `<span class="badge ${map[status] || "badge-neutral"}">${this.esc(status)}</span>`;
  },

  stockInfo(stock) {
    const s = Number(stock || 0);
    if (s <= 0) return { cls: "out", text: "Out of stock" };
    if (s <= 10) return { cls: "low", text: `Low stock (${s} left)` };
    return { cls: "in", text: `${s} in stock` };
  },

  toast(message, type = "info") {
    const container = document.getElementById("toast-container");
    if (!container) return;
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transform = "translateY(8px)";
      el.style.transition = "0.25s ease";
      setTimeout(() => el.remove(), 260);
    }, 3400);
  },

  openModal(html, { large = false, onClose = null } = {}) {
    const backdrop = document.getElementById("modal-backdrop");
    const dialog = document.getElementById("modal-dialog");
    dialog.className = large ? "modal-dialog modal-lg" : "modal-dialog";
    dialog.innerHTML = html;
    backdrop.classList.remove("hidden");
    document.body.style.overflow = "hidden";
    backdrop._onClose = onClose;
    backdrop.onclick = (e) => {
      if (e.target === backdrop) this.closeModal();
    };
    dialog.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => this.closeModal());
    });
  },

  closeModal() {
    const backdrop = document.getElementById("modal-backdrop");
    backdrop.classList.add("hidden");
    document.body.style.overflow = "";
    if (typeof backdrop._onClose === "function") {
      backdrop._onClose();
      backdrop._onClose = null;
    }
  },
};
