"""Exercise the calendar and rescheduling of an official workout with an offline copy."""

from datetime import datetime, timedelta
import os
import shutil
from uuid import uuid4
from zoneinfo import ZoneInfo

from playwright.sync_api import expect

from workout_schedule_browser import _view


def check_workout_calendar(playwright, origin, passwords, login, api_headers, enable_personal_copy):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    today = datetime.now(ZoneInfo("Europe/Rome")).date()
    tomorrow = today + timedelta(days=1)
    title = "Calendario ufficiale " + uuid4().hex[:8]
    with playwright.chromium.launch(executable_path=executable) as browser:
        trainer = browser.new_page(viewport={"width": 1280, "height": 900})
        trainer.goto(origin)
        login(trainer, 2, passwords[2])
        expect(trainer.get_by_role("button", name="Gestione palestra", exact=True)).to_be_visible()
        created = trainer.context.request.post(
            origin + "/api/gym", headers=api_headers(trainer.context, origin),
            data={
                "action": "workout", "memberId": "athlete-4", "official": True,
                "title": title, "items": [{"exerciseId": "bench", "sets": 1, "reps": "8", "weight": None}],
                "schedule": {"days": [today.isoweekday()], "expectedRevision": None},
            },
        )
        assert created.status == 201, created.text()
        workout_id = created.json()["id"]
        trainer.context.close()

        athlete = browser.new_page(viewport={"width": 390, "height": 844})
        athlete.goto(origin)
        login(athlete, 4, passwords[4])
        today_region = athlete.get_by_role("region", name="Allenamento di oggi", exact=True)
        expect(today_region.get_by_role("heading", name=title, exact=True)).to_be_visible()
        enable_personal_copy(athlete)
        athlete.context.set_offline(True)
        athlete.goto(origin + "/offline")
        _view(athlete, "Calendario")
        occurrence = athlete.get_by_role("article").filter(has=athlete.get_by_role("heading", name=title, exact=True))
        occurrence.get_by_role("button", name="Sposta o modifica", exact=True).click()
        dialog = athlete.get_by_role("dialog", name="Modifica allenamento", exact=True)
        dialog.get_by_label("Nuova data", exact=True).fill(tomorrow.isoformat())
        dialog.get_by_role("combobox").select_option("time")
        dialog.get_by_label("Ora italiana", exact=True).fill("19:30")
        dialog.get_by_role("button", name="Salva data", exact=True).click()
        expect(dialog).to_be_hidden()
        moved_original = occurrence.filter(has_text="Spostato").filter(has=athlete.get_by_role("button", name="Gestisci spostamento"))
        expect(moved_original).to_have_count(1)
        _view(athlete, "Panoramica")
        expect(today_region.get_by_role("heading", name=title, exact=True)).to_have_count(0)

        expect(athlete.get_by_text("1 modifica in attesa di sincronizzazione", exact=False)).to_be_visible()
        athlete.context.set_offline(False)
        expect(athlete.get_by_text("Sincronizzato", exact=True)).to_be_visible(timeout=20000)
        snapshot = athlete.context.request.get(origin + "/api/gym?compact=1", headers=api_headers(athlete.context, origin))
        assert snapshot.ok, snapshot.text()
        recorded = next(item for item in snapshot.json()["workoutCalendar"]["exceptions"] if item["workoutId"] == workout_id)
        assert recorded["targetDate"] == tomorrow.isoformat()
        assert recorded["reminder"] == "19:30"
        _view(athlete, "Calendario")
        athlete.get_by_role("button", name="Mese", exact=True).click()
        expect(athlete.get_by_role("button", name="Mese", exact=True)).to_have_attribute("aria-pressed", "true")
        athlete.get_by_role("button", name="Settimana", exact=True).click()
        moved_original.get_by_role("button", name="Gestisci spostamento", exact=True).click()
        dialog.get_by_role("button", name="Ripristina data originale", exact=True).click()
        expect(dialog).to_be_hidden()
        _view(athlete, "Panoramica")
        expect(today_region.get_by_role("heading", name=title, exact=True)).to_be_visible()
