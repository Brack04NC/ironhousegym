"""Verify session recovery, losing a finish acknowledgement, and private history."""

import os
import re
import shutil
import time

from playwright.sync_api import expect


TITLE = "Sessione persistente di prova"
ATHLETE = 4
MEMBER = f"athlete-{ATHLETE}"


def check_workout_session_history(playwright, origin, password, login, api_headers, enable_personal_copy):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    with playwright.chromium.launch(executable_path=executable) as browser:
        page = browser.new_page(viewport={"width": 1280, "height": 900}, reduced_motion="reduce")
        context = page.context
        page.goto(origin)
        login(page, ATHLETE, password)
        expect(page.get_by_role("heading", name="Il tuo allenamento", exact=True)).to_be_visible(timeout=15000)

        def gym(params=None, data=None, status=200):
            headers = api_headers(context, origin)
            url = origin + "/api/gym"
            response = context.request.get(url, params=params, headers=headers) if data is None else context.request.post(
                url, data=data, headers=headers,
            )
            assert response.status == status, response.text()
            return response.json()

        sheet = gym(data={
            "action": "workout", "memberId": MEMBER, "official": False, "title": TITLE,
            "items": [{"exerciseId": "bench", "sets": 2, "reps": "8", "weight": 20}],
        }, status=201)
        workout_id = sheet["id"]
        page.reload()

        def open_workout(resume=False):
            if not page.get_by_role("heading", name=TITLE, exact=True).is_visible():
                page.get_by_role("button", name="Le mie schede", exact=True).click()
                page.locator(f"#workout-card-{workout_id}").click()
            label = "Riprendi allenamento" if resume else "Avvia scheda"
            page.get_by_role("button", name=label, exact=True).click()
            action = "Apri sessione in pausa" if resume else "Inizia"
            page.get_by_role("button", name=action, exact=True).click()
            expect(page.get_by_role("button", name="Registra questa serie", exact=True)
                   if not resume else page.get_by_role("timer", name="Tempo trascorso")).to_be_visible(timeout=12000)

        def log_series(weight, effort_kind, effort):
            page.get_by_role("button", name="Registra questa serie", exact=True).click()
            dialog = page.get_by_role("dialog", name="Registra questa serie")
            dialog.get_by_label("Peso (kg)").fill(str(weight))
            dialog.get_by_label("Ripetizioni", exact=True).fill("8")
            dialog.get_by_label("Misura dello sforzo", exact=True).select_option(effort_kind)
            dialog.get_by_label(effort_kind.upper() + " (facoltativo)", exact=True).fill(str(effort))
            dialog.get_by_role("button", name="Salva serie", exact=True).click()
            expect(dialog).to_be_hidden()

        def finish():
            page.get_by_role("button", name="Stop", exact=True).click()
            page.get_by_role("alertdialog").get_by_role("button", name="Termina", exact=True).click()
            expect(page.get_by_role("heading", name="Allenamento concluso", exact=True)).to_be_visible()

        page.get_by_role("button", name="Impostazioni", exact=True).click()
        page.get_by_role("checkbox", name="Timer di recupero automatico").check()
        page.get_by_label("Tra le serie (sec)").fill("300")
        open_workout()
        log_series(20, "rir", 2)
        expect(page.get_by_role("button", name="Pausa recupero")).to_be_visible()
        page.get_by_role("button", name="Pausa recupero").click()
        expect(page.get_by_role("button", name="Riprendi recupero")).to_be_visible()
        page.get_by_role("button", name="Salta recupero").click()
        expect(page.get_by_role("button", name="Salta recupero")).to_be_hidden()
        finish()
        prior = gym(params={"sessionHistory": "1", "workoutId": workout_id})["sessions"]
        assert len(prior) == 1 and prior[0]["status"] == "partial", prior
        page.get_by_role("button", name="Torna alla scheda", exact=True).click()
        enable_personal_copy(page)
        expect(page.get_by_text("App pronta offline", exact=True)).to_be_visible()

        context.set_offline(True)
        try:
            open_workout()
            log_series(25, "rpe", 8.5)
            page.get_by_role("button", name="Pausa recupero").click()
            expect(page.get_by_role("button", name="Riprendi recupero")).to_be_enabled()
            page.goto(origin, wait_until="domcontentloaded")
            expect(page.get_by_role("heading", name=TITLE, exact=True)).to_be_visible(timeout=20000)
            open_workout(resume=True)
            expect(page.get_by_role("button", name="Riprendi recupero")).to_be_visible()
            page.get_by_role("button", name="Salta recupero").click()
            page.get_by_role("button", name="Vai alla serie 2 di 2", exact=True).click()
            log_series(27.5, "rir", 1)
            finish()
            expect(page.get_by_text("Sessione salvata sul dispositivo.", exact=False)).to_be_visible()
            page.get_by_role("button", name="Torna alla scheda", exact=True).click()

            attempts = []

            def lose_finish_acknowledgement(route):
                request = route.request
                data = request.post_data_json if request.method == "POST" else {}
                if data.get("action") != "session-finish":
                    route.continue_()
                    return
                attempts.append(data)
                if len(attempts) > 1:
                    route.continue_()
                    return
                response = route.fetch()
                assert response.ok, response.text()
                route.abort()

            page.route("**/api/gym", lose_finish_acknowledgement)
        finally:
            context.set_offline(False)

        deadline = time.monotonic() + 25
        while len(attempts) < 2 and time.monotonic() < deadline:
            sync = page.get_by_role("button", name="Sincronizza", exact=True)
            if attempts and sync.count() == 1 and sync.is_enabled():
                sync.click()
            page.wait_for_timeout(300)
        assert len(attempts) >= 2 and attempts[0] == attempts[1], attempts
        expect(page.get_by_text("Sincronizzato", exact=True)).to_be_visible(timeout=15000)
        online = page.get_by_role("button", name="Torna all’app online", exact=True)
        if online.is_visible():
            online.click()
            expect(online).to_have_count(0)

        sessions = gym(params={"sessionHistory": "1", "workoutId": workout_id})["sessions"]
        assert len(sessions) == 2, sessions
        latest = sessions[0]
        assert (latest["status"], latest["completedSeries"], latest["volume"]) == ("completed", 2, 420), latest
        response = gym(params={"sessionDetail": latest["id"]})
        entries = response["session"]["entries"]
        assert sorted((e["series_number"], e["weight"], e["rpe"], e["rir"]) for e in entries) == [
            (1, 25, 8.5, None), (2, 27.5, None, 1),
        ]
        assert response["previous"]["id"] == prior[0]["id"]

        page.get_by_role("button", name="Calendario", exact=True).first.click()
        page.get_by_role("button", name="Storico delle sessioni", exact=True).click()
        page.get_by_role("button", name=re.compile(TITLE+r".*Completato")).click()
        expect(page.get_by_role("heading", name="Confronto con l’ultima sessione")).to_be_visible()
        expect(page.get_by_text("+5 kg", exact=False)).to_be_visible()
