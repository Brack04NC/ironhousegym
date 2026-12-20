"""Exercise the calendar and rescheduling of an official workout with an offline copy."""

from datetime import datetime, timedelta
import json
import os
import shutil
from uuid import uuid4
from zoneinfo import ZoneInfo

from playwright.sync_api import expect

from workout_schedule_browser import _choose_exercise, _view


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
        edit = occurrence.get_by_role("button", name="Sposta o modifica", exact=True)
        dialog = athlete.get_by_role("dialog", name="Modifica allenamento", exact=True)
        for mode in ("Mese", "Settimana"):
            athlete.get_by_role("button", name=mode, exact=True).click()
            edit.press("Enter")
            expect(dialog).to_be_visible()
            athlete.keyboard.press("Escape")
            expect(edit).to_be_focused()
            edit.press("Enter")
            dialog.get_by_role("button", name="Annulla", exact=True).click()
            expect(edit).to_be_focused()
        edit.click()
        dialog.get_by_label("Nuova data", exact=True).fill(tomorrow.isoformat())
        dialog.get_by_role("combobox").select_option("time")
        dialog.get_by_label("Ora italiana", exact=True).fill("19:30")
        dialog.get_by_role("button", name="Salva data", exact=True).click()
        expect(dialog).to_be_hidden()
        moved_original = occurrence.filter(has_text="Spostato").filter(has=athlete.get_by_role("button", name="Gestisci spostamento"))
        expect(moved_original).to_have_count(1)
        expect(moved_original.get_by_role("button", name="Gestisci spostamento")).to_be_focused()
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
        expect(edit).to_be_focused()
        _view(athlete, "Panoramica")
        expect(today_region.get_by_role("heading", name=title, exact=True)).to_be_visible()
        expect(athlete.get_by_text("Sincronizzato", exact=True)).to_be_visible(timeout=20000)
        other = browser.new_page(viewport={"width": 1200, "height": 850})
        other.goto(origin)
        login(other, 4, passwords[4])
        expect(other.get_by_role("button", name="Statistiche", exact=True)).to_be_visible()
        _check_calendar_conflict(athlete, other, origin, api_headers, occurrence, dialog, workout_id, today)
        other.context.close()
        _check_snapshot_recovery(athlete, origin, api_headers)


def _check_calendar_conflict(page, other, origin, api_headers, occurrence, dialog, workout_id, today):
    headers = api_headers(other.context, origin)

    def saved():
        response = other.context.request.get(origin + "/api/gym?compact=1&advanced=1", headers=headers)
        assert response.ok, response.text()
        return next(row for row in response.json()["workoutCalendar"]["exceptions"]
                    if row["workoutId"] == workout_id and row["sourceDate"] == today.isoformat())

    revision = saved()["revision"]
    page.context.set_offline(True)
    _view(page, "Calendario")
    for offset, hour, label in ((1, "18:15", "Sposta o modifica"), (2, "20:15", "Gestisci spostamento")):
        occurrence.get_by_role("button", name=label, exact=True).click()
        dialog.get_by_label("Nuova data", exact=True).fill((today + timedelta(days=offset)).isoformat())
        dialog.get_by_role("combobox").select_option("time")
        dialog.get_by_label("Ora italiana", exact=True).fill(hour)
        dialog.get_by_role("button", name="Salva data", exact=True).click()
        expect(dialog).to_be_hidden()
    remote = other.context.request.post(origin + "/api/gym", headers=headers, data={
        "action": "workout-occurrence", "workoutId": workout_id, "expectedMemberId": "athlete-4",
        "operationId": str(uuid4()), "sourceDate": today.isoformat(), "targetDate": (today + timedelta(days=3)).isoformat(),
        "reminder": "07:15", "expectedRevision": revision,
    })
    assert remote.ok, remote.text()
    page.context.set_offline(False)
    comparison = page.locator(".offline-issue details")
    comparison.locator("summary").click(timeout=20000)
    final_date = (today + timedelta(days=2)).isoformat()
    shown = page.evaluate("""date => new Intl.DateTimeFormat("it-IT", {
        timeZone:"UTC", year:"numeric", month:"long", day:"numeric"
    }).format(new Date(date))""", final_date)
    expect(comparison.locator("ul").first.locator("li")).to_have_text([shown, "20:15"])
    expect(comparison.locator("ul").last).to_contain_text("07:15")
    page.get_by_role("button", name="Mantieni la mia data", exact=True).click()
    expect(page.get_by_text("Sincronizzato", exact=True)).to_be_visible(timeout=20000)
    result = saved()
    assert (result["targetDate"], result["reminder"], result["revision"]) == (final_date, "20:15", revision + 2)


def _check_snapshot_recovery(page, origin, api_headers):
    """Regression for the two different compact responses used to refresh IndexedDB."""
    context = page.context
    headers = api_headers(context, origin)
    title = "Drop set offline " + uuid4().hex[:8]
    advanced = {"version": 1, "series": [{"series": 1, "drops": [{"reps": "12", "load": {"percent": -20}}]}]}
    created = context.request.post(origin + "/api/gym", headers=headers, data={
        "action": "workout", "memberId": "athlete-4", "official": False, "title": title, "advancedFormat": 1,
        "schedule": {"days": list(range(1, 8)), "expectedRevision": None},
        "items": [{"exerciseId": "bench", "sets": 1, "reps": "8", "weight": 20, "advanced": advanced}],
    })
    assert created.status == 201, created.text()
    workout_id = created.json()["id"]
    item_id = created.json()["itemIds"][0]
    note = context.request.post(origin + "/api/gym", headers=headers, data={
        "action": "annotation", "workoutId": workout_id, "itemId": item_id, "exerciseId": "bench",
        "annotationRevision": None, "note": "Nota personale da conservare", "weight": 23,
    })
    assert note.ok, note.text()

    goal = {"id": str(uuid4()), "expectedMemberId": "athlete-4"}
    for data in ({"action": "goal", "revision": None, "goal": {
            "kind": "weekly_sessions", "exerciseId": None, "target": 3, "deadline": None}},
            {"action": "archive-goal", "revision": 1, "archived": True}):
        response = context.request.post(origin + "/api/training-insights", headers=headers,
                                        data={**goal, **data, "operationId": str(uuid4())})
        assert response.ok, response.text()
    page.goto(origin)
    _view(page, "Statistiche")
    goals = page.get_by_role("region", name="Obiettivi personali")
    goals.get_by_role("button", name="Mostra archiviati").click()
    with page.expect_response(lambda r: "/api/training-insights" in r.url and r.request.method == "POST") as restore:
        goals.get_by_role("button", name="Ripristina", exact=True).click()
    assert restore.value.ok, restore.value.text()
    assert restore.value.json()["goal"]["revision"] == 3
    assert restore.value.json()["goal"]["archivedOn"] is None
    stale = context.request.post(origin + "/api/training-insights", headers=headers, data={
        **goal, "operationId": str(uuid4()), "action": "archive-goal", "revision": 2, "archived": False,
    })
    assert stale.status == 409, stale.text()
    expect(page.get_by_text("Sincronizzato", exact=True)).to_be_visible(timeout=20000)

    today = page.get_by_role("region", name="Allenamento di oggi", exact=True)
    network_state = context.new_cdp_session(page)

    def report_connectivity(offline):
        # Chromium can reset navigator.onLine on navigation while the context
        # still blocks transport. Keep the native connectivity signal aligned.
        network_state.send("Network.overrideNetworkState", {
            "offline": offline, "latency": 0, "downloadThroughput": -1, "uploadThroughput": -1,
        })
        page.wait_for_function("offline => navigator.onLine === !offline", arg=offline)

    for cycle in range(2):
        context.set_offline(True)
        response = page.goto(origin + "/offline")
        assert response and response.from_service_worker
        report_connectivity(True)
        expect(today.get_by_role("heading", name=title, exact=True)).to_be_visible()
        if cycle == 0:
            with page.expect_response(lambda r: "snapshot=1" in r.url) as renewed:
                context.set_offline(False)
                report_connectivity(False)
            assert renewed.value.ok and "advanced=1" in renewed.value.url
            rows = [item for item in renewed.value.json()["items"] if item["workout_id"] == workout_id]
            assert len(rows) == 1 and rows[0]["id"] == item_id
            assert json.loads(rows[0]["advanced_json"]) == advanced
            expect(page.get_by_text("Sincronizzato", exact=True)).to_be_visible(timeout=20000)
    today.get_by_role("button", name=f"Apri scheda {title}", exact=True).click()
    page.get_by_role("button", name="Modifica scheda", exact=True).click()
    editor = page.get_by_role("dialog").last
    _choose_exercise(editor, 1, "Spinning di prova")
    editor.get_by_role("button", name="Salva scheda", exact=True).click()
    expect(editor).to_be_hidden()
    with page.expect_response(lambda r: "/api/gym" in r.url and r.request.method == "POST") as saved:
        context.set_offline(False)
        report_connectivity(False)
    network_state.detach()
    assert saved.value.ok, saved.value.text()
    remote = context.request.get(origin + "/api/gym?compact=1&advanced=1", headers=headers).json()
    items = [item for item in remote["items"] if item["workout_id"] == workout_id]
    assert [item["exercise_id"] for item in items] == ["bench", "bike"]
    assert items[0]["id"] == item_id and json.loads(items[0]["advanced_json"]) == advanced
    assert next(row for row in remote["annotations"] if row["item_id"] == item_id)["note"] == "Nota personale da conservare"
    assert next(row for row in remote["personalGoals"] if row["id"] == goal["id"])["revision"] == 3
