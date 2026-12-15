#!/usr/bin/env python3
"""
Empirical 1-hour volatility multiplier measurement for ECB, BoE, and BoJ
against NAS100 (NQ), SPX500 (ES), and XAUUSD (GC) 15-minute K-line data.

Methodology matches forecast.dcpuzi.com (catalog_12_events.json) 1:1:
  multiplier = median(post-release window range / normal same-ET-clock baseline)
  avg        = mean(nq, spx, gc)

Features:
  1. Auto-reexecs into a local project virtualenv if system python3 lacks pandas/pyarrow.
  2. Auto-discovers 15m (or 1m/5m resampled to 15m) K-line files and us_macro*.csv
     on the host (or accepts explicit --data-dir / --events-dir).
  3. Runs a US Baseline Calibration Check (FOMC/NFP/CPI/PPI/PCE/GDP/Retail/Claims)
     against catalog_12_events.json to verify timestamp timezone, bar alignment,
     and range metric parity before measuring ECB/BoE/BoJ.
  4. Controls for key confounders:
     - ECB historical release time shift (13:45 Berlin < 2022-07-21 -> 14:15 Berlin >= 2022-07-21)
     - Thursday weekly US Jobless Claims overlap (all-weekday vs Thursday-matched baseline)
     - US 08:30 ET 3-star+ macro collision days (CPI/PPI/PCE/GDP/Retail excluded)
     - Pure pre-08:30 ET ECB [0, +15m] decision window (2022-07+)
     - BoE US/UK DST mismatch weeks and Super Thursday MPR vs non-MPR split
     - BoJ variable release minute ([11:30-13:00 JST], [11:00-13:30 JST], peak 1h inside
       [11:00-13:30 JST], press conference 15:30 JST, and 2018-2021 vs 2022-2026 regime split).
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import re
import sqlite3
import subprocess
import sys
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Iterable


# ---------------------------------------------------------------------------
# 0. Auto-reexec into a server virtualenv if pandas / numpy / pyarrow missing
# ---------------------------------------------------------------------------

def _has_core_deps() -> tuple[bool, bool]:
    try:
        import numpy  # noqa: F401
        import pandas  # noqa: F401
        has_pd = True
    except Exception:
        has_pd = False
    has_pq = False
    for mod in ("pyarrow", "fastparquet"):
        try:
            __import__(mod)
            has_pq = True
            break
        except Exception:
            pass
    return has_pd, has_pq


def _maybe_reexec_in_venv() -> None:
    if os.environ.get("MACRO_RADAR_REEXEC") == "1":
        return
    has_pd, has_pq = _has_core_deps()
    if has_pd and has_pq:
        return
    patterns = [
        "/root/*/.venv/bin/python*",
        "/root/*/venv/bin/python*",
        "/root/.venv/bin/python*",
        "/opt/*/.venv/bin/python*",
        "/opt/*/venv/bin/python*",
        "/srv/*/.venv/bin/python*",
        "/srv/*/venv/bin/python*",
        "/home/*/*/.venv/bin/python*",
        "/home/*/*/venv/bin/python*",
        "/var/www/*/.venv/bin/python*",
    ]
    candidates: list[str] = []
    for pat in patterns:
        for hit in sorted(glob.glob(pat)):
            base = os.path.basename(hit)
            if base in ("python", "python3") and os.access(hit, os.X_OK):
                candidates.append(hit)
    best_pd_only: str | None = None
    for py in candidates:
        if os.path.realpath(py) == os.path.realpath(sys.executable):
            continue
        try:
            res = subprocess.run(
                [py, "-c", "import pandas, numpy; pq=False\ntry:\n import pyarrow; pq=True\nexcept Exception:\n try:\n  import fastparquet; pq=True\n except Exception: pass\nprint('PQ' if pq else 'PD')"],
                capture_output=True,
                text=True,
                timeout=8,
                check=False,
            )
            out = res.stdout.strip()
            if res.returncode == 0 and out == "PQ":
                env = dict(os.environ, MACRO_RADAR_REEXEC="1")
                print(f"[env] Switching to virtualenv interpreter: {py}", file=sys.stderr)
                os.execve(py, [py, __file__, *sys.argv[1:]], env)
            if res.returncode == 0 and out == "PD" and not has_pd and best_pd_only is None:
                best_pd_only = py
        except Exception:
            continue
    if not has_pd and best_pd_only is not None:
        env = dict(os.environ, MACRO_RADAR_REEXEC="1")
        print(f"[env] Switching to virtualenv interpreter: {best_pd_only}", file=sys.stderr)
        os.execve(best_pd_only, [best_pd_only, __file__, *sys.argv[1:]], env)


_maybe_reexec_in_venv()

try:
    import numpy as np
    import pandas as pd
except ImportError as exc:
    print(
        f"ERROR: pandas/numpy not available in {sys.executable} ({exc}).\n"
        "Run with your forecast virtualenv python, e.g.:\n"
        "  /path/to/forecast/.venv/bin/python scripts/measure_cb_multipliers.py",
        file=sys.stderr,
    )
    sys.exit(1)

from zoneinfo import ZoneInfo  # noqa: E402


ET = ZoneInfo("America/New_York")
BERLIN = ZoneInfo("Europe/Berlin")
LONDON = ZoneInfo("Europe/London")
TOKYO = ZoneInfo("Asia/Tokyo")
UTC = ZoneInfo("UTC")


# ---------------------------------------------------------------------------
# 1. Authoritative 2018-2026 scheduled monetary policy decision calendars
# ---------------------------------------------------------------------------

# ECB Governing Council scheduled decision dates (official ecb.europa.eu):
# - Before 2022-07-21: decision 13:45 Europe/Berlin, press conf 14:30 Europe/Berlin
# - From   2022-07-21: decision 14:15 Europe/Berlin, press conf 14:45 Europe/Berlin
# Note: 2019-04-10 was held on Wednesday due to the EU Brexit Summit.
ECB_DECISION_DATES: tuple[str, ...] = (
    # 2018
    "2018-01-25", "2018-03-08", "2018-04-26", "2018-06-14",
    "2018-07-26", "2018-09-13", "2018-10-25", "2018-12-13",
    # 2019
    "2019-01-24", "2019-03-07", "2019-04-10", "2019-06-06",
    "2019-07-25", "2019-09-12", "2019-10-24", "2019-12-12",
    # 2020
    "2020-01-23", "2020-03-12", "2020-04-30", "2020-06-04",
    "2020-07-16", "2020-09-10", "2020-10-29", "2020-12-10",
    # 2021
    "2021-01-21", "2021-03-11", "2021-04-22", "2021-06-10",
    "2021-07-22", "2021-09-09", "2021-10-28", "2021-12-16",
    # 2022 (2022-07-21 onward moved to 14:15 Berlin)
    "2022-02-03", "2022-03-10", "2022-04-14", "2022-06-09",
    "2022-07-21", "2022-09-08", "2022-10-27", "2022-12-15",
    # 2023
    "2023-02-02", "2023-03-16", "2023-05-04", "2023-06-15",
    "2023-07-27", "2023-09-14", "2023-10-26", "2023-12-14",
    # 2024
    "2024-01-25", "2024-03-07", "2024-04-11", "2024-06-06",
    "2024-07-18", "2024-09-12", "2024-10-17", "2024-12-12",
    # 2025
    "2025-01-30", "2025-03-06", "2025-04-17", "2025-06-05",
    "2025-07-24", "2025-09-11", "2025-10-30", "2025-12-18",
    # 2026
    "2026-02-05", "2026-03-12", "2026-04-23", "2026-06-11",
    "2026-07-23", "2026-09-10", "2026-10-29", "2026-12-17",
)

# BoE MPC scheduled decision dates (official bankofengland.co.uk):
# Tuple of (date_iso, is_mpr_super_thursday, release_hhmm_london).
# Notes:
# - 2020-05-07 and 2020-08-06 published at 07:00 BST during COVID lockdown.
# - 2022-09-15 postponed to 2022-09-22 following Queen Elizabeth II's death.
# - Unscheduled March 2020 emergency cuts omitted (matching FOMC convention).
BOE_DECISIONS: tuple[tuple[str, bool, str], ...] = (
    # 2018
    ("2018-02-08", True,  "12:00"), ("2018-03-22", False, "12:00"),
    ("2018-05-10", True,  "12:00"), ("2018-06-21", False, "12:00"),
    ("2018-08-02", True,  "12:00"), ("2018-09-13", False, "12:00"),
    ("2018-11-01", True,  "12:00"), ("2018-12-20", False, "12:00"),
    # 2019
    ("2019-02-07", True,  "12:00"), ("2019-03-21", False, "12:00"),
    ("2019-05-02", True,  "12:00"), ("2019-06-20", False, "12:00"),
    ("2019-08-01", True,  "12:00"), ("2019-09-19", False, "12:00"),
    ("2019-11-07", True,  "12:00"), ("2019-12-19", False, "12:00"),
    # 2020
    ("2020-01-30", True,  "12:00"), ("2020-03-26", False, "12:00"),
    ("2020-05-07", True,  "07:00"), ("2020-06-18", False, "12:00"),
    ("2020-08-06", True,  "07:00"), ("2020-09-17", False, "12:00"),
    ("2020-11-05", True,  "12:00"), ("2020-12-17", False, "12:00"),
    # 2021
    ("2021-02-04", True,  "12:00"), ("2021-03-18", False, "12:00"),
    ("2021-05-06", True,  "12:00"), ("2021-06-24", False, "12:00"),
    ("2021-08-05", True,  "12:00"), ("2021-09-23", False, "12:00"),
    ("2021-11-04", True,  "12:00"), ("2021-12-16", False, "12:00"),
    # 2022
    ("2022-02-03", True,  "12:00"), ("2022-03-17", False, "12:00"),
    ("2022-05-05", True,  "12:00"), ("2022-06-16", False, "12:00"),
    ("2022-08-04", True,  "12:00"), ("2022-09-22", False, "12:00"),
    ("2022-11-03", True,  "12:00"), ("2022-12-15", False, "12:00"),
    # 2023
    ("2023-02-02", True,  "12:00"), ("2023-03-23", False, "12:00"),
    ("2023-05-11", True,  "12:00"), ("2023-06-22", False, "12:00"),
    ("2023-08-03", True,  "12:00"), ("2023-09-21", False, "12:00"),
    ("2023-11-02", True,  "12:00"), ("2023-12-14", False, "12:00"),
    # 2024
    ("2024-02-01", True,  "12:00"), ("2024-03-21", False, "12:00"),
    ("2024-05-09", True,  "12:00"), ("2024-06-20", False, "12:00"),
    ("2024-08-01", True,  "12:00"), ("2024-09-19", False, "12:00"),
    ("2024-11-07", True,  "12:00"), ("2024-12-19", False, "12:00"),
    # 2025
    ("2025-02-06", True,  "12:00"), ("2025-03-20", False, "12:00"),
    ("2025-05-08", True,  "12:00"), ("2025-06-19", False, "12:00"),
    ("2025-08-07", True,  "12:00"), ("2025-09-18", False, "12:00"),
    ("2025-11-06", True,  "12:00"), ("2025-12-18", False, "12:00"),
    # 2026
    ("2026-02-05", True,  "12:00"), ("2026-03-19", False, "12:00"),
    ("2026-04-30", True,  "12:00"), ("2026-06-18", False, "12:00"),
    ("2026-07-30", True,  "12:00"), ("2026-09-17", False, "12:00"),
    ("2026-11-05", True,  "12:00"), ("2026-12-17", False, "12:00"),
)

# BoJ MPM Day-2 scheduled decision dates (official boj.or.jp):
# Note: March 18-19, 2020 was cancelled and replaced by an unscheduled 1-day
# meeting starting 12:00 JST on 2020-03-16; omitted per scheduled-meeting rule.
BOJ_DECISION_DATES: tuple[str, ...] = (
    # 2018
    "2018-01-23", "2018-03-09", "2018-04-27", "2018-06-15",
    "2018-07-31", "2018-09-19", "2018-10-31", "2018-12-20",
    # 2019
    "2019-01-23", "2019-03-15", "2019-04-25", "2019-06-20",
    "2019-07-30", "2019-09-19", "2019-10-31", "2019-12-19",
    # 2020
    "2020-01-21", "2020-04-27", "2020-06-16", "2020-07-15",
    "2020-09-17", "2020-10-29", "2020-12-18",
    # 2021
    "2021-01-21", "2021-03-19", "2021-04-27", "2021-06-18",
    "2021-07-16", "2021-09-22", "2021-10-28", "2021-12-17",
    # 2022
    "2022-01-18", "2022-03-18", "2022-04-28", "2022-06-17",
    "2022-07-21", "2022-09-22", "2022-10-28", "2022-12-20",
    # 2023
    "2023-01-18", "2023-03-10", "2023-04-28", "2023-06-16",
    "2023-07-28", "2023-09-22", "2023-10-31", "2023-12-19",
    # 2024
    "2024-01-23", "2024-03-19", "2024-04-26", "2024-06-14",
    "2024-07-31", "2024-09-20", "2024-10-31", "2024-12-19",
    # 2025
    "2025-01-24", "2025-03-19", "2025-05-01", "2025-06-17",
    "2025-07-31", "2025-09-19", "2025-10-30", "2025-12-19",
    # 2026
    "2026-01-23", "2026-03-19", "2026-04-28", "2026-06-16",
    "2026-07-31", "2026-09-18", "2026-10-30", "2026-12-18",
)

# Published reference values from forecast.dcpuzi.com catalog_12_events.json
CATALOG_REF: dict[str, dict[str, float]] = {
    "fomc":    {"avg": 3.5, "nq": 2.6, "spx": 2.7, "gc": 5.2},
    "nfp":     {"avg": 2.3, "nq": 2.2, "spx": 2.3, "gc": 2.2},
    "cpi":     {"avg": 2.0, "nq": 2.3, "spx": 2.1, "gc": 1.8},
    "minutes": {"avg": 1.5, "nq": 1.3, "spx": 1.5, "gc": 1.7},
    "ppi":     {"avg": 1.3, "nq": 1.4, "spx": 1.3, "gc": 1.2},
    "pce":     {"avg": 1.3, "nq": 1.3, "spx": 1.3, "gc": 1.3},
    "gdp":     {"avg": 1.2, "nq": 1.3, "spx": 1.2, "gc": 1.3},
    "retail":  {"avg": 1.2, "nq": 1.3, "spx": 1.2, "gc": 1.3},
    "claims":  {"avg": 1.2, "nq": 1.1, "spx": 1.2, "gc": 1.2},
}

US_MAJOR_0830_KINDS = {"nfp", "cpi", "ppi", "pce", "gdp", "retail"}
US_ALL_MAJOR_KINDS = {"fomc", "nfp", "cpi", "minutes", "ppi", "pce", "gdp", "retail"}


# ---------------------------------------------------------------------------
# 2. Data discovery & OHLC loading
# ---------------------------------------------------------------------------

SKIP_DIRS = {
    ".git", "node_modules", ".venv", "venv", "__pycache__", ".cache",
    "site-packages", "dist-packages", ".npm", ".local", "macro-radar",
    "snap", "proc", "sys", "dev", "run", "tmp", "boot", "lib", "usr",
}

SYMBOL_PATTERNS: dict[str, re.Pattern[str]] = {
    "nq":  re.compile(r"(?:^|[^a-z0-9])(nas100|nas_100|nasdaq100|us100|us_100|ustec|us_tech100|ndx|nq)(?:[^a-z0-9]|$)", re.I),
    "spx": re.compile(r"(?:^|[^a-z0-9])(spx500|spx_500|sp500|sp_500|spx|us500|us_500|es)(?:[^a-z0-9]|$)", re.I),
    "gc":  re.compile(r"(?:^|[^a-z0-9])(xauusd|xau_usd|xau|gold|gc)(?:[^a-z0-9]|$)", re.I),
}

DATA_EXTS = {".parquet", ".pq", ".csv", ".gz", ".feather", ".db", ".sqlite", ".sqlite3"}
TF_15M_RE = re.compile(r"(?:^|[^a-z0-9])(15m|m15|15min)(?:[^a-z0-9]|$)", re.I)
TF_FINE_RE = re.compile(r"(?:^|[^a-z0-9])(1m|m1|1min|5m|m5|5min)(?:[^a-z0-9]|$)", re.I)
TF_COARSE_RE = re.compile(r"(?:^|[^a-z0-9])(30m|m30|1h|h1|60m|4h|h4|1d|d1|daily)(?:[^a-z0-9]|$)", re.I)


@dataclass
class SymbolBars:
    symbol: str
    source: str
    raw_interval_min: float
    inferred_tz: str
    start_utc: pd.Timestamp
    end_utc: pd.Timestamp
    valid_bars: int
    # Uniform 15-minute UTC grid DataFrame with columns: open, high, low, et_hhmm, et_weekday, et_date
    grid: pd.DataFrame


def _walk_limited(roots: list[Path], max_depth: int = 6) -> Iterable[Path]:
    seen: set[str] = set()
    for root in roots:
        if not root.exists() or not root.is_dir():
            continue
        root_str = str(root.resolve())
        if root_str in seen:
            continue
        seen.add(root_str)
        base_depth = len(root.resolve().parts)
        for dirpath, dirnames, filenames in os.walk(root_str, topdown=True, followlinks=False):
            cur = Path(dirpath)
            depth = len(cur.parts) - base_depth
            dirnames[:] = [
                d for d in dirnames
                if d not in SKIP_DIRS and not d.startswith(".git")
            ]
            if depth >= max_depth:
                dirnames[:] = []
            for fn in filenames:
                yield cur / fn


def _detect_symbol_from_text(text: str) -> str | None:
    hits = [sym for sym, pat in SYMBOL_PATTERNS.items() if pat.search(text)]
    if len(hits) == 1:
        return hits[0]
    return None


def _score_candidate(path: Path, size: int) -> int:
    text = f"{path.parent.name}/{path.name}".lower()
    score = 0
    if TF_15M_RE.search(text):
        score += 120
    elif TF_FINE_RE.search(text):
        score += 45
    elif TF_COARSE_RE.search(text):
        score -= 120
    if path.suffix.lower() in (".parquet", ".pq", ".feather"):
        score += 30
    elif path.name.lower().endswith((".csv", ".csv.gz")):
        score += 15
    if any(k in str(path).lower() for k in ("bar", "kline", "ohlc", "candle", "market", "quote", "price", "raw")):
        score += 20
    if any(k in str(path).lower() for k in ("forecast", "adc", "rangecast", "amp")):
        score += 15
    if size >= 1_000_000:
        score += 25
    elif size >= 100_000:
        score += 10
    elif size < 20_000:
        score -= 40
    return score


def _read_table(path: Path) -> pd.DataFrame | None:
    low = path.name.lower()
    try:
        if low.endswith((".parquet", ".pq")):
            return pd.read_parquet(path)
        if low.endswith(".feather"):
            return pd.read_feather(path)
        if low.endswith(".csv") or low.endswith(".csv.gz"):
            return pd.read_csv(path, low_memory=False)
    except Exception:
        return None
    return None


def _normalize_ohlc_df(df: pd.DataFrame, symbol: str, source: str) -> SymbolBars | None:
    if df is None or df.empty:
        return None
    work = df.copy()

    # Promote DatetimeIndex if present
    ts_series: pd.Series | None = None
    if isinstance(work.index, pd.DatetimeIndex):
        ts_series = pd.Series(work.index, index=work.index)
    else:
        col_map = {str(c).strip().lower(): c for c in work.columns}
        ts_candidates = (
            "ts", "timestamp", "time", "datetime", "date_time", "dt",
            "open_time", "bar_time", "utc", "time_utc", "bar_ts", "date",
        )
        for cand in ts_candidates:
            if cand in col_map:
                ts_series = work[col_map[cand]]
                break
        if ts_series is None:
            for c in work.columns:
                if pd.api.types.is_datetime64_any_dtype(work[c]):
                    ts_series = work[c]
                    break
        if ts_series is None:
            # Handle split date + time columns
            if "date" in col_map and "time" in col_map:
                ts_series = work[col_map["date"]].astype(str) + " " + work[col_map["time"]].astype(str)

    if ts_series is None:
        return None

    col_map = {str(c).strip().lower(): c for c in work.columns}

    def _pick_col(names: tuple[str, ...]) -> pd.Series | None:
        for n in names:
            if n in col_map:
                s = pd.to_numeric(work[col_map[n]], errors="coerce")
                if s.notna().sum() > 100:
                    return s
        return None

    high = _pick_col(("high", "h", "ask_high", "bid_high", "mid_high"))
    low = _pick_col(("low", "l", "ask_low", "bid_low", "mid_low"))
    open_ = _pick_col(("open", "o", "ask_open", "bid_open", "mid_open"))
    if high is None or low is None:
        return None
    if open_ is None:
        open_ = (high + low) / 2.0

    # Parse timestamps
    inferred_tz = "aware->UTC"
    if pd.api.types.is_numeric_dtype(ts_series):
        med = float(pd.to_numeric(ts_series, errors="coerce").dropna().median())
        if med > 1e17:
            ts = pd.to_datetime(ts_series, unit="ns", utc=True, errors="coerce")
            inferred_tz = "epoch_ns->UTC"
        elif med > 1e14:
            ts = pd.to_datetime(ts_series, unit="us", utc=True, errors="coerce")
            inferred_tz = "epoch_us->UTC"
        elif med > 1e11:
            ts = pd.to_datetime(ts_series, unit="ms", utc=True, errors="coerce")
            inferred_tz = "epoch_ms->UTC"
        elif med > 1e8:
            ts = pd.to_datetime(ts_series, unit="s", utc=True, errors="coerce")
            inferred_tz = "epoch_s->UTC"
        else:
            return None
    else:
        non_null = ts_series.dropna()
        sample_str = str(non_null.iloc[0]).strip() if len(non_null) else ""
        has_tz_hint = bool(re.search(r"(Z|[+-]\d{2}:?\d{2})$", sample_str))
        ts = pd.to_datetime(ts_series, errors="coerce", utc=has_tz_hint)
        if not pd.api.types.is_datetime64_any_dtype(ts) or ts.isna().mean() > 0.2:
            ts = pd.to_datetime(ts_series, errors="coerce", utc=True)

    valid = ts.notna() & high.notna() & low.notna() & open_.notna() & (high >= low) & (open_ > 0)
    if int(valid.sum()) < 500:
        return None

    ts = ts[valid]
    ohlc = pd.DataFrame(
        {"open": open_[valid].to_numpy(dtype=float),
         "high": high[valid].to_numpy(dtype=float),
         "low": low[valid].to_numpy(dtype=float)},
        index=pd.DatetimeIndex(ts),
    ).sort_index()
    ohlc = ohlc[~ohlc.index.duplicated(keep="last")]

    if ohlc.index.tz is None:
        # Infer whether naive timestamps are UTC or America/New_York from Friday close hour
        fri = ohlc.index[ohlc.index.weekday == 4]
        if len(fri) > 20:
            fri_max_hr = pd.Series(fri.hour, index=fri.normalize()).groupby(level=0).max().median()
        else:
            fri_max_hr = 21
        if 15 <= fri_max_hr <= 18:
            ohlc.index = ohlc.index.tz_localize(ET, ambiguous="NaT", nonexistent="shift_forward")
            ohlc = ohlc[ohlc.index.notna()]
            ohlc.index = ohlc.index.tz_convert(UTC)
            inferred_tz = f"naive->ET(fri_max_h={fri_max_hr:.0f})->UTC"
        else:
            ohlc.index = ohlc.index.tz_localize(UTC)
            inferred_tz = f"naive->UTC(fri_max_h={fri_max_hr:.0f})"
    else:
        ohlc.index = ohlc.index.tz_convert(UTC)

    # Filter to 2018-01-01 .. 2026-12-31 matching catalog_12_events.json
    ohlc = ohlc.loc[(ohlc.index >= pd.Timestamp("2018-01-01", tz="UTC")) &
                    (ohlc.index <= pd.Timestamp("2026-12-31 23:59:59", tz="UTC"))]
    if len(ohlc) < 500:
        return None

    deltas = pd.Series(ohlc.index).diff().dropna().dt.total_seconds() / 60.0
    deltas = deltas[deltas > 0]
    raw_interval = float(deltas.median()) if len(deltas) else 15.0
    if raw_interval > 16.0:
        return None

    # Resample onto a uniform 15-minute UTC grid (NaNs preserved for market closures)
    grid = ohlc.resample("15min", label="left", closed="left").agg(
        {"open": "first", "high": "max", "low": "min"}
    )
    full_idx = pd.date_range(grid.index.min(), grid.index.max(), freq="15min", tz="UTC")
    grid = grid.reindex(full_idx)

    et_idx = grid.index.tz_convert(ET)
    grid["et_hhmm"] = et_idx.strftime("%H:%M")
    grid["et_weekday"] = et_idx.weekday
    grid["et_date"] = et_idx.strftime("%Y-%m-%d")

    valid_bars = int(grid["high"].notna().sum())
    if valid_bars < 500:
        return None

    return SymbolBars(
        symbol=symbol,
        source=source,
        raw_interval_min=raw_interval,
        inferred_tz=inferred_tz,
        start_utc=ohlc.index.min(),
        end_utc=ohlc.index.max(),
        valid_bars=valid_bars,
        grid=grid,
    )


def _try_load_combined_sqlite(path: Path, missing_syms: set[str]) -> dict[str, SymbolBars]:
    found: dict[str, SymbolBars] = {}
    try:
        conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        tables = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()]
        for tbl in tables:
            cols = [r[1] for r in conn.execute(f"PRAGMA table_info('{tbl}')").fetchall()]
            lower_cols = {c.lower(): c for c in cols}
            if not ({"high", "low"} <= set(lower_cols) or {"h", "l"} <= set(lower_cols)):
                continue
            sym_col = next((lower_cols[k] for k in ("symbol", "instrument", "ticker", "asset") if k in lower_cols), None)
            if sym_col:
                syms = [r[0] for r in conn.execute(f"SELECT DISTINCT \"{sym_col}\" FROM \"{tbl}\"").fetchall()]
                for raw_sym in syms:
                    mapped = _detect_symbol_from_text(str(raw_sym))
                    if mapped in missing_syms and mapped not in found:
                        df = pd.read_sql_query(f"SELECT * FROM \"{tbl}\" WHERE \"{sym_col}\" = ?", conn, params=(raw_sym,))
                        sb = _normalize_ohlc_df(df, mapped, f"{path}::{tbl}[{raw_sym}]")
                        if sb is not None:
                            found[mapped] = sb
            else:
                mapped = _detect_symbol_from_text(f"{path.name}/{tbl}")
                if mapped in missing_syms and mapped not in found:
                    df = pd.read_sql_query(f"SELECT * FROM \"{tbl}\"", conn)
                    sb = _normalize_ohlc_df(df, mapped, f"{path}::{tbl}")
                    if sb is not None:
                        found[mapped] = sb
        conn.close()
    except Exception:
        pass
    return found


def discover_kline_bars(roots: list[Path]) -> tuple[dict[str, SymbolBars], list[Path]]:
    """Discover 15m K-lines for nq, spx, gc and also locate us_macro*.csv files."""
    per_sym_candidates: dict[str, list[tuple[int, Path]]] = {"nq": [], "spx": [], "gc": []}
    dir_groups: dict[tuple[str, Path], list[Path]] = {}
    combined_candidates: list[tuple[int, Path]] = []
    event_csvs: list[Path] = []

    for path in _walk_limited(roots, max_depth=6):
        name_low = path.name.lower()
        if name_low in ("us_macro.csv", "us_macro_extra.csv", "events_future.csv"):
            event_csvs.append(path)
            continue
        if path.suffix.lower() not in DATA_EXTS and not name_low.endswith(".csv.gz"):
            continue
        try:
            size = path.stat().st_size
        except OSError:
            continue
        if size < 10_000:
            continue

        sym_from_name = _detect_symbol_from_text(path.stem)
        sym_from_parent = _detect_symbol_from_text(path.parent.name)
        sym = sym_from_name or sym_from_parent

        if sym is not None:
            if sym_from_name is None and sym_from_parent is not None and re.search(r"20\d{2}", path.stem):
                dir_groups.setdefault((sym, path.parent), []).append(path)
            else:
                per_sym_candidates[sym].append((_score_candidate(path, size), path))
        elif size >= 200_000 and any(k in str(path).lower() for k in ("bar", "kline", "ohlc", "candle", "15m", "m15", "price", "market", "quote")):
            combined_candidates.append((_score_candidate(path, size), path))

    bars: dict[str, SymbolBars] = {}

    # 1. Single-file per-symbol candidates: inspect top 6 by score and pick longest valid 2018-2026 span
    for sym in ("nq", "spx", "gc"):
        best_sb: SymbolBars | None = None
        best_key: tuple[int, int] = (-1, -1)
        for cand_score, path in sorted(per_sym_candidates[sym], key=lambda x: x[0], reverse=True)[:6]:
            sb: SymbolBars | None = None
            if path.suffix.lower() in (".db", ".sqlite", ".sqlite3"):
                got = _try_load_combined_sqlite(path, {sym})
                sb = got.get(sym)
            else:
                df = _read_table(path)
                sb = _normalize_ohlc_df(df, sym, str(path))
            if sb is None:
                continue
            span_days = int((sb.end_utc - sb.start_utc).days)
            key = (span_days, cand_score)
            if key > best_key:
                best_key = key
                best_sb = sb
        if best_sb is not None:
            bars[sym] = best_sb

    # 2. Partitioned multi-file directories (e.g. NAS100/2018.parquet .. 2026.parquet)
    for (sym, parent), files in dir_groups.items():
        dfs = [d for d in (_read_table(f) for f in sorted(files)) if d is not None and not d.empty]
        if dfs:
            merged = pd.concat(dfs, ignore_index=True)
            sb = _normalize_ohlc_df(merged, sym, f"{parent}/* ({len(files)} files)")
            if sb is not None:
                cur = bars.get(sym)
                if cur is None or (sb.end_utc - sb.start_utc).days > (cur.end_utc - cur.start_utc).days:
                    bars[sym] = sb

    # 3. Combined multi-symbol parquet/csv/sqlite files
    missing = {"nq", "spx", "gc"} - set(bars)
    if missing:
        for _, path in sorted(combined_candidates, key=lambda x: x[0], reverse=True):
            if not missing:
                break
            if path.suffix.lower() in (".db", ".sqlite", ".sqlite3"):
                got = _try_load_combined_sqlite(path, missing)
                bars.update(got)
                missing -= set(got)
                continue
            df = _read_table(path)
            if df is None or df.empty:
                continue
            col_map = {str(c).strip().lower(): c for c in df.columns}
            sym_col = next((col_map[k] for k in ("symbol", "instrument", "ticker", "asset") if k in col_map), None)
            if sym_col is None:
                continue
            for raw_sym, grp in df.groupby(sym_col):
                mapped = _detect_symbol_from_text(str(raw_sym))
                if mapped in missing:
                    sb = _normalize_ohlc_df(grp, mapped, f"{path}[{raw_sym}]")
                    if sb is not None:
                        bars[mapped] = sb
                        missing.discard(mapped)

    return bars, sorted(set(event_csvs))


def load_us_events(event_csvs: list[Path]) -> pd.DataFrame:
    frames: list[pd.DataFrame] = []
    for p in event_csvs:
        try:
            df = pd.read_csv(p)
            if {"event", "date", "time_et"} <= set(df.columns):
                frames.append(df[["event", "date", "time_et"]].copy())
        except Exception:
            continue
    if not frames:
        return pd.DataFrame(columns=["event", "date", "time_et", "at_utc"])
    ev = pd.concat(frames, ignore_index=True).drop_duplicates(["event", "date"])
    ev["date"] = ev["date"].astype(str).str.slice(0, 10)
    ev["time_et"] = ev["time_et"].astype(str).str.slice(0, 5)
    local = pd.to_datetime(ev["date"] + " " + ev["time_et"], errors="coerce")
    ev = ev[local.notna()].copy()
    ev["at_utc"] = local[local.notna()].dt.tz_localize(ET).dt.tz_convert(UTC)
    return ev.sort_values("at_utc", ignore_index=True)


# ---------------------------------------------------------------------------
# 3. Vectorized forward-window range & multiplier statistics
# ---------------------------------------------------------------------------

def forward_window_ranges(
    grid: pd.DataFrame,
    window_minutes: int,
    metric: str = "abs",
    bar_shift_min: int = 0,
) -> pd.Series:
    """
    Compute range over [t + shift, t + shift + window_minutes) for every 15m slot t.
    metric='abs' -> max(high) - min(low)
    metric='rel' -> (max(high) - min(low)) / first_open
    """
    k = window_minutes // 15
    assert k >= 1 and window_minutes % 15 == 0
    min_bars = k if k <= 2 else max(3, int(np.ceil(k * 0.75)))

    high = grid["high"]
    low = grid["low"]
    open_ = grid["open"]

    if bar_shift_min:
        shift_steps = -(bar_shift_min // 15)
        high = high.shift(shift_steps)
        low = low.shift(shift_steps)
        open_ = open_.shift(shift_steps)

    w_high = high.iloc[::-1].rolling(k, min_periods=min_bars).max().iloc[::-1]
    w_low = low.iloc[::-1].rolling(k, min_periods=min_bars).min().iloc[::-1]
    rng = w_high - w_low
    if metric == "rel":
        denom = open_.fillna((w_high + w_low) / 2.0)
        rng = rng / denom
    return rng


def compute_peak_1h_in_window(
    grid: pd.DataFrame,
    start_hhmm_tz: str,
    tz: ZoneInfo,
    span_minutes: int = 150,
    metric: str = "abs",
    bar_shift_min: int = 0,
) -> pd.DataFrame:
    """
    For every calendar date in `tz`, compute the maximum 1-hour (60m) range
    among all 15-minute-stepped 1h subwindows inside [start, start + span_minutes].
    Vectorized groupby implementation (runs in milliseconds over 8+ years).
    """
    r60 = forward_window_ranges(grid, 60, metric=metric, bar_shift_min=bar_shift_min)
    steps = (span_minutes - 60) // 15 + 1
    sh, sm = map(int, start_hhmm_tz.split(":"))
    lo_min = sh * 60 + sm
    hi_min = lo_min + (span_minutes - 60)

    local_idx = grid.index.tz_convert(tz)
    local_min = local_idx.hour * 60 + local_idx.minute
    in_win = (local_idx.weekday < 5) & (local_min >= lo_min) & (local_min <= hi_min)
    if not bool(in_win.any()):
        return pd.DataFrame()

    sub = pd.DataFrame({
        "local_date": local_idx[in_win].strftime("%Y-%m-%d"),
        "r60": r60.iloc[in_win].to_numpy(dtype=float),
        "et_hhmm": grid["et_hhmm"].iloc[in_win].to_numpy(),
        "et_date": grid["et_date"].iloc[in_win].to_numpy(),
    })
    agg = sub.groupby("local_date", sort=True).agg(
        peak_1h=("r60", "max"),
        valid_slots=("r60", "count"),
        et_hhmm=("et_hhmm", "first"),
        et_date=("et_date", "first"),
    )
    min_slots = max(3, steps // 2)
    return agg.loc[agg["valid_slots"] >= min_slots, ["peak_1h", "et_hhmm", "et_date"]]


@dataclass
class StatSummary:
    n: int
    median: float
    p25: float
    p75: float
    p90: float
    max_val: float
    top_days: list[tuple[str, float]]


def measure_event_ratios(
    sb: SymbolBars,
    event_timestamps_utc: list[tuple[str, pd.Timestamp]],
    window_minutes: int,
    exclude_baseline_et_dates: set[str],
    baseline_weekday_only: int | None = None,
    metric: str = "abs",
    bar_shift_min: int = 0,
    date_min: str | None = None,
    date_max: str | None = None,
) -> StatSummary | None:
    """
    Measure event-day range divided by normal non-event median range at the EXACT
    same America/New_York clock time (hh:mm).
    """
    grid = sb.grid
    rng = forward_window_ranges(grid, window_minutes, metric=metric, bar_shift_min=bar_shift_min)

    valid_mask = rng.notna() & (grid["et_weekday"] < 5)
    if date_min:
        valid_mask &= (grid["et_date"] >= date_min)
    if date_max:
        valid_mask &= (grid["et_date"] <= date_max)

    base_mask = valid_mask & (~grid["et_date"].isin(exclude_baseline_et_dates))
    if baseline_weekday_only is not None:
        base_mask &= (grid["et_weekday"] == baseline_weekday_only)

    baseline_by_hhmm = rng[base_mask].groupby(grid.loc[base_mask, "et_hhmm"]).median().to_dict()

    ratios: list[tuple[str, float]] = []
    for label_date, ts_utc in event_timestamps_utc:
        if date_min and label_date < date_min:
            continue
        if date_max and label_date > date_max:
            continue
        ts_slot = ts_utc.floor("15min")
        if ts_slot not in rng.index:
            continue
        val = rng.loc[ts_slot]
        if pd.isna(val):
            continue
        et_hhmm = ts_slot.tz_convert(ET).strftime("%H:%M")
        base = baseline_by_hhmm.get(et_hhmm)
        if base is None or pd.isna(base) or base <= 0:
            continue
        ratios.append((label_date, float(val / base)))

    if not ratios:
        return None
    arr = np.array([r for _, r in ratios], dtype=float)
    top = sorted(ratios, key=lambda x: x[1], reverse=True)[:5]
    return StatSummary(
        n=len(ratios),
        median=float(np.median(arr)),
        p25=float(np.percentile(arr, 25)),
        p75=float(np.percentile(arr, 75)),
        p90=float(np.percentile(arr, 90)),
        max_val=float(np.max(arr)),
        top_days=top,
    )


def measure_boj_peak_1h(
    sb: SymbolBars,
    boj_dates: list[str],
    exclude_baseline_et_dates: set[str],
    metric: str = "abs",
    bar_shift_min: int = 0,
    date_min: str | None = None,
    date_max: str | None = None,
) -> StatSummary | None:
    df = compute_peak_1h_in_window(
        sb.grid, start_hhmm_tz="11:00", tz=TOKYO, span_minutes=150,
        metric=metric, bar_shift_min=bar_shift_min,
    )
    if df.empty:
        return None
    if date_min:
        df = df.loc[df.index >= date_min]
    if date_max:
        df = df.loc[df.index <= date_max]

    boj_set = set(boj_dates)
    base = df.loc[(~df.index.isin(boj_set)) & (~df["et_date"].isin(exclude_baseline_et_dates))]
    baseline_by_hhmm = base.groupby("et_hhmm")["peak_1h"].median().to_dict()

    ratios: list[tuple[str, float]] = []
    for d in boj_dates:
        if d not in df.index:
            continue
        row = df.loc[d]
        b = baseline_by_hhmm.get(row["et_hhmm"])
        if b is None or b <= 0:
            continue
        ratios.append((d, float(row["peak_1h"] / b)))

    if not ratios:
        return None
    arr = np.array([r for _, r in ratios], dtype=float)
    top = sorted(ratios, key=lambda x: x[1], reverse=True)[:5]
    return StatSummary(
        n=len(ratios),
        median=float(np.median(arr)),
        p25=float(np.percentile(arr, 25)),
        p75=float(np.percentile(arr, 75)),
        p90=float(np.percentile(arr, 90)),
        max_val=float(np.max(arr)),
        top_days=top,
    )


# ---------------------------------------------------------------------------
# 4. Event timestamp builders & reporting helpers
# ---------------------------------------------------------------------------

def _tz_ts(day_iso: str, hhmm: str, tz: ZoneInfo) -> pd.Timestamp:
    h, m = map(int, hhmm.split(":"))
    dt = datetime.fromisoformat(day_iso).replace(hour=h, minute=m, tzinfo=tz)
    return pd.Timestamp(dt).tz_convert(UTC)


def build_ecb_events() -> tuple[list[tuple[str, pd.Timestamp]], list[tuple[str, pd.Timestamp]]]:
    decisions: list[tuple[str, pd.Timestamp]] = []
    press_confs: list[tuple[str, pd.Timestamp]] = []
    for d in ECB_DECISION_DATES:
        if d < "2022-07-21":
            decisions.append((d, _tz_ts(d, "13:45", BERLIN)))
            press_confs.append((d, _tz_ts(d, "14:30", BERLIN)))
        else:
            decisions.append((d, _tz_ts(d, "14:15", BERLIN)))
            press_confs.append((d, _tz_ts(d, "14:45", BERLIN)))
    return decisions, press_confs


def build_boe_events() -> list[tuple[str, pd.Timestamp, bool]]:
    return [(d, _tz_ts(d, hhmm, LONDON), is_mpr) for d, is_mpr, hhmm in BOE_DECISIONS]


def build_boj_events(hhmm_jst: str) -> list[tuple[str, pd.Timestamp]]:
    return [(d, _tz_ts(d, hhmm_jst, TOKYO)) for d in BOJ_DECISION_DATES]


def star_from_avg(avg: float) -> str:
    if avg >= 2.0:
        return "5★ (avg >= 2.0x)"
    if avg >= 1.5:
        return "4★ (1.5x <= avg < 2.0x)"
    if avg >= 1.2:
        return "3★ (1.2x <= avg < 1.5x)"
    return "<=2★ (avg < 1.2x, 移出3★+)"


def summarize_triad(stats: dict[str, StatSummary | None]) -> dict | None:
    present = {k: v for k, v in stats.items() if v is not None}
    if not present:
        return None
    meds = [v.median for v in present.values()]
    p90s = [v.p90 for v in present.values()]
    ns = [v.n for v in present.values()]
    avg_med = float(np.mean(meds))
    avg_p90 = float(np.mean(p90s))
    return {
        "n_min": min(ns),
        "n_max": max(ns),
        "avg": round(avg_med, 2),
        "p90_avg": round(avg_p90, 2),
        "per_sym": {
            k: {
                "n": v.n,
                "med": round(v.median, 2),
                "iqr": [round(v.p25, 2), round(v.p75, 2)],
                "p90": round(v.p90, 2),
                "max": round(v.max_val, 2),
                "top3": [(d, round(val, 2)) for d, val in v.top_days[:3]],
            }
            for k, v in present.items()
        },
    }


def fmt_row(label: str, tri: dict | None) -> str:
    if tri is None:
        return f"  {label:<44} | NO DATA"
    p = tri["per_sym"]
    nq = f"{p['nq']['med']:.2f}x" if "nq" in p else "  n/a"
    spx = f"{p['spx']['med']:.2f}x" if "spx" in p else "  n/a"
    gc = f"{p['gc']['med']:.2f}x" if "gc" in p else "  n/a"
    n_txt = f"{tri['n_min']}" if tri["n_min"] == tri["n_max"] else f"{tri['n_min']}-{tri['n_max']}"
    return (
        f"  {label:<44} | n={n_txt:>3} | "
        f"NQ {nq:>6} | ES {spx:>6} | GC {gc:>6} | "
        f"AVG {tri['avg']:.2f}x | p90 {tri['p90_avg']:.2f}x"
    )


# ---------------------------------------------------------------------------
# 5. Main runner
# ---------------------------------------------------------------------------

def main() -> int:
    parser = argparse.ArgumentParser(description="Measure ECB/BoE/BoJ empirical 1h volatility multipliers on NQ/ES/GC.")
    parser.add_argument("--data-dir", action="append", default=[], help="Directory to search for K-line files (repeatable).")
    parser.add_argument("--events-dir", action="append", default=[], help="Directory containing us_macro*.csv (repeatable).")
    parser.add_argument("--json-out", type=str, default="", help="Optional path to write full JSON output.")
    args = parser.parse_args()

    if args.data_dir:
        roots = [Path(p) for p in args.data_dir]
    else:
        roots = [Path(p) for p in ("/root", "/opt", "/srv", "/var", "/home") if Path(p).exists()]
    if args.events_dir:
        roots.extend(Path(p) for p in args.events_dir)

    print("=" * 98)
    print("MACRO RADAR EMPIRICAL CENTRAL BANK VOLATILITY STUDY (ECB / BoE / BoJ vs NQ / ES / GC)")
    print("=" * 98)
    print(f"Python: {sys.executable} | Search roots: {[str(r) for r in roots]}")

    bars, event_csvs = discover_kline_bars(roots)
    print("\n[1] DATA INVENTORY")
    if not bars:
        print("  ERROR: Could not find NAS100/SPX500/XAUUSD 15m K-line files automatically.")
        print("  Pass your K-line directory explicitly, e.g.:")
        print("    python3 scripts/measure_cb_multipliers.py --data-dir /path/to/data")
        return 2

    for sym in ("nq", "spx", "gc"):
        if sym in bars:
            sb = bars[sym]
            print(
                f"  {sym.upper():<3}: {sb.source}\n"
                f"       span={sb.start_utc:%Y-%m-%d}..{sb.end_utc:%Y-%m-%d} | "
                f"raw_tf={sb.raw_interval_min:.0f}m | tz={sb.inferred_tz} | 15m_bars={sb.valid_bars:,}"
            )
        else:
            print(f"  {sym.upper():<3}: NOT FOUND")

    us_ev = load_us_events(event_csvs)
    print(f"  US event CSVs ({len(event_csvs)}): {[str(p) for p in event_csvs]}")
    vc = {str(k): int(v) for k, v in us_ev["event"].value_counts().head(10).items()} if not us_ev.empty else {}
    print(f"  Loaded US macro rows: {len(us_ev)} ({vc})")

    # Build exclusion sets for clean baselines
    us_major_dates = set(us_ev.loc[us_ev["event"].isin(US_ALL_MAJOR_KINDS), "date"]) if not us_ev.empty else set()
    us_0830_major_dates = set(us_ev.loc[us_ev["event"].isin(US_MAJOR_0830_KINDS), "date"]) if not us_ev.empty else set()
    ecb_all, ecb_pc = build_ecb_events()
    boe_all = build_boe_events()
    boj_dates = list(BOJ_DECISION_DATES)

    all_cb_dates = set(ECB_DECISION_DATES) | {d for d, _, _ in BOE_DECISIONS} | set(BOJ_DECISION_DATES)
    base_exclude_all = us_major_dates | all_cb_dates

    # -----------------------------------------------------------------------
    # [2] US Baseline Calibration Check (auto-select best matching convention)
    # -----------------------------------------------------------------------
    print("\n[2] US BASELINE CALIBRATION CHECK (verifying formula parity with catalog_12_events.json)")
    chosen_metric = "abs"
    chosen_shift = 0
    calibration_results: dict[str, dict] = {}

    if not us_ev.empty:
        best_err = float("inf")
        variants = [("abs", 0), ("rel", 0), ("abs", 15), ("rel", 15)]
        variant_scores: list[tuple[float, str, int]] = []
        for metric, shift in variants:
            errs = []
            for kind in ("fomc", "nfp", "cpi", "ppi"):
                sub = us_ev.loc[us_ev["event"] == kind]
                if sub.empty:
                    continue
                ev_list = list(zip(sub["date"], sub["at_utc"]))
                for sym, sb in bars.items():
                    st = measure_event_ratios(
                        sb, ev_list, 60, exclude_baseline_et_dates=base_exclude_all,
                        metric=metric, bar_shift_min=shift,
                    )
                    if st is not None:
                        errs.append(abs(st.median - CATALOG_REF[kind][sym]))
            mae = float(np.mean(errs)) if errs else float("inf")
            variant_scores.append((mae, metric, shift))
            if mae < best_err:
                best_err = mae
                chosen_metric, chosen_shift = metric, shift

        print("  Convention fit MAE vs catalog_12_events.json (FOMC/NFP/CPI/PPI):")
        for mae, metric, shift in sorted(variant_scores):
            mark = " <-- SELECTED" if (metric == chosen_metric and shift == chosen_shift) else ""
            print(f"    metric={metric:<3} bar_shift=+{shift:02d}m : MAE = {mae:.3f}x{mark}")

        print(f"\n  Detailed US Calibration ({chosen_metric}, shift=+{chosen_shift}m) vs Catalog Reference:")
        for kind in ("fomc", "nfp", "cpi", "minutes", "ppi", "pce", "gdp", "retail", "claims"):
            sub = us_ev.loc[us_ev["event"] == kind]
            if sub.empty:
                continue
            ev_list = list(zip(sub["date"], sub["at_utc"]))
            stats = {
                sym: measure_event_ratios(
                    sb, ev_list, 60, exclude_baseline_et_dates=base_exclude_all,
                    metric=chosen_metric, bar_shift_min=chosen_shift,
                )
                for sym, sb in bars.items()
            }
            tri = summarize_triad(stats)
            calibration_results[kind] = tri or {}
            ref = CATALOG_REF[kind]
            print(fmt_row(f"US {kind.upper()} [ref avg {ref['avg']:.1f}x: {ref['nq']}/{ref['spx']}/{ref['gc']}]", tri))
    else:
        print("  Skipped (us_macro.csv not found; using default metric=abs, bar_shift=+0m).")

    def run_slice(
        ev_list: list[tuple[str, pd.Timestamp]],
        win_min: int,
        baseline_wd: int | None = None,
        metric_override: str | None = None,
        date_min: str | None = None,
        date_max: str | None = None,
    ) -> dict | None:
        m = metric_override or chosen_metric
        stats = {
            sym: measure_event_ratios(
                sb, ev_list, win_min,
                exclude_baseline_et_dates=base_exclude_all,
                baseline_weekday_only=baseline_wd,
                metric=m,
                bar_shift_min=chosen_shift,
                date_min=date_min,
                date_max=date_max,
            )
            for sym, sb in bars.items()
        }
        return summarize_triad(stats)

    alt_metric = "rel" if chosen_metric == "abs" else "abs"
    results: dict[str, dict | None] = {}

    # -----------------------------------------------------------------------
    # [3] ECB (欧洲央行)
    # -----------------------------------------------------------------------
    print(f"\n[3] ECB (欧洲央行利率决议 & 发布会) [primary metric={chosen_metric}, shift=+{chosen_shift}m]")
    ecb_clean = [(d, ts) for d, ts in ecb_all if d not in us_0830_major_dates]
    ecb_post22 = [(d, ts) for d, ts in ecb_all if d >= "2022-07-21"]
    ecb_post22_clean = [(d, ts) for d, ts in ecb_post22 if d not in us_0830_major_dates]
    ecb_pc_clean = [(d, ts) for d, ts in ecb_pc if d not in us_0830_major_dates]

    results["ecb_60m_all_vs_allwd"] = run_slice(ecb_all, 60, baseline_wd=None)
    results["ecb_60m_clean_vs_thu"] = run_slice(ecb_clean, 60, baseline_wd=3)
    results["ecb_60m_clean_vs_thu_alt"] = run_slice(ecb_clean, 60, baseline_wd=3, metric_override=alt_metric)
    results["ecb_15m_pure_post22_vs_thu"] = run_slice(ecb_post22_clean, 15, baseline_wd=3)
    results["ecb_60m_post22_clean_vs_thu"] = run_slice(ecb_post22_clean, 60, baseline_wd=3)
    results["ecb_pc_60m_clean_vs_thu"] = run_slice(ecb_pc_clean, 60, baseline_wd=3)

    print(fmt_row("ECB 决议 [0,+60m] 全样本 vs 全工作日", results["ecb_60m_all_vs_allwd"]))
    print(fmt_row("ECB 决议 [0,+60m] 剔美8:30重大 vs 周四基准", results["ecb_60m_clean_vs_thu"]))
    print(fmt_row(f"ECB 决议 [0,+60m] 稳健性({alt_metric}) vs 周四", results["ecb_60m_clean_vs_thu_alt"]))
    print(fmt_row("ECB 决议 [0,+15m] 22.07后纯盘前(08:15-08:30)", results["ecb_15m_pure_post22_vs_thu"]))
    print(fmt_row("ECB 决议 [0,+60m] 22.07-26现行时刻(周四基准)", results["ecb_60m_post22_clean_vs_thu"]))
    print(fmt_row("ECB 发布会 [0,+60m] 剔美8:30重大(周四基准)", results["ecb_pc_60m_clean_vs_thu"]))

    # -----------------------------------------------------------------------
    # [4] BoE (英国央行)
    # Exclude pre-2022-07-21 same-day ECB overlaps (ECB 07:45 ET fell inside BoE 07:00-08:00 ET)
    # -----------------------------------------------------------------------
    ecb_pre22_dates = {d for d in ECB_DECISION_DATES if d < "2022-07-21"}
    print(f"\n[4] BoE (英国央行利率决议) [primary metric={chosen_metric}, shift=+{chosen_shift}m]")
    boe_pairs = [(d, ts) for d, ts, _ in boe_all]
    boe_0700_clean = [
        (d, ts) for d, ts, _ in boe_all
        if ts.tz_convert(ET).strftime("%H:%M") == "07:00" and d not in ecb_pre22_dates
    ]
    boe_mpr = [
        (d, ts) for d, ts, mpr in boe_all
        if mpr and ts.tz_convert(ET).strftime("%H:%M") == "07:00" and d not in ecb_pre22_dates
    ]
    boe_non_mpr = [
        (d, ts) for d, ts, mpr in boe_all
        if (not mpr) and ts.tz_convert(ET).strftime("%H:%M") == "07:00" and d not in ecb_pre22_dates
    ]

    results["boe_60m_all_vs_allwd"] = run_slice(boe_pairs, 60, baseline_wd=None)
    results["boe_60m_clean0700_vs_thu"] = run_slice(boe_0700_clean, 60, baseline_wd=3)
    results["boe_60m_clean0700_vs_thu_alt"] = run_slice(boe_0700_clean, 60, baseline_wd=3, metric_override=alt_metric)
    results["boe_60m_mpr_super_thu"] = run_slice(boe_mpr, 60, baseline_wd=3)
    results["boe_60m_non_mpr_thu"] = run_slice(boe_non_mpr, 60, baseline_wd=3)
    results["boe_60m_2022_2026_vs_thu"] = run_slice(boe_0700_clean, 60, baseline_wd=3, date_min="2022-01-01")

    print(fmt_row("BoE 决议 [0,+60m] 全样本 vs 全工作日", results["boe_60m_all_vs_allwd"]))
    print(fmt_row("BoE 决议 [0,+60m] 纯07:00ET(无美8:30) vs 周四", results["boe_60m_clean0700_vs_thu"]))
    print(fmt_row(f"BoE 决议 [0,+60m] 稳健性({alt_metric}) vs 周四", results["boe_60m_clean0700_vs_thu_alt"]))
    print(fmt_row("BoE 超级周四(含季度报告) [0,+60m] vs 周四", results["boe_60m_mpr_super_thu"]))
    print(fmt_row("BoE 非报告月 [0,+60m] vs 周四", results["boe_60m_non_mpr_thu"]))
    print(fmt_row("BoE 近周期 2022-2026 [0,+60m] vs 周四", results["boe_60m_2022_2026_vs_thu"]))

    # -----------------------------------------------------------------------
    # [5] BoJ (日本央行)
    # -----------------------------------------------------------------------
    print(f"\n[5] BoJ (日本央行利率决议 & 行长发布会) [primary metric={chosen_metric}, shift=+{chosen_shift}m]")
    boj_1130 = build_boj_events("11:30")
    boj_1100 = build_boj_events("11:00")
    boj_pc = build_boj_events("15:30")

    results["boj_90m_1130_1300_jst"] = run_slice(boj_1130, 90, baseline_wd=None)
    results["boj_150m_1100_1330_jst"] = run_slice(boj_1100, 150, baseline_wd=None)
    results["boj_peak1h_all"] = summarize_triad({
        sym: measure_boj_peak_1h(sb, boj_dates, base_exclude_all, metric=chosen_metric, bar_shift_min=chosen_shift)
        for sym, sb in bars.items()
    })
    results["boj_peak1h_alt"] = summarize_triad({
        sym: measure_boj_peak_1h(sb, boj_dates, base_exclude_all, metric=alt_metric, bar_shift_min=chosen_shift)
        for sym, sb in bars.items()
    })
    results["boj_peak1h_2018_2021"] = summarize_triad({
        sym: measure_boj_peak_1h(
            sb, boj_dates, base_exclude_all, metric=chosen_metric, bar_shift_min=chosen_shift,
            date_min="2018-01-01", date_max="2021-12-31",
        )
        for sym, sb in bars.items()
    })
    results["boj_peak1h_2022_2026"] = summarize_triad({
        sym: measure_boj_peak_1h(
            sb, boj_dates, base_exclude_all, metric=chosen_metric, bar_shift_min=chosen_shift,
            date_min="2022-01-01",
        )
        for sym, sb in bars.items()
    })
    results["boj_pc_60m_1530_jst"] = run_slice(boj_pc, 60, baseline_wd=None)

    print(fmt_row("BoJ 决议窗口 [11:30-13:00 JST] (90m)", results["boj_90m_1130_1300_jst"]))
    print(fmt_row("BoJ 决议全窗口 [11:00-13:30 JST] (150m)", results["boj_150m_1100_1330_jst"]))
    print(fmt_row("BoJ 窗口内最强1h峰值 (2018-2026 全样本)", results["boj_peak1h_all"]))
    print(fmt_row(f"BoJ 窗口内最强1h峰值 (稳健性 {alt_metric})", results["boj_peak1h_alt"]))
    print(fmt_row("BoJ 体制拆分: 2018-2021 (负利率冻结期)", results["boj_peak1h_2018_2021"]))
    print(fmt_row("BoJ 体制拆分: 2022-2026 (退出YCC/加息期)", results["boj_peak1h_2022_2026"]))
    print(fmt_row("BoJ 行长发布会 [15:30-16:30 JST] (60m)", results["boj_pc_60m_1530_jst"]))

    # Print Top-3 tail dates for each CB primary slice
    print("\n[6] TAIL RISK CHECK (Top-3 largest historical moves per central bank)")
    for label, key in (
        ("ECB 决议 [0,+60m] 洁净样本", "ecb_60m_clean_vs_thu"),
        ("BoE 决议 [0,+60m] 洁净样本", "boe_60m_clean0700_vs_thu"),
        ("BoJ 决议最强1h (全样本)", "boj_peak1h_all"),
    ):
        tri = results.get(key)
        if not tri:
            continue
        bits = []
        for sym in ("nq", "spx", "gc"):
            if sym in tri["per_sym"]:
                top3 = ", ".join(f"{d}({v:.2f}x)" for d, v in tri["per_sym"][sym]["top3"])
                bits.append(f"{sym.upper()}: {top3}")
        print(f"  {label}:")
        for b in bits:
            print(f"    {b}")

    # -----------------------------------------------------------------------
    # [7] Decision Summary (pre-stated rubric)
    # -----------------------------------------------------------------------
    print("\n[7] DECISION SUMMARY (Pre-stated rubric: >=2.0x->5★ | 1.5-1.99x->4★ | 1.2-1.49x->3★ | <1.2x-><=2★)")
    decision_rows = [
        ("ECB (洁净60m vs 周四)", "ecb_60m_clean_vs_thu"),
        ("ECB (22.07后纯08:15-08:30 15m)", "ecb_15m_pure_post22_vs_thu"),
        ("ECB (发布会60m vs 周四)", "ecb_pc_60m_clean_vs_thu"),
        ("BoE (洁净07:00ET 60m vs 周四)", "boe_60m_clean0700_vs_thu"),
        ("BoJ (全样本最强1h)", "boj_peak1h_all"),
        ("BoJ (2022-2026 加息周期最强1h)", "boj_peak1h_2022_2026"),
    ]
    for title, key in decision_rows:
        tri = results.get(key)
        if tri:
            print(f"  {title:<34} -> avg {tri['avg']:.2f}x (p90 {tri['p90_avg']:.2f}x) => {star_from_avg(tri['avg'])}")

    payload = {
        "selected_convention": {"metric": chosen_metric, "bar_shift_min": chosen_shift},
        "inventory": {
            sym: {
                "source": sb.source,
                "span": [sb.start_utc.strftime("%Y-%m-%d"), sb.end_utc.strftime("%Y-%m-%d")],
                "raw_interval_min": sb.raw_interval_min,
                "inferred_tz": sb.inferred_tz,
                "valid_bars": sb.valid_bars,
            }
            for sym, sb in bars.items()
        },
        "us_calibration": calibration_results,
        "central_banks": results,
    }
    if args.json_out:
        Path(args.json_out).write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"\nWrote JSON report to {args.json_out}")

    print("\n--- COPY-PASTE JSON SUMMARY BELOW ---")
    compact = {
        "conv": payload["selected_convention"],
        "us_cal": {k: {"avg": v.get("avg"), "nq": v.get("per_sym", {}).get("nq", {}).get("med"), "spx": v.get("per_sym", {}).get("spx", {}).get("med"), "gc": v.get("per_sym", {}).get("gc", {}).get("med")} for k, v in calibration_results.items() if v},
        "cb": {
            k: {
                "n": v["n_min"],
                "avg": v["avg"],
                "p90": v["p90_avg"],
                "nq": v["per_sym"].get("nq", {}).get("med"),
                "spx": v["per_sym"].get("spx", {}).get("med"),
                "gc": v["per_sym"].get("gc", {}).get("med"),
            }
            for k, v in results.items() if v
        },
    }
    print(json.dumps(compact, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
