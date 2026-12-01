"""Analitica anonima di BetterViva.

Principio: il server NON salva nulla che leghi un dato a una persona. Niente id utente
o di sessione, niente IP né user agent, niente orario più preciso dell'ora. Si salvano solo:
- contatori aggregati (`counters`): giorno + ora + tipo + nome + valore -> quante volte;
- tabelle separate senza chiavi in comune (`school_daily`, `subjects`, `subject_renames`,
  `labeled_texts`): una riga non si può collegare a un'altra né a un utente.
I testi e le rinominazioni arrivano solo se l'utente ha dato il consenso opzionale (lato client).

Il database è un file a parte (`data/analytics.db`), indipendente da quello dell'app.
La lettura dei dati è riservata alla pagina `/admin/stats` (password in `BV_ADMIN_PASSWORD`).
"""
from __future__ import annotations

import base64
import csv
import io
import logging
import os
import re
import secrets
import sqlite3
import threading
import time
import unicodedata
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Literal

from fastapi import HTTPException, Request
from pydantic import BaseModel, Field

try:
    from zoneinfo import ZoneInfo
    TZ = ZoneInfo("Europe/Rome")
except Exception:  # tzdata mancante: si usa l'ora locale del server
    TZ = None

log = logging.getLogger("betterviva.analytics")

DB_PATH = Path(os.getenv("BV_ANALYTICS_DB", Path(__file__).parent / "data" / "analytics.db"))
TEXT_RETENTION_DAYS = 180          # i testi più vecchi vengono cancellati, i contatori restano
KINDS = ("app_open", "screen_open", "feature_used", "env", "error")
NAME_RE = re.compile(r"^[a-z0-9_]{1,40}$")
VALUE_RE = re.compile(r"^[A-Za-z0-9_ .:/+\-]{0,40}$")
MAX_NAMES_PER_KIND = 400           # nomi distinti per tipo: argine contro invii falsati
MAX_VALUES_PER_NAME = 120
LABEL_KINDS = ("verifica", "interrogazione", "none")   # "none" = non è una prova
RATE_LIMIT = 120                   # richieste per IP al minuto (solo in RAM, mai su disco)

SCHEMA = """
CREATE TABLE IF NOT EXISTS counters (
    day   TEXT    NOT NULL,                 -- YYYY-MM-DD (ora italiana)
    hour  INTEGER NOT NULL,                 -- 0-23
    kind  TEXT    NOT NULL,
    name  TEXT    NOT NULL,
    value TEXT    NOT NULL DEFAULT '',
    count INTEGER NOT NULL,
    PRIMARY KEY (day, hour, kind, name, value)
) WITHOUT ROWID;
-- Le tabelle sotto non hanno giorno+ora insieme né chiavi comuni: nessun join possibile.
CREATE TABLE IF NOT EXISTS school_daily (
    day TEXT NOT NULL, school TEXT NOT NULL, count INTEGER NOT NULL,
    PRIMARY KEY (day, school)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS subjects (
    name TEXT PRIMARY KEY, count INTEGER NOT NULL, last_month TEXT NOT NULL
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS subject_renames (
    original TEXT NOT NULL, renamed TEXT NOT NULL, count INTEGER NOT NULL, last_month TEXT NOT NULL,
    PRIMARY KEY (original, renamed)
) WITHOUT ROWID;
-- detected: cosa ha riconosciuto l'app ('' = sconosciuto); corrected: scelta dell'utente ('' = nessuna correzione)
CREATE TABLE IF NOT EXISTS labeled_texts (
    text TEXT NOT NULL, detected TEXT NOT NULL, corrected TEXT NOT NULL,
    count INTEGER NOT NULL, first_month TEXT NOT NULL, last_month TEXT NOT NULL,
    PRIMARY KEY (text, detected, corrected)
) WITHOUT ROWID;
"""

_lock = threading.Lock()
_hits: dict[str, list[float]] = {}          # ip -> istanti recenti (solo RAM)
_admin_fails: dict[str, list[float]] = {}   # ip -> tentativi falliti sulla pagina admin (solo RAM)
_last_purge: str | None = None


# ---------- Modelli della richiesta ----------

class EventIn(BaseModel):
    k: Literal["app_open", "screen_open", "feature_used", "env", "error"]
    n: str = Field(pattern=NAME_RE.pattern)
    v: str = Field(default="", max_length=40, pattern=r"^[A-Za-z0-9_ .:/+\-]*$")
    c: int = Field(default=1, ge=1, le=50)


class PingIn(BaseModel):
    d: bool = False                          # primo accesso di oggi
    w: bool = False                          # primo accesso degli ultimi 7 giorni
    m: bool = False                          # primo accesso degli ultimi 30 giorni
    school: str | None = Field(default=None, max_length=120)
    subjects: list[str] = Field(default_factory=list, max_length=60)


class LabelIn(BaseModel):
    text: str = Field(max_length=600)
    detected: Literal["verifica", "interrogazione", "none"] | None = None
    corrected: Literal["verifica", "interrogazione", "none"] | None = None


class RenameIn(BaseModel):
    original: str = Field(max_length=100)
    renamed: str = Field(max_length=100)


class AnalyticsIn(BaseModel):
    events: list[EventIn] = Field(default_factory=list, max_length=60)
    ping: PingIn | None = None
    labels: list[LabelIn] = Field(default_factory=list, max_length=100)
    renames: list[RenameIn] = Field(default_factory=list, max_length=60)


# ---------- Database ----------

@contextmanager
def connect():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DB_PATH, timeout=10)
    try:
        yield con
        con.commit()
    except Exception:
        con.rollback()
        raise
    finally:
        con.close()


def init_db() -> None:
    with connect() as con:
        con.execute("PRAGMA journal_mode = WAL")
        con.executescript(SCHEMA)
    purge_texts()


def _now() -> datetime:
    return datetime.now(TZ) if TZ else datetime.now()


def purge_texts(days: int = TEXT_RETENTION_DAYS) -> int:
    """Cancella testi, rinominazioni e materie non visti da più di `days` giorni. Ritorna le righe tolte."""
    cutoff = (_now() - timedelta(days=days)).strftime("%Y-%m")
    removed = 0
    with connect() as con:
        for table in ("labeled_texts", "subject_renames", "subjects"):
            removed += con.execute(f"DELETE FROM {table} WHERE last_month < ?", (cutoff,)).rowcount
    return removed


# ---------- Pulizia dei testi ----------

_EMAIL = re.compile(r"\S+@\S+\.\S+")
_URL = re.compile(r"https?://\S+|www\.\S+")
_LONG_NUMBER = re.compile(r"\d{5,}")
_WORD = re.compile(r"[^\W\d_]+(?:['’][^\W\d_]+)*")
_CTRL = re.compile(r"[\x00-\x1f\x7f]+")


def clean_text(text: str, limit: int = 300) -> str | None:
    """Toglie ciò che può identificare qualcuno e normalizza il testo di un evento.

    - email, link e numeri lunghi (telefoni, codici) spariscono;
    - le parole con la maiuscola iniziale che non aprono una frase (nomi propri di docenti,
      studenti, autori, luoghi) diventano `[n]`;
    - il resto è in minuscolo e con gli spazi ridotti.
    Ritorna None se resta troppo poco per essere utile.
    """
    text = unicodedata.normalize("NFKC", text or "")
    text = _CTRL.sub(" ", text)
    text = _URL.sub(" ", _EMAIL.sub(" ", text))
    text = _LONG_NUMBER.sub(" ", text)

    def mask(match: re.Match) -> str:
        word = match.group(0)
        if not (word[0].isupper() and word[1:].islower()):
            return word
        before = text[:match.start()].rstrip(" \t\"'“”«»([")
        if not before or before[-1] in ".!?:;\n-–—•*":
            return word                      # inizio frase: può essere una parola comune
        return "[n]"

    masked = _WORD.sub(mask, text)
    masked = re.sub(r"\s+", " ", masked).strip().lower()[:limit].strip()
    return masked if sum(ch.isalpha() for ch in masked) >= 3 else None


def clean_school(value: str | None) -> str | None:
    value = re.sub(r"\s+", " ", _CTRL.sub(" ", unicodedata.normalize("NFKC", value or ""))).strip().upper()
    return value[:100] if len(value) >= 3 else None


def clean_subject(value: str) -> str | None:
    value = re.sub(r"\s+", " ", _CTRL.sub(" ", unicodedata.normalize("NFKC", value or ""))).strip().upper()
    return value[:60] if len(value) >= 2 else None


def clean_renamed(value: str) -> str | None:
    value = _LONG_NUMBER.sub(" ", _URL.sub(" ", _EMAIL.sub(" ", unicodedata.normalize("NFKC", value or ""))))
    value = re.sub(r"\s+", " ", _CTRL.sub(" ", value)).strip()
    return value[:40] if len(value) >= 2 else None


# ---------- Scrittura ----------

def allow(ip: str) -> bool:
    """Limite di richieste al minuto per IP. L'IP resta solo in RAM, per un minuto."""
    now = time.time()
    recent = [t for t in _hits.get(ip, []) if now - t < 60]
    if len(recent) >= RATE_LIMIT:
        _hits[ip] = recent
        return False
    recent.append(now)
    _hits[ip] = recent
    if len(_hits) > 5000:
        for key in [k for k, v in _hits.items() if not v or now - v[-1] >= 60]:
            del _hits[key]
    return True


def _add_counter(con: sqlite3.Connection, day: str, hour: int, kind: str, name: str, value: str, count: int) -> None:
    known = con.execute("SELECT 1 FROM counters WHERE kind = ? AND name = ? LIMIT 1", (kind, name)).fetchone()
    if not known:
        names = con.execute("SELECT COUNT(DISTINCT name) FROM counters WHERE kind = ?", (kind,)).fetchone()[0]
        if names >= MAX_NAMES_PER_KIND:
            return
    elif value:
        has_value = con.execute(
            "SELECT 1 FROM counters WHERE kind = ? AND name = ? AND value = ? LIMIT 1", (kind, name, value)).fetchone()
        if not has_value:
            values = con.execute(
                "SELECT COUNT(DISTINCT value) FROM counters WHERE kind = ? AND name = ?", (kind, name)).fetchone()[0]
            if values >= MAX_VALUES_PER_NAME:
                return
    con.execute(
        "INSERT INTO counters (day, hour, kind, name, value, count) VALUES (?, ?, ?, ?, ?, ?) "
        "ON CONFLICT(day, hour, kind, name, value) DO UPDATE SET count = count + excluded.count",
        (day, hour, kind, name, value, count))


def record(body: AnalyticsIn) -> None:
    """Salva un invio. L'orario lo mette il server, arrotondato all'ora."""
    global _last_purge
    now = _now()
    day, hour, month = now.date().isoformat(), now.hour, now.strftime("%Y-%m")
    with _lock, connect() as con:
        for event in body.events:
            _add_counter(con, day, hour, event.k, event.n, event.v.strip(), event.c)
        ping = body.ping
        if ping:
            for flag, name in ((ping.d, "daily"), (ping.w, "weekly"), (ping.m, "monthly")):
                if flag:
                    _add_counter(con, day, hour, "ping", name, "", 1)
            school = clean_school(ping.school) if ping.d else None
            if school:
                con.execute(
                    "INSERT INTO school_daily (day, school, count) VALUES (?, ?, 1) "
                    "ON CONFLICT(day, school) DO UPDATE SET count = count + 1", (day, school))
            if ping.d:
                for raw in dict.fromkeys(ping.subjects):
                    name = clean_subject(raw)
                    if name:
                        con.execute(
                            "INSERT INTO subjects (name, count, last_month) VALUES (?, 1, ?) "
                            "ON CONFLICT(name) DO UPDATE SET count = count + 1, last_month = excluded.last_month",
                            (name, month))
        for item in body.labels:
            text = clean_text(item.text)
            if not text:
                continue
            con.execute(
                "INSERT INTO labeled_texts (text, detected, corrected, count, first_month, last_month) "
                "VALUES (?, ?, ?, 1, ?, ?) ON CONFLICT(text, detected, corrected) "
                "DO UPDATE SET count = count + 1, last_month = excluded.last_month",
                (text, item.detected or "", item.corrected or "", month, month))
        for item in body.renames:
            original, renamed = clean_subject(item.original), clean_renamed(item.renamed)
            if original and renamed and renamed.upper() != original:
                con.execute(
                    "INSERT INTO subject_renames (original, renamed, count, last_month) VALUES (?, ?, 1, ?) "
                    "ON CONFLICT(original, renamed) DO UPDATE SET count = count + 1, last_month = excluded.last_month",
                    (original, renamed, month))
    if _last_purge != day:
        _last_purge = day
        purge_texts()


class _SkipCollectLog(logging.Filter):
    """Toglie dal log di accesso di uvicorn le richieste a /api/a (contengono IP e orario)."""

    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args
        path = args[2] if isinstance(args, tuple) and len(args) >= 3 and isinstance(args[2], str) else ""
        return path.split("?")[0] != "/api/a"


def install_log_filter() -> None:
    logging.getLogger("uvicorn.access").addFilter(_SkipCollectLog())


# ---------- Accesso alla pagina admin ----------

def admin_auth(request: Request) -> None:
    """Password in BV_ADMIN_PASSWORD (HTTP Basic, nome utente libero). Senza variabile la pagina non esiste."""
    password = os.getenv("BV_ADMIN_PASSWORD")
    if not password:
        raise HTTPException(404, "Non trovato")
    ip = request.headers.get("cf-connecting-ip") or (request.client.host if request.client else "")
    now = time.time()
    fails = [t for t in _admin_fails.get(ip, []) if now - t < 600]
    if len(fails) >= 10:
        raise HTTPException(429, "Troppi tentativi. Riprova tra qualche minuto.")
    header = request.headers.get("authorization", "")
    if header.lower().startswith("basic "):
        try:
            given = base64.b64decode(header[6:]).decode("utf-8").partition(":")[2]
        except (ValueError, UnicodeDecodeError):
            given = ""
        if secrets.compare_digest(given.encode(), password.encode()):
            return
    fails.append(now)
    _admin_fails[ip] = fails
    raise HTTPException(401, "Autenticazione richiesta", headers={"WWW-Authenticate": 'Basic realm="BetterViva stats"'})


# ---------- Lettura (pagina admin) ----------

def _range(start: str | None, end: str | None) -> tuple[str, str]:
    """Intervallo inclusivo di giorni; predefinito: ultimi 30 giorni."""
    today = _now().date()
    try:
        last = date.fromisoformat(end) if end else today
        first = date.fromisoformat(start) if start else last - timedelta(days=29)
    except ValueError:
        raise HTTPException(422, "Date non valide")
    if first > last or (last - first).days > 800:
        raise HTTPException(422, "Intervallo non valido")
    return first.isoformat(), last.isoformat()


def _days(first: str, last: str) -> list[str]:
    start, end = date.fromisoformat(first), date.fromisoformat(last)
    return [(start + timedelta(days=i)).isoformat() for i in range((end - start).days + 1)]


def _series(rows: list[tuple], days: list[str]) -> list[int]:
    by_day = {day: total for day, total in rows}
    return [int(by_day.get(day, 0)) for day in days]


def _sum_counter(con, first: str, last: str, kind: str, name: str | None = None) -> int:
    sql, args = "SELECT COALESCE(SUM(count), 0) FROM counters WHERE kind = ? AND day BETWEEN ? AND ?", [kind, first, last]
    if name:
        sql += " AND name = ?"
        args.append(name)
    return int(con.execute(sql, args).fetchone()[0])


def overview(start: str | None, end: str | None) -> dict:
    first, last = _range(start, end)
    days = _days(first, last)
    with connect() as con:
        dau_rows = con.execute(
            "SELECT day, SUM(count) FROM counters WHERE kind = 'ping' AND name = 'daily' AND day BETWEEN ? AND ? GROUP BY day",
            (first, last)).fetchall()
        open_rows = con.execute(
            "SELECT day, SUM(count) FROM counters WHERE kind = 'app_open' AND day BETWEEN ? AND ? GROUP BY day",
            (first, last)).fetchall()
        week_start = (date.fromisoformat(last) - timedelta(days=6)).isoformat()
        month_start = (date.fromisoformat(last) - timedelta(days=29)).isoformat()
        peak = con.execute(
            "SELECT hour, SUM(count) AS n FROM counters WHERE kind = 'app_open' AND day BETWEEN ? AND ? "
            "GROUP BY hour ORDER BY n DESC LIMIT 1", (first, last)).fetchone()
        dau, opens = _series(dau_rows, days), _series(open_rows, days)
        return {
            "days": days, "dau": dau, "opens": opens,
            "cards": {
                "dau_last": dau[-1], "wau": _sum_counter(con, week_start, last, "ping", "weekly"),
                "mau": _sum_counter(con, month_start, last, "ping", "monthly"),
                "opens_last": opens[-1], "opens_total": sum(opens),
                "peak_hour": peak[0] if peak else None,
                "opens_per_user": round(sum(opens) / sum(dau), 2) if sum(dau) else None,
            },
        }


def traffic(start: str | None, end: str | None) -> dict:
    first, last = _range(start, end)
    today = _now().date().isoformat()
    with connect() as con:
        rows = con.execute(
            "SELECT day, hour, SUM(count) FROM counters WHERE kind = 'app_open' AND day BETWEEN ? AND ? GROUP BY day, hour",
            (first, last)).fetchall()
        dau_rows = con.execute(
            "SELECT day, SUM(count) FROM counters WHERE kind = 'ping' AND name = 'daily' AND day BETWEEN ? AND ? GROUP BY day",
            (first, last)).fetchall()
    days = _days(first, last)
    by_hour, today_hour = [0] * 24, [0] * 24
    heat = [[0] * 24 for _ in range(7)]            # 0 = lunedì
    for day, hour, total in rows:
        by_hour[hour] += total
        heat[date.fromisoformat(day).weekday()][hour] += total
        if day == today:
            today_hour[hour] += total
    averages = [round(total / len(days), 2) for total in by_hour]
    dau = _series(dau_rows, days)
    opens_by_day: dict[str, int] = {}
    for day, _hour, total in rows:
        opens_by_day[day] = opens_by_day.get(day, 0) + total
    ratio = [round(opens_by_day.get(d, 0) / u, 2) if u else None for d, u in zip(days, dau)]
    return {"hours": by_hour, "hours_avg": averages, "hours_today": today_hour, "heatmap": heat,
            "days": days, "ratio": ratio}


def _ranking(kind: str, start: str | None, end: str | None, with_values: bool = False, trend: int = 0) -> dict:
    first, last = _range(start, end)
    days = _days(first, last)
    with connect() as con:
        ranking = [{"name": n, "count": int(c)} for n, c in con.execute(
            "SELECT name, SUM(count) AS c FROM counters WHERE kind = ? AND day BETWEEN ? AND ? "
            "GROUP BY name ORDER BY c DESC", (kind, first, last))]
        result: dict = {"ranking": ranking, "days": days}
        if with_values:
            values: dict[str, list] = {}
            for name, value, total in con.execute(
                    "SELECT name, value, SUM(count) AS c FROM counters WHERE kind = ? AND value != '' "
                    "AND day BETWEEN ? AND ? GROUP BY name, value ORDER BY c DESC", (kind, first, last)):
                values.setdefault(name, []).append({"value": value, "count": int(total)})
            result["values"] = values
        if trend:
            series = {}
            for item in ranking[:trend]:
                rows = con.execute(
                    "SELECT day, SUM(count) FROM counters WHERE kind = ? AND name = ? AND day BETWEEN ? AND ? GROUP BY day",
                    (kind, item["name"], first, last)).fetchall()
                series[item["name"]] = _series(rows, days)
            result["trend"] = series
    return result


def screens(start: str | None, end: str | None) -> dict:
    return _ranking("screen_open", start, end, trend=6)


def features(start: str | None, end: str | None) -> dict:
    return _ranking("feature_used", start, end, with_values=True, trend=5)


def texts(filter_: str = "all", q: str = "", limit: int = 200) -> dict:
    """Testi etichettati. filter_: all | corrected | fp (falsi positivi) | fn (falsi negativi) | swap | detected."""
    conditions = {
        "all": "1=1", "corrected": "corrected != ''", "detected": "corrected = '' AND detected IN ('verifica','interrogazione')",
        "fp": "detected IN ('verifica','interrogazione') AND corrected = 'none'",
        "fn": "detected IN ('', 'none') AND corrected IN ('verifica','interrogazione')",
        "swap": "detected IN ('verifica','interrogazione') AND corrected IN ('verifica','interrogazione') AND detected != corrected",
    }
    where = conditions.get(filter_, conditions["all"])
    args: list = []
    if q.strip():
        where += " AND text LIKE ? ESCAPE '\\'"
        args.append("%" + q.strip().lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%")
    with connect() as con:
        rows = con.execute(
            f"SELECT text, detected, corrected, count, last_month FROM labeled_texts WHERE {where} "
            "ORDER BY count DESC, last_month DESC LIMIT ?", (*args, max(1, min(limit, 1000)))).fetchall()
        matrix: dict[str, dict[str, int]] = {}
        for detected, corrected, total in con.execute(
                "SELECT detected, corrected, SUM(count) FROM labeled_texts WHERE corrected != '' GROUP BY detected, corrected"):
            matrix.setdefault(detected or "none", {})[corrected] = int(total)
        seen = con.execute(
            "SELECT COALESCE(SUM(count), 0) FROM labeled_texts WHERE detected IN ('verifica','interrogazione') AND corrected = ''"
        ).fetchone()[0]
    wrong = sum(matrix.get(d, {}).get("none", 0) for d in ("verifica", "interrogazione"))
    missed = sum(matrix.get("none", {}).get(k, 0) for k in ("verifica", "interrogazione"))
    swapped = sum(matrix.get(a, {}).get(b, 0) for a, b in (("verifica", "interrogazione"), ("interrogazione", "verifica")))
    return {
        "rows": [{"text": t, "detected": d, "corrected": c, "count": n, "last_month": m} for t, d, c, n, m in rows],
        "matrix": matrix,
        "summary": {
            "detected_seen": int(seen), "false_positives": wrong, "false_negatives": missed, "swaps": swapped,
            # stima: gli utenti correggono solo una parte degli errori, quindi è un valore ottimistico
            "precision": round(1 - wrong / (seen + wrong), 4) if (seen + wrong) else None,
        },
    }


def texts_csv(filter_: str = "all", q: str = "") -> str:
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["testo", "rilevato", "corretto", "conteggio", "ultimo_mese"])
    for row in texts(filter_, q, 1000)["rows"]:
        writer.writerow([row["text"], row["detected"], row["corrected"], row["count"], row["last_month"]])
    return out.getvalue()


def schools(start: str | None, end: str | None) -> dict:
    first, last = _range(start, end)
    days = _days(first, last)
    with connect() as con:
        top = [{"school": s, "count": int(c)} for s, c in con.execute(
            "SELECT school, SUM(count) AS c FROM school_daily WHERE day BETWEEN ? AND ? GROUP BY school ORDER BY c DESC LIMIT 100",
            (first, last))]
        new_rows = con.execute(
            "SELECT first, COUNT(*) FROM (SELECT school, MIN(day) AS first FROM school_daily GROUP BY school) "
            "WHERE first BETWEEN ? AND ? GROUP BY first", (first, last)).fetchall()
        total = con.execute("SELECT COUNT(DISTINCT school) FROM school_daily").fetchone()[0]
    return {"top": top, "days": days, "new_by_day": _series(new_rows, days), "total_schools": int(total)}


def subjects_stats(q: str = "") -> dict:
    like = "%" + q.strip().upper().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
    with connect() as con:
        names = [{"name": n, "count": int(c)} for n, c in con.execute(
            "SELECT name, count FROM subjects WHERE name LIKE ? ESCAPE '\\' ORDER BY count DESC LIMIT 200", (like,))]
        renames = [{"original": o, "renamed": r, "count": int(c)} for o, r, c in con.execute(
            "SELECT original, renamed, count FROM subject_renames WHERE original LIKE ? ESCAPE '\\' OR UPPER(renamed) LIKE ? ESCAPE '\\' "
            "ORDER BY count DESC LIMIT 300", (like, like))]
    return {"names": names, "renames": renames}


def system(start: str | None, end: str | None) -> dict:
    first, last = _range(start, end)
    with connect() as con:
        env: dict[str, list] = {}
        for name, value, total in con.execute(
                "SELECT name, value, SUM(count) AS c FROM counters WHERE kind = 'env' AND day BETWEEN ? AND ? "
                "GROUP BY name, value ORDER BY c DESC", (first, last)):
            env.setdefault(name, []).append({"value": value, "count": int(total)})
        errors = [{"name": n, "value": v, "count": int(c)} for n, v, c in con.execute(
            "SELECT name, value, SUM(count) AS c FROM counters WHERE kind = 'error' AND day BETWEEN ? AND ? "
            "GROUP BY name, value ORDER BY c DESC LIMIT 200", (first, last))]
        tables = {t: int(con.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0])
                  for t in ("counters", "school_daily", "subjects", "subject_renames", "labeled_texts")}
    size = DB_PATH.stat().st_size if DB_PATH.exists() else 0
    return {"env": env, "errors": errors, "tables": tables, "db_bytes": size, "retention_days": TEXT_RETENTION_DAYS}


SECTIONS = {
    "overview": overview, "traffic": traffic, "screens": screens, "features": features,
    "schools": schools, "system": system,
}
