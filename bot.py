"""Qhead Mobile bot: custom console requests, digital catalog, and owner tools."""

import json
import zipfile
import os
import re
import hashlib
import hmac
import base64
import binascii
import random
import uuid
import xml.etree.ElementTree as ET
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qsl, parse_qs, urlencode, urlsplit


TOKEN = os.environ.get("BOT_TOKEN", "").strip()
OWNER_CHAT_ID = os.environ.get("OWNER_CHAT_ID", "").strip()
DIGITAL_OWNER_CHAT_ID = os.environ.get("DIGITAL_OWNER_CHAT_ID", "").strip()
FOXRELOAD_API_KEY = os.environ.get("FOXRELOAD_API_KEY", "").strip()
FOXRELOAD_API_BASE = "https://public-api.foxreload.com"
CHANNEL_URL = "https://t.me/QHeadMobile"
DATA_DIR = Path(os.environ.get("DATA_DIR", str(Path(__file__).resolve().parent / "data")))
PUBLIC_ASSETS_DIR = Path(__file__).resolve().parent / "public" / "assets"
PUBLIC_ASSETS = {
    "new-nintendo-3ds-xl-transparent.png": "image/png",
    "qhead-mobile-logo.png": "image/png",
}
CATALOG_FILE = DATA_DIR / "digital-catalog.json"
CONSOLE_FILE = DATA_DIR / "console-catalog.json"
CONSOLE_CATEGORIES_FILE = DATA_DIR / "console-categories.json"
ORDERS_FILE = DATA_DIR / "orders.json"
AVAILABILITY_FILE = DATA_DIR / "availability-alerts.json"
UPLOAD_DIR = DATA_DIR / "uploads"
CAPTCHA_FILE = DATA_DIR / "verified-users.json"
DATA_LOCK = threading.RLock()
ORDER_LOCK = threading.RLock()
AVAILABILITY_LOCK = threading.RLock()
API = f"https://api.telegram.org/bot{TOKEN}"
APP_URL = os.environ.get("APP_URL", "").strip().rstrip("/")
USER_STATE = {}
LAST_SUBMISSION = {}
STATE_TTL = 30 * 60


class FoxReloadError(Exception):
    def __init__(self, code, status=502):
        super().__init__(code)
        self.code = code
        self.status = status


def foxreload_get(path):
    """Read-only FoxReload API request. Supplier credentials never leave the server."""
    if not FOXRELOAD_API_KEY:
        raise FoxReloadError("foxreload_not_configured", 503)
    if not path.startswith("/api/") or ".." in path:
        raise FoxReloadError("foxreload_invalid_path", 400)
    request = urllib.request.Request(
        FOXRELOAD_API_BASE + path,
        headers={"X-API-Key": FOXRELOAD_API_KEY, "Accept": "application/json"},
        method="GET",
    )
    try:
        with urllib.request.urlopen(request, timeout=12) as response:
            body = response.read(2_000_001)
            if len(body) > 2_000_000:
                raise FoxReloadError("foxreload_response_too_large", 502)
            return json.loads(body.decode("utf-8"))
    except urllib.error.HTTPError as error:
        if error.code in (401, 403):
            raise FoxReloadError("foxreload_auth_failed", 502) from None
        if error.code == 429:
            raise FoxReloadError("foxreload_rate_limited", 429) from None
        raise FoxReloadError("foxreload_provider_error", 502) from None
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, UnicodeDecodeError):
        raise FoxReloadError("foxreload_unavailable", 502) from None


def _foxreload_rows(payload, keys):
    if isinstance(payload, list):
        return payload
    elif isinstance(payload, dict):
        for key in keys:
            if isinstance(payload.get(key), list):
                return payload[key]
    return []


def foxreload_categories():
    payload = foxreload_get("/api/categories/?limit=100")
    source = _foxreload_rows(payload, ("items", "categories", "results"))
    result = []

    def add_category(item, parent_name=""):
        if not isinstance(item, dict):
            return
        name = str(item.get("name") or item.get("title") or "")[:100]
        ref = str(item.get("slug") or item.get("id") or "")[:100]
        if name and ref:
            result.append({"id": ref, "name": f"{parent_name} / {name}" if parent_name else name})
        children = item.get("children") or item.get("items") or []
        if isinstance(children, list):
            for child in children:
                add_category(child, name or parent_name)

    for category in source:
        add_category(category)
    return result[:250]


def foxreload_search(query, category_ref):
    payload = foxreload_get("/api/products/search?" + urlencode({
        "query": query,
        "category_id_or_slug": category_ref,
        "limit": 20,
    }))
    items = _foxreload_rows(payload, ("items", "products", "results"))
    result = []
    for item in items[:20]:
        if not isinstance(item, dict):
            continue
        product_id = str(item.get("id") or item.get("itemId") or "")[:100]
        name = str(item.get("name") or item.get("title") or "")[:120]
        raw_price = item.get("price", "")
        currency = str(item.get("currency") or "")[:8]
        if isinstance(raw_price, dict):
            currency = str(raw_price.get("currency") or currency)[:8]
            raw_price = raw_price.get("amount", "")
        if product_id and name:
            result.append({
                "id": product_id,
                "name": name,
                "price": str(raw_price)[:40],
                "currency": currency,
                "region": str(item.get("region") or item.get("country") or "")[:60],
                "available": item.get("available"),
            })
    return result

DEFAULT_CATALOG = {
    "categories": [
        {"id": "gift-cards", "name": "Подарочные карты", "icon": "▤"},
        {"id": "top-ups", "name": "Пополнение баланса", "icon": "↗"},
        {"id": "subscriptions", "name": "Подписки", "icon": "◷"},
        {"id": "game-currency", "name": "Игровая валюта", "icon": "✦"},
        {"id": "game-keys", "name": "Игры и ключи", "icon": "▣"},
        {"id": "digital-services", "name": "Софт и сервисы", "icon": "◈"},
    ],
    "products": [
        {"id": "apple-card", "category_id": "gift-cards", "title": "Apple Gift Card", "variant": "Номинал и регион уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "google-play", "category_id": "gift-cards", "title": "Google Play Gift Card", "variant": "Номинал и регион уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "steam-card", "category_id": "gift-cards", "title": "Steam Wallet Gift Card", "variant": "Номинал и регион уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "psn-card", "category_id": "gift-cards", "title": "PlayStation Store Card", "variant": "Номинал и регион уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "xbox-card", "category_id": "gift-cards", "title": "Xbox / Microsoft Gift Card", "variant": "Номинал и регион уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "nintendo-card", "category_id": "gift-cards", "title": "Nintendo eShop Card", "variant": "Номинал и регион уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "steam-topup", "category_id": "top-ups", "title": "Пополнение Steam", "variant": "Сумма и регион аккаунта", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "psn-topup", "category_id": "top-ups", "title": "Пополнение PSN", "variant": "Сумма и регион аккаунта", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "xbox-topup", "category_id": "top-ups", "title": "Пополнение Xbox", "variant": "Сумма и регион аккаунта", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "nintendo-topup", "category_id": "top-ups", "title": "Пополнение Nintendo eShop", "variant": "Сумма и регион аккаунта", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "gamepass", "category_id": "subscriptions", "title": "Xbox Game Pass", "variant": "Тариф и срок уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "ps-plus", "category_id": "subscriptions", "title": "PlayStation Plus", "variant": "Тариф и срок уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "nso", "category_id": "subscriptions", "title": "Nintendo Switch Online", "variant": "Срок и регион уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "telegram-premium", "category_id": "subscriptions", "title": "Telegram Premium", "variant": "Срок уточняется", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "spotify-premium", "category_id": "subscriptions", "title": "Spotify Premium", "variant": "Срок и регион уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "youtube-premium", "category_id": "subscriptions", "title": "YouTube Premium", "variant": "Срок и регион уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "discord-nitro", "category_id": "subscriptions", "title": "Discord Nitro", "variant": "Срок уточняется", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "netflix", "category_id": "subscriptions", "title": "Netflix", "variant": "Тариф и регион уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "robux", "category_id": "game-currency", "title": "Roblox Robux", "variant": "Пакет и регион уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "fortnite-vbucks", "category_id": "game-currency", "title": "Fortnite V-Bucks", "variant": "Пакет и платформа уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "pubg-uc", "category_id": "game-currency", "title": "PUBG Mobile UC", "variant": "Пакет и регион уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "genshin-crystals", "category_id": "game-currency", "title": "Кристаллы Genshin Impact", "variant": "Пакет и сервер уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "valorant-points", "category_id": "game-currency", "title": "VALORANT Points", "variant": "Пакет и регион уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "steam-key", "category_id": "game-keys", "title": "Ключ игры для Steam", "variant": "Название игры и регион", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "xbox-code", "category_id": "game-keys", "title": "Код игры Xbox", "variant": "Игра и регион", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "playstation-code", "category_id": "game-keys", "title": "Код игры PlayStation", "variant": "Игра и регион", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "chatgpt-plus", "category_id": "digital-services", "title": "ChatGPT Plus", "variant": "Срок и способ оформления уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "geforce-now", "category_id": "digital-services", "title": "GeForce NOW", "variant": "Тариф и регион уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "battlenet-card", "category_id": "gift-cards", "title": "Battle.net Gift Card", "variant": "Номинал и регион уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "razer-gold", "category_id": "gift-cards", "title": "Razer Gold", "variant": "Номинал и регион уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "roblox-card", "category_id": "gift-cards", "title": "Roblox Gift Card", "variant": "Номинал и регион уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "battlenet-topup", "category_id": "top-ups", "title": "Пополнение Battle.net", "variant": "Сумма и регион аккаунта", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "tiktok-coins", "category_id": "game-currency", "title": "TikTok Coins", "variant": "Пакет и страна уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "mobile-legends-diamonds", "category_id": "game-currency", "title": "Алмазы Mobile Legends", "variant": "Пакет и сервер уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "fc-points", "category_id": "game-currency", "title": "FC Points", "variant": "Пакет и платформа уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "nintendo-code", "category_id": "game-keys", "title": "Код игры Nintendo", "variant": "Название игры и регион", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "crunchyroll", "category_id": "subscriptions", "title": "Crunchyroll Premium", "variant": "Срок и регион уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
        {"id": "exitlag", "category_id": "digital-services", "title": "ExitLag", "variant": "Срок и регион уточняются", "price": "Уточняется", "status": "Под заказ", "image": ""},
    ],
}

DEFAULT_CONSOLES = [
    {"id": "new3dsxl", "brand": "Nintendo", "meta": "New Nintendo 3DS XL · 2015", "name": "New Nintendo 3DS XL", "price": "Уточняется", "img": "", "alt": "New Nintendo 3DS XL", "status": "Под заказ"},
    {"id": "3dsxl", "brand": "Nintendo", "meta": "Оригинальная модель XL", "name": "Nintendo 3DS XL", "price": "Уточняется", "img": "/assets/console-3dsxl.webp", "alt": "Nintendo 3DS XL", "status": "Под заказ"},
    {"id": "2dsxl", "brand": "Nintendo", "meta": "New Nintendo 2DS XL · 2017", "name": "New Nintendo 2DS XL", "price": "Уточняется", "img": "/assets/console-2dsxl.webp", "alt": "New Nintendo 2DS XL", "status": "Под заказ"},
    {"id": "dslite", "brand": "Nintendo", "meta": "Nintendo DS Lite · 2006", "name": "Nintendo DS Lite", "price": "Уточняется", "img": "/assets/console-dslite.webp", "alt": "Nintendo DS Lite со стилусом", "status": "Под заказ"},
    {"id": "psp1000", "brand": "Sony", "meta": "PlayStation Portable · PSP-1000", "name": "Sony PSP-1000", "price": "Уточняется", "img": "/assets/console-psp1000.webp", "alt": "Sony PSP-1000", "status": "Под заказ"},
    {"id": "gbasp", "brand": "Nintendo", "meta": "Game Boy Advance SP · 2-е поколение", "name": "Game Boy Advance SP", "price": "Уточняется", "img": "/assets/console-gbasp.webp", "alt": "Game Boy Advance SP", "status": "Под заказ"},
    {"id": "psvita2000", "brand": "Sony", "meta": "PlayStation Vita Slim · PCH-2000", "name": "PS Vita Slim", "price": "Уточняется", "img": "", "alt": "PlayStation Vita Slim PCH-2000", "status": "Под заказ"},
]

DEFAULT_CONSOLE_CATEGORIES = [
    {"id": "nintendo", "name": "Nintendo", "icon": "▣"},
    {"id": "sony", "name": "Sony", "icon": "◇"},
]

ORDER_STATUSES = ["Новая", "Ищем вариант", "Цена согласована", "Заказан", "В пути", "Прибыл", "Выдан", "Отменён"]
DIGITAL_PAGE_SIZE = 12


def api_call(method, payload=None, timeout=40):
    data = json.dumps(payload or {}, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(
        f"{API}/{method}", data=data,
        headers={"Content-Type": "application/json; charset=utf-8"}, method="POST",
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        result = json.loads(response.read().decode("utf-8"))
    if not result.get("ok"):
        raise RuntimeError(f"Telegram API error in {method}: {result.get('description', 'unknown error')}")
    return result.get("result")


def send_message(chat_id, text, reply_markup=None):
    payload = {"chat_id": chat_id, "text": text}
    if reply_markup:
        payload["reply_markup"] = reply_markup
    return api_call("sendMessage", payload)


def send_photo(chat_id, photo_url, caption, reply_markup=None):
    payload = {"chat_id": chat_id, "photo": photo_url, "caption": caption[:1000]}
    if reply_markup:
        payload["reply_markup"] = reply_markup
    return api_call("sendPhoto", payload)


def answer_callback(callback_id, text=""):
    try:
        api_call("answerCallbackQuery", {"callback_query_id": callback_id, "text": text})
    except Exception:
        pass


def load_catalog():
    with DATA_LOCK:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        if not CATALOG_FILE.exists():
            save_catalog(DEFAULT_CATALOG)
        try:
            with CATALOG_FILE.open("r", encoding="utf-8") as file:
                catalog = json.load(file)
            if not isinstance(catalog.get("categories"), list) or not isinstance(catalog.get("products"), list):
                raise ValueError("Invalid catalog structure")
            return catalog
        except (OSError, json.JSONDecodeError, ValueError):
            save_catalog(DEFAULT_CATALOG)
            return json.loads(json.dumps(DEFAULT_CATALOG, ensure_ascii=False))


def save_catalog(catalog):
    write_json(CATALOG_FILE, catalog)


def write_json(path, value):
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    temp_path = path.with_suffix(path.suffix + ".tmp")
    with DATA_LOCK:
        with temp_path.open("w", encoding="utf-8") as file:
            json.dump(value, file, ensure_ascii=False, indent=2)
            file.flush()
            os.fsync(file.fileno())
        os.replace(temp_path, path)


def read_json(path, fallback):
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        write_json(path, fallback)
        return json.loads(json.dumps(fallback, ensure_ascii=False))
    try:
        with DATA_LOCK:
            with path.open("r", encoding="utf-8") as file:
                return json.load(file)
    except (OSError, json.JSONDecodeError):
        return json.loads(json.dumps(fallback, ensure_ascii=False))


def console_products():
    products = read_json(CONSOLE_FILE, DEFAULT_CONSOLES)
    return products if isinstance(products, list) else []


def console_categories():
    categories = read_json(CONSOLE_CATEGORIES_FILE, DEFAULT_CONSOLE_CATEGORIES)
    return categories if isinstance(categories, list) else []


def orders():
    data = read_json(ORDERS_FILE, [])
    return data if isinstance(data, list) else []


def save_orders(data):
    write_json(ORDERS_FILE, data)


def captcha_verified(user_id):
    values = read_json(CAPTCHA_FILE, {})
    expires = values.get(str(user_id), 0) if isinstance(values, dict) else 0
    if int(expires or 0) > int(time.time()):
        return True
    if isinstance(values, dict) and str(user_id) in values:
        values.pop(str(user_id), None)
        write_json(CAPTCHA_FILE, values)
    return False


def mark_captcha_verified(user_id):
    values = read_json(CAPTCHA_FILE, {})
    if not isinstance(values, dict):
        values = {}
    values[str(user_id)] = int(time.time()) + 30 * 24 * 60 * 60
    write_json(CAPTCHA_FILE, values)


def normalize_digital_products(data):
    category_names = {item.get("id"): item.get("name", "Цифровой товар") for item in data.get("categories", [])}
    result = []
    for product in data.get("products", []):
        result.append({
            "id": product.get("id", ""), "type": "digital", "categoryId": product.get("category_id", ""),
            "brand": product.get("brand", category_names.get(product.get("category_id"), "")),
            "name": product.get("title", "Цифровой товар"), "variant": product.get("variant", ""),
            "price": product.get("price", "Уточняется"), "status": product.get("status", "Под заказ"),
            "image": product.get("image", ""), "description": product.get("description", ""),
        })
    return result


def catalog():
    return load_catalog()


def is_admin_user(user_id):
    allowed = {value for value in (OWNER_CHAT_ID, DIGITAL_OWNER_CHAT_ID) if value.isdigit()}
    return str(user_id) in allowed


def order_recipient(product_type):
    if product_type == "digital":
        if DIGITAL_OWNER_CHAT_ID.isdigit() and DIGITAL_OWNER_CHAT_ID != OWNER_CHAT_ID:
            return DIGITAL_OWNER_CHAT_ID
        return ""
    return OWNER_CHAT_ID


def main_keyboard():
    rows = [
        [{"text": "🕹 Подзаказ техники"}, {"text": "🎁 Цифровые товары"}],
        [{"text": "📦 Мои заявки"}, {"text": "📍 В наличии в Москве"}],
    ]
    if APP_URL.startswith("https://"):
        rows.append([{"text": "🌐 Открыть Mini App", "web_app": {"url": APP_URL}}])
    rows.append([{"text": "💬 Поддержка"}])
    return {
        "keyboard": rows,
        "resize_keyboard": True,
        "is_persistent": True,
        "input_field_placeholder": "Выбери действие кнопкой",
    }


def main_menu(chat_id):
    rows = [
        [{"text": "Техника под заказ", "callback_data": "new_request"}, {"text": "Цифровые товары", "callback_data": "digital:open"}],
        [{"text": "Мои заказы", "callback_data": "my_orders"}, {"text": "В наличии в Москве", "url": CHANNEL_URL}],
        [{"text": "Поддержка", "callback_data": "support"}],
    ]
    if APP_URL.startswith("https://"):
        rows.insert(0, [{"text": "Открыть в веб", "web_app": {"url": APP_URL}}])
    send_message(chat_id, "Qhead Mobile\n\nВыбери, что хочешь открыть.", {"inline_keyboard": rows})

def show_support(chat_id):
    send_message(chat_id, "Выбери поддержку по типу заказа:", {"inline_keyboard": [
        [{"text": "🕹 Техника под заказ · @qqhead", "url": "https://t.me/qqhead"}],
        [{"text": "🎁 Цифровые товары · @QHeadCifra", "url": "https://t.me/QHeadCifra"}],
        [{"text": "← В меню", "callback_data": "menu"}],
    ]})


def show_client_orders(chat_id, user_id):
    recent = [item for item in orders() if item.get("client_id") == user_id][:8]
    if not recent:
        send_message(chat_id, "У тебя пока нет заявок. Выбери технику или цифровой товар в меню.", main_keyboard())
        return
    lines = ["ТВОИ ЗАЯВКИ"]
    for item in recent:
        label = "Цифровой товар" if item.get("type") == "digital" else "Техника под заказ"
        lines.append(f"\n{item.get('id', '—')} · {label}\n{item.get('product_name', 'Заявка')}\nСтатус: {item.get('status', 'Новая')}")
        if item.get("tracking"):
            lines.append(f"Трек-номер: {item['tracking']}")
    send_message(chat_id, "\n".join(lines), main_keyboard())


def show_captcha(chat_id, user_id, tries=0):
    rng = random.SystemRandom()
    left, right = rng.randint(2, 8), rng.randint(2, 8)
    answer = left + right
    choices = {answer, answer + rng.choice([-3, -2, 2, 3]), answer + rng.choice([-4, -1, 1, 4])}
    while len(choices) < 3:
        choices.add(answer + rng.choice([-5, -4, -3, -2, -1, 1, 2, 3, 4, 5]))
    values = list(choices)
    rng.shuffle(values)
    set_state(user_id, mode="captcha", step="captcha", answer=answer, captcha_tries=tries)
    keyboard = {"inline_keyboard": [[{"text": str(value), "callback_data": f"captcha:{value}"} for value in values]]}
    send_message(chat_id, f"Привет! Чтобы открыть Qhead Mobile, реши пример: {left} + {right} = ?", keyboard)


def set_state(user_id, **values):
    state = USER_STATE.get(user_id, {})
    state.update(values)
    state["updated"] = time.time()
    USER_STATE[user_id] = state
    return state


def get_state(user_id):
    state = USER_STATE.get(user_id)
    if state and time.time() - state.get("updated", 0) > STATE_TTL:
        USER_STATE.pop(user_id, None)
        return None
    return state


def start_custom_request(chat_id, user_id):
    set_state(user_id, mode="custom", step="item", item="", condition="Без разницы", wishes="")
    send_message(chat_id, "Опиши своими словами, какую технику ищешь. Каталога приставок в этой ветке нет.\n\nНапример: New Nintendo 3DS XL, белая, в хорошем состоянии.")


def send_condition_buttons(chat_id):
    keyboard = {"inline_keyboard": [
        [{"text": "Как новая", "callback_data": "condition:new"}, {"text": "Хорошее", "callback_data": "condition:good"}],
        [{"text": "Рабочая / бюджетная", "callback_data": "condition:budget"}, {"text": "Без разницы", "callback_data": "condition:any"}],
    ]}
    send_message(chat_id, "Какое состояние подойдёт?", keyboard)


def send_wishes_prompt(chat_id, user_id=None):
    keyboard = {"inline_keyboard": [[{"text": "Пропустить", "callback_data": "skip_wishes"}]]}
    state = get_state(user_id) if user_id else None
    if state and state.get("mode") == "digital":
        prompt = f"Привет! Ты выбрал «{state.get('product_title', state.get('item', 'цифровой товар'))}».\n\nУкажи регион, номинал или срок, если это важно. Я подготовлю заявку именно по этой позиции. Не присылай пароль, код подтверждения или данные карты."
    elif state and state.get("item"):
        prompt = f"Привет! Подберём «{state['item']}» в выбранном состоянии.\n\nДобавь цвет, комплект, бюджет или регион. Не присылай пароль, код подтверждения или данные карты."
    else:
        prompt = "Добавь пожелания: цвет, комплект, бюджет или регион. Не присылай пароль, данные карты или код подтверждения."
    send_message(chat_id, prompt, keyboard)


def show_request_preview(chat_id, user_id):
    state = get_state(user_id)
    if not state:
        main_menu(chat_id)
        return
    text = (
        "Проверь заявку:\n\n"
        f"Запрос: {state.get('item', '—')}\n"
        f"Категория: {state.get('category', 'Под заказ')}\n"
        f"Состояние: {state.get('condition', 'Без разницы')}\n"
        f"Пожелания: {state.get('wishes') or 'Не указаны'}"
    )
    set_state(user_id, step="confirm")
    keyboard = {"inline_keyboard": [
        [{"text": "✅ Подтвердить заявку", "callback_data": "request:confirm"}],
        [{"text": "Изменить описание", "callback_data": "request:edit"}, {"text": "Отменить", "callback_data": "request:cancel"}],
    ]}
    send_message(chat_id, text, keyboard)


def submit_request(chat_id, user, user_id):
    state = get_state(user_id)
    if not state or not state.get("item"):
        send_message(chat_id, "Заявка устарела. Начни заново через меню.", main_keyboard())
        return
    is_digital = state.get("mode") == "digital"
    recipient = order_recipient("digital" if is_digital else "custom")
    if not recipient:
        explanation = "Не настроен получатель цифровых заявок. Напиши менеджеру позже." if is_digital else "Бот ещё настраивается и не может переслать заявку. Попробуй позже."
        send_message(chat_id, explanation, main_keyboard())
        return
    now = time.time()
    if now - LAST_SUBMISSION.get(user_id, 0) < 30:
        send_message(chat_id, "Подожди немного перед отправкой следующей заявки.", main_keyboard())
        return
    current_time = datetime.now(timezone.utc)
    for recent in orders():
        if recent.get("client_id") != user_id:
            continue
        try:
            created_at = datetime.fromisoformat(recent.get("created_at", ""))
            if (current_time - created_at).total_seconds() < 30:
                send_message(chat_id, "Подожди немного перед отправкой следующей заявки.", main_keyboard())
                return
        except ValueError:
            pass

    name = " ".join(part for part in (user.get("first_name"), user.get("last_name")) if part) or "не указано"
    username = f"@{user['username']}" if user.get("username") else "нет username"
    order_id = f"QH-{datetime.now(timezone.utc).strftime('%y%m%d-%H%M%S')}-{user_id % 10000:04d}"
    product_name = state.get("product_title") or state.get("item", "Техника под заказ")
    customer_message = (
        f"Здравствуйте! Хочу заказать в Qhead Mobile: {product_name}.\n\n"
        f"Категория: {state.get('category', 'Под заказ')}\n"
        f"Состояние: {state.get('condition', 'Без разницы')}\n"
        f"Регион / номинал: {state.get('variant', 'Не требуется')}\n"
        f"Пожелания: {state.get('wishes') or 'Обсудим с менеджером'}"
    )
    order_kind = "ЦИФРОВАЯ ЗАЯВКА" if is_digital else "ЗАЯВКА НА ТЕХНИКУ"
    owner_message = (
        f"{order_kind} · {order_id}\n\n"
        f"Запрос: {state.get('item', '—')}\n"
        f"Категория: {state.get('category', 'Под заказ')}\n"
        f"Состояние: {state.get('condition', 'Без разницы')}\n"
        f"Пожелания: {state.get('wishes') or 'Не указаны'}\n\n"
        f"Сообщение клиента:\n{customer_message}\n\n"
        f"Клиент: {name}\nTelegram: {username}\nID: {user_id}"
    )
    try:
        send_message(recipient, owner_message)
    except Exception:
        send_message(chat_id, "Не получилось доставить заявку менеджеру. Попробуй ещё раз чуть позже.", main_keyboard())
        return
    all_orders = orders()
    all_orders.insert(0, {
        "id": order_id, "type": state.get("mode", "custom"), "product_id": state.get("product_id", ""),
        "product_name": product_name, "client_id": user_id, "client_name": name, "username": username,
        "wish": state.get("wishes", ""), "client_message": customer_message, "status": "Новая",
        "tracking": "", "note": "", "created_at": datetime.now(timezone.utc).isoformat(),
        "notification_status": "sent",
        # Future extension: trigger digital delivery only after a verified server-side payment webhook.
        "fulfillment_status": "manual_pending" if state.get("mode") == "digital" else "not_applicable",
    })
    save_orders(all_orders)
    LAST_SUBMISSION[user_id] = now
    USER_STATE.pop(user_id, None)
    send_message(chat_id, f"Заявка {order_id} отправлена Qhead Mobile. Ответ придёт сюда, в этот чат.", main_keyboard())
    support_user = "QHeadCifra" if is_digital else "qqhead"
    support_title = "цифровым товарам" if is_digital else "технике под заказ"
    send_message(chat_id, f"Поддержка по {support_title}: @{support_user}", {
        "inline_keyboard": [[{"text": f"Написать @{support_user}", "url": f"https://t.me/{support_user}"}]]
    })


def deliver_digital_product_after_verified_payment(order):
    """Extension point only: call after verifying a provider webhook, payment, amount, and order server-side."""
    raise NotImplementedError("Digital fulfillment is disabled until a payment provider is integrated")


def show_digital_categories(chat_id):
    data = catalog()
    # Compact two-column, service-first menu, similar to digital storefronts,
    # while keeping every button comfortably readable on mobile Telegram.
    visible_categories = [cat for cat in data["categories"] if any(
        p.get("category_id") == cat.get("id") and p.get("status") != "Скрыт"
        for p in data["products"]
    )]
    rows = []
    for offset in range(0, len(visible_categories), 2):
        rows.append([{"text": f"{cat.get('icon', '◇')} {cat['name']}", "callback_data": f"digital:cat:{cat['id']}"}
                     for cat in visible_categories[offset:offset + 2]])
    rows.append([{"text": "← Главное меню", "callback_data": "menu"}])
    send_message(chat_id, "🟠 QHEAD MOBILE · ЦИФРОВОЙ МАРКЕТ\n\nВыбери направление. В карточке покажем цену, срок и доступность. Заказ пока оформляется через менеджера — без оплаты и автовыдачи.", {"inline_keyboard": rows})


def show_digital_category(chat_id, category_id, page=0):
    data = catalog()
    category = next((cat for cat in data["categories"] if cat["id"] == category_id), None)
    if not category:
        show_digital_categories(chat_id)
        return
    products = [p for p in data["products"] if p.get("category_id") == category_id and p.get("status") != "Скрыт"]
    page_count = max(1, (len(products) + DIGITAL_PAGE_SIZE - 1) // DIGITAL_PAGE_SIZE)
    page = max(0, min(int(page), page_count - 1))
    start = page * DIGITAL_PAGE_SIZE
    rows = []
    page_products = products[start:start + DIGITAL_PAGE_SIZE]
    for product in page_products:
        title = str(product.get("title", "Цифровой товар")).strip()
        price = str(product.get("price", "Уточняется")).strip()
        # Telegram button labels are limited; keep custom product names from breaking the menu.
        label = f"◈ {title[:36]} · {price[:14]}"
        rows.append([{"text": label[:64], "callback_data": f"digital:item:{product['id']}"}])
    if page_count > 1:
        nav = []
        if page > 0:
            nav.append({"text": "← Назад", "callback_data": f"digital:page:{category_id}:{page - 1}"})
        nav.append({"text": f"{page + 1}/{page_count}", "callback_data": "digital:noop"})
        if page + 1 < page_count:
            nav.append({"text": "Дальше →", "callback_data": f"digital:page:{category_id}:{page + 1}"})
        rows.append(nav)
    rows.append([{"text": "← Категории", "callback_data": "digital:open"}])
    page_hint = f"\nСтраница {page + 1} из {page_count}." if page_count > 1 else ""
    empty_hint = "\nВ этой категории пока нет доступных товаров." if not products else ""
    stock_hint = "\nЦена и наличие указаны в карточке товара." if page_products else ""
    send_message(chat_id, f"{category.get('icon', '◇')} QHEAD · {category['name']}\n\nВыбери позицию:{page_hint}{stock_hint}{empty_hint}", {"inline_keyboard": rows})


def show_digital_item(chat_id, product_id):
    data = catalog()
    product = next((p for p in data["products"] if p["id"] == product_id and p.get("status") != "Скрыт"), None)
    if not product:
        send_message(chat_id, "Товар больше не доступен. Выбери другой.")
        show_digital_categories(chat_id)
        return
    category = next((c for c in data["categories"] if c["id"] == product.get("category_id")), None)
    description = (
        f"🟠 QHEAD MOBILE · ЦИФРОВОЙ ТОВАР\n\n"
        f"{category['name'] if category else 'Цифровой товар'}\n"
        f"{product['title']}\n\n"
        f"🌐 Регион / номинал: {product.get('variant', 'Уточнить')}\n"
        f"💳 Цена: {product.get('price', 'Уточняется')}\n"
        f"📦 Статус: {product.get('status', 'Уточнить')}\n"
        "⚙️ Выдача: после согласования с менеджером"
    )
    if product.get("description"):
        description += f"\n{product['description']}"
    keyboard = {"inline_keyboard": [
        [{"text": "Оформить заявку", "callback_data": f"digital:order:{product_id}"}],
        [{"text": "Поддержка · @QHeadCifra", "url": "https://t.me/QHeadCifra"}],
        [{"text": "← К товарам", "callback_data": f"digital:cat:{product.get('category_id', '')}"}],
    ]}
    photo_url = product.get("image", "")
    if photo_url.startswith("/uploads/") and APP_URL.startswith("https://"):
        photo_url = APP_URL + photo_url
    if photo_url.startswith("https://"):
        try:
            send_photo(chat_id, photo_url, description, keyboard)
            return
        except Exception:
            pass
    send_message(chat_id, description, keyboard)


def start_digital_request(chat_id, user_id, product_id):
    data = catalog()
    product = next((p for p in data["products"] if p["id"] == product_id and p.get("status") != "Скрыт"), None)
    if not product:
        send_message(chat_id, "Товар больше не доступен.")
        show_digital_categories(chat_id)
        return
    category = next((c for c in data["categories"] if c["id"] == product.get("category_id")), None)
    request_item = f"{category['name'] if category else 'Цифровой товар'} → {product['title']}"
    variant = product.get("variant", "Уточнить")
    price = product.get("price", "Уточняется")
    set_state(user_id, mode="digital", step="wishes", item=request_item, product_title=product["title"], product_id=product_id, category=category["name"] if category else "Цифровые товары", condition="Не требуется", variant=variant, price=price, wishes="")
    send_wishes_prompt(chat_id, user_id)


def admin_keyboard():
    rows = [
        [{"text": "📋 Заявки", "callback_data": "admin:orders"}],
        [{"text": "Категории", "callback_data": "admin:categories"}, {"text": "Товары", "callback_data": "admin:products"}],
        [{"text": "➕ Категория", "callback_data": "admin:add-category"}, {"text": "➕ Товар", "callback_data": "admin:add-product"}],
    ]
    if APP_URL.startswith("https://"):
        rows.append([{"text": "🛠 Полная панель в Mini App", "web_app": {"url": APP_URL}}])
    rows.append([{"text": "← Главное меню", "callback_data": "menu"}])
    return {"inline_keyboard": rows}


def show_admin_orders(chat_id):
    recent = orders()[:12]
    rows = [[{"text": f"{'ЦИФРА' if item.get('type') == 'digital' else 'ТЕХНИКА'} · {item.get('id')} · {item.get('status', 'Новая')} · {item.get('product_name', 'Заявка')[:12]}", "callback_data": f"admin:order:{item.get('id')}"}] for item in recent]
    rows.append([{"text": "← Админка", "callback_data": "admin:home"}])
    send_message(chat_id, "Последние заявки. Открой заявку, чтобы менять статус или трек-номер:", {"inline_keyboard": rows})


def show_admin_order(chat_id, order_id):
    order = next((item for item in orders() if item.get("id") == order_id), None)
    if not order:
        send_message(chat_id, "Заявка не найдена.", admin_keyboard())
        return
    index = ORDER_STATUSES.index(order.get("status")) if order.get("status") in ORDER_STATUSES else 0
    next_index = min(index + 1, len(ORDER_STATUSES) - 1)
    rows = []
    if next_index != index:
        rows.append([{"text": f"Статус → {ORDER_STATUSES[next_index]}", "callback_data": f"admin:status:{order_id}:{next_index}"}])
    rows.extend([
        [{"text": "Добавить / изменить трек-номер", "callback_data": f"admin:tracking:{order_id}"}],
        [{"text": "Отменить заявку", "callback_data": f"admin:status:{order_id}:{ORDER_STATUSES.index('Отменён')}"}],
        [{"text": "← К заявкам", "callback_data": "admin:orders"}],
    ])
    summary = f"{'ЦИФРОВАЯ ЗАЯВКА' if order.get('type') == 'digital' else 'ЗАЯВКА НА ТЕХНИКУ'} · {order.get('id')} · {order.get('product_name')}\nСтатус: {order.get('status')}\nТрек-номер: {order.get('tracking') or 'не указан'}\nЗаметка: {order.get('note') or '—'}\n\n{order.get('client_message', '')}"
    send_message(chat_id, summary, {"inline_keyboard": rows})


def show_admin_categories(chat_id):
    data = catalog()
    rows = [[{"text": f"{c.get('icon', '◇')} {c['name']}", "callback_data": f"admin:category:{c['id']}"}] for c in data["categories"]]
    rows.append([{"text": "← Админка", "callback_data": "admin:home"}])
    send_message(chat_id, "Цифровые категории — нажми для изменения или удаления:", {"inline_keyboard": rows})


def show_admin_products(chat_id):
    data = catalog()
    rows = []
    for product in data["products"]:
        title = product["title"][:27]
        rows.append([{"text": f"{title} · {product.get('price', 'Уточняется')}", "callback_data": f"admin:product:{product['id']}"}])
    rows.append([{"text": "← Админка", "callback_data": "admin:home"}])
    send_message(chat_id, "Цифровые товары — нажми для редактирования:", {"inline_keyboard": rows})


def handle_admin_callback(chat_id, user_id, data):
    if not is_admin_user(user_id):
        send_message(chat_id, "Эта панель доступна только владельцу.")
        return
    store = catalog()
    if data == "admin:home":
        send_message(chat_id, "УПРАВЛЕНИЕ ЦИФРОВЫМ КАТАЛОГОМ", admin_keyboard())
    elif data == "admin:orders":
        show_admin_orders(chat_id)
    elif data.startswith("admin:order:"):
        show_admin_order(chat_id, data.split(":", 2)[2])
    elif data.startswith("admin:status:"):
        parts = data.split(":", 3)
        try:
            order_id, status = parts[2], ORDER_STATUSES[int(parts[3])]
        except (IndexError, ValueError):
            send_message(chat_id, "Не удалось прочитать статус заявки.", admin_keyboard())
            return
        all_orders = orders()
        order = next((item for item in all_orders if item.get("id") == order_id), None)
        if not order:
            send_message(chat_id, "Заявка не найдена.", admin_keyboard())
            return
        changed = order.get("status") != status
        order["status"] = status
        order["updated_at"] = datetime.now(timezone.utc).isoformat()
        save_orders(all_orders)
        if changed and order.get("client_id"):
            try:
                send_message(order["client_id"], f"По заявке {order_id} обновился статус: {status}.")
            except Exception:
                pass
        show_admin_order(chat_id, order_id)
    elif data.startswith("admin:tracking:"):
        order_id = data.split(":", 2)[2]
        set_state(user_id, mode="admin", step="update_tracking", order_id=order_id)
        send_message(chat_id, "Пришли трек-номер одним сообщением. Чтобы очистить его, отправь —.")
    elif data == "admin:categories":
        show_admin_categories(chat_id)
    elif data == "admin:products":
        show_admin_products(chat_id)
    elif data == "admin:add-category":
        set_state(user_id, mode="admin", step="add_category")
        send_message(chat_id, "Напиши название новой категории.")
    elif data == "admin:add-product":
        rows = [[{"text": c["name"], "callback_data": f"admin:choose-category:{c['id']}"}] for c in store["categories"]]
        rows.append([{"text": "← Админка", "callback_data": "admin:home"}])
        send_message(chat_id, "Выбери категорию для нового товара:", {"inline_keyboard": rows})
    elif data.startswith("admin:choose-category:"):
        category_id = data.split(":", 2)[2]
        if not any(c["id"] == category_id for c in store["categories"]):
            send_message(chat_id, "Категория не найдена.")
            return
        set_state(user_id, mode="admin", step="add_product", category_id=category_id)
        send_message(chat_id, "Одним сообщением через символ | пришли поля:\nНазвание | регион/номинал | цена | наличие | https-ссылка на фото | бренд (необязательно)\n\nПример: Apple Gift Card | США · $10 | 1200 ₽ | Под заказ | https://... | Apple")
    elif data.startswith("admin:category:"):
        category_id = data.split(":", 2)[2]
        category = next((c for c in store["categories"] if c["id"] == category_id), None)
        if category:
            keyboard = {"inline_keyboard": [
                [{"text": "Переименовать", "callback_data": f"admin:rename-category:{category_id}"}],
                [{"text": "Удалить категорию и товары", "callback_data": f"admin:delete-category:{category_id}"}],
                [{"text": "← Категории", "callback_data": "admin:categories"}],
            ]}
            send_message(chat_id, f"Категория: {category['name']}", keyboard)
    elif data.startswith("admin:rename-category:"):
        category_id = data.split(":", 2)[2]
        set_state(user_id, mode="admin", step="rename_category", category_id=category_id)
        send_message(chat_id, "Напиши новое название категории.")
    elif data.startswith("admin:delete-category:"):
        category_id = data.split(":", 2)[2]
        store["categories"] = [c for c in store["categories"] if c["id"] != category_id]
        store["products"] = [p for p in store["products"] if p.get("category_id") != category_id]
        save_catalog(store)
        send_message(chat_id, "Категория и её товары удалены.", admin_keyboard())
    elif data.startswith("admin:product:"):
        product_id = data.split(":", 2)[2]
        product = next((p for p in store["products"] if p["id"] == product_id), None)
        if product:
            keyboard = {"inline_keyboard": [
                [{"text": "Изменить цену", "callback_data": f"admin:price:{product_id}"}],
                [{"text": "Изменить товар целиком", "callback_data": f"admin:edit-product:{product_id}"}],
                [{"text": "Удалить товар", "callback_data": f"admin:delete-product:{product_id}"}],
                [{"text": "← Товары", "callback_data": "admin:products"}],
            ]}
            send_message(chat_id, f"{product['title']}\nРегион / номинал: {product.get('variant', 'Уточнить')}\nЦена: {product.get('price', 'Уточняется')}\nНаличие: {product.get('status', 'Под заказ')}", keyboard)
    elif data.startswith("admin:price:"):
        product_id = data.split(":", 2)[2]
        set_state(user_id, mode="admin", step="edit_price", product_id=product_id)
        send_message(chat_id, "Напиши новую цену или «Уточняется».")
    elif data.startswith("admin:edit-product:"):
        product_id = data.split(":", 2)[2]
        set_state(user_id, mode="admin", step="edit_product", product_id=product_id)
        send_message(chat_id, "Одним сообщением через | пришли новые поля:\nНазвание | регион/номинал | цена | наличие | https-ссылка на фото | бренд (необязательно)")
    elif data.startswith("admin:delete-product:"):
        product_id = data.split(":", 2)[2]
        store["products"] = [p for p in store["products"] if p["id"] != product_id]
        save_catalog(store)
        send_message(chat_id, "Товар удалён.", admin_keyboard())


def slugify(value):
    value = re.sub(r"[^a-zA-Z0-9а-яА-ЯёЁ]+", "-", value.strip().lower()).strip("-")
    return value[:24] or "category"


def handle_admin_message(chat_id, user_id, text):
    state = get_state(user_id) or {}
    step = state.get("step")
    store = catalog()
    if step == "update_tracking":
        all_orders = orders()
        order = next((item for item in all_orders if item.get("id") == state.get("order_id")), None)
        if not order:
            send_message(chat_id, "Заявка не найдена.", admin_keyboard())
            USER_STATE.pop(user_id, None)
            return
        order["tracking"] = "" if text.strip() == "—" else text.strip()[:120]
        order["updated_at"] = datetime.now(timezone.utc).isoformat()
        save_orders(all_orders)
        USER_STATE.pop(user_id, None)
        show_admin_order(chat_id, order["id"])
        if order.get("client_id") and order.get("tracking"):
            try:
                send_message(order["client_id"], f"По заявке {order['id']} добавлен трек-номер: {order['tracking']}")
            except Exception:
                pass
    elif step == "add_category":
        name = text.strip()[:60]
        if not name:
            send_message(chat_id, "Название не должно быть пустым.")
            return
        category_id = f"{slugify(name)}-{int(time.time())}"
        store["categories"].append({"id": category_id, "name": name, "icon": "◇"})
        save_catalog(store)
        USER_STATE.pop(user_id, None)
        send_message(chat_id, f"Категория «{name}» добавлена.", admin_keyboard())
    elif step == "rename_category":
        category = next((c for c in store["categories"] if c["id"] == state.get("category_id")), None)
        if not category:
            send_message(chat_id, "Категория не найдена.", admin_keyboard())
            return
        category["name"] = text.strip()[:60]
        save_catalog(store)
        USER_STATE.pop(user_id, None)
        send_message(chat_id, "Название категории изменено.", admin_keyboard())
    elif step in ("add_product", "edit_product"):
        parts = [part.strip() for part in text.split("|")]
        if len(parts) < 3 or not parts[0]:
            send_message(chat_id, "Нужно минимум три поля: название | регион/номинал | цена.")
            return
        title, variant, price = parts[:3]
        status = parts[3] if len(parts) > 3 and parts[3] else "Под заказ"
        image = parts[4] if len(parts) > 4 else ""
        brand = parts[5][:60] if len(parts) > 5 else ""
        if image and not image.startswith("https://"):
            send_message(chat_id, "Фото должно быть общедоступной https-ссылкой. Попробуй ещё раз.")
            return
        if step == "add_product":
            product_id = f"{slugify(title)}-{int(time.time())}"
            product = {"id": product_id, "category_id": state.get("category_id"), "title": title[:100], "brand": brand, "variant": variant[:100], "price": price[:60] or "Уточняется", "status": status[:50], "image": image}
            store["products"].append(product)
            message = f"Товар «{product['title']}» добавлен."
        else:
            product = next((p for p in store["products"] if p["id"] == state.get("product_id")), None)
            if not product:
                send_message(chat_id, "Товар не найден.", admin_keyboard())
                return
            product.update({"title": title[:100], "variant": variant[:100], "price": price[:60] or "Уточняется", "status": status[:50]})
            if brand:
                product["brand"] = brand
            if image:
                product["image"] = image
            message = f"Товар «{product['title']}» обновлён."
        save_catalog(store)
        USER_STATE.pop(user_id, None)
        send_message(chat_id, message, admin_keyboard())
    elif step == "edit_price":
        product = next((p for p in store["products"] if p["id"] == state.get("product_id")), None)
        if not product:
            send_message(chat_id, "Товар не найден.", admin_keyboard())
            return
        product["price"] = text.strip()[:60] or "Уточняется"
        save_catalog(store)
        USER_STATE.pop(user_id, None)
        send_message(chat_id, f"Цена для «{product['title']}» изменена на: {product['price']}.", admin_keyboard())


def handle_callback(callback):
    callback_id = callback.get("id")
    message = callback.get("message") or {}
    chat = message.get("chat") or {}
    user = callback.get("from") or {}
    chat_id, user_id = chat.get("id"), user.get("id")
    data = callback.get("data", "")
    answer_callback(callback_id)
    if chat.get("type") != "private" or not chat_id or not user_id:
        return
    if data.startswith("captcha:"):
        state = get_state(user_id) or {}
        if state.get("step") != "captcha":
            if not is_admin_user(user_id) and not captcha_verified(user_id):
                show_captcha(chat_id, user_id)
            else:
                main_menu(chat_id)
            return
        try:
            selected = int(data.split(":", 1)[1])
        except ValueError:
            show_captcha(chat_id, user_id)
            return
        if selected == state.get("answer"):
            mark_captcha_verified(user_id)
            USER_STATE.pop(user_id, None)
            main_menu(chat_id)
        else:
            tries = int(state.get("captcha_tries", 0)) + 1
            if tries >= 3:
                USER_STATE.pop(user_id, None)
                send_message(chat_id, "Ответ не подошёл. Напиши /start, чтобы пройти проверку ещё раз.")
            else:
                show_captcha(chat_id, user_id, tries)
        return
    if not is_admin_user(user_id) and not captcha_verified(user_id):
        show_captcha(chat_id, user_id)
        return
    if data == "menu":
        main_menu(chat_id)
    elif data == "my_orders":
        show_client_orders(chat_id, user_id)
    elif data == "support":
        show_support(chat_id)
    elif data == "new_request":
        start_custom_request(chat_id, user_id)
    elif data == "how":
        send_message(chat_id, "Mini App: выбираешь модель из витрины или пишешь свободный запрос.\nБот: каталога приставок нет — клиент сам описывает, что ищет.\nЦифровые товары: отдельная ветка с категориями и товарами.\n\nЗаявки сначала согласуем по цене. Пароли и коды подтверждения не нужны.", main_keyboard())
    elif data == "digital:open":
        show_digital_categories(chat_id)
    elif data.startswith("digital:cat:"):
        show_digital_category(chat_id, data.split(":", 2)[2])
    elif data.startswith("digital:page:"):
        try:
            _, _, category_id, page = data.split(":", 3)
            show_digital_category(chat_id, category_id, int(page))
        except (ValueError, TypeError):
            show_digital_categories(chat_id)
    elif data == "digital:noop":
        pass
    elif data.startswith("digital:item:"):
        show_digital_item(chat_id, data.split(":", 2)[2])
    elif data.startswith("digital:order:"):
        start_digital_request(chat_id, user_id, data.split(":", 2)[2])
    elif data.startswith("condition:"):
        state = get_state(user_id)
        if not state or state.get("step") != "condition":
            send_message(chat_id, "Начни заявку заново через меню.", main_keyboard())
            return
        state["condition"] = {"condition:new": "Как новая", "condition:good": "Хорошее", "condition:budget": "Рабочая / бюджетная", "condition:any": "Без разницы"}.get(data, "Без разницы")
        set_state(user_id, step="wishes")
        send_wishes_prompt(chat_id, user_id)
    elif data == "skip_wishes":
        state = get_state(user_id)
        if state and state.get("step") == "wishes":
            state["wishes"] = state.get("wishes", "")
            show_request_preview(chat_id, user_id)
        else:
            main_menu(chat_id)
    elif data == "request:confirm":
        if (get_state(user_id) or {}).get("step") == "confirm":
            submit_request(chat_id, user, user_id)
        else:
            send_message(chat_id, "Заявка устарела. Начни заново.", main_keyboard())
    elif data == "request:edit":
        start_custom_request(chat_id, user_id)
    elif data == "request:cancel":
        USER_STATE.pop(user_id, None)
        send_message(chat_id, "Заявка отменена.", main_keyboard())
    elif data.startswith("admin:"):
        handle_admin_callback(chat_id, user_id, data)


def handle_message(message):
    chat = message.get("chat") or {}
    user = message.get("from") or {}
    chat_id, user_id = chat.get("id"), user.get("id")
    text = (message.get("text") or "").strip()
    if chat.get("type") != "private" or not chat_id or not user_id:
        return
    if text.startswith("/start"):
        USER_STATE.pop(user_id, None)
        if is_admin_user(user_id) or captcha_verified(user_id):
            main_menu(chat_id)
        else:
            show_captcha(chat_id, user_id)
        return
    if text.startswith("/myid"):
        send_message(chat_id, f"Твой Telegram ID: {user_id}")
        return
    if text.startswith("/orders"):
        if is_admin_user(user_id):
            show_admin_orders(chat_id)
        else:
            send_message(chat_id, "Команда доступна только владельцу.")
        return
    if text.startswith("/admin"):
        if is_admin_user(user_id):
            send_message(chat_id, "УПРАВЛЕНИЕ ЦИФРОВЫМ КАТАЛОГОМ", admin_keyboard())
        else:
            send_message(chat_id, "Команда доступна только владельцу.")
        return

    if not is_admin_user(user_id) and not captcha_verified(user_id):
        show_captcha(chat_id, user_id)
        return

    if text == "🕹 Подзаказ техники":
        start_custom_request(chat_id, user_id)
        return
    if text == "🎁 Цифровые товары":
        show_digital_categories(chat_id)
        return
    if text == "📦 Мои заявки":
        show_client_orders(chat_id, user_id)
        return
    if text == "📍 В наличии в Москве":
        send_message(chat_id, "Актуальное наличие в Москве — в канале Qhead Mobile.", {
            "inline_keyboard": [[{"text": "Открыть канал", "url": CHANNEL_URL}]]
        })
        return
    if text == "💬 Поддержка":
        show_support(chat_id)
        return

    state = get_state(user_id) or {}
    if state.get("mode") == "admin":
        if not is_admin_user(user_id):
            USER_STATE.pop(user_id, None)
            send_message(chat_id, "Доступ закрыт.")
            return
        handle_admin_message(chat_id, user_id, text)
        return

    if state.get("step") == "item":
        if not text:
            send_message(chat_id, "Опиши модель или технику словами.")
        elif len(text) > 1000:
            send_message(chat_id, "Сократи описание до 1000 символов.")
        else:
            set_state(user_id, item=text, step="condition")
            send_condition_buttons(chat_id)
    elif state.get("step") == "wishes":
        if len(text) > 1000:
            send_message(chat_id, "Сократи пожелания до 1000 символов.")
        else:
            old_wishes = state.get("wishes", "")
            if state.get("mode") == "digital":
                wishes = f"{old_wishes}\nПожелания: {text or 'не указаны'}"
            else:
                wishes = text
            set_state(user_id, wishes=wishes, step="confirm")
            show_request_preview(chat_id, user_id)
    elif state.get("step") == "confirm":
        send_message(chat_id, "Проверь заявку и нажми одну из кнопок под сообщением.")
    else:
        main_menu(chat_id)


def handle_update(update):
    if update.get("callback_query"):
        handle_callback(update["callback_query"])
    elif update.get("message"):
        handle_message(update["message"])


WEB_LAST_SUBMISSION = {}


def verify_webapp_init_data(raw):
    if not TOKEN or not raw or len(raw) > 4096:
        return None
    try:
        pairs = parse_qsl(raw, keep_blank_values=True, strict_parsing=True)
    except ValueError:
        return None
    fields = {}
    for key, value in pairs:
        if key in fields:
            return None
        fields[key] = value
    supplied_hash = fields.pop("hash", "")
    auth_date = fields.get("auth_date", "")
    try:
        if abs(time.time() - int(auth_date)) > 86400:
            return None
    except (TypeError, ValueError):
        return None
    check = "\n".join(f"{key}={value}" for key, value in sorted(fields.items()))
    secret = hmac.new(b"WebAppData", TOKEN.encode("utf-8"), hashlib.sha256).digest()
    expected = hmac.new(secret, check.encode("utf-8"), hashlib.sha256).hexdigest()
    if not supplied_hash or not hmac.compare_digest(expected, supplied_hash):
        return None
    try:
        user = json.loads(fields.get("user", "{}"))
        user_id = int(user["id"])
    except (ValueError, TypeError, KeyError, json.JSONDecodeError):
        return None
    if user_id <= 0:
        return None
    return user_id, user



def availability_products():
    return {
        (kind, product["id"]): product
        for kind, products in (("console", console_products()), ("digital", catalog()["products"]))
        for product in products
        if product.get("id") and product.get("status") != "Скрыт"
    }


def deliver_availability_alerts():
    while True:
        try:
            products = availability_products()
            with AVAILABILITY_LOCK:
                pending = read_json(AVAILABILITY_FILE, [])
            for alert in pending:
                kind, product_id = alert["type"], alert["id"]
                product = products.get((kind, product_id))
                if not product or product.get("status") != "В наличии":
                    continue
                name = product.get("name") or product.get("title") or product_id
                try:
                    send_message(alert["user"], f"{name} в наличии. Открой Qhead Mobile, чтобы посмотреть товар.")
                except Exception:
                    continue
                with AVAILABILITY_LOCK:
                    current = read_json(AVAILABILITY_FILE, [])
                    write_json(AVAILABILITY_FILE, [item for item in current if item != alert])
        except Exception as error:
            print(f"Availability alerts error: {type(error).__name__}", flush=True)
        time.sleep(60)

class MiniAppHandler(BaseHTTPRequestHandler):
    def log_message(self, _format, *_args):
        return

    def send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        self.end_headers()
        self.wfile.write(body)

    def read_payload(self, limit=8192):
        size = int(self.headers.get("Content-Length", "0"))
        if size < 2 or size > limit:
            raise ValueError("invalid_size")
        return json.loads(self.rfile.read(size).decode("utf-8"))

    def identity(self, payload=None):
        raw = self.headers.get("X-Telegram-Init-Data", "")
        if not raw and isinstance(payload, dict):
            raw = str(payload.get("initData", ""))
        return verify_webapp_init_data(raw)

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path in ("/", "/miniapp.html"):
            try:
                body = (Path(__file__).resolve().parent / "miniapp.html").read_bytes()
            except OSError:
                self.send_error(500)
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://telegram.org; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'")
            self.end_headers()
            self.wfile.write(body)
            return
        if path == "/api/catalog":
            digital = catalog()
            self.send_json(200, {
                "categories": digital["categories"],
                "digitalProducts": [p for p in normalize_digital_products(digital) if p.get("status") != "Скрыт"],
                "consoleProducts": [p for p in console_products() if p.get("status") != "Скрыт"],
                "consoleCategories": console_categories(),
            })
            return
        if path == "/api/availability":
            self.availability()
            return
        if path == "/api/my/orders":
            identity = self.identity()
            if not identity:
                self.send_json(401, {"error": "telegram_auth_failed"})
                return
            if not is_admin_user(identity[0]) and not captcha_verified(identity[0]):
                self.send_json(403, {"error": "captcha_required"})
                return
            own_orders = [item for item in orders() if item.get("client_id") == identity[0]]
            public_orders = [{key: item.get(key) for key in ("id", "product_name", "client_message", "status", "tracking", "created_at")} for item in own_orders]
            self.send_json(200, {"orders": public_orders})
            return
        if path == "/api/admin/data":
            identity = self.identity()
            if not identity or not is_admin_user(identity[0]):
                self.send_json(403, {"error": "owner_only"})
                return
            self.send_json(200, {"categories": catalog()["categories"], "consoleCategories": console_categories(), "digitalProducts": catalog()["products"], "consoleProducts": console_products(), "orders": orders(), "statuses": ORDER_STATUSES})
            return
        if path == "/api/admin/foxreload/categories":
            identity = self.identity()
            if not identity or not is_admin_user(identity[0]):
                self.send_json(403, {"error": "owner_only"})
                return
            try:
                self.send_json(200, {"categories": foxreload_categories()})
            except FoxReloadError as error:
                self.send_json(error.status, {"error": error.code})
            return
        if path == "/api/admin/foxreload/search":
            identity = self.identity()
            if not identity or not is_admin_user(identity[0]):
                self.send_json(403, {"error": "owner_only"})
                return
            params = parse_qs(urlsplit(self.path).query)
            query = params.get("q", [""])[0].strip()[:80]
            category_ref = params.get("category", [""])[0].strip()[:100]
            if len(query) < 2:
                self.send_json(400, {"error": "foxreload_query_too_short"})
                return
            if not re.fullmatch(r"[A-Za-z0-9._-]{1,100}", category_ref):
                self.send_json(400, {"error": "foxreload_category_required"})
                return
            try:
                self.send_json(200, {"products": foxreload_search(query, category_ref)})
            except FoxReloadError as error:
                self.send_json(error.status, {"error": error.code})
            return
        if path.startswith("/assets/") or path.startswith("/public/assets/"):
            asset_prefix = "/public/assets/" if path.startswith("/public/assets/") else "/assets/"
            name = path[len(asset_prefix):]
            mime = PUBLIC_ASSETS.get(name)
            immutable = bool(re.fullmatch(r"digital-[a-z0-9-]+-(?:400|800)-[a-f0-9]{12}\.(webp|avif)", name))
            if immutable:
                mime = "image/avif" if name.endswith(".avif") else "image/webp"
            elif re.fullmatch(r"qhead-[A-Za-z0-9_\-]+\.(js|css)", name):
                mime = "text/javascript; charset=utf-8" if name.endswith(".js") else "text/css; charset=utf-8"
            elif re.fullmatch(r"(?:unbounded|onest|DSEG7)[A-Za-z0-9_\-]+\.woff2", name):
                mime = "font/woff2"
            elif re.fullmatch(r"(?:hero-[a-z]+|console-[a-z0-9]+|review-[a-z]+)\.(webp|avif)", name):
                mime = "image/avif" if name.endswith(".avif") else "image/webp"
            elif name == "console.glb":
                mime = "model/gltf-binary"
            if name in ("hero-xbox.webp", "hero-ps.webp", "hero-steam.webp"):
                mime = None
            if not mime:
                self.send_error(404)
                return
            compressed = False
            accepts_gzip = any(
                part.split(";", 1)[0].strip().lower() == "gzip"
                and not re.search(r";\s*q=0(?:\.0+)?\s*$", part)
                for part in self.headers.get("Accept-Encoding", "").split(",")
            )
            try:
                source = PUBLIC_ASSETS_DIR / name
                encoded = source.with_suffix(source.suffix + ".gz")
                if name.startswith("qhead-") and accepts_gzip and encoded.is_file():
                    body = encoded.read_bytes()
                    compressed = True
                elif immutable and not source.is_file():
                    with zipfile.ZipFile(PUBLIC_ASSETS_DIR / "digital-artwork.zip") as archive:
                        body = archive.read(name)
                else:
                    body = source.read_bytes()
            except (OSError, KeyError, zipfile.BadZipFile):
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(body)))
            if name.startswith("qhead-"):
                self.send_header("Vary", "Accept-Encoding")
            if compressed:
                self.send_header("Content-Encoding", "gzip")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cache-Control", "public, max-age=31536000, immutable" if immutable else ("no-cache" if name.startswith("qhead-") else "public, max-age=86400"))
            self.end_headers()
            self.wfile.write(body)
            return
        if path.startswith("/uploads/"):
            name = path.rsplit("/", 1)[-1]
            if not re.fullmatch(r"[a-f0-9-]{36}\.(png|jpg|webp|svg)", name):
                self.send_error(404)
                return
            try:
                body = (UPLOAD_DIR / name).read_bytes()
            except OSError:
                self.send_error(404)
                return
            mime = {"png": "image/png", "jpg": "image/jpeg", "webp": "image/webp", "svg": "image/svg+xml"}[name.rsplit(".", 1)[-1]]
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cache-Control", "public, max-age=86400")
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_error(404)

    def do_POST(self):
        try:
            path = self.path.split("?", 1)[0]
            if path == "/api/availability":
                self.availability(self.read_payload())
                return
            if path == "/api/order":
                self.create_order(self.read_payload())
                return
            if path == "/api/admin/upload":
                payload = self.read_payload(3_000_000)
                identity = self.identity(payload)
                if not identity or not is_admin_user(identity[0]):
                    self.send_json(403, {"error": "owner_only"})
                    return
                self.upload_image(payload)
                return
            if path.startswith("/api/admin/"):
                payload = self.read_payload()
                identity = self.identity(payload)
                if not identity or not is_admin_user(identity[0]):
                    self.send_json(403, {"error": "owner_only"})
                    return
                if path == "/api/admin/catalog":
                    self.update_catalog(payload)
                elif path == "/api/admin/order":
                    self.update_order(payload)
                elif path == "/api/admin/foxreload/import":
                    self.import_foxreload_product(payload)
                else:
                    self.send_json(404, {"error": "not_found"})
                return
            self.send_json(404, {"error": "not_found"})
        except (ValueError, UnicodeDecodeError, json.JSONDecodeError):
            self.send_json(400, {"error": "invalid_request"})
        except Exception as error:
            print(f"Mini App request error: {type(error).__name__}", flush=True)
            self.send_json(502, {"error": "delivery_failed"})

    def availability(self, payload=None):
        identity = self.identity()
        if not identity:
            self.send_json(401, {"error": "telegram_auth_failed"})
            return
        user_id = identity[0]
        if not is_admin_user(user_id) and not captcha_verified(user_id):
            self.send_json(403, {"error": "captcha_required"})
            return
        with AVAILABILITY_LOCK:
            alerts = read_json(AVAILABILITY_FILE, [])
            own = [item for item in alerts if item["user"] == user_id]
            if payload is not None:
                kind, product_id, action = (str(payload.get(key, "")) for key in ("type", "id", "action"))
                if kind not in ("console", "digital") or not product_id or len(product_id) > 100 or action not in ("add", "remove"):
                    self.send_json(400, {"error": "invalid_request"})
                    return
                key = (kind, product_id)
                matching = [item for item in own if (item["type"], item["id"]) == key]
                if action == "remove":
                    alerts = [item for item in alerts if item not in matching]
                elif not matching:
                    product = availability_products().get(key)
                    if not product or product.get("status") == "В наличии":
                        self.send_json(409, {"error": "already_available"})
                        return
                    if len(own) >= 40:
                        self.send_json(429, {"error": "alert_limit"})
                        return
                    alerts.append({"type": kind, "id": product_id, "user": user_id, "version": uuid.uuid4().hex})
                write_json(AVAILABILITY_FILE, alerts)
            self.send_json(200, {"items": [{"type": item["type"], "id": item["id"]} for item in alerts if item["user"] == user_id]})

    def create_order(self, payload):
        with ORDER_LOCK:
            self._create_order_locked(payload)

    def _create_order_locked(self, payload):
        identity = self.identity(payload)
        if not identity:
            self.send_json(401, {"error": "telegram_auth_failed"})
            return
        user_id, user = identity
        if not is_admin_user(user_id) and not captcha_verified(user_id):
            self.send_json(403, {"error": "captcha_required"})
            return
        product_type = str(payload.get("product_type", "custom"))[:20]
        recipient = order_recipient(product_type)
        if not recipient:
            error_code = "digital_owner_not_configured" if product_type == "digital" else "owner_not_configured"
            self.send_json(503, {"error": error_code})
            return

        request_id = str(payload.get("request_id", "")).strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{12,80}", request_id):
            self.send_json(400, {"error": "invalid_request_id"})
            return
        current_orders = orders()
        existing = next((item for item in current_orders if item.get("client_id") == user_id and item.get("request_id") == request_id), None)
        if existing:
            if existing.get("notification_status") == "sent":
                self.send_json(200, {"ok": True, "order_id": existing["id"], "client_message": existing["client_message"], "owner_notified": True})
                return
            owner_message = (
                f"{'ЦИФРОВАЯ ЗАЯВКА' if existing.get('type') == 'digital' else 'ЗАЯВКА НА ТЕХНИКУ'} · {existing['id']}\n\n{existing['client_message']}\n\n"
                f"Имя для связи: {existing.get('contact_name') or 'не указано'}\n"
                f"Клиент: {existing.get('client_name', 'не указано')}\nTelegram: {existing.get('username', 'нет username')}\nID: {user_id}"
            )
            try:
                retry_recipient = order_recipient(existing.get("type", "custom"))
                if not retry_recipient:
                    self.send_json(503, {"error": "digital_owner_not_configured"})
                    return
                send_message(retry_recipient, owner_message)
            except Exception:
                self.send_json(502, {"error": "delivery_failed", "order_id": existing["id"]})
                return
            existing["notification_status"] = "sent"
            existing.pop("last_delivery_error", None)
            save_orders(current_orders)
            self.send_json(200, {"ok": True, "order_id": existing["id"], "client_message": existing["client_message"], "owner_notified": True})
            return

        now = datetime.now(timezone.utc)
        for recent in current_orders:
            if recent.get("client_id") != user_id:
                continue
            try:
                created = datetime.fromisoformat(recent.get("created_at", ""))
                if (now - created).total_seconds() < 30:
                    self.send_json(429, {"error": "rate_limited"})
                    return
            except ValueError:
                pass

        wish = str(payload.get("wish", "")).strip()[:1000]
        contact_name = str(payload.get("name", "")).strip()[:80]
        if not wish:
            self.send_json(400, {"error": "empty_request"})
            return
        product_id = str(payload.get("product_id", ""))[:100]
        category_label = "Под заказ"
        if product_id:
            if product_type == "digital":
                digital = catalog()
                selected = next((p for p in digital["products"] if p.get("id") == product_id and p.get("status") != "Скрыт"), None)
                if not selected:
                    self.send_json(404, {"error": "product_not_found"})
                    return
                category = next((c for c in digital["categories"] if c.get("id") == selected.get("category_id")), None)
                category_label = category.get("name", "Цифровые товары") if category else "Цифровые товары"
                product_name = selected.get("title", "Цифровой товар")
                variant = selected.get("variant", "Уточняется")
                price = selected.get("price", "Уточняется")
                condition = "Не требуется"
            elif product_type == "console":
                selected = next((p for p in console_products() if p.get("id") == product_id and p.get("status") != "Скрыт"), None)
                if not selected:
                    self.send_json(404, {"error": "product_not_found"})
                    return
                category_label = selected.get("brand", "Приставка")
                product_name = selected.get("name", "Техника под заказ")
                variant = selected.get("meta", "")
                price = selected.get("price", "Уточняется")
                condition = str(payload.get("condition", "Без разницы"))[:50]
            else:
                self.send_json(400, {"error": "invalid_product_type"})
                return
        else:
            if product_type not in ("custom", "digital"):
                self.send_json(400, {"error": "invalid_product_type"})
                return
            product_name = str(payload.get("product_name", "")).strip()[:100] or "Техника под заказ"
            variant = ""
            price = "Уточняется"
            condition = str(payload.get("condition", "Без разницы"))[:50]

        username = f"@{user['username']}" if user.get("username") else "нет username"
        client_name = " ".join(part for part in (user.get("first_name"), user.get("last_name")) if part) or "не указано"
        order_id = f"QH-{now.strftime('%y%m%d-%H%M%S')}-{user_id % 10000:04d}"
        message_parts = [f"Здравствуйте! Хочу заказать в Qhead Mobile: {product_name}.", f"Категория: {category_label}"]
        if variant:
            message_parts.append(f"Версия / регион / номинал: {variant}")
        if price:
            message_parts.append(f"Цена на витрине: {price}")
        if condition != "Не требуется":
            message_parts.append(f"Состояние: {condition}")
        message_parts.append(f"Пожелания: {wish}")
        customer_message = "\n".join(message_parts)
        record = {
            "id": order_id, "request_id": request_id, "type": product_type, "product_id": product_id,
            "product_name": product_name, "client_id": user_id, "client_name": client_name,
            "contact_name": contact_name, "username": username, "wish": wish,
            "condition": condition, "client_message": customer_message, "status": "Новая",
            "tracking": "", "note": "", "created_at": now.isoformat(),
            "notification_status": "pending",
            "fulfillment_status": "manual_pending" if product_type == "digital" else "not_applicable",
        }
        current_orders.insert(0, record)
        save_orders(current_orders[:2000])
        owner_message = (
            f"{'ЦИФРОВАЯ ЗАЯВКА' if product_type == 'digital' else 'ЗАЯВКА НА ТЕХНИКУ'} · {order_id}\n\n{customer_message}\n\n"
            f"Имя для связи: {contact_name or 'не указано'}\nКлиент: {client_name}\nTelegram: {username}\nID: {user_id}"
        )
        try:
            send_message(recipient, owner_message)
        except Exception as error:
            record["last_delivery_error"] = type(error).__name__
            save_orders(current_orders[:2000])
            self.send_json(502, {"error": "delivery_failed", "order_id": order_id})
            return
        record["notification_status"] = "sent"
        save_orders(current_orders[:2000])
        # DIGITAL_AUTO_DELIVERY_EXTENSION_POINT: only a signed, server-verified payment callback may
        # trigger fulfillment. Never trust payment claims sent by the Mini App or put codes in catalog API responses.
        self.send_json(200, {"ok": True, "order_id": order_id, "client_message": customer_message, "owner_notified": True})

    def import_foxreload_product(self, payload):
        if not FOXRELOAD_API_KEY:
            self.send_json(503, {"error": "foxreload_not_configured"})
            return
        supplier_id = str(payload.get("supplier_product_id", "")).strip()[:100]
        category_id = str(payload.get("categoryId", "")).strip()[:100]
        if not re.fullmatch(r"[A-Za-z0-9_-]{2,100}", supplier_id):
            self.send_json(400, {"error": "foxreload_invalid_product"})
            return
        data = catalog()
        if not any(category.get("id") == category_id for category in data["categories"]):
            self.send_json(400, {"error": "category_required"})
            return
        if any(product.get("supplier") == "foxreload" and product.get("supplier_product_id") == supplier_id for product in data["products"]):
            self.send_json(409, {"error": "foxreload_product_exists"})
            return
        product_name = str(payload.get("name", "")).strip()[:120]
        if not product_name:
            self.send_json(400, {"error": "foxreload_invalid_product"})
            return
        local_id = "fox-" + hashlib.sha256(supplier_id.encode("utf-8")).hexdigest()[:20]
        data["products"].append({
            "id": local_id,
            "category_id": category_id,
            "title": product_name,
            "brand": "FoxReload",
            "variant": str(payload.get("region", ""))[:60],
            "price": "Уточняется",
            "status": "Скрыт",
            "image": "",
            "description": "Импортировано из FoxReload. Проверь регион и розничную цену перед публикацией.",
            "supplier": "foxreload",
            "supplier_product_id": supplier_id,
            "supplier_cost": str(payload.get("cost", ""))[:40],
            "supplier_currency": str(payload.get("currency", ""))[:8],
        })
        save_catalog(data)
        self.send_json(200, {"ok": True, "id": local_id, "status": "Скрыт"})

    def update_catalog(self, payload):
        entity = str(payload.get("entity", ""))
        action = str(payload.get("action", "save"))
        image_fields = {}
        if action == "save" and entity in ("category", "product") and "image" in payload:
            image = str(payload.get("image") or "").strip()
            if image:
                if not re.fullmatch(r"/uploads/[a-f0-9-]{36}\.(png|jpg|webp|svg)", image):
                    self.send_json(400, {"error": "invalid_image_url"})
                    return
                if not (UPLOAD_DIR / image.rsplit("/", 1)[1]).is_file():
                    self.send_json(400, {"error": "invalid_image_url"})
                    return
                license_note = str(payload.get("image_license") or "").strip()[:500]
                if not license_note:
                    self.send_json(400, {"error": "image_license_required"})
                    return
                image_fields = {"image": image, "image_license": license_note}
            elif entity == "category":
                image_fields = {"image": "", "image_license": ""}
        if entity == "category":
            category_type = str(payload.get("type", "digital"))
            if action not in ("save", "delete"):
                self.send_json(400, {"error": "invalid_action"})
                return
            if category_type == "console":
                categories = console_categories()
                category_id = str(payload.get("id", ""))[:100]
                existing = next((c for c in categories if c.get("id") == category_id), None) if category_id else None
                if action == "delete":
                    if existing and any(str(p.get("brand", "")).casefold() == str(existing.get("name", "")).casefold() for p in console_products()):
                        self.send_json(409, {"error": "category_in_use"})
                        return
                    categories = [c for c in categories if c.get("id") != category_id]
                else:
                    name = str(payload.get("name", "")).strip()[:60]
                    if not name:
                        self.send_json(400, {"error": "category_name_required"})
                        return
                    duplicate = next((c for c in categories if c.get("id") != category_id and str(c.get("name", "")).casefold() == name.casefold()), None)
                    if duplicate:
                        self.send_json(409, {"error": "category_exists"})
                        return
                    if existing:
                        old_name = str(existing.get("name", ""))
                        existing.update({"name": name, "icon": str(payload.get("icon", existing.get("icon", "◇")))[:4], **image_fields})
                        if old_name != name:
                            products = console_products()
                            for product in products:
                                if str(product.get("brand", "")).casefold() == old_name.casefold():
                                    product["brand"] = name
                            write_json(CONSOLE_FILE, products)
                    else:
                        categories.append({"id": f"{slugify(name)}-{uuid.uuid4().hex[:8]}", "name": name, "icon": str(payload.get("icon", "◇"))[:4], **image_fields})
                write_json(CONSOLE_CATEGORIES_FILE, categories)
                self.send_json(200, {"ok": True})
                return
            if category_type != "digital":
                self.send_json(400, {"error": "invalid_category_type"})
                return
            data = catalog()
            category_id = str(payload.get("id", ""))[:100]
            if action == "delete":
                data["categories"] = [c for c in data["categories"] if c.get("id") != category_id]
                data["products"] = [p for p in data["products"] if p.get("category_id") != category_id]
            else:
                name = str(payload.get("name", "")).strip()[:60]
                if not name:
                    self.send_json(400, {"error": "category_name_required"})
                    return
                item = next((c for c in data["categories"] if c.get("id") == category_id), None) if category_id else None
                if item:
                    duplicate = next((c for c in data["categories"] if c.get("id") != category_id and str(c.get("name", "")).casefold() == name.casefold()), None)
                    if duplicate:
                        self.send_json(409, {"error": "category_exists"})
                        return
                    item.update({"name": name, "icon": str(payload.get("icon", item.get("icon", "◇")))[:4], **image_fields})
                else:
                    duplicate = next((c for c in data["categories"] if str(c.get("name", "")).casefold() == name.casefold()), None)
                    if duplicate:
                        self.send_json(409, {"error": "category_exists"})
                        return
                    category_id = f"{slugify(name)}-{uuid.uuid4().hex[:8]}"
                    data["categories"].append({"id": category_id, "name": name, "icon": str(payload.get("icon", "◇"))[:4], **image_fields})
            save_catalog(data)
            self.send_json(200, {"ok": True})
            return
        if entity != "product":
            self.send_json(400, {"error": "invalid_entity"})
            return
        product_type = str(payload.get("type", "digital"))
        if product_type not in ("console", "digital"):
            self.send_json(400, {"error": "invalid_product_type"})
            return
        if action not in ("save", "delete"):
            self.send_json(400, {"error": "invalid_action"})
            return
        product_id = str(payload.get("id", ""))[:100]
        if action == "delete":
            if product_type == "console":
                products = [p for p in console_products() if p.get("id") != product_id]
                write_json(CONSOLE_FILE, products)
            else:
                data = catalog()
                data["products"] = [p for p in data["products"] if p.get("id") != product_id]
                save_catalog(data)
            self.send_json(200, {"ok": True})
            return
        name = str(payload.get("name", "")).strip()[:100]
        if not name:
            self.send_json(400, {"error": "product_name_required"})
            return
        image = str(payload.get("image", "")).strip()[:500]
        if image and not (image.startswith("https://") or re.fullmatch(r"/uploads/[a-f0-9-]{36}\.(png|jpg|webp|svg)", image)):
            self.send_json(400, {"error": "invalid_image_url"})
            return
        if product_type == "console":
            brand = str(payload.get("brand", "")).strip()[:60]
            if not brand:
                self.send_json(400, {"error": "product_brand_required"})
                return
            products = console_products()
            product = next((p for p in products if p.get("id") == product_id), None) if product_id else None
            values = {"brand": brand, "meta": str(payload.get("variant", ""))[:100], "name": name, "price": str(payload.get("price", "Уточняется"))[:60], "img": image or (product or {}).get("img", ""), "alt": str(payload.get("alt", name))[:150], "status": str(payload.get("status", "Под заказ"))[:50], "description": str(payload.get("description", ""))[:500]}
            if image_fields:
                values["image_license"] = image_fields["image_license"]
            if isinstance(payload.get("condition_prices"), dict):
                values["condition_prices"] = {
                    key: value.strip()[:60] for key, value in payload["condition_prices"].items()
                    if key in ("Как новая", "Хорошее", "Рабочая / бюджет") and isinstance(value, str) and value.strip()
                }
            for key, maximum in (("delivery_days", 80), ("included", 200)):
                if isinstance(payload.get(key), str):
                    values[key] = payload[key].strip()[:maximum]
            if product:
                product.update(values)
            else:
                products.append({"id": f"{slugify(name)}-{uuid.uuid4().hex[:8]}", **values})
            write_json(CONSOLE_FILE, products)
        elif product_type == "digital":
            data = catalog()
            category_id = str(payload.get("categoryId", ""))[:100]
            if not any(c.get("id") == category_id for c in data["categories"]):
                self.send_json(400, {"error": "category_required"})
                return
            product = next((p for p in data["products"] if p.get("id") == product_id), None) if product_id else None
            values = {"category_id": category_id, "title": name, "brand": str(payload.get("brand", ""))[:60], "variant": str(payload.get("variant", ""))[:100], "price": str(payload.get("price", "Уточняется"))[:60], "status": str(payload.get("status", "Под заказ"))[:50], "image": image or (product or {}).get("image", ""), "description": str(payload.get("description", ""))[:500]}
            if image_fields:
                values["image_license"] = image_fields["image_license"]
            if product:
                product.update(values)
            else:
                data["products"].append({"id": f"{slugify(name)}-{uuid.uuid4().hex[:8]}", **values})
            save_catalog(data)
        else:
            self.send_json(400, {"error": "invalid_product_type"})
            return
        self.send_json(200, {"ok": True})

    def update_order(self, payload):
        order_id = str(payload.get("id", ""))[:80]
        status = str(payload.get("status", ""))[:40]
        if status not in ORDER_STATUSES:
            self.send_json(400, {"error": "invalid_status"})
            return
        all_orders = orders()
        order = next((item for item in all_orders if item.get("id") == order_id), None)
        if not order:
            self.send_json(404, {"error": "order_not_found"})
            return
        changed = order.get("status") != status
        order["status"] = status
        order["tracking"] = str(payload.get("tracking", order.get("tracking", ""))).strip()[:120]
        order["note"] = str(payload.get("note", order.get("note", ""))).strip()[:500]
        order["updated_at"] = datetime.now(timezone.utc).isoformat()
        save_orders(all_orders)
        if changed and order.get("client_id"):
            message = f"По заявке {order_id} обновился статус: {status}."
            if order.get("tracking"):
                message += f"\nТрек-номер: {order['tracking']}"
            try:
                send_message(order["client_id"], message)
            except Exception:
                pass
        self.send_json(200, {"ok": True})

    def upload_image(self, payload):
        raw = str(payload.get("data", ""))
        if raw.startswith("data:"):
            raw = raw.split(",", 1)[-1]
        try:
            data = base64.b64decode(raw, validate=True)
        except (binascii.Error, ValueError):
            self.send_json(400, {"error": "invalid_image"})
            return
        if not data or len(data) > 2 * 1024 * 1024:
            self.send_json(413, {"error": "image_too_large"})
            return
        if data.startswith(b"\x89PNG\r\n\x1a\n"):
            ext = "png"
        elif data.startswith(b"\xff\xd8\xff"):
            ext = "jpg"
        elif data[:4] == b"RIFF" and data[8:12] == b"WEBP":
            ext = "webp"
        elif b"<svg" in data[:512].lower():
            if b"<!doctype" in data.lower() or b"<!entity" in data.lower():
                self.send_json(400, {"error": "invalid_svg"})
                return
            try:
                root = ET.fromstring(data)
                safe_tags = {"svg", "g", "path", "circle", "rect", "line", "polyline", "polygon", "ellipse"}
                safe_attrs = {"xmlns", "viewBox", "width", "height", "x", "y", "cx", "cy", "r", "rx", "ry", "x1", "x2", "y1", "y2", "points", "d", "fill", "stroke", "stroke-width", "opacity", "transform"}
                if root.tag.rsplit("}", 1)[-1] != "svg":
                    raise ValueError("not_svg")
                nodes = list(root.iter())
                if len(nodes) > 5000:
                    raise ValueError("too_many_nodes")
                for parent in nodes:
                    for child in list(parent):
                        if child.tag.rsplit("}", 1)[-1] not in safe_tags:
                            parent.remove(child)
                    for key in list(parent.attrib):
                        local_key = key.rsplit("}", 1)[-1]
                        value = parent.attrib[key]
                        if local_key not in safe_attrs:
                            parent.attrib.pop(key, None)
                        elif local_key in ("fill", "stroke") and not re.fullmatch(r"(?:none|currentColor|#[0-9a-fA-F]{3,8}|[a-zA-Z]{1,20})", value):
                            parent.attrib.pop(key, None)
                data = ET.tostring(root, encoding="utf-8", xml_declaration=True)
                ext = "svg"
            except (ET.ParseError, ValueError):
                self.send_json(400, {"error": "invalid_svg"})
                return
        else:
            self.send_json(400, {"error": "unsupported_image_format"})
            return
        UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
        name = f"{uuid.uuid4()}.{ext}"
        (UPLOAD_DIR / name).write_bytes(data)
        self.send_json(200, {"ok": True, "url": f"/uploads/{name}"})


def main():
    if not TOKEN:
        raise SystemExit("Set BOT_TOKEN in the Bothost environment settings.")
    if OWNER_CHAT_ID and not OWNER_CHAT_ID.isdigit():
        raise SystemExit("OWNER_CHAT_ID must be the positive numeric Telegram ID of the owner.")
    if DIGITAL_OWNER_CHAT_ID and not DIGITAL_OWNER_CHAT_ID.isdigit():
        raise SystemExit("DIGITAL_OWNER_CHAT_ID must be the positive numeric Telegram ID of @QHeadCifra.")
    if DIGITAL_OWNER_CHAT_ID and DIGITAL_OWNER_CHAT_ID == OWNER_CHAT_ID:
        raise SystemExit("DIGITAL_OWNER_CHAT_ID must be different from OWNER_CHAT_ID.")
    load_catalog()
    port = int(os.environ.get("PORT", "3000"))
    server = ThreadingHTTPServer(("0.0.0.0", port), MiniAppHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    threading.Thread(target=deliver_availability_alerts, daemon=True).start()
    print(f"Qhead Mobile Mini App server is listening on port {port}.", flush=True)
    offset = None
    print("Qhead Mobile bot is polling. Token values are never printed.", flush=True)
    if not OWNER_CHAT_ID:
        print("OWNER_CHAT_ID is unset: /myid works, order forwarding and /admin are disabled.", flush=True)
    while True:
        try:
            payload = {"timeout": 25, "allowed_updates": ["message", "callback_query"]}
            if offset is not None:
                payload["offset"] = offset
            updates = api_call("getUpdates", payload, timeout=35)
            for update in updates:
                offset = update["update_id"] + 1
                try:
                    handle_update(update)
                except Exception as error:
                    print(f"Update handling error: {type(error).__name__}", flush=True)
                    message = update.get("message") or (update.get("callback_query") or {}).get("message") or {}
                    chat_id = (message.get("chat") or {}).get("id")
                    if chat_id:
                        try:
                            send_message(chat_id, "Не получилось обработать запрос. Попробуй снова или напиши @qhead.")
                        except Exception:
                            pass
        except KeyboardInterrupt:
            print("Bot stopped.", flush=True)
            return
        except (urllib.error.URLError, TimeoutError, RuntimeError) as error:
            print(f"Polling error: {type(error).__name__}; retrying in 3 seconds.", flush=True)
            time.sleep(3)


if __name__ == "__main__":
    main()


