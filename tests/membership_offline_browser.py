"""Verify expiry notices and protection of an athlete's offline queue."""

from datetime import datetime, timedelta
import os
import shutil
from zoneinfo import ZoneInfo

from playwright.sync_api import expect


def check_membership_offline(playwright, origin, passwords, login, api_headers, enable_personal_copy, server_data):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    today = datetime.now(ZoneInfo("Europe/Rome")).date()
    expiry = (today + timedelta(days=7)).isoformat()
    certificate = (today - timedelta(days=1)).isoformat()
    note = "Registrazione da recuperare dopo lo sblocco"
    blocked_heading = "Accesso alla WebApp bloccato"
    gym_url = origin + "/api/gym"

    with playwright.chromium.launch(executable_path=executable) as browser:
        admin = browser.new_page()
        admin.goto(origin)
        login(admin, 2, passwords[2])
        expect(admin.get_by_text("Trainer di prova", exact=True).first).to_be_visible()

        def set_access(blocked, subscription_date=expiry, certificate_date=certificate):
            response = admin.context.request.post(
                gym_url, headers=api_headers(admin.context, origin),
                data={"action": "member", "id": "athlete-3", "name": "Atleta cronometro",
                      "email": "user3@example.test", "role": "user", "status": "active",
                      "app_access_blocked": blocked, "subscription_expires_on": subscription_date,
                      "medical_certificate_expires_on": certificate_date,
                      "currentPassword": passwords[2]},
            )
            assert response.ok, response.text()

        def dismiss_expiry_notice(page, *, online):
            dialog = page.get_by_role("dialog", name="Avviso scadenze", exact=True)
            expect(dialog).to_be_visible()
            expect(dialog).to_contain_text("Per qualsiasi problema, rivolgiti al desk della palestra.")
            expect(dialog).to_contain_text("Abbonamento in scadenza tra 7 giorni")
            expect(dialog.locator(f'time[datetime="{expiry}"]')).to_be_visible()
            certificate_date = dialog.locator(f'time[datetime="{certificate}"]')
            if online:
                expect(dialog).to_contain_text("Certificato medico scaduto")
                expect(certificate_date).to_be_visible()
            else:
                expect(certificate_date).to_have_count(0)
            dialog.get_by_role("button", name="Ho capito", exact=True).click()
            expect(dialog).not_to_be_visible()
            return dialog

        set_access(False)
        athlete = browser.new_page(viewport={"width": 1280, "height": 900})
        athlete.goto(origin)
        login(athlete, 3, passwords[3])
        startup_dialog = dismiss_expiry_notice(athlete, online=True)
        athlete.get_by_role("button", name="Le mie schede", exact=True).click()
        expect(athlete.get_by_role("heading", name="Le mie schede", exact=True)).to_be_visible()
        expect(startup_dialog).to_have_count(0)
        expect(athlete.get_by_role("region", name="Avviso abbonamento")).to_contain_text(
            "Abbonamento in scadenza tra 7 giorni"
        )
        expect(athlete.get_by_role("region", name="Avviso abbonamento").locator("time")).to_have_attribute("datetime", expiry)
        enable_personal_copy(athlete)
        expect(athlete.get_by_text("App pronta offline", exact=True)).to_be_visible(timeout=20000)

        online_only = browser.new_page(viewport={"width": 390, "height": 844}, has_touch=True)
        online_only.goto(origin)
        login(online_only, 3, passwords[3])
        mobile_notice = online_only.get_by_role("dialog", name="Avviso scadenze", exact=True)
        expect(mobile_notice).to_be_visible()
        box = mobile_notice.bounding_box()
        assert box and 0 <= box["x"] and box["x"] + box["width"] <= 390.5
        dismiss_expiry_notice(online_only, online=True)
        expect(online_only.get_by_role("heading", name="Il tuo allenamento", exact=True)).to_be_visible()

        athlete.context.set_offline(True)
        response = athlete.goto(origin)
        assert response and response.from_service_worker
        dismiss_expiry_notice(athlete, online=False)
        expect(athlete.get_by_role("button", name="Chiudi accesso offline", exact=True)).to_be_visible()
        expect(athlete.get_by_role("region", name="Avviso abbonamento")).to_be_visible()
        athlete.get_by_role("button", name="Le mie schede", exact=True).click()
        athlete.get_by_role("heading", name="Cronometro di prova", exact=True).click()
        athlete.get_by_role("button", name="Registra allenamento", exact=True).first.click()
        form = athlete.get_by_role("dialog")
        form.get_by_label("Carico (kg)").fill("42.5")
        form.get_by_label("Note").fill(note)
        form.get_by_role("button", name="Registra prestazione").click()
        expect(athlete.get_by_text("1 modifica in attesa di sincronizzazione", exact=False)).to_be_visible()

        try:
            set_access(True)
            online_only.bring_to_front()
            online_only.evaluate("window.dispatchEvent(new Event('focus'))")
            expect(online_only.get_by_role("heading", name=blocked_heading)).to_be_visible()
            athlete.context.set_offline(False)
            expect(athlete.get_by_role("heading", name=blocked_heading)).to_be_visible(timeout=20000)
            blocked_response = athlete.context.request.get(gym_url, headers=api_headers(athlete.context, origin))
            assert blocked_response.status == 403 and blocked_response.json()["code"] == "app_access_blocked"
            athlete.context.set_offline(True)
            athlete.goto(origin)
            expect(athlete.get_by_role("heading", name="Schede offline non disponibili")).to_be_visible()
            expect(athlete.get_by_text("Cronometro di prova", exact=True)).to_have_count(0)
        finally:
            athlete.context.set_offline(False)
            set_access(False)

        athlete.goto(origin + "/?online=1")
        dismiss_expiry_notice(athlete, online=True)
        expect(athlete.get_by_role("heading", name="Il tuo allenamento", exact=True)).to_be_visible()
        expect(athlete.get_by_text("Sincronizzato", exact=True)).to_be_visible(timeout=20000)
        entries = [entry for entry in server_data(athlete.context, origin)["entries"] if entry["note"] == note]
        assert len(entries) == 1 and entries[0]["weight"] == 42.5

        # A future subscription beyond the notice window plus no certificate
        # date leaves the athlete's dashboard immediately available.
        set_access(False, (today + timedelta(days=31)).isoformat(), None)
        athlete.goto(origin + "/?online=1")
        expect(athlete.get_by_role("heading", name="Il tuo allenamento", exact=True)).to_be_visible()
        expect(startup_dialog).to_have_count(0)
        set_access(False, None, None)


def check_bulk_expiry_block(playwright, origin, passwords, login, api_headers):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    today = datetime.now(ZoneInfo("Europe/Rome")).date()
    yesterday = (today - timedelta(days=1)).isoformat()
    tomorrow = (today + timedelta(days=1)).isoformat()
    gym_url = origin + "/api/gym"

    with playwright.chromium.launch(executable_path=executable) as browser:
        page = browser.new_page(viewport={"width": 1280, "height": 900})
        page.goto(origin)
        login(page, 2, passwords[2])
        manage = page.get_by_role("button", name="Gestione palestra", exact=True)
        expect(manage).to_be_visible()
        headers = api_headers(page.context, origin)

        def create_member(name, subscription=None, certificate=None):
            response = page.context.request.post(
                gym_url, headers=headers,
                data={
                    "action": "member", "name": f"Collaudo blocco {name}",
                    "email": f"collaudo-blocco-{name}@example.test",
                    "role": "user", "status": "active",
                    "subscription_expires_on": subscription, "medical_certificate_expires_on": certificate,
                },
            )
            assert response.ok, response.text()
            return response.json()["id"]

        subscription = create_member("abbonamento", subscription=yesterday)
        certificate = create_member("certificato", certificate=yesterday)
        both = create_member("entrambe", subscription=yesterday, certificate=yesterday)
        today_valid = create_member("oggi", subscription=today.isoformat(), certificate=tomorrow)
        without_dates = create_member("senzadate")

        def blocked():
            response = page.context.request.get(
                gym_url, headers=headers, params={"adminList": "members", "query": "Collaudo blocco"},
            )
            assert response.ok, response.text()
            members = response.json()["items"]
            assert {member["id"] for member in members} == {subscription, certificate, both, today_valid, without_dates}
            return {member["id"] for member in members if member["app_access_blocked"]}

        manage.click()
        page.get_by_role("button", name="Iscritti", exact=True).click()
        # A filter can hide every eligible athlete without changing the bulk action's scope.
        page.get_by_label("Cerca un iscritto", exact=True).fill("Collaudo blocco oggi")
        expect(page.get_by_role("row").filter(has_text="Collaudo blocco oggi")).to_be_visible()
        expect(page.get_by_role("row").filter(has_text="Collaudo blocco abbonamento")).to_have_count(0)
        trigger = page.get_by_role("button", name="Tieni premuto per bloccare gli atleti con scadenze passate", exact=True)
        confirm = page.get_by_role("dialog", name="Bloccare gli atleti con scadenze passate?")

        trigger.click()
        expect(confirm).to_have_count(0)
        assert blocked() == set()

        trigger.scroll_into_view_if_needed()
        box = trigger.bounding_box()
        assert box
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        # Moving outside invalidates the hold even if the pointer returns before release.
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(0, 0)
        page.wait_for_timeout(3200)
        page.mouse.move(x, y)
        page.mouse.up()
        expect(confirm).to_have_count(0)
        assert blocked() == set()

        page.mouse.move(x, y)
        page.mouse.down()
        page.wait_for_timeout(3200)
        page.mouse.up()
        expect(confirm).to_be_visible()
        expect(confirm.get_by_role("status").filter(has_text="Verranno bloccati 3 atleti.")).to_be_visible()
        assert blocked() == set()
        confirm.get_by_role("button", name="Annulla", exact=True).click()
        expect(confirm).not_to_be_visible()
        assert blocked() == set()

        trigger.focus()
        page.keyboard.down("Space")
        page.wait_for_timeout(3200)
        page.keyboard.up("Space")
        expect(confirm).to_be_visible()
        confirm.get_by_label("La tua password attuale", exact=True).fill(passwords[2])
        confirm.get_by_role("button", name="Blocca gli atleti", exact=True).click()
        expect(confirm).not_to_be_visible()
        expect(page.get_by_text("Accesso bloccato per 3 atleti.", exact=True)).to_be_visible()
        assert blocked() == {subscription, certificate, both}

        page.set_viewport_size({"width": 320, "height": 700})
        trigger.scroll_into_view_if_needed()
        box = trigger.bounding_box()
        assert box and 0 <= box["x"] and box["x"] + box["width"] <= 320
        assert trigger.evaluate("button => getComputedStyle(button).whiteSpace") == "normal"
        touch = page.context.new_cdp_session(page)
        touch.send("Emulation.setTouchEmulationEnabled", {"enabled": True})
        touch.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{
            "x": box["x"] + box["width"] / 2, "y": box["y"] + box["height"] / 2,
        }]})
        page.wait_for_timeout(3200)
        touch.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        expect(confirm.get_by_text("Nessun atleta da bloccare.", exact=True)).to_be_visible()
        expect(confirm.get_by_role("button", name="Blocca gli atleti", exact=True)).to_be_disabled()
