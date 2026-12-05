"""BetterViva - backend minimo: login, sessione, logout.

Usa il wrapper ClasseViva (classeviva.py). Il server NON conserva la
password: la usa solo per il login e tiene in memoria l'istanza `Utente`
(con il token), legata a un cookie di sessione opaco.
Se il server si riavvia le sessioni si perdono: il frontend rifà il login
in silenzio con le credenziali cifrate custodite nel browser.
"""
import hashlib
import json
import logging
import os
import re
import secrets
import threading
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Literal
from dotenv import load_dotenv

import requests
from fastapi import Body, FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

import analytics
import db
import grades
import overrides
import timetable

CUSTOM_COLOR_KEY = "__custom__"
from classeviva import ProfileSelectionError, Utente, WrongCredentialsError, login_only
from events import build_events, build_manual_events

log = logging.getLogger("betterviva")

load_dotenv()
COOKIE = "bv_session"
# Metti BV_SECURE_COOKIE=0 solo per provare in locale senza HTTPS
SECURE = os.getenv("BV_SECURE_COOKIE", "1") == "1"
STATIC = Path(__file__).parent / "static"
# Novità e comunicazioni pubbliche (vedi README). Il client le legge anche da altre fonti:
# le loro origini vanno elencate qui, perché la CSP (connect-src) altrimenti le blocca.
NEWS_FILE = Path(__file__).parent / "news" / "news.json"
NEWS_EXTERNAL_ORIGINS = ("https://raw.githubusercontent.com",)
NEWS_MAX_ITEMS = 30
NEWS_ID = re.compile(r"^[\w.\-]{1,64}$")
NEWS_DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")

app = FastAPI(docs_url=None, redoc_url=None)
db.init_db()
analytics.init_db()
analytics.install_log_filter()

news_cache: dict = {"mtime": None, "items": []}   # contenuto validato di news.json
sessions: dict[str, dict] = {}         # sid -> {user: Utente, name, expires}
attempts: dict[str, list[float]] = {}  # ip -> timestamp dei tentativi di login
feedback_attempts: dict[str, list[float]] = {}
# Spaggiari blocca per un'ora l'IP dopo 5 login falliti, e tutti gli utenti
# escono dallo stesso IP del server. Un login riuscito azzera il suo contatore:
# dopo FAILED_LOGIN_RESET_EVERY errori di fila ne facciamo uno con l'utente di test.
FAILED_LOGIN_RESET_EVERY = 2
failed_logins = 0
failed_logins_lock = threading.Lock()
feedback_attempts_lock = threading.Lock()
me_state_cache: dict[str, dict] = {}
me_state_lock = threading.RLock()


def load_me_state(student_id: str, year: str) -> dict:
    """Carica dal database solo i dati di profilo non già presenti in RAM."""
    with me_state_lock:
        state = me_state_cache.get(student_id)
        if state is None:
            state = {"options": db.get_options(student_id), "timetables": {}}
            me_state_cache[student_id] = state
        if year not in state["timetables"]:
            state["timetables"][year] = db.get_timetable(student_id, year) is not None
        return state


def update_me_state(student_id: str, *, options: dict | None = None) -> None:
    """Aggiorna i dati già caricati in RAM dopo una scrittura riuscita."""
    with me_state_lock:
        state = me_state_cache.get(student_id)
        if state is None:
            return
        if options is not None:
            state["options"] = options


class Credentials(BaseModel):
    username: str
    password: str


# Codice utente ClasseViva (es. S1234567X): lettera, 8 cifre, lettera; oppure un'email
USERNAME_CODE_RE = re.compile(r"[A-Za-z][0-9]{8}[A-Za-z]")
USERNAME_EMAIL_RE = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")


def valid_username(username: str) -> bool:
    """True se il nome utente ha il formato di un codice ClasseViva o di un'email."""
    return bool(USERNAME_CODE_RE.fullmatch(username) or USERNAME_EMAIL_RE.fullmatch(username))


def note_login_result(ok: bool) -> None:
    """Aggiorna il contatore dei login falliti verso Spaggiari.

    Un login riuscito lo azzera (come fa Spaggiari). Dopo
    `FAILED_LOGIN_RESET_EVERY` errori di fila esegue un login con le
    credenziali di test del .env per azzerare il contatore di Spaggiari prima
    che scatti il blocco dell'IP.
    """
    global failed_logins
    with failed_logins_lock:
        if ok:
            failed_logins = 0
            return
        failed_logins += 1
        if failed_logins < FAILED_LOGIN_RESET_EVERY:
            return
        failed_logins = 0
    username, password = os.getenv("BV_TESTUSER"), os.getenv("BV_TESTPASS")
    if not username or not password:
        log.warning("BV_TESTUSER/BV_TESTPASS mancanti: impossibile azzerare i login falliti")
        return
    try:
        reset_ok = login_only(username, password)
    except requests.RequestException as e:
        log.warning("Login di test per azzerare i tentativi falliti non riuscito: %s", e)
        reset_ok = False
    if not reset_ok:
        # riprova al prossimo errore invece di aspettare altri tentativi falliti
        with failed_logins_lock:
            failed_logins = FAILED_LOGIN_RESET_EVERY - 1


class SubjectIn(BaseModel):
    name: str | None = Field(default=None)  # None/"" = nome originale
    lab: bool = False                       # la materia ha laboratorio
    color: str | None = None


class CellIn(BaseModel):
    weekday: int = Field(ge=0, le=6)        # 0 = lunedì
    hpos: int = Field(ge=1, le=12)          # ora di lezione, da 1
    subject_id: int | None = None           # None = nessuna lezione
    lab: bool = False                       # questa ora è di laboratorio
    room: str | None = Field(default=None, max_length=timetable.ROOM_MAX_LENGTH)  # aula di quest'ora


class SetupIn(BaseModel):
    subjects: dict[int, SubjectIn] = Field(default_factory=dict, max_length=60)  # id materia -> config
    cells: list[CellIn] = Field(max_length=84)
    rooms_enabled: bool | None = None       # None = lascia com'è (client vecchi)


class SubjectsIn(BaseModel):
    subjects: dict[int, SubjectIn] = Field(default_factory=dict, max_length=60)


class RoomsIn(BaseModel):
    enabled: bool


class GradeAverageModeIn(BaseModel):
    mode: Literal["all_grades", "average_of_averages"] = grades.DEFAULT_AVERAGE_MODE


THEME_MODES = ("dark", "light", "auto")
THEME_ACCENTS = ("red", "orange", "pink", "purple", "blue", "green")


class ThemeIn(BaseModel):
    mode: Literal["dark", "light", "auto"]
    accent: Literal["red", "orange", "pink", "purple", "blue", "green"]


def stored_theme(options: dict) -> dict | None:
    """Tema salvato dall'utente, oppure None se non è mai stato scelto (vale il predefinito del client)."""
    theme = options.get("theme")
    if (
        isinstance(theme, dict)
        and theme.get("mode") in THEME_MODES
        and theme.get("accent") in THEME_ACCENTS
    ):
        return {"mode": theme["mode"], "accent": theme["accent"]}
    return None


class FeedbackIn(BaseModel):
    message: str = Field(min_length=1, max_length=2000)


class OtherInfoIn(BaseModel):
    id: int = Field(ge=0)


class JustificationIn(BaseModel):
    evtType: Literal[0, 1, 2]
    causalCode: str = Field(min_length=1, max_length=64)
    dateStart: date
    dateEnd: date
    time: str | None = Field(default=None, pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")
    reason: str = Field(min_length=1, max_length=1000)
    pickup: str | None = Field(default=None, max_length=300)
    hPos: int | None = Field(default=None, ge=1)
    otherInfo: list[OtherInfoIn] = Field(default_factory=list, max_length=50)


def norm_username(username: str) -> str:
    """Normalizza un nome utente rimuovendo gli spazi esterni e ignorando le maiuscole."""
    return username.strip().lower()


@app.middleware("http")
async def security_headers(request: Request, call_next):
    """Aggiunge le intestazioni di sicurezza alla risposta HTTP.

    Le risposte API non vengono memorizzate nella cache; per tutte le risposte
    imposta inoltre la Content Security Policy e le intestazioni anti-sniffing
    e di referer.
    """
    response = await call_next(request)
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; style-src 'self'; script-src 'self'; "
        "img-src 'self' data:; frame-ancestors 'none'; "
        f"connect-src 'self' {' '.join(NEWS_EXTERNAL_ORIGINS)}"
    )
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    if request.url.path.startswith(("/api/", "/admin/")):
        response.headers["Cache-Control"] = "no-store"
    return response


def client_ip(request: Request) -> str:
    """Restituisce l'indirizzo del client, preferendo quello inoltrato da Cloudflare."""
    return request.headers.get("cf-connecting-ip") or request.client.host


def check_rate(ip: str, limit: int = 10, window: int = 600) -> None:
    """Registra un tentativo e limita le richieste recenti provenienti dallo stesso IP.

    I tentativi più vecchi di `window` secondi vengono esclusi dal conteggio.
    Solleva HTTP 429 se sono già stati raggiunti `limit` tentativi nella finestra.
    """
    now = time.time()
    recent = [t for t in attempts.get(ip, []) if now - t < window]
    if len(recent) >= limit:
        raise HTTPException(429, "Troppi tentativi. Riprova tra qualche minuto.")
    recent.append(now)
    attempts[ip] = recent


def check_feedback(username: str, limit: int = 3, window: int = 600) -> None:
    """Limita a tre invii di feedback ogni dieci minuti per nome utente."""
    now = time.time()
    with feedback_attempts_lock:
        recent = [t for t in feedback_attempts.get(username, []) if now - t < window]
        if len(recent) >= limit:
            raise HTTPException(429, "Hai inviato troppi feedback. Riprova tra qualche minuto.")
        recent.append(now)
        feedback_attempts[username] = recent


def parse_expiry(value: str | None) -> float:
    """Converte la scadenza ISO 8601 in timestamp Unix.

    Se il valore manca o non è valido, usa una scadenza prudenziale di un'ora
    a partire dall'ora corrente.
    """
    try:
        return datetime.fromisoformat(value).timestamp()
    except (TypeError, ValueError):
        return time.time() + 3600  # ipotesi prudente: 1 ora


def current_session(request: Request) -> dict:
    """Recupera la sessione associata al cookie della richiesta.

    Restituisce il record in memoria, che contiene fra l'altro l'istanza
    `Utente`. Se la sessione non esiste o è scaduta, rimuove l'eventuale record
    residuo e solleva HTTP 401.
    """
    sid = request.cookies.get(COOKIE)
    s = sessions.get(sid) if sid else None
    if not s or s["expires"] <= time.time():
        sessions.pop(sid, None)
        raise HTTPException(401, "Sessione scaduta")
    return s


# `def` (non `async def`): Utente usa `requests`, che è bloccante, quindi
# FastAPI esegue l'endpoint in un thread senza fermare gli altri.
@app.post("/api/login")
def login(creds: Credentials, request: Request, response: Response):
    """Autentica l'utente e crea una sessione identificata da un cookie opaco.

    Applica il limite di tentativi per IP, crea il client ClasseViva e salva
    in memoria i dati necessari agli endpoint. Elimina sessioni scadute e la
    sessione precedente del browser, quindi imposta un cookie HTTP-only con
    scadenza corrispondente a quella del token.

    Il nome `testuser` abilita l'utente di prova configurato nell'ambiente.
    Solleva HTTP 401 per credenziali errate e HTTP 502 se ClasseViva non è
    raggiungibile o restituisce dati inattesi.
    """
    testuser = False
    if creds.username.strip() == "testuser":
        testuser = True
        # Simula un utente valido per test
        creds.username = os.getenv("BV_TESTUSER")
        creds.password = os.getenv("BV_TESTPASS")
    elif not valid_username(creds.username.strip()):
        # Non arriva a Spaggiari, quindi non conta come tentativo né nel limite per IP
        raise HTTPException(400, "Codice utente non valido: serve una lettera, 8 numeri e una lettera (oppure un'email).")
    check_rate(client_ip(request))
    try:
        user = Utente(creds.username.strip(), creds.password)
    except (requests.RequestException, KeyError, json.JSONDecodeError, ProfileSelectionError) as e:
        # JSONDecodeError è un ValueError: va gestito prima del ramo sotto
        print(e)
        raise HTTPException(502, "ClasseViva non è raggiungibile o ha risposto in modo inatteso. Riprova più tardi.")
    except WrongCredentialsError:
        note_login_result(False)
        raise HTTPException(401, "Username o password non corretti.")
    except ValueError:
        raise HTTPException(401, "Username o password non corretti.")
    note_login_result(True)

    # Ripulisce le sessioni scadute e quella precedente di questo browser
    now = time.time()
    for sid in [k for k, v in sessions.items() if v["expires"] <= now]:
        del sessions[sid]
    sessions.pop(request.cookies.get(COOKIE), None)

    sid = secrets.token_urlsafe(32)
    sessions[sid] = {
        "user": user,
        "username": norm_username(creds.username),
        "name": f'{user.login.get("firstName", "")} {user.login.get("lastName", "")}'.strip(),
        "first_name": (user.login.get("firstName") or "").strip().title(),
        "class_name": (
            user.whoami_data.get("classe_desc")
            or user.whoami_data.get("classDesc")
            or user.whoami_data.get("class_desc")
            or ""
        ),
        "expires": parse_expiry(user.login.get("expire")),
        "studentId": "testuser" if testuser else user.login.get("studentId")
    }
    response.set_cookie(
        COOKIE, sid, httponly=True, secure=SECURE, samesite="lax",
        max_age=max(int(sessions[sid]["expires"] - now), 1),
    )
    return {"name": sessions[sid]["name"]}


@app.get("/api/me")
def me(request: Request):
    """Restituisce il profilo minimo della sessione e lo stato della configurazione.

    Include nome, nome proprio, anno scolastico corrente e indica se l'utente
    deve ancora configurare l'orario.
    """
    s = current_session(request)
    year = timetable.school_year(date.today())
    student_id = s["studentId"]
    school = school_name(s) if student_id != "testuser" else None   # fuori dal lock: può fare una richiesta
    with me_state_lock:
        state = load_me_state(student_id, year)
        options = state["options"]
        subject_config = options.get("subject_config", {})
        def _is_known_color(value: str) -> bool:
            return value in timetable.SUBJECT_COLORS or bool(
                isinstance(value, str) and re.fullmatch(r"#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})", value)
            )

        def _resolve(value: str | None) -> str | None:
            if not value:
                return value
            if value == CUSTOM_COLOR_KEY:
                custom_colors = subject_config.get("_customColors", {})
                return custom_colors.get(CUSTOM_COLOR_KEY)
            return value

        has_subject_colors = any(
            isinstance(subject, dict)
            and (subject.get("color") in timetable.SUBJECT_COLORS
                or (isinstance(subject.get("color"), str) and timetable._is_hex_color(subject["color"])))
            for subject in subject_config.values()
        )
        return {
            "analytics_enabled": student_id != "testuser",
            "school": school,
            "name": s["name"], "first_name": s.get("first_name", ""),
            "class_name": s.get("class_name", ""), "school_year": year,
            "cache_scope": hashlib.sha256(student_id.encode()).hexdigest(),
            "grade_average_mode": (
                options.get("grade_average_mode")
                if options.get("grade_average_mode") in grades.AVERAGE_MODES
                else grades.DEFAULT_AVERAGE_MODE
            ),
            "theme": stored_theme(options),
            "rooms_enabled": bool(options.get("rooms_enabled")),
            "setup_needed": not state["timetables"][year],
            "color_setup_pending": not has_subject_colors
            and not options.get("color_settings_configured")
            and not options.get("color_setup_dismissed"),
        }


SCHOOL_KEYS = ("schName", "schDedication", "schoolName", "school")


def _find_school(data: object) -> str | None:
    """Cerca il nome della scuola in un dizionario di ClasseViva (chiavi non garantite)."""
    if isinstance(data, dict) and isinstance(data.get("card"), dict):
        data = data["card"]
    if not isinstance(data, dict):
        return None
    parts = [str(data[k]).strip() for k in SCHOOL_KEYS if isinstance(data.get(k), str) and data[k].strip()]
    city = data.get("schCity")
    if parts and isinstance(city, str) and city.strip():
        parts.append(city.strip())
    return " ".join(dict.fromkeys(parts)) or None


def school_name(s: dict) -> str | None:
    """Nome della scuola, per l'analitica anonima. Una sola ricerca per sessione; None se non si trova."""
    if "school" in s:
        return s["school"]
    name = _find_school(s["user"].whoami_data)
    if not name:
        try:
            name = _find_school(s["user"].card())
        except (requests.RequestException, KeyError, ValueError, TypeError):
            log.warning("analytics: scheda studente non disponibile")
    s["school"] = name
    return name


def _resolve_subject_color(color: str | None, config: dict) -> str | None:
    """Risolve un colore materia: se è CUSTOM_COLOR_KEY, restituisce il valore esadecimale."""
    if not color:
        return color
    if color == CUSTOM_COLOR_KEY:
        custom_colors = config.get("_customColors", {})
        return custom_colors.get(CUSTOM_COLOR_KEY)
    return color


def subject_names(s: dict) -> dict[int, str]:
    """Costruisce la mappa ID materia -> nome da mostrare.

    Preferisce il nome personalizzato salvato dall'utente; in sua assenza usa
    il nome predefinito derivato dalla descrizione ClasseViva.
    """
    config = db.get_options(s["studentId"]).get("subject_config", {})
    short = timetable.short_names()
    return {x["id"]: (config.get(str(x["id"])) or {}).get("name") or timetable.default_name(x["description"], short)
            for x in load_subjects(s)}


def schedule_by_weekday(s: dict) -> dict[int, list[int]]:
    """Restituisce le materie dell'orario raggruppate per giorno della settimana.

    Le chiavi sono i giorni numerati da 0 (lunedì) a 6 (domenica); gli ID delle
    materie mantengono l'ordine delle ore. Il risultato è vuoto se l'orario
    dell'anno scolastico corrente non è stato configurato.
    """
    saved = db.get_timetable(s["studentId"], timetable.school_year(date.today()))
    out: dict[int, list[int]] = {}
    for c in (saved or {}).get("cells", []):
        out.setdefault(c["weekday"], []).append(c["subject_id"])   # le celle sono già ordinate per ora
    return out


def with_done(data: dict, username: str) -> dict:
    """Aggiunge a ogni evento il flag `done` da ClasseViva o dal database.

    Restituisce una copia senza i metadati interni usati per sincronizzare i compiti.
    """
    result = {**data, "today": date.today().isoformat(), "events": []}
    done = db.get_done_events(username)
    for event in data["events"]:
        response_event = {
            key: value for key, value in event.items()
            if key != "homework_marked_done"
        }
        response_event["done"] = event.get("homework_marked_done") is True or event["id"] in done
        result["events"].append(response_event)
    return result


def mark_homework_done(user: Utente, event: dict, done: bool) -> None:
    """Aggiorna lo stato nativo del compito e verifica la risposta di ClasseViva."""
    result = user.segna_compito_svolto(event["homework_id"], done)
    if not isinstance(result, dict) or result.get("homeworkMarkedDone") is not done:
        raise TypeError("ClasseViva non ha confermato lo stato del compito.")
    event["homework_marked_done"] = done


def migrate_done_homeworks(events: list[dict], username: str, user: Utente) -> None:
    """Migra su ClasseViva i compiti ancora segnati come svolti nel database locale."""
    local_done = db.get_done_events(username)
    for event in events:
        homework_id = event.get("homework_id")
        if (
            event["id"] not in local_done
            or not isinstance(homework_id, int)
            or isinstance(homework_id, bool)
            or homework_id <= 0
        ):
            continue
        if event.get("homework_marked_done") is not True:
            mark_homework_done(user, event, True)
        db.set_event_done(username, event["id"], False)


@app.get("/api/noticeboard")
def get_noticeboard(request: Request):
    """Restituisce gli avvisi della bacheca ClasseViva."""
    s = current_session(request)
    try:
        board = s["user"].bacheca()
        items = board["items"]
        if not isinstance(items, list):
            raise TypeError("La lista degli avvisi non è valida.")
        return {"items": items}
    except (requests.RequestException, KeyError, ValueError, TypeError):
        log.exception("noticeboard: errore nel recupero degli avvisi")
        raise HTTPException(502, "ClasseViva non ha restituito dati validi per la bacheca.")


@app.post("/api/noticeboard/{evt_code}/{pub_id}/read")
def read_notice(
    evt_code: str,
    pub_id: str,
    request: Request,
    reply: dict | None = Body(default=None),
):
    """Segna come letto l'avviso aperto e restituisce il contenuto."""
    s = current_session(request)
    if (not re.fullmatch(r"[A-Za-z0-9_-]{1,32}", evt_code)
            or not re.fullmatch(r"[0-9]{1,30}", pub_id)):
        raise HTTPException(422, "Identificativo dell'avviso non valido.")
    try:
        if reply is not None:
            allowed = {"join", "text", "file", "sign"}
            if not all(key in allowed for key in reply):
                raise HTTPException(422, "Contenuto della risposta non valido.")
            if "join" in reply and not isinstance(reply["join"], bool):
                raise HTTPException(422, "La conferma deve essere booleana.")
            if "sign" in reply and not isinstance(reply["sign"], bool):
                raise HTTPException(422, "La firma deve essere booleana.")
            if "text" in reply and (
                not isinstance(reply["text"], str) or len(reply["text"]) > 4000
            ):
                raise HTTPException(422, "La risposta testuale non è valida.")
            if "file" in reply and (
                not isinstance(reply["file"], str)
                or len(reply["file"]) > 15 * 1024 * 1024
                or not re.fullmatch(
                    r"data:[^;,\s]+;base64,[A-Za-z0-9+/]*={0,2}", reply["file"]
                )
            ):
                raise HTTPException(422, "Il file allegato non è valido o supera il limite.")
        return s["user"].leggiAvviso(evt_code, int(pub_id), reply)
    except (requests.RequestException, KeyError, ValueError, TypeError):
        log.exception("noticeboard: errore nella lettura di un avviso")
        raise HTTPException(502, "Impossibile aprire l'avviso. Riprova più tardi.")


@app.get("/api/noticeboard/attachment/{evt_code}/{pub_id}/{attach_num}")
def download_notice_attachment(evt_code: str, pub_id: str, attach_num: str, request: Request):
    """Scarica un allegato della bacheca."""
    s = current_session(request)
    if (not re.fullmatch(r"[A-Za-z0-9_-]{1,32}", evt_code)
            or not re.fullmatch(r"[0-9]{1,30}", pub_id)
            or not re.fullmatch(r"[0-9]{1,30}", attach_num)):
        raise HTTPException(422, "Identificativo dell'allegato non valido.")
    try:
        content = s["user"].downloadAttachment(int(pub_id), int(attach_num), evt_code)
        return Response(content=content, media_type="application/octet-stream")
    except (requests.RequestException, ValueError, TypeError):
        log.exception("noticeboard: errore nel download di un allegato")
        raise HTTPException(502, "Impossibile scaricare l'allegato. Riprova più tardi.")


NOTE_CODES = ("NTTE", "NTCL", "NTWN", "NTST")


@app.get("/api/notes")
def get_notes(request: Request):
    """Restituisce le note del registro, raggruppate per tipo.

    Il testo delle note non ancora lette è "...": per vederlo va aperta la nota
    con POST /api/notes/{codice}/{id}/read.
    """
    s = current_session(request)
    try:
        raw = s["user"].note()
        if not isinstance(raw, dict):
            raise TypeError("Le note non sono valide.")
        notes = {}
        for code in NOTE_CODES:
            items = raw.get(code, [])
            if not isinstance(items, list) or not all(isinstance(i, dict) for i in items):
                raise TypeError("La lista delle note non è valida.")
            notes[code] = items
        return notes
    except (requests.RequestException, KeyError, ValueError, TypeError):
        log.exception("notes: errore nel recupero delle note")
        raise HTTPException(502, "ClasseViva non ha restituito dati validi per le note.")


@app.post("/api/notes/{evt_code}/{evt_id}/read")
def read_note(evt_code: str, evt_id: str, request: Request):
    """Apre una nota (il docente vedrà che è stata letta) e ne restituisce il testo."""
    s = current_session(request)
    if evt_code not in NOTE_CODES or not re.fullmatch(r"[0-9]{1,30}", evt_id):
        raise HTTPException(422, "Identificativo della nota non valido.")
    try:
        result = s["user"].leggiNota(evt_code, int(evt_id))
        event = result["event"]
        if not isinstance(event, dict) or not isinstance(event.get("evtText"), str):
            raise TypeError("La nota restituita non è valida.")
        return {"event": event}
    except (requests.RequestException, KeyError, ValueError, TypeError):
        log.exception("notes: errore nella lettura di una nota")
        raise HTTPException(502, "Impossibile aprire la nota. Riprova più tardi.")


@app.get("/api/absences")
def get_absences(
    request: Request,
    date_from: date | None = Query(default=None, alias="dateFrom"),
    date_to: date | None = Query(default=None, alias="dateTo"),
):
    """Restituisce gli eventi di assenza, ritardo e uscita."""
    s = current_session(request)
    if (date_from is None) != (date_to is None):
        raise HTTPException(422, "Indica entrambe le date dell'intervallo.")
    if date_from and date_to and date_from > date_to:
        raise HTTPException(422, "La data finale precede quella iniziale.")
    try:
        begin = date_from.strftime("%Y%m%d") if date_from else None
        end = date_to.strftime("%Y%m%d") if date_to else None
        data = s["user"].assenze(begin, end)
        if not isinstance(data, dict):
            raise TypeError("La risposta delle assenze non è valida.")
        return data
    except (requests.RequestException, KeyError, ValueError, TypeError):
        log.exception("absences: errore nel recupero degli eventi")
        raise HTTPException(502, "ClasseViva non ha restituito dati validi per le assenze.")


@app.get("/api/absences/justifications/config")
def get_justification_config(request: Request):
    """Restituisce abilitazioni e causali per la giustificazione online."""
    s = current_session(request)
    try:
        data = s["user"].libretto_web_conf()
        if not isinstance(data, dict):
            raise TypeError("La configurazione delle giustificazioni non è valida.")
        return data
    except (requests.RequestException, KeyError, ValueError, TypeError):
        log.exception("absences: errore nel recupero della configurazione")
        raise HTTPException(502, "ClasseViva non ha restituito una configurazione valida.")


@app.get("/api/absences/justifications")
def get_justifications(request: Request):
    """Restituisce le giustificazioni registrate nel libretto web."""
    s = current_session(request)
    try:
        data = s["user"].libretto_web()
        if not isinstance(data, (dict, list)):
            raise TypeError("La risposta del libretto web non è valida.")
        return data
    except (requests.RequestException, KeyError, ValueError, TypeError):
        log.exception("absences: errore nel recupero delle giustificazioni")
        raise HTTPException(502, "ClasseViva non ha restituito dati validi per le giustificazioni.")


def validated_justification_body(body: JustificationIn) -> dict:
    if not body.causalCode.strip() or not body.reason.strip():
        raise HTTPException(422, "Causale e motivazione sono obbligatorie.")
    if body.dateEnd < body.dateStart:
        raise HTTPException(422, "La data finale precede quella iniziale.")
    if body.evtType != 0 and body.dateStart != body.dateEnd:
        raise HTTPException(422, "Ritardi e uscite devono riferirsi a un solo giorno.")
    if body.evtType != 0 and body.time is None:
        raise HTTPException(422, "L'orario è obbligatorio per ritardi e uscite.")
    payload = body.model_dump(mode="json", exclude_none=True)
    if body.evtType == 0:
        payload.pop("time", None)
        payload.pop("pickup", None)
    elif body.evtType == 1:
        payload.pop("pickup", None)
    else:
        payload["pickup"] = body.pickup
    return payload


def justification_refused(error: requests.RequestException, action: str) -> None:
    """Se ClasseViva rifiuta la richiesta (403, 400, 409, 422) lo dice chiaramente invece di un errore di rete.
    Risponde 422: non è un problema di connessione, quindi l'app non mostra "Impossibile connettersi al server"."""
    response = getattr(error, "response", None)
    status = getattr(response, "status_code", None)
    if status in (400, 403, 409, 422):
        log.warning("absences: ClasseViva ha rifiutato la richiesta (%s): HTTP %s", action, status)
    if status == 403:
        raise HTTPException(422, f"ClasseViva non permette di {action} questa giustificazione da questo account. "
                                 "Di solito la scuola la consente solo ai genitori o non l'ha attivata.")
    if status in (400, 409, 422):
        raise HTTPException(422, "ClasseViva ha rifiutato la richiesta: controlla date, causale e motivazione.")


@app.post("/api/absences/justifications")
def create_justification(body: JustificationIn, request: Request):
    """Crea una giustificazione per un'assenza, un ritardo o un'uscita."""
    s = current_session(request)
    payload = validated_justification_body(body)
    try:
        result = s["user"].crea_giustifica(payload)
        return result if result is not None else {"ok": True}
    except requests.HTTPError as error:
        justification_refused(error, "creare")
        log.exception("absences: ClasseViva ha rifiutato la richiesta (creare)")
        raise HTTPException(502, "ClasseViva non ha risposto correttamente. Riprova più tardi.")
    except (requests.RequestException, KeyError, ValueError, TypeError):
        log.exception("absences: errore nella creazione della giustificazione")
        raise HTTPException(502, "Impossibile creare la giustificazione. Riprova più tardi.")


@app.put("/api/absences/justifications/{evt_id}")
def update_justification(evt_id: str, body: JustificationIn, request: Request):
    """Modifica una giustificazione esistente."""
    s = current_session(request)
    if not re.fullmatch(r"[1-9][0-9]{0,29}", evt_id):
        raise HTTPException(422, "Id evento non valido.")
    payload = validated_justification_body(body)
    try:
        result = s["user"].modifica_giustifica(int(evt_id), payload)
        return result if result is not None else {"ok": True}
    except requests.HTTPError as error:
        justification_refused(error, "modificare")
        log.exception("absences: ClasseViva ha rifiutato la richiesta (modificare)")
        raise HTTPException(502, "ClasseViva non ha risposto correttamente. Riprova più tardi.")
    except (requests.RequestException, KeyError, ValueError, TypeError):
        log.exception("absences: errore nella modifica della giustificazione")
        raise HTTPException(502, "Impossibile modificare la giustificazione. Riprova più tardi.")


@app.delete("/api/absences/justifications/{evt_id}")
def delete_justification(evt_id: str, request: Request):
    """Elimina una giustificazione esistente."""
    s = current_session(request)
    if not re.fullmatch(r"[1-9][0-9]{0,29}", evt_id):
        raise HTTPException(422, "Id evento non valido.")
    try:
        result = s["user"].elimina_giustifica(int(evt_id))
        return result if result is not None else {"ok": True}
    except requests.HTTPError as error:
        justification_refused(error, "eliminare")
        log.exception("absences: ClasseViva ha rifiutato la richiesta (eliminare)")
        raise HTTPException(502, "ClasseViva non ha risposto correttamente. Riprova più tardi.")
    except (requests.RequestException, KeyError, ValueError, TypeError):
        log.exception("absences: errore nell'eliminazione della giustificazione")
        raise HTTPException(502, "Impossibile eliminare la giustificazione. Riprova più tardi.")


@app.get("/api/events")
def events(request: Request):
    """Restituisce tutti gli eventi dell'anno scolastico corrente.

    Agenda, compiti ed eventi manuali vengono unificati in un unico elenco e
    riutilizzati dalla home e dal calendario. La risposta viene memorizzata per dieci minuti;
    solleva HTTP 502 se il recupero da ClasseViva fallisce.
    """
    s = current_session(request)
    today = date.today()
    start, end = timetable.school_year_bounds(today)
    year = timetable.school_year(today)
    cached = s.get("events")
    if cached and cached["year"] == year and time.time() - cached["at"] < 600:
        return with_done(cached["data"], s["studentId"])
    try:
        subjects = load_subjects(s)
        names = subject_names(s)
        local_done = db.get_done_events(s["studentId"])
        found = build_events(s["user"], subjects, names, schedule_by_weekday(s),
                             since=start, until=end, include_ids=local_done)
        found.extend(build_manual_events(db.get_manual_events(s["studentId"]), names, since=start, until=end))
        migrate_done_homeworks(found, s["studentId"], s["user"])
        found = [event for event in found if start.isoformat() <= event["date"] <= end.isoformat()]
        found.sort(key=lambda event: (event["date"], event["subject"]))
        data = {"today": today.isoformat(), "start": start.isoformat(), "end": end.isoformat(),
                "events": overrides.apply(found, db.get_event_overrides(s["studentId"]))}
    except (requests.RequestException, KeyError, ValueError, TypeError):
        log.exception("events: errore nel recupero dei dati")
        raise HTTPException(502, "ClasseViva non ha restituito i dati. Riprova più tardi.")
    s["events"] = {"at": time.time(), "year": year, "data": data}
    return with_done(data, s["studentId"])


class KindIn(BaseModel):
    kind: Literal["verifica", "interrogazione"] | None   # None = "non è una prova"


class ManualEventIn(BaseModel):
    date: date
    subject_id: int
    event_type: Literal["compito", "commento", "verifica", "interrogazione"] = Field(alias="type")
    text: str | None = Field(default=None, max_length=500)
    repeat_weekdays: list[int] = Field(default_factory=list, max_length=7)
    repeat_until: date | None = None


@app.put("/api/events/{event_id}/kind")
def set_event_kind(event_id: str, body: KindIn, request: Request):
    """Salva la classificazione manuale di un evento e invalida le cache dipendenti.

    `body.kind` può indicare una verifica, un'interrogazione o `None` per
    escludere l'evento dalle prove. L'ID deve essere composto da 12 cifre
    esadecimali; in caso contrario viene restituito HTTP 422.
    """
    s = current_session(request)
    if not re.fullmatch(r"[0-9a-f]{12}", event_id):
        raise HTTPException(422, "Id evento non valido")
    db.set_event_override(s["studentId"], event_id, body.kind or "none")
    s.pop("events", None)      # la cache contiene il vecchio `kind`
    return {"ok": True}


class DoneIn(BaseModel):
    done: bool


@app.put("/api/events/{event_id}/done")
def set_event_done(event_id: str, body: DoneIn, request: Request):
    """Segna un compito su ClasseViva o salva localmente gli eventi non supportati.

    L'ID deve essere composto da 12 cifre esadecimali; un formato non valido
    produce HTTP 422. Lo stato viene associato all'utente autenticato.
    """
    s = current_session(request)
    if not re.fullmatch(r"[0-9a-f]{12}", event_id):
        raise HTTPException(422, "Id evento non valido")
    cached = s.get("events")
    event = next(
        (item for item in cached["data"]["events"] if item["id"] == event_id),
        None,
    ) if cached else None
    homework_id = event.get("homework_id") if event else None
    if isinstance(homework_id, int) and not isinstance(homework_id, bool) and homework_id > 0:
        try:
            mark_homework_done(s["user"], event, body.done)
            db.set_event_done(s["studentId"], event_id, False)
        except (requests.RequestException, KeyError, ValueError, TypeError):
            log.exception("events: errore nell'aggiornamento dello stato del compito")
            raise HTTPException(502, "Impossibile aggiornare il compito su ClasseViva. Riprova più tardi.")
    else:
        db.set_event_done(s["studentId"], event_id, body.done)
    return {"ok": True}


def manual_event_data(body: ManualEventIn, s: dict) -> dict:
    if any(day < 0 or day > 6 for day in body.repeat_weekdays):
        raise HTTPException(422, "Giorno della settimana non valido.")
    if len(set(body.repeat_weekdays)) != len(body.repeat_weekdays):
        raise HTTPException(422, "I giorni della settimana non possono essere duplicati.")
    if body.repeat_weekdays:
        if body.event_type != "interrogazione":
            raise HTTPException(422, "Solo le interrogazioni possono essere periodiche.")
        if body.repeat_until is None or body.repeat_until < body.date:
            raise HTTPException(422, "Indica una data finale uguale o successiva alla data iniziale.")
    elif body.repeat_until is not None:
        raise HTTPException(422, "La data finale richiede una ricorrenza.")
    try:
        subjects = load_subjects(s)
    except (requests.RequestException, KeyError, ValueError, TypeError):
        log.exception("manual-events: errore nel recupero delle materie")
        raise HTTPException(502, "Impossibile verificare la materia. Riprova più tardi.")
    if not any(isinstance(subject, dict) and subject.get("id") == body.subject_id for subject in subjects):
        raise HTTPException(422, "La materia selezionata non è valida.")
    return {
        "date": body.date.isoformat(),
        "subject_id": body.subject_id,
        "type": body.event_type,
        "text": body.text.strip() if body.text and body.text.strip() else "",
        "repeat_weekdays": sorted(body.repeat_weekdays),
        "repeat_until": body.repeat_until.isoformat() if body.repeat_until else None,
    }


@app.post("/api/manual-events")
def create_manual_event(body: ManualEventIn, request: Request):
    """Crea un evento manuale o un'interrogazione periodica."""
    s = current_session(request)
    event = manual_event_data(body, s)
    event_id = secrets.token_hex(12)
    db.create_manual_event(s["studentId"], event_id, event)
    s.pop("events", None)
    return {"id": event_id}


@app.put("/api/manual-events/{event_id}")
def update_manual_event(event_id: str, body: ManualEventIn, request: Request):
    """Modifica un evento manuale e tutte le sue occorrenze."""
    s = current_session(request)
    if not re.fullmatch(r"[a-f0-9]{24}", event_id):
        raise HTTPException(422, "Id evento non valido.")
    event = manual_event_data(body, s)
    if not db.update_manual_event(s["studentId"], event_id, event):
        raise HTTPException(404, "L'evento manuale non esiste.")
    s.pop("events", None)
    return {"ok": True}


@app.delete("/api/manual-events/{event_id}")
def remove_manual_event(event_id: str, request: Request):
    """Elimina un evento manuale e tutte le sue occorrenze."""
    s = current_session(request)
    if not re.fullmatch(r"[a-f0-9]{24}", event_id):
        raise HTTPException(422, "Id evento non valido.")
    if not db.delete_manual_event(s["studentId"], event_id):
        raise HTTPException(404, "L'evento manuale non esiste.")
    s.pop("events", None)
    return {"ok": True}


@app.get("/api/grades")
def get_grades(request: Request):
    """Restituisce voti grezzi e medie annuali/per periodo."""
    s = current_session(request)
    cached = s.get("grades")
    if not cached or time.time() - cached["at"] >= 600:
        try:
            response = s["user"].voti()
            raw_grades = response["grades"]
            if not isinstance(raw_grades, list):
                raise TypeError("La lista dei voti non è valida.")
        except (requests.RequestException, KeyError, ValueError, TypeError):
            log.exception("grades: errore nel recupero dei voti")
            raise HTTPException(502, "ClasseViva non ha restituito i dati dei voti. Riprova più tardi.")
        s["grades"] = {"at": time.time(), "data": raw_grades}
        cached = s["grades"]

    options = db.get_options(s["studentId"])
    average_mode = options.get("grade_average_mode", grades.DEFAULT_AVERAGE_MODE)
    if average_mode not in grades.AVERAGE_MODES:
        average_mode = grades.DEFAULT_AVERAGE_MODE
    try:
        return grades.build_grade_data(
            cached["data"], average_mode,
            options.get("subject_config", {}), timetable.short_names(),
        )
    except (KeyError, TypeError, ValueError):
        log.exception("grades: errore nella normalizzazione dei voti")
        raise HTTPException(502, "ClasseViva non ha restituito dati dei voti validi.")


@app.get("/api/lessons")
def get_lessons(request: Request):
    """Restituisce le lezioni registrate nell'anno scolastico corrente."""
    s = current_session(request)
    today = date.today()
    start, end = timetable.school_year_bounds(today)
    year = timetable.school_year(today)
    cached = s.get("lessons")
    if cached and cached["year"] == year and time.time() - cached["at"] < 600:
        return cached["data"]
    try:
        response = s["user"].lezioni(start.strftime("%Y%m%d"), end.strftime("%Y%m%d"))
        lessons = response["lessons"]
        if not isinstance(lessons, list) or not all(isinstance(item, dict) for item in lessons):
            raise TypeError("La lista delle lezioni non è valida.")
    except (requests.RequestException, KeyError, ValueError, TypeError):
        log.exception("lessons: errore nel recupero delle lezioni")
        raise HTTPException(502, "ClasseViva non ha restituito i dati delle lezioni. Riprova più tardi.")
    data = {"start": start.isoformat(), "end": end.isoformat(), "lessons": lessons}
    s["lessons"] = {"at": time.time(), "year": year, "data": data}
    return data


_subjects_lock = threading.Lock()


def load_subjects(s: dict) -> list[dict]:
    """Carica le materie di ClasseViva una sola volta per sessione.

    Il lock coordina le richieste concorrenti, ad esempio quelle simultanee di
    `/api/events` e `/api/timetable`, così non partono più caricamenti remoti.
    Il risultato viene conservato nel record della sessione.
    """
    with _subjects_lock:
        if "subjects" not in s:
            s["subjects"] = s["user"].subjects()["subjects"]
    return s["subjects"]


@app.get("/api/subjects")
def get_subjects(request: Request):
    """Restituisce le materie con nomi, docenti e colori configurati."""
    s = current_session(request)
    try:
        subjects = load_subjects(s)
        config = db.get_options(s["studentId"]).get("subject_config", {})
        names = subject_names(s)
        return {
            "subjects": [
                {
                    "id": subject["id"],
                    "name": names[subject["id"]],
                    "original_name": subject["description"],
                    "teachers": [
                        teacher["teacherName"] for teacher in subject.get("teachers", [])
                        if teacher.get("teacherName")
                    ],
                    "color": _resolve_subject_color(
                        (config.get(str(subject["id"])) or {}).get("color"),
                        config,
                    ),
                }
                for subject in subjects
            ]
        }
    except (requests.RequestException, KeyError, ValueError, TypeError):
        log.exception("subjects: errore nel recupero delle materie")
        raise HTTPException(502, "ClasseViva non ha restituito le materie. Riprova più tardi.")


def load_lessons(user, today: date) -> list[dict]:
    """Recupera le lezioni dall'inizio del periodo utile fino a `today`.

    Divide l'intervallo in richieste di circa un mese, usa il formato data
    richiesto dal wrapper ClasseViva e rimuove eventuali duplicati tramite
    l'identificativo dell'evento.
    """
    start, lessons, seen = timetable.lookback_start(today), [], set()
    while start <= today:
        end = min(start + timedelta(days=30), today)
        # il wrapper vuole le date come stringhe YYYYMMDD
        for l in user.lezioni(start.strftime("%Y%m%d"), end.strftime("%Y%m%d"))["lessons"]:
            if l.get("evtId") not in seen:
                seen.add(l.get("evtId"))
                lessons.append(l)
        start = end + timedelta(days=1)
    return lessons


@app.get("/api/setup/timetable")
def setup_timetable(request: Request):
    """Genera una proposta di orario da sottoporre alla verifica dell'utente.

    Riutilizza per dieci minuti il risultato già calcolato nella sessione;
    altrimenti carica materie e lezioni, rileva l'orario e arricchisce le materie
    con nomi suggeriti, indicazioni di laboratorio e docenti. Solleva HTTP 502
    se il recupero dei dati da ClasseViva fallisce.
    """
    s = current_session(request)
    cached = s.get("setup")
    if cached and time.time() - cached["at"] < 600:
        return cached["data"]
    today = date.today()
    try:
        subjects = load_subjects(s)
        lessons = load_lessons(s["user"], today)
    except (requests.RequestException, KeyError, ValueError, TypeError):
        log.exception("setup: errore nel recupero di materie/lezioni")
        raise HTTPException(502, "ClasseViva non ha restituito i dati. Riprova più tardi.")
    data = timetable.detect(lessons, subjects, today)
    # materie per il menu a tendina, con i docenti per ordinarle in modo utile
    names = timetable.short_names()
    data["subjects"] = [
        {"id": x["id"], "name": x["description"],
         "short": timetable.default_name(x["description"], names),   # nome proposto
         "lab": x["id"] in data["lab_subjects"],                      # laboratorio suggerito
         "teachers": [t["teacherName"] for t in x.get("teachers", [])]}
        for x in subjects
    ]
    s["setup"] = {"at": time.time(), "data": data}
    return data


@app.get("/api/timetable")
def get_timetable(request: Request):
    """Restituisce l'orario dell'anno corrente arricchito con le preferenze utente.

    Include configurazione delle materie, nomi da mostrare e un'etichetta pronta
    per ogni ora, con il prefisso del laboratorio quando necessario. Se l'orario
    non è ancora configurato solleva HTTP 404; se ClasseViva non è disponibile,
    ricava i nomi dai dati già salvati.
    """
    s = current_session(request)
    saved = db.get_timetable(s["studentId"], timetable.school_year(date.today()))
    if saved is None:
        raise HTTPException(404, "Orario non ancora configurato.")
    options = db.get_options(s["studentId"])
    saved["subjects"] = options.get("subject_config", {})
    saved["rooms_enabled"] = bool(options.get("rooms_enabled"))   # l'orario cambia aula a ogni ora
    # nome da mostrare per ogni materia (id -> nome)
    try:
        saved["names"] = {str(k): v for k, v in subject_names(s).items()}
    except (requests.RequestException, KeyError, ValueError, TypeError):
        log.exception("timetable: errore nel recupero delle materie, uso i nomi salvati nell'orario")
        short = timetable.short_names()
        custom = saved["subjects"]
        saved["names"] = {
            str(c["subject_id"]): (custom.get(str(c["subject_id"])) or {}).get("name")
            or timetable.default_name(c["subject"], short)
            for c in saved.get("cells", []) if c.get("subject_id") is not None
        }
    # etichetta già pronta per ogni ora ("Matematica", "Lab TPSIT"): il frontend non ricostruisce nulla
    for c in saved.get("cells", []):
        name = saved["names"].get(str(c.get("subject_id"))) or c.get("subject") or "Lezione"
        c["label"] = f"Lab {name}" if c.get("lab") else name
    return saved


@app.post("/api/setup")
def save_setup(body: SetupIn, request: Request):
    """Convalida e salva insieme le preferenze delle materie e l'orario.

    Verifica i dati rispetto alle materie ClasseViva, poi li scrive in una
    transazione per l'anno scolastico corrente. In caso di dati non validi
    restituisce HTTP 422; dopo il salvataggio invalida le cache di setup, eventi
    e calendario che dipendono dalla configurazione.
    """
    s = current_session(request)
    try:
        subjects = load_subjects(s)
    except (requests.RequestException, KeyError, ValueError, TypeError):
        log.exception("setup: errore nel recupero delle materie")
        raise HTTPException(502, "ClasseViva non ha restituito i dati. Riprova più tardi.")
    try:
        config, cells = timetable.validate_setup(
            {sid: c.model_dump() for sid, c in body.subjects.items()},
            [c.model_dump() for c in body.cells], subjects)
    except ValueError as e:
        raise HTTPException(422, str(e))
    year = timetable.school_year(date.today())
    patch = {"subject_config": config, "color_settings_configured": True}
    if body.rooms_enabled is not None:
        patch["rooms_enabled"] = body.rooms_enabled
    with me_state_lock:
        db.save_setup(s["studentId"], year, {"version": 1, "cells": cells}, patch)
        state = me_state_cache.get(s["studentId"])
        if state is not None:
            state["options"] = {**state["options"], **patch}
            state["timetables"][year] = True
    s.pop("setup", None)
    s.pop("events", None)   # gli eventi dipendono dall'orario
    s.pop("calendars", None)
    return {"school_year": year, "cells": len(cells)}


@app.put("/api/subjects")
def save_subjects(body: SubjectsIn, request: Request):
    """Convalida e salva le preferenze delle materie senza modificare l'orario."""
    s = current_session(request)
    try:
        subjects = load_subjects(s)
    except (requests.RequestException, KeyError, ValueError, TypeError):
        log.exception("subjects: errore nel recupero delle materie")
        raise HTTPException(502, "ClasseViva non ha restituito i dati. Riprova più tardi.")
    try:
        config, _ = timetable.validate_setup(
            {sid: subject.model_dump() for sid, subject in body.subjects.items()}, [], subjects)
    except ValueError as e:
        raise HTTPException(422, str(e))
    with me_state_lock:
        options = db.update_options(s["studentId"], {"subject_config": config, "color_settings_configured": True})
        update_me_state(s["studentId"], options=options)
    s.pop("events", None)
    s.pop("calendars", None)
    return {"subjects": len(config)}


@app.put("/api/settings/color-prompt-dismissed")
def dismiss_color_prompt(request: Request):
    """Memorizza che l'utente preferisce configurare i colori più tardi."""
    s = current_session(request)
    with me_state_lock:
        options = db.update_options(s["studentId"], {"color_setup_dismissed": True})
        update_me_state(s["studentId"], options=options)
    return {"ok": True}


@app.put("/api/settings/grade-average-mode")
def set_grade_average_mode(body: GradeAverageModeIn, request: Request):
    """Memorizza la modalità di calcolo della media mostrata."""
    s = current_session(request)
    with me_state_lock:
        options = db.update_options(s["studentId"], {"grade_average_mode": body.mode})
        update_me_state(s["studentId"], options=options)
    return {"grade_average_mode": body.mode}


@app.put("/api/settings/rooms")
def set_rooms_enabled(body: RoomsIn, request: Request):
    """Attiva o disattiva la visualizzazione dell'aula di ogni ora (le aule già inserite restano salvate)."""
    s = current_session(request)
    with me_state_lock:
        options = db.update_options(s["studentId"], {"rooms_enabled": body.enabled})
        update_me_state(s["studentId"], options=options)
    return {"rooms_enabled": body.enabled}


@app.put("/api/settings/theme")
def set_theme(body: ThemeIn, request: Request):
    """Memorizza il tema (aspetto chiaro/scuro/automatico e colore principale)."""
    s = current_session(request)
    theme = {"mode": body.mode, "accent": body.accent}
    with me_state_lock:
        options = db.update_options(s["studentId"], {"theme": theme})
        update_me_state(s["studentId"], options=options)
    return theme


@app.post("/api/feedback")
def send_feedback(body: FeedbackIn, request: Request):
    """Inoltra il feedback a Telegram senza includere dati dell'account."""
    token = os.getenv("BV_TELEGRAM_BOT_TOKEN")
    chat_id = os.getenv("BV_TELEGRAM_CHAT_ID")
    if not token or not chat_id:
        raise HTTPException(503, "Invio feedback non disponibile.")

    message = body.message.strip()
    if not message:
        raise HTTPException(422, "Il feedback non può essere vuoto.")

    s = current_session(request)
    check_feedback(s["username"])

    try:
        telegram_response = requests.post(
            f"https://api.telegram.org/bot{token}/sendMessage",
            json={"chat_id": chat_id, "text": f"Nuovo feedback BetterViva:\n\n{message}\n\n{s['name']}"},
            timeout=10,
        )
        telegram_response.raise_for_status()
        telegram_data = telegram_response.json()
        if not isinstance(telegram_data, dict) or telegram_data.get("ok") is not True:
            raise ValueError("Telegram ha rifiutato il messaggio.")
    except (requests.RequestException, ValueError) as error:
        log.warning("Telegram feedback delivery failed (%s).", type(error).__name__)
        raise HTTPException(502, "Impossibile inviare il feedback. Riprova più tardi.")

    return {"ok": True}


@app.post("/api/logout")
async def logout(request: Request, response: Response):
    """Chiude la sessione corrente e rimuove il cookie dal browser.

    Se si tratta della sessione di prova, elimina anche i dati dell'utente di
    test dal database. Restituisce `{"ok": true}` al termine.
    """
    if current_session(request)["studentId"] == "testuser":
        with me_state_lock:
            db.delete_user("testuser")
            me_state_cache.pop("testuser", None)
    sessions.pop(request.cookies.get(COOKIE), None)
    response.delete_cookie(COOKIE)
    
    return {"ok": True}


def clean_news_item(raw: object) -> dict | None:
    """Valida una voce di news.json; restituisce None se non è utilizzabile."""
    if not isinstance(raw, dict):
        return None
    item_id = raw.get("id")
    if not isinstance(item_id, str) or not NEWS_ID.match(item_id):
        return None

    def short(key: str, limit: int) -> str:
        value = raw.get(key)
        return value.strip()[:limit] if isinstance(value, str) else ""

    def day(key: str) -> str:
        value = raw.get(key)
        return value if isinstance(value, str) and NEWS_DAY.match(value) else ""

    content = raw.get("content", "")
    if isinstance(content, list):  # comodo da scrivere a mano: una riga per elemento
        content = "\n".join(row for row in content if isinstance(row, str))
    return {
        "id": item_id,
        "type": "announcement" if raw.get("type") == "announcement" else "update",
        "title": short("title", 120),
        "subtitle": short("subtitle", 200),
        "date": day("date"),
        "expires": day("expires"),
        "format": "html" if raw.get("format") == "html" else "markdown",
        "content": content.strip()[:20000] if isinstance(content, str) else "",
    }


@app.get("/api/news")
def get_news():
    """Novità e comunicazioni di BetterViva, lette da news/news.json (pubblico, senza login).

    Il file viene riletto solo quando cambia; le voci scadute (`expires`) non vengono inviate.
    Se il file manca o è rotto risponde con l'ultimo contenuto valido (o con l'elenco vuoto).
    """
    try:
        mtime = NEWS_FILE.stat().st_mtime
    except OSError:
        return {"items": []}
    if news_cache["mtime"] != mtime:
        try:
            data = json.loads(NEWS_FILE.read_text(encoding="utf-8"))
            raw_items = data.get("items") if isinstance(data, dict) else None
            if not isinstance(raw_items, list):
                raise ValueError("`items` deve essere una lista")
        except (OSError, ValueError):
            log.exception("news/news.json non è leggibile")
            return {"items": news_cache["items"]}
        news_cache["items"] = [i for i in map(clean_news_item, raw_items[:NEWS_MAX_ITEMS]) if i]
        news_cache["mtime"] = mtime
    today = date.today().isoformat()
    return {"items": [i for i in news_cache["items"] if not i["expires"] or i["expires"] >= today]}


# ---------- Analitica anonima (vedi analytics.py) ----------

@app.post("/api/a", status_code=204)
def analytics_collect(body: analytics.AnalyticsIn, request: Request):
    """Riceve un invio di analitica. Senza sessione, senza cookie e senza salvare IP o user agent."""
    if not analytics.allow(client_ip(request)):
        raise HTTPException(429, "Troppe richieste.")
    try:
        analytics.record(body)
    except Exception:   # l'analitica non deve mai disturbare l'app
        log.warning("analytics: scrittura non riuscita", exc_info=True)
    return Response(status_code=204)


ADMIN_DIR = Path(__file__).parent / "admin"
ADMIN_ASSETS = {"admin.js": "application/javascript", "admin.css": "text/css"}


@app.get("/admin/stats", include_in_schema=False)
def admin_page(request: Request):
    analytics.admin_auth(request)
    return FileResponse(ADMIN_DIR / "index.html")


@app.get("/admin/assets/{name}", include_in_schema=False)
def admin_asset(name: str, request: Request):
    analytics.admin_auth(request)
    if name not in ADMIN_ASSETS:
        raise HTTPException(404, "Non trovato")
    return FileResponse(ADMIN_DIR / name, media_type=ADMIN_ASSETS[name])


@app.get("/admin/api/texts", include_in_schema=False)
def admin_texts(request: Request, filter: str = Query("all", max_length=12), q: str = Query("", max_length=60),
                source: str = Query("all", max_length=16), format: str = Query("json", pattern="^(json|csv)$")):
    analytics.admin_auth(request)
    if format == "csv":
        return PlainTextResponse(analytics.texts_csv(filter, q, source), media_type="text/csv; charset=utf-8",
                                 headers={"Content-Disposition": 'attachment; filename="testi.csv"'})
    return analytics.texts(filter, q, 200, source)


@app.get("/admin/api/subjects", include_in_schema=False)
def admin_subjects(request: Request, q: str = Query("", max_length=60)):
    analytics.admin_auth(request)
    return analytics.subjects_stats(q)


@app.get("/admin/api/{section}", include_in_schema=False)
def admin_section(section: str, request: Request, start: str | None = Query(None, alias="from"),
                  to: str | None = None):
    analytics.admin_auth(request)
    handler = analytics.SECTIONS.get(section)
    if not handler:
        raise HTTPException(404, "Sezione sconosciuta")
    return handler(start, to)


@app.post("/admin/api/purge", include_in_schema=False)
def admin_purge(request: Request):
    analytics.admin_auth(request)
    if request.headers.get("x-requested-with") != "bv-admin":     # blocca le richieste da altri siti (CSRF)
        raise HTTPException(403, "Richiesta non valida")
    return {"removed": analytics.purge_texts()}


@app.get("/")
async def index():
    """Serve il documento HTML principale dell'applicazione web."""
    return FileResponse(STATIC / "index.html")


@app.get("/sw.js", include_in_schema=False)
async def service_worker():
    """Serve il service worker dalla radice per abilitarne il controllo sul sito.

    Disabilita la cache HTTP del file così il browser può ricevere rapidamente
    gli aggiornamenti del service worker.
    """
    # dalla radice, così controlla tutto il sito; senza cache, così gli aggiornamenti arrivano subito
    return FileResponse(STATIC / "sw.js", media_type="application/javascript",
                        headers={"Cache-Control": "no-cache"})


app.mount("/static", StaticFiles(directory=STATIC), name="static")
