/* ==========================================================================
   Atelier Véra — Customer Storefront SPA Controller
   ========================================================================== */

const GUEST_CART_KEY = "atelier_vera_guest_cart";

const CATEGORY_CARDS = [
  { name: "Men's Wear", subtitle: "Tailored & Sharp", image: "/static/images/men-blazer.jpg" },
  { name: "Women's Wear", subtitle: "Fluid Elegance", image: "/static/images/women-dress.jpg" },
  { name: "Kids' Wear", subtitle: "Soft Organics", image: "/static/images/kids-linen.jpg" },
  { name: "Traditional Wear", subtitle: "Heirloom Silks", image: "/static/images/trad-kurta.jpg" },
  { name: "Casual Wear", subtitle: "Everyday Luxe", image: "/static/images/casual-knit.jpg" },
  { name: "Formal Wear", subtitle: "Executive Polish", image: "/static/images/formal-pantsuit.jpg" },
];

const HERO_SLIDES = [
  {
    eyebrow: "Autumn / Winter Editorial · 2026",
    title: "Timeless Form.<br>Effortless Presence.",
    desc: "Discover architectural outerwear, liquid satins, and everyday essentials crafted with heirloom precision for every wardrobe.",
    image: "/static/images/hero-editorial.jpg",
    ctaPrimary: { label: "Explore Collection", action: "shop" },
    ctaSecondary: { label: "New Arrivals", collection: "New Arrival" },
  },
  {
    eyebrow: "Heritage Capsule",
    title: "Woven Light.<br>Modern Tradition.",
    desc: "Handloom Banarasi silks, antique zari borders, and contemporary festive silhouettes made for memorable celebrations.",
    image: "/static/images/hero-traditional.jpg",
    ctaPrimary: { label: "Shop Traditional", category: "Traditional Wear" },
    ctaSecondary: { label: "Trending Now", collection: "Trending" },
  },
];

window.App = {
  state: {
    user: null,
    addresses: [],
    products: [],
    cart: { items: [], subtotal: 0, discount: 0, shipping_fee: 0, total: 0, item_count: 0, promo_code: "" },
    promoCode: "",
    view: "home",
    filters: {
      category: "all",
      collection: "",
      search: "",
      size: "",
      color: "",
      max_price: "",
      in_stock: false,
      sort: "featured",
    },
    homeTab: "Trending",
    activeProduct: null,
    lastOrder: null,
    accountTab: "profile",
    heroIndex: 0,
    heroTimer: null,
    freeShippingThreshold: 100,
    standardShippingFee: 12,
  },

  async init() {
    this.bindGlobalEvents();
    await this.loadInitialData();
    this.updateHeaderUI();
    this.navigateFromHash();
    window.addEventListener("hashchange", () => this.navigateFromHash());
    window.addEventListener("scroll", () => {
      document.getElementById("site-header").classList.toggle("scrolled", window.scrollY > 12);
    });
  },

  async loadInitialData() {
    try {
      const [meRes, prodRes] = await Promise.all([
        API.get("/api/auth/me"),
        API.get("/api/products"),
      ]);
      this.state.user = meRes.user || null;
      this.state.addresses = meRes.addresses || [];
      this.state.products = prodRes.products || [];
      await this.loadCart();
    } catch (err) {
      console.error("Initialization failed:", err);
      UI.toast("Could not connect to store server.", "error");
    }
  },

  async refreshProductsCache() {
    try {
      const data = await API.get("/api/products");
      this.state.products = data.products || [];
    } catch {}
  },

  // ------------------------------------------------------------------
  // Cart Helpers (Server for logged-in, localStorage for guests)
  // ------------------------------------------------------------------
  getGuestCart() {
    try {
      return JSON.parse(localStorage.getItem(GUEST_CART_KEY) || "[]");
    } catch {
      return [];
    }
  },

  saveGuestCart(items) {
    localStorage.setItem(GUEST_CART_KEY, JSON.stringify(items));
  },

  computeGuestCartPayload() {
    const raw = this.getGuestCart();
    const items = [];
    let subtotal = 0;
    for (const entry of raw) {
      const prod = this.state.products.find((p) => p.id === Number(entry.product_id));
      if (!prod) continue;
      const lineTotal = Number(prod.price) * Number(entry.quantity);
      subtotal += lineTotal;
      items.push({
        id: `g-${entry.product_id}-${entry.size}-${entry.color}-${entry.custom_note || ""}`,
        product_id: prod.id,
        name: prod.name,
        category: prod.category,
        price: Number(prod.price),
        image_url: prod.image_url,
        size: entry.size,
        color: entry.color,
        quantity: Number(entry.quantity),
        custom_note: entry.custom_note || "",
        available_stock: this.getVariantStock(prod, entry.size, entry.color),
        line_total: lineTotal,
        in_stock: prod.stock >= entry.quantity,
      });
    }
    const rateMap = { VERA10: 0.1, ATELIER15: 0.15, WELCOME5: 0.05 };
    const code = (this.state.promoCode || "").toUpperCase();
    const rate = rateMap[code] || 0;
    const discount = Math.round(subtotal * rate * 100) / 100;
    const afterDiscount = Math.max(0, subtotal - discount);
    const shippingFee = afterDiscount === 0 || afterDiscount >= this.state.freeShippingThreshold ? 0 : this.state.standardShippingFee;
    return {
      items,
      subtotal: Math.round(subtotal * 100) / 100,
      promo_code: rate > 0 ? code : "",
      discount,
      shipping_fee: shippingFee,
      total: Math.round((afterDiscount + shippingFee) * 100) / 100,
      item_count: items.reduce((s, i) => s + i.quantity, 0),
    };
  },

  getVariantStock(product, size, color) {
    if (!product) return 0;
    const key = `${size}|${color}`;
    if (product.variant_stock && Object.prototype.hasOwnProperty.call(product.variant_stock, key)) {
      return Number(product.variant_stock[key]);
    }
    return Number(product.stock || 0);
  },

  async loadCart() {
    if (this.state.user) {
      const qs = this.state.promoCode ? `?promo_code=${encodeURIComponent(this.state.promoCode)}` : "";
      this.state.cart = await API.get(`/api/cart${qs}`);
    } else {
      this.state.cart = this.computeGuestCartPayload();
    }
    this.updateCartBadge();
    this.renderCartDrawerContent();
  },

  async addToCart({ product_id, size, color, quantity = 1, custom_note = "" }, openDrawer = true) {
    const prod = this.state.products.find((p) => p.id === Number(product_id));
    if (!prod) return;
    size = size || prod.sizes[0] || "M";
    color = color || (prod.colors[0] ? prod.colors[0].name : "Default");
    const avail = this.getVariantStock(prod, size, color);
    if (avail <= 0 || prod.stock <= 0) {
      return UI.toast("This variant is currently out of stock.", "error");
    }

    if (this.state.user) {
      try {
        const res = await API.post("/api/cart/items", { product_id, size, color, quantity, custom_note });
        this.state.cart = res;
        this.updateCartBadge();
        this.renderCartDrawerContent();
        UI.toast(res.message || `Added ${prod.name} to bag.`, "success");
        if (openDrawer) this.openCartDrawer();
      } catch (err) {
        UI.toast(err.message, "error");
      }
    } else {
      const raw = this.getGuestCart();
      const idx = raw.findIndex(
        (i) => i.product_id === Number(product_id) && i.size === size && i.color === color && (i.custom_note || "") === custom_note
      );
      const nextQty = idx >= 0 ? raw[idx].quantity + quantity : quantity;
      if (nextQty > avail) {
        return UI.toast(`Only ${avail} unit(s) available for ${size} / ${color}.`, "error");
      }
      if (idx >= 0) raw[idx].quantity = nextQty;
      else raw.push({ product_id: Number(product_id), size, color, quantity: nextQty, custom_note });
      this.saveGuestCart(raw);
      await this.loadCart();
      UI.toast(`Added ${prod.name} to bag.`, "success");
      if (openDrawer) this.openCartDrawer();
    }
  },

  async updateCartQty(itemId, newQty) {
    if (this.state.user) {
      try {
        const res = await API.put(`/api/cart/items/${itemId}`, {
          quantity: newQty,
          promo_code: this.state.promoCode,
        });
        this.state.cart = res;
        this.updateCartBadge();
        this.renderCartDrawerContent();
        if (this.state.view === "cart") this.renderCartPage(document.getElementById("app-main"));
      } catch (err) {
        UI.toast(err.message, "error");
      }
    } else {
      const raw = this.getGuestCart();
      const idx = raw.findIndex((i) => `g-${i.product_id}-${i.size}-${i.color}-${i.custom_note || ""}` === itemId);
      if (idx < 0) return;
      if (newQty <= 0) raw.splice(idx, 1);
      else {
        const prod = this.state.products.find((p) => p.id === raw[idx].product_id);
        const avail = this.getVariantStock(prod, raw[idx].size, raw[idx].color);
        if (newQty > avail) return UI.toast(`Only ${avail} unit(s) available.`, "error");
        raw[idx].quantity = newQty;
      }
      this.saveGuestCart(raw);
      await this.loadCart();
      if (this.state.view === "cart") this.renderCartPage(document.getElementById("app-main"));
    }
  },

  async removeCartItem(itemId) {
    await this.updateCartQty(itemId, 0);
    UI.toast("Item removed from bag.", "info");
  },

  updateCartBadge() {
    const count = this.state.cart.item_count || 0;
    document.getElementById("cart-badge").textContent = count;
    const dc = document.getElementById("drawer-item-count");
    if (dc) dc.textContent = `(${count})`;
  },

  openCartDrawer() {
    this.renderCartDrawerContent();
    document.getElementById("cart-drawer").classList.remove("hidden");
    document.getElementById("cart-drawer-backdrop").classList.remove("hidden");
    document.body.style.overflow = "hidden";
  },

  closeCartDrawer() {
    document.getElementById("cart-drawer").classList.add("hidden");
    document.getElementById("cart-drawer-backdrop").classList.add("hidden");
    document.body.style.overflow = "";
  },

  renderCartDrawerContent() {
    const meter = document.getElementById("cart-shipping-meter");
    const body = document.getElementById("cart-drawer-body");
    const footer = document.getElementById("cart-drawer-footer");
    if (!body || !footer) return;

    const c = this.state.cart;
    const remain = Math.max(0, this.state.freeShippingThreshold - c.subtotal);
    const pct = Math.min(100, (c.subtotal / this.state.freeShippingThreshold) * 100);
    meter.innerHTML =
      remain === 0 && c.subtotal > 0
        ? `<span>🎉 You've unlocked <strong>complimentary express shipping</strong>!</span><div class="meter-bar"><div class="meter-fill" style="width:100%;"></div></div>`
        : `<span>Add <strong>${UI.money(remain)}</strong> more for free express shipping</span><div class="meter-bar"><div class="meter-fill" style="width:${pct}%;"></div></div>`;

    if (!c.items.length) {
      body.innerHTML = `
        <div style="text-align:center;margin:auto 0;padding:30px 10px;">
          <h4 style="font-family:var(--font-display);font-size:1.5rem;margin:0 0 6px;">Your bag is empty</h4>
          <p style="color:var(--muted);font-size:0.88rem;margin:0 0 18px;">Explore our curated seasonal collections.</p>
          <button class="btn btn-primary btn-sm" onclick="App.closeCartDrawer(); App.navigate('shop');">Start Shopping</button>
        </div>
      `;
      footer.innerHTML = "";
      return;
    }

    body.innerHTML = c.items
      .map(
        (item) => `
      <div class="cart-item-row">
        <img src="${UI.esc(item.image_url)}" alt="${UI.esc(item.name)}" />
        <div class="cart-item-info">
          <div class="cart-item-top">
            <span class="cart-item-name">${UI.esc(item.name)}</span>
            <strong>${UI.money(item.line_total)}</strong>
          </div>
          <span class="cart-item-variant">Size ${UI.esc(item.size)} · ${UI.esc(item.color)}</span>
          ${item.custom_note ? `<span style="font-size:0.74rem;color:var(--accent);">Note: ${UI.esc(item.custom_note)}</span>` : ""}
          <div class="cart-item-bottom">
            <div class="qty-mini">
              <button type="button" data-d-qty="${UI.esc(item.id)}" data-next="${item.quantity - 1}">−</button>
              <span>${item.quantity}</span>
              <button type="button" data-d-qty="${UI.esc(item.id)}" data-next="${item.quantity + 1}">+</button>
            </div>
            <button type="button" class="remove-link" data-d-rem="${UI.esc(item.id)}">Remove</button>
          </div>
        </div>
      </div>
    `
      )
      .join("");

    footer.innerHTML = `
      <div class="summary-row"><span>Subtotal</span><span>${UI.money(c.subtotal)}</span></div>
      ${c.discount > 0 ? `<div class="summary-row" style="color:var(--success);"><span>Discount (${UI.esc(c.promo_code)})</span><span>−${UI.money(c.discount)}</span></div>` : ""}
      <div class="summary-row"><span>Shipping</span><span>${c.shipping_fee === 0 ? "Free" : UI.money(c.shipping_fee)}</span></div>
      <div class="summary-row total"><span>Total</span><span>${UI.money(c.total)}</span></div>
      <div style="display:flex;flex-direction:column;gap:8px;margin-top:14px;">
        <button class="btn btn-primary btn-block" onclick="App.closeCartDrawer(); App.navigate('checkout');">Proceed to Checkout</button>
        <button class="btn btn-soft btn-block btn-sm" onclick="App.closeCartDrawer(); App.navigate('cart');">View Full Bag</button>
      </div>
    `;

    body.querySelectorAll("[data-d-qty]").forEach((btn) => {
      btn.addEventListener("click", () => this.updateCartQty(btn.dataset.dQty, Number(btn.dataset.next)));
    });
    body.querySelectorAll("[data-d-rem]").forEach((btn) => {
      btn.addEventListener("click", () => this.removeCartItem(btn.dataset.dRem));
    });
  },

  // ------------------------------------------------------------------
  // Navigation & Global Events
  // ------------------------------------------------------------------
  bindGlobalEvents() {
    document.querySelectorAll("[data-nav]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.preventDefault();
        this.closeMobileNav();
        this.navigate(el.dataset.nav);
      });
    });

    document.querySelectorAll("[data-category]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.preventDefault();
        this.closeMobileNav();
        this.openShopWith({ category: el.dataset.category, collection: "", search: "" });
      });
    });

    document.querySelectorAll("[data-collection]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.preventDefault();
        this.closeMobileNav();
        this.openShopWith({ category: "all", collection: el.dataset.collection, search: "" });
      });
    });

    document.getElementById("header-cart-btn").addEventListener("click", () => this.openCartDrawer());
    document.getElementById("cart-drawer-close").addEventListener("click", () => this.closeCartDrawer());
    document.getElementById("cart-drawer-backdrop").addEventListener("click", () => this.closeCartDrawer());

    document.getElementById("header-account-btn").addEventListener("click", () => {
      if (this.state.user) this.navigate("account");
      else this.openAuthModal("login");
    });

    // Mobile drawer
    document.getElementById("mobile-menu-btn").addEventListener("click", () => {
      document.getElementById("mobile-nav-drawer").classList.remove("hidden");
      document.getElementById("mobile-nav-backdrop").classList.remove("hidden");
    });
    document.getElementById("mobile-nav-close").addEventListener("click", () => this.closeMobileNav());
    document.getElementById("mobile-nav-backdrop").addEventListener("click", () => this.closeMobileNav());

    // Search drawer
    const searchDrawer = document.getElementById("search-drawer");
    const searchInput = document.getElementById("global-search-input");
    const sugBox = document.getElementById("search-suggestions");

    document.getElementById("search-toggle-btn").addEventListener("click", () => {
      searchDrawer.classList.toggle("hidden");
      if (!searchDrawer.classList.contains("hidden")) searchInput.focus();
    });
    document.getElementById("search-close-btn").addEventListener("click", () => {
      searchDrawer.classList.add("hidden");
      sugBox.classList.add("hidden");
    });

    searchInput.addEventListener("input", () => {
      const q = searchInput.value.trim().toLowerCase();
      if (!q) {
        sugBox.classList.add("hidden");
        return;
      }
      const matches = this.state.products
        .filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            p.category.toLowerCase().includes(q) ||
            p.description.toLowerCase().includes(q) ||
            p.colors.some((c) => c.name.toLowerCase().includes(q))
        )
        .slice(0, 6);
      if (!matches.length) {
        sugBox.innerHTML = `<div style="color:var(--muted);font-size:0.86rem;padding:8px;">No garments matching "${UI.esc(q)}".</div>`;
      } else {
        sugBox.innerHTML = matches
          .map(
            (p) => `
          <div class="search-sug-item" data-open-prod="${p.id}">
            <img src="${UI.esc(p.image_url)}" alt="" />
            <div>
              <span class="sug-title">${UI.esc(p.name)}</span>
              <span class="sug-meta">${UI.esc(p.category)} · ${UI.money(p.price)}</span>
            </div>
          </div>
        `
          )
          .join("");
        sugBox.querySelectorAll("[data-open-prod]").forEach((el) => {
          el.addEventListener("click", () => {
            searchDrawer.classList.add("hidden");
            sugBox.classList.add("hidden");
            this.openProduct(Number(el.dataset.openProd));
          });
        });
      }
      sugBox.classList.remove("hidden");
    });

    document.getElementById("global-search-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const q = searchInput.value.trim();
      searchDrawer.classList.add("hidden");
      sugBox.classList.add("hidden");
      this.openShopWith({ category: "all", collection: "", search: q });
    });

    document.getElementById("newsletter-form").addEventListener("submit", (e) => {
      e.preventDefault();
      e.target.reset();
      UI.toast("Thank you for joining the Atelier Véra journal!", "success");
    });
  },

  closeMobileNav() {
    document.getElementById("mobile-nav-drawer").classList.add("hidden");
    document.getElementById("mobile-nav-backdrop").classList.add("hidden");
  },

  updateHeaderUI() {
    const u = this.state.user;
    const label = document.getElementById("header-account-label");
    const adminNav = document.getElementById("nav-admin-link");
    const mobAdmin = document.getElementById("mobile-admin-link");
    if (u) {
      label.textContent = u.name.split(" ")[0];
      const isAdmin = u.role === "admin";
      adminNav.classList.toggle("hidden", !isAdmin);
      mobAdmin.classList.toggle("hidden", !isAdmin);
    } else {
      label.textContent = "Sign In";
      adminNav.classList.add("hidden");
      mobAdmin.classList.add("hidden");
    }
  },

  openShopWith(overrides) {
    this.state.filters = {
      ...this.state.filters,
      size: "",
      color: "",
      max_price: "",
      in_stock: false,
      sort: "featured",
      ...overrides,
    };
    this.navigate("shop");
  },

  openProduct(productId) {
    window.location.hash = `#product/${productId}`;
    this.state.view = "product";
    this.renderProductPage(document.getElementById("app-main"), productId);
    window.scrollTo({ top: 0, behavior: "smooth" });
  },

  navigate(view) {
    if (this.state.heroTimer) {
      clearInterval(this.state.heroTimer);
      this.state.heroTimer = null;
    }
    this.state.view = view;
    if (window.location.hash !== `#${view}` && view !== "product") {
      history.pushState(null, "", `#${view}`);
    }
    this.highlightNav(view);
    const main = document.getElementById("app-main");
    if (view === "home") this.renderHome(main);
    else if (view === "shop") this.renderShop(main);
    else if (view === "cart") this.renderCartPage(main);
    else if (view === "checkout") this.renderCheckoutPage(main);
    else if (view === "confirmation") this.renderConfirmationPage(main);
    else if (view === "orders") this.renderOrdersPage(main);
    else if (view === "account") this.renderAccountPage(main);
    else if (view === "admin") AdminPanel.render(main);
    else this.renderHome(main);
    window.scrollTo({ top: 0, behavior: "smooth" });
  },

  navigateFromHash() {
    const hash = (window.location.hash || "#home").replace(/^#/, "");
    if (hash.startsWith("product/")) {
      const id = Number(hash.split("/")[1]);
      if (id) {
        this.state.view = "product";
        this.renderProductPage(document.getElementById("app-main"), id);
        return;
      }
    }
    const valid = ["home", "shop", "cart", "checkout", "confirmation", "orders", "account", "admin"];
    this.navigate(valid.includes(hash) ? hash : "home");
  },

  highlightNav(view) {
    document.querySelectorAll(".primary-nav .nav-link").forEach((a) => {
      a.classList.toggle("active", a.dataset.nav === view);
    });
  },

  // ------------------------------------------------------------------
  // Product Card Template
  // ------------------------------------------------------------------
  productCardHtml(p) {
    const st = UI.stockInfo(p.stock);
    const firstSize = p.sizes[0] || "M";
    const firstColor = p.colors[0] ? p.colors[0].name : "Default";
    return `
      <article class="product-card">
        <div class="product-media" data-open-prod="${p.id}">
          <div class="product-badges">
            ${p.collection_tags.slice(0, 2).map((t) => `<span class="badge ${t === "Trending" ? "badge-dark" : t === "New Arrival" ? "badge-accent" : "badge-neutral"}">${UI.esc(t)}</span>`).join("")}
            ${p.compare_at_price ? `<span class="badge badge-danger">Sale</span>` : ""}
          </div>
          <img src="${UI.esc(p.image_url)}" alt="${UI.esc(p.name)}" loading="lazy" />
          ${
            p.stock > 0
              ? `<div class="product-quick-add">
                  <button type="button" class="btn btn-light btn-sm btn-block" data-quick-add="${p.id}" data-size="${UI.esc(firstSize)}" data-color="${UI.esc(firstColor)}">
                    + Quick Add (${UI.esc(firstSize)})
                  </button>
                </div>`
              : ""
          }
        </div>
        <div class="product-body">
          <span class="product-cat">${UI.esc(p.category)}</span>
          <h3 class="product-title" data-open-prod="${p.id}">${UI.esc(p.name)}</h3>
          <div class="product-price-row">
            <div class="price-wrap">
              <span class="price-now">${UI.money(p.price)}</span>
              ${p.compare_at_price ? `<span class="price-was">${UI.money(p.compare_at_price)}</span>` : ""}
            </div>
            <span class="stock-dot ${st.cls}">${st.text}</span>
          </div>
          <div class="swatch-row">
            ${p.colors.slice(0, 4).map((c) => `<span class="swatch-dot" style="background:${UI.esc(c.hex)};" title="${UI.esc(c.name)}"></span>`).join("")}
            <span class="size-hint">${UI.esc(p.sizes[0] || "")}–${UI.esc(p.sizes[p.sizes.length - 1] || "")}</span>
          </div>
        </div>
      </article>
    `;
  },

  bindProductCardEvents(root) {
    root.querySelectorAll("[data-open-prod]").forEach((el) => {
      el.addEventListener("click", () => this.openProduct(Number(el.dataset.openProd)));
    });
    root.querySelectorAll("[data-quick-add]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.addToCart({
          product_id: Number(btn.dataset.quickAdd),
          size: btn.dataset.size,
          color: btn.dataset.color,
          quantity: 1,
        });
      });
    });
  },

  // ------------------------------------------------------------------
  // HOME PAGE
  // ------------------------------------------------------------------
  renderHome(container) {
    const prods = this.state.products;
    const tabItems = prods.filter((p) => p.collection_tags.includes(this.state.homeTab)).slice(0, 8);
    const newArrivals = prods.filter((p) => p.collection_tags.includes("New Arrival")).slice(0, 4);

    container.innerHTML = `
      <!-- Hero Carousel Banner -->
      <section class="hero-section">
        ${HERO_SLIDES.map(
          (s, idx) => `
          <div class="hero-slide ${idx === this.state.heroIndex ? "active" : ""}">
            <img src="${s.image}" alt="${UI.esc(s.eyebrow)}" />
            <div class="hero-overlay">
              <div class="container">
                <div class="hero-content">
                  <span class="hero-eyebrow">${s.eyebrow}</span>
                  <h1 class="hero-title">${s.title}</h1>
                  <p class="hero-desc">${s.desc}</p>
                  <div class="hero-actions">
                    <button class="btn btn-light" data-hero-cta="${idx}">${s.ctaPrimary.label}</button>
                    <button class="btn btn-outline" style="color:#fff;border-color:rgba(255,255,255,0.65);" data-hero-sec="${idx}">${s.ctaSecondary.label}</button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        `
        ).join("")}
        <div class="hero-dots">
          ${HERO_SLIDES.map((_, i) => `<button class="hero-dot ${i === this.state.heroIndex ? "active" : ""}" data-hero-dot="${i}" aria-label="Slide ${i + 1}"></button>`).join("")}
        </div>
      </section>

      <!-- Quick Search Strip -->
      <section class="home-search-strip">
        <div class="container">
          <form class="home-search-card" id="home-search-form">
            <div class="home-search-input-wrap">
              <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="var(--muted)" stroke-width="1.8"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
              <input type="search" id="home-search-input" placeholder="Search for blazers, silk sarees, linen sets, coats, colors…" />
            </div>
            <div class="home-search-cats">
              <button type="button" class="btn btn-soft btn-xs" data-home-cat="Traditional Wear">Traditional</button>
              <button type="button" class="btn btn-soft btn-xs" data-home-cat="Formal Wear">Formal</button>
              <button type="button" class="btn btn-soft btn-xs" data-home-cat="Casual Wear">Casual</button>
              <button type="submit" class="btn btn-primary btn-sm">Find Clothes</button>
            </div>
          </form>
        </div>
      </section>

      <!-- Categories Showcase -->
      <section class="section-pad">
        <div class="container">
          <div class="section-head">
            <div>
              <span class="eyebrow">Curated Wardrobes</span>
              <h2 class="section-title">Shop by Category</h2>
              <p class="section-subtitle">Explore six signature departments tailored across every season and occasion.</p>
            </div>
            <button class="btn btn-outline btn-sm" onclick="App.openShopWith({category:'all',collection:'',search:''})">View All Garments</button>
          </div>
          <div class="category-grid">
            ${CATEGORY_CARDS.map(
              (cat) => `
              <div class="category-card" data-home-cat="${UI.esc(cat.name)}">
                <img src="${cat.image}" alt="${UI.esc(cat.name)}" loading="lazy" />
                <div class="category-card-overlay">
                  <h3>${UI.esc(cat.name)}</h3>
                  <span>${UI.esc(cat.subtitle)} →</span>
                </div>
              </div>
            `
            ).join("")}
          </div>
        </div>
      </section>

      <!-- Trending / New Arrivals / Popular Tabs -->
      <section class="section-pad section-alt">
        <div class="container">
          <div class="section-head">
            <div>
              <span class="eyebrow">Seasonal Edit</span>
              <h2 class="section-title">Trending & Popular Collections</h2>
            </div>
            <div class="pill-tabs">
              ${["Trending", "New Arrival", "Popular"]
                .map((t) => `<button class="pill-tab ${this.state.homeTab === t ? "active" : ""}" data-home-tab="${t}">${t === "New Arrival" ? "New Arrivals" : t}</button>`)
                .join("")}
            </div>
          </div>
          <div class="product-grid" id="home-featured-grid">
            ${tabItems.map((p) => this.productCardHtml(p)).join("")}
          </div>
        </div>
      </section>

      <!-- Editorial Split Banner -->
      <section class="section-pad">
        <div class="container">
          <div class="editorial-split">
            <div class="editorial-split-img">
              <img src="/static/images/hero-traditional.jpg" alt="Heritage Silk Collection" />
            </div>
            <div class="editorial-split-body">
              <span class="eyebrow" style="color:#E7C9AB;">The Heritage Capsule</span>
              <h2>Handwoven Traditional Silks for Modern Celebrations</h2>
              <p>From Banarasi zari weaves to luminous ivory drapes, every piece pairs artisan craftsmanship with tailored comfort. Customize your fit note at checkout.</p>
              <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:6px;">
                <button class="btn btn-light" onclick="App.openShopWith({category:'Traditional Wear',collection:'',search:''})">Shop Traditional Wear</button>
                <button class="btn btn-outline" style="color:#fff;border-color:rgba(255,255,255,0.45);" onclick="App.navigate('orders')">Track an Order</button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- Fresh New Arrivals Row -->
      <section class="section-pad section-alt">
        <div class="container">
          <div class="section-head">
            <div>
              <span class="eyebrow">Just Landed</span>
              <h2 class="section-title">New Arrivals</h2>
            </div>
            <button class="btn btn-outline btn-sm" onclick="App.openShopWith({category:'all',collection:'New Arrival',search:''})">Shop All New</button>
          </div>
          <div class="product-grid">
            ${newArrivals.map((p) => this.productCardHtml(p)).join("")}
          </div>
        </div>
      </section>

      <!-- Value Pillars -->
      <section class="section-pad">
        <div class="container">
          <div class="pillars-grid">
            <div class="pillar-card">
              <div class="pillar-icon">✦</div>
              <h4>Tailored Sizing XS–XXL</h4>
              <p>Clear stock counts and flexible fit/tailoring notes on every piece you order.</p>
            </div>
            <div class="pillar-card">
              <div class="pillar-icon">🚚</div>
              <h4>Free Express Delivery</h4>
              <p>Complimentary shipping on orders above $100 with live milestone tracking.</p>
            </div>
            <div class="pillar-card">
              <div class="pillar-icon">◈</div>
              <h4>COD & Online Payments</h4>
              <p>Pay conveniently via Cash on Delivery or instant Online Payment verification.</p>
            </div>
            <div class="pillar-card">
              <div class="pillar-icon">↺</div>
              <h4>Seamless Order Tracking</h4>
              <p>Monitor every step from Pending and Confirmed to Shipped and Delivered.</p>
            </div>
          </div>
        </div>
      </section>
    `;

    // Wire hero dots & auto-rotate
    container.querySelectorAll("[data-hero-dot]").forEach((dot) => {
      dot.addEventListener("click", () => {
        this.state.heroIndex = Number(dot.dataset.heroDot);
        this.updateHeroSlides(container);
      });
    });
    container.querySelectorAll("[data-hero-cta]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const s = HERO_SLIDES[Number(btn.dataset.heroCta)];
        if (s.ctaPrimary.category) this.openShopWith({ category: s.ctaPrimary.category, collection: "", search: "" });
        else this.openShopWith({ category: "all", collection: "", search: "" });
      });
    });
    container.querySelectorAll("[data-hero-sec]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const s = HERO_SLIDES[Number(btn.dataset.heroSec)];
        this.openShopWith({ category: "all", collection: s.ctaSecondary.collection || "", search: "" });
      });
    });
    this.state.heroTimer = setInterval(() => {
      this.state.heroIndex = (this.state.heroIndex + 1) % HERO_SLIDES.length;
      this.updateHeroSlides(container);
    }, 6200);

    document.getElementById("home-search-form").addEventListener("submit", (e) => {
      e.preventDefault();
      this.openShopWith({ category: "all", collection: "", search: document.getElementById("home-search-input").value.trim() });
    });
    container.querySelectorAll("[data-home-cat]").forEach((el) => {
      el.addEventListener("click", () => this.openShopWith({ category: el.dataset.homeCat, collection: "", search: "" }));
    });
    container.querySelectorAll("[data-home-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.state.homeTab = btn.dataset.homeTab;
        const grid = document.getElementById("home-featured-grid");
        container.querySelectorAll("[data-home-tab]").forEach((b) => b.classList.toggle("active", b === btn));
        const items = this.state.products.filter((p) => p.collection_tags.includes(this.state.homeTab)).slice(0, 8);
        grid.innerHTML = items.map((p) => this.productCardHtml(p)).join("");
        this.bindProductCardEvents(grid);
      });
    });
    this.bindProductCardEvents(container);
  },

  updateHeroSlides(container) {
    container.querySelectorAll(".hero-slide").forEach((el, i) => el.classList.toggle("active", i === this.state.heroIndex));
    container.querySelectorAll(".hero-dot").forEach((el, i) => el.classList.toggle("active", i === this.state.heroIndex));
  },

  // ------------------------------------------------------------------
  // SHOP / CATALOG PAGE
  // ------------------------------------------------------------------
  async renderShop(container) {
    const f = this.state.filters;
    const cats = ["all", "Men's Wear", "Women's Wear", "Kids' Wear", "Traditional Wear", "Casual Wear", "Formal Wear"];
    const sizes = ["XS", "S", "M", "L", "XL", "XXL"];

    container.innerHTML = `
      <section class="page-header">
        <div class="container">
          <span class="eyebrow">${f.collection ? UI.esc(f.collection) : "Complete Collection"}</span>
          <h1 class="section-title">${f.category && f.category !== "all" ? UI.esc(f.category) : f.search ? `Search: "${UI.esc(f.search)}"` : "Shop All Clothing"}</h1>
          <p class="section-subtitle" id="shop-result-count">Loading curated pieces…</p>
        </div>
      </section>

      <div class="container shop-layout">
        <aside class="filter-sidebar">
          <div class="filter-head">
            <h3>Filters</h3>
            <button type="button" class="remove-link" id="reset-filters-btn">Clear all</button>
          </div>

          <div class="filter-group">
            <div class="filter-group-title">Category</div>
            <div class="filter-list">
              ${cats.map((c) => `<button type="button" class="${f.category === c ? "active" : ""}" data-f-cat="${UI.esc(c)}">${c === "all" ? "All Categories" : UI.esc(c)}</button>`).join("")}
            </div>
          </div>

          <div class="filter-group">
            <div class="filter-group-title">Collection</div>
            <div class="filter-list">
              <button type="button" class="${!f.collection ? "active" : ""}" data-f-col="">All Collections</button>
              ${["Trending", "New Arrival", "Popular"].map((col) => `<button type="button" class="${f.collection === col ? "active" : ""}" data-f-col="${UI.esc(col)}">${UI.esc(col)}</button>`).join("")}
            </div>
          </div>

          <div class="filter-group">
            <div class="filter-group-title">Size</div>
            <div class="size-filter-grid">
              ${sizes.map((s) => `<button type="button" class="size-chip ${f.size === s ? "active" : ""}" data-f-size="${s}">${s}</button>`).join("")}
            </div>
          </div>

          <div class="filter-group">
            <div class="filter-group-title">Max Price</div>
            <select class="form-control" id="f-max-price">
              <option value="">Any price</option>
              <option value="75" ${f.max_price === "75" ? "selected" : ""}>Under $75</option>
              <option value="150" ${f.max_price === "150" ? "selected" : ""}>Under $150</option>
              <option value="250" ${f.max_price === "250" ? "selected" : ""}>Under $250</option>
            </select>
          </div>

          <div class="filter-group">
            <label style="display:flex;align-items:center;gap:8px;font-size:0.86rem;cursor:pointer;">
              <input type="checkbox" id="f-in-stock" ${f.in_stock ? "checked" : ""} /> In stock only
            </label>
          </div>
        </aside>

        <div>
          <div class="shop-toolbar">
            <div class="shop-toolbar-left" style="flex:1;">
              <input class="form-control" id="shop-search-input" value="${UI.esc(f.search)}" placeholder="Search by name, fabric, color…" style="max-width:300px;padding:9px 14px;" />
            </div>
            <div style="display:flex;align-items:center;gap:10px;">
              <label for="shop-sort-select" style="font-size:0.82rem;color:var(--muted);">Sort:</label>
              <select class="form-control" id="shop-sort-select" style="width:auto;padding:8px 12px;">
                <option value="featured" ${f.sort === "featured" ? "selected" : ""}>Featured</option>
                <option value="newest" ${f.sort === "newest" ? "selected" : ""}>Newest First</option>
                <option value="popular" ${f.sort === "popular" ? "selected" : ""}>Most Popular</option>
                <option value="price_asc" ${f.sort === "price_asc" ? "selected" : ""}>Price: Low to High</option>
                <option value="price_desc" ${f.sort === "price_desc" ? "selected" : ""}>Price: High to Low</option>
              </select>
            </div>
          </div>
          <div class="shop-grid" id="shop-products-grid"></div>
        </div>
      </div>
    `;

    const loadFiltered = async () => {
      const qs = new URLSearchParams();
      if (f.category && f.category !== "all") qs.set("category", f.category);
      if (f.collection) qs.set("collection", f.collection);
      if (f.search) qs.set("search", f.search);
      if (f.size) qs.set("size", f.size);
      if (f.max_price) qs.set("max_price", f.max_price);
      if (f.in_stock) qs.set("in_stock", "1");
      if (f.sort) qs.set("sort", f.sort);

      const data = await API.get(`/api/products?${qs.toString()}`);
      const items = data.products || [];
      document.getElementById("shop-result-count").textContent = `Showing ${items.length} garment${items.length === 1 ? "" : "s"}`;
      const grid = document.getElementById("shop-products-grid");
      if (!items.length) {
        grid.innerHTML = `
          <div class="empty-state" style="grid-column:1/-1;">
            <h3>No matching pieces</h3>
            <p>Try widening your filters or searching another garment style.</p>
            <button class="btn btn-primary btn-sm" id="empty-reset-btn">Reset Filters</button>
          </div>
        `;
        document.getElementById("empty-reset-btn").addEventListener("click", () => {
          this.openShopWith({ category: "all", collection: "", search: "" });
        });
      } else {
        grid.innerHTML = items.map((p) => this.productCardHtml(p)).join("");
        this.bindProductCardEvents(grid);
      }
    };

    container.querySelectorAll("[data-f-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.state.filters.category = btn.dataset.fCat;
        this.renderShop(container);
      });
    });
    container.querySelectorAll("[data-f-col]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.state.filters.collection = btn.dataset.fCol;
        this.renderShop(container);
      });
    });
    container.querySelectorAll("[data-f-size]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const s = btn.dataset.fSize;
        this.state.filters.size = this.state.filters.size === s ? "" : s;
        this.renderShop(container);
      });
    });
    document.getElementById("f-max-price").addEventListener("change", (e) => {
      this.state.filters.max_price = e.target.value;
      loadFiltered();
    });
    document.getElementById("f-in-stock").addEventListener("change", (e) => {
      this.state.filters.in_stock = e.target.checked;
      loadFiltered();
    });
    document.getElementById("shop-sort-select").addEventListener("change", (e) => {
      this.state.filters.sort = e.target.value;
      loadFiltered();
    });
    document.getElementById("reset-filters-btn").addEventListener("click", () => {
      this.openShopWith({ category: "all", collection: "", search: "" });
    });
    let deb;
    document.getElementById("shop-search-input").addEventListener("input", (e) => {
      clearTimeout(deb);
      deb = setTimeout(() => {
        this.state.filters.search = e.target.value.trim();
        loadFiltered();
      }, 250);
    });

    await loadFiltered();
  },

  // ------------------------------------------------------------------
  // PRODUCT DETAILS PAGE
  // ------------------------------------------------------------------
  async renderProductPage(container, productId) {
    container.innerHTML = `<div class="container" style="padding:60px 24px;"><p style="color:var(--muted);">Loading garment details…</p></div>`;
    let res;
    try {
      res = await API.get(`/api/products/${productId}`);
    } catch (err) {
      container.innerHTML = `<div class="container" style="padding:60px 24px;"><div class="empty-state"><h3>Product not found</h3><p>${UI.esc(err.message)}</p><button class="btn btn-primary btn-sm" onclick="App.navigate('shop')">Browse Catalog</button></div></div>`;
      return;
    }
    const p = res.product;
    const related = res.related || [];
    const allSizes = ["XS", "S", "M", "L", "XL", "XXL"];
    let selectedColor = p.colors[0] ? p.colors[0].name : "Default";
    let selectedSize = p.sizes[0] || "M";
    let qty = 1;

    const getAvail = () => this.getVariantStock(p, selectedSize, selectedColor);

    container.innerHTML = `
      <div class="container">
        <nav class="breadcrumb">
          <a href="#home" onclick="event.preventDefault();App.navigate('home')">Home</a>
          <span>/</span>
          <a href="#shop" onclick="event.preventDefault();App.openShopWith({category:'${UI.esc(p.category)}',collection:'',search:''})">${UI.esc(p.category)}</a>
          <span>/</span>
          <span style="color:var(--ink);">${UI.esc(p.name)}</span>
        </nav>

        <div class="pdp-grid">
          <div class="pdp-image-card">
            <img src="${UI.esc(p.image_url)}" alt="${UI.esc(p.name)}" />
          </div>

          <div class="pdp-info">
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <span class="badge badge-neutral">${UI.esc(p.category)}</span>
              ${p.collection_tags.map((t) => `<span class="badge badge-accent">${UI.esc(t)}</span>`).join("")}
            </div>
            <h1 class="pdp-title">${UI.esc(p.name)}</h1>
            <div class="pdp-rating-row">
              <span class="stars">★★★★★</span>
              <span><strong>${Number(p.rating || 4.8).toFixed(1)}</strong> (${p.review_count || 0} reviews)</span>
              <span>· SKU ${UI.esc(p.sku)}</span>
            </div>
            <div class="pdp-price-row">
              <span class="pdp-price">${UI.money(p.price)}</span>
              ${p.compare_at_price ? `<span class="pdp-compare">${UI.money(p.compare_at_price)}</span><span class="badge badge-danger">Save ${UI.money(p.compare_at_price - p.price)}</span>` : ""}
            </div>
            <p class="pdp-desc">${UI.esc(p.description)}</p>

            <div class="pdp-option-block">
              <div class="pdp-option-label"><span>Color</span><span class="chosen" id="pdp-color-label">${UI.esc(selectedColor)}</span></div>
              <div class="color-swatch-list">
                ${p.colors
                  .map(
                    (c, i) => `
                  <button type="button" class="color-swatch-btn ${i === 0 ? "active" : ""}" data-pdp-color="${UI.esc(c.name)}">
                    <span class="swatch-circle" style="background:${UI.esc(c.hex)};"></span>
                    ${UI.esc(c.name)}
                  </button>
                `
                  )
                  .join("")}
              </div>
            </div>

            <div class="pdp-option-block">
              <div class="pdp-option-label"><span>Size</span><span class="chosen" id="pdp-size-label">${UI.esc(selectedSize)}</span></div>
              <div class="size-select-list">
                ${allSizes
                  .map((s) => {
                    const available = p.sizes.includes(s);
                    return `<button type="button" class="size-select-btn ${s === selectedSize ? "active" : ""}" data-pdp-size="${s}" ${available ? "" : "disabled"}>${s}</button>`;
                  })
                  .join("")}
              </div>
            </div>

            <div id="pdp-stock-wrap"></div>

            <div class="form-group">
              <label for="pdp-custom-note">Optional Customization / Fit Note</label>
              <input class="form-control" id="pdp-custom-note" maxlength="200" placeholder="e.g., Gift wrap, sleeve hem note, or preferred fit" />
            </div>

            <div class="pdp-actions">
              <div class="qty-control">
                <button type="button" id="pdp-qty-dec">−</button>
                <span id="pdp-qty-val">1</span>
                <button type="button" id="pdp-qty-inc">+</button>
              </div>
              <button type="button" class="btn btn-primary" style="flex:1;min-width:170px;" id="pdp-add-btn">Add to Bag</button>
              <button type="button" class="btn btn-accent" id="pdp-buy-now-btn">Buy Now</button>
            </div>

            <div class="pdp-meta-box">
              <div><strong>Fabric & Care:</strong> ${UI.esc(p.fabric_care || "Premium Atelier fabric · Check care label")}</div>
              <div><strong>Shipping:</strong> Free express shipping on orders over $100 · Cash on Delivery available</div>
              <div><strong>Tracking:</strong> Real-time updates from Pending → Confirmed → Shipped → Delivered</div>
            </div>
          </div>
        </div>

        ${
          related.length
            ? `
          <section style="padding:20px 0 72px;border-top:1px solid var(--border);">
            <div class="section-head">
              <div><span class="eyebrow">Pair It With</span><h2 class="section-title">You May Also Like</h2></div>
            </div>
            <div class="product-grid">
              ${related.map((r) => this.productCardHtml(r)).join("")}
            </div>
          </section>
        `
            : ""
        }
      </div>
    `;

    const refreshStockUI = () => {
      const avail = getAvail();
      const wrap = document.getElementById("pdp-stock-wrap");
      const addBtn = document.getElementById("pdp-add-btn");
      const buyBtn = document.getElementById("pdp-buy-now-btn");
      if (avail <= 0) {
        wrap.innerHTML = `<div class="stock-banner out">● Out of stock for ${UI.esc(selectedSize)} / ${UI.esc(selectedColor)}</div>`;
        addBtn.disabled = true;
        buyBtn.disabled = true;
      } else if (avail <= 5) {
        wrap.innerHTML = `<div class="stock-banner low">● Low stock — only ${avail} left for ${UI.esc(selectedSize)} / ${UI.esc(selectedColor)} (${p.stock} total)</div>`;
        addBtn.disabled = false;
        buyBtn.disabled = false;
      } else {
        wrap.innerHTML = `<div class="stock-banner in">● In stock — ${avail} available for ${UI.esc(selectedSize)} / ${UI.esc(selectedColor)} (${p.stock} total)</div>`;
        addBtn.disabled = false;
        buyBtn.disabled = false;
      }
      if (qty > Math.max(1, avail)) qty = Math.max(1, avail);
      document.getElementById("pdp-qty-val").textContent = qty;
    };

    refreshStockUI();

    container.querySelectorAll("[data-pdp-color]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedColor = btn.dataset.pdpColor;
        document.getElementById("pdp-color-label").textContent = selectedColor;
        container.querySelectorAll("[data-pdp-color]").forEach((b) => b.classList.toggle("active", b === btn));
        refreshStockUI();
      });
    });

    container.querySelectorAll("[data-pdp-size]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.disabled) return;
        selectedSize = btn.dataset.pdpSize;
        document.getElementById("pdp-size-label").textContent = selectedSize;
        container.querySelectorAll("[data-pdp-size]").forEach((b) => b.classList.toggle("active", b === btn));
        refreshStockUI();
      });
    });

    document.getElementById("pdp-qty-dec").addEventListener("click", () => {
      if (qty > 1) {
        qty--;
        document.getElementById("pdp-qty-val").textContent = qty;
      }
    });
    document.getElementById("pdp-qty-inc").addEventListener("click", () => {
      const avail = getAvail();
      if (qty < avail) {
        qty++;
        document.getElementById("pdp-qty-val").textContent = qty;
      } else {
        UI.toast(`Maximum ${avail} available for this selection.`, "info");
      }
    });

    document.getElementById("pdp-add-btn").addEventListener("click", () => {
      this.addToCart({
        product_id: p.id,
        size: selectedSize,
        color: selectedColor,
        quantity: qty,
        custom_note: document.getElementById("pdp-custom-note").value.trim(),
      });
    });

    document.getElementById("pdp-buy-now-btn").addEventListener("click", async () => {
      await this.addToCart(
        {
          product_id: p.id,
          size: selectedSize,
          color: selectedColor,
          quantity: qty,
          custom_note: document.getElementById("pdp-custom-note").value.trim(),
        },
        false
      );
      this.navigate("checkout");
    });

    this.bindProductCardEvents(container);
  },

  // ------------------------------------------------------------------
  // SHOPPING CART PAGE
  // ------------------------------------------------------------------
  renderCartPage(container) {
    const c = this.state.cart;
    if (!c.items.length) {
      container.innerHTML = `
        <div class="container" style="padding:72px 24px;">
          <div class="empty-state" style="max-width:540px;margin:0 auto;">
            <h3>Your Shopping Bag is Empty</h3>
            <p>Browse our tailored menswear, womenswear, kids' wear, and heirloom silks.</p>
            <button class="btn btn-primary" onclick="App.navigate('shop')">Explore Collections</button>
          </div>
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <section class="page-header">
        <div class="container">
          <span class="eyebrow">Review Selections</span>
          <h1 class="section-title">Shopping Bag (${c.item_count})</h1>
        </div>
      </section>
      <div class="container two-col-layout">
        <div class="panel">
          ${c.items
            .map(
              (item) => `
            <div class="cart-item-row" style="grid-template-columns:92px 1fr;">
              <img src="${UI.esc(item.image_url)}" alt="${UI.esc(item.name)}" style="width:92px;height:122px;cursor:pointer;" onclick="App.openProduct(${item.product_id})" />
              <div class="cart-item-info">
                <div class="cart-item-top">
                  <div>
                    <div style="font-size:0.74rem;color:var(--muted);text-transform:uppercase;">${UI.esc(item.category)}</div>
                    <strong style="font-family:var(--font-display);font-size:1.3rem;">${UI.esc(item.name)}</strong>
                  </div>
                  <strong style="font-size:1.05rem;">${UI.money(item.line_total)}</strong>
                </div>
                <span class="cart-item-variant">Size: <strong>${UI.esc(item.size)}</strong> · Color: <strong>${UI.esc(item.color)}</strong> · ${UI.money(item.price)} each</span>
                ${item.custom_note ? `<span style="font-size:0.8rem;color:var(--accent);">Custom note: ${UI.esc(item.custom_note)}</span>` : ""}
                <div class="cart-item-bottom">
                  <div class="qty-mini">
                    <button type="button" data-c-qty="${UI.esc(item.id)}" data-next="${item.quantity - 1}">−</button>
                    <span>${item.quantity}</span>
                    <button type="button" data-c-qty="${UI.esc(item.id)}" data-next="${item.quantity + 1}">+</button>
                  </div>
                  <button type="button" class="remove-link" data-c-rem="${UI.esc(item.id)}">Remove item</button>
                </div>
              </div>
            </div>
          `
            )
            .join("")}
        </div>

        <div class="panel">
          <h3>Order Summary</h3>
          <form id="cart-promo-form" class="promo-row">
            <input class="form-control" id="cart-promo-input" value="${UI.esc(this.state.promoCode)}" placeholder="Promo code (VERA10)" />
            <button type="submit" class="btn btn-soft btn-sm">Apply</button>
          </form>
          <div class="summary-row"><span>Subtotal</span><span>${UI.money(c.subtotal)}</span></div>
          ${c.discount > 0 ? `<div class="summary-row" style="color:var(--success);"><span>Discount (${UI.esc(c.promo_code)})</span><span>−${UI.money(c.discount)}</span></div>` : ""}
          <div class="summary-row"><span>Shipping</span><span>${c.shipping_fee === 0 ? "Free" : UI.money(c.shipping_fee)}</span></div>
          <div class="summary-row total"><span>Estimated Total</span><span>${UI.money(c.total)}</span></div>
          <button class="btn btn-primary btn-block" style="margin-top:16px;" onclick="App.navigate('checkout')">Proceed to Checkout</button>
          <button class="btn btn-soft btn-block btn-sm" style="margin-top:8px;" onclick="App.navigate('shop')">Continue Shopping</button>
        </div>
      </div>
    `;

    container.querySelectorAll("[data-c-qty]").forEach((btn) => {
      btn.addEventListener("click", () => this.updateCartQty(btn.dataset.cQty, Number(btn.dataset.next)));
    });
    container.querySelectorAll("[data-c-rem]").forEach((btn) => {
      btn.addEventListener("click", () => this.removeCartItem(btn.dataset.cRem));
    });
    document.getElementById("cart-promo-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const code = document.getElementById("cart-promo-input").value.trim().toUpperCase();
      if (!code) {
        this.state.promoCode = "";
        await this.loadCart();
        return this.renderCartPage(container);
      }
      try {
        await API.post("/api/promo/validate", { code, subtotal: c.subtotal });
        this.state.promoCode = code;
        await this.loadCart();
        UI.toast(`Promo code ${code} applied!`, "success");
        this.renderCartPage(container);
      } catch (err) {
        UI.toast(err.message, "error");
      }
    });
  },

  // ------------------------------------------------------------------
  // CHECKOUT PAGE
  // ------------------------------------------------------------------
  renderCheckoutPage(container) {
    const c = this.state.cart;
    if (!c.items.length) {
      return this.renderCartPage(container);
    }
    const u = this.state.user;
    const defAddr = this.state.addresses.find((a) => a.is_default) || this.state.addresses[0] || {};
    let selectedPayment = "Cash on Delivery";

    container.innerHTML = `
      <section class="page-header">
        <div class="container">
          <span class="eyebrow">Secure Checkout</span>
          <h1 class="section-title">Delivery & Payment</h1>
        </div>
      </section>
      <div class="container two-col-layout">
        <form class="panel" id="checkout-form">
          <h3>1. Delivery Details</h3>
          ${
            this.state.addresses.length
              ? `
            <p style="font-size:0.84rem;color:var(--muted);margin:0 0 10px;">Select a saved address or enter a new one below:</p>
            <div class="saved-addr-grid">
              ${this.state.addresses
                .map(
                  (a, idx) => `
                <button type="button" class="addr-card ${idx === 0 ? "selected" : ""}" data-pick-addr="${a.id}">
                  <strong>${UI.esc(a.label)} ${a.is_default ? "· Default" : ""}</strong>
                  <p>${UI.esc(a.recipient_name)} · ${UI.esc(a.phone)}<br>${UI.esc(a.line1)} ${UI.esc(a.line2 || "")}<br>${UI.esc(a.city)}, ${UI.esc(a.state)} ${UI.esc(a.postal_code)}</p>
                </button>
              `
                )
                .join("")}
            </div>
          `
              : !u
              ? `<p style="font-size:0.85rem;color:var(--muted);background:var(--surface-alt);padding:10px 14px;border-radius:8px;margin-bottom:16px;">Have an account? <a href="#" id="checkout-login-link" style="color:var(--accent);font-weight:600;text-decoration:underline;">Sign in</a> to autofill saved addresses and track orders automatically.</p>`
              : ""
          }

          <div class="form-row">
            <div class="form-group">
              <label>Full Name *</label>
              <input class="form-control" name="customer_name" required value="${UI.esc(defAddr.recipient_name || (u ? u.name : ""))}" />
            </div>
            <div class="form-group">
              <label>Phone Number *</label>
              <input class="form-control" name="customer_phone" required value="${UI.esc(defAddr.phone || (u ? u.phone : ""))}" placeholder="+1 (555) 123-4567" />
            </div>
          </div>

          <div class="form-group">
            <label>Email Address (for confirmation)</label>
            <input class="form-control" type="email" name="customer_email" value="${UI.esc(u ? u.email : "")}" placeholder="you@example.com" />
          </div>

          <div class="form-group">
            <label>Street Address *</label>
            <input class="form-control" name="line1" required value="${UI.esc(defAddr.line1 || "")}" placeholder="House / Street address" />
          </div>

          <div class="form-row">
            <div class="form-group">
              <label>Apartment / Suite</label>
              <input class="form-control" name="line2" value="${UI.esc(defAddr.line2 || "")}" placeholder="Optional" />
            </div>
            <div class="form-group">
              <label>City *</label>
              <input class="form-control" name="city" required value="${UI.esc(defAddr.city || "")}" />
            </div>
          </div>

          <div class="form-row-3">
            <div class="form-group">
              <label>State / Province</label>
              <input class="form-control" name="state" value="${UI.esc(defAddr.state || "")}" />
            </div>
            <div class="form-group">
              <label>Postal Code *</label>
              <input class="form-control" name="postal_code" required value="${UI.esc(defAddr.postal_code || "")}" />
            </div>
            <div class="form-group">
              <label>Country</label>
              <input class="form-control" name="country" value="${UI.esc(defAddr.country || "United States")}" />
            </div>
          </div>

          ${u ? `<label style="display:flex;align-items:center;gap:8px;font-size:0.86rem;margin-bottom:20px;cursor:pointer;"><input type="checkbox" name="save_address" /> Save this address to my account</label>` : ""}

          <h3 style="margin-top:14px;">2. Payment Method</h3>
          <label class="payment-option active" id="pay-opt-cod">
            <input type="radio" name="payment_method" value="Cash on Delivery" checked />
            <div>
              <strong>Cash on Delivery (COD)</strong>
              <div style="font-size:0.82rem;color:var(--muted);">Pay with cash or card when your parcel arrives at your doorstep.</div>
            </div>
          </label>
          <label class="payment-option" id="pay-opt-online">
            <input type="radio" name="payment_method" value="Online Payment" />
            <div>
              <strong>Online Payment (Card / UPI Demo)</strong>
              <div style="font-size:0.82rem;color:var(--muted);">Instant order confirmation with simulated secure payment verification.</div>
            </div>
          </label>

          <div class="online-pay-box hidden" id="online-pay-box">
            <div style="font-size:0.78rem;color:var(--accent);font-weight:600;margin-bottom:10px;">Demo Payment Mode — No real charge will be made</div>
            <div class="form-group" style="margin-bottom:10px;">
              <label>Cardholder / UPI ID</label>
              <input class="form-control" id="demo-card-holder" placeholder="e.g., Sophia Laurent or sophia@upi" />
            </div>
            <div class="form-row">
              <input class="form-control" placeholder="4242 •••• •••• 4242" maxlength="19" />
              <input class="form-control" placeholder="MM / YY" maxlength="7" />
            </div>
          </div>

          <div class="form-group" style="margin-top:16px;">
            <label>Delivery Instructions (Optional)</label>
            <textarea class="form-control" name="notes" placeholder="Leave at reception, call on arrival, etc."></textarea>
          </div>

          <button type="submit" class="btn btn-primary btn-block" id="place-order-btn" style="margin-top:10px;padding:15px;">
            Confirm Order · ${UI.money(c.total)}
          </button>
        </form>

        <div class="panel">
          <h3>Order Summary</h3>
          <div class="order-items-mini">
            ${c.items
              .map(
                (i) => `
              <div class="order-item-mini" style="border-bottom:1px solid var(--border);padding-bottom:10px;">
                <img src="${UI.esc(i.image_url)}" alt="" />
                <div style="flex:1;">
                  <strong style="font-size:0.88rem;">${UI.esc(i.name)}</strong>
                  <div style="font-size:0.78rem;color:var(--muted);">Size ${UI.esc(i.size)} · ${UI.esc(i.color)} · Qty ${i.quantity}</div>
                </div>
                <strong>${UI.money(i.line_total)}</strong>
              </div>
            `
              )
              .join("")}
          </div>
          <div class="summary-row"><span>Subtotal</span><span>${UI.money(c.subtotal)}</span></div>
          ${c.discount > 0 ? `<div class="summary-row" style="color:var(--success);"><span>Discount (${UI.esc(c.promo_code)})</span><span>−${UI.money(c.discount)}</span></div>` : ""}
          <div class="summary-row"><span>Shipping</span><span>${c.shipping_fee === 0 ? "Free" : UI.money(c.shipping_fee)}</span></div>
          <div class="summary-row total"><span>Total Due</span><span>${UI.money(c.total)}</span></div>
        </div>
      </div>
    `;

    const loginLink = document.getElementById("checkout-login-link");
    if (loginLink) {
      loginLink.addEventListener("click", (e) => {
        e.preventDefault();
        this.openAuthModal("login");
      });
    }

    const form = document.getElementById("checkout-form");
    container.querySelectorAll("[data-pick-addr]").forEach((card) => {
      card.addEventListener("click", () => {
        const a = this.state.addresses.find((x) => x.id === Number(card.dataset.pickAddr));
        if (!a) return;
        container.querySelectorAll("[data-pick-addr]").forEach((el) => el.classList.remove("selected"));
        card.classList.add("selected");
        form.customer_name.value = a.recipient_name;
        form.customer_phone.value = a.phone;
        form.line1.value = a.line1;
        form.line2.value = a.line2 || "";
        form.city.value = a.city;
        form.state.value = a.state;
        form.postal_code.value = a.postal_code;
        form.country.value = a.country;
      });
    });

    const codOpt = document.getElementById("pay-opt-cod");
    const onlineOpt = document.getElementById("pay-opt-online");
    const payBox = document.getElementById("online-pay-box");
    form.querySelectorAll("input[name='payment_method']").forEach((radio) => {
      radio.addEventListener("change", () => {
        selectedPayment = radio.value;
        codOpt.classList.toggle("active", selectedPayment === "Cash on Delivery");
        onlineOpt.classList.toggle("active", selectedPayment === "Online Payment");
        payBox.classList.toggle("hidden", selectedPayment !== "Online Payment");
      });
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = document.getElementById("place-order-btn");
      btn.disabled = true;
      btn.textContent = "Confirming order…";
      const fd = new FormData(form);
      const payload = {
        customer_name: fd.get("customer_name"),
        customer_phone: fd.get("customer_phone"),
        customer_email: fd.get("customer_email"),
        payment_method: selectedPayment,
        promo_code: this.state.promoCode,
        notes: fd.get("notes"),
        save_address: fd.get("save_address") === "on",
        shipping_address: {
          line1: fd.get("line1"),
          line2: fd.get("line2"),
          city: fd.get("city"),
          state: fd.get("state"),
          postal_code: fd.get("postal_code"),
          country: fd.get("country"),
        },
        items: c.items.map((i) => ({
          product_id: i.product_id,
          size: i.size,
          color: i.color,
          quantity: i.quantity,
          custom_note: i.custom_note || "",
        })),
      };
      try {
        const res = await API.post("/api/orders", payload);
        this.state.lastOrder = res.order;
        this.state.promoCode = "";
        if (!this.state.user) this.saveGuestCart([]);
        await this.refreshProductsCache();
        await this.loadCart();
        if (this.state.user) {
          const me = await API.get("/api/auth/me");
          this.state.addresses = me.addresses || [];
        }
        UI.toast("Order confirmed!", "success");
        this.navigate("confirmation");
      } catch (err) {
        UI.toast(err.message, "error");
        btn.disabled = false;
        btn.textContent = `Confirm Order · ${UI.money(c.total)}`;
      }
    });
  },

  // ------------------------------------------------------------------
  // ORDER CONFIRMATION
  // ------------------------------------------------------------------
  renderConfirmationPage(container) {
    const o = this.state.lastOrder;
    if (!o) return this.navigate("orders");
    const addr = o.shipping_address || {};
    container.innerHTML = `
      <div class="container">
        <div class="confirmation-card">
          <div style="text-align:center;">
            <div class="confirm-check">
              <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M5 13l4 4L19 7"/></svg>
            </div>
            <span class="eyebrow">Order Confirmed</span>
            <h1 class="section-title">Thank You, ${UI.esc(o.customer_name.split(" ")[0])}</h1>
            <p style="color:var(--muted);margin:10px 0 6px;">Your order <strong>${UI.esc(o.order_number)}</strong> has been received.</p>
            <div style="margin-bottom:22px;">${UI.statusBadge(o.status)} ${UI.statusBadge(o.payment_status)}</div>
          </div>

          <div style="background:var(--bg);border:1px solid var(--border);border-radius:12px;padding:18px;margin-bottom:22px;display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px;font-size:0.86rem;">
            <div>
              <div style="color:var(--muted);font-size:0.74rem;text-transform:uppercase;font-weight:600;">Delivery Address</div>
              <strong>${UI.esc(o.customer_name)}</strong><br>
              ${UI.esc([addr.line1, addr.line2, addr.city, addr.state, addr.postal_code].filter(Boolean).join(", "))}<br>
              ${UI.esc(o.customer_phone)}
            </div>
            <div>
              <div style="color:var(--muted);font-size:0.74rem;text-transform:uppercase;font-weight:600;">Payment</div>
              <strong>${UI.esc(o.payment_method)}</strong><br>
              Status: ${UI.esc(o.payment_status)} ${o.payment_reference ? `<br>Ref: ${UI.esc(o.payment_reference)}` : ""}
            </div>
          </div>

          <div class="order-items-mini">
            ${o.items
              .map(
                (i) => `
              <div class="order-item-mini" style="border-bottom:1px solid var(--border);padding-bottom:10px;">
                <img src="${UI.esc(i.product_image)}" alt="" />
                <div style="flex:1;">
                  <strong>${UI.esc(i.product_name)}</strong>
                  <div style="font-size:0.78rem;color:var(--muted);">Size ${UI.esc(i.size)} · ${UI.esc(i.color)} · Qty ${i.quantity}</div>
                </div>
                <strong>${UI.money(i.line_total)}</strong>
              </div>
            `
              )
              .join("")}
          </div>

          <div class="summary-row"><span>Subtotal</span><span>${UI.money(o.subtotal)}</span></div>
          ${o.discount > 0 ? `<div class="summary-row" style="color:var(--success);"><span>Discount</span><span>−${UI.money(o.discount)}</span></div>` : ""}
          <div class="summary-row"><span>Shipping</span><span>${o.shipping_fee === 0 ? "Free" : UI.money(o.shipping_fee)}</span></div>
          <div class="summary-row total"><span>Total Paid / Due</span><span>${UI.money(o.total)}</span></div>

          <div class="no-print" style="display:flex;gap:12px;justify-content:center;flex-wrap:wrap;margin-top:26px;">
            <button class="btn btn-primary" onclick="App.navigate('orders')">Track Order Status</button>
            <button class="btn btn-soft" onclick="window.print()">Print Receipt</button>
            <button class="btn btn-outline" onclick="App.navigate('shop')">Continue Shopping</button>
          </div>
        </div>
      </div>
    `;
  },

  // ------------------------------------------------------------------
  // ORDER TRACKING & HISTORY
  // ------------------------------------------------------------------
  orderCardHtml(o) {
    const steps = ["Pending", "Confirmed", "Shipped", "Delivered"];
    const activeIdx = o.status === "Cancelled" ? -1 : steps.indexOf(o.status);
    const addr = o.shipping_address || {};
    return `
      <article class="order-card">
        <div class="order-card-head">
          <div>
            <strong style="font-family:var(--font-display);font-size:1.4rem;">${UI.esc(o.order_number)}</strong>
            <div style="font-size:0.8rem;color:var(--muted);">Placed on ${UI.formatDateTime(o.created_at)} · ${UI.esc(o.payment_method)}</div>
          </div>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            ${UI.statusBadge(o.status)}
            <strong style="font-size:1.08rem;">${UI.money(o.total)}</strong>
          </div>
        </div>

        ${
          o.status === "Cancelled"
            ? `<div style="margin:16px 0;padding:12px 16px;background:var(--danger-bg);color:var(--danger);border-radius:8px;font-size:0.88rem;">This order has been cancelled.</div>`
            : `
          <div class="tracker-steps">
            ${steps
              .map((step, i) => {
                const cls = i < activeIdx ? "completed" : i === activeIdx ? "active" : "";
                return `
                <div class="tracker-step ${cls}">
                  <div class="tracker-circle">${i < activeIdx ? "✓" : i + 1}</div>
                  <div class="tracker-label">${step}</div>
                </div>
              `;
              })
              .join("")}
          </div>
        `
        }

        <div class="order-items-mini">
          ${o.items
            .map(
              (i) => `
            <div class="order-item-mini">
              <img src="${UI.esc(i.product_image)}" alt="" />
              <div style="flex:1;">
                <strong style="font-size:0.9rem;">${UI.esc(i.product_name)}</strong>
                <div style="font-size:0.78rem;color:var(--muted);">Size ${UI.esc(i.size)} · ${UI.esc(i.color)} · Qty ${i.quantity}</div>
              </div>
              <strong>${UI.money(i.line_total)}</strong>
            </div>
          `
            )
            .join("")}
        </div>

        <div style="font-size:0.82rem;color:var(--muted);padding-top:10px;border-top:1px solid var(--border);">
          Deliver to: <strong>${UI.esc(o.customer_name)}</strong>, ${UI.esc([addr.line1, addr.city, addr.state, addr.postal_code].filter(Boolean).join(", "))}
        </div>

        <div class="timeline-list">
          ${o.status_history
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
      </article>
    `;
  },

  async renderOrdersPage(container) {
    container.innerHTML = `
      <section class="page-header">
        <div class="container">
          <span class="eyebrow">Real-Time Status</span>
          <h1 class="section-title">Order History & Tracking</h1>
          <p class="section-subtitle">Track any order from Pending and Confirmed to Shipped and Delivered.</p>
        </div>
      </section>

      <div class="container" style="padding:36px 24px 72px;">
        <div class="panel" style="margin-bottom:28px;">
          <h3 style="margin-bottom:10px;">Lookup by Order Number</h3>
          <form id="track-lookup-form" style="display:flex;gap:10px;flex-wrap:wrap;">
            <input class="form-control" id="track-order-num" placeholder="e.g., VR-2026-1002" required style="flex:1;min-width:200px;" />
            <input class="form-control" id="track-order-phone" placeholder="Last 4 digits of phone (optional)" style="max-width:260px;" />
            <button type="submit" class="btn btn-primary btn-sm">Track Order</button>
          </form>
          <div id="track-lookup-result" style="margin-top:18px;"></div>
        </div>

        <div id="my-orders-section"></div>
      </div>
    `;

    document.getElementById("track-lookup-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const num = document.getElementById("track-order-num").value.trim();
      const phone = document.getElementById("track-order-phone").value.trim();
      const resBox = document.getElementById("track-lookup-result");
      try {
        const qs = phone ? `?phone=${encodeURIComponent(phone)}` : "";
        const data = await API.get(`/api/orders/track/${encodeURIComponent(num)}${qs}`);
        resBox.innerHTML = this.orderCardHtml(data.order);
      } catch (err) {
        resBox.innerHTML = `<div style="color:var(--danger);font-size:0.88rem;padding:10px 0;">${UI.esc(err.message)}</div>`;
      }
    });

    const sec = document.getElementById("my-orders-section");
    if (!this.state.user) {
      sec.innerHTML = `
        <div class="empty-state">
          <h3>Sign in to see your full order history</h3>
          <p>View past orders, reorder favorites, and get instant status updates.</p>
          <button class="btn btn-primary btn-sm" onclick="App.openAuthModal('login')">Sign In</button>
        </div>
      `;
      return;
    }

    try {
      const data = await API.get("/api/orders");
      const orders = data.orders || [];
      if (!orders.length) {
        sec.innerHTML = `
          <div class="empty-state">
            <h3>No orders yet</h3>
            <p>When you place an order, it will appear here with live tracking.</p>
            <button class="btn btn-primary btn-sm" onclick="App.navigate('shop')">Start Shopping</button>
          </div>
        `;
      } else {
        sec.innerHTML = `<h3 style="font-family:var(--font-display);font-size:1.7rem;margin:0 0 18px;">Your Orders (${orders.length})</h3>${orders.map((o) => this.orderCardHtml(o)).join("")}`;
      }
    } catch (err) {
      sec.innerHTML = `<p style="color:var(--danger);">${UI.esc(err.message)}</p>`;
    }
  },

  // ------------------------------------------------------------------
  // USER ACCOUNT (Profile, Addresses, Password)
  // ------------------------------------------------------------------
  renderAccountPage(container) {
    const u = this.state.user;
    if (!u) {
      container.innerHTML = `
        <div class="container" style="padding:72px 24px;">
          <div class="empty-state" style="max-width:520px;margin:0 auto;">
            <h3>Welcome to Atelier Véra</h3>
            <p>Sign in or create an account to manage personal details, saved delivery addresses, and order history.</p>
            <div style="display:flex;gap:10px;justify-content:center;">
              <button class="btn btn-primary" onclick="App.openAuthModal('login')">Sign In</button>
              <button class="btn btn-outline" onclick="App.openAuthModal('register')">Create Account</button>
            </div>
          </div>
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <section class="page-header">
        <div class="container">
          <span class="eyebrow">Member Account</span>
          <h1 class="section-title">Hello, ${UI.esc(u.name)}</h1>
          <p class="section-subtitle">${UI.esc(u.email)} · ${u.role === "admin" ? "Administrator" : "Member"}</p>
        </div>
      </section>
      <div class="container account-layout">
        <aside class="side-menu">
          <button class="${this.state.accountTab === "profile" ? "active" : ""}" data-acc-tab="profile">Personal Information</button>
          <button class="${this.state.accountTab === "addresses" ? "active" : ""}" data-acc-tab="addresses">Delivery Addresses (${this.state.addresses.length})</button>
          <button class="${this.state.accountTab === "password" ? "active" : ""}" data-acc-tab="password">Security & Password</button>
          <button onclick="App.navigate('orders')">Order History & Tracking</button>
          ${u.role === "admin" ? `<button onclick="App.navigate('admin')" style="color:var(--accent);font-weight:600;">Admin Dashboard</button>` : ""}
          <button id="logout-btn" style="color:var(--danger);margin-top:8px;">Sign Out</button>
        </aside>
        <div class="panel" id="account-tab-body"></div>
      </div>
    `;

    container.querySelectorAll("[data-acc-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.state.accountTab = btn.dataset.accTab;
        this.renderAccountPage(container);
      });
    });

    document.getElementById("logout-btn").addEventListener("click", async () => {
      await API.post("/api/auth/logout");
      this.state.user = null;
      this.state.addresses = [];
      this.state.promoCode = "";
      this.updateHeaderUI();
      await this.loadCart();
      UI.toast("Signed out successfully.", "info");
      this.navigate("home");
    });

    const body = document.getElementById("account-tab-body");
    if (this.state.accountTab === "profile") {
      body.innerHTML = `
        <h3>Personal Information</h3>
        <form id="profile-form">
          <div class="form-row">
            <div class="form-group"><label>Full Name</label><input class="form-control" name="name" required value="${UI.esc(u.name)}" /></div>
            <div class="form-group"><label>Phone Number</label><input class="form-control" name="phone" value="${UI.esc(u.phone || "")}" /></div>
          </div>
          <div class="form-group"><label>Email Address</label><input class="form-control" type="email" name="email" required value="${UI.esc(u.email)}" /></div>
          <button type="submit" class="btn btn-primary btn-sm">Save Changes</button>
        </form>
      `;
      document.getElementById("profile-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          const res = await API.put("/api/auth/profile", {
            name: fd.get("name"),
            email: fd.get("email"),
            phone: fd.get("phone"),
          });
          this.state.user = res.user;
          this.updateHeaderUI();
          UI.toast("Profile updated!", "success");
          this.renderAccountPage(container);
        } catch (err) {
          UI.toast(err.message, "error");
        }
      });
    } else if (this.state.accountTab === "addresses") {
      body.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
          <h3 style="margin:0;">Saved Delivery Addresses</h3>
          <button class="btn btn-primary btn-xs" id="add-addr-btn">+ Add Address</button>
        </div>
        ${
          this.state.addresses.length
            ? `<div class="saved-addr-grid">
                ${this.state.addresses
                  .map(
                    (a) => `
                  <div class="addr-card" style="cursor:default;">
                    <div style="display:flex;justify-content:space-between;align-items:center;">
                      <strong>${UI.esc(a.label)}</strong>
                      ${a.is_default ? `<span class="badge badge-success">Default</span>` : ""}
                    </div>
                    <p style="margin:6px 0 12px;">${UI.esc(a.recipient_name)} · ${UI.esc(a.phone)}<br>${UI.esc(a.line1)} ${UI.esc(a.line2 || "")}<br>${UI.esc(a.city)}, ${UI.esc(a.state)} ${UI.esc(a.postal_code)}<br>${UI.esc(a.country)}</p>
                    <div style="display:flex;gap:8px;">
                      ${!a.is_default ? `<button class="btn btn-soft btn-xs" data-set-def="${a.id}">Set Default</button>` : ""}
                      <button class="btn btn-danger btn-xs" data-del-addr="${a.id}">Delete</button>
                    </div>
                  </div>
                `
                  )
                  .join("")}
              </div>`
            : `<p style="color:var(--muted);">No saved addresses yet. Add one for faster checkout.</p>`
        }
      `;
      document.getElementById("add-addr-btn").addEventListener("click", () => this.openAddressModal());
      body.querySelectorAll("[data-set-def]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const res = await API.put(`/api/addresses/${btn.dataset.setDef}`, { is_default: true });
          this.state.addresses = res.addresses;
          UI.toast("Default address updated.", "success");
          this.renderAccountPage(container);
        });
      });
      body.querySelectorAll("[data-del-addr]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const res = await API.del(`/api/addresses/${btn.dataset.delAddr}`);
          this.state.addresses = res.addresses;
          UI.toast("Address deleted.", "info");
          this.renderAccountPage(container);
        });
      });
    } else if (this.state.accountTab === "password") {
      body.innerHTML = `
        <h3>Change Password</h3>
        <form id="pw-form" style="max-width:420px;">
          <div class="form-group"><label>Current Password</label><input class="form-control" type="password" name="current_password" required /></div>
          <div class="form-group"><label>New Password</label><input class="form-control" type="password" name="new_password" required minlength="6" /></div>
          <button type="submit" class="btn btn-primary btn-sm">Update Password</button>
        </form>
      `;
      document.getElementById("pw-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await API.put("/api/auth/password", {
            current_password: fd.get("current_password"),
            new_password: fd.get("new_password"),
          });
          e.target.reset();
          UI.toast("Password updated successfully!", "success");
        } catch (err) {
          UI.toast(err.message, "error");
        }
      });
    }
  },

  openAddressModal() {
    const u = this.state.user;
    UI.openModal(`
      <div class="modal-head">
        <h3>Add Delivery Address</h3>
        <button class="icon-btn" data-close-modal>✕</button>
      </div>
      <form id="new-addr-form">
        <div class="form-row">
          <div class="form-group"><label>Label</label><input class="form-control" name="label" value="Home" /></div>
          <div class="form-group"><label>Recipient Name *</label><input class="form-control" name="recipient_name" required value="${UI.esc(u.name)}" /></div>
        </div>
        <div class="form-group"><label>Phone Number *</label><input class="form-control" name="phone" required value="${UI.esc(u.phone || "")}" /></div>
        <div class="form-group"><label>Street Address *</label><input class="form-control" name="line1" required /></div>
        <div class="form-group"><label>Apt / Suite</label><input class="form-control" name="line2" /></div>
        <div class="form-row-3">
          <div class="form-group"><label>City *</label><input class="form-control" name="city" required /></div>
          <div class="form-group"><label>State *</label><input class="form-control" name="state" required /></div>
          <div class="form-group"><label>Postal Code *</label><input class="form-control" name="postal_code" required /></div>
        </div>
        <label style="display:flex;align-items:center;gap:8px;font-size:0.86rem;margin-bottom:16px;"><input type="checkbox" name="is_default" checked /> Set as default address</label>
        <div style="display:flex;justify-content:flex-end;gap:10px;">
          <button type="button" class="btn btn-soft" data-close-modal>Cancel</button>
          <button type="submit" class="btn btn-primary">Save Address</button>
        </div>
      </form>
    `);
    document.getElementById("new-addr-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await API.post("/api/addresses", {
          label: fd.get("label"),
          recipient_name: fd.get("recipient_name"),
          phone: fd.get("phone"),
          line1: fd.get("line1"),
          line2: fd.get("line2"),
          city: fd.get("city"),
          state: fd.get("state"),
          postal_code: fd.get("postal_code"),
          country: "United States",
          is_default: fd.get("is_default") === "on",
        });
        this.state.addresses = res.addresses;
        UI.closeModal();
        UI.toast("Address saved!", "success");
        this.renderAccountPage(document.getElementById("app-main"));
      } catch (err) {
        UI.toast(err.message, "error");
      }
    });
  },

  // ------------------------------------------------------------------
  // AUTH MODAL (Login & Register)
  // ------------------------------------------------------------------
  openAuthModal(mode = "login") {
    const isLogin = mode === "login";
    UI.openModal(`
      <div class="modal-head">
        <h3>${isLogin ? "Welcome Back" : "Create Account"}</h3>
        <button class="icon-btn" data-close-modal aria-label="Close">✕</button>
      </div>
      <div class="auth-tabs">
        <button type="button" class="${isLogin ? "active" : ""}" id="tab-login">Sign In</button>
        <button type="button" class="${!isLogin ? "active" : ""}" id="tab-register">Create Account</button>
      </div>
      <form id="auth-form">
        ${
          !isLogin
            ? `
          <div class="form-group"><label>Full Name *</label><input class="form-control" name="name" required placeholder="Your full name" /></div>
          <div class="form-group"><label>Phone Number</label><input class="form-control" name="phone" placeholder="+1 (555) 234-5678" /></div>
        `
            : ""
        }
        <div class="form-group"><label>Email Address *</label><input class="form-control" type="email" name="email" id="auth-email" required placeholder="you@example.com" /></div>
        <div class="form-group"><label>Password *</label><input class="form-control" type="password" name="password" id="auth-password" required minlength="6" placeholder="Minimum 6 characters" /></div>
        <button type="submit" class="btn btn-primary btn-block">${isLogin ? "Sign In" : "Create Account"}</button>
      </form>
      ${
        isLogin
          ? `
        <div class="demo-creds">
          <strong>Quick Demo Access:</strong>
          <div class="demo-creds-btns">
            <button type="button" class="btn btn-soft btn-xs" id="fill-customer">Customer Demo</button>
            <button type="button" class="btn btn-soft btn-xs" id="fill-admin">Admin Demo</button>
          </div>
        </div>
      `
          : ""
      }
    `);

    document.getElementById("tab-login").addEventListener("click", () => this.openAuthModal("login"));
    document.getElementById("tab-register").addEventListener("click", () => this.openAuthModal("register"));

    if (isLogin) {
      document.getElementById("fill-customer").addEventListener("click", () => {
        document.getElementById("auth-email").value = "sophia@example.com";
        document.getElementById("auth-password").value = "Customer@123";
      });
      document.getElementById("fill-admin").addEventListener("click", () => {
        document.getElementById("auth-email").value = "admin@ateliervera.com";
        document.getElementById("auth-password").value = "Admin@123";
      });
    }

    document.getElementById("auth-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = isLogin
          ? await API.post("/api/auth/login", { email: fd.get("email"), password: fd.get("password") })
          : await API.post("/api/auth/register", {
              name: fd.get("name"),
              phone: fd.get("phone"),
              email: fd.get("email"),
              password: fd.get("password"),
            });
        this.state.user = res.user;
        this.state.addresses = res.addresses || [];
        // Merge any guest cart items into account cart
        const guest = this.getGuestCart();
        if (guest.length) {
          await API.post("/api/cart/merge", { items: guest });
          this.saveGuestCart([]);
        }
        this.updateHeaderUI();
        await this.loadCart();
        UI.closeModal();
        UI.toast(res.message || "Signed in!", "success");
        if (this.state.user.role === "admin" && isLogin) {
          this.navigate("admin");
        } else {
          this.navigate(this.state.view === "checkout" ? "checkout" : this.state.view);
        }
      } catch (err) {
        UI.toast(err.message, "error");
      }
    });
  },
};

document.addEventListener("DOMContentLoaded", () => App.init());
