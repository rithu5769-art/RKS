import json
import os
import sqlite3
from datetime import datetime, timedelta
from werkzeug.security import generate_password_hash

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get("ATELIER_DB_PATH", os.path.join(BASE_DIR, "store.db"))

CATEGORIES = [
    "Men's Wear",
    "Women's Wear",
    "Kids' Wear",
    "Traditional Wear",
    "Casual Wear",
    "Formal Wear",
]

ALL_SIZES = ["XS", "S", "M", "L", "XL", "XXL"]
ORDER_STATUSES = ["Pending", "Confirmed", "Shipped", "Delivered", "Cancelled"]
PAYMENT_METHODS = ["Cash on Delivery", "Online Payment"]


def now_iso(offset_days=0, offset_hours=0):
    dt = datetime.utcnow() + timedelta(days=offset_days, hours=offset_hours)
    return dt.replace(microsecond=0).isoformat() + "Z"


def get_db(db_path=None):
    path = db_path or DB_PATH
    conn = sqlite3.connect(path, timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def build_variant_stock(sizes, colors, total_stock):
    """Distribute total_stock evenly across all size/color pairs."""
    pairs = []
    for s in sizes:
        for c in colors:
            cname = c["name"] if isinstance(c, dict) else str(c)
            pairs.append(f"{s}|{cname}")
    if not pairs:
        return {}
    total = max(0, int(total_stock))
    base, rem = divmod(total, len(pairs))
    result = {}
    for idx, key in enumerate(pairs):
        result[key] = base + (1 if idx < rem else 0)
    return result


def serialize_product(row):
    if row is None:
        return None
    d = dict(row)
    for field, default in [
        ("collection_tags", []),
        ("sizes", []),
        ("colors", []),
        ("variant_stock", {}),
        ("gallery_urls", []),
    ]:
        raw = d.get(field)
        try:
            d[field] = json.loads(raw) if isinstance(raw, str) else (raw if raw is not None else default)
        except Exception:
            d[field] = default
    d["price"] = round(float(d.get("price") or 0), 2)
    if d.get("compare_at_price") is not None:
        d["compare_at_price"] = round(float(d["compare_at_price"]), 2)
    d["is_active"] = bool(d.get("is_active", 1))
    d["stock"] = int(d.get("stock") or 0)
    return d


def serialize_order(conn, row):
    if row is None:
        return None
    d = dict(row)
    try:
        d["shipping_address"] = json.loads(d["shipping_address"]) if isinstance(d["shipping_address"], str) else d["shipping_address"]
    except Exception:
        d["shipping_address"] = {}
    items = conn.execute(
        "SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC", (d["id"],)
    ).fetchall()
    d["items"] = [dict(i) for i in items]
    history = conn.execute(
        "SELECT status, note, created_at FROM order_status_history WHERE order_id = ? ORDER BY id ASC",
        (d["id"],),
    ).fetchall()
    d["status_history"] = [dict(h) for h in history]
    d["subtotal"] = round(float(d["subtotal"]), 2)
    d["discount"] = round(float(d["discount"]), 2)
    d["shipping_fee"] = round(float(d["shipping_fee"]), 2)
    d["total"] = round(float(d["total"]), 2)
    return d


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    phone TEXT DEFAULT '',
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'customer',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS addresses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    label TEXT NOT NULL DEFAULT 'Home',
    recipient_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    line1 TEXT NOT NULL,
    line2 TEXT DEFAULT '',
    city TEXT NOT NULL,
    state TEXT NOT NULL,
    postal_code TEXT NOT NULL,
    country TEXT NOT NULL DEFAULT 'United States',
    is_default INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sku TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    collection_tags TEXT NOT NULL DEFAULT '[]',
    description TEXT NOT NULL,
    fabric_care TEXT DEFAULT '',
    price REAL NOT NULL,
    compare_at_price REAL DEFAULT NULL,
    sizes TEXT NOT NULL DEFAULT '["XS","S","M","L","XL","XXL"]',
    colors TEXT NOT NULL DEFAULT '[]',
    stock INTEGER NOT NULL DEFAULT 0,
    variant_stock TEXT DEFAULT '{}',
    image_url TEXT NOT NULL,
    gallery_urls TEXT DEFAULT '[]',
    rating REAL DEFAULT 4.8,
    review_count INTEGER DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cart_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    size TEXT NOT NULL,
    color TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1,
    custom_note TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    UNIQUE (user_id, product_id, size, color, custom_note),
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_number TEXT UNIQUE NOT NULL,
    user_id INTEGER,
    customer_name TEXT NOT NULL,
    customer_email TEXT DEFAULT '',
    customer_phone TEXT NOT NULL,
    shipping_address TEXT NOT NULL,
    payment_method TEXT NOT NULL,
    payment_status TEXT NOT NULL DEFAULT 'Pending',
    payment_reference TEXT DEFAULT '',
    promo_code TEXT DEFAULT '',
    subtotal REAL NOT NULL,
    discount REAL NOT NULL DEFAULT 0,
    shipping_fee REAL NOT NULL DEFAULT 0,
    total REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'Pending',
    notes TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    product_id INTEGER,
    product_name TEXT NOT NULL,
    product_image TEXT NOT NULL,
    category TEXT NOT NULL,
    size TEXT NOT NULL,
    color TEXT NOT NULL,
    custom_note TEXT DEFAULT '',
    unit_price REAL NOT NULL,
    quantity INTEGER NOT NULL,
    line_total REAL NOT NULL,
    FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE,
    FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS order_status_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    status TEXT NOT NULL,
    note TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_products_category ON products (category);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders (user_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders (status);
CREATE INDEX IF NOT EXISTS idx_cart_user ON cart_items (user_id);
"""


SEED_PRODUCTS = [
    {
        "sku": "VR-MN-001",
        "name": "Mercer Tailored Wool Overcoat",
        "category": "Men's Wear",
        "collection_tags": ["Trending", "Popular"],
        "description": "Impeccably structured single-breasted overcoat tailored from breathable Italian virgin wool. Half-canvas construction offers effortless drape for boardroom-to-evening versatility.",
        "fabric_care": "100% Virgin Wool • Bemberg Cupro Lining • Dry clean only",
        "price": 189.00,
        "compare_at_price": 240.00,
        "sizes": ["S", "M", "L", "XL", "XXL"],
        "colors": [
            {"name": "Stone Grey", "hex": "#8B8A84"},
            {"name": "Charcoal", "hex": "#2B2C2E"},
            {"name": "Navy", "hex": "#1F2A44"},
        ],
        "stock": 42,
        "image_url": "/static/images/men-blazer.jpg",
        "rating": 4.9,
        "review_count": 124,
    },
    {
        "sku": "VR-WM-001",
        "name": "Solene Champagne Satin Midi Dress",
        "category": "Women's Wear",
        "collection_tags": ["Trending", "New Arrival"],
        "description": "Fluid bias-cut midi dress crafted in luminous heavyweight satin. Features a delicately draped cowl neckline, concealed side zip, and a silhouette that moves with quiet elegance.",
        "fabric_care": "78% Acetate, 22% Mulberry Silk • Gentle dry clean recommended",
        "price": 148.00,
        "compare_at_price": 185.00,
        "sizes": ["XS", "S", "M", "L", "XL"],
        "colors": [
            {"name": "Champagne", "hex": "#D8C5A8"},
            {"name": "Obsidian", "hex": "#181818"},
            {"name": "Rosewater", "hex": "#C89B96"},
        ],
        "stock": 36,
        "image_url": "/static/images/women-dress.jpg",
        "rating": 4.9,
        "review_count": 98,
    },
    {
        "sku": "VR-KD-001",
        "name": "Meadow Organic Linen Set",
        "category": "Kids' Wear",
        "collection_tags": ["New Arrival", "Popular"],
        "description": "Soft, breathable two-piece linen button-up shirt and relaxed cotton chino pairing designed for playful comfort and timeless family-occasion charm.",
        "fabric_care": "100% Organic Flax Linen & Cotton • Machine wash cold",
        "price": 58.00,
        "compare_at_price": 72.00,
        "sizes": ["XS", "S", "M", "L"],
        "colors": [
            {"name": "Sage", "hex": "#7D917B"},
            {"name": "Warm Cream", "hex": "#EDE6DA"},
            {"name": "Sky Chambray", "hex": "#8BA4B8"},
        ],
        "stock": 28,
        "image_url": "/static/images/kids-linen.jpg",
        "rating": 4.8,
        "review_count": 63,
    },
    {
        "sku": "VR-TR-001",
        "name": "Aurelia Banarasi Silk Saree",
        "category": "Traditional Wear",
        "collection_tags": ["Trending", "Popular"],
        "description": "Heirloom-inspired ivory Banarasi silk saree accented with antique-gold zari borders and a rich terracotta handwoven drape. Crafted for celebrations and timeless elegance.",
        "fabric_care": "Pure Banarasi Silk with Zari Weave • Dry clean only",
        "price": 175.00,
        "compare_at_price": 215.00,
        "sizes": ["XS", "S", "M", "L", "XL", "XXL"],
        "colors": [
            {"name": "Ivory Gold", "hex": "#E7DEC8"},
            {"name": "Terracotta", "hex": "#A65E46"},
            {"name": "Emerald", "hex": "#264B3E"},
        ],
        "stock": 30,
        "image_url": "/static/images/trad-kurta.jpg",
        "rating": 5.0,
        "review_count": 141,
    },
    {
        "sku": "VR-CS-001",
        "name": "Nordic Chunky Merino Crewneck",
        "category": "Casual Wear",
        "collection_tags": ["Trending", "Popular"],
        "description": "Cozy mid-weight merino-blend pullover knitted in a tactile fisherman rib. Designed with slightly dropped shoulders and ribbed cuffs for effortless weekend layering.",
        "fabric_care": "65% Extra-Fine Merino Wool, 35% Organic Cotton • Hand wash cold",
        "price": 94.00,
        "compare_at_price": 118.00,
        "sizes": ["XS", "S", "M", "L", "XL", "XXL"],
        "colors": [
            {"name": "Oatmeal", "hex": "#D5CBB8"},
            {"name": "Espresso", "hex": "#4A3A2E"},
            {"name": "Slate Blue", "hex": "#5E7082"},
        ],
        "stock": 54,
        "image_url": "/static/images/casual-knit.jpg",
        "rating": 4.8,
        "review_count": 112,
    },
    {
        "sku": "VR-FM-001",
        "name": "Sovereign Charcoal Tailored Suit",
        "category": "Formal Wear",
        "collection_tags": ["Popular", "Trending"],
        "description": "Sharp charcoal formal overcoat and tailored trouser ensemble crafted from Super 120s wrinkle-resistant worsted wool with understated matte horn buttons.",
        "fabric_care": "100% Super 120s Merino Wool • Specialist dry clean",
        "price": 329.00,
        "compare_at_price": 395.00,
        "sizes": ["S", "M", "L", "XL", "XXL"],
        "colors": [
            {"name": "Midnight Navy", "hex": "#1B2438"},
            {"name": "Jet Black", "hex": "#141414"},
            {"name": "Warm Taupe", "hex": "#8B7D6B"},
        ],
        "stock": 22,
        "image_url": "/static/images/formal-suit.jpg",
        "rating": 4.9,
        "review_count": 87,
    },
    {
        "sku": "VR-WM-002",
        "name": "Margaux Belted Trench Coat",
        "category": "Women's Wear",
        "collection_tags": ["New Arrival", "Popular"],
        "description": "Architectural double-breasted trench cut from water-repellent wool-gabardine. Finished with storm flaps, sculpted cuff tabs, and a generous waist tie for all-season polish.",
        "fabric_care": "70% Wool, 30% Cotton Gabardine • Dry clean only",
        "price": 238.00,
        "compare_at_price": 290.00,
        "sizes": ["XS", "S", "M", "L", "XL"],
        "colors": [
            {"name": "Camel Sand", "hex": "#BFA17E"},
            {"name": "Black", "hex": "#171717"},
            {"name": "Olive Mist", "hex": "#6E7059"},
        ],
        "stock": 19,
        "image_url": "/static/images/women-trench.jpg",
        "rating": 4.9,
        "review_count": 76,
    },
    {
        "sku": "VR-MN-002",
        "name": "Canyon Cable Knit Pullover",
        "category": "Men's Wear",
        "collection_tags": ["New Arrival", "Trending"],
        "description": "Relaxed heritage cable-knit crewneck sweater in brushed oatmeal wool-cotton yarn. Softly structured shoulders make it effortless layered over crisp tees or denim.",
        "fabric_care": "70% Extra-Fine Wool, 30% Organic Cotton • Hand wash cold",
        "price": 86.00,
        "compare_at_price": None,
        "sizes": ["S", "M", "L", "XL", "XXL"],
        "colors": [
            {"name": "Olive Charcoal", "hex": "#4E5245"},
            {"name": "Khaki Stone", "hex": "#B3A58E"},
            {"name": "Washed Navy", "hex": "#2E3B4E"},
        ],
        "stock": 48,
        "image_url": "/static/images/men-overshirt.jpg",
        "rating": 4.7,
        "review_count": 59,
    },
    {
        "sku": "VR-TR-002",
        "name": "Rivaaz Zari Brocade Drape Set",
        "category": "Traditional Wear",
        "collection_tags": ["New Arrival", "Trending"],
        "description": "Opulent woven silk drape showcasing intricate antique-gold floral motifs and a luminous terracotta border. Tailored with contemporary poise for festive evenings.",
        "fabric_care": "100% Handwoven Zari Silk • Dry clean only",
        "price": 219.00,
        "compare_at_price": 265.00,
        "sizes": ["S", "M", "L", "XL", "XXL"],
        "colors": [
            {"name": "Deep Burgundy", "hex": "#5E2329"},
            {"name": "Ivory Pearl", "hex": "#EFE9DC"},
            {"name": "Midnight Teal", "hex": "#1B3F46"},
        ],
        "stock": 14,
        "image_url": "/static/images/trad-bandhgala.jpg",
        "rating": 4.9,
        "review_count": 64,
    },
    {
        "sku": "VR-FM-002",
        "name": "Belmont Ivory Pleated Suiting",
        "category": "Formal Wear",
        "collection_tags": ["New Arrival", "Popular"],
        "description": "Fluid high-waisted pleated trousers styled with a luminous ivory silk button-down under a camel wool outer layer—polished minimalism for executive dressing.",
        "fabric_care": "96% Virgin Wool, 4% Elastane • Dry clean only",
        "price": 268.00,
        "compare_at_price": 320.00,
        "sizes": ["XS", "S", "M", "L", "XL"],
        "colors": [
            {"name": "Espresso Brown", "hex": "#4A362C"},
            {"name": "Charcoal", "hex": "#2E2E30"},
            {"name": "Ivory", "hex": "#F1ECE3"},
        ],
        "stock": 24,
        "image_url": "/static/images/formal-pantsuit.jpg",
        "rating": 4.9,
        "review_count": 81,
    },
    {
        "sku": "VR-CS-002",
        "name": "Amalfi Relaxed Linen Shirt",
        "category": "Casual Wear",
        "collection_tags": ["New Arrival"],
        "description": "Airy enzyme-washed European linen button-down in sun-baked terracotta. Cut in an easy relaxed drape with mother-of-pearl buttons for effortless warm-weather styling.",
        "fabric_care": "100% European Flax Linen • Machine wash gentle",
        "price": 68.00,
        "compare_at_price": 84.00,
        "sizes": ["XS", "S", "M", "L", "XL", "XXL"],
        "colors": [
            {"name": "Terracotta Clay", "hex": "#B56A50"},
            {"name": "Alabaster", "hex": "#F3EFE9"},
            {"name": "Coastal Blue", "hex": "#6E8EA3"},
        ],
        "stock": 39,
        "image_url": "/static/images/casual-linen.jpg",
        "rating": 4.8,
        "review_count": 92,
    },
    {
        "sku": "VR-KD-002",
        "name": "Petal Sage Weekend Shirt Set",
        "category": "Kids' Wear",
        "collection_tags": ["Trending", "New Arrival"],
        "description": "Easygoing boutique rolled-sleeve linen shirt designed for active weekends and family gatherings. Softly garment-washed for gentle all-day comfort.",
        "fabric_care": "100% GOTS Organic Linen • Machine wash cold",
        "price": 52.00,
        "compare_at_price": 65.00,
        "sizes": ["XS", "S", "M", "L"],
        "colors": [
            {"name": "Mustard Cream", "hex": "#CFA455"},
            {"name": "Blush Rose", "hex": "#D7A9A1"},
            {"name": "Soft Sage", "hex": "#92A38C"},
        ],
        "stock": 6,
        "image_url": "/static/images/kids-dress.jpg",
        "rating": 4.9,
        "review_count": 47,
    },
]


def init_db(db_path=None):
    conn = get_db(db_path)
    try:
        conn.executescript(SCHEMA_SQL)
        conn.commit()
        seed_if_empty(conn)
    finally:
        conn.close()


def seed_if_empty(conn):
    user_count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
    if user_count == 0:
        # Admin user
        conn.execute(
            "INSERT INTO users (name, email, phone, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (
                "Clara Vance",
                "admin@ateliervera.com",
                "+1 (555) 010-2000",
                generate_password_hash("Admin@123"),
                "admin",
                now_iso(-45),
            ),
        )
        # Demo customers
        c1 = conn.execute(
            "INSERT INTO users (name, email, phone, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (
                "Sophia Laurent",
                "sophia@example.com",
                "+1 (555) 234-8910",
                generate_password_hash("Customer@123"),
                "customer",
                now_iso(-28),
            ),
        ).lastrowid
        c2 = conn.execute(
            "INSERT INTO users (name, email, phone, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (
                "Daniel Brooks",
                "daniel@example.com",
                "+1 (555) 482-1190",
                generate_password_hash("Customer@123"),
                "customer",
                now_iso(-19),
            ),
        ).lastrowid
        c3 = conn.execute(
            "INSERT INTO users (name, email, phone, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (
                "Aisha Patel",
                "aisha@example.com",
                "+1 (555) 771-4022",
                generate_password_hash("Customer@123"),
                "customer",
                now_iso(-12),
            ),
        ).lastrowid

        # Saved addresses
        conn.execute(
            """INSERT INTO addresses (user_id, label, recipient_name, phone, line1, line2, city, state, postal_code, country, is_default, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (c1, "Home", "Sophia Laurent", "+1 (555) 234-8910", "418 Mercer Street", "Apt 4B", "New York", "NY", "10012", "United States", 1, now_iso(-28)),
        )
        conn.execute(
            """INSERT INTO addresses (user_id, label, recipient_name, phone, line1, line2, city, state, postal_code, country, is_default, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (c1, "Studio", "Sophia Laurent", "+1 (555) 234-8910", "112 Crosby Street", "Floor 3", "New York", "NY", "10012", "United States", 0, now_iso(-20)),
        )
        conn.execute(
            """INSERT INTO addresses (user_id, label, recipient_name, phone, line1, line2, city, state, postal_code, country, is_default, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (c2, "Home", "Daniel Brooks", "+1 (555) 482-1190", "742 Oakwood Ave", "", "Austin", "TX", "78704", "United States", 1, now_iso(-19)),
        )
        conn.execute(
            """INSERT INTO addresses (user_id, label, recipient_name, phone, line1, line2, city, state, postal_code, country, is_default, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (c3, "Home", "Aisha Patel", "+1 (555) 771-4022", "895 Valencia Street", "Unit 9", "San Francisco", "CA", "94110", "United States", 1, now_iso(-12)),
        )

    prod_count = conn.execute("SELECT COUNT(*) FROM products").fetchone()[0]
    if prod_count == 0:
        for idx, p in enumerate(SEED_PRODUCTS):
            vstock = build_variant_stock(p["sizes"], p["colors"], p["stock"])
            created = now_iso(-35 + idx * 2)
            conn.execute(
                """INSERT INTO products
                   (sku, name, category, collection_tags, description, fabric_care, price, compare_at_price,
                    sizes, colors, stock, variant_stock, image_url, gallery_urls, rating, review_count, is_active, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)""",
                (
                    p["sku"],
                    p["name"],
                    p["category"],
                    json.dumps(p["collection_tags"]),
                    p["description"],
                    p["fabric_care"],
                    p["price"],
                    p["compare_at_price"],
                    json.dumps(p["sizes"]),
                    json.dumps(p["colors"]),
                    p["stock"],
                    json.dumps(vstock),
                    p["image_url"],
                    json.dumps([p["image_url"]]),
                    p["rating"],
                    p["review_count"],
                    created,
                    created,
                ),
            )

    order_count = conn.execute("SELECT COUNT(*) FROM orders").fetchone()[0]
    if order_count == 0:
        _seed_orders(conn)

    conn.commit()


def _seed_orders(conn):
    users = {r["email"]: dict(r) for r in conn.execute("SELECT * FROM users").fetchall()}
    products = {r["sku"]: dict(r) for r in conn.execute("SELECT * FROM products").fetchall()}

    sample_orders = [
        {
            "order_number": "VR-2026-1001",
            "email": "sophia@example.com",
            "address": {"line1": "418 Mercer Street", "line2": "Apt 4B", "city": "New York", "state": "NY", "postal_code": "10012", "country": "United States"},
            "payment_method": "Online Payment",
            "payment_status": "Paid",
            "payment_reference": "PAY-98421A",
            "status": "Delivered",
            "days_ago": 18,
            "items": [
                ("VR-WM-001", "S", "Champagne", 1, "Gift wrap requested"),
                ("VR-WM-002", "S", "Camel Sand", 1, ""),
            ],
            "timeline": [
                ("Pending", "Order placed online", -18),
                ("Confirmed", "Payment verified and tailoring started", -17),
                ("Shipped", "Dispatched via Express Courier", -15),
                ("Delivered", "Delivered and signed at front desk", -13),
            ],
        },
        {
            "order_number": "VR-2026-1002",
            "email": "daniel@example.com",
            "address": {"line1": "742 Oakwood Ave", "line2": "", "city": "Austin", "state": "TX", "postal_code": "78704", "country": "United States"},
            "payment_method": "Cash on Delivery",
            "payment_status": "Pending",
            "payment_reference": "",
            "status": "Shipped",
            "days_ago": 6,
            "items": [
                ("VR-FM-001", "L", "Midnight Navy", 1, "Standard hem"),
                ("VR-CS-001", "L", "Oatmeal", 1, ""),
            ],
            "timeline": [
                ("Pending", "Order placed (Cash on Delivery)", -6),
                ("Confirmed", "Order confirmed by Atelier team", -5),
                ("Shipped", "In transit with courier partner", -3),
            ],
        },
        {
            "order_number": "VR-2026-1003",
            "email": "aisha@example.com",
            "address": {"line1": "895 Valencia Street", "line2": "Unit 9", "city": "San Francisco", "state": "CA", "postal_code": "94110", "country": "United States"},
            "payment_method": "Online Payment",
            "payment_status": "Paid",
            "payment_reference": "PAY-77319C",
            "status": "Confirmed",
            "days_ago": 3,
            "items": [
                ("VR-TR-001", "M", "Ivory Gold", 1, ""),
                ("VR-KD-002", "S", "Mustard Cream", 1, ""),
            ],
            "timeline": [
                ("Pending", "Order placed online", -3),
                ("Confirmed", "Quality check passed, preparing parcel", -2),
            ],
        },
        {
            "order_number": "VR-2026-1004",
            "email": "sophia@example.com",
            "address": {"line1": "112 Crosby Street", "line2": "Floor 3", "city": "New York", "state": "NY", "postal_code": "10012", "country": "United States"},
            "payment_method": "Cash on Delivery",
            "payment_status": "Pending",
            "payment_reference": "",
            "status": "Pending",
            "days_ago": 1,
            "items": [
                ("VR-FM-002", "S", "Espresso Brown", 1, ""),
                ("VR-CS-002", "S", "Terracotta Clay", 1, ""),
            ],
            "timeline": [
                ("Pending", "Order received and awaiting confirmation", -1),
            ],
        },
        {
            "order_number": "VR-2026-1005",
            "email": "daniel@example.com",
            "address": {"line1": "742 Oakwood Ave", "line2": "", "city": "Austin", "state": "TX", "postal_code": "78704", "country": "United States"},
            "payment_method": "Online Payment",
            "payment_status": "Paid",
            "payment_reference": "PAY-66204F",
            "status": "Delivered",
            "days_ago": 11,
            "items": [
                ("VR-MN-001", "L", "Stone Grey", 1, ""),
                ("VR-MN-002", "L", "Olive Charcoal", 1, ""),
                ("VR-TR-002", "L", "Deep Burgundy", 1, ""),
            ],
            "timeline": [
                ("Pending", "Order placed online", -11),
                ("Confirmed", "Payment verified", -10),
                ("Shipped", "Dispatched via Priority Air", -9),
                ("Delivered", "Delivered to recipient", -7),
            ],
        },
        {
            "order_number": "VR-2026-1006",
            "email": "aisha@example.com",
            "address": {"line1": "895 Valencia Street", "line2": "Unit 9", "city": "San Francisco", "state": "CA", "postal_code": "94110", "country": "United States"},
            "payment_method": "Online Payment",
            "payment_status": "Paid",
            "payment_reference": "PAY-51822D",
            "status": "Delivered",
            "days_ago": 24,
            "items": [
                ("VR-KD-001", "M", "Sage", 2, ""),
                ("VR-CS-001", "M", "Slate Blue", 1, ""),
            ],
            "timeline": [
                ("Pending", "Order placed online", -24),
                ("Confirmed", "Order confirmed", -23),
                ("Shipped", "Shipped from warehouse", -21),
                ("Delivered", "Left securely at porch", -19),
            ],
        },
    ]

    for so in sample_orders:
        u = users[so["email"]]
        subtotal = 0.0
        prepared_items = []
        for sku, size, color, qty, note in so["items"]:
            p = products[sku]
            lt = round(float(p["price"]) * qty, 2)
            subtotal += lt
            prepared_items.append((p, size, color, qty, note, lt))
        shipping_fee = 0.0 if subtotal >= 100 else 12.0
        total = round(subtotal + shipping_fee, 2)
        created = now_iso(-so["days_ago"])
        updated = now_iso(so["timeline"][-1][2])

        oid = conn.execute(
            """INSERT INTO orders
               (order_number, user_id, customer_name, customer_email, customer_phone, shipping_address,
                payment_method, payment_status, payment_reference, promo_code, subtotal, discount,
                shipping_fee, total, status, notes, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, 0, ?, ?, ?, '', ?, ?)""",
            (
                so["order_number"],
                u["id"],
                u["name"],
                u["email"],
                u["phone"],
                json.dumps(so["address"]),
                so["payment_method"],
                so["payment_status"],
                so["payment_reference"],
                round(subtotal, 2),
                shipping_fee,
                total,
                so["status"],
                created,
                updated,
            ),
        ).lastrowid

        for p, size, color, qty, note, lt in prepared_items:
            conn.execute(
                """INSERT INTO order_items
                   (order_id, product_id, product_name, product_image, category, size, color,
                    custom_note, unit_price, quantity, line_total)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (oid, p["id"], p["name"], p["image_url"], p["category"], size, color, note, p["price"], qty, lt),
            )

        for st, note, offset in so["timeline"]:
            conn.execute(
                "INSERT INTO order_status_history (order_id, status, note, created_at) VALUES (?, ?, ?, ?)",
                (oid, st, note, now_iso(offset)),
            )
