"""Run after the production build with Python Playwright and Chromium installed.

Only a freshly created, local Wrangler database and browser profile are used.
Set CHROMIUM_EXECUTABLE for a system browser, or install Playwright's Chromium.
"""
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
import re
from pathlib import Path
import secrets
import shutil
import signal
import socket
import subprocess
import ssl
import tempfile
import time
from urllib.error import URLError
from urllib.request import HTTPSHandler, ProxyHandler, build_opener

from playwright.sync_api import expect, sync_playwright

from access_recovery_browser import check_access_recovery
from annotation_offline_browser import check_annotation_offline
from membership_offline_browser import check_bulk_expiry_block, check_membership_offline
from pwa_smoke import check_pwa_smoke
from ui_navigation import check_admin_mobile, check_navigation_and_notes
from ui_accessibility import check_ui_accessibility
from warmup_browser import check_warmup
from single_window_browser import check_single_window
from workout_audit_browser import check_workout_audit
from workout_csv_browser import check_workout_csv_import
from workout_calendar_browser import check_workout_calendar
from communications_browser import check_communications, communication_fixtures
from workout_schedule_browser import check_workout_schedule
from workout_session_history_browser import check_workout_session_history
from workout_variants_browser import check_workout_variants

ROOT = Path(__file__).resolve().parents[1]
INITIAL_TITLE = "Scheda personale offline"
FINAL_TITLE = "Allenamento locale aggiornato"
PENDING_TITLE = "Scheda in attesa di nuovo accesso"
ATHLETE_NAME = "Atleta prova locale"
ENTRY_NOTE = "Registrazione offline verificata"
LONG_EXERCISE_NAME = "Distensioni su panca inclinata con manubri a presa neutra alternate e fermo in basso per ogni serie"
WRANGLER = ["node", "--import", "./scripts/sites-env.mjs", "./node_modules/wrangler/bin/wrangler.js"]


def seed_local_db(directory, env):
    shared = ["DB", "--local", "--persist-to", str(directory / "state"), "--config", "wrangler.json"]
    run = dict(cwd=ROOT, env=env, check=True, stdin=subprocess.DEVNULL)
    subprocess.run(WRANGLER + ["d1", "migrations", "apply"] + shared, **run)
    people = [(ATHLETE_NAME, "user"), ("Secondo atleta", "user"), ("Trainer di prova", "admin"),
              ("Atleta cronometro", "user"), ("Atleta calendario", "user")]
    passwords = [secrets.token_urlsafe(24) for _ in people]
    sql = ["INSERT INTO gym(id,owner_auth_id,machine_catalog_version,created_at)"
           " VALUES ('main','standalone:athlete-2',1,CURRENT_TIMESTAMP);",
           "INSERT INTO exercises(id,name,muscle,archived) VALUES ('bench','Panca di prova','Petto',0),"
           "('bike','Spinning di prova','Cardio',0),('archived-press','Panca archiviata','Petto',1);"]
    for i, (name, role) in enumerate(people):
        salt = secrets.token_hex(16)
        digest = hashlib.scrypt(passwords[i].encode(), salt=salt.encode(), n=16384, r=8, p=5, dklen=32).hex()
        sql.append(f"INSERT INTO members(id,name,email,role,created_at) VALUES "
                   f"('athlete-{i}','{name}','user{i}@example.test','{role}',CURRENT_TIMESTAMP);")
        sql.append(f"INSERT INTO member_credentials(member_id,password_hash,updated_at) VALUES "
                   f"('athlete-{i}','scrypt$16384$8$5${salt}${digest}',CURRENT_TIMESTAMP);")
    sql.append("INSERT INTO member_invitations(id,member_id,created_by,token_hash,email,purpose,created_at,expires_at) "
               "VALUES ('fixture-invite','athlete-1','athlete-2','fixture-invite-hash','user1@example.test','activate',"
               "CURRENT_TIMESTAMP,unixepoch()+3600);")
    sql.append("INSERT INTO entries(id,member_id,exercise_id,weight,reps,sets,performed_at,created_at,kind,duration) VALUES "
               "('fixture-bike','athlete-2','bike',0,1,1,'2026-01-02',CURRENT_TIMESTAMP,'cardio',600),"
               "('fixture-lift','athlete-2','bench',20,8,2,'2026-01-03',CURRENT_TIMESTAMP,'weight',NULL),"
               "('fixture-archived','athlete-2','archived-press',50,8,2,'2026-01-03',CURRENT_TIMESTAMP,'weight',NULL);")
    sql.append("INSERT INTO workouts(id,member_id,creator_id,title,created_at,updated_at) VALUES "
               "('fixture-timer','athlete-3','athlete-3','Cronometro di prova',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);")
    sql.append("INSERT INTO exercises(id,name,muscle,owner_id) VALUES "
               f"('fixture-timer-exercise','{LONG_EXERCISE_NAME}','Petto','athlete-3');")
    sql.append("INSERT INTO workout_items(id,workout_id,exercise_id,position,sets,reps,target_weight) VALUES "
               "('fixture-timer-first','fixture-timer','fixture-timer-exercise',0,3,'8–12',40),"
               "('fixture-timer-second','fixture-timer','bike',1,2,'15',NULL);")
    sql.append("UPDATE member_credentials SET username='atleta.timer' WHERE member_id='athlete-3';")
    sql.append("UPDATE workout_items SET notes='Nota riservata del programma' WHERE id='fixture-timer-first';")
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


def open_settings(page):
    expect(page.get_by_role("button", name="Menu", exact=True)).to_be_visible()
    settings = page.get_by_role("button", name="Impostazioni", exact=True)
    if not settings.is_visible():
        page.get_by_role("button", name="Menu", exact=True).click()
    settings.click()
    expect(page.get_by_role("heading", name="Impostazioni", exact=True)).to_be_visible()


def enable_personal_copy(page):
    open_settings(page)
    copy = page.get_by_role("region", name="Copia locale")
    activate = copy.get_by_role("button", name="Attiva la copia offline")
    expect(activate).to_be_disabled()
    copy.get_by_role("checkbox", name="Questo è il mio dispositivo personale").check()
    activate.click()
    expect(copy).to_contain_text("App pronta offline", timeout=20000)
    page.go_back()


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


def swipe_touch(page, start, end, frame_ms=0):
    session = page.context.new_cdp_session(page)
    try:
        session.send("Input.dispatchTouchEvent", {
            "type": "touchStart", "touchPoints": [{"x": start[0], "y": start[1]}],
        })
        for step in (0.25, 0.5, 0.75, 1):
            if frame_ms:
                page.wait_for_timeout(frame_ms)
            x = start[0] + (end[0] - start[0]) * step
            y = start[1] + (end[1] - start[1]) * step
            session.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x, "y": y}]})
        session.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    finally:
        session.detach()


def check_feedback_settings(page):
    feedback = page.get_by_role("region", name="Segnalazioni e suggerimenti", exact=True)
    expect(feedback).to_contain_text("supporto@doublen.it")
    category = feedback.get_by_role("combobox", name="Tipo di segnalazione")
    expect(category.locator("option")).to_have_text(["Bug", "Miglioramento", "Nuova funzionalità"])
    title = feedback.get_by_role("textbox", name="Titolo", exact=True)
    description = feedback.get_by_role("textbox", name="Descrizione", exact=True)
    copy = feedback.get_by_role("button", name="Copia segnalazione", exact=True)
    page.evaluate("""() => {
        window.copiedFeedback = [];
        Object.defineProperty(navigator, 'clipboard', {value: {
            writeText: async text => {window.copiedFeedback.push(text);},
        }});
    }""")

    # Required fields prevent the email submitter from opening an external app.
    feedback.get_by_role("button", name="Apri email", exact=True).tap()
    expect(title).to_be_focused()
    assert title.evaluate("field => field.validity.valueMissing")
    title_text = "Timer: ripresa & pausa?"
    title.fill(title_text)
    copy.tap()
    expect(description).to_be_focused()
    assert description.evaluate("field => field.validity.valueMissing")
    description.fill("   ")
    copy.tap()
    expect(feedback.get_by_role("alert")).to_be_visible()
    expect(description).to_be_focused()
    assert page.evaluate("window.copiedFeedback") == []

    category.select_option(label="Nuova funzionalità")
    description_text = "Aggiungerei un’opzione per le serie.\nPuò funzionare anche offline?"
    description.fill(description_text)
    copy.tap()
    expect(feedback.get_by_role("status")).to_have_text("Segnalazione copiata.")
    assert page.evaluate("window.copiedFeedback") == [
        f"Iron House Gym Osimo · Nuova funzionalità · {title_text}\n\n{description_text}"
    ]


def check_sidebar_after_login(playwright, origin, passwords):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    with playwright.chromium.launch(executable_path=executable) as browser:
        mobile = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        mobile.goto(origin)
        login(mobile, 0, passwords[0])
        trigger = mobile.get_by_role("button", name="Menu", exact=True)
        expect(trigger).to_be_visible()
        expect(trigger).to_have_attribute("aria-expanded", "false")
        navigation = mobile.get_by_role("dialog", name="Menu di navigazione")
        # A visible trigger can appear before the client attaches its gesture listeners.
        trigger.tap()
        expect(navigation).to_be_visible()
        navigation.get_by_role("button", name="Chiudi").tap()
        expect(trigger).to_be_focused()
        # Test the edge swipe before a native vertical fling. Keep the start off
        # actionable controls, so a dropped move cannot open a different dialog.
        swipe_touch(mobile, (22, 115), (126, 127), frame_ms=24)
        expect(navigation).to_be_visible()
        expect(navigation.get_by_role("button", name="Le mie schede")).to_be_visible()
        navigation.get_by_role("button", name="Chiudi").tap()
        expect(navigation).not_to_be_visible()
        expect(trigger).to_be_focused()
        for start, end in (((80, 115), (210, 119)), ((22, 115), (54, 118)), ((22, 260), (27, 455))):
            swipe_touch(mobile, start, end, frame_ms=24)
            expect(navigation).not_to_be_visible()
        # Let the final native scroll settle before a separate tap.
        mobile.wait_for_timeout(350)
        trigger.tap()
        navigation.get_by_role("button", name="Le mie schede").tap()
        expect(mobile.get_by_role("heading", name="Le mie schede")).to_be_visible()
        expect(navigation).not_to_be_visible()
        mobile.go_back()
        mobile.get_by_role("button", name=re.compile("Schede attive", re.I)).tap()
        expect(mobile.get_by_role("heading", name="Le mie schede")).to_be_visible()
        open_settings(mobile)
        expect(mobile.get_by_role("region", name="Abbonamento")).to_contain_text("Non indicato")
        about = mobile.get_by_role("region", name="About", exact=True)
        expect(about.get_by_role("link", name="ironhousegymosimo.it", exact=True)).to_have_attribute("href", "https://ironhousegymosimo.it/")
        expect(about.get_by_role("link", name="346 479 9470", exact=True)).to_have_attribute("href", "tel:+393464799470")
        expect(about.get_by_role("heading", name="Crediti")).to_be_visible()
        logo = about.get_by_role("img", name="DoubleN Digital Solutions")
        logo.scroll_into_view_if_needed()
        expect(logo).to_have_js_property("naturalWidth", 390)
        expect(about.get_by_role("link", name="doublen.it", exact=True)).to_have_attribute("href", "https://doublen.it/")
        expect(about.get_by_role("link", name="info@doublen.it", exact=True)).to_have_attribute("href", "mailto:info@doublen.it")
        expect(about.get_by_role("link", name="338 280 9016", exact=True)).to_have_attribute("href", "tel:+393382809016")
        check_feedback_settings(mobile)
        mobile.get_by_role("button", name="Gestisci accesso e password").tap()
        account = mobile.get_by_role("dialog", name="Accesso e password")
        expect(account.get_by_role("button", name="Salva accesso")).to_be_visible()
        account.get_by_role("button", name="Annulla").tap()
        expect(account).not_to_be_visible()
        photo = mobile.get_by_role("region", name="Foto del profilo")
        expect(photo.get_by_label("Scegli foto")).to_be_enabled()
        photo.get_by_label("Scegli foto").set_input_files(ROOT / "public/icon-192.png")
        photo.get_by_role("button", name="Salva foto").tap()
        expect(photo.get_by_role("status")).to_contain_text("Foto del profilo salvata")
        trigger.tap()
        expect(navigation.locator('img[src^="/api/profile/photo"]')).to_be_visible()
        navigation.get_by_role("button", name="Chiudi").tap()
        mobile.reload()
        expect(photo.get_by_role("img", name="Foto del profilo")).to_be_visible()
        photo.get_by_role("button", name="Rimuovi foto").tap()
        expect(photo.get_by_role("img", name="Iniziali del profilo")).to_be_visible()
        mobile.close()

        admin = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        admin.goto(origin)
        login(admin, 2, passwords[2])
        check_admin_mobile(admin)
        open_settings(admin)
        expect(admin.get_by_role("region", name="About", exact=True)).to_be_visible()
        expect(admin.get_by_role("region", name="Segnalazioni e suggerimenti", exact=True)).to_be_visible()
        copy = admin.get_by_role("region", name="Copia locale")
        expect(copy).to_contain_text("L’account amministratore usa i dati online")
        expect(copy.get_by_role("button")).to_have_count(0)
        admin.close()

        desktop = browser.new_page(viewport={"width": 1024, "height": 844})
        desktop.goto(origin)
        login(desktop, 0, passwords[0])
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
        desktop.get_by_role("button", name=re.compile("Schede attive", re.I)).press("Enter")
        expect(desktop.get_by_role("heading", name="Le mie schede")).to_be_visible()


def check_pwa_recovery(playwright, origin, passwords):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    with playwright.chromium.launch(executable_path=executable) as browser:
        page = browser.new_page(viewport={"width": 390, "height": 844})
        page.goto(origin)
        login(page, 0, passwords[0])
        enable_personal_copy(page)
        expect(page.get_by_text("App pronta offline", exact=True)).to_be_visible(timeout=20000)

        page.evaluate("""() => {
          const realUpdate = ServiceWorkerRegistration.prototype.update;
          const now = performance.now.bind(performance);
          performance.now = () => now() + 6 * 60 * 1000;
          window.ironUpdateChecks = 0;
          ServiceWorkerRegistration.prototype.update = function () {
            window.ironUpdateChecks++;
            return realUpdate.call(this);
          };
          window.dispatchEvent(new Event('focus'));
          window.dispatchEvent(new Event('online'));
        }""")
        page.wait_for_function("window.ironUpdateChecks === 1")
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        assert page.evaluate("window.ironUpdateChecks") == 1, 'Gli eventi ravvicinati devono condividere il limite di frequenza'

        assert page.evaluate("""async () => {
          const names = await caches.keys();
          const cache = await caches.open(names.find(name => name.startsWith('iron-house-public-')));
          return await cache.delete('/icon-512.png');
        }""")
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(page.get_by_text("Preparazione offline incompleta", exact=True)).to_be_visible()
        page.get_by_role("button", name="Riprova preparazione").click()
        expect(page.get_by_text("App pronta offline", exact=True)).to_be_visible(timeout=20000)

        page.get_by_role("button", name="Nuova scheda", exact=True).click()
        dialog = page.get_by_role("dialog")
        title = dialog.get_by_label("Nome della scheda")
        title.fill("Bozza da conservare durante la chiusura")
        page.once("dialog", lambda prompt: prompt.dismiss())
        page.keyboard.press("Escape")
        expect(title).to_have_value("Bozza da conservare durante la chiusura")
        page.once("dialog", lambda prompt: prompt.accept())
        page.keyboard.press("Escape")
        expect(dialog).not_to_be_visible()

        # Keep the real document request pending. The waiting screen must never
        # display a cached athlete while an authorization decision is outstanding.
        held = []

        def hold_home(route):
            if route.request.service_worker:
                held.append(route)
            else:
                route.continue_()

        page.context.route(origin + "/", hold_home)
        for status in (401, 403, 503, 200):
            start = time.monotonic()
            page.goto(origin, wait_until="commit")
            expect(page.get_by_role("heading", name="La connessione è lenta")).to_be_visible(timeout=7000)
            assert time.monotonic() - start < 7
            expect(page.get_by_role("heading", name="Il tuo allenamento", exact=True)).to_have_count(0)
            assert len(held) == 1
            if status == 200:
                held.pop().continue_()
            else:
                held.pop().fulfill(status=status, content_type="text/html", body=f"Stato di prova {status}")
            if status in (401, 403):
                expect(page.get_by_text(f"Stato di prova {status}")).to_be_visible()
            else:
                expect(page.get_by_role("heading", name="Il tuo allenamento", exact=True)).to_be_visible()
                expect(page.get_by_role("button", name="Torna all’app online")).to_have_count(int(status == 503))

        page.goto(origin, wait_until="commit")
        shortcut = page.get_by_role("link", name="Apri la copia personale")
        expect(shortcut).to_be_visible()
        assert len(held) == 1
        shortcut.click()
        expect(page.get_by_role("heading", name="Il tuo allenamento", exact=True)).to_be_visible()
        expect(page.get_by_role("button", name="Torna all’app online")).to_be_visible()
        held.pop().fulfill(status=503, content_type="text/plain", body="Fixture")
        page.context.unroute(origin + "/", hold_home)

        # Change only the authenticated session, leaving the first athlete's
        # IndexedDB copy on the very same device.
        page.goto(origin + "/privacy")
        def switch_account(index):
            return page.evaluate("""async input => {
              const res = await fetch('/api/auth/password', {method:'POST',
                headers:{'Content-Type':'application/json'}, body:JSON.stringify(input)});
              return res.status;
            }""", {"action":"login","identifier":f"user{index}@example.test","password":passwords[index]})
        assert switch_account(1) == 200
        page.goto(origin + "/offline/personale")
        expect(page.get_by_role("heading", name="Schede offline non disponibili")).to_be_visible()
        expect(page.get_by_text(ATHLETE_NAME, exact=True)).to_have_count(0)
        page.context.set_offline(True)
        page.goto(origin + "/offline")
        expect(page.get_by_role("heading", name="Schede offline non disponibili")).to_be_visible()
        page.context.set_offline(False)
        assert switch_account(0) == 200
        page.goto(origin)
        expect(page.get_by_role("heading", name="Il tuo allenamento", exact=True)).to_be_visible()
        expect(page.get_by_label("Disponibilità offline").get_by_text("App pronta offline", exact=True)).to_be_visible()

        with page.context.browser.new_context() as guest:
            guest_page = guest.new_page()
            guest_page.goto(origin + "/offline/personale")
            expect(guest_page.get_by_label("Nome utente o email")).to_be_visible()

        def document_outage(route):
            if route.request.service_worker:
                route.fulfill(status=document_status, content_type="text/html", body="Server di prova non disponibile")
            else:
                route.continue_()

        document_status = 503
        page.context.route(origin + "/", document_outage)
        response = page.goto(origin)
        assert response.from_service_worker and response.ok
        expect(page.get_by_role("heading", name="Il tuo allenamento", exact=True)).to_be_visible()
        expect(page.get_by_role("button", name="Torna all’app online")).to_be_visible()
        assert not page.get_by_text("Server di prova non disponibile").is_visible()
        document_status = 401
        response = page.goto(origin)
        assert response.status == 401
        assert page.get_by_text("Server di prova non disponibile").is_visible()
        page.context.unroute(origin + "/", document_outage)
        page.goto(origin)

        response_status = 503
        page.route(re.compile(re.escape(origin) + r"/api/gym(?:\?|$)"), lambda route: route.fulfill(status=response_status, json={"error":"Fixture"}))
        page.reload()
        page.get_by_role("button", name="Apri le schede salvate").click()
        expect(page.get_by_text("Server non disponibile. Puoi usare la copia salvata sul dispositivo.")).to_be_visible()
        response_status = 401
        page.get_by_role("button", name="Riprova online").click()
        expect(page.get_by_role("alert", name="")).to_contain_text("Accedi di nuovo")
        expect(page.get_by_role("button", name="Apri le schede salvate")).to_have_count(0)
        page.goto(origin + "/offline")
        expect(page.get_by_role("heading", name="Schede offline non disponibili")).to_be_visible()

        page.unroute(re.compile(re.escape(origin) + r"/api/gym(?:\?|$)"))
        page.goto(origin)
        expect(page.get_by_text("App pronta offline", exact=True)).to_be_visible()
        page.get_by_text("Installazione e dati sul dispositivo", exact=True).click()
        page.get_by_role("button", name="Gestisci copia locale").click()
        copy = page.get_by_role("region", name="Copia locale")
        expect(copy).to_contain_text("App pronta offline")
        remove = copy.get_by_role("button", name="Rimuovi la copia offline")
        page.once("dialog", lambda dialog: dialog.dismiss())
        remove.click()
        expect(copy).to_contain_text("App pronta offline")
        page.once("dialog", lambda dialog: dialog.accept())
        remove.click()
        expect(copy).to_contain_text("Copia offline disattivata")
        page.reload()
        expect(copy).to_contain_text("Copia offline disattivata")
        page.goto(origin + "/offline")
        expect(page.get_by_role("heading", name="Schede offline non disponibili")).to_be_visible()
        page.goto(origin)
        expect(page.get_by_role("heading", name="Il tuo allenamento", exact=True)).to_be_visible()
        expect(page.get_by_text("Copia offline disattivata", exact=True)).to_have_count(0)
        open_settings(page)
        expect(copy).to_contain_text("Copia offline disattivata")
        copy.get_by_role("checkbox", name="Questo è il mio dispositivo personale").check()
        copy.get_by_role("button", name="Attiva la copia offline").click()
        expect(copy).to_contain_text("App pronta offline")


def check_release_update(playwright, origin, directory, password, start_server, stop_server, previous_config):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    stored_title = "Scheda nella coda prima dell’aggiornamento"
    unsaved_title = "Testo ancora nell’editor"
    stop_server()
    start_server(previous_config)
    with playwright.chromium.launch_persistent_context(
        str(directory / "release-browser"), executable_path=executable, viewport={"width": 1280, "height": 900},
    ) as context:
        page = context.pages[0]
        page.goto(origin)
        # Model an already installed N-1 application. Login replaces this document;
        # wait for its real worker and shell before starting that navigation.
        page.wait_for_function(
            """async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated'
               && !!navigator.serviceWorker.controller
               && !!(await caches.match('/offline'))""",
            polling=200, timeout=60000,
        )
        login(page, 1, password)
        expect(page.get_by_text("Secondo atleta", exact=True).first).to_be_visible()
        if not page.evaluate("!!navigator.serviceWorker.controller"):
            # Start the offline scenario from a controlled navigation after sign-in.
            page.goto(origin)
            expect(page.get_by_text("Secondo atleta", exact=True).first).to_be_visible()
        page.wait_for_function("!!navigator.serviceWorker.controller", polling=200)
        open_settings(page)
        copy = page.get_by_role("region", name="Copia locale")
        expect(copy).to_be_visible()
        personal_device = copy.get_by_role("checkbox", name="Questo è il mio dispositivo personale")
        opted_in = personal_device.is_visible()
        if opted_in:
            personal_device.check()
            copy.get_by_role("button", name="Attiva la copia offline").click()
        expect(copy).to_contain_text("App pronta offline", timeout=20000)
        page.go_back()
        cache_before = page.evaluate("caches.keys()")

        context.set_offline(True)
        page.reload()
        page.get_by_role("button", name="Nuova scheda", exact=True).click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_label("Nome della scheda").fill(stored_title)
        dialog.get_by_role("button", name="Aggiungi esercizio").click()
        dialog.get_by_role("button", name="Salva scheda").click()
        expect(page.get_by_role("heading", name=stored_title)).to_be_visible()
        page.get_by_role("button", name="Modifica scheda").click()
        draft = dialog.get_by_label("Nome della scheda")
        draft.fill(unsaved_title)
        page.route(re.compile(re.escape(origin) + r"/api/gym(?:\?|$)"), lambda route: route.fulfill(status=503, json={"error":"Fixture"}) if
                   route.request.method == "POST" else route.continue_())

        stop_server()
        start_server()
        context.set_offline(False)
        page.evaluate("navigator.serviceWorker.getRegistration().then(registration => registration.update()).then(() => true)")
        page.wait_for_function("async () => !!(await navigator.serviceWorker.getRegistration()).waiting", timeout=45000)
        expect(draft).to_have_value(unsaved_title)
        expect(page.get_by_text("1 modifica in attesa di sincronizzazione", exact=False)).to_be_visible()

        page.close(run_before_unload=False)
        page = context.new_page()
        page.goto(origin)
        page.wait_for_function("!!navigator.serviceWorker.controller")
        page.wait_for_function(
            """async previous => (await caches.keys()).some(name => !previous.includes(name))
               && !(await caches.keys()).some(name => previous.includes(name))""",
            arg=cache_before,
        )
        open_settings(page)
        copy = page.get_by_role("region", name="Copia locale")
        if opted_in:
            expect(copy).to_contain_text("App pronta offline", timeout=20000)
            page.wait_for_function("""async title => {
                const response = await fetch('/api/gym?compact=1', {cache: 'no-store'});
                if (!response.ok) return false;
                const {workouts} = await response.json();
                return workouts.some(workout => workout.title === title);
            }""", arg=stored_title)
            expect(copy).to_contain_text("Nessuna modifica in attesa.")
        else:
            expect(copy).to_contain_text("Copia offline disattivata")
            expect(copy).to_contain_text("1 modifica da recuperare da una copia precedente.")
            copy.get_by_role("button", name="Sincronizza modifiche precedenti").click()
            expect(copy.get_by_role("button", name="Sincronizza modifiche precedenti")).to_have_count(0, timeout=20000)
        recovered = [workout for workout in server_data(context, origin)["workouts"] if workout["title"] == stored_title]
        assert len(recovered) == 1
        assert (recovered[0].get("schedule") or {}).get("days", []) == []


def check_device_choice(playwright, origin, passwords):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    with playwright.chromium.launch(executable_path=executable) as browser:
        page = browser.new_page(viewport={"width": 1280, "height": 900}, accept_downloads=True)
        context = page.context
        page.goto(origin)
        login(page, 0, passwords[0])
        expect(page.get_by_role("heading", name="Il tuo allenamento", exact=True)).to_be_visible()
        expect(page.get_by_text("Copia offline disattivata", exact=True)).to_have_count(0)
        page.wait_for_function("!!navigator.serviceWorker.controller")
        context.set_offline(True)
        page.reload()
        expect(page.get_by_role("heading", name="Schede offline non disponibili")).to_be_visible()
        context.set_offline(False)
        page.goto(origin)
        expect(page.get_by_role("heading", name="Il tuo allenamento", exact=True)).to_be_visible()
        expect(page.get_by_text("Copia offline disattivata", exact=True)).to_have_count(0)

        snapshot = server_data(context, origin)
        pending_id = page.evaluate("crypto.randomUUID()")
        title = "Modifica locale ereditata"
        page.evaluate("""async ({snapshot, pendingId, title}) => {
          const db = await new Promise((resolve, reject) => {
            const opening = indexedDB.open('iron-house-workouts', 1);
            opening.onsuccess = () => resolve(opening.result);
            opening.onerror = () => reject(opening.error);
          });
          await new Promise((resolve, reject) => {
            const tx = db.transaction('athlete', 'readwrite');
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
            const store = tx.objectStore('athlete');
            store.delete('offline-device-choice-v1');
            store.put('athlete-0', 'active');
            store.put({ownerId:'athlete-0', snapshot, savedAt:new Date().toISOString(), queue:[{
              operationId:pendingId, createdAt:new Date().toISOString(), body:{action:'workout', memberId:'athlete-0',
                official:false, title, description:'', items:[{exerciseId:'bench', sets:3, reps:'8', weight:null,
                notes:'', description:''}]},
            }]}, 'member:athlete-0');
          });
          db.close();
        }""", {"snapshot": snapshot, "pendingId": pending_id, "title": title})
        context.set_offline(True)
        page.reload()
        expect(page.get_by_role("heading", name="Schede offline non disponibili")).to_be_visible()
        context.set_offline(False)
        context.clear_cookies()
        page.goto(origin)
        login(page, 1, passwords[1])
        open_settings(page)
        copy = page.get_by_role("region", name="Copia locale")
        expect(copy.get_by_role("button", name="Scarica modifiche in JSON")).to_have_count(0)
        context.clear_cookies()
        page.goto(origin)
        login(page, 0, passwords[0])
        open_settings(page)
        expect(copy).to_contain_text("1 modifica da recuperare da una copia precedente.")
        assert page.evaluate("""async () => {
          const db = await new Promise((resolve, reject) => {
            const opening = indexedDB.open('iron-house-workouts', 1);
            opening.onsuccess = () => resolve(opening.result);
            opening.onerror = () => reject(opening.error);
          });
          const store = db.transaction('athlete').objectStore('athlete');
          const read = key => new Promise(resolve => {
            const request = store.get(key);
            request.onsuccess = () => resolve(request.result);
          });
          const [account, active] = await Promise.all([read('member:athlete-0'), read('active')]);
          db.close();
          return account.queue.length === 1 && !('snapshot' in account) && active === undefined;
        }""")
        assert not any(w["title"] == title for w in server_data(context, origin)["workouts"])
        with page.expect_download() as downloaded:
            copy.get_by_role("button", name="Scarica modifiche in JSON").click()
        exported = json.loads(downloaded.value.path().read_text(encoding="utf-8"))
        assert [op["operationId"] for op in exported["operations"]] == [pending_id]
        assert exported["operations"][0]["body"]["title"] == title
        assert "snapshot" not in exported
        discard = copy.get_by_role("button", name="Scarta modifiche precedenti")
        page.once("dialog", lambda dialog: dialog.dismiss())
        discard.click()
        expect(discard).to_be_visible()
        page.once("dialog", lambda dialog: dialog.accept())
        discard.click()
        expect(discard).to_have_count(0)
        page.reload()
        expect(copy).to_contain_text("Copia offline disattivata")
        expect(copy.get_by_role("button", name="Scarica modifiche in JSON")).to_have_count(0)
        page.goto(origin)
        enable_personal_copy(page)
        context.set_offline(True)
        device_time = datetime.fromtimestamp(page.evaluate("Date.now()") / 1000, tz=timezone.utc)
        page.clock.set_fixed_time(device_time + timedelta(days=8))
        page.goto(origin)
        expect(page.get_by_role("heading", name="Schede offline non disponibili")).to_be_visible()


def check_official_offline(playwright, origin, passwords):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    title = "Scheda del trainer disponibile offline"
    with playwright.chromium.launch(executable_path=executable) as browser:
        admin = browser.new_page()
        admin.goto(origin)
        login(admin, 2, passwords[2])
        expect(admin.get_by_text("Trainer di prova", exact=True).first).to_be_visible()
        created = admin.context.request.post(
            origin + "/api/gym", headers=api_headers(admin.context, origin),
            data={"action": "workout", "memberId": "athlete-1", "official": True,
                  "title": title, "description": "Programma ufficiale di prova",
                  "items": [{"exerciseId": "bench", "sets": 3, "reps": "8", "weight": 40}]},
        )
        assert created.status == 201, created.text()
        workout_id = created.json()["id"]
        admin.close()

        athlete = browser.new_page(viewport={"width": 1280, "height": 900})
        athlete.goto(origin)
        login(athlete, 1, passwords[1])
        enable_personal_copy(athlete)
        expect(athlete.get_by_text("App pronta offline", exact=True)).to_be_visible(timeout=20000)
        open_settings(athlete)
        expect(athlete.get_by_role("region", name="Abbonamento")).to_contain_text("Mensile")
        athlete.get_by_role("button", name="Panoramica", exact=True).click()
        expect(athlete.get_by_role("heading", name="Il tuo allenamento", exact=True)).to_be_visible()
        athlete.context.set_offline(True)
        athlete.reload()
        athlete.get_by_role("heading", name=title, exact=True).click()
        expect(athlete.get_by_text("Programma ufficiale di prova")).to_be_visible()
        expect(athlete.get_by_role("button", name="Modifica scheda")).to_have_count(0)
        athlete.get_by_role("button", name="Registra allenamento").click()
        dialog = athlete.get_by_role("dialog")
        dialog.get_by_label("Carico (kg)").fill("42.5")
        dialog.get_by_role("button", name="Registra prestazione").click()
        expect(athlete.get_by_text("1 modifica in attesa di sincronizzazione", exact=False)).to_be_visible()
        athlete.context.set_offline(False)
        expect(athlete.get_by_text("Sincronizzato", exact=True)).to_be_visible(timeout=20000)
        entries = [e for e in server_data(athlete.context, origin)["entries"] if e["workout_id"] == workout_id]
        assert len(entries) == 1 and entries[0]["weight"] == 42.5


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
    enable_personal_copy(page)
    page.wait_for_function("!!navigator.serviceWorker.controller", timeout=60000)
    assert server_data(context, origin)["workouts"] == []
    stop_server()
    context.set_offline(True)
    response = page.reload()
    assert response and response.from_service_worker
    status = page.get_by_role("region", name="Disponibilità offline")
    expect(status.get_by_text("App pronta offline", exact=True)).to_be_visible()
    expect(page.get_by_role("button", name="Chiudi accesso offline", exact=True)).to_be_visible()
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
    open_settings(page)
    expect(page.get_by_role("region", name="Copia locale").get_by_role("button", name="Rimuovi la copia offline")).to_be_disabled()
    page.go_back()
    # Persist the profile without leaving an athlete tab for Chromium to restore
    # alongside the cold-start tab on the next launch.
    page.goto("about:blank")
    context.close()

    # Reopen the same persisted browser profile with the network already disabled.
    context = open_browser(offline=True)
    page = context.pages[0]
    for extra in context.pages[1:]:
        extra.close()
    page.on("pageerror", lambda exc: print("Browser error:", exc, flush=True))
    response = page.goto(origin)
    expect(page.get_by_label("Disponibilità offline")).to_be_visible()
    page.get_by_role("button", name="Panoramica", exact=True).click()
    expect(page.get_by_role("heading", name="Il tuo allenamento")).to_be_visible()
    page.get_by_role("button", name=re.compile("Giorni di allenamento", re.I)).click()
    expect(page.get_by_role("heading", name="Statistiche", exact=True)).to_be_visible()
    expect(page.get_by_text("Statistiche basate sui dati disponibili offline.")).to_be_visible()
    expect(page.locator(".training-summary-value").last).to_have_text("2")
    page.go_back()
    page.get_by_role("button", name=re.compile("Record di carico", re.I)).click()
    expect(page.get_by_role("heading", name="Record attivi", exact=True)).to_be_visible()
    expect(page.locator(".exercise-card")).to_have_count(1)
    expect(page.locator(".exercise-card").first).to_contain_text("42,5")
    page.go_back()
    page.get_by_role("button", name=re.compile("Schede attive", re.I)).click()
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
    with page.expect_response(lambda r: r.url.startswith(origin + "/api/gym?") and r.status == 401):
        context.set_offline(False)
    expect(page.get_by_role("heading", name="Sessione scaduta")).to_be_visible()
    expect(page.get_by_text(PENDING_TITLE, exact=True)).to_have_count(0)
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
    expect(page.get_by_role("heading", name="Schede offline non disponibili")).to_be_visible()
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


def check_workout_timer(playwright, origin, password):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    with playwright.chromium.launch(executable_path=executable) as browser:
        context = browser.new_context(viewport={"width": 390, "height": 700}, has_touch=True, reduced_motion="reduce")
        context.grant_permissions(["notifications"], origin=origin)
        page = context.new_page()
        page.goto(origin)
        page.wait_for_function("!!navigator.serviceWorker.controller", timeout=60000)
        login(page, 3, password)
        expect(page.get_by_role("heading", name="Il tuo allenamento")).to_be_visible()
        if not page.evaluate("!!navigator.serviceWorker.controller"):
            page.goto(origin)
        page.wait_for_function("!!navigator.serviceWorker.controller", timeout=60000)
        workout_id = "fixture-timer"

        def open_timer(resume=False):
            page.get_by_role("button", name="Menu", exact=True).click()
            page.get_by_role("button", name="Le mie schede", exact=True).click()
            page.get_by_role("button", name=re.compile("Cronometro di prova")).click()
            action = "Riprendi allenamento" if resume else "Avvia scheda"
            page.get_by_role("button", name=action, exact=True).click()
            prefix = "Riprendi" if resume else "Avvia"
            expect(page.get_by_role("heading", name=f"{prefix} Cronometro di prova", exact=True)).to_be_visible()

        def next_series_button(series):
            return page.get_by_role("button", name=f"Vai alla serie {series} di 3", exact=True)

        open_timer()
        expect(page.get_by_text("Copia offline disattivata", exact=False)).to_have_count(0)
        expect(page.get_by_role("button", name="Mostra nel pannello notifiche")).to_have_count(0)
        page.get_by_role("button", name="Inizia", exact=True).click()
        quick_log = page.get_by_role("button", name="Registra questa serie", exact=True)
        timer = page.get_by_role("timer", include_hidden=True)
        expect(timer).to_be_visible(timeout=10000)
        expect(timer).not_to_have_text("00:00")
        quick_log.click(timeout=10000)
        quick_dialog = page.get_by_role("dialog", name="Registra questa serie")
        expect(quick_dialog).to_be_visible()
        paused_time = timer.inner_text()
        page.wait_for_timeout(1100)  # Long enough for a running timer to tick.
        expect(timer).to_have_text(paused_time)
        quick_dialog.get_by_role("button", name="Chiudi", exact=True).click()
        expect(page.get_by_role("button", name="Avvia", exact=True)).to_be_visible()
        expect(timer).to_have_text(paused_time)
        quick_log.click()

        def drop_series_response(route):
            payload = route.request.post_data_json if route.request.method == "POST" else {}
            if payload.get("seriesNumber") and payload.get("kind") == "weight":
                assert route.fetch().status == 201
                route.abort()
            else:
                route.continue_()

        page.route("**/api/gym", drop_series_response)
        quick_dialog.get_by_label("Peso (kg)").fill("42.5")
        quick_dialog.get_by_role("button", name="Salva serie").click()
        expect(quick_dialog.get_by_role("alert")).to_have_text("Serie non salvata. Riprova.")
        page.unroute("**/api/gym", drop_series_response)
        quick_dialog.get_by_role("button", name="Riprova", exact=True).click()
        expect(quick_dialog).to_be_hidden()
        expect(page.get_by_role("button", name="Avvia", exact=True)).to_be_visible()
        expect(timer).to_have_text(paused_time)
        expect(next_series_button(2)).to_be_enabled()
        shared_logs = [row for row in server_data(context, origin)["entries"]
                       if row.get("kind") == "weight" and row.get("workout_id") == workout_id]
        assert [(row["series_number"], row["weight"]) for row in shared_logs] == [(1, 42.5)]
        assert shared_logs[0]["id"].startswith("serie:athlete-3:")
        shared_time = page.get_by_role("button", name="Tempo", exact=True)
        expect(shared_time).to_be_enabled(timeout=10000)
        with page.expect_response(lambda response: response.url == origin + "/api/gym" and response.request.method == "POST") as saved_time:
            shared_time.click()
        assert saved_time.value.status == 201
        removed = context.request.post(origin + "/api/gym", headers=api_headers(context, origin),
                                       data={"action": "delete-entry", "id": saved_time.value.json()["id"]})
        assert removed.ok
        for series, weight in ((2, 45), (3, 50)):
            next_series_button(series).click()
            expect(page.get_by_text(f"Serie {series}/3")).to_be_visible()
            expect(timer).to_have_text(paused_time)
            quick_log.click()
            expect(quick_dialog).to_contain_text(f"Serie {series}")
            quick_dialog.get_by_label("Peso (kg)").fill(str(weight))
            quick_dialog.get_by_role("button", name="Salva serie").click()
            expect(quick_dialog).to_be_hidden()
        expect(page.get_by_role("button", name="Serie registrata", exact=True)).to_be_disabled()
        shared_logs = [row for row in server_data(context, origin)["entries"]
                       if row.get("kind") == "weight" and row.get("workout_id") == workout_id]
        assert sorted((row["series_number"], row["weight"]) for row in shared_logs) == [(1, 42.5), (2, 45), (3, 50)]
        for entry in shared_logs:
            assert context.request.post(origin + "/api/gym", headers=api_headers(context, origin),
                                        data={"action": "delete-entry", "id": entry["id"]}).ok
        page.goto(origin)
        # The Worker can now resume or close the session without a local checkpoint.
        open_timer(resume=True)
        expect(page.get_by_text("Registrazioni recuperate.", exact=False)).to_be_visible()
        page.get_by_role("button", name="Termina sessione", exact=True).click()
        page.get_by_role("alertdialog").get_by_role("button", name="Termina", exact=True).click()
        expect(page.get_by_role("heading", name="Allenamento concluso", exact=True)).to_be_visible()
        page.goto(origin)
        enable_personal_copy(page)
        expect(page.get_by_label("Disponibilità offline").get_by_text("App pronta offline", exact=True)).to_be_visible()
        open_timer()
        expect(page.get_by_text("40 kg", exact=True)).to_be_visible()
        page.get_by_role("button", name="Mostra nel pannello notifiche").click()
        page.get_by_role("button", name="Inizia", exact=True).click()
        digit = page.locator(".training-countdown [aria-hidden=true]")
        expect(digit).to_have_text("5")
        assert digit.evaluate("(el) => getComputedStyle(el).animationName") == "none"
        expect(page.get_by_role("timer")).to_be_visible(timeout=7000)
        edge_buttons = {
            "left": page.get_by_role("button", name="Esercizio precedente", exact=True),
            "up": page.get_by_role("button", name="Serie precedente", exact=True),
            "down": page.get_by_role("button", name="Serie successiva", exact=True),
            "right": page.get_by_role("button", name="Esercizio successivo", exact=True),
        }
        expect(page.get_by_role("heading", name=LONG_EXERCISE_NAME, exact=True)).to_be_visible()
        for width, height in ((320, 568), (390, 700), (390, 844), (568, 320)):
            page.set_viewport_size({"width": width, "height": height})
            for edge, button in edge_buttons.items():
                box = button.bounding_box()
                assert box and min(box["width"], box["height"]) >= 44, (edge, box)
                if edge in ("left", "right"):
                    assert abs(box["y"] + box["height"] / 2 - height / 2) <= 1, (edge, box)
                    assert abs(box["x"] if edge == "left" else width - box["x"] - box["width"]) <= 1, (edge, box)
                else:
                    assert abs(box["x"] + box["width"] / 2 - width / 2) <= 1, (edge, box)
                    assert abs(box["y"] if edge == "up" else height - box["y"] - box["height"]) <= 1, (edge, box)
            # Capture all relative positions together while the live timer is running.
            controls = page.locator(".training-buttons").evaluate("""async (container, labels) => {
                await document.fonts.ready;
                await new Promise(resolve => requestAnimationFrame(resolve));
                const controls = {};
                for (const button of container.querySelectorAll('button')) {
                    const label = button.textContent.trim();
                    if (!labels.includes(label)) continue;
                    const box = button.getBoundingClientRect();
                    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
                    const text = [...button.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
                    const range = document.createRange();
                    range.selectNodeContents(text);
                    const lines = [...range.getClientRects()].filter(rect => rect.width > 0);
                    controls[label] = {
                        x: box.x, y: box.y, width: box.width, height: box.height,
                        reachable: button.contains(hit),
                        textFits: lines.length === 1 && lines[0].width < button.clientWidth,
                    };
                }
                return controls;
            }""", ["Stop", "Pausa", "Reset", "Tempo", "Registra questa serie"])
            assert set(controls) == {"Stop", "Pausa", "Reset", "Tempo", "Registra questa serie"}, (width, height, controls)
            for control, box in controls.items():
                assert box["y"] >= 0 and box["y"] + box["height"] <= height and box["height"] >= 44, (control, box)
                assert box["reachable"], (control, box)
                if control != "Registra questa serie":
                    assert box["textFits"], (control, box)
            primary = controls["Pausa"]
            for control in ("Stop", "Reset", "Tempo"):
                assert controls[control]["y"] >= primary["y"] + primary["height"], (width, height, control, controls)
                assert primary["width"] > controls[control]["width"], (width, height, control, controls)
        page.set_viewport_size({"width": 390, "height": 700})
        expect(timer).not_to_have_text("00:00")
        context.set_offline(True)
        for series, weight in enumerate((40, 45, 50), start=1):
            quick_log.click()
            expect(quick_dialog).to_contain_text(f"Serie {series}")
            quick_dialog.get_by_label("Peso (kg)").fill(str(weight))
            quick_dialog.get_by_label("Ripetizioni").fill("8")
            quick_dialog.get_by_role("button", name="Salva serie").click()
            expect(quick_dialog).to_be_hidden()
            expect(page.get_by_role("button", name="Avvia", exact=True)).to_be_visible()
            if series < 3:
                expect(next_series_button(series + 1)).to_be_enabled()
                edge_buttons["down"].click()
            else:
                expect(page.get_by_role("button", name="Serie registrata", exact=True)).to_be_disabled()
        edge_buttons["up"].click()
        edge_buttons["up"].click()
        context.set_offline(False)
        deadline = time.monotonic() + 15
        while True:
            data = server_data(context, origin)
            series_logs = [row for row in data["entries"]
                           if row.get("kind") == "weight" and row.get("workout_id") == workout_id]
            if len(series_logs) >= 3 or time.monotonic() >= deadline:
                break
            page.wait_for_timeout(250)
        assert sorted((row["series_number"], row["weight"], row["sets"], row["reps"]) for row in series_logs) == [
            (1, 40, 1, 8), (2, 45, 1, 8), (3, 50, 1, 8),
        ]
        summary = context.request.get(origin + "/api/gym?compact=1", headers=api_headers(context, origin)).json()["historySummary"]
        assert next(row for row in summary["exercises"] if row["id"] == "fixture-timer-exercise")["record"] == 50
        assert not any(row["item_id"] == "fixture-timer-first" for row in data["annotations"])
        touch = context.new_cdp_session(page)

        def swipe(dx, dy):
            clock = page.get_by_role("timer").bounding_box()
            x = clock["x"] + clock["width"] / 2
            y = clock["y"] + clock["height"] / 2
            touch.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
            for distance in (0.5, 1):
                touch.send("Input.dispatchTouchEvent", {
                    "type": "touchMove", "touchPoints": [{"x": x + dx * distance, "y": y + dy * distance}],
                })
            touch.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})

        expect(edge_buttons["up"]).to_be_disabled()
        swipe(-85, -80)
        expect(page.get_by_text("Serie 1/3")).to_be_visible()
        swipe(0, -80)
        expect(page.get_by_text("Serie 2/3")).to_be_visible()
        swipe(-90, 0)
        expect(page.get_by_role("heading", name="Spinning di prova")).to_be_visible()
        expect(edge_buttons["right"]).to_be_disabled()
        swipe(90, 0)
        expect(page.get_by_text("Serie 1/3")).to_be_visible()
        edge_buttons["right"].click()
        swipe(0, 80)
        expect(page.get_by_text("Serie 3/3")).to_be_visible()
        swipe(0, -80)
        expect(page.get_by_role("heading", name="Spinning di prova")).to_be_visible()
        expect(page.get_by_text("Serie 1/2")).to_be_visible()
        edge_buttons["down"].click()
        expect(page.get_by_text("Serie 2/2")).to_be_visible()
        expect(edge_buttons["down"]).to_be_disabled()
        swipe(0, -80)
        expect(page.get_by_text("Serie 2/2")).to_be_visible()
        # Release the touch emulation session before changing the network state.
        touch.detach()

        def wait_for_timer_notification(status):
            deadline = time.monotonic() + 10
            while True:
                body = page.evaluate("""async () => {
                    const reg = await navigator.serviceWorker.getRegistration();
                    const [notification] = await reg.getNotifications({tag: 'iron-house-training'});
                    return notification?.body ?? '';
                }""")
                if body.startswith(f"{status} · "):
                    return
                assert time.monotonic() < deadline, body
                page.wait_for_timeout(100)

        wait_for_timer_notification("In pausa")
        page.get_by_role("button", name="Avvia", exact=True).click()
        wait_for_timer_notification("In corso")
        worker = context.service_workers[0]
        assert worker.evaluate("""async () => {
          const [notification] = await self.registration.getNotifications({tag: 'iron-house-training'});
          if (notification?.title !== 'Cronometro Iron House') return false;
          const client = (await self.clients.matchAll({type: 'window'}))[0];
          const obsolete = await sendWorkoutCommand(client, {
            ...notification.data, sessionId:crypto.randomUUID(), action:'pause', commandId:crypto.randomUUID(),
          }, 2000);
          return !obsolete && await sendWorkoutCommand(client, {
            ...notification.data, action:'pause', commandId:crypto.randomUUID(),
          }, 2000);
        }""")
        expect(page.get_by_role("button", name="Avvia", exact=True)).to_be_visible()
        expect(page.get_by_role("button", name="Tempo", exact=True)).to_be_enabled()
        context.set_offline(True)
        page.get_by_role("button", name="Tempo", exact=True).click()
        expect(page.get_by_role("status").filter(has_text="salvato sul dispositivo")).to_be_visible()
        expect(page.get_by_role("button", name="Tempo", exact=True)).to_be_disabled()
        time_name = "Intervallo in bici"
        notice = page.get_by_role("button", name=re.compile("Dai un nome al tempo"))
        notice.click()
        naming = page.get_by_role("dialog", name="Dai un nome al tempo")
        expect(naming.get_by_role("button", name="Salva nome")).to_be_disabled()
        naming.get_by_role("textbox", name="Nome del tempo").fill(time_name)
        naming.get_by_role("button", name="Salva nome").click()
        expect(naming).to_be_hidden()
        expect(notice).to_contain_text(time_name)
        page.get_by_role("button", name="Avvia", exact=True).click()
        expect(page.get_by_role("button", name="Pausa", exact=True)).to_be_visible()
        expect(page.get_by_role("timer")).not_to_have_text("00:00")
        page.get_by_role("button", name="Reset", exact=True).click()
        expect(page.get_by_role("timer")).to_have_text("00:00")
        expect(page.get_by_role("button", name="Avvia", exact=True)).to_be_visible()
        expect(page.get_by_role("button", name="Tempo", exact=True)).to_be_disabled()
        page.wait_for_function("""async () => {
          const reg = await navigator.serviceWorker.getRegistration();
          const [notification] = await reg.getNotifications({tag: 'iron-house-training'});
          return notification?.body === 'In pausa · 00:00';
        }""")
        page.reload()
        page.get_by_role("button", name="Riprendi allenamento", exact=True).click()
        page.get_by_role("button", name="Apri sessione in pausa", exact=True).click()
        expect(page.get_by_role("button", name="Avvia", exact=True)).to_be_visible()
        expect(page.get_by_role("timer")).to_have_text("00:00")
        expect(page.get_by_text("Serie 2/2")).to_be_visible()
        page.get_by_role("button", name="Stop", exact=True).click()
        page.get_by_role("button", name="Termina", exact=True).click()
        expect(page.get_by_role("heading", name="Allenamento concluso")).to_be_visible()
        expect(page.get_by_role("listitem").filter(has_text=time_name)).to_contain_text("Spinning di prova · Serie 2")
        page.wait_for_function("""async () => {
          const reg = await navigator.serviceWorker.getRegistration();
          return (await reg.getNotifications({tag: 'iron-house-training'})).length === 0;
        }""")
        page.get_by_role("button", name="Torna alla scheda").click()
        expect(page.get_by_role("heading", name="Tempi registrati")).to_be_visible()
        expect(page.get_by_text(time_name, exact=True)).to_be_visible()
        expect(page.get_by_role("button", name="Avvia scheda", exact=True)).to_be_focused()
        context.set_offline(False)
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            entries = server_data(context, origin)["entries"]
            times = [entry for entry in entries if entry.get("kind") == "timed_set" and entry.get("workout_id") == workout_id]
            if times and times[0]["note"] == time_name:
                break
            page.wait_for_timeout(250)
        assert len(times) == 1, "Il parziale salvato offline deve raggiungere il Worker una sola volta"
        assert times[0]["series_number"] == 2 and times[0]["exercise_id"] == "bike"
        assert times[0]["duration"] > 0 and times[0]["note"] == time_name

        selected_time = times[0]
        second_time = context.request.post(origin + "/api/gym", headers=api_headers(context, origin), data={
            "action": "entry", "kind": "timed_set", "workoutId": workout_id, "exerciseId": selected_time["exercise_id"],
            "itemId": selected_time["workout_item_id"], "seriesNumber": 1, "duration": 2.3, "weight": 0,
            "reps": 1, "sets": 1, "date": selected_time["performed_at"], "operationId": page.evaluate("crypto.randomUUID()"),
            "expectedMemberId": selected_time["member_id"],
        })
        assert second_time.status == 201
        kept_id = second_time.json()["id"]

        page.goto(origin)
        page.get_by_role("button", name="Menu", exact=True).click()
        page.get_by_role("button", name="Le mie schede", exact=True).click()
        page.get_by_role("button", name=re.compile("Cronometro di prova")).click()
        history = page.locator(".workout-time-history")
        selected_row = history.get_by_role("listitem").filter(has_text=time_name)
        kept_row = history.get_by_role("listitem").filter(
            has=page.get_by_role("button", name=re.compile(r"^Elimina tempo Spinning di prova, serie 1,"))
        )
        expect(kept_row).to_contain_text("Spinning di prova")
        delete = selected_row.get_by_role("button", name=re.compile(r"^Elimina tempo\b"))
        deletion_dialog = page.get_by_role("alertdialog", name="Eliminare questo tempo?")
        context.set_offline(True)
        expect(history.get_by_role("status")).to_have_text("Torna online per eliminare un tempo.")
        expect(delete).to_be_disabled()
        expect(deletion_dialog).to_have_count(0)
        expect(selected_row).to_be_visible()
        context.set_offline(False)
        expect(delete).to_be_enabled()
        expect(history.get_by_role("status")).to_have_count(0)
        delete.click()
        deletion_dialog.get_by_role("button", name="Annulla", exact=True).click()
        expect(deletion_dialog).to_be_hidden()
        expect(selected_row).to_be_visible()
        assert any(entry["id"] == selected_time["id"] for entry in server_data(context, origin)["entries"])

        delete.click()
        deletion_dialog.get_by_role("button", name="Conferma", exact=True).click()
        expect(deletion_dialog).to_be_hidden()
        expect(selected_row).to_have_count(0)
        expect(kept_row).to_be_visible()
        remaining_ids = {entry["id"] for entry in server_data(context, origin)["entries"]
                         if entry.get("kind") == "timed_set" and entry.get("workout_id") == workout_id}
        assert remaining_ids == {kept_id}
        from workout_motion_browser import check_workout_motion
        check_workout_motion(page, origin, api_headers, swipe_touch)
        context.close()


def check_reminder_settings(playwright, origin, password):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    with playwright.chromium.launch(executable_path=executable) as browser:
        context = browser.new_context(viewport={"width": 390, "height": 700})
        context.add_init_script("""(() => {
          const key = 'fixture-reminder-subscription';
          Object.defineProperty(Notification, 'permission', {
            get: () => localStorage.getItem('fixture-reminder-allow') ? 'granted' : 'default',
          });
          const subscription = {
            endpoint:'https://fcm.googleapis.com/fcm/send/browser-fixture',
            options:{applicationServerKey:null},
            toJSON:() => ({keys:{auth:'browser-auth',p256dh:'browser-public-key'}}),
            unsubscribe:async () => { localStorage.removeItem(key); return true; },
          };
          PushManager.prototype.getSubscription = async () => localStorage.getItem(key) ? subscription : null;
          PushManager.prototype.subscribe = async ({applicationServerKey,userVisibleOnly}) => {
            if (!applicationServerKey.byteLength || !userVisibleOnly) throw new Error('Dati di iscrizione mancanti');
            if (!localStorage.getItem('fixture-reminder-allow')) throw new DOMException('Denied','NotAllowedError');
            localStorage.setItem(key, 'true');
            return subscription;
          };
        })()""")
        page = context.new_page()
        page.goto(origin)
        page.wait_for_function("!!navigator.serviceWorker.controller", timeout=60000)
        login(page, 3, password)
        expect(page.get_by_role("heading", name="Il tuo allenamento")).to_be_visible()
        saved = {"morning": False, "evening": False}
        actions = []

        def push_fixture(route):
            if route.request.method == "GET":
                route.fulfill(json={"publicKey": "BA"}, status=200)
                return
            body = route.request.post_data_json
            action = body["action"]
            actions.append(action)
            if action == "enable":
                saved.update(morning=body["morning"], evening=body["evening"])
            if action == "disable":
                saved.update(morning=False, evening=False)
            route.fulfill(json=saved if action in ("enable", "status") else {"ok": True}, status=200)

        page.route("**/api/push", push_fixture)
        open_settings(page)
        card = page.get_by_role("region", name="Notifiche programmate")
        morning = card.get_by_role("checkbox", name=re.compile("Motivazione del mattino"))
        evening = card.get_by_role("checkbox", name=re.compile("Riposo della sera"))
        expect(morning).not_to_be_checked()
        expect(evening).not_to_be_checked()
        morning.check()
        card.get_by_role("button", name="Attiva su questo dispositivo").click()
        expect(card.get_by_role("alert")).to_contain_text("Permesso non concesso")
        assert "enable" not in actions
        page.evaluate("localStorage.setItem('fixture-reminder-allow','true')")
        card.get_by_role("button", name="Attiva su questo dispositivo").click()
        expect(card.get_by_text("Promemoria attivi su questo dispositivo.")).to_be_visible()
        assert saved == {"morning": True, "evening": False}
        evening.check()
        card.get_by_role("button", name="Salva preferenze").click()
        assert saved == {"morning": True, "evening": True}
        card.get_by_role("button", name="Invia notifica di prova").click()
        expect(card.get_by_text(re.compile("Prova inviata al servizio push"))).to_be_visible()
        page.reload()
        expect(morning).to_be_checked()
        expect(evening).to_be_checked()
        morning.uncheck()
        evening.uncheck()
        card.get_by_role("button", name="Salva preferenze").click()
        expect(card.get_by_text("Promemoria disattivati su questo dispositivo.")).to_be_visible()
        assert actions == ["enable", "enable", "test", "status", "disable"]
        context.close()


def check_workout_sharing(playwright, origin, passwords):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    with playwright.chromium.launch(executable_path=executable) as browser:
        author = browser.new_page()
        author.goto(origin)
        login(author, 3, passwords[3])
        author.get_by_role("button", name=re.compile("Cronometro di prova")).click()
        author.get_by_role("button", name="Condividi scheda").click()
        share_weights = author.get_by_role("checkbox", name="Includi i carichi della scheda")
        expect(share_weights).not_to_be_checked()
        author.get_by_role("button", name="Crea link pubblico").click()
        link_field = author.get_by_label("Link pubblico", exact=True)
        expect(link_field).to_have_value(re.compile(r"/scheda/[A-Za-z0-9_-]{43}$"))
        private_link = link_field.input_value()

        guest = browser.new_page(viewport={"width": 390, "height": 700})
        guest.goto(private_link)
        expect(guest.get_by_role("heading", name="Cronometro di prova", exact=True)).to_be_visible()
        expect(guest.get_by_text("40 kg", exact=True)).to_have_count(0)
        author.get_by_role("button", name="Sostituisci link").click()
        expect(share_weights).not_to_be_checked()
        share_weights.check()
        author.get_by_role("button", name="Conferma sostituzione").click()
        expect(link_field).not_to_have_value(private_link)
        expect(link_field).to_have_value(re.compile(r"/scheda/[A-Za-z0-9_-]{43}$"))
        link = link_field.input_value()

        guest.goto(link)
        expect(guest.get_by_role("heading", name="Cronometro di prova", exact=True)).to_be_visible()
        expect(guest.get_by_text("40 kg", exact=True)).to_be_visible()
        expect(guest.get_by_role("button", name="Salva una copia")).to_have_count(0)
        expect(guest.get_by_text("atleta.timer", exact=True)).to_be_visible()
        token = link.rsplit("/", 1)[1]
        payload = guest.evaluate("token => fetch('/api/workout-shares/'+token).then(r => r.json())",token)
        assert not payload["signedIn"]
        assert set(payload["workout"]["items"][0]) == {"name","machineName","sets","reps","weight"}
        expect(guest.get_by_text("Nota riservata del programma")).to_have_count(0)
        changed = author.evaluate("""async () => {
            const data = await fetch('/api/gym').then(r => r.json());
            const workout = data.workouts.find(row => row.id === 'fixture-timer');
            const items = data.items.filter(item => item.workout_id===workout.id).map(item=>({
                id:item.id,exerciseId:item.exercise_id,sets:item.sets,reps:item.reps,
                weight:item.position===0 ? 44 : item.target_weight,
            }));
            const response = await fetch('/api/gym', {
                method:'POST', headers:{'Content-Type':'application/json'},
                body:JSON.stringify({action:'workout',id:workout.id,version:workout.version,memberId:workout.member_id,title:workout.title,official:false,items}),
            });
            return response.status;
        }""")
        assert changed == 200
        guest.reload()
        expect(guest.get_by_text("40 kg", exact=True)).to_be_visible()
        guest.get_by_text("Richiedi un invito alla palestra", exact=True).click()
        guest.get_by_label("Nome e cognome").fill("Visitatore condivisione")
        guest.get_by_label("Email", exact=True).fill("condivisione@example.test")
        guest.get_by_role("button", name="Invia richiesta").click()
        expect(guest.get_by_role("status")).to_contain_text("Richiesta ricevuta")
        duplicate = guest.evaluate("""async token => {
            const response = await fetch('/api/workout-shares/' + token + '/request-invite', {
                method:'POST', headers:{'Content-Type':'application/json'},
                body:JSON.stringify({name:'Visitatore condivisione',email:'condivisione@example.test'})
            });
            return response.status;
        }""",token)
        assert duplicate == 202

        admin = browser.new_page()
        admin.goto(origin)
        login(admin, 2, passwords[2])
        admin.get_by_role("button", name="Admin", exact=True).click()
        admin.get_by_role("button", name=re.compile("Notifiche")).click()
        expect(admin.get_by_role("heading", name="Richieste di invito")).to_be_visible()
        expect(admin.get_by_text("1 richiesta in attesa.", exact=True)).to_be_visible()
        expect(admin.get_by_text("condivisione@example.test", exact=True)).to_be_visible()
        admin.get_by_role("button", name="Aggiungi iscritto", exact=True).click()
        expect(admin.get_by_label("Email", exact=True)).to_have_value("condivisione@example.test")
        admin.get_by_role("button", name="Salva iscritto", exact=True).click()
        admin.get_by_label("La tua password amministratore").fill(passwords[2])
        admin.get_by_role("button", name="Solo link", exact=True).click()
        expect(admin.get_by_role("heading", name="Link pronto", exact=True)).to_be_visible()
        admin.get_by_role("button", name="Chiudi", exact=True).last.click()
        expect(admin.get_by_text("Nessuna richiesta di invito in attesa.", exact=True)).to_be_visible()

        recipient = browser.new_page()
        recipient.goto(link)
        recipient.get_by_role("link", name="Accedi per salvare").click()
        login(recipient, 1, passwords[1])
        expect(recipient.get_by_role("heading", name="Cronometro di prova", exact=True)).to_be_visible()
        expect(recipient.get_by_text("Richiedi un invito alla palestra", exact=True)).to_have_count(0)
        recipient.get_by_role("button", name="Salva una copia").click()
        expect(recipient.get_by_text("Scheda Cronometro di prova di atleta.timer", exact=True)).to_be_visible()
        copy_link = recipient.get_by_role("link", name="Apri copia")
        first_copy = copy_link.get_attribute("href")
        recipient.reload()
        recipient.get_by_role("button", name="Salva una copia").click()
        expect(recipient.get_by_role("status")).to_contain_text("Hai già salvato questa scheda.")
        assert copy_link.get_attribute("href") == first_copy
        copy_link.click()
        expect(recipient.get_by_role("heading", name="Scheda Cronometro di prova di atleta.timer", exact=True)).to_be_visible()

        author.get_by_role("button", name="Revoca link", exact=True).click()
        author.get_by_role("button", name="Conferma revoca", exact=True).click()
        expect(author.get_by_text("Nessun link attivo", exact=True)).to_be_visible()
        guest.reload()
        expect(guest.get_by_role("heading", name="Scheda non disponibile")).to_be_visible()
        recipient.reload()
        expect(recipient.get_by_role("heading", name="Scheda Cronometro di prova di atleta.timer", exact=True)).to_be_visible()


def main():
    dist_path = Path(os.environ.get("PWA_TEST_DIST", ROOT / "dist")).resolve()
    dist_config = dist_path / "server/wrangler.json"
    if not dist_config.exists():
        raise SystemExit("Esegui prima la build di produzione.")
    smoke_engines = os.environ.get("PWA_SMOKE_ENGINES", "")
    schedule_only = os.environ.get("PWA_WORKOUT_SCHEDULE_ONLY") == "1"
    calendar_only = os.environ.get("PWA_WORKOUT_CALENDAR_ONLY") == "1"
    sessions_only = os.environ.get("PWA_SESSIONS_ONLY") == "1"
    with tempfile.TemporaryDirectory(prefix="iron-pwa-e2e-") as tmp:
        directory = Path(tmp)
        previous_config = None
        if previous_dist := os.environ.get("PWA_PREVIOUS_DIST"):
            previous = directory / "previous"
            shutil.copytree(Path(previous_dist).resolve(), previous)
            previous_config = previous / "server/wrangler.json"
            config = json.loads(previous_config.read_text())
            local = json.loads((ROOT / "wrangler.json").read_text())
            for binding in ("name", "vars", "d1_databases"):
                config[binding] = local[binding]
            config.pop("account_id", None)
            config.pop("legacy_env", None)
            previous_config.write_text(json.dumps(config), encoding="utf-8")
        env = {**os.environ, "SITES_RUNTIME_ROOT": str(directory / "runtime"),
               "CI": "1", "WRANGLER_SEND_METRICS": "false", "XDG_CONFIG_HOME": str(directory / "config")}
        passwords = seed_local_db(directory, env)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        protocol = "https" if smoke_engines else "http"
        origin = f"{protocol}://127.0.0.1:{port}"
        # Wrangler creates a self-signed certificate for this isolated server.
        opener = build_opener(ProxyHandler({}), HTTPSHandler(context=ssl._create_unverified_context()))
        args = ["--local", "--persist-to",
                str(directory / "state"), "--ip", "127.0.0.1", "--port", str(port), "--inspector-port", "0",
                "--local-protocol", protocol,
                "--var", f"CSP_MODE:{os.environ.get('PWA_CSP_MODE', 'report')}"]
        with (directory / "wrangler.log").open("w+") as log:
            server = None

            def stop_server():
                if server is not None and server.poll() is None:
                    os.killpg(server.pid, signal.SIGTERM)
                    server.wait(timeout=10)

            def start_server(config=dist_config):
                nonlocal server
                server = subprocess.Popen(WRANGLER + ["dev", "--config", str(config)] + args, cwd=ROOT, env=env, stdout=log,
                                          stderr=subprocess.STDOUT, start_new_session=True)
                deadline = time.monotonic() + 45
                while time.monotonic() < deadline and server.poll() is None:
                    try:
                        with opener.open(origin + "/api/health", timeout=1) as response:
                            if response.status == 200:
                                return
                    except (URLError, OSError):
                        time.sleep(0.2)
                log.seek(0)
                raise RuntimeError("Avvio Worker fallito\n" + log.read()[-3000:])

            def run_communications(playwright):
                stop_server()
                subprocess.run(WRANGLER + ["d1", "execute", "DB", "--local", "--persist-to",
                                           str(directory / "state"), "--config", "wrangler.json",
                                           "--command", communication_fixtures()],
                               cwd=ROOT, env=env, check=True, stdin=subprocess.DEVNULL)
                start_server()
                check_communications(playwright, origin, passwords, api_headers)
                print("OK: comunicazioni aggiornate al ritorno in primo piano e paginazione di avvisi e modelli")

            try:
                start_server()
                with sync_playwright() as playwright:
                    if smoke_engines:
                        check_pwa_smoke(playwright, smoke_engines.split(","), origin, directory, passwords[3],
                                        start_server, stop_server, login, enable_personal_copy, server_data)
                        return
                    if os.environ.get("PWA_COMMUNICATIONS_ONLY") == "1":
                        run_communications(playwright)
                        return
                    if calendar_only:
                        check_workout_calendar(playwright, origin, passwords, login, api_headers, enable_personal_copy)
                        print("OK: calendario, spostamento ufficiale offline, sincronizzazione e ripristino")
                        return
                    if schedule_only:
                        check_workout_schedule(playwright, origin, passwords, login, api_headers, enable_personal_copy)
                        print("OK: pianificazione settimanale, proposta del giorno e sincronizzazione")
                        return
                    if sessions_only:
                        check_workout_session_history(playwright, origin, passwords[4], login, api_headers, enable_personal_copy)
                        print("OK: sessioni, ripresa offline, risposta persa, RPE e RIR e confronto")
                        return
                    check_access_recovery(playwright, origin, passwords[3], login, api_headers, enable_personal_copy)
                    if os.environ.get("PWA_ACCESS_ONLY") == "1":
                        return
                    check_activation_username(playwright, origin)
                    check_sidebar_after_login(playwright, origin, passwords)
                    browser_scenario(playwright, origin, directory, passwords, start_server, stop_server)
                    check_pwa_recovery(playwright, origin, passwords)
                    check_device_choice(playwright, origin, passwords)
                    check_official_offline(playwright, origin, passwords)
                    if previous_config:
                        check_release_update(
                            playwright, origin, directory, passwords[1], start_server, stop_server, previous_config,
                        )
                        print("OK: aggiornamento fra due release e sincronizzazione senza duplicati")
                    check_single_window(playwright, origin, passwords[3], login, enable_personal_copy)
                    print("OK: finestra unica per account, subentro offline e browser indipendenti")
                    # The next scenarios start with a fresh login window.
                    # All browser contexts share the local Worker's source IP.
                    stop_server()
                    subprocess.run(WRANGLER + ["d1", "execute", "DB", "--local", "--persist-to",
                                               str(directory / "state"), "--config", "wrangler.json",
                                               "--command", "DELETE FROM auth_rate_limits"],
                                   cwd=ROOT, env=env, check=True, stdin=subprocess.DEVNULL)
                    start_server()
                    check_workout_timer(playwright, origin, passwords[3])
                    print("OK: cronometro, comandi della notifica, ripresa e sincronizzazione dei parziali")
                    check_reminder_settings(playwright, origin, passwords[3])
                    print("OK: impostazioni notifiche, rifiuto del permesso, attivazione, prova e disattivazione")
                    check_workout_sharing(playwright, origin, passwords)
                    print("OK: condivisione della scheda, richiesta amministratore, ritorno dal login, copia e revoca")
                    check_workout_variants(playwright, origin, passwords)
                    print("OK: varianti, carichi iniziali, modifica offline e riservatezza")
                    check_workout_csv_import(playwright, origin, passwords)
                    print("OK: importazione CSV personale e ufficiale")
                    check_ui_accessibility(playwright, origin, passwords)
                    print("OK: navigazione da tastiera, focus e interfaccia responsiva")
                    check_workout_audit(playwright, origin, passwords)
                    print("OK: appunti delle prestazioni, decimali, ultimo carico e storico archiviato")
                    check_membership_offline(playwright, origin, passwords, login, api_headers, enable_personal_copy, server_data)
                    print("OK: avviso abbonamento, blocco WebApp e recupero della coda offline")
                    check_bulk_expiry_block(playwright, origin, passwords, login, api_headers)
                    print("OK: pressione prolungata, annullamento e blocco delle sole scadenze passate")
                    check_warmup(playwright, origin, passwords[3], enable_personal_copy)
                    print("OK: riscaldamento a durata singola da catalogo, scheda, cronometro e copia offline")
                    check_annotation_offline(playwright, origin, passwords[0], enable_personal_copy, open_settings)
                    print("OK: appunti e peso offline, replay senza duplicati, conflitti e rimozione della copia")
                    check_workout_schedule(playwright, origin, passwords, login, api_headers, enable_personal_copy)
                    print("OK: pianificazione settimanale, proposta del giorno e sincronizzazione")
                    check_workout_session_history(playwright, origin, passwords[4], login, api_headers, enable_personal_copy)
                    print("OK: sessioni, ripresa offline, risposta persa, RPE e RIR e confronto")
                    check_workout_calendar(playwright, origin, passwords, login, api_headers, enable_personal_copy)
                    print("OK: calendario, spostamento ufficiale offline, sincronizzazione e ripristino")
                    run_communications(playwright)
                print("OK: validazione nome utente, menu al primo accesso, uso a freddo offline, modifica, progressione, sincronizzazione e isolamento")
            finally:
                stop_server()


if __name__ == "__main__":
    main()
