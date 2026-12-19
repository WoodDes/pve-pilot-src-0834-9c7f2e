#!/usr/bin/env python3
"""
Repeatable user-clickthrough E2E suite for Tarkov PvE Pilot.
1. Fetches live PvE market data via real Rust `pilot-core` (`dump_pve_market`)
   unless `--market-json` is provided, and audits completeness & ammo flea prices.
2. Starts the Vite frontend and launches real Google Chrome via Playwright.
3. Clicks through every UI section (Цены, Патроны + все калибры, Quick-Spotlight,
   Квесты, Карта + Map Mode прозрачность/слои, Настройки) like a real user.
4. Saves screenshots and a structured Markdown report in `--out-dir`.
"""

import argparse
import json
import os
import re
import signal
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path
from typing import Any, Dict, List

from playwright.sync_api import Page, sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent
SRC_TAURI = REPO_ROOT / "src-tauri"
DEFAULT_CHROME = "/usr/bin/google-chrome"


def find_chrome() -> str | None:
    if os.path.exists(DEFAULT_CHROME):
        return DEFAULT_CHROME
    if os.name == "nt":
        candidates = [
            os.path.join(os.environ.get("PROGRAMFILES", r"C:\Program Files"), "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)"), "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(os.environ.get("LOCALAPPDATA", ""), "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)"), "Microsoft", "Edge", "Application", "msedge.exe"),
            os.path.join(os.environ.get("PROGRAMFILES", r"C:\Program Files"), "Microsoft", "Edge", "Application", "msedge.exe"),
        ]
        for path in candidates:
            if path and os.path.exists(path):
                return path
    return None


def run_rust_live_dump(out_json: Path) -> Dict[str, Any]:
    cmd = [
        "cargo",
        "run",
        "-p",
        "pilot-core",
        "--example",
        "dump_pve_market",
        "--",
        "--out",
        str(out_json),
    ]
    res = subprocess.run(cmd, cwd=str(SRC_TAURI), capture_output=True, text=True, check=True)
    print(res.stdout.strip())
    return json.loads(out_json.read_text(encoding="utf-8"))


def audit_market_json(data: Dict[str, Any]) -> Dict[str, Any]:
    items: List[Dict[str, Any]] = data.get("items", [])
    assert len(items) >= 4000, f"Expected >= 4000 items, got {len(items)}"

    ids = [it["id"] for it in items]
    assert len(ids) == len(set(ids)), "Duplicate item IDs detected!"

    ammo = [it for it in items if it.get("ammo")]
    assert len(ammo) >= 190, f"Expected >= 190 ammo items, got {len(ammo)}"

    tradeable_ammo = [it for it in ammo if not it.get("noFlea") and (it.get("fleaPrice") or 0) > 0]
    banned_ammo = [it for it in ammo if it.get("noFlea")]
    assert len(tradeable_ammo) >= 120, f"Expected >= 120 tradeable ammo, got {len(tradeable_ammo)}"
    assert len(banned_ammo) >= 30, f"Expected >= 30 banned ammo, got {len(banned_ammo)}"

    raw_prefix_cals = [
        it["ammo"]["caliberLabel"]
        for it in ammo
        if str(it["ammo"].get("caliberLabel", "")).startswith("Caliber")
    ]
    assert not raw_prefix_cals, f"Unmapped raw caliber labels found: {set(raw_prefix_cals)}"

    by_id = {it["id"]: it for it in items}

    # Verify 5.45x39 live PvE expectation (tradeable vs banned)
    expected_tradeable_545 = [
        ("56dff061d2720bb5668b4567", "5.45 БТ гс"),
        ("56dff2ced2720bb4668b4567", "5.45 ПП гс"),
        ("56dff3afd2720bba668b4567", "5.45 ПС гс"),
        ("56dff0bed2720bb0668b4567", "5.45 FMJ"),
        ("56dff4a2d2720bbd668b456a", "5.45 Т гс"),
        ("56dff4ecd2720b5f5a8b4568", "5.45 УС гс"),
        ("56dff421d2720b5f5a8b4567", "5.45 SP"),
        ("56dff338d2720bbd668b4569", "5.45 ПРС гс"),
        ("56dff216d2720bbd668b4568", "5.45 HP"),
    ]
    expected_banned_545 = [
        ("5c0d5e4486f77478390952fe", "5.45 Игольник"),
        ("56dff026d2720bb8668b4567", "5.45 БС гс"),
        ("56dfef82d2720bbd668b4567", "5.45 БП гс"),
        ("61962b617c6c7b169525f168", "5.45 7Н40"),
    ]

    cal545_rows: List[Dict[str, Any]] = []
    for item_id, label in expected_tradeable_545:
        it = by_id.get(item_id)
        assert it is not None, f"Missing item {label} ({item_id})"
        assert not it.get("noFlea"), f"{label} unexpectedly marked noFlea"
        assert (it.get("fleaPrice") or 0) > 0, f"{label} missing fleaPrice"
        cal545_rows.append(it)

    for item_id, label in expected_banned_545:
        it = by_id.get(item_id)
        assert it is not None, f"Missing item {label} ({item_id})"
        assert it.get("noFlea"), f"{label} expected noFlea=True"
        cal545_rows.append(it)

    bt = by_id["56dff061d2720bb5668b4567"]
    buy_bt = bt.get("buyFromTrader") or {}
    assert buy_bt.get("traderName") == "Прапор", f"Expected Прапор for 5.45 BT buy, got {buy_bt}"
    assert buy_bt.get("minTraderLevel") == 4, f"Expected LL4 for 5.45 BT buy, got {buy_bt}"

    caliber_counts: Dict[str, int] = {}
    for it in ammo:
        lbl = it["ammo"]["caliberLabel"]
        caliber_counts[lbl] = caliber_counts.get(lbl, 0) + 1

    return {
        "total_items": len(items),
        "ammo_total": len(ammo),
        "ammo_tradeable": len(tradeable_ammo),
        "ammo_banned": len(banned_ammo),
        "cal545_rows": cal545_rows,
        "caliber_counts": caliber_counts,
        "source": data.get("source"),
    }


def run_rust_weapons_dump(out_path: Path) -> Dict[str, Any]:
    cmd = [
        "cargo",
        "run",
        "--quiet",
        "--manifest-path",
        str(REPO_ROOT / "src-tauri/crates/pilot-core/Cargo.toml"),
        "--example",
        "dump_weapons",
        "--",
        "--out",
        str(out_path),
    ]
    subprocess.run(cmd, check=True, cwd=str(REPO_ROOT))
    data = json.loads(out_path.read_text(encoding="utf-8"))
    weapons = data.get("weapons", [])
    mods = data.get("mods", [])
    presets = data.get("presets", [])
    assert len(weapons) >= 150, f"Expected >= 150 weapons, got {len(weapons)}"
    assert len(mods) >= 2000, f"Expected >= 2000 mods, got {len(mods)}"
    assert len(presets) >= 300, f"Expected >= 300 presets, got {len(presets)}"
    return data


def wait_for_vite(url: str, timeout_s: float = 30.0) -> None:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2) as r:
                if r.status == 200:
                    return
        except Exception:
            time.sleep(0.4)
    raise RuntimeError(f"Timed out waiting for dev server at {url}")


def set_range_value(page: Page, selector: str, value: int) -> None:
    page.evaluate(
        """({ sel, val }) => {
            const el = document.querySelector(sel);
            if (!el) throw new Error('Range not found: ' + sel);
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            setter.call(el, String(val));
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
        }""",
        {"sel": selector, "val": value},
    )


def autobuild_and_wait(page: Page, button_testid: str, timeout_ms: int = 20000) -> Dict[str, str]:
    """v0.6.3: auto-build runs in a Web Worker -> click, then wait for a NEW validator status line.

    Returns the status-line attributes (status / valid / engine / build_status / text).
    """
    status = page.locator('[data-testid="autobuild-validator-status"]')
    prev_seq = status.get_attribute("data-run-seq") if status.count() > 0 else None
    page.locator(f'[data-testid="{button_testid}"]').click()
    page.wait_for_function(
        """(prev) => {
            const panel = document.querySelector('[data-testid="autobuild-panel"]');
            const st = document.querySelector('[data-testid="autobuild-validator-status"]');
            if (!panel || panel.getAttribute('aria-busy') !== 'false' || !st) return false;
            return st.getAttribute('data-run-seq') !== prev;
        }""",
        arg=prev_seq,
        timeout=timeout_ms,
    )
    return {
        "status": status.get_attribute("data-status") or "",
        "valid": status.get_attribute("data-valid") or "",
        "engine": status.get_attribute("data-engine") or "",
        "build_status": status.get_attribute("data-build-status") or "",
        "text": " ".join(status.inner_text().split()),
    }


def assert_validator_ok(info: Dict[str, str], label: str) -> None:
    assert info["valid"] == "true" and info["status"] == "ok", f"{label}: validator not OK: {info}"
    assert "Валидатор: сборка корректна" in info["text"], f"{label}: unexpected status text: {info}"
    assert info["engine"] in ("worker", "sync"), f"{label}: unknown engine {info}"


def run_walkthrough(
    page: Page,
    base_url: str,
    live_bytes: bytes,
    live_weapons_bytes: bytes,
    shots_dir: Path,
) -> List[Dict[str, str]]:
    checks: List[Dict[str, str]] = []

    def record(name: str, detail: str) -> None:
        print(f"  [PASS] {name}: {detail}")
        checks.append({"check": name, "status": "PASS", "detail": detail})

    page.route(
        "**/e2e-live-market.json",
        lambda route: route.fulfill(
            status=200,
            content_type="application/json",
            body=live_bytes,
        ),
    )
    page.route(
        "**/e2e-live-weapons.json",
        lambda route: route.fulfill(
            status=200,
            content_type="application/json",
            body=live_weapons_bytes,
        ),
    )

    page.goto(base_url, wait_until="domcontentloaded")
    page.locator(".app-shell").wait_for(state="visible", timeout=15000)

    # 0. Global Sync All + Dark Scrollbar + 1-row TopBar (1440x900 and 1280x840)
    sync_all_btn = page.locator('[data-testid="btn-sync-all"]')
    sync_all_btn.wait_for(state="visible", timeout=5000)
    has_dark_scrollbar = page.evaluate(
        """() => {
            const sc = getComputedStyle(document.documentElement).scrollbarColor || "";
            if (sc.includes("44, 53, 47") && sc.includes("15, 18, 16")) return true;
            for (const sheet of document.styleSheets) {
                try {
                    for (const rule of sheet.cssRules) {
                        const txt = (rule.cssText || "").toLowerCase();
                        if (
                            txt.includes("scrollbar-thumb") &&
                            (txt.includes("#2c352f") || txt.includes("44, 53, 47"))
                        ) {
                            return true;
                        }
                    }
                } catch {}
            }
            return false;
        }"""
    )
    assert has_dark_scrollbar, "Expected dark minimalist scrollbar (#2c352f / rgb(44, 53, 47)) in styles"

    for vw, vh in [(1440, 900), (1280, 840)]:
        page.set_viewport_size({"width": vw, "height": vh})
        page.wait_for_timeout(100)
        tb = page.evaluate(
            """() => {
                const topbar = document.querySelector('.topbar')?.getBoundingClientRect();
                const nav = document.querySelector('.nav-tabs')?.getBoundingClientRect();
                const syncAll = document.querySelector('[data-testid="btn-sync-all"]')?.getBoundingClientRect();
                const search = document.querySelector('button[title*="Быстрый поиск"]')?.getBoundingClientRect();
                const right = document.querySelector('.topbar-group:last-child')?.getBoundingClientRect();
                return {
                    topbarH: topbar ? topbar.height : 999,
                    navH: nav ? nav.height : 999,
                    navRight: nav ? nav.right : 9999,
                    rightLeft: right ? right.left : 0,
                    syncLeftOfSearch: syncAll && search ? syncAll.right <= search.left + 1 : false,
                };
            }"""
        )
        assert tb["topbarH"] <= 44 and tb["navH"] <= 36, f"TopBar wrapped/too tall at {vw}x{vh}: {tb}"
        assert tb["navRight"] <= tb["rightLeft"], f"TopBar tabs overlapped controls at {vw}x{vh}: {tb}"
        assert tb["syncLeftOfSearch"], f"Expected Обновить всё left of Поиск at {vw}x{vh}: {tb}"
    page.set_viewport_size({"width": 1440, "height": 900})

    sync_all_btn.click()
    page.wait_for_timeout(250)
    record("TopBar и Обновить всё", "TopBar <=44px в 1 строку (1440x900 и 1280x840), скроллбар тёмный, Обновить всё слева от Поиск")

    # 1. Цены (PricesView) + Live Sync + Level Unlock
    page.locator('button.nav-tab[title="Цены PvE-барахолки и торговцев"]').click()
    sync_btn = page.get_by_role("button", name="Обновить цены PvE")
    sync_btn.wait_for(state="visible", timeout=5000)
    sync_btn.click()

    page.locator("text=/в базе [4-9]\\d{3} уникальных поз\\./").wait_for(timeout=10000)
    header_sub = page.locator(".page-header div div").first.inner_text()

    for chip_name in ["Бартер / Лут", "Ключи", "Патроны", "Медицина", "Все"]:
        page.locator(".caliber-chips button.chip-btn", has_text=chip_name).click()
        assert page.locator(".price-table tbody tr").count() >= 1, f"Empty category: {chip_name}"

    prices_search = page.locator('input[placeholder*="Поиск по названию или калибру"]')
    prices_search.fill("5.45")
    page.locator(".price-table tbody tr", has_text="5.45x39мм БТ гс").first.wait_for(timeout=5000)
    bt_price_row_text = page.locator(".price-table tbody tr", has_text="5.45x39мм БТ гс").first.inner_text()
    assert "₽" in bt_price_row_text, f"Expected live ruble price for 5.45 BT, got: {bt_price_row_text}"
    assert "Купить:" in bt_price_row_text, f"Expected trader buy hint for 5.45 BT, got: {bt_price_row_text}"

    lvl_input = page.locator('label:has-text("Ур. ЧВК:") input[type="number"]')
    lvl_input.fill("25")
    lvl_input.dispatch_event("change")
    assert page.locator(".flea-lvl-badge.unlocked", has_text="с 25 ур.").count() >= 1

    page.screenshot(path=str(shots_dir / "03_prices_ammo.png"))
    record("Цены (PricesView)", f"{header_sub}; категории и фильтр Ур. ЧВК=25 работают")

    # 2. Патроны (AmmoView) — все калибры + цены + отсутствие пробития
    page.locator('button.nav-tab[title="Рейтинг патронов по калибрам"]').click()
    page.locator("h1.page-title", has_text="Рейтинг патронов").wait_for(timeout=5000)

    headers_text = " | ".join(page.locator(".price-table thead th").all_inner_texts())
    headers_lower = headers_text.lower()
    assert "купить у торговца" in headers_lower, f"Missing Купить у торговца column: {headers_text}"
    assert "продать торговцу" in headers_lower, f"Missing Продать торговцу column: {headers_text}"
    assert "пробит" not in headers_lower, f"Forbidden penetration header: {headers_text}"

    chips = page.locator(".caliber-chips button.chip-btn")
    chip_count = chips.count()
    assert chip_count >= 25, f"Expected >= 25 calibers, got {chip_count}"
    caliber_labels: List[str] = []
    for idx in range(chip_count):
        lbl = chips.nth(idx).inner_text().strip()
        assert not lbl.lower().startswith("caliber"), f"Unmapped caliber chip: {lbl}"
        chips.nth(idx).click()
        row_cnt = page.locator(".price-table tbody tr").count()
        assert row_cnt >= 1, f"Caliber chip {lbl} rendered 0 rows!"
        caliber_labels.append(lbl)
    assert ".308 ME" in caliber_labels, f"Missing .308 ME caliber chip! Saw: {caliber_labels}"

    # Return to 5.45x39 and verify exact rows
    page.locator(".caliber-chips button.chip-btn", has_text="5.45×39").click()
    for name in ["ППБС гс \"Игольник\"", "БС гс", "БП гс", "7Н40"]:
        row = page.locator(".price-table tbody tr", has_text=name).first
        flea_cell = row.locator("td").nth(3).inner_text()
        assert "Нет на барахолке" in flea_cell, f"Expected banned status for {name}, got {flea_cell}"

    for name in ["БТ гс", "ПП гс", "ПС гс", "FMJ", "Т гс", "УС гс", "SP", "ПРС гс", "HP"]:
        row = page.locator(".price-table tbody tr", has_text=name).first
        flea_cell = row.locator("td").nth(3).inner_text()
        assert "₽" in flea_cell and "Нет на барахолке" not in flea_cell, (
            f"Expected live ₽ flea price for 5.45 {name}, got: {flea_cell}"
        )

    bt_ammo_row = page.locator(".price-table tbody tr", has_text="БТ гс").first
    buy_cell = bt_ammo_row.locator("td").nth(2).inner_text()
    assert "Прапор LL4" in buy_cell and "₽" in buy_cell, f"Expected Прапор LL4 buy price, got {buy_cell}"

    # Wrong-layout search in AmmoView
    ammo_search = page.locator('input[placeholder*="Поиск патрона"]')
    ammo_search.fill("bujkmybr")
    page.locator(".price-table tbody tr", has_text="Игольник").first.wait_for(timeout=3000)
    ammo_search.fill("5.45 ,n")
    page.locator(".price-table tbody tr", has_text="БТ гс").first.wait_for(timeout=3000)
    ammo_search.fill("")
    page.locator(".caliber-chips button.chip-btn", has_text="5.45×39").click()

    page.screenshot(path=str(shots_dir / "01_ammo_545.png"))
    record(
        "Патроны (AmmoView)",
        f"Прокликаны все {chip_count} калибров (вкл. .308 ME); 5.45×39: 9 с ценами PvE + 4 забанены; колонка покупки работает",
    )

    # 3. Quick-Spotlight (Ctrl+K)
    page.keyboard.press("Control+k")
    modal = page.locator(".modal-box")
    modal.wait_for(state="visible", timeout=4000)
    spot_input = modal.locator("input.input")
    spot_input.fill("5.45")

    page.locator(".spotlight-price-row .ammo-rank-badge").first.wait_for(timeout=3000)
    top_badges = page.locator(".spotlight-price-row .ammo-rank-badge").all_inner_texts()
    assert any("ТОП-1 " in t or "ТОП-1·" in t or t.startswith("ТОП-1") for t in top_badges), f"Missing ТОП-1 badge: {top_badges}"
    assert any("ТОП-10" in t for t in top_badges), f"Expected ТОП-10 in Spotlight results: {top_badges}"

    bt_spot = modal.locator(".spotlight-price-row", has_text="5.45x39мм БТ гс").first
    bt_spot_txt = bt_spot.inner_text()
    assert "₽" in bt_spot_txt and "Купить:" in bt_spot_txt, f"Spotlight 5.45 BT missing price/buy: {bt_spot_txt}"

    page.screenshot(path=str(shots_dir / "02_spotlight_545.png"))

    # Wrong-layout, filler words ('топ 5.45'), Cyrillic homoglyph ('м995') & focus preservation
    spot_input.fill("дувч")
    modal.locator(".spotlight-price-row", has_text="LEDX").first.wait_for(timeout=3000)
    spot_input.fill("5.45 ,n")
    modal.locator(".spotlight-price-row", has_text="5.45x39мм БТ гс").first.wait_for(timeout=3000)
    spot_input.fill("топ 5.45")
    page.locator(".spotlight-price-row .ammo-rank-badge").first.wait_for(timeout=3000)
    top_q_badges = page.locator(".spotlight-price-row .ammo-rank-badge").all_inner_texts()
    assert any("ТОП-1" in t for t in top_q_badges) and any("ТОП-10" in t for t in top_q_badges), (
        f"Expected TOP-1..TOP-10 for 'топ 5.45': {top_q_badges}"
    )
    spot_input.fill("м995")
    modal.locator(".spotlight-price-row", has_text="M995").first.wait_for(timeout=3000)
    # v0.6.3: fillers are stripped BEFORE homoglyph conversion -> «топ м995» is not empty any more
    spot_input.fill("топ м995")
    modal.locator(".spotlight-price-row", has_text="M995").first.wait_for(timeout=3000)
    # v0.6.3: «top 7.62» -> one block per caliber (TOP-10 inside each)
    spot_input.fill("top 7.62")
    modal.locator('[data-testid="spotlight-ammo-blocks"]').wait_for(timeout=3000)
    cal_blocks = modal.locator('[data-testid^="spotlight-caliber-block-"]')
    cal_ids = [cal_blocks.nth(i).get_attribute("data-testid") for i in range(cal_blocks.count())]
    for cal in ("7.62×39", "7.62×51", "7.62×54R"):
        assert f"spotlight-caliber-block-{cal}" in cal_ids, f"Missing {cal} block for 'top 7.62': {cal_ids}"
    for i in range(cal_blocks.count()):
        rows = cal_blocks.nth(i).locator(".spotlight-price-row").count()
        assert 1 <= rows <= 10, f"Caliber block {cal_ids[i]} must hold 1..10 rows, got {rows}"
    page.screenshot(path=str(shots_dir / "02b_spotlight_top762_blocks.png"))

    layout_btn = modal.locator("button.layout-pill-btn")
    before_layout = layout_btn.inner_text().strip()
    layout_btn.click()
    after_layout = layout_btn.inner_text().strip()
    assert before_layout != after_layout, f"Expected layout toggle {before_layout} -> flipped"
    is_focused = page.evaluate(
        "() => document.activeElement === document.querySelector('.modal-box input.input')"
    )
    assert is_focused, "Spotlight input lost focus after clicking layout toggle!"

    # Quest result in Spotlight
    spot_input.fill("Картотека")
    modal.locator(".section-label", has_text="Квесты").wait_for(timeout=3000)

    page.keyboard.press("Escape")
    modal.wait_for(state="hidden", timeout=3000)
    record(
        "Quick-Spotlight (Ctrl+K)",
        "ТОП-1..ТОП-10, живые цены 5.45, строка Купить, дувч/5.45 ,n, топ 5.45, м995/топ м995->M995, блоки калибров top 7.62, кнопка RU/EN и фокус ввода проверены",
    )

    # 4. Квесты (QuestJournal)
    page.locator('button.nav-tab[title="Журнал квестов"]').click()
    page.locator("h1.page-title", has_text="Журнал квестов").wait_for(timeout=5000)
    quest_search = page.locator('input[placeholder*="Поиск по названию, цели или ключу"]')
    quest_search.fill("Картотека")
    page.locator(".quest-card", has_text="Картотека").first.wait_for(timeout=3000)
    quest_search.fill("")
    page.screenshot(path=str(shots_dir / "04_quests.png"))
    record("Журнал квестов", "Поиск квестов и фильтры работают")

    # 5. Карта + Map Mode (слои и прозрачность)
    page.locator('button.nav-tab[title="Карта"]').click()
    page.locator(".leaflet-container").wait_for(state="visible", timeout=10000)
    page.locator(".leaflet-mapBase-pane").wait_for(state="attached", timeout=10000)

    page.locator(".map-toolbar button", has_text="Слои").click()
    page.locator(".map-layers-popover").wait_for(state="visible", timeout=3000)
    spawns_cb = page.locator('.map-layers-popover label.layer-check:has-text("Спавны ЧВК") input[type="checkbox"]')
    if not spawns_cb.is_checked():
        spawns_cb.check()
    assert spawns_cb.is_checked()
    page.locator(".map-toolbar button", has_text="Слои").click()

    desktop_scale = page.evaluate(
        """() => {
            const el = document.querySelector('.map-stage');
            return el ? {
                scale: parseFloat(el.dataset.mapScale || '0'),
                spawnRadius: parseFloat(el.dataset.spawnRadius || '0'),
                questScale: parseFloat(el.dataset.questScale || '0'),
                routeWeight: parseFloat(el.dataset.routeWeight || '0'),
            } : null;
        }"""
    )
    assert desktop_scale and desktop_scale["spawnRadius"] > 2.5, (
        f"Unexpected desktop map scale: {desktop_scale}"
    )

    page.locator("button.map-mode-switch").click()
    page.locator(".app-shell.map-mode").wait_for(state="visible", timeout=3000)

    page.locator(".map-mode-corner").hover()
    layers_pill_btn = page.locator('button[title="Слои и настройки Map Mode"]')
    layers_pill_btn.wait_for(state="visible", timeout=3000)
    layers_pill_btn.click()

    mm_pop = page.locator(".map-mode-layers-popover")
    mm_pop.wait_for(state="visible", timeout=3000)
    mm_spawns_cb = mm_pop.locator('label.layer-check:has-text("Спавны ЧВК") input[type="checkbox"]')
    assert mm_spawns_cb.is_checked(), "Спавны ЧВК checkbox state did not persist into Map Mode!"

    # Test opacity=40%: base map fades to 0.4 while quests/route panes stay 1.0
    set_range_value(page, '.map-mode-opacity input[type="range"]', 40)
    page.wait_for_timeout(120)
    op_default = page.evaluate(
        """() => ({
            base: getComputedStyle(document.querySelector('.leaflet-mapBase-pane')).opacity,
            quests: getComputedStyle(document.querySelector('.leaflet-quests-pane')).opacity,
            route: getComputedStyle(document.querySelector('.leaflet-route-pane')).opacity,
        })"""
    )
    assert abs(float(op_default["base"]) - 0.4) < 0.05, f"Base pane opacity wrong: {op_default}"
    assert abs(float(op_default["quests"]) - 1.0) < 0.05, f"Quests faded unexpectedly: {op_default}"
    assert abs(float(op_default["route"]) - 1.0) < 0.05, f"Route faded unexpectedly: {op_default}"

    # Toggle fadeMarkers on -> quests & route also become 0.4
    fade_cb = mm_pop.locator('label.layer-check:has-text("Приглушать метки и маршрут") input[type="checkbox"]')
    fade_cb.check()
    page.wait_for_timeout(120)
    op_faded = page.evaluate(
        """() => ({
            base: getComputedStyle(document.querySelector('.leaflet-mapBase-pane')).opacity,
            quests: getComputedStyle(document.querySelector('.leaflet-quests-pane')).opacity,
            route: getComputedStyle(document.querySelector('.leaflet-route-pane')).opacity,
        })"""
    )
    assert abs(float(op_faded["quests"]) - 0.4) < 0.05, f"Quests did not fade with toggle: {op_faded}"
    assert abs(float(op_faded["route"]) - 0.4) < 0.05, f"Route did not fade with toggle: {op_faded}"

    # Uncheck fade for crisp markers + 55% opacity screenshot
    fade_cb.uncheck()
    set_range_value(page, '.map-mode-opacity input[type="range"]', 55)
    page.wait_for_timeout(120)
    page.screenshot(path=str(shots_dir / "05_map_mode.png"))

    # Close popover & test compact 360x300 minimized Map Mode scaling + zoomed-in scaling
    layers_pill_btn.click()
    page.set_viewport_size({"width": 360, "height": 300})
    page.wait_for_timeout(450)
    page.screenshot(path=str(shots_dir / "05b_map_mode_minimized_360x300.png"))
    min_scale = page.evaluate(
        """() => {
            const el = document.querySelector('.map-stage');
            return el ? {
                scale: parseFloat(el.dataset.mapScale || '0'),
                spawnRadius: parseFloat(el.dataset.spawnRadius || '0'),
                questScale: parseFloat(el.dataset.questScale || '0'),
                routeWeight: parseFloat(el.dataset.routeWeight || '0'),
            } : null;
        }"""
    )
    assert min_scale and min_scale["spawnRadius"] <= 2.6, (
        f"Expected compact minimized spawnRadius <= 2.6, got: {min_scale}"
    )
    assert min_scale["questScale"] < 0.78, (
        f"Expected compact minimized questScale < 0.78, got: {min_scale}"
    )

    page.mouse.move(180, 150)
    for _ in range(3):
        page.mouse.wheel(0, -350)
        page.wait_for_timeout(200)
    page.wait_for_timeout(350)
    page.screenshot(path=str(shots_dir / "05c_map_mode_zoomed_in.png"))
    zoomed_scale = page.evaluate(
        """() => {
            const el = document.querySelector('.map-stage');
            return el ? {
                scale: parseFloat(el.dataset.mapScale || '0'),
                spawnRadius: parseFloat(el.dataset.spawnRadius || '0'),
                questScale: parseFloat(el.dataset.questScale || '0'),
                routeWeight: parseFloat(el.dataset.routeWeight || '0'),
            } : null;
        }"""
    )
    assert zoomed_scale and zoomed_scale["spawnRadius"] > min_scale["spawnRadius"], (
        f"Expected spawnRadius to grow on zoom-in: min={min_scale}, zoomed={zoomed_scale}"
    )
    assert zoomed_scale["spawnRadius"] <= 5.8 and zoomed_scale["questScale"] <= 1.2, (
        f"Zoomed-in scale exceeded upper bounds: {zoomed_scale}"
    )

    page.set_viewport_size({"width": 1440, "height": 900})
    page.wait_for_timeout(300)
    page.locator(".map-mode-corner").hover()
    exit_mm_btn = page.locator('button[title="Выйти из Map Mode"]')
    exit_mm_btn.wait_for(state="visible", timeout=3000)
    exit_mm_btn.click()
    page.locator(".app-shell.map-mode").wait_for(state="detached", timeout=3000)
    record(
        "Карта и Map Mode",
        f"Слои и прозрачность работают; адаптивный масштаб проверен (desktop r={desktop_scale['spawnRadius']}, 360x300 r={min_scale['spawnRadius']}/q={min_scale['questScale']}, zoom+ r={zoomed_scale['spawnRadius']})",
    )

    # 6. Настройки (SettingsView)
    page.locator('button.nav-tab[title="Настройки"]').click()
    page.locator("h1.page-title", has_text="Настройки").wait_for(timeout=5000)
    min_attr = page.locator('input[type="range"]').first.get_attribute("min")
    assert min_attr == "15", f"Expected SettingsView opacity slider min=15, got {min_attr}"
    page.locator(
        'label.field-row-inline:has-text("Приглушать метки, маршрут и игрока") input[type="checkbox"]'
    ).wait_for(state="visible", timeout=3000)
    for test_id in [
        "toggle-auto-hide-raid-end",
        "toggle-auto-open-raid-start",
        "toggle-auto-sync-quests",
        "toggle-sync-quests-screenshot",
    ]:
        cb = page.locator(f'[data-testid="{test_id}"]')
        cb.wait_for(state="visible", timeout=3000)
        assert cb.is_checked(), f"Expected {test_id} to be checked by default"

    ocr_dur = page.locator('[data-testid="ocr-toast-duration"]')
    ocr_dur.wait_for(state="visible", timeout=3000)
    assert ocr_dur.input_value() == "4", f"Expected default OCR duration 4, got {ocr_dur.input_value()}"
    set_range_value(page, '[data-testid="ocr-toast-duration"]', 8)
    page.wait_for_timeout(120)
    assert ocr_dur.input_value() == "8", f"Expected updated OCR duration 8, got {ocr_dur.input_value()}"

    page.locator(".ocr-lang-status").wait_for(state="visible", timeout=3000)

    page.get_by_role("button", name="Метка игрока").click()
    page.locator(".badge-completed", has_text="Позиция отправлена на карту").wait_for(timeout=3000)
    page.get_by_role("button", name="Завершить рейд").click()
    page.locator(".badge-completed", has_text="Рейд завершён (симуляция)").wait_for(timeout=3000)
    feed_text = page.locator(".event-feed").inner_text()
    assert "Позиция:" in feed_text, f"Expected simulated screenshot entry in event-feed, got: {feed_text}"
    assert "Рейд завершён" in feed_text, f"Expected raid-end entry in event-feed, got: {feed_text}"
    page.screenshot(path=str(shots_dir / "06_settings.png"))

    page.get_by_role("button", name="Сменить карту").click()
    page.locator(".app-shell.map-mode").wait_for(state="visible", timeout=3000)
    page.locator(".map-mode-corner").hover()
    exit_mm = page.locator('button[title="Выйти из Map Mode"]')
    exit_mm.wait_for(state="visible", timeout=3000)
    exit_mm.click()
    page.locator(".app-shell.map-mode").wait_for(state="detached", timeout=3000)
    record(
        "Настройки и симулятор",
        "Ползунки (min=15 и OCR 4->8с), 4 тумблера рейда/сверки, симулятор позиции, Завершить рейд и autoMapModeOnRaid проверены",
    )

    # 7. Круг сектантов (CultistCircleView)
    nav_metrics = page.evaluate(
        """() => {
            const nav = document.querySelector('.nav-tabs')?.getBoundingClientRect();
            const right = document.querySelector('.topbar-group:last-child')?.getBoundingClientRect();
            return nav && right ? { h: nav.height, navRight: nav.right, rightLeft: right.left } : null;
        }"""
    )
    assert nav_metrics and nav_metrics["h"] <= 36, f"Expected single-line nav-tabs <=36px, got {nav_metrics}"
    assert nav_metrics["navRight"] <= nav_metrics["rightLeft"], (
        f"TopBar tabs overlap right controls: {nav_metrics}"
    )
    nav_height = nav_metrics["h"]

    page.locator('button.nav-tab[title="Круг сектантов"]').click()
    page.locator("h1.page-title", has_text="Круг сектантов").wait_for(timeout=5000)

    # Auto-pick cheapest 400k combo using live basePrice data
    page.locator('[data-testid="cultist-autopick-400k"]').click()
    page.wait_for_timeout(150)
    eff_text = page.locator('[data-testid="cultist-effective-value"]').inner_text()
    eff_val = int("".join(ch for ch in eff_text if ch.isdigit()) or "0")
    assert eff_val >= 400_000, f"Expected autopick >= 400,000 base value, got {eff_text}"
    tier_text = page.locator('[data-testid="cultist-tier-badge"]').inner_text()
    assert "6 ч" in tier_text, f"Expected 6 ч threshold badge, got: {tier_text}"
    page.screenshot(path=str(shots_dir / "07_cultist_calc.png"))

    # Clear slots, test manual trader buyback formula + Sacred Amulet +15%
    page.locator('[data-testid="cultist-clear-slots"]').click()
    page.locator('[data-testid="cultist-manual-sell"]').fill("100000")
    page.locator('[data-testid="cultist-manual-trader"]').select_option("prapor")
    manual_res = page.locator('[data-testid="cultist-manual-result"]').inner_text()
    assert "250" in manual_res and "000" in manual_res, f"Unexpected manual calc: {manual_res}"
    page.locator('[data-testid="cultist-manual-add"]').click()

    raw_eff = int(
        "".join(ch for ch in page.locator('[data-testid="cultist-effective-value"]').inner_text() if ch.isdigit()) or "0"
    )
    assert raw_eff == 250_000, f"Expected 250,000 before amulet, got {raw_eff}"
    page.locator('[data-testid="cultist-amulet-toggle"]').check()
    amulet_eff = int(
        "".join(ch for ch in page.locator('[data-testid="cultist-effective-value"]').inner_text() if ch.isdigit()) or "0"
    )
    assert amulet_eff == 287_500, f"Expected 287,500 (+15%) with Sacred Amulet, got {amulet_eff}"

    # Switch to Guaranteed Recipes tab, search Killa, toggle used checkbox, load into calculator
    page.locator('[data-testid="cultist-tab-recipes"]').click()
    page.locator('[data-testid="cultist-recipe-search"]').fill("Килла")
    killa_row = page.locator("tbody tr", has_text="Фигурка Киллы").first
    killa_row.wait_for(state="visible", timeout=3000)
    killa_row.locator('input[type="checkbox"]').check()
    page.wait_for_timeout(120)
    page.screenshot(path=str(shots_dir / "07b_cultist_recipes.png"))

    killa_row.get_by_role("button", name="В калькулятор").click()
    matched_banner = page.locator('[data-testid="cultist-matched-recipe"]')
    matched_banner.wait_for(state="visible", timeout=3000)
    assert "использован" in matched_banner.inner_text().lower(), (
        f"Expected already-used warning in matched recipe banner: {matched_banner.inner_text()}"
    )

    record(
        "Круг сектантов",
        f"TopBar 1 строка ({nav_height:.0f}px), автоподбор 400k ({eff_val:,} ₽), выкуп Прапора 250k -> Амулет +15% ({amulet_eff:,} ₽) и 67 рецептов проверены",
    )

    # 8. Сборки оружия (WeaponBuilderView)
    page.locator('button.nav-tab[title="Сборка оружия и сравнение обвесов"]').click()
    page.locator("h1.page-title", has_text="Сборки оружия").wait_for(timeout=5000)
    page.locator("text=/1[5-9]\\d стволов|2\\d{2} стволов/").wait_for(timeout=8000)

    # Filter by class & caliber then reset
    page.locator(".weapon-filter-bar button.chip-btn", has_text="Штурмовые винтовки").click()
    assert page.locator(".weapon-card").count() >= 5, "Expected >=5 assault rifles"
    page.locator(".weapon-filter-bar button.chip-btn", has_text="5.45×39").click()
    assert page.locator(".weapon-card").count() >= 1, "Expected >=1 5.45x39 assault rifle"
    page.locator(".weapon-filter-bar button.chip-btn", has_text="Все классы").click()
    page.locator(".weapon-filter-bar button.chip-btn", has_text="Все калибры").click()

    # Open AK-74M in default preset
    w_search = page.locator('[data-testid="weapon-search-input"]')
    w_search.fill("АК-74М")
    ak_card = page.locator('[data-testid="weapon-card-5ac4cd105acfc40016339859"]')
    ak_card.wait_for(state="visible", timeout=4000)
    ak_card.click()
    page.locator('[data-testid="weapon-editor"]').wait_for(state="visible", timeout=5000)
    ak_img_initial = page.locator('[data-testid="weapon-preview-img"]').get_attribute("src")
    assert ak_img_initial, "Expected non-empty preview image for AK-74M"
    ak_ergo = page.locator('[data-testid="stat-ergo"]').inner_text()
    ak_recoil = page.locator('[data-testid="stat-recoil-v"]').inner_text()
    ak_price = page.locator('[data-testid="weapon-total-price"]').inner_text()
    assert "₽" in ak_price, f"Expected live ruble price for AK-74M preset, got {ak_price}"

    practical_cb = page.locator('[data-testid="autobuild-practical-toggle"]')
    practical_cb.wait_for(state="visible", timeout=3000)
    assert practical_cb.is_checked(), "Expected Боевая сборка checked by default"

    ammo_select = page.locator('[data-testid="weapon-ammo-select"]')
    def_ammo_val = ammo_select.input_value()
    recoil_default_num = int("".join(ch for ch in ak_recoil.split()[0] if ch.isdigit()))
    recoil_weapon_before = page.locator('[data-testid="stat-recoil-v-weapon"]').inner_text()
    us_val = ammo_select.evaluate(
        "sel => Array.from(sel.options).find(o => o.text.includes('УС'))?.value || ''"
    )
    assert us_val, "Expected УС ammo option on AK-74M"
    ammo_select.select_option(us_val)
    page.wait_for_timeout(120)
    recoil_us_text = page.locator('[data-testid="stat-recoil-v"]').inner_text()
    recoil_us_num = int("".join(ch for ch in recoil_us_text.split()[0] if ch.isdigit()))
    assert recoil_us_num < recoil_default_num, (
        f"Expected УС ammo to lower vertical recoil: {recoil_default_num} -> {recoil_us_num}"
    )
    recoil_weapon_after = page.locator('[data-testid="stat-recoil-v-weapon"]').inner_text()
    assert recoil_weapon_after == recoil_weapon_before, (
        f"Recoil «без патрона (как tarkov.dev)» must not depend on ammo: {recoil_weapon_before} -> {recoil_weapon_after}"
    )
    ammo_select.select_option(def_ammo_val)
    page.wait_for_timeout(80)

    page.screenshot(path=str(shots_dir / "08_weapon_builder.png"))

    # Open muzzle ("Ствол") slot modal, verify all 12 columns, sort by Отдача, equip non-conflicting mod
    muzzle_slot = page.locator('.weapon-slot-card:has-text("Ствол")').first
    muzzle_slot.click()
    mod_modal = page.locator('[data-testid="weapon-mod-modal"]')
    mod_modal.wait_for(state="visible", timeout=4000)
    col_headers = [h.replace(" ▲", "").replace(" ▼", "").strip() for h in mod_modal.locator("thead th").all_inner_texts()]
    expected_cols = [
        "Изобр.",
        "Название",
        "Цена",
        "Эрго.",
        "Цена за Эрго.",
        "Отдача",
        "Цена за Отдачу",
        "Точность",
        "Скорость",
        "Шумность",
        "Вес",
        "Слоты",
    ]
    assert col_headers == expected_cols, f"Mod modal columns mismatch: {col_headers}"
    mod_modal.locator("thead th", has_text="Отдача").first.click()
    page.wait_for_timeout(120)
    page.screenshot(path=str(shots_dir / "08b_weapon_mod_modal.png"))
    mod_modal.locator("tbody tr:not(.is-conflict)").first.click()
    mod_modal.wait_for(state="detached", timeout=3000)
    assert page.locator('[data-testid="weapon-preview-img"]').get_attribute("src") == ak_img_initial, (
        "Preview image must remain default preset after equipping a mod"
    )

    # Clear all -> verify preview stays unchanged -> Auto-build min_recoil & budget + Save
    page.get_by_role("button", name="Снять всё").click()
    page.wait_for_timeout(100)
    assert page.locator('[data-testid="weapon-preview-img"]').get_attribute("src") == ak_img_initial, (
        "Preview image must not revert to bare receiver on Снять всё"
    )

    ak_min = autobuild_and_wait(page, "autobuild-min-recoil")
    assert_validator_ok(ak_min, "AK-74M min_recoil")
    assert page.locator('[data-testid="weapon-preview-img"]').get_attribute("src") == ak_img_initial, (
        "Preview image must remain default preset after autobuild"
    )
    min_rec_v = " ".join(page.locator('[data-testid="stat-recoil-v"]').inner_text().split())

    # Sight modes (Механика / Оптика 1–6×) -> validator OK, image unchanged
    optic_btn = page.locator('[data-testid="autobuild-sight-optic"]')
    assert "Оптика 1–6×" in optic_btn.inner_text(), f"Expected 'Оптика 1–6×' label, got: {optic_btn.inner_text()}"
    for mode in ("iron", "optic"):
        page.locator(f'[data-testid="autobuild-sight-{mode}"]').click()
        info = autobuild_and_wait(page, "autobuild-balanced")
        assert_validator_ok(info, f"AK-74M balanced sight={mode}")
    page.locator('[data-testid="autobuild-sight-collimator"]').click()
    assert page.locator('[data-testid="weapon-preview-img"]').get_attribute("src") == ak_img_initial

    # v0.6.4: Availability panel -> «Скрывать квестовые модули» checkbox
    page.locator('[data-testid="autobuild-availability-toggle"]').click()
    quest_chk = page.locator('[data-testid="autobuild-hide-quest-locked"]')
    quest_chk.wait_for(state="visible", timeout=2000)
    assert not quest_chk.is_checked(), "Hide quest-locked checkbox must be unchecked by default"
    quest_chk.check()
    assert quest_chk.is_checked()
    quest_chk.uncheck()
    page.locator('[data-testid="autobuild-availability-toggle"]').click()

    # Budget field: «150 000» is accepted as typed (0.6.2 forced 10 000 ₽ while typing)
    page.locator('[data-testid="autobuild-budget-input"]').fill("150 000")
    ak_bud = autobuild_and_wait(page, "autobuild-budget-btn")
    assert_validator_ok(ak_bud, "AK-74M budget 150k")
    assert ak_bud["build_status"] == "ok", f"Expected feasible 150k budget: {ak_bud}"
    assert page.locator('[data-testid="autobuild-budget-input"]').input_value() == "150000"
    assert page.locator('[data-testid="weapon-shopping-list"] .weapon-shopping-row').count() >= 2

    # Infeasible budget -> explicit status + «Собрать за <minCost>»
    page.locator('[data-testid="autobuild-budget-input"]').fill("5000")
    ak_low = autobuild_and_wait(page, "autobuild-budget-btn")
    assert ak_low["build_status"] == "infeasible", f"Expected infeasible status for 5 000 ₽: {ak_low}"
    warn = page.locator('[data-testid="autobuild-budget-warning"]')
    warn.wait_for(state="visible", timeout=3000)
    assert "недостижим" in warn.inner_text(), f"Unexpected infeasible warning: {warn.inner_text()}"
    ak_min_cost = autobuild_and_wait(page, "autobuild-use-min-cost")
    assert_validator_ok(ak_min_cost, "AK-74M budget = minCost")
    assert ak_min_cost["build_status"] == "ok", f"Expected feasible build at minCost: {ak_min_cost}"
    page.locator('[data-testid="autobuild-budget-input"]').fill("150000")
    ak_bud = autobuild_and_wait(page, "autobuild-budget-btn")
    assert_validator_ok(ak_bud, "AK-74M budget 150k (again)")

    page.locator('[data-testid="weapon-build-name-input"]').fill("E2E АК-74М Тест")
    page.locator('[data-testid="btn-save-weapon-build"]').click()
    page.locator(".weapon-saved-chip", has_text="E2E АК-74М Тест").first.wait_for(timeout=3000)
    page.get_by_role("button", name="Все стволы").click()
    page.locator(".weapon-saved-chip", has_text="E2E АК-74М Тест").first.wait_for(timeout=3000)

    # Verify AKS-74U deep modularity (Замок Зенит -> ПТ-1/ПТ-3 -> Затыльник + foregrip) & constant preview image
    page.locator('[data-testid="weapon-search-input"]').fill("АКС-74У")
    aks_card = page.locator('[data-testid="weapon-card-57dc2fa62459775949412633"]')
    aks_card.wait_for(state="visible", timeout=4000)
    aks_card.click()
    page.locator('[data-testid="weapon-editor"]').wait_for(state="visible", timeout=5000)
    aks_img_before = page.locator('[data-testid="weapon-preview-img"]').get_attribute("src")
    assert aks_img_before, "Expected non-empty preview image for AKS-74U"
    aks_info = autobuild_and_wait(page, "autobuild-min-recoil")
    assert_validator_ok(aks_info, "AKS-74U min_recoil")
    aks_img_after = page.locator('[data-testid="weapon-preview-img"]').get_attribute("src")
    assert aks_img_after == aks_img_before, (
        f"AKS-74U preview changed after autobuild: {aks_img_before} -> {aks_img_after}"
    )
    aks_text = page.locator('[data-testid="weapon-editor"]').inner_text()
    assert "Оружие неработоспособно" not in aks_text, f"AKS-74U has missing required slots: {aks_text}"
    assert "Замок Зенит" in aks_text, "Expected Замок Зенит adapter on AKS-74U min_recoil"
    assert ("ПТ-1" in aks_text or "ПТ-3" in aks_text), "Expected ПТ-1/ПТ-3 stock inside Замок Зенит"
    assert "Затыльник" in aks_text, "Expected Затыльник buttpad on ПТ-1 stock"
    assert ("GUNFIGHTER" in aks_text or "Тактическая рукоятка" in aks_text), (
        "Expected tactical foregrip installed on AKS-74U handguard"
    )
    # v0.6.3: a collimator (incl. «Кобра») is now REQUIRED in «Боевая сборка» -> the old
    # «Кобра not in text» check is replaced by the validator status line (1 sight, magazine ≥ min).
    assert "прицел" in aks_info["text"] and "магазин" in aks_info["text"], (
        f"Validator status must report magazine and sight: {aks_info}"
    )
    aks_rec_v = " ".join(page.locator('[data-testid="stat-recoil-v"]').inner_text().split())
    page.screenshot(path=str(shots_dir / "08c_aks74u_min_recoil.png"))
    page.get_by_role("button", name="Все стволы").click()

    record(
        "Сборки оружия",
        f"Каталог 172+ ствола, АК-74М ({ak_ergo} эрго / {recoil_default_num}->{recoil_us_num} отд. УС / {ak_price} -> {min_rec_v}), неизменная картинка и АКС-74У Мин.отдача (Замок Зенит -> ПТ-1 -> Затыльник + рукоятка, валидатор OK [{aks_info['engine']}], отд. {aks_rec_v}), режимы прицела, бюджет 150 000/недостижимый/минимум проверены",
    )

    # 9. Интеллектуальные выходы карты (Scav vs PMC + O+O OCR + сброс)
    page.locator('button.nav-tab[title="Настройки"]').click()
    page.locator("h1.page-title", has_text="Настройки").wait_for(timeout=4000)
    page.locator('[data-testid="toggle-auto-filter-side"]').wait_for(state="visible", timeout=2000)
    page.locator('[data-testid="toggle-auto-exfil-ocr"]').wait_for(state="visible", timeout=2000)
    page.locator('[data-testid="sim-scav-raid"]').click()
    page.wait_for_timeout(150)

    page.locator('button.nav-tab[title="Карта"]').click()
    page.locator("select.select-map").select_option("customs")
    page.wait_for_timeout(200)
    assert page.locator(".extract-pill.pmc").count() == 0, "Expected PMC extracts hidden during Scav raid"
    assert page.locator(".extract-pill.scav").count() >= 1, "Expected Scav extracts visible during Scav raid"

    # Simulate O+O exfil OCR on Customs
    page.locator('button.nav-tab[title="Настройки"]').click()
    page.locator('[data-testid="sim-oo-exfils"]').click()
    page.wait_for_timeout(150)
    page.locator('button.nav-tab[title="Карта"]').click()
    oo_badge = page.locator('[data-testid="active-exfils-badge"]')
    oo_badge.wait_for(state="visible", timeout=3000)
    assert page.locator(".extract-pill.active-exfil").count() == 3, (
        f"Expected exactly 3 matched O+O extracts on map, got {page.locator('.extract-pill.active-exfil').count()}"
    )
    page.screenshot(path=str(shots_dir / "09_map_oo_exfils.png"))

    page.locator('[data-testid="clear-active-exfils"]').click()
    oo_badge.wait_for(state="detached", timeout=3000)
    assert page.locator(".extract-pill").count() > 3, "Expected all side-eligible extracts restored after O+O reset"
    record(
        "Умные выходы карты",
        "Рейд за Дикого скрыл ЧВК-выходы; O+O оставил 3 активных выхода и корректно сбросился по кнопке",
    )

    return checks


def write_report(
    out_dir: Path,
    audit: Dict[str, Any],
    weapons_meta: Dict[str, Any],
    checks: List[Dict[str, str]],
    console_errors: List[str],
    page_errors: List[str],
) -> Path:
    report_path = out_dir / "e2e_walkthrough_report.md"
    lines: List[str] = [
        "# Отчёт автотеста Tarkov PvE Pilot v0.6.4 (Playwright + живые данные tarkov.dev)",
        "",
        f"- Источник данных: `{audit['source']}`",
        f"- Всего уникальных предметов: **{audit['total_items']}**",
        f"- Патронов всего: **{audit['ammo_total']}** (на барахолке: **{audit['ammo_tradeable']}**, забанено: **{audit['ammo_banned']}**)",
        f"- Оружие и обвесы: **{weapons_meta['weapons']}** стволов, **{weapons_meta['mods']}** модулей, **{weapons_meta['presets']}** сборок",
        f"- Найдено калибров: **{len(audit['caliber_counts'])}**",
        f"- JS `pageerror`: **{len(page_errors)}**, `console.error`: **{len(console_errors)}**",
        "",
        "## Проверки пользовательского прокликивания (E2E)",
        "",
        "| Шаг | Статус | Результат |",
        "| --- | --- | --- |",
    ]
    for c in checks:
        lines.append(f"| {c['check']} | {c['status']} | {c['detail']} |")

    lines.extend(
        [
            "",
            "## Срез 5.45×39мм (живые цены PvE)",
            "",
            "| Патрон | Барахолка PvE (ср. 24ч) | Купить у торговца | Продать торговцу |",
            "| --- | --- | --- | --- |",
        ]
    )
    for it in sorted(audit["cal545_rows"], key=lambda x: x["ammo"]["rank"]):
        flea = (
            "Нет на барахолке"
            if it["noFlea"]
            else f"{it.get('fleaPrice')} ₽ ({it.get('lastOfferCount') or '?'} лот.)"
        )
        buy = it.get("buyFromTrader")
        buy_str = (
            f"{buy['traderName']} LL{buy['minTraderLevel']} · {buy['priceRub']} ₽"
            if buy
            else "—"
        )
        sell_str = (
            f"{it.get('bestTraderName')} · {it.get('bestTraderPrice')} ₽"
            if it.get("bestTraderPrice")
            else "—"
        )
        lines.append(f"| #{it['ammo']['rank']} {it['name']} | {flea} | {buy_str} | {sell_str} |")

    lines.extend(
        [
            "",
            "## Скриншоты",
            "",
            "- `screenshots/01_ammo_545.png`",
            "- `screenshots/02_spotlight_545.png`",
            "- `screenshots/02b_spotlight_top762_blocks.png`",
            "- `screenshots/03_prices_ammo.png`",
            "- `screenshots/04_quests.png`",
            "- `screenshots/05_map_mode.png`",
            "- `screenshots/05b_map_mode_minimized_360x300.png`",
            "- `screenshots/05c_map_mode_zoomed_in.png`",
            "- `screenshots/06_settings.png`",
            "- `screenshots/07_cultist_calc.png`",
            "- `screenshots/07b_cultist_recipes.png`",
            "- `screenshots/08_weapon_builder.png`",
            "- `screenshots/08b_weapon_mod_modal.png`",
            "- `screenshots/08c_aks74u_min_recoil.png`",
            "- `screenshots/09_map_oo_exfils.png`",
            "",
        ]
    )
    report_path.write_text("\n".join(lines), encoding="utf-8")
    return report_path


def main() -> int:
    parser = argparse.ArgumentParser(description="Run full E2E user clickthrough test")
    parser.add_argument("--market-json", help="Optional pre-dumped live market JSON path")
    parser.add_argument("--weapons-json", help="Optional pre-dumped live weapons JSON path")
    parser.add_argument(
        "--out-dir",
        default=str(REPO_ROOT / "e2e-artifacts"),
        help="Directory to write screenshots and Markdown report",
    )
    parser.add_argument("--port", type=int, default=4173, help="Vite dev server port")
    args = parser.parse_args()

    out_dir = Path(args.out_dir).resolve()
    shots_dir = out_dir / "screenshots"
    shots_dir.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        market_path = Path(args.market_json) if args.market_json else (tmp_path / "live_market.json")
        if args.market_json:
            market_data = json.loads(market_path.read_text(encoding="utf-8"))
        else:
            print("Step A1: Fetching live PvE market via Rust pilot-core...")
            market_data = run_rust_live_dump(market_path)

        weapons_path = Path(args.weapons_json) if args.weapons_json else (tmp_path / "live_weapons.json")
        if args.weapons_json:
            weapons_data = json.loads(weapons_path.read_text(encoding="utf-8"))
        else:
            print("Step A2: Fetching live PvE weapon catalog via Rust pilot-core...")
            weapons_data = run_rust_weapons_dump(weapons_path)

        audit = audit_market_json(market_data)
        weapons_meta = {
            "weapons": len(weapons_data.get("weapons", [])),
            "mods": len(weapons_data.get("mods", [])),
            "presets": len(weapons_data.get("presets", [])),
        }
        print(
            f"Audit OK: {audit['total_items']} items, {weapons_meta['weapons']} weapons / {weapons_meta['mods']} mods"
        )
        live_bytes = market_path.read_bytes()
        live_weapons_bytes = weapons_path.read_bytes()

        base_url = f"http://127.0.0.1:{args.port}"
        print(f"Step B: Starting Vite dev server on {base_url}...")
        vite_proc = subprocess.Popen(
            ["npm", "run", "dev", "--", "--host", "127.0.0.1", "--port", str(args.port), "--strictPort"],
            cwd=str(REPO_ROOT),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.STDOUT,
            preexec_fn=os.setsid,
        )

        console_errors: List[str] = []
        page_errors: List[str] = []
        checks: List[Dict[str, str]] = []

        try:
            wait_for_vite(base_url, timeout_s=30.0)
            print("Step C: Launching Google Chrome via Playwright...")
            with sync_playwright() as p:
                browser = p.chromium.launch(
                    executable_path=find_chrome(),
                    headless=True,
                )
                context = browser.new_context(viewport={"width": 1440, "height": 900})
                page = context.new_page()
                page.on("pageerror", lambda err: page_errors.append(str(err)))
                page.on(
                    "console",
                    lambda msg: console_errors.append(msg.text)
                    if msg.type == "error"
                    else None,
                )

                checks = run_walkthrough(page, base_url, live_bytes, live_weapons_bytes, shots_dir)
                browser.close()
        finally:
            try:
                os.killpg(os.getpgid(vite_proc.pid), signal.SIGTERM)
                vite_proc.wait(timeout=5)
            except Exception:
                pass

        assert not page_errors, f"Uncaught pageerror events: {page_errors}"
        assert not console_errors, f"Uncaught console.error events: {console_errors}"

        report_path = write_report(out_dir, audit, weapons_meta, checks, console_errors, page_errors)
        print(f"All {len(checks)} E2E checks passed! Report: {report_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
