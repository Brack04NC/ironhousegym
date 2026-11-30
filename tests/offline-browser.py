"""Run after the production build with Python Playwright and Chromium installed.

Only a freshly created, local Wrangler database and browser profile are used.
Set CHROMIUM_EXECUTABLE for a system browser, or install Playwright's Chromium.
"""
import hashlib
import os
import re
from pathlib import Path
import secrets
import shutil
import signal
import socket
import subprocess
import tempfile
import time
from urllib.error import URLError
from urllib.request import ProxyHandler, build_opener

from playwright.sync_api import expect, sync_playwright

from ui_navigation import check_navigation_and_notes

ROOT = Path(__file__).resolve().parents[1]
INITIAL_TITLE = "Scheda personale offline"
FINAL_TITLE = "Allenamento locale aggiornato"
PENDING_TITLE = "Scheda in attesa di nuovo accesso"
ATHLETE_NAME = "Atleta prova locale"
ENTRY_NOTE = "Registrazione offline verificata"
WRANGLER = ["node", "--import", "./scripts/sites-env.mjs", "./node_modules/wrangler/bin/wrangler.js"]


def seed_local_db(directory, env):
    shared = ["DB", "--local", "--persist-to", str(directory / "state"), "--config", "wrangler.json"]
    run = dict(cwd=ROOT, env=env, check=True, stdin=subprocess.DEVNULL)
    subprocess.run(WRANGLER + ["d1", "migrations", "apply"] + shared, **run)
    passwords = [secrets.token_urlsafe(24) for _ in range(2)]
    sql = ["INSERT INTO gym(id,owner_auth_id,machine_catalog_version,created_at)"
           " VALUES ('main','fixture-owner',1,CURRENT_TIMESTAMP);",
           "INSERT INTO exercises(id,name,muscle) VALUES ('bench','Panca di prova','Petto'),('bike','Spinning di prova','Cardio');"]
    for i, name in enumerate([ATHLETE_NAME, "Secondo atleta"]):
        salt = secrets.token_hex(16)
        digest = hashlib.scrypt(passwords[i].encode(), salt=salt.encode(), n=16384, r=8, p=5, dklen=32).hex()
        sql.append(f"INSERT INTO members(id,name,email,created_at) VALUES "
                   f"('athlete-{i}','{name}','user{i}@example.test',CURRENT_TIMESTAMP);")
        sql.append(f"INSERT INTO member_credentials(member_id,password_hash,updated_at) VALUES "
                   f"('athlete-{i}','scrypt$16384$8$5${salt}${digest}',CURRENT_TIMESTAMP);")
    sql_file = directory / "fixtures.sql"
    sql_file.write_text("\n".join(sql), encoding="utf-8")
    subprocess.run(WRANGLER + ["d1", "execute"] + shared + ["--file", str(sql_file)], **run)
    return passwords


def login(page, user, password):
    page.get_by_label("Nome utente o email").fill(f"user{user}@example.test")
    page.get_by_label("Password", exact=True).fill(password)
    page.locator(".password-form button[type=submit], .password-form button.btn-primary").click()


def api_headers(context, origin):
    # Chromium accepts secure cookies on loopback HTTP. Playwright's external
    # API client needs the session copied explicitly for the same local Worker.
    cookies = context.cookies()
    return {"Cookie": "; ".join(f"{c['name']}={c['value']}" for c in cookies), "Origin": origin}


def server_data(context, origin):
    response = context.request.get(origin + "/api/gym", headers=api_headers(context, origin))
    assert response.ok, f"API palestra ha risposto {response.status}"
    return response.json()


def check_activation_username(playwright, origin):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    with playwright.chromium.launch(executable_path=executable) as browser:
        page = browser.new_page(viewport={"width": 390, "height": 844}, service_workers="block")
        page.goto(origin + "/#attiva=" + secrets.token_urlsafe(32))
        expect(page.get_by_role("heading", name="Attiva il tuo accesso")).to_be_visible()
        username = page.get_by_label("Nome utente (facoltativo)")
        password = secrets.token_urlsafe(24)
        page.get_by_label("Nuova password", exact=True).fill(password)
        page.get_by_label("Ripeti la nuova password", exact=True).fill(password)
        username.fill("Mario Rossi")
        username.press("Enter")
        message = page.get_by_role("alert")
        expect(message).to_contain_text("Il nome utente non può contenere spazi")
        expect(username).to_be_focused()
        expect(username).to_have_attribute("aria-invalid", "true")
        assert message.get_attribute("id") in username.get_attribute("aria-describedby").split()

        for valid in ("mario.rossi", "mario-rossi", "mario_rossi", ""):
            username.fill(valid)
            assert username.evaluate("input => input.validity.valid"), valid
        expect(message).to_have_count(0)
        expect(page.get_by_label("Nuova password", exact=True)).to_have_value(password)
        username.press("Enter")
        expect(page.get_by_role("alert")).to_contain_text("Link non valido o scaduto")
        assert username.get_attribute("aria-invalid") is None


def check_sidebar_after_login(playwright, origin, password):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    with playwright.chromium.launch(executable_path=executable) as browser:
        mobile = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        mobile.goto(origin)
        login(mobile, 0, password)
        trigger = mobile.get_by_role("button", name="Menu", exact=True)
        expect(trigger).to_be_visible()
        expect(trigger).to_have_attribute("aria-expanded", "false")
        trigger.tap()
        navigation = mobile.get_by_role("dialog", name="Menu di navigazione")
        expect(navigation).to_be_visible()
        expect(navigation.get_by_role("button", name="Le mie schede")).to_be_visible()
        navigation.get_by_role("button", name="Chiudi").tap()
        expect(navigation).not_to_be_visible()
        expect(trigger).to_be_focused()
        trigger.tap()
        navigation.get_by_role("button", name="Le mie schede").tap()
        expect(mobile.get_by_role("heading", name="Le mie schede")).to_be_visible()
        expect(navigation).not_to_be_visible()
        mobile.close()

        desktop = browser.new_page(viewport={"width": 1024, "height": 844})
        desktop.goto(origin)
        login(desktop, 0, password)
        trigger = desktop.get_by_role("button", name="Menu", exact=True)
        expect(trigger).to_be_visible()
        expect(trigger).to_have_attribute("aria-expanded", "true")
        trigger.click()
        expect(trigger).to_have_attribute("aria-expanded", "false")
        expect(desktop.get_by_role("button", name="Le mie schede")).to_have_count(0)
        sidebar = desktop.locator('[data-slot="sidebar-container"]')
        expect(sidebar).to_have_attribute("inert", "")
        desktop.wait_for_function(
            'document.querySelector(\'[data-slot="sidebar-container"]\').getBoundingClientRect().right <= 0'
        )
        trigger.click()
        expect(desktop.get_by_role("button", name="Le mie schede")).to_be_visible()


def browser_scenario(playwright, origin, directory, passwords, start_server, stop_server):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    profile = directory / "browser"
    def open_browser(offline=False):
        return playwright.chromium.launch_persistent_context(
            str(profile), executable_path=executable, headless=True, offline=offline,
            viewport={"width": 1360, "height": 900})

    context = open_browser()
    page = context.pages[0]
    page.on("pageerror", lambda exc: print("Browser error:", exc, flush=True))
    page.goto(origin)
    expect(page.get_by_role("heading", name="Entra nella tua area")).to_be_visible()
    page.wait_for_function("!!navigator.serviceWorker.controller", timeout=60000)
    context.set_offline(True)
    page.reload()
    expect(page.get_by_role("heading", name="Schede offline non disponibili")).to_be_visible()
    context.set_offline(False)
    page.goto(origin)
    login(page, 0, passwords[0])
    expect(page.get_by_text(ATHLETE_NAME, exact=True).first).to_be_visible()
    page.wait_for_function("!!navigator.serviceWorker.controller", timeout=60000)
    assert server_data(context, origin)["workouts"] == []
    stop_server()
    context.set_offline(True)
    page.reload()
    expect(page.get_by_text("Salvato sul dispositivo", exact=True)).to_be_visible()
    page.get_by_role("button", name="Nuova scheda", exact=True).click()
    dialog = page.get_by_role("dialog")
    dialog.get_by_label("Nome della scheda").fill(INITIAL_TITLE)
    dialog.get_by_role("button", name="Aggiungi esercizio").click()
    dialog.get_by_role("button", name="Salva scheda").click()
    expect(page.get_by_role("heading", name=INITIAL_TITLE, exact=True)).to_be_visible()
    page.get_by_role("button", name="Modifica scheda").click()
    dialog.get_by_label("Nome della scheda").fill(FINAL_TITLE)
    dialog.get_by_role("button", name="Salva scheda").click()
    expect(page.get_by_role("heading", name=FINAL_TITLE, exact=True)).to_be_visible()
    page.get_by_role("button", name="Registra allenamento").click()
    dialog.get_by_label("Carico (kg)").fill("42.5")
    dialog.get_by_label("Note dell’allenamento").fill(ENTRY_NOTE)
    dialog.get_by_role("button", name="Registra prestazione").click()
    expect(dialog).to_have_count(0)
    page.get_by_role("button", name="Esercizi e record", exact=True).click()
    page.get_by_role("button", name=re.compile("Spinning di prova")).first.click()
    page.get_by_role("button", name="Registra progressione", exact=True).click()
    dialog.get_by_label("Durata (minuti)").fill("30")
    dialog.get_by_label("Distanza (km, facoltativa)").fill("8")
    dialog.get_by_role("button", name="Registra prestazione").click()
    expect(dialog).to_have_count(0)
    expect(page.get_by_label("Disponibilità offline").get_by_role("status")).to_contain_text("in attesa")
    context.close()

    # Reopen the same persisted browser profile with the network already disabled.
    context = open_browser(offline=True)
    page = context.pages[0]
    page.on("pageerror", lambda exc: print("Browser error:", exc, flush=True))
    response = page.goto(origin)
    expect(page.get_by_label("Disponibilità offline")).to_be_visible()
    page.get_by_role("button", name="Le mie schede", exact=True).click()
    expect(page.get_by_role("heading", name=FINAL_TITLE, exact=True)).to_be_visible()
    assert response and response.from_service_worker
    page.get_by_role("heading", name=FINAL_TITLE, exact=True).click()
    expect(page.get_by_text("Panca di prova", exact=True).first).to_be_visible()
    start_server()
    assert not server_data(context, origin)["workouts"], "La creazione deve rimanere locale"

    outgoing = []
    def track_mutations(request):
        if request.method == "POST" and request.url == origin + "/api/gym":
            outgoing.append(request.post_data_json)
    page.on("request", track_mutations)
    context.set_offline(False)
    deadline = time.monotonic() + 30
    while True:
        snapshot = server_data(context, origin)
        if len(snapshot["entries"]) == 2 and any(w["title"] == FINAL_TITLE for w in snapshot["workouts"]):
            break
        if time.monotonic() >= deadline:
            raise AssertionError("La coda offline non ha raggiunto il Worker locale")
        page.wait_for_timeout(250)
    assert len(snapshot["workouts"]) == 1
    assert len(snapshot["items"]) == 1
    assert len(snapshot["entries"]) == 2
    cardio = next(e for e in snapshot["entries"] if e["kind"] == "cardio")
    assert (cardio["duration"], cardio["distance"], cardio["exercise_id"]) == (1800, 8, "bike")
    entry = next(e for e in snapshot["entries"] if e["kind"] == "weight")
    assert (entry["note"], entry["weight"], entry["workout_id"]) == (
        ENTRY_NOTE, 42.5, snapshot["workouts"][0]["id"])

    expect(page.get_by_label("Disponibilità offline").get_by_role("status")).to_contain_text("Sincronizzato")
    # A later reconnect and reload must preserve exactly one workout and both entries.
    context.set_offline(True)
    context.set_offline(False)
    page.reload()
    expect(page.get_by_role("heading", name=FINAL_TITLE, exact=True)).to_be_visible()
    snapshot = server_data(context, origin)
    assert (len(snapshot["workouts"]), len(snapshot["entries"])) == (1, 2)

    replay = next(body for body in outgoing if body["action"] == "entry" and body["kind"] == "weight")
    assert replay.get("operationId")
    receipt = context.request.post(origin + "/api/gym", data=replay, headers=api_headers(context, origin))
    assert receipt.ok and receipt.json()["id"] == entry["id"]
    assert len(server_data(context, origin)["entries"]) == 2
    page.get_by_role("heading", name=FINAL_TITLE, exact=True).click()
    check_navigation_and_notes(page, FINAL_TITLE)

    # A server-side revocation while a second edit is queued must prevent a
    # different member from replaying it, then allow the owner to resume it.
    context.set_offline(True)
    page.get_by_role("button", name="Modifica scheda").click()
    dialog = page.get_by_role("dialog")
    dialog.get_by_label("Nome della scheda").fill(PENDING_TITLE)
    dialog.get_by_role("button", name="Salva scheda").click()
    expect(page.get_by_role("heading", name=PENDING_TITLE)).to_be_visible()
    revoked = context.request.get(origin + "/api/auth/logout", headers=api_headers(context, origin), max_redirects=0)
    assert revoked.status == 303
    with page.expect_response(lambda r: r.url == origin + "/api/gym" and r.status == 401):
        context.set_offline(False)
    page.goto(origin)
    login(page, 1, passwords[1])
    expect(page.get_by_text("Secondo atleta", exact=True).first).to_be_visible()
    expect(page.get_by_role("heading", name=FINAL_TITLE, exact=True)).to_have_count(0)
    assert server_data(context, origin)["workouts"] == []
    denied = context.request.post(origin + "/api/gym", data=replay, headers=api_headers(context, origin))
    assert denied.status == 403
    assert server_data(context, origin)["entries"] == []
    context.set_offline(True)
    page.reload()
    expect(page.get_by_text("Secondo atleta", exact=True).first).to_be_visible()
    expect(page.get_by_text(FINAL_TITLE, exact=True)).to_have_count(0)
    expect(page.get_by_text(PENDING_TITLE, exact=True)).to_have_count(0)
    context.set_offline(False)
    context.clear_cookies()
    page.goto(origin)
    login(page, 0, passwords[0])
    expect(page.get_by_text(ATHLETE_NAME, exact=True).first).to_be_visible()
    expect(page.get_by_role("heading", name=PENDING_TITLE, exact=True)).to_be_visible()
    expect(page.get_by_label("Disponibilità offline").get_by_role("status")).to_contain_text("Sincronizzato")
    assert [w["title"] for w in server_data(context, origin)["workouts"]] == [PENDING_TITLE]
    context.close()


def main():
    if not (ROOT / "dist/server/wrangler.json").exists():
        raise SystemExit("Esegui prima la build di produzione.")
    with tempfile.TemporaryDirectory(prefix="iron-pwa-e2e-") as tmp:
        directory = Path(tmp)
        env = {**os.environ, "SITES_RUNTIME_ROOT": str(directory / "runtime"),
               "CI": "1", "WRANGLER_SEND_METRICS": "false", "XDG_CONFIG_HOME": str(directory / "config")}
        passwords = seed_local_db(directory, env)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        origin = f"http://127.0.0.1:{port}"
        args = ["dev", "--config", "dist/server/wrangler.json", "--local", "--persist-to",
                str(directory / "state"), "--ip", "127.0.0.1", "--port", str(port), "--inspector-port", "0"]
        with (directory / "wrangler.log").open("w+") as log:
            server = None

            def stop_server():
                if server is not None and server.poll() is None:
                    os.killpg(server.pid, signal.SIGTERM)
                    server.wait(timeout=10)

            def start_server():
                nonlocal server
                server = subprocess.Popen(WRANGLER + args, cwd=ROOT, env=env, stdout=log,
                                          stderr=subprocess.STDOUT, start_new_session=True)
                deadline = time.monotonic() + 45
                while time.monotonic() < deadline and server.poll() is None:
                    try:
                        with build_opener(ProxyHandler({})).open(origin + "/api/health", timeout=1) as response:
                            if response.status == 200:
                                return
                    except (URLError, OSError):
                        time.sleep(0.2)
                log.seek(0)
                raise RuntimeError("Avvio Worker fallito\n" + log.read()[-3000:])

            try:
                start_server()
                with sync_playwright() as playwright:
                    check_activation_username(playwright, origin)
                    check_sidebar_after_login(playwright, origin, passwords[0])
                    browser_scenario(playwright, origin, directory, passwords, start_server, stop_server)
                print("OK: validazione nome utente, menu al primo accesso, uso a freddo offline, modifica, progressione, sincronizzazione e isolamento")
            finally:
                stop_server()


if __name__ == "__main__":
    main()
