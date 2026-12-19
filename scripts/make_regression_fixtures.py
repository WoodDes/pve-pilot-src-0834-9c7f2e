#!/usr/bin/env python3
"""Builds tests/fixtures/*_<date>.json.gz from appdata cache JSON (v0.6.3 regression fixtures).

Usage:
  python3 scripts/make_regression_fixtures.py --cache-dir <appdata>/cache [--date 20261210]

<appdata> = %APPDATA%\\dev.tarkovpve.pilot (Windows) or ~/.local/share/dev.tarkovpve.pilot (Linux),
i.e. the files written by «Обновить всё». Output is deterministic (gzip mtime = 0).
NOTE: tests/regression/live.regression.test.ts asserts the 2026-12-10 snapshot sizes
(172 weapons / 2353 mods / 401 presets); update those numbers when re-snapshotting.
"""
import argparse
import gzip
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache-dir", required=True, type=Path)
    ap.add_argument("--date", default="20261210")
    args = ap.parse_args()
    out_dir = ROOT / "tests" / "fixtures"
    out_dir.mkdir(parents=True, exist_ok=True)
    for src_name, dst_name in (
        ("weapon_catalog.json", f"weapon_catalog_{args.date}.json.gz"),
        ("market_cache.json", f"market_cache_{args.date}.json.gz"),
    ):
        raw = (args.cache_dir / src_name).read_bytes()
        json.loads(raw.decode("utf-8"))  # validate
        dst = out_dir / dst_name
        with open(dst, "wb") as fh:
            with gzip.GzipFile(filename="", mode="wb", fileobj=fh, compresslevel=9, mtime=0) as gz:
                gz.write(raw)
        print(f"{dst.relative_to(ROOT)}: {len(raw):,} -> {dst.stat().st_size:,} bytes")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
