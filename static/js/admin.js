/* ==========================================================================
   Admin Dashboard Module — Atelier Véra
   ========================================================================== */

window.AdminPanel = {
  tab: "overview",
  products: [],
  orders: [],
  customers: [],
  reports: null,
  gallery: [],
  orderStatusFilter: "all",
  orderSearch: "",

  async render(container) {
    const user = App.state.user;
    if (!user || user.role !== "admin") {
      container.innerHTML = `
        <div class="container" style="padding:72px 24px;">
          <div class="empty-state" style="max-width:520px;margin:0 auto;">
            <h3>Admin Access Required</h3>
            <p>Please sign in with an administrator account to manage inventory, orders, and sales reports.</p>
            <button class="btn btn-primary" onclick="App.openAuthModal('login')">Sign In as Admin</button>
          </div>
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div class="admin-shell">
        <aside class="admin-sidebar">
          <div class="admin-brand-tag">Atelier Admin Console</div>
          <button class="admin-nav-btn ${this.tab === "overview" ? "active" : ""}" data-admin-tab="overview">
            <span>📊</span> Overview & Reports
          </button>
          <button class="admin-nav-btn ${this.tab === "products" ? "active" : ""}" data-admin-tab="products">
            <span>🧥</span> Products & Stock
          </button>
          <button class="admin-nav-btn ${this.tab === "orders" ? "active" : ""}" data-admin-tab="orders">
            <span>📦</span> Orders & Tracking
          </button>
          <button class="admin-nav-btn ${this.tab === "customers" ? "active" : ""}" data-admin-tab="customers">
            <span>👥</span> Customers
          </button>
          <div style="margin-top:auto;padding-top:16px;border-top:1px solid rgba(255,255,255,0.1);">
            <button class="admin-nav-btn" onclick="App.navigate('home')">
              <span>←</span> Back to Storefront
            </button>
          </div>
        </aside>
        <section class="admin-main" id="admin-content">
          <p style="color:var(--muted);">Loading dashboard data…</p>
        </section>
      </div>
    `;

    container.querySelectorAll("[data-admin-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.tab = btn.dataset.adminTab;
        this.render(container);
      });
    });

    await this.loadTabContent();
  },

  async loadTabContent() {
    const target = document.getElementById("admin-content");
    if (!target) return;
    try {
      if (this.tab === "overview") {
        this.reports = await API.get("/api/admin/reports");
        this.renderOverview(target);
      } else if (this.tab === "products") {
        const [prodData, galData] = await Promise.all([
          API.get("/api/admin/products"),
          API.get("/api/admin/gallery-images"),
        ]);
        this.products = prodData.products || [];
        this.gallery = galData.images || [];
        this.renderProducts(target);
      } else if (this.tab === "orders") {
        const qs = new URLSearchParams();
        if (this.orderStatusFilter !== "all") qs.set("status", this.orderStatusFilter);
        if (this.orderSearch) qs.set("search", this.orderSearch);
        const data = await API.get(`/api/admin/orders?${qs.toString()}`);
        this.orders = data.orders || [];
        this.renderOrders(target);
      } else if (this.tab === "customers") {
        const data = await API.get("/api/admin/customers");
        this.customers = data.customers || [];
        this.renderCustomers(target);
      }
    } catch (err) {
      target.innerHTML = `<div class="empty-state"><h3>Could not load data</h3><p>${UI.esc(err.message)}</p></div>`;
    }
  },

  renderOverview(target) {
    const r = this.reports;
    const k = r.kpis;
    target.innerHTML = `
      <div class="admin-topbar">
        <div>
          <span class="eyebrow">Sales Analytics</span>
          <h2>Overview & Reports</h2>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <a class="btn btn-soft btn-sm" href="/api/admin/reports/export" download>Export CSV Report</a>
          <button class="btn btn-primary btn-sm" onclick="AdminPanel.switchTab('products', true)">+ Add Product</button>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Total Revenue</div>
          <div class="kpi-value">${UI.money(k.total_revenue)}</div>
          <div class="kpi-sub">Avg. order ${UI.money(k.avg_order_value)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Total Orders</div>
          <div class="kpi-value">${k.total_orders}</div>
          <div class="kpi-sub">${k.delivered_orders} delivered</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Active Customers</div>
          <div class="kpi-value">${k.customer_count}</div>
          <div class="kpi-sub">${k.product_count} catalog products</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Low Stock Alerts</div>
          <div class="kpi-value" style="color:${k.low_stock_count ? "var(--warning)" : "var(--success)"};">${k.low_stock_count}</div>
          <div class="kpi-sub">Items with ≤ 15 units</div>
        </div>
      </div>

      <div class="charts-grid">
        <div class="panel">
          <h3>Revenue Over Time</h3>
          ${Charts.revenueTimeline(r.revenue_timeline)}
        </div>
        <div class="panel">
          <h3>Revenue by Category</h3>
          ${Charts.categoryBars(r.revenue_by_category)}
        </div>
      </div>

      <div class="charts-grid">
        <div class="panel">
          <h3>Order Status Breakdown</h3>
          ${Charts.statusBreakdown(r.status_counts)}
          <div style="display:flex;justify-content:space-between;gap:12px;margin-top:20px;padding-top:16px;border-top:1px solid var(--border);font-size:0.86rem;">
            <div><span style="color:var(--muted);">Online Payment:</span> <strong>${UI.money(r.payment_breakdown["Online Payment"] || 0)}</strong></div>
            <div><span style="color:var(--muted);">Cash on Delivery:</span> <strong>${UI.money(r.payment_breakdown["Cash on Delivery"] || 0)}</strong></div>
          </div>
        </div>
        <div class="panel">
          <h3>Low Stock Watchlist</h3>
          ${
            r.low_stock_products.length
              ? r.low_stock_products
                  .map(
                    (p) => `
                  <div style="display:flex;align-items:center;gap:12px;padding:8px 0;border-bottom:1px solid var(--border);">
                    <img src="${UI.esc(p.image_url)}" alt="" style="width:38px;height:50px;object-fit:cover;border-radius:6px;" />
                    <div style="flex:1;min-width:0;">
                      <div style="font-weight:600;font-size:0.86rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${UI.esc(p.name)}</div>
                      <div style="font-size:0.76rem;color:var(--muted);">${UI.esc(p.category)} · ${UI.esc(p.sku)}</div>
                    </div>
                    <span class="badge ${p.stock <= 5 ? "badge-danger" : "badge-warning"}">${p.stock} left</span>
                  </div>
                `
                  )
                  .join("")
              : `<p style="color:var(--muted);font-size:0.88rem;">All products are well stocked.</p>`
          }
        </div>
      </div>

      <div class="charts-grid">
        <div class="panel">
          <h3>Top Selling Garments</h3>
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Product</th><th>Units</th><th>Revenue</th></tr></thead>
              <tbody>
                ${r.top_products
                  .map(
                    (p) => `
                    <tr>
                      <td>
                        <div class="table-prod-cell">
                          <img src="${UI.esc(p.product_image)}" alt="" />
                          <div><strong>${UI.esc(p.product_name)}</strong><div style="font-size:0.76rem;color:var(--muted);">${UI.esc(p.category)}</div></div>
                        </div>
                      </td>
                      <td>${p.units_sold}</td>
                      <td><strong>${UI.money(p.revenue)}</strong></td>
                    </tr>
                  `
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
        <div class="panel">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
            <h3 style="margin:0;">Recent Orders</h3>
            <button class="btn btn-soft btn-xs" onclick="AdminPanel.switchTab('orders')">View All</button>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Order</th><th>Customer</th><th>Total</th><th>Status</th></tr></thead>
              <tbody>
                ${r.recent_orders
                  .map(
                    (o) => `
                    <tr>
                      <td><strong>${UI.esc(o.order_number)}</strong></td>
                      <td>${UI.esc(o.customer_name)}</td>
                      <td>${UI.money(o.total)}</td>
                      <td>${UI.statusBadge(o.status)}</td>
                    </tr>
                  `
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  },

  switchTab(tab, openNewModal = false) {
    this.tab = tab;
    this.render(document.getElementById("app-main")).then(() => {
      if (openNewModal && tab === "products") {
        this.openProductModal(null);
      }
    });
  },

  renderProducts(target) {
    target.innerHTML = `
      <div class="admin-topbar">
        <div>
          <span class="eyebrow">Catalog Manager</span>
          <h2>Products & Stock</h2>
        </div>
        <button class="btn btn-primary btn-sm" id="admin-add-product-btn">+ Add Clothing Item</button>
      </div>

      <div class="panel">
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Category</th>
                <th>Price</th>
                <th>Sizes</th>
                <th>Colors</th>
                <th>Stock</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${this.products
                .map((p) => {
                  const stockCls = p.stock <= 0 ? "badge-danger" : p.stock <= 10 ? "badge-warning" : "badge-success";
                  return `
                    <tr>
                      <td>
                        <div class="table-prod-cell">
                          <img src="${UI.esc(p.image_url)}" alt="${UI.esc(p.name)}" />
                          <div>
                            <strong>${UI.esc(p.name)}</strong>
                            <div style="font-size:0.75rem;color:var(--muted);">${UI.esc(p.sku)} ${p.collection_tags.map((t) => `· ${UI.esc(t)}`).join(" ")}</div>
                          </div>
                        </div>
                      </td>
                      <td>${UI.esc(p.category)}</td>
                      <td>
                        <strong>${UI.money(p.price)}</strong>
                        ${p.compare_at_price ? `<div style="font-size:0.74rem;color:var(--muted);text-decoration:line-through;">${UI.money(p.compare_at_price)}</div>` : ""}
                      </td>
                      <td style="font-size:0.8rem;">${UI.esc(p.sizes.join(", "))}</td>
                      <td>
                        <div style="display:flex;gap:4px;flex-wrap:wrap;">
                          ${p.colors.map((c) => `<span title="${UI.esc(c.name)}" style="width:15px;height:15px;border-radius:50%;background:${UI.esc(c.hex)};border:1px solid rgba(0,0,0,0.2);display:inline-block;"></span>`).join("")}
                        </div>
                      </td>
                      <td><span class="badge ${stockCls}">${p.stock} units</span></td>
                      <td>
                        <div style="display:flex;gap:6px;">
                          <button class="btn btn-soft btn-xs" data-edit-prod="${p.id}">Edit</button>
                          <button class="btn btn-danger btn-xs" data-del-prod="${p.id}">Delete</button>
                        </div>
                      </td>
                    </tr>
                  `;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById("admin-add-product-btn").addEventListener("click", () => this.openProductModal(null));
    target.querySelectorAll("[data-edit-prod]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const prod = this.products.find((p) => p.id === Number(btn.dataset.editProd));
        if (prod) this.openProductModal(prod);
      });
    });
    target.querySelectorAll("[data-del-prod]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const prod = this.products.find((p) => p.id === Number(btn.dataset.delProd));
        if (!prod) return;
        if (!confirm(`Delete "${prod.name}" permanently?`)) return;
        try {
          await API.del(`/api/admin/products/${prod.id}`);
          UI.toast("Product deleted.", "success");
          App.refreshProductsCache();
          this.loadTabContent();
        } catch (err) {
          UI.toast(err.message, "error");
        }
      });
    });
  },

  openProductModal(product) {
    const isEdit = !!product;
    const allSizes = ["XS", "S", "M", "L", "XL", "XXL"];
    const allCats = ["Men's Wear", "Women's Wear", "Kids' Wear", "Traditional Wear", "Casual Wear", "Formal Wear"];
    const allTags = ["Trending", "New Arrival", "Popular"];

    const selSizes = new Set(isEdit ? product.sizes : ["S", "M", "L", "XL"]);
    const selTags = new Set(isEdit ? product.collection_tags : ["New Arrival"]);
    const colors = isEdit && product.colors.length ? [...product.colors] : [{ name: "Ivory", hex: "#EDE6DC" }, { name: "Charcoal", hex: "#2A2A2A" }];
    let currentImage = isEdit ? product.image_url : (this.gallery[0] || "/static/images/women-dress.jpg");

    const renderColorsEditor = () => `
      <div id="prod-colors-list">
        ${colors
          .map(
            (c, i) => `
          <div class="color-editor-row" data-color-idx="${i}">
            <input type="color" class="color-hex-input" value="${UI.esc(c.hex)}" />
            <input type="text" class="form-control color-name-input" value="${UI.esc(c.name)}" placeholder="Color name" style="padding:8px 10px;" />
            <button type="button" class="btn btn-danger btn-xs" data-remove-color="${i}">Remove</button>
          </div>
        `
          )
          .join("")}
      </div>
      <button type="button" class="btn btn-soft btn-xs" id="add-color-btn">+ Add Color</button>
    `;

    UI.openModal(
      `
      <div class="modal-head">
        <h3>${isEdit ? "Edit Product" : "Add New Clothing Item"}</h3>
        <button class="icon-btn" data-close-modal aria-label="Close">✕</button>
      </div>
      <form id="admin-product-form">
        <div class="form-row">
          <div class="form-group">
            <label>Product Name *</label>
            <input class="form-control" name="name" required value="${UI.esc(isEdit ? product.name : "")}" placeholder="e.g., Merino Wool Trench Coat" />
          </div>
          <div class="form-group">
            <label>Category *</label>
            <select class="form-control" name="category">
              ${allCats.map((c) => `<option value="${UI.esc(c)}" ${isEdit && product.category === c ? "selected" : ""}>${UI.esc(c)}</option>`).join("")}
            </select>
          </div>
        </div>

        <div class="form-row-3">
          <div class="form-group">
            <label>Price ($) *</label>
            <input class="form-control" type="number" step="0.01" min="0.01" name="price" required value="${isEdit ? product.price : ""}" placeholder="129.00" />
          </div>
          <div class="form-group">
            <label>Compare-At Price ($)</label>
            <input class="form-control" type="number" step="0.01" min="0" name="compare_at_price" value="${isEdit && product.compare_at_price ? product.compare_at_price : ""}" placeholder="Optional" />
          </div>
          <div class="form-group">
            <label>Total Stock *</label>
            <input class="form-control" type="number" min="0" name="stock" required value="${isEdit ? product.stock : 25}" />
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label>SKU (optional)</label>
            <input class="form-control" name="sku" value="${UI.esc(isEdit ? product.sku : "")}" placeholder="Auto-generated if empty" />
          </div>
          <div class="form-group">
            <label>Fabric & Care</label>
            <input class="form-control" name="fabric_care" value="${UI.esc(isEdit ? product.fabric_care : "")}" placeholder="e.g., 100% Organic Cotton • Cold wash" />
          </div>
        </div>

        <div class="form-group">
          <label>Description *</label>
          <textarea class="form-control" name="description" required placeholder="Describe silhouette, fit, fabric, and styling notes…">${UI.esc(isEdit ? product.description : "")}</textarea>
        </div>

        <div class="form-group">
          <label>Available Sizes</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;" id="prod-sizes-wrap">
            ${allSizes
              .map(
                (s) => `
              <button type="button" class="size-select-btn ${selSizes.has(s) ? "active" : ""}" data-toggle-size="${s}">${s}</button>
            `
              )
              .join("")}
          </div>
        </div>

        <div class="form-group">
          <label>Collection Tags</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;" id="prod-tags-wrap">
            ${allTags
              .map(
                (t) => `
              <button type="button" class="pill-tab ${selTags.has(t) ? "active" : ""}" data-toggle-tag="${UI.esc(t)}">${UI.esc(t)}</button>
            `
              )
              .join("")}
          </div>
        </div>

        <div class="form-group">
          <label>Colors</label>
          <div id="color-editor-container">${renderColorsEditor()}</div>
        </div>

        <div class="form-group">
          <label>Product Image (Upload or Choose from Studio Library)</label>
          <div class="form-row">
            <input class="form-control" name="image_url" id="prod-image-url" value="${UI.esc(currentImage)}" placeholder="/static/images/..." />
            <input class="form-control" type="file" id="prod-image-upload" accept="image/png,image/jpeg,image/webp" />
          </div>
          <div class="gallery-picker" id="prod-gallery-picker">
            ${this.gallery
              .map(
                (img) => `<img src="${UI.esc(img)}" class="gallery-thumb ${img === currentImage ? "active" : ""}" data-pick-img="${UI.esc(img)}" alt="" />`
              )
              .join("")}
          </div>
        </div>

        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:22px;">
          <button type="button" class="btn btn-soft" data-close-modal>Cancel</button>
          <button type="submit" class="btn btn-primary">${isEdit ? "Save Changes" : "Create Product"}</button>
        </div>
      </form>
      `,
      { large: true }
    );

    const dialog = document.getElementById("modal-dialog");
    dialog.querySelectorAll("[data-toggle-size]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const s = btn.dataset.toggleSize;
        if (selSizes.has(s)) selSizes.delete(s);
        else selSizes.add(s);
        btn.classList.toggle("active");
      });
    });

    dialog.querySelectorAll("[data-toggle-tag]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const t = btn.dataset.toggleTag;
        if (selTags.has(t)) selTags.delete(t);
        else selTags.add(t);
        btn.classList.toggle("active");
      });
    });

    const wireColorEvents = () => {
      dialog.querySelectorAll("[data-remove-color]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = Number(btn.dataset.removeColor);
          if (colors.length <= 1) return UI.toast("Keep at least one color option.", "info");
          colors.splice(idx, 1);
          document.getElementById("color-editor-container").innerHTML = renderColorsEditor();
          wireColorEvents();
        });
      });
      dialog.querySelectorAll(".color-editor-row").forEach((row) => {
        const idx = Number(row.dataset.colorIdx);
        row.querySelector(".color-hex-input").addEventListener("input", (e) => (colors[idx].hex = e.target.value));
        row.querySelector(".color-name-input").addEventListener("input", (e) => (colors[idx].name = e.target.value));
      });
      const addBtn = document.getElementById("add-color-btn");
      if (addBtn) {
        addBtn.addEventListener("click", () => {
          colors.push({ name: "Sand", hex: "#C8B8A2" });
          document.getElementById("color-editor-container").innerHTML = renderColorsEditor();
          wireColorEvents();
        });
      }
    };
    wireColorEvents();

    const imgUrlInput = document.getElementById("prod-image-url");
    dialog.querySelectorAll("[data-pick-img]").forEach((imgEl) => {
      imgEl.addEventListener("click", () => {
        currentImage = imgEl.dataset.pickImg;
        imgUrlInput.value = currentImage;
        dialog.querySelectorAll("[data-pick-img]").forEach((el) => el.classList.remove("active"));
        imgEl.classList.add("active");
      });
    });

    document.getElementById("prod-image-upload").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const fd = new FormData();
      fd.append("image", file);
      try {
        const res = await API.post("/api/admin/upload-image", fd);
        imgUrlInput.value = res.image_url;
        UI.toast("Image uploaded!", "success");
      } catch (err) {
        UI.toast(err.message, "error");
      }
    });

    document.getElementById("admin-product-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!selSizes.size) return UI.toast("Please select at least one size.", "error");
      const form = new FormData(e.target);
      const payload = {
        name: form.get("name"),
        category: form.get("category"),
        price: Number(form.get("price")),
        compare_at_price: form.get("compare_at_price") ? Number(form.get("compare_at_price")) : null,
        stock: Number(form.get("stock")),
        sku: form.get("sku"),
        fabric_care: form.get("fabric_care"),
        description: form.get("description"),
        sizes: allSizes.filter((s) => selSizes.has(s)),
        collection_tags: allTags.filter((t) => selTags.has(t)),
        colors: colors.filter((c) => (c.name || "").trim()),
        image_url: imgUrlInput.value.trim(),
      };
      try {
        if (isEdit) {
          await API.put(`/api/admin/products/${product.id}`, payload);
          UI.toast("Product updated successfully.", "success");
        } else {
          await API.post("/api/admin/products", payload);
          UI.toast("New clothing item added!", "success");
        }
        UI.closeModal();
        App.refreshProductsCache();
        this.loadTabContent();
      } catch (err) {
        UI.toast(err.message, "error");
      }
    });
  },

  renderOrders(target) {
    const statuses = ["all", "Pending", "Confirmed", "Shipped", "Delivered", "Cancelled"];
    target.innerHTML = `
      <div class="admin-topbar">
        <div>
          <span class="eyebrow">Fulfillment</span>
          <h2>Orders & Tracking</h2>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <input class="form-control" id="admin-order-search" value="${UI.esc(this.orderSearch)}" placeholder="Search order #, name, phone…" style="width:240px;padding:8px 12px;" />
        </div>
      </div>

      <div class="pill-tabs" style="margin-bottom:20px;">
        ${statuses
          .map(
            (s) => `<button class="pill-tab ${this.orderStatusFilter === s ? "active" : ""}" data-order-filter="${s}">${s === "all" ? "All Orders" : s}</button>`
          )
          .join("")}
      </div>

      <div class="panel">
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Order #</th>
                <th>Customer</th>
                <th>Items</th>
                <th>Payment</th>
                <th>Total</th>
                <th>Status</th>
                <th>Update</th>
              </tr>
            </thead>
            <tbody>
              ${
                this.orders.length
                  ? this.orders
                      .map(
                        (o) => `
                      <tr>
                        <td>
                          <strong>${UI.esc(o.order_number)}</strong>
                          <div style="font-size:0.74rem;color:var(--muted);">${UI.formatDate(o.created_at)}</div>
                        </td>
                        <td>
                          <strong>${UI.esc(o.customer_name)}</strong>
                          <div style="font-size:0.75rem;color:var(--muted);">${UI.esc(o.customer_phone)}</div>
                        </td>
                        <td>${o.items.reduce((s, i) => s + i.quantity, 0)} item(s)</td>
                        <td>
                          <div style="font-size:0.82rem;">${UI.esc(o.payment_method)}</div>
                          ${UI.statusBadge(o.payment_status)}
                        </td>
                        <td><strong>${UI.money(o.total)}</strong></td>
                        <td>${UI.statusBadge(o.status)}</td>
                        <td>
                          <button class="btn btn-soft btn-xs" data-manage-order="${o.id}">Manage</button>
                        </td>
                      </tr>
                    `
                      )
                      .join("")
                  : `<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:32px;">No orders match this filter.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    target.querySelectorAll("[data-order-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.orderStatusFilter = btn.dataset.orderFilter;
        this.loadTabContent();
      });
    });

    const searchInput = document.getElementById("admin-order-search");
    let debounce;
    searchInput.addEventListener("input", () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        this.orderSearch = searchInput.value.trim();
        this.loadTabContent();
      }, 280);
    });

    target.querySelectorAll("[data-manage-order]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const order = this.orders.find((o) => o.id === Number(btn.dataset.manageOrder));
        if (order) this.openOrderModal(order);
      });
    });
  },

  openOrderModal(order) {
    const addr = order.shipping_address || {};
    const statuses = ["Pending", "Confirmed", "Shipped", "Delivered", "Cancelled"];
    UI.openModal(
      `
      <div class="modal-head">
        <h3>Order ${UI.esc(order.order_number)}</h3>
        <button class="icon-btn" data-close-modal aria-label="Close">✕</button>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;flex-wrap:wrap;gap:8px;">
        <div>${UI.statusBadge(order.status)} ${UI.statusBadge(order.payment_status)}</div>
        <span style="font-size:0.82rem;color:var(--muted);">Placed ${UI.formatDateTime(order.created_at)}</span>
      </div>

      <div style="background:var(--bg);border:1px solid var(--border);border-radius:10px;padding:14px;margin-bottom:16px;font-size:0.86rem;">
        <strong>${UI.esc(order.customer_name)}</strong> · ${UI.esc(order.customer_phone)} ${order.customer_email ? `· ${UI.esc(order.customer_email)}` : ""}
        <div style="color:var(--muted);margin-top:4px;">
          ${UI.esc([addr.line1, addr.line2, addr.city, addr.state, addr.postal_code, addr.country].filter(Boolean).join(", "))}
        </div>
        <div style="margin-top:6px;">Payment: <strong>${UI.esc(order.payment_method)}</strong> ${order.payment_reference ? `(${UI.esc(order.payment_reference)})` : ""}</div>
      </div>

      <div class="order-items-mini">
        ${order.items
          .map(
            (i) => `
          <div class="order-item-mini" style="border-bottom:1px solid var(--border);padding-bottom:10px;">
            <img src="${UI.esc(i.product_image)}" alt="" />
            <div style="flex:1;">
              <strong>${UI.esc(i.product_name)}</strong>
              <div style="font-size:0.78rem;color:var(--muted);">Size ${UI.esc(i.size)} · ${UI.esc(i.color)} · Qty ${i.quantity}</div>
              ${i.custom_note ? `<div style="font-size:0.76rem;color:var(--accent);">Note: ${UI.esc(i.custom_note)}</div>` : ""}
            </div>
            <strong>${UI.money(i.line_total)}</strong>
          </div>
        `
          )
          .join("")}
      </div>

      <div style="text-align:right;font-size:0.9rem;margin-bottom:18px;">
        Subtotal ${UI.money(order.subtotal)} · Discount -${UI.money(order.discount)} · Shipping ${UI.money(order.shipping_fee)} · <strong>Total ${UI.money(order.total)}</strong>
      </div>

      <form id="admin-status-form" style="background:var(--surface-alt);padding:16px;border-radius:10px;">
        <div class="form-row">
          <div class="form-group" style="margin-bottom:10px;">
            <label>Update Order Status</label>
            <select class="form-control" name="status">
              ${statuses.map((s) => `<option value="${s}" ${order.status === s ? "selected" : ""}>${s}</option>`).join("")}
            </select>
          </div>
          <div class="form-group" style="margin-bottom:10px;">
            <label>Tracking Note</label>
            <input class="form-control" name="note" placeholder="e.g., Dispatched via DHL Express" />
          </div>
        </div>
        <button type="submit" class="btn btn-primary btn-sm">Update Status</button>
      </form>

      <div class="timeline-list">
        ${order.status_history
          .map(
            (h) => `
          <div class="timeline-item">
            <strong>${UI.esc(h.status)}</strong> — ${UI.esc(h.note)}
            <div class="tl-time">${UI.formatDateTime(h.created_at)}</div>
          </div>
        `
          )
          .join("")}
      </div>
      `,
      { large: true }
    );

    document.getElementById("admin-status-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await API.put(`/api/admin/orders/${order.id}/status`, {
          status: fd.get("status"),
          note: fd.get("note"),
        });
        UI.toast(`Order updated to ${fd.get("status")}.`, "success");
        UI.closeModal();
        this.loadTabContent();
      } catch (err) {
        UI.toast(err.message, "error");
      }
    });
  },

  renderCustomers(target) {
    target.innerHTML = `
      <div class="admin-topbar">
        <div>
          <span class="eyebrow">Directory</span>
          <h2>Customers</h2>
        </div>
      </div>

      <div class="panel">
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Customer</th>
                <th>Phone</th>
                <th>Saved Addresses</th>
                <th>Orders</th>
                <th>Total Spent</th>
                <th>Joined</th>
              </tr>
            </thead>
            <tbody>
              ${
                this.customers.length
                  ? this.customers
                      .map(
                        (c) => `
                      <tr>
                        <td>
                          <strong>${UI.esc(c.name)}</strong>
                          <div style="font-size:0.76rem;color:var(--muted);">${UI.esc(c.email)}</div>
                        </td>
                        <td>${UI.esc(c.phone || "—")}</td>
                        <td>${c.address_count}</td>
                        <td>${c.order_count}</td>
                        <td><strong>${UI.money(c.total_spent)}</strong></td>
                        <td style="font-size:0.82rem;color:var(--muted);">${UI.formatDate(c.created_at)}</td>
                      </tr>
                    `
                      )
                      .join("")
                  : `<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:32px;">No registered customers yet.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  },
};
