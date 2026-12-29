import os
import tempfile
import pytest

from app import create_app


@pytest.fixture
def client():
    fd, db_path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    app = create_app({"TESTING": True, "DB_PATH": db_path, "SECRET_KEY": "test-secret"})
    with app.test_client() as client:
        yield client
    try:
        os.remove(db_path)
    except OSError:
        pass


def login(client, email, password):
    return client.post("/api/auth/login", json={"email": email, "password": password})


def test_homepage_and_meta(client):
    res = client.get("/")
    assert res.status_code == 200
    assert b"ATELIER V" in res.data

    meta = client.get("/api/meta").get_json()
    for cat in ["Men's Wear", "Women's Wear", "Kids' Wear", "Traditional Wear", "Casual Wear", "Formal Wear"]:
        assert cat in meta["categories"]
    assert meta["sizes"] == ["XS", "S", "M", "L", "XL", "XXL"]


def test_product_catalog_filters_and_search(client):
    all_prods = client.get("/api/products").get_json()
    assert all_prods["total"] == 12

    women = client.get("/api/products?category=Women%27s+Wear").get_json()
    assert women["total"] >= 2
    assert all(p["category"] == "Women's Wear" for p in women["products"])

    search = client.get("/api/products?search=silk").get_json()
    assert search["total"] >= 1

    trending = client.get("/api/products?collection=Trending").get_json()
    assert trending["total"] >= 3


def test_customer_registration_profile_and_address(client):
    reg = client.post(
        "/api/auth/register",
        json={"name": "Elena Rostova", "email": "elena@test.com", "phone": "555-909-1111", "password": "Password123"},
    )
    assert reg.status_code == 201
    user = reg.get_json()["user"]
    assert user["role"] == "customer"

    prof = client.put("/api/auth/profile", json={"name": "Elena M. Rostova", "phone": "555-909-2222"})
    assert prof.status_code == 200
    assert prof.get_json()["user"]["name"] == "Elena M. Rostova"

    addr = client.post(
        "/api/addresses",
        json={
            "label": "Home",
            "recipient_name": "Elena Rostova",
            "phone": "555-909-2222",
            "line1": "123 Fifth Avenue",
            "city": "New York",
            "state": "NY",
            "postal_code": "10010",
            "is_default": True,
        },
    )
    assert addr.status_code == 201
    assert len(addr.get_json()["addresses"]) == 1


def test_cart_checkout_and_order_tracking_flow(client):
    login(client, "sophia@example.com", "Customer@123")
    prods = client.get("/api/products").get_json()["products"]
    target = next(p for p in prods if p["stock"] >= 5)
    initial_stock = target["stock"]
    size = target["sizes"][0]
    color = target["colors"][0]["name"]

    # Add to cart
    added = client.post(
        "/api/cart/items",
        json={"product_id": target["id"], "size": size, "color": color, "quantity": 2, "custom_note": "Gift wrap"},
    )
    assert added.status_code == 201
    cart = added.get_json()
    assert cart["item_count"] == 2
    assert cart["subtotal"] == round(target["price"] * 2, 2)

    # Update qty
    item_id = cart["items"][0]["id"]
    upd = client.put(f"/api/cart/items/{item_id}", json={"quantity": 1, "promo_code": "VERA10"})
    assert upd.status_code == 200
    assert upd.get_json()["promo_code"] == "VERA10"
    assert upd.get_json()["discount"] > 0

    # Place order
    order_res = client.post(
        "/api/orders",
        json={
            "customer_name": "Sophia Laurent",
            "customer_phone": "+1 (555) 234-8910",
            "payment_method": "Cash on Delivery",
            "promo_code": "VERA10",
            "shipping_address": {"line1": "418 Mercer St", "city": "New York", "state": "NY", "postal_code": "10012"},
        },
    )
    assert order_res.status_code == 201
    order = order_res.get_json()["order"]
    assert order["status"] == "Pending"
    assert order["payment_method"] == "Cash on Delivery"

    # Stock decremented
    refreshed = client.get(f"/api/products/{target['id']}").get_json()["product"]
    assert refreshed["stock"] == initial_stock - 1

    # Cart cleared
    empty_cart = client.get("/api/cart").get_json()
    assert empty_cart["item_count"] == 0

    # Track order
    track = client.get(f"/api/orders/track/{order['order_number']}").get_json()["order"]
    assert track["order_number"] == order["order_number"]
    assert len(track["status_history"]) >= 1


def test_admin_rbac_crud_status_and_reports(client):
    # Non-admin denied
    login(client, "sophia@example.com", "Customer@123")
    assert client.get("/api/admin/reports").status_code == 403
    client.post("/api/auth/logout")

    # Admin login
    res = login(client, "admin@ateliervera.com", "Admin@123")
    assert res.status_code == 200
    assert res.get_json()["user"]["role"] == "admin"

    # Create product
    created = client.post(
        "/api/admin/products",
        json={
            "name": "Atelier Cashmere Scarf",
            "category": "Casual Wear",
            "price": 79.00,
            "stock": 20,
            "sizes": ["XS", "S", "M", "L", "XL", "XXL"],
            "colors": [{"name": "Camel", "hex": "#BFA17E"}],
            "collection_tags": ["New Arrival"],
            "description": "Soft woven cashmere wrap.",
            "image_url": "/static/images/casual-knit.jpg",
        },
    )
    assert created.status_code == 201
    pid = created.get_json()["product"]["id"]

    # Update product
    updated = client.put(f"/api/admin/products/{pid}", json={"price": 85.00, "stock": 30})
    assert updated.status_code == 200
    assert updated.get_json()["product"]["price"] == 85.00
    assert updated.get_json()["product"]["stock"] == 30

    # Delete product
    deleted = client.delete(f"/api/admin/products/{pid}")
    assert deleted.status_code == 200

    # Update order status
    orders = client.get("/api/admin/orders").get_json()["orders"]
    assert len(orders) >= 1
    oid = orders[0]["id"]
    st = client.put(f"/api/admin/orders/{oid}/status", json={"status": "Shipped", "note": "Dispatched via Express"})
    assert st.status_code == 200
    assert st.get_json()["order"]["status"] == "Shipped"

    # Sales reports & CSV export
    reports = client.get("/api/admin/reports").get_json()
    assert reports["kpis"]["total_revenue"] > 0
    assert len(reports["revenue_by_category"]) >= 1

    csv_res = client.get("/api/admin/reports/export")
    assert csv_res.status_code == 200
    assert b"Order Number" in csv_res.data
