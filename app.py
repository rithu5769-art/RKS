import csv
import io
import json
import os
import re
import secrets
from functools import wraps

from flask import Flask, Response, jsonify, render_template, request, send_from_directory, session
from flask_cors import CORS
from werkzeug.security import check_password_hash, generate_password_hash
from werkzeug.utils import secure_filename

from db import (
    ALL_SIZES,
    BASE_DIR,
    CATEGORIES,
    ORDER_STATUSES,
    PAYMENT_METHODS,
    build_variant_stock,
    get_db,
    init_db,
    now_iso,
    serialize_order,
    serialize_product,
)

UPLOAD_DIR = os.path.join(BASE_DIR, "static", "uploads")
IMAGE_DIR = os.path.join(BASE_DIR, "static", "images")
ALLOWED_EXTENSIONS = {"png", "jpg", "jpeg", "webp"}

PROMO_CODES = {
    "VERA10": 0.10,
    "ATELIER15": 0.15,
    "WELCOME5": 0.05,
}
FREE_SHIPPING_THRESHOLD = 100.0
STANDARD_SHIPPING_FEE = 12.0


def create_app(test_config=None):
    app = Flask(__name__, template_folder="templates", static_folder="static")
    app.config.update(
        SECRET_KEY=os.environ.get("ATELIER_SECRET_KEY", "atelier-vera-secret-key-2026"),
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        MAX_CONTENT_LENGTH=6 * 1024 * 1024,
        DB_PATH=os.environ.get("ATELIER_DB_PATH", os.path.join(BASE_DIR, "store.db")),
    )
    if test_config:
        app.config.update(test_config)

    os.makedirs(UPLOAD_DIR, exist_ok=True)
    os.makedirs(IMAGE_DIR, exist_ok=True)
    CORS(app, supports_credentials=True)

    init_db(app.config["DB_PATH"])

    def db():
        return get_db(app.config["DB_PATH"])

    # ------------------------------------------------------------------
    # Auth Helpers
    # ------------------------------------------------------------------
    def get_current_user(conn=None):
        uid = session.get("user_id")
        if not uid:
            return None
        owns_conn = conn is None
        if owns_conn:
            conn = db()
        try:
            row = conn.execute(
                "SELECT id, name, email, phone, role, created_at FROM users WHERE id = ?",
                (uid,),
            ).fetchone()
            return dict(row) if row else None
        finally:
            if owns_conn:
                conn.close()

    def login_required(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            user = get_current_user()
            if not user:
                return jsonify({"error": "Authentication required. Please log in."}), 401
            return fn(user, *args, **kwargs)

        return wrapper

    def admin_required(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            user = get_current_user()
            if not user:
                return jsonify({"error": "Authentication required."}), 401
            if user["role"] != "admin":
                return jsonify({"error": "Admin privileges required."}), 403
            return fn(user, *args, **kwargs)

        return wrapper

    def allowed_file(filename):
        return "." in filename and filename.rsplit(".", 1)[1].lower() in ALLOWED_EXTENSIONS

    def sanitize_email(email):
        return (email or "").strip().lower()

    def valid_email(email):
        return bool(re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email or ""))

    def generate_order_number(conn):
        row = conn.execute("SELECT MAX(id) FROM orders").fetchone()
        next_num = (row[0] or 0) + 1001
        candidate = f"VR-2026-{next_num}"
        while conn.execute("SELECT 1 FROM orders WHERE order_number = ?", (candidate,)).fetchone():
            next_num += 1
            candidate = f"VR-2026-{next_num}"
        return candidate

    def calculate_totals(subtotal, promo_code=""):
        subtotal = round(max(0.0, float(subtotal)), 2)
        code = (promo_code or "").strip().upper()
        rate = PROMO_CODES.get(code, 0.0)
        discount = round(subtotal * rate, 2)
        after_discount = max(0.0, subtotal - discount)
        shipping_fee = 0.0 if (after_discount == 0 or after_discount >= FREE_SHIPPING_THRESHOLD) else STANDARD_SHIPPING_FEE
        total = round(after_discount + shipping_fee, 2)
        return {
            "subtotal": subtotal,
            "promo_code": code if rate > 0 else "",
            "discount_rate": rate,
            "discount": discount,
            "shipping_fee": shipping_fee,
            "free_shipping_threshold": FREE_SHIPPING_THRESHOLD,
            "total": total,
        }

    def get_variant_available(product_dict, size, color):
        vstock = product_dict.get("variant_stock") or {}
        key = f"{size}|{color}"
        if key in vstock:
            return int(vstock[key])
        return int(product_dict.get("stock") or 0)

    def fetch_cart_payload(conn, user_id, promo_code=""):
        rows = conn.execute(
            """SELECT c.id, c.product_id, c.size, c.color, c.quantity, c.custom_note,
                      p.name, p.sku, p.category, p.price, p.compare_at_price, p.image_url,
                      p.stock, p.variant_stock, p.sizes, p.colors, p.is_active
               FROM cart_items c
               JOIN products p ON p.id = c.product_id
               WHERE c.user_id = ?
               ORDER BY c.id DESC""",
            (user_id,),
        ).fetchall()
        items = []
        subtotal = 0.0
        for r in rows:
            d = dict(r)
            try:
                vstock = json.loads(d["variant_stock"]) if isinstance(d["variant_stock"], str) else (d["variant_stock"] or {})
            except Exception:
                vstock = {}
            available = get_variant_available({"stock": d["stock"], "variant_stock": vstock}, d["size"], d["color"])
            qty = min(int(d["quantity"]), max(available, 0)) if available > 0 else int(d["quantity"])
            line_total = round(float(d["price"]) * int(d["quantity"]), 2)
            subtotal += line_total
            items.append(
                {
                    "id": d["id"],
                    "product_id": d["product_id"],
                    "sku": d["sku"],
                    "name": d["name"],
                    "category": d["category"],
                    "price": round(float(d["price"]), 2),
                    "compare_at_price": round(float(d["compare_at_price"]), 2) if d["compare_at_price"] is not None else None,
                    "image_url": d["image_url"],
                    "size": d["size"],
                    "color": d["color"],
                    "quantity": int(d["quantity"]),
                    "custom_note": d["custom_note"] or "",
                    "available_stock": available,
                    "total_stock": int(d["stock"]),
                    "is_active": bool(d["is_active"]),
                    "line_total": line_total,
                    "in_stock": bool(d["is_active"]) and available >= int(d["quantity"]),
                }
            )
        totals = calculate_totals(subtotal, promo_code)
        totals["item_count"] = sum(i["quantity"] for i in items)
        return {"items": items, **totals}

    # ------------------------------------------------------------------
    # Frontend SPA & Meta Routes
    # ------------------------------------------------------------------
    @app.route("/")
    def index():
        return render_template("index.html")

    @app.route("/api/meta")
    def api_meta():
        return jsonify(
            {
                "brand": "Atelier Véra",
                "categories": CATEGORIES,
                "sizes": ALL_SIZES,
                "order_statuses": ORDER_STATUSES,
                "payment_methods": PAYMENT_METHODS,
                "free_shipping_threshold": FREE_SHIPPING_THRESHOLD,
                "standard_shipping_fee": STANDARD_SHIPPING_FEE,
                "promo_codes": [{"code": "VERA10", "label": "10% off your order"}, {"code": "ATELIER15", "label": "15% off seasonal edit"}],
            }
        )

    @app.route("/api/health")
    def api_health():
        return jsonify({"status": "ok"})

    # ------------------------------------------------------------------
    # Auth Endpoints
    # ------------------------------------------------------------------
    @app.route("/api/auth/me")
    def api_me():
        conn = db()
        try:
            user = get_current_user(conn)
            if not user:
                return jsonify({"user": None, "addresses": []})
            addresses = conn.execute(
                "SELECT * FROM addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC",
                (user["id"],),
            ).fetchall()
            return jsonify({"user": user, "addresses": [dict(a) for a in addresses]})
        finally:
            conn.close()

    @app.route("/api/auth/register", methods=["POST"])
    def api_register():
        data = request.get_json(silent=True) or {}
        name = (data.get("name") or "").strip()
        email = sanitize_email(data.get("email"))
        phone = (data.get("phone") or "").strip()
        password = data.get("password") or ""

        if len(name) < 2:
            return jsonify({"error": "Please enter your full name."}), 400
        if not valid_email(email):
            return jsonify({"error": "Please enter a valid email address."}), 400
        if len(password) < 6:
            return jsonify({"error": "Password must be at least 6 characters long."}), 400

        conn = db()
        try:
            if conn.execute("SELECT 1 FROM users WHERE email = ?", (email,)).fetchone():
                return jsonify({"error": "An account with this email already exists."}), 409
            uid = conn.execute(
                "INSERT INTO users (name, email, phone, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'customer', ?)",
                (name, email, phone, generate_password_hash(password), now_iso()),
            ).lastrowid
            conn.commit()
            session["user_id"] = uid
            user = get_current_user(conn)
            return jsonify({"user": user, "addresses": [], "message": "Account created successfully."}), 201
        finally:
            conn.close()

    @app.route("/api/auth/login", methods=["POST"])
    def api_login():
        data = request.get_json(silent=True) or {}
        email = sanitize_email(data.get("email"))
        password = data.get("password") or ""
        if not email or not password:
            return jsonify({"error": "Email and password are required."}), 400

        conn = db()
        try:
            row = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
            if not row or not check_password_hash(row["password_hash"], password):
                return jsonify({"error": "Invalid email or password."}), 401
            session["user_id"] = row["id"]
            user = {
                "id": row["id"],
                "name": row["name"],
                "email": row["email"],
                "phone": row["phone"],
                "role": row["role"],
                "created_at": row["created_at"],
            }
            addresses = conn.execute(
                "SELECT * FROM addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC",
                (row["id"],),
            ).fetchall()
            return jsonify({"user": user, "addresses": [dict(a) for a in addresses], "message": "Welcome back!"})
        finally:
            conn.close()

    @app.route("/api/auth/logout", methods=["POST"])
    def api_logout():
        session.clear()
        return jsonify({"message": "Logged out successfully."})

    @app.route("/api/auth/profile", methods=["PUT"])
    @login_required
    def api_update_profile(user):
        data = request.get_json(silent=True) or {}
        name = (data.get("name") or user["name"]).strip()
        email = sanitize_email(data.get("email") or user["email"])
        phone = (data.get("phone") if data.get("phone") is not None else user["phone"]).strip()
        if len(name) < 2:
            return jsonify({"error": "Name must be at least 2 characters."}), 400
        if not valid_email(email):
            return jsonify({"error": "Please provide a valid email address."}), 400

        conn = db()
        try:
            existing = conn.execute("SELECT id FROM users WHERE email = ? AND id != ?", (email, user["id"])).fetchone()
            if existing:
                return jsonify({"error": "That email is already linked to another account."}), 409
            conn.execute(
                "UPDATE users SET name = ?, email = ?, phone = ? WHERE id = ?",
                (name, email, phone, user["id"]),
            )
            conn.commit()
            updated = get_current_user(conn)
            return jsonify({"user": updated, "message": "Profile updated."})
        finally:
            conn.close()

    @app.route("/api/auth/password", methods=["PUT"])
    @login_required
    def api_change_password(user):
        data = request.get_json(silent=True) or {}
        current = data.get("current_password") or ""
        new_pw = data.get("new_password") or ""
        if len(new_pw) < 6:
            return jsonify({"error": "New password must be at least 6 characters."}), 400
        conn = db()
        try:
            row = conn.execute("SELECT password_hash FROM users WHERE id = ?", (user["id"],)).fetchone()
            if not row or not check_password_hash(row["password_hash"], current):
                return jsonify({"error": "Current password is incorrect."}), 400
            conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (generate_password_hash(new_pw), user["id"]))
            conn.commit()
            return jsonify({"message": "Password updated successfully."})
        finally:
            conn.close()

    # ------------------------------------------------------------------
    # Addresses Endpoints
    # ------------------------------------------------------------------
    @app.route("/api/addresses", methods=["GET"])
    @login_required
    def api_get_addresses(user):
        conn = db()
        try:
            rows = conn.execute(
                "SELECT * FROM addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC",
                (user["id"],),
            ).fetchall()
            return jsonify({"addresses": [dict(r) for r in rows]})
        finally:
            conn.close()

    @app.route("/api/addresses", methods=["POST"])
    @login_required
    def api_create_address(user):
        data = request.get_json(silent=True) or {}
        required = ["recipient_name", "phone", "line1", "city", "state", "postal_code"]
        for field in required:
            if not (data.get(field) or "").strip():
                return jsonify({"error": f"{field.replace('_', ' ').title()} is required."}), 400

        conn = db()
        try:
            is_default = 1 if data.get("is_default") else 0
            count = conn.execute("SELECT COUNT(*) FROM addresses WHERE user_id = ?", (user["id"],)).fetchone()[0]
            if count == 0:
                is_default = 1
            if is_default:
                conn.execute("UPDATE addresses SET is_default = 0 WHERE user_id = ?", (user["id"],))
            aid = conn.execute(
                """INSERT INTO addresses
                   (user_id, label, recipient_name, phone, line1, line2, city, state, postal_code, country, is_default, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    user["id"],
                    (data.get("label") or "Home").strip(),
                    data["recipient_name"].strip(),
                    data["phone"].strip(),
                    data["line1"].strip(),
                    (data.get("line2") or "").strip(),
                    data["city"].strip(),
                    data["state"].strip(),
                    data["postal_code"].strip(),
                    (data.get("country") or "United States").strip(),
                    is_default,
                    now_iso(),
                ),
            ).lastrowid
            conn.commit()
            rows = conn.execute(
                "SELECT * FROM addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC",
                (user["id"],),
            ).fetchall()
            return jsonify({"id": aid, "addresses": [dict(r) for r in rows], "message": "Address saved."}), 201
        finally:
            conn.close()

    @app.route("/api/addresses/<int:address_id>", methods=["PUT"])
    @login_required
    def api_update_address(user, address_id):
        data = request.get_json(silent=True) or {}
        conn = db()
        try:
            existing = conn.execute(
                "SELECT * FROM addresses WHERE id = ? AND user_id = ?", (address_id, user["id"])
            ).fetchone()
            if not existing:
                return jsonify({"error": "Address not found."}), 404
            is_default = 1 if data.get("is_default") else int(existing["is_default"])
            if data.get("is_default"):
                conn.execute("UPDATE addresses SET is_default = 0 WHERE user_id = ?", (user["id"],))
            conn.execute(
                """UPDATE addresses
                   SET label=?, recipient_name=?, phone=?, line1=?, line2=?, city=?, state=?, postal_code=?, country=?, is_default=?
                   WHERE id=? AND user_id=?""",
                (
                    (data.get("label") or existing["label"]).strip(),
                    (data.get("recipient_name") or existing["recipient_name"]).strip(),
                    (data.get("phone") or existing["phone"]).strip(),
                    (data.get("line1") or existing["line1"]).strip(),
                    (data.get("line2") if data.get("line2") is not None else existing["line2"]).strip(),
                    (data.get("city") or existing["city"]).strip(),
                    (data.get("state") or existing["state"]).strip(),
                    (data.get("postal_code") or existing["postal_code"]).strip(),
                    (data.get("country") or existing["country"]).strip(),
                    is_default,
                    address_id,
                    user["id"],
                ),
            )
            conn.commit()
            rows = conn.execute(
                "SELECT * FROM addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC",
                (user["id"],),
            ).fetchall()
            return jsonify({"addresses": [dict(r) for r in rows], "message": "Address updated."})
        finally:
            conn.close()

    @app.route("/api/addresses/<int:address_id>", methods=["DELETE"])
    @login_required
    def api_delete_address(user, address_id):
        conn = db()
        try:
            cur = conn.execute("DELETE FROM addresses WHERE id = ? AND user_id = ?", (address_id, user["id"]))
            if cur.rowcount == 0:
                return jsonify({"error": "Address not found."}), 404
            conn.commit()
            rows = conn.execute(
                "SELECT * FROM addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC",
                (user["id"],),
            ).fetchall()
            return jsonify({"addresses": [dict(r) for r in rows], "message": "Address removed."})
        finally:
            conn.close()

    # ------------------------------------------------------------------
    # Public Product Catalog Endpoints
    # ------------------------------------------------------------------
    @app.route("/api/products", methods=["GET"])
    def api_list_products():
        search = (request.args.get("search") or "").strip().lower()
        category = (request.args.get("category") or "").strip()
        collection = (request.args.get("collection") or "").strip()
        size = (request.args.get("size") or "").strip().upper()
        color = (request.args.get("color") or "").strip().lower()
        min_price = request.args.get("min_price", type=float)
        max_price = request.args.get("max_price", type=float)
        sort = (request.args.get("sort") or "featured").strip()
        in_stock_only = request.args.get("in_stock") == "1"

        conn = db()
        try:
            rows = conn.execute("SELECT * FROM products WHERE is_active = 1 ORDER BY id DESC").fetchall()
            items = [serialize_product(r) for r in rows]

            if category and category.lower() != "all":
                items = [p for p in items if p["category"].lower() == category.lower()]
            if collection:
                items = [p for p in items if any(t.lower() == collection.lower() for t in p["collection_tags"])]
            if search:
                items = [
                    p for p in items
                    if search in p["name"].lower()
                    or search in p["description"].lower()
                    or search in p["category"].lower()
                    or search in p["sku"].lower()
                    or any(search in (c.get("name", "").lower()) for c in p["colors"])
                    or any(search in t.lower() for t in p["collection_tags"])
                ]
            if size:
                items = [p for p in items if size in [s.upper() for s in p["sizes"]]]
            if color:
                items = [p for p in items if any(color in c.get("name", "").lower() for c in p["colors"])]
            if min_price is not None:
                items = [p for p in items if p["price"] >= min_price]
            if max_price is not None:
                items = [p for p in items if p["price"] <= max_price]
            if in_stock_only:
                items = [p for p in items if p["stock"] > 0]

            if sort == "price_asc":
                items.sort(key=lambda p: p["price"])
            elif sort == "price_desc":
                items.sort(key=lambda p: p["price"], reverse=True)
            elif sort == "newest":
                items.sort(key=lambda p: p["created_at"], reverse=True)
            elif sort == "popular":
                items.sort(key=lambda p: (p.get("review_count", 0), p.get("rating", 0)), reverse=True)
            else:
                items.sort(key=lambda p: (1 if "Trending" in p["collection_tags"] else 0, p.get("review_count", 0)), reverse=True)

            # Collect unique color options for filters
            all_colors = sorted({c["name"] for p in items for c in p["colors"] if c.get("name")})
            return jsonify({"products": items, "total": len(items), "available_colors": all_colors})
        finally:
            conn.close()

    @app.route("/api/products/<int:product_id>", methods=["GET"])
    def api_get_product(product_id):
        conn = db()
        try:
            row = conn.execute("SELECT * FROM products WHERE id = ? AND is_active = 1", (product_id,)).fetchone()
            if not row:
                return jsonify({"error": "Product not found."}), 404
            product = serialize_product(row)
            related_rows = conn.execute(
                "SELECT * FROM products WHERE is_active = 1 AND category = ? AND id != ? LIMIT 4",
                (product["category"], product_id),
            ).fetchall()
            return jsonify({"product": product, "related": [serialize_product(r) for r in related_rows]})
        finally:
            conn.close()

    # ------------------------------------------------------------------
    # Cart Endpoints (authenticated persistent cart)
    # ------------------------------------------------------------------
    @app.route("/api/cart", methods=["GET"])
    @login_required
    def api_get_cart(user):
        promo = request.args.get("promo_code") or ""
        conn = db()
        try:
            return jsonify(fetch_cart_payload(conn, user["id"], promo))
        finally:
            conn.close()

    @app.route("/api/cart/items", methods=["POST"])
    @login_required
    def api_add_cart_item(user):
        data = request.get_json(silent=True) or {}
        product_id = data.get("product_id")
        size = (data.get("size") or "").strip().upper()
        color = (data.get("color") or "").strip()
        custom_note = (data.get("custom_note") or "").strip()[:200]
        try:
            quantity = int(data.get("quantity", 1))
        except (TypeError, ValueError):
            quantity = 1

        if not product_id or quantity < 1:
            return jsonify({"error": "Valid product and quantity are required."}), 400

        conn = db()
        try:
            prow = conn.execute("SELECT * FROM products WHERE id = ? AND is_active = 1", (product_id,)).fetchone()
            if not prow:
                return jsonify({"error": "Product not found."}), 404
            product = serialize_product(prow)
            if not size:
                size = product["sizes"][0] if product["sizes"] else "M"
            if not color:
                color = product["colors"][0]["name"] if product["colors"] else "Default"
            if size not in product["sizes"]:
                return jsonify({"error": f"Size '{size}' is not available for this item."}), 400
            valid_colors = [c["name"] for c in product["colors"]]
            if valid_colors and color not in valid_colors:
                return jsonify({"error": f"Color '{color}' is not available for this item."}), 400

            available = get_variant_available(product, size, color)
            existing = conn.execute(
                """SELECT id, quantity FROM cart_items
                   WHERE user_id = ? AND product_id = ? AND size = ? AND color = ? AND custom_note = ?""",
                (user["id"], product_id, size, color, custom_note),
            ).fetchone()
            desired_qty = quantity + (existing["quantity"] if existing else 0)
            if available <= 0:
                return jsonify({"error": f"{product['name']} ({size} / {color}) is currently out of stock."}), 400
            if desired_qty > available:
                return jsonify({"error": f"Only {available} unit(s) available for {size} / {color}."}), 400

            if existing:
                conn.execute("UPDATE cart_items SET quantity = ? WHERE id = ?", (desired_qty, existing["id"]))
            else:
                conn.execute(
                    """INSERT INTO cart_items (user_id, product_id, size, color, quantity, custom_note, created_at)
                       VALUES (?, ?, ?, ?, ?, ?, ?)""",
                    (user["id"], product_id, size, color, desired_qty, custom_note, now_iso()),
                )
            conn.commit()
            payload = fetch_cart_payload(conn, user["id"])
            payload["message"] = f"Added {product['name']} to your bag."
            return jsonify(payload), 201
        finally:
            conn.close()

    @app.route("/api/cart/items/<int:item_id>", methods=["PUT"])
    @login_required
    def api_update_cart_item(user, item_id):
        data = request.get_json(silent=True) or {}
        try:
            quantity = int(data.get("quantity", 1))
        except (TypeError, ValueError):
            return jsonify({"error": "Invalid quantity."}), 400

        conn = db()
        try:
            existing = conn.execute(
                "SELECT * FROM cart_items WHERE id = ? AND user_id = ?", (item_id, user["id"])
            ).fetchone()
            if not existing:
                return jsonify({"error": "Cart item not found."}), 404
            if quantity <= 0:
                conn.execute("DELETE FROM cart_items WHERE id = ?", (item_id,))
            else:
                prow = conn.execute("SELECT * FROM products WHERE id = ?", (existing["product_id"],)).fetchone()
                if not prow:
                    conn.execute("DELETE FROM cart_items WHERE id = ?", (item_id,))
                else:
                    product = serialize_product(prow)
                    available = get_variant_available(product, existing["size"], existing["color"])
                    if quantity > available:
                        return jsonify({"error": f"Only {available} unit(s) available for this selection."}), 400
                    conn.execute("UPDATE cart_items SET quantity = ? WHERE id = ?", (quantity, item_id))
            conn.commit()
            return jsonify(fetch_cart_payload(conn, user["id"], data.get("promo_code", "")))
        finally:
            conn.close()

    @app.route("/api/cart/items/<int:item_id>", methods=["DELETE"])
    @login_required
    def api_delete_cart_item(user, item_id):
        conn = db()
        try:
            conn.execute("DELETE FROM cart_items WHERE id = ? AND user_id = ?", (item_id, user["id"]))
            conn.commit()
            payload = fetch_cart_payload(conn, user["id"])
            payload["message"] = "Item removed from bag."
            return jsonify(payload)
        finally:
            conn.close()

    @app.route("/api/cart/merge", methods=["POST"])
    @login_required
    def api_merge_cart(user):
        data = request.get_json(silent=True) or {}
        guest_items = data.get("items") or []
        conn = db()
        try:
            for item in guest_items:
                pid = item.get("product_id")
                if not pid:
                    continue
                prow = conn.execute("SELECT * FROM products WHERE id = ? AND is_active = 1", (pid,)).fetchone()
                if not prow:
                    continue
                product = serialize_product(prow)
                size = (item.get("size") or (product["sizes"][0] if product["sizes"] else "M")).upper()
                color = item.get("color") or (product["colors"][0]["name"] if product["colors"] else "Default")
                note = (item.get("custom_note") or "").strip()[:200]
                qty = max(1, int(item.get("quantity") or 1))
                avail = get_variant_available(product, size, color)
                if avail <= 0:
                    continue
                existing = conn.execute(
                    """SELECT id, quantity FROM cart_items
                       WHERE user_id = ? AND product_id = ? AND size = ? AND color = ? AND custom_note = ?""",
                    (user["id"], pid, size, color, note),
                ).fetchone()
                if existing:
                    new_qty = min(existing["quantity"] + qty, avail)
                    conn.execute("UPDATE cart_items SET quantity = ? WHERE id = ?", (new_qty, existing["id"]))
                else:
                    conn.execute(
                        """INSERT INTO cart_items (user_id, product_id, size, color, quantity, custom_note, created_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?)""",
                        (user["id"], pid, size, color, min(qty, avail), note, now_iso()),
                    )
            conn.commit()
            return jsonify(fetch_cart_payload(conn, user["id"]))
        finally:
            conn.close()

    @app.route("/api/cart/clear", methods=["DELETE"])
    @login_required
    def api_clear_cart(user):
        conn = db()
        try:
            conn.execute("DELETE FROM cart_items WHERE user_id = ?", (user["id"],))
            conn.commit()
            return jsonify(fetch_cart_payload(conn, user["id"]))
        finally:
            conn.close()

    @app.route("/api/promo/validate", methods=["POST"])
    def api_validate_promo():
        data = request.get_json(silent=True) or {}
        code = (data.get("code") or "").strip().upper()
        subtotal = float(data.get("subtotal") or 0)
        if code not in PROMO_CODES:
            return jsonify({"valid": False, "error": "Invalid promo code. Try VERA10 or ATELIER15."}), 400
        return jsonify({"valid": True, **calculate_totals(subtotal, code)})

    # ------------------------------------------------------------------
    # Orders & Order Tracking Endpoints
    # ------------------------------------------------------------------
    @app.route("/api/orders", methods=["POST"])
    def api_create_order():
        data = request.get_json(silent=True) or {}
        customer_name = (data.get("customer_name") or "").strip()
        customer_phone = (data.get("customer_phone") or "").strip()
        customer_email = sanitize_email(data.get("customer_email") or "")
        payment_method = (data.get("payment_method") or "Cash on Delivery").strip()
        promo_code = (data.get("promo_code") or "").strip().upper()
        notes = (data.get("notes") or "").strip()[:400]
        addr = data.get("shipping_address") or {}

        if len(customer_name) < 2:
            return jsonify({"error": "Customer name is required."}), 400
        if len(customer_phone) < 6:
            return jsonify({"error": "A valid phone number is required."}), 400
        if payment_method not in PAYMENT_METHODS:
            return jsonify({"error": "Invalid payment method selected."}), 400
        if not isinstance(addr, dict):
            return jsonify({"error": "Delivery address is required."}), 400
        for req in ("line1", "city", "postal_code"):
            if not (addr.get(req) or "").strip():
                return jsonify({"error": f"Delivery address {req.replace('_', ' ')} is required."}), 400

        clean_addr = {
            "line1": addr.get("line1", "").strip(),
            "line2": addr.get("line2", "").strip(),
            "city": addr.get("city", "").strip(),
            "state": addr.get("state", "").strip(),
            "postal_code": addr.get("postal_code", "").strip(),
            "country": (addr.get("country") or "United States").strip(),
        }

        conn = db()
        try:
            user = get_current_user(conn)
            if user and not customer_email:
                customer_email = user["email"]

            # Pull items from server cart if logged in & no explicit items override, else validate client items
            raw_items = data.get("items")
            if user and not raw_items:
                cart_rows = conn.execute(
                    "SELECT product_id, size, color, quantity, custom_note FROM cart_items WHERE user_id = ?",
                    (user["id"],),
                ).fetchall()
                raw_items = [dict(r) for r in cart_rows]

            if not raw_items:
                return jsonify({"error": "Your shopping bag is empty."}), 400

            conn.execute("BEGIN IMMEDIATE;")
            verified_items = []
            subtotal = 0.0
            for item in raw_items:
                pid = item.get("product_id")
                qty = int(item.get("quantity") or 0)
                if not pid or qty < 1:
                    conn.rollback()
                    return jsonify({"error": "Invalid item or quantity in order."}), 400
                prow = conn.execute("SELECT * FROM products WHERE id = ? AND is_active = 1", (pid,)).fetchone()
                if not prow:
                    conn.rollback()
                    return jsonify({"error": "One of the selected items is no longer available."}), 400
                product = serialize_product(prow)
                size = (item.get("size") or (product["sizes"][0] if product["sizes"] else "M")).upper()
                color = item.get("color") or (product["colors"][0]["name"] if product["colors"] else "Default")
                custom_note = (item.get("custom_note") or "").strip()[:200]

                vstock = dict(product["variant_stock"] or {})
                key = f"{size}|{color}"
                avail = int(vstock[key]) if key in vstock else int(product["stock"])
                if qty > avail or qty > int(product["stock"]):
                    conn.rollback()
                    return jsonify(
                        {"error": f"Insufficient stock for {product['name']} ({size} / {color}). Only {min(avail, product['stock'])} left."}
                    ), 400

                # Decrement stock
                if key in vstock:
                    vstock[key] = max(0, int(vstock[key]) - qty)
                new_total_stock = max(0, int(product["stock"]) - qty)
                conn.execute(
                    "UPDATE products SET stock = ?, variant_stock = ?, updated_at = ? WHERE id = ?",
                    (new_total_stock, json.dumps(vstock), now_iso(), product["id"]),
                )

                unit_price = round(float(product["price"]), 2)
                line_total = round(unit_price * qty, 2)
                subtotal += line_total
                verified_items.append(
                    (product, size, color, custom_note, unit_price, qty, line_total)
                )

            totals = calculate_totals(subtotal, promo_code)
            order_number = generate_order_number(conn)
            ts = now_iso()

            payment_status = "Paid" if payment_method == "Online Payment" else "Pending"
            payment_ref = f"PAY-{secrets.token_hex(3).upper()}" if payment_method == "Online Payment" else ""
            initial_status = "Confirmed" if payment_method == "Online Payment" else "Pending"

            oid = conn.execute(
                """INSERT INTO orders
                   (order_number, user_id, customer_name, customer_email, customer_phone, shipping_address,
                    payment_method, payment_status, payment_reference, promo_code, subtotal, discount,
                    shipping_fee, total, status, notes, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    order_number,
                    user["id"] if user else None,
                    customer_name,
                    customer_email,
                    customer_phone,
                    json.dumps(clean_addr),
                    payment_method,
                    payment_status,
                    payment_ref,
                    totals["promo_code"],
                    totals["subtotal"],
                    totals["discount"],
                    totals["shipping_fee"],
                    totals["total"],
                    initial_status,
                    notes,
                    ts,
                    ts,
                ),
            ).lastrowid

            for product, size, color, custom_note, unit_price, qty, line_total in verified_items:
                conn.execute(
                    """INSERT INTO order_items
                       (order_id, product_id, product_name, product_image, category, size, color,
                        custom_note, unit_price, quantity, line_total)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        oid,
                        product["id"],
                        product["name"],
                        product["image_url"],
                        product["category"],
                        size,
                        color,
                        custom_note,
                        unit_price,
                        qty,
                        line_total,
                    ),
                )

            conn.execute(
                "INSERT INTO order_status_history (order_id, status, note, created_at) VALUES (?, ?, ?, ?)",
                (oid, "Pending", f"Order placed via {payment_method}.", ts),
            )
            if initial_status == "Confirmed":
                conn.execute(
                    "INSERT INTO order_status_history (order_id, status, note, created_at) VALUES (?, ?, ?, ?)",
                    (oid, "Confirmed", f"Online payment verified ({payment_ref}).", ts),
                )

            if user:
                conn.execute("DELETE FROM cart_items WHERE user_id = ?", (user["id"],))
                # Optionally save address if user checked save_address
                if data.get("save_address"):
                    existing_count = conn.execute("SELECT COUNT(*) FROM addresses WHERE user_id = ?", (user["id"],)).fetchone()[0]
                    conn.execute(
                        """INSERT INTO addresses
                           (user_id, label, recipient_name, phone, line1, line2, city, state, postal_code, country, is_default, created_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                        (
                            user["id"],
                            "Delivery",
                            customer_name,
                            customer_phone,
                            clean_addr["line1"],
                            clean_addr["line2"],
                            clean_addr["city"],
                            clean_addr["state"],
                            clean_addr["postal_code"],
                            clean_addr["country"],
                            1 if existing_count == 0 else 0,
                            ts,
                        ),
                    )

            conn.commit()
            row = conn.execute("SELECT * FROM orders WHERE id = ?", (oid,)).fetchone()
            return jsonify({"order": serialize_order(conn, row), "message": "Order confirmed! Thank you for shopping with Atelier Véra."}), 201
        except Exception as exc:
            conn.rollback()
            return jsonify({"error": f"Could not place order: {str(exc)}"}), 500
        finally:
            conn.close()

    @app.route("/api/orders", methods=["GET"])
    @login_required
    def api_my_orders(user):
        conn = db()
        try:
            rows = conn.execute(
                "SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC",
                (user["id"],),
            ).fetchall()
            return jsonify({"orders": [serialize_order(conn, r) for r in rows]})
        finally:
            conn.close()

    @app.route("/api/orders/track/<order_number>", methods=["GET"])
    def api_track_order(order_number):
        conn = db()
        try:
            row = conn.execute(
                "SELECT * FROM orders WHERE UPPER(order_number) = UPPER(?)",
                (order_number.strip(),),
            ).fetchone()
            if not row:
                return jsonify({"error": "No order found with that order number."}), 404
            user = get_current_user(conn)
            phone = (request.args.get("phone") or "").strip()
            # Allow logged-in owner, admin, or guest who matches last 4 phone digits
            is_owner = user and (user["role"] == "admin" or row["user_id"] == user["id"])
            if not is_owner and phone:
                digits_req = re.sub(r"\D", "", phone)
                digits_ord = re.sub(r"\D", "", row["customer_phone"])
                if not digits_req or not digits_ord.endswith(digits_req[-4:]):
                    return jsonify({"error": "Phone number does not match this order."}), 403
            return jsonify({"order": serialize_order(conn, row)})
        finally:
            conn.close()

    # ------------------------------------------------------------------
    # Admin Endpoints
    # ------------------------------------------------------------------
    @app.route("/api/admin/upload-image", methods=["POST"])
    @admin_required
    def api_admin_upload_image(user):
        if "image" not in request.files:
            return jsonify({"error": "No image file provided."}), 400
        file = request.files["image"]
        if not file or not file.filename:
            return jsonify({"error": "No file selected."}), 400
        if not allowed_file(file.filename):
            return jsonify({"error": "Unsupported file type. Use PNG, JPG, JPEG, or WEBP."}), 400
        ext = file.filename.rsplit(".", 1)[1].lower()
        safe_name = secure_filename(f"prod-{secrets.token_hex(6)}.{ext}")
        dest = os.path.join(UPLOAD_DIR, safe_name)
        file.save(dest)
        return jsonify({"image_url": f"/static/uploads/{safe_name}"}), 201

    @app.route("/api/admin/products", methods=["GET"])
    @admin_required
    def api_admin_list_products(user):
        conn = db()
        try:
            rows = conn.execute("SELECT * FROM products ORDER BY id DESC").fetchall()
            return jsonify({"products": [serialize_product(r) for r in rows]})
        finally:
            conn.close()

    def _parse_product_payload(data, existing=None):
        name = (data.get("name") or (existing["name"] if existing else "")).strip()
        category = (data.get("category") or (existing["category"] if existing else "")).strip()
        description = (data.get("description") or (existing["description"] if existing else "")).strip()
        fabric_care = (data.get("fabric_care") if data.get("fabric_care") is not None else (existing["fabric_care"] if existing else "")).strip()
        image_url = (data.get("image_url") or (existing["image_url"] if existing else "/static/images/women-dress.jpg")).strip()
        sku = (data.get("sku") or (existing["sku"] if existing else f"VR-{secrets.token_hex(3).upper()}")).strip().upper()

        if len(name) < 2:
            return None, "Product name is required."
        if category not in CATEGORIES:
            return None, f"Category must be one of: {', '.join(CATEGORIES)}."
        try:
            price = round(float(data.get("price", existing["price"] if existing else 0)), 2)
        except (TypeError, ValueError):
            return None, "Valid numeric price is required."
        if price <= 0:
            return None, "Price must be greater than zero."

        compare_raw = data.get("compare_at_price")
        compare_at_price = None
        if compare_raw not in (None, "", "null"):
            try:
                compare_at_price = round(float(compare_raw), 2)
            except (TypeError, ValueError):
                return None, "Invalid compare-at price."
        elif existing and "compare_at_price" not in data:
            compare_at_price = existing["compare_at_price"]

        sizes = data.get("sizes")
        if sizes is None:
            sizes = json.loads(existing["sizes"]) if existing else ["S", "M", "L", "XL"]
        sizes = [s.strip().upper() for s in sizes if s.strip().upper() in ALL_SIZES]
        if not sizes:
            return None, "Select at least one size (XS–XXL)."

        colors = data.get("colors")
        if colors is None:
            colors = json.loads(existing["colors"]) if existing else [{"name": "Ivory", "hex": "#F1ECE3"}]
        cleaned_colors = []
        for c in colors:
            if isinstance(c, dict) and c.get("name", "").strip():
                hex_val = (c.get("hex") or "#141414").strip()
                if not re.match(r"^#[0-9a-fA-F]{3,6}$", hex_val):
                    hex_val = "#141414"
                cleaned_colors.append({"name": c["name"].strip(), "hex": hex_val})
            elif isinstance(c, str) and c.strip():
                cleaned_colors.append({"name": c.strip(), "hex": "#141414"})
        if not cleaned_colors:
            cleaned_colors = [{"name": "Classic Black", "hex": "#141414"}]

        collection_tags = data.get("collection_tags")
        if collection_tags is None:
            collection_tags = json.loads(existing["collection_tags"]) if existing else []
        valid_tags = {"Trending", "New Arrival", "Popular"}
        collection_tags = [t for t in collection_tags if t in valid_tags]

        try:
            stock = max(0, int(data.get("stock", existing["stock"] if existing else 0)))
        except (TypeError, ValueError):
            return None, "Stock must be a whole number."

        variant_stock = data.get("variant_stock")
        if isinstance(variant_stock, dict) and variant_stock:
            cleaned_vs = {str(k): max(0, int(v)) for k, v in variant_stock.items()}
            # If user explicitly supplied per-variant stock, sync total stock to sum
            if data.get("sync_stock_from_variants"):
                stock = sum(cleaned_vs.values())
        else:
            cleaned_vs = build_variant_stock(sizes, cleaned_colors, stock)

        is_active = 1 if data.get("is_active", True if not existing else bool(existing["is_active"])) else 0

        return {
            "sku": sku,
            "name": name,
            "category": category,
            "collection_tags": json.dumps(collection_tags),
            "description": description or f"Refined {category.lower()} piece crafted by Atelier Véra.",
            "fabric_care": fabric_care,
            "price": price,
            "compare_at_price": compare_at_price,
            "sizes": json.dumps(sizes),
            "colors": json.dumps(cleaned_colors),
            "stock": stock,
            "variant_stock": json.dumps(cleaned_vs),
            "image_url": image_url,
            "gallery_urls": json.dumps([image_url]),
            "is_active": is_active,
        }, None

    @app.route("/api/admin/products", methods=["POST"])
    @admin_required
    def api_admin_create_product(user):
        data = request.get_json(silent=True) or {}
        payload, err = _parse_product_payload(data)
        if err:
            return jsonify({"error": err}), 400
        conn = db()
        try:
            if conn.execute("SELECT 1 FROM products WHERE sku = ?", (payload["sku"],)).fetchone():
                payload["sku"] = f"{payload['sku']}-{secrets.token_hex(2).upper()}"
            ts = now_iso()
            pid = conn.execute(
                """INSERT INTO products
                   (sku, name, category, collection_tags, description, fabric_care, price, compare_at_price,
                    sizes, colors, stock, variant_stock, image_url, gallery_urls, is_active, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    payload["sku"],
                    payload["name"],
                    payload["category"],
                    payload["collection_tags"],
                    payload["description"],
                    payload["fabric_care"],
                    payload["price"],
                    payload["compare_at_price"],
                    payload["sizes"],
                    payload["colors"],
                    payload["stock"],
                    payload["variant_stock"],
                    payload["image_url"],
                    payload["gallery_urls"],
                    payload["is_active"],
                    ts,
                    ts,
                ),
            ).lastrowid
            conn.commit()
            row = conn.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
            return jsonify({"product": serialize_product(row), "message": "Product created successfully."}), 201
        finally:
            conn.close()

    @app.route("/api/admin/products/<int:product_id>", methods=["PUT"])
    @admin_required
    def api_admin_update_product(user, product_id):
        data = request.get_json(silent=True) or {}
        conn = db()
        try:
            existing = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
            if not existing:
                return jsonify({"error": "Product not found."}), 404
            payload, err = _parse_product_payload(data, existing=existing)
            if err:
                return jsonify({"error": err}), 400
            dup = conn.execute("SELECT id FROM products WHERE sku = ? AND id != ?", (payload["sku"], product_id)).fetchone()
            if dup:
                return jsonify({"error": f"SKU '{payload['sku']}' is already used by another product."}), 409
            conn.execute(
                """UPDATE products
                   SET sku=?, name=?, category=?, collection_tags=?, description=?, fabric_care=?,
                       price=?, compare_at_price=?, sizes=?, colors=?, stock=?, variant_stock=?,
                       image_url=?, gallery_urls=?, is_active=?, updated_at=?
                   WHERE id=?""",
                (
                    payload["sku"],
                    payload["name"],
                    payload["category"],
                    payload["collection_tags"],
                    payload["description"],
                    payload["fabric_care"],
                    payload["price"],
                    payload["compare_at_price"],
                    payload["sizes"],
                    payload["colors"],
                    payload["stock"],
                    payload["variant_stock"],
                    payload["image_url"],
                    payload["gallery_urls"],
                    payload["is_active"],
                    now_iso(),
                    product_id,
                ),
            )
            conn.commit()
            row = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
            return jsonify({"product": serialize_product(row), "message": "Product updated successfully."})
        finally:
            conn.close()

    @app.route("/api/admin/products/<int:product_id>", methods=["DELETE"])
    @admin_required
    def api_admin_delete_product(user, product_id):
        conn = db()
        try:
            cur = conn.execute("DELETE FROM products WHERE id = ?", (product_id,))
            if cur.rowcount == 0:
                return jsonify({"error": "Product not found."}), 404
            conn.commit()
            return jsonify({"message": "Product deleted."})
        finally:
            conn.close()

    @app.route("/api/admin/orders", methods=["GET"])
    @admin_required
    def api_admin_list_orders(user):
        status_filter = (request.args.get("status") or "").strip()
        search = (request.args.get("search") or "").strip().lower()
        conn = db()
        try:
            rows = conn.execute("SELECT * FROM orders ORDER BY id DESC").fetchall()
            orders = [serialize_order(conn, r) for r in rows]
            if status_filter and status_filter.lower() != "all":
                orders = [o for o in orders if o["status"].lower() == status_filter.lower()]
            if search:
                orders = [
                    o for o in orders
                    if search in o["order_number"].lower()
                    or search in o["customer_name"].lower()
                    or search in (o["customer_email"] or "").lower()
                    or search in o["customer_phone"].lower()
                ]
            return jsonify({"orders": orders})
        finally:
            conn.close()

    @app.route("/api/admin/orders/<int:order_id>/status", methods=["PUT"])
    @admin_required
    def api_admin_update_order_status(user, order_id):
        data = request.get_json(silent=True) or {}
        new_status = (data.get("status") or "").strip()
        note = (data.get("note") or f"Status updated to {new_status} by admin.").strip()[:300]
        if new_status not in ORDER_STATUSES:
            return jsonify({"error": f"Invalid status. Must be one of: {', '.join(ORDER_STATUSES)}."}), 400

        conn = db()
        try:
            existing = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
            if not existing:
                return jsonify({"error": "Order not found."}), 404
            ts = now_iso()
            payment_status = existing["payment_status"]
            if new_status == "Delivered" and existing["payment_method"] == "Cash on Delivery":
                payment_status = "Paid"
            conn.execute(
                "UPDATE orders SET status = ?, payment_status = ?, updated_at = ? WHERE id = ?",
                (new_status, payment_status, ts, order_id),
            )
            conn.execute(
                "INSERT INTO order_status_history (order_id, status, note, created_at) VALUES (?, ?, ?, ?)",
                (order_id, new_status, note, ts),
            )
            conn.commit()
            row = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
            return jsonify({"order": serialize_order(conn, row), "message": f"Order marked as {new_status}."})
        finally:
            conn.close()

    @app.route("/api/admin/customers", methods=["GET"])
    @admin_required
    def api_admin_customers(user):
        conn = db()
        try:
            rows = conn.execute(
                """SELECT u.id, u.name, u.email, u.phone, u.role, u.created_at,
                          (SELECT COUNT(*) FROM addresses a WHERE a.user_id = u.id) AS address_count,
                          (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) AS order_count,
                          (SELECT COALESCE(SUM(o.total), 0) FROM orders o WHERE o.user_id = u.id AND o.status != 'Cancelled') AS total_spent
                   FROM users u
                   WHERE u.role = 'customer'
                   ORDER BY total_spent DESC, u.id DESC"""
            ).fetchall()
            customers = []
            for r in rows:
                d = dict(r)
                d["total_spent"] = round(float(d["total_spent"] or 0), 2)
                customers.append(d)
            return jsonify({"customers": customers})
        finally:
            conn.close()

    @app.route("/api/admin/reports", methods=["GET"])
    @admin_required
    def api_admin_reports(user):
        conn = db()
        try:
            orders = conn.execute("SELECT * FROM orders").fetchall()
            active_orders = [o for o in orders if o["status"] != "Cancelled"]
            total_revenue = round(sum(float(o["total"]) for o in active_orders), 2)
            total_orders = len(orders)
            delivered_orders = sum(1 for o in orders if o["status"] == "Delivered")
            avg_order_value = round(total_revenue / len(active_orders), 2) if active_orders else 0.0
            customer_count = conn.execute("SELECT COUNT(*) FROM users WHERE role = 'customer'").fetchone()[0]
            product_count = conn.execute("SELECT COUNT(*) FROM products").fetchone()[0]
            low_stock_rows = conn.execute(
                "SELECT id, sku, name, category, stock, price, image_url FROM products WHERE stock <= 15 ORDER BY stock ASC LIMIT 8"
            ).fetchall()

            status_counts = {s: 0 for s in ORDER_STATUSES}
            payment_breakdown = {"Cash on Delivery": 0.0, "Online Payment": 0.0}
            for o in orders:
                status_counts[o["status"]] = status_counts.get(o["status"], 0) + 1
                if o["status"] != "Cancelled":
                    payment_breakdown[o["payment_method"]] = round(
                        payment_breakdown.get(o["payment_method"], 0.0) + float(o["total"]), 2
                    )

            cat_rows = conn.execute(
                """SELECT oi.category, SUM(oi.line_total) AS revenue, SUM(oi.quantity) AS units
                   FROM order_items oi
                   JOIN orders o ON o.id = oi.order_id
                   WHERE o.status != 'Cancelled'
                   GROUP BY oi.category
                   ORDER BY revenue DESC"""
            ).fetchall()
            revenue_by_category = [
                {"category": r["category"], "revenue": round(float(r["revenue"] or 0), 2), "units": int(r["units"] or 0)}
                for r in cat_rows
            ]

            top_rows = conn.execute(
                """SELECT oi.product_id, oi.product_name, oi.category, oi.product_image,
                          SUM(oi.quantity) AS units_sold, SUM(oi.line_total) AS revenue
                   FROM order_items oi
                   JOIN orders o ON o.id = oi.order_id
                   WHERE o.status != 'Cancelled'
                   GROUP BY oi.product_name, oi.category
                   ORDER BY revenue DESC
                   LIMIT 6"""
            ).fetchall()
            top_products = [
                {
                    "product_id": r["product_id"],
                    "product_name": r["product_name"],
                    "category": r["category"],
                    "product_image": r["product_image"],
                    "units_sold": int(r["units_sold"] or 0),
                    "revenue": round(float(r["revenue"] or 0), 2),
                }
                for r in top_rows
            ]

            # Timeline revenue grouped by date
            date_map = {}
            for o in active_orders:
                day = (o["created_at"] or "")[:10]
                if day:
                    date_map[day] = round(date_map.get(day, 0.0) + float(o["total"]), 2)
            revenue_timeline = [{"date": k, "revenue": v} for k, v in sorted(date_map.items())]

            recent_rows = conn.execute("SELECT * FROM orders ORDER BY id DESC LIMIT 5").fetchall()
            recent_orders = [serialize_order(conn, r) for r in recent_rows]

            return jsonify(
                {
                    "kpis": {
                        "total_revenue": total_revenue,
                        "total_orders": total_orders,
                        "delivered_orders": delivered_orders,
                        "avg_order_value": avg_order_value,
                        "customer_count": customer_count,
                        "product_count": product_count,
                        "low_stock_count": len(low_stock_rows),
                    },
                    "status_counts": status_counts,
                    "payment_breakdown": payment_breakdown,
                    "revenue_by_category": revenue_by_category,
                    "revenue_timeline": revenue_timeline,
                    "top_products": top_products,
                    "low_stock_products": [dict(r) for r in low_stock_rows],
                    "recent_orders": recent_orders,
                }
            )
        finally:
            conn.close()

    @app.route("/api/admin/reports/export", methods=["GET"])
    @admin_required
    def api_admin_export_csv(user):
        conn = db()
        try:
            rows = conn.execute("SELECT * FROM orders ORDER BY id DESC").fetchall()
            buf = io.StringIO()
            writer = csv.writer(buf)
            writer.writerow(
                ["Order Number", "Date", "Customer Name", "Email", "Phone", "Payment Method", "Payment Status", "Order Status", "Subtotal", "Discount", "Shipping", "Total"]
            )
            for r in rows:
                writer.writerow(
                    [
                        r["order_number"],
                        (r["created_at"] or "")[:10],
                        r["customer_name"],
                        r["customer_email"],
                        r["customer_phone"],
                        r["payment_method"],
                        r["payment_status"],
                        r["status"],
                        f"{float(r['subtotal']):.2f}",
                        f"{float(r['discount']):.2f}",
                        f"{float(r['shipping_fee']):.2f}",
                        f"{float(r['total']):.2f}",
                    ]
                )
            return Response(
                buf.getvalue(),
                mimetype="text/csv",
                headers={"Content-Disposition": "attachment; filename=atelier-vera-sales-report.csv"},
            )
        finally:
            conn.close()

    @app.route("/api/admin/gallery-images", methods=["GET"])
    @admin_required
    def api_admin_gallery(user):
        images = []
        for folder, prefix in ((IMAGE_DIR, "/static/images/"), (UPLOAD_DIR, "/static/uploads/")):
            if os.path.isdir(folder):
                for fname in sorted(os.listdir(folder)):
                    if fname.lower().endswith((".png", ".jpg", ".jpeg", ".webp")) and not fname.startswith("hero-"):
                        images.append(prefix + fname)
        return jsonify({"images": images})

    @app.errorhandler(413)
    def handle_too_large(_):
        return jsonify({"error": "Image file is too large. Maximum size is 6 MB."}), 413

    return app


app = create_app()

if __name__ == "__main__":
    app.run(debug=True, host="127.0.0.1", port=5000)
