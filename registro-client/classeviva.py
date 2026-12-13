import requests  # Libreria per effettuare richieste HTTP
import json      # Libreria per lavorare con dati JSON
from datetime import date, datetime
from urllib.parse import quote, urlsplit
apiUrl = "https://web.spaggiari.eu/rest/v1"  # URL base dell'API ClasseViva
headers = {
    "content-type": "application/json",  # Specifica il tipo di contenuto delle richieste
    "Z-Dev-ApiKey": "zoo8Ahy>3thoghoh3To^jai8",   # Chiave API richiesta dal servizio
    "User-Agent": "cvvf/5.12.8/android"  # User-Agent richiesto dall'API
}


class ProfileSelectionError(RuntimeError):
    """Raised when the account does not contain a valid student profile."""


class WrongCredentialsError(ValueError):
    """Spaggiari ha rifiutato le credenziali (conta nel suo contatore di tentativi falliti)."""


def login_only(username: str, password: str) -> bool:
    """Fa solo la POST di login, senza le chiamate successive di `Utente`.

    Serve a eseguire un login riuscito che azzera il contatore di tentativi
    falliti di Spaggiari per l'IP del server. Restituisce True se il login è
    riuscito; solleva `requests.RequestException` in caso di errore di rete.
    """
    body = json.dumps({"ident": None, "pass": password, "uid": username})
    req = requests.post(apiUrl + "/auth/login", data=body, headers=headers, timeout=15)
    return req.ok and "WrongCredentials" not in req.text and "token" in req.text


class Utente:
    def __init__(self, username: str = "", password: str = ""):
        # Controlla che username e password siano forniti
        if username == "" or password == "":
            raise ValueError("Username and password cannot be empty.")
        self.username = username  # la password NON viene conservata
        endpoint = apiUrl + "/auth/login"  # Endpoint per il login
        body = json.dumps({
            "ident": None,
            "pass": password,
            "uid": self.username
        })
        # Effettua una richiesta POST all'endpoint di login con le credenziali fornite
        req = requests.post(endpoint, data=body, headers=headers, timeout=15)
        if "WrongCredentials" in req.text:
            raise WrongCredentialsError("Wrong username or password.")
        self.login = json.loads(req.text)  # Salva la risposta del login
        # Header propri di questa istanza, senza toccare quello globale (condiviso tra utenti)
        self.headers = {**headers, "Z-Auth-Token": self.login["token"]}
        self.whoami_data = self.whoami()
        student_id = self.whoami_data.get("id")
        if not (
            (isinstance(student_id, int) and not isinstance(student_id, bool))
            or (isinstance(student_id, str) and student_id.isdigit())
        ):
            raise ProfileSelectionError("ClasseViva non ha restituito un ID studente valido in whoami.")
        self.login["studentId"] = str(student_id)
        if not self.login.get("firstName"):
            self.login["firstName"] = self.whoami_data.get("nome", "")
        if not self.login.get("lastName"):
            self.login["lastName"] = self.whoami_data.get("cognome", "")
    
    def portfolio(self):
        # Restituisce gli account collegati al login.
        endpoint = apiUrl + "/xauth/myportfolio"
        response = requests.get(endpoint, headers=self.headers)
        response.raise_for_status()
        return json.loads(response.text)

    def whoami(self):
        endpoint = apiUrl + "/misc/whoami"
        response = requests.get(endpoint, headers=self.headers)
        response.raise_for_status()
        profile = response.json()
        if not isinstance(profile, dict):
            raise ProfileSelectionError("ClasseViva ha restituito un profilo utente non valido.")
        return profile

    def subjects(self):
        endpoint = apiUrl + f"/students/{self.login['studentId']}/subjects"
        response = requests.get(endpoint, headers=self.headers)
        response.raise_for_status()
        return json.loads(response.text)

    def agenda(self, begin: str, end: str = ""):
        # Recupera l'agenda tra due date (o una sola se end non è fornito)
        if end == "":
            end = begin
        endpoint = apiUrl + f"/students/{self.login['studentId']}/agendav2/all/{begin}/{end}"
        response = requests.get(endpoint, headers=self.headers)
        response.raise_for_status()
        return json.loads(response.text)

    def homeworks(self, begin: str, end: str = "", date_field: str | None = "assignmentDate"):
        # Filtra localmente i compiti per data (formato YYYYMMDD)
        if end == "":
            end = begin
        begin_date = datetime.strptime(begin, "%Y%m%d").date()
        end_date = datetime.strptime(end, "%Y%m%d").date()
        endpoint = apiUrl + f"/students/{self.login['studentId']}/homeworks/index"
        response = requests.get(endpoint, headers=self.headers)
        response.raise_for_status()
        homeworks = json.loads(response.text)
        if date_field is None:
            return homeworks
        homeworks["items"] = [
            homework for homework in homeworks["items"]
            if homework.get(date_field)
            and begin_date <= date.fromisoformat(homework[date_field]) <= end_date
        ]
        return homeworks

    def segna_compito_svolto(self, evt_id: int, done: bool):
        endpoint = apiUrl + (
            f"/students/{self.login['studentId']}/homeworks/"
            f"setHomeworkMarkedDone/NEWDC/{evt_id}"
        )
        response = requests.post(
            endpoint,
            json={"homeworkMarkedDone": done},
            headers=self.headers,
            timeout=15,
        )
        response.raise_for_status()
        return response.json()



    def assenze(self, begin: str | None = None, end: str | None = None):
        # Recupera i dettagli delle assenze, eventualmente in un intervallo.
        endpoint = apiUrl + f"/students/{self.login['studentId']}/absences/details/"
        if begin is not None and end is not None:
            endpoint += f"{begin}/{end}"
        response = requests.get(endpoint, headers=self.headers, timeout=15)
        response.raise_for_status()
        return response.json()

    def libretto_web_conf(self):
        endpoint = apiUrl + f"/students/{self.login['studentId']}/absences/librettowebconf"
        response = requests.get(endpoint, headers=self.headers, timeout=15)
        response.raise_for_status()
        return response.json()

    def libretto_web(self):
        endpoint = apiUrl + f"/students/{self.login['studentId']}/absences/librettoweb"
        response = requests.get(endpoint, headers=self.headers, timeout=15)
        response.raise_for_status()
        return response.json()

    @staticmethod
    def _json_or_none(response):
        return response.json() if response.content else None

    def crea_giustifica(self, body: dict):
        endpoint = apiUrl + f"/students/{self.login['studentId']}/absences/librettoweb"
        response = requests.post(endpoint, json=body, headers=self.headers, timeout=15)
        response.raise_for_status()
        return self._json_or_none(response)

    def modifica_giustifica(self, evt_id: int, body: dict):
        endpoint = apiUrl + f"/students/{self.login['studentId']}/absences/librettoweb/{evt_id}"
        response = requests.put(endpoint, json=body, headers=self.headers, timeout=15)
        response.raise_for_status()
        return self._json_or_none(response)

    def elimina_giustifica(self, evt_id: int):
        endpoint = apiUrl + f"/students/{self.login['studentId']}/absences/librettoweb/{evt_id}"
        response = requests.delete(endpoint, headers=self.headers, timeout=15)
        response.raise_for_status()
        return self._json_or_none(response)

    def didattica(self, contentId: str = ""):
        # Recupera i materiali didattici, opzionalmente un contenuto specifico
        endpoint = apiUrl + f"/students/{self.login['studentId']}/didactics"
        if contentId:
            endpoint = endpoint + "/item/" + contentId
        response = requests.get(endpoint, headers=self.headers)
        response.raise_for_status()
        return json.loads(response.text)


    def bacheca(self):
        # Recupera i messaggi della bacheca
        endpoint = apiUrl + f"/students/{self.login['studentId']}/noticeboard"
        response = requests.get(endpoint, headers=self.headers, timeout=15)
        response.raise_for_status()
        return json.loads(response.text)

    def leggiAvviso(self, evtCode: str, pubId: int, reply: dict | None = None):
        endpoint = apiUrl + (
            f"/students/{self.login['studentId']}/noticeboard/read/"
            f"{quote(evtCode, safe='')}/{pubId}/101"
        )
        if reply is None:
            response = requests.post(
                endpoint, data="", headers={
                    **self.headers,
                    "content-type": "application/x-www-form-urlencoded",
                }, timeout=15,
            )
        else:
            # Body: solo join, text, file, sign (i campi repl* esistono solo nella risposta).
            response = requests.post(endpoint, json=reply, headers=self.headers, timeout=15)
        response.raise_for_status()
        return response.json()

    @staticmethod
    def _download(endpoint: str, headers: dict) -> bytes:
        response = requests.get(endpoint, headers=headers, allow_redirects=False, timeout=30)
        if response.status_code in (301, 302, 303, 307, 308):
            location = response.headers.get("Location")
            if not location or urlsplit(location).hostname != "cdndoc.spaggiari.eu":
                raise ValueError("URL di download non valido.")
            response = requests.get(location, timeout=30)
        response.raise_for_status()
        return response.content

    def downloadAttachment(self, pubId: int, attachmentIndex: int, evtCode: str = "CF"):
        # Scarica un allegato dalla bacheca
        endpoint = apiUrl + (
            f"/students/{self.login['studentId']}/noticeboard/attach/"
            f"{quote(evtCode, safe='')}/{pubId}/{attachmentIndex}"
        )
        return self._download(endpoint, self.headers)

    def libri(self):
        # Recupera i libri scolastici associati allo studente
        endpoint = apiUrl + f"/students/{self.login['studentId']}/schoolbooks/index"
        response = requests.get(endpoint, headers=self.headers)
        response.raise_for_status()
        return json.loads(response.text)

    def card(self):
        # Scheda dello studente: contiene i dati della scuola (usati solo per l'analitica anonima)
        endpoint = apiUrl + f"/students/{self.login['studentId']}/card"
        response = requests.get(endpoint, headers=self.headers, timeout=15)
        response.raise_for_status()
        return json.loads(response.text)

    def voti(self):
        # Recupera i voti dello studente
        endpoint = apiUrl + f"/students/{self.login['studentId']}/grades26"
        response = requests.get(endpoint, headers=self.headers, timeout=15)
        response.raise_for_status()
        return json.loads(response.text)

    def note(self):
        # Recupera le note, raggruppate per tipo:
        # NTTE Annotazione del docente
        # NTCL Nota disciplinare
        # NTWN Richiamo
        # NTST Sanzione disciplinare
        # Il testo delle note non ancora lette è "...": va aperta con leggiNota().
        endpoint = apiUrl + f"/students/{self.login['studentId']}/notes/all/"
        response = requests.get(endpoint, headers=self.headers, timeout=15)
        response.raise_for_status()
        return json.loads(response.text)

    def leggiNota(self, evtCode: str, evtId: int):
        # Apre una nota: il docente vedrà che è stata letta. Restituisce il testo completo.
        endpoint = apiUrl + (
            f"/students/{self.login['studentId']}/notes/"
            f"{quote(evtCode, safe='')}/read/{evtId}"
        )
        response = requests.post(
            endpoint, data="", headers={
                **self.headers,
                "content-type": "application/x-www-form-urlencoded",
            }, timeout=15,
        )
        response.raise_for_status()
        return response.json()

    def periodi(self):
        # Recupera i periodi scolastici
        endpoint = apiUrl + f"/students/{self.login['studentId']}/periods"
        response = requests.get(endpoint, headers=self.headers)
        response.raise_for_status()
        return json.loads(response.text)

    def materie(self):
        # Recupera le materie dello studente
        endpoint = apiUrl + f"/students/{self.login['studentId']}/subjects"
        response = requests.get(endpoint, headers=self.headers)
        response.raise_for_status()
        return json.loads(response.text)

    def documenti(self):
        # Recupera i documenti associati allo studente
        endpoint = apiUrl + f"/students/{self.login['studentId']}/documents"
        response = requests.post(endpoint, headers=self.headers)
        response.raise_for_status()
        return json.loads(response.text)

    def lezioni(self, begin: str, end: str = ""):
        # Recupera le lezioni tra due date (o una sola se end non è fornito)
        if end == "":
            end = begin
        endpoint = apiUrl + f"/students/{self.login['studentId']}/lessons/{begin}/{end}"
        response = requests.get(endpoint, headers=self.headers)
        response.raise_for_status()
        lessons = json.loads(response.text)
        lessons["lessons"].sort(key=lambda e: e["evtHPos"])
        return lessons
