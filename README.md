# Atelier Véra — Online Cloth Ordering System

A modern, responsive, full-stack **Online Cloth Ordering System** built with **Python (Flask)**, **SQLite**, and a bespoke editorial **HTML/CSS/JS** storefront & admin dashboard.

## Features

### Customer Storefront
- **User Registration & Login**: Secure hashed authentication (`Werkzeug`), profile editing, password change, and multiple saved delivery addresses.
- **Editorial Home Page**: Hero fashion banner carousel, instant live search strip, 6-category visual grid, Trending / New Arrivals / Popular Collections, and brand story showcase.
- **Clothing Categories**:
  - Men's Wear
  - Women's Wear
  - Kids' Wear
  - Traditional Wear
  - Casual Wear
  - Formal Wear
- **Product Details & Customization**: High-resolution lookbook photography, descriptions, fabric/care notes, **XS–XXL** size selector, interactive **color swatches**, live **stock availability** per variant, and optional fit/gift customization notes.
- **Shopping Cart**: Slide-over cart drawer & full bag page, quantity updates with stock checks, item removal, guest cart auto-merge on login, free shipping meter (`$100+`), and promo codes (`VERA10`, `ATELIER15`).
- **Checkout & Order Placement**: Autofilled saved addresses, **Cash on Delivery (COD)** and **Online Payment** (simulated demo verification), and printable Order Confirmation receipt.
- **Order Tracking & History**: Lookup by Order Number or view complete logged-in order history with a 4-step live tracker (`Pending → Confirmed → Shipped → Delivered`) and timestamped updates.

### Admin Dashboard
- **Overview & Sales Reports**: Revenue KPIs, revenue-over-time SVG line chart, revenue-by-category bar chart, order status breakdown, top-selling garments, low-stock alerts, and **CSV report export**.
- **Products & Stock Management**: Full Add / Edit / Delete CRUD with prices, sizes (`XS–XXL`), dynamic color picker, stock counts, collection tags, image upload, and studio library picker.
- **Orders & Tracking**: Filter/search orders, inspect customer details/delivery addresses/items, and update order status with tracking notes.
- **Customers Directory**: View registered customers, contact details, saved addresses, order counts, and lifetime spend.

## Quick Start

```bash
# 1. Install dependencies (if not already installed)
pip install -r requirements.txt

# 2. Run the application
python app.py
```

Open **http://127.0.0.1:5000** in your browser. The SQLite database (`store.db`) is automatically initialized and seeded with 12 clothing items, sample customers, and sample orders on first run.

## Demo Credentials

| Role | Email | Password |
|------|-------|----------|
| **Admin** | `admin@ateliervera.com` | `Admin@123` |
| **Customer** | `sophia@example.com` | `Customer@123` |

## Running Automated Tests

```bash
pytest -v
```

## Project Structure

```
├── app.py                  # Flask server & REST API endpoints
├── db.py                   # SQLite schema, serialization & seed data
├── requirements.txt        # Python dependencies
├── templates/
│   └── index.html          # Responsive SPA shell
├── static/
│   ├── css/styles.css      # Editorial fashion design system
│   ├── js/
│   │   ├── api.js          # Fetch client & UI helpers
│   │   ├── charts.js       # Custom SVG sales charts
│   │   ├── admin.js        # Admin dashboard views & CRUD modals
│   │   └── app.js          # Customer storefront, cart, checkout & tracking
│   ├── images/             # High-resolution local fashion photography
│   └── uploads/            # Admin-uploaded product images
└── tests/
    └── test_app.py         # Pytest end-to-end API tests
```
"# RKS" 
