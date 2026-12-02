import base64
import hashlib
import logging
import os
import re
import secrets
import tempfile
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

import httpx

# Authorized storage links contain short-lived credentials in their query strings.
logging.getLogger("httpx").setLevel(logging.WARNING)

PRODUCTION = "https://em-web-production.up.railway.app"
ORIGIN = os.environ.get("EM_REPORTS_URL", PRODUCTION).rstrip("/")
LOCAL = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "EM" / "Relatorios"
# Loopback HTTP is reserved for the isolated integration tests.
if ORIGIN != PRODUCTION:
    isolated = re.fullmatch(r"http://127\.0\.0\.1:(\d{4,5})", ORIGIN)
    directory = os.environ.get("EM_REPORTS_TEST_HOME")
    if not isolated or not directory:
        raise RuntimeError("O endereço precisa ser o portal EM ou o ambiente isolado no loopback.")
    LOCAL = Path(directory).resolve()
    TOKEN_FILE = LOCAL / f"sessao-teste-{isolated.group(1)}.bin"
else:
    TOKEN_FILE = LOCAL / "sessao.bin"
API = ORIGIN + "/api/reports/mcp"
PAIR_WINDOW_SECONDS = 15 * 60
_pair_lock = threading.Lock()
_pair_thread = None
_pair_cancel = None
_pair_error = None


def sha(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


def encoded(content: bytes) -> str:
    return base64.b64encode(content).decode("ascii")


def bounded(response, limit):
    if response.headers.get("content-length", "").isdigit() and int(response.headers["content-length"]) > limit:
        raise ValueError("O arquivo excede o limite de tamanho.")
    output = bytearray()
    for chunk in response.iter_bytes():
        if len(output) + len(chunk) > limit:
            raise ValueError("O arquivo excede o limite de tamanho.")
        output.extend(chunk)
    return bytes(output)


def secure_write(path: Path, content: bytes):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        temp.write(content)
        name = Path(temp.name)
    try:
        name.replace(path)
    finally:
        name.unlink(missing_ok=True)


def read_token():
    import win32crypt
    with _pair_lock:
        if _pair_thread and _pair_thread.is_alive() and not _pair_cancel.is_set():
            raise ValueError("Aguardando autorização Microsoft na aba de conexão ao EM.")
        if _pair_error:
            raise ValueError(_pair_error)
    try:
        return win32crypt.CryptUnprotectData(TOKEN_FILE.read_bytes(), None, None, None, 1)[1].decode("ascii")
    except Exception:
        raise ValueError("Execute conectar_em para autenticar sua sessão Microsoft.") from None


def clear_token():
    global _pair_error
    with _pair_lock:
        if _pair_cancel:
            _pair_cancel.set()
        _pair_error = None
        TOKEN_FILE.unlink(missing_ok=True)


def start_connect():
    global _pair_thread, _pair_cancel, _pair_error

    def pair(cancel):
        global _pair_error
        try:
            connect(cancel=cancel)
        except Exception as error:
            with _pair_lock:
                if not cancel.is_set():
                    _pair_error = str(error) if isinstance(error, ValueError) else "Falha ao iniciar a autorização Microsoft."

    with _pair_lock:
        if not _pair_thread or not _pair_thread.is_alive() or _pair_cancel.is_set():
            _pair_cancel = threading.Event()
            _pair_error = None
            _pair_thread = threading.Thread(target=pair, args=(_pair_cancel,), daemon=True)
            _pair_thread.start()
    return {"status": "aguardando_autorizacao", "validade_minutos": PAIR_WINDOW_SECONDS // 60}


def connect(open_browser=webbrowser.open, *, cancel=None):
    import win32crypt
    cancel = cancel if cancel is not None else threading.Event()

    verifier = secrets.token_urlsafe(32)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).decode().rstrip("=")
    state = secrets.token_urlsafe(32)
    code = None

    class Callback(BaseHTTPRequestHandler):
        def setup(self):
            super().setup()
            self.connection.settimeout(3)

        def log_message(self, *_args):
            pass

        def do_GET(self):
            nonlocal code
            target = urlsplit(self.path)
            params = parse_qs(target.query)
            candidate = params.get("code", [""])[0]
            accepted = (target.path == "/em-report-mcp" and self.headers.get("Host") == f"127.0.0.1:{self.server.server_port}"
                        and params.get("state") == [state] and re.fullmatch(r"[A-Za-z0-9_-]{43}", candidate))
            self.send_response(200 if accepted else 400)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.end_headers()
            if accepted:
                code = candidate
                self.wfile.write("Autorização recebida. Volte ao seu assistente.".encode())
            else:
                self.wfile.write(b"Pedido de autorizacao invalido.")

    with HTTPServer(("127.0.0.1", 0), Callback) as server:
        parameters = urlencode({"challenge": challenge, "state": state, "port": server.server_port})
        if not open_browser(API + "?" + parameters):
            raise ValueError("Não foi possível abrir o navegador para autorizar a sessão.")
        deadline = time.monotonic() + PAIR_WINDOW_SECONDS
        server.timeout = 1
        while not code and not cancel.is_set() and time.monotonic() < deadline:
            server.handle_request()
    if cancel.is_set():
        return {"conectado": False}
    if not code:
        raise ValueError("A autorização no navegador expirou.")
    try:
        response = httpx.post(API + "?exchange", json={"code": code, "verifier": verifier}, timeout=25)
        if response.status_code != 200:
            raise ValueError("A autorização expirou ou foi recusada. Execute conectar_em novamente.")
        token = response.json()["token"]
        with _pair_lock:
            if cancel.is_set():
                return {"conectado": False}
            secure_write(TOKEN_FILE, win32crypt.CryptProtectData(token.encode("ascii"), "EM Relatórios",
                                                                None, None, None, 1))
    except (httpx.HTTPError, KeyError):
        raise ValueError("Não foi possível conectar à API de Relatórios.") from None
    return {"conectado": True}


def request(action: str, *, binary_limit: int | None = None, **payload):
    try:
        with httpx.stream("POST", API, json={"action": action, **payload},
                          headers={"Authorization": "Bearer " + read_token(), "Accept": "application/json"},
                          timeout=90, follow_redirects=False) as response:
            if response.status_code == 401:
                raise ValueError("A sessão expirou ou mudou de oficina. Execute conectar_em novamente.")
            if response.status_code >= 400:
                # Keep gateway HTML and network diagnostics out of the conversation.
                if "application/json" in response.headers.get("content-type", ""):
                    response.read()
                    message = response.json().get("error")
                    if isinstance(message, str) and len(message) < 500:
                        raise ValueError(message)
                raise ValueError(f"A API do EM recusou o pedido (HTTP {response.status_code}).")
            if response.status_code != 200:
                raise ValueError("A API de Relatórios retornou uma resposta inesperada.")
            if binary_limit is not None:
                return bounded(response, binary_limit)
            response.read()
            return response.json()
    except httpx.HTTPError:
        raise ValueError("Não foi possível consultar a API de Relatórios do EM.") from None
