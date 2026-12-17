"""Verify the weekly schedule through the athlete and trainer interfaces."""

from datetime import datetime, timedelta, timezone
import os
import shutil
from uuid import uuid4

from playwright.sync_api import expect


ATHLETE = 4
TRAINER = 2
MEMBER = f"athlete-{ATHLETE}"
OFFICIAL = "Dorso assegnato dal trainer"
PERSONAL = "Gambe nel calendario personale"
MONDAY_IN_ROME = datetime(2025, 10, 26, 23, 0, 15, tzinfo=timezone.utc)
EXERCISE = {"exerciseId": "bench", "sets": 3, "reps": "8", "weight": 40}


def _view(page, name):
    if page.viewport_size["width"] < 768:
        menu = page.get_by_role("button", name="Menu", exact=True)
        if menu.get_attribute("aria-expanded") != "true":
            menu.click()
        navigation = page.get_by_role("dialog", name="Menu di navigazione", exact=True)
        navigation.get_by_role("button", name=name, exact=True).click()
        expect(navigation).to_be_hidden()
    else:
        page.get_by_role("button", name=name, exact=True).click()


def _open_workout(page, workout_id, title):
    page.locator(f"#workout-card-{workout_id}").click()
    expect(page.get_by_role("heading", name=title, exact=True)).to_be_visible()


def _days(parent):
    return parent.get_by_role("group", name="Giorni di allenamento", exact=True)


def _day(parent, name):
    return _days(parent).get_by_role("button", name=name, exact=True)


def _quick_edit(page):
    page.get_by_role("button", name="Pianifica allenamento", exact=True).click()
    return page.get_by_role("dialog", name="Pianifica allenamento", exact=True)


def schedule_smoke_workout(page):
    """Schedule the smoke fixture for Rome's Monday and check it on the dashboard."""
    _view(page, "Le mie schede")
    _open_workout(page, "fixture-timer", "Cronometro di prova")
    quick = _quick_edit(page)
    monday = _day(quick, "Lunedì")
    if monday.get_attribute("aria-pressed") == "false":
        monday.click()
        quick.get_by_role("button", name="Salva giorni", exact=True).click()
    else:
        quick.get_by_role("button", name="Annulla", exact=True).click()
    expect(quick).to_be_hidden()
    page.go_back()
    expect(page.get_by_role("heading", name="Le mie schede", exact=True)).to_be_visible()
    page.go_back()
    today = page.get_by_role("region", name="Allenamento di oggi", exact=True)
    expect(today.get_by_role("heading", name="Cronometro di prova", exact=True)).to_be_visible()
    return today


def _choose_exercise(editor, index, label):
    editor.get_by_role("button", name="Aggiungi esercizio", exact=True).click()
    picker = editor.get_by_role("combobox", name="Seleziona o cerca un esercizio").nth(index)
    if picker.input_value() == label:
        return
    picker.fill(label[: max(2, len(label) - 3)])
    editor.get_by_role("option").filter(has_text=label).click()
    expect(picker).to_have_value(label)


def _register(page, exercise, note, *, weight=None, minutes=None):
    item = page.locator(".exercise-item").filter(
        has=page.get_by_role("button", name=exercise, exact=True)
    )
    item.get_by_role("button", name="Registra allenamento", exact=True).click()
    form = page.get_by_role("dialog", name="Registra progressione", exact=True)
    if weight is not None:
        form.get_by_label("Carico (kg)", exact=True).fill(str(weight))
        form.get_by_label("Ripetizioni", exact=True).fill("8")
    if minutes is not None:
        form.get_by_label("Durata (minuti)", exact=True).fill(str(minutes))
    form.get_by_label("Note dell’allenamento", exact=True).fill(note)
    form.get_by_role("button", name="Registra prestazione", exact=True).click()
    expect(form).to_be_hidden()


def check_workout_schedule(playwright, origin, passwords, login, api_headers, enable_personal_copy):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")

    def gym(context, *, params=None, data=None, expected=200):
        headers = api_headers(context, origin)
        url = origin + "/api/gym"
        request = context.request
        response = request.get(url, headers=headers, params=params) if data is None else request.post(
            url, headers=headers, data=data,
        )
        assert response.status == expected, response.text()
        return response.json()

    def saved(context, workout_id, params=None):
        return next(workout for workout in gym(context, params=params)["workouts"] if workout["id"] == workout_id)

    with playwright.chromium.launch(executable_path=executable) as browser:
        admin = browser.new_page(viewport={"width": 1280, "height": 900})
        admin.goto(origin)
        login(admin, TRAINER, passwords[TRAINER])
        expect(admin.get_by_role("button", name="Gestione palestra", exact=True)).to_be_visible()
        official = gym(admin.context, expected=201, data={
            "action": "workout", "memberId": MEMBER, "official": True,
            "title": OFFICIAL, "items": [EXERCISE],
        })["id"]

        athlete = browser.new_page(
            viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True,
            timezone_id="America/New_York", reduced_motion="reduce",
        )
        athlete.clock.set_fixed_time(MONDAY_IN_ROME)
        athlete.goto(origin)
        login(athlete, ATHLETE, passwords[ATHLETE])
        home = athlete.get_by_role("heading", name="Il tuo allenamento", exact=True)
        expect(home).to_be_visible()
        today = athlete.get_by_role("region", name="Allenamento di oggi", exact=True)
        expect(today).to_have_count(0)
        assert athlete.evaluate("new Intl.DateTimeFormat('en', {weekday:'long'}).format(new Date())") == "Sunday"

        for index in range(5):
            gym(athlete.context, expected=201, data={
                "action": "workout", "memberId": MEMBER, "official": False,
                "title": f"Allenamento senza giorni {index + 1}", "items": [EXERCISE],
            })

        admin.get_by_role("button", name="Gestione palestra", exact=True).click()
        _view(admin, "Schede ufficiali")
        _open_workout(admin, official, OFFICIAL)
        quick = _quick_edit(admin)
        _day(quick, "Lunedì").click()
        quick.get_by_role("button", name="Salva giorni", exact=True).click()
        expect(quick).to_be_hidden()
        assert saved(admin.context, official, {"member": MEMBER})["schedule"]["days"] == [1]

        # Five newer workouts must not hide an older scheduled official workout.
        athlete.bring_to_front()
        athlete.reload()
        expect(today.get_by_role("heading", name=OFFICIAL, exact=True)).to_be_visible()
        expect(athlete.get_by_role("heading", name=OFFICIAL, exact=True)).to_have_count(1)
        assert today.evaluate("section => !!(section.compareDocumentPosition(document.querySelector('.stat-grid')) & Node.DOCUMENT_POSITION_FOLLOWING)")
        gym(admin.context, data={"action": "archive", "id": official, "archived": True})
        # Refreshes from consecutive focus events are coalesced by the app.
        athlete.wait_for_timeout(1100)
        athlete.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(today).to_have_count(0)
        gym(admin.context, data={"action": "archive", "id": official, "archived": False})
        athlete.wait_for_timeout(1100)
        athlete.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(today.get_by_role("heading", name=OFFICIAL, exact=True)).to_be_visible()
        today.get_by_role("button", name=f"Apri scheda {OFFICIAL}", exact=True).click()
        expect(athlete.get_by_role("heading", name=OFFICIAL, exact=True)).to_be_visible()
        expect(athlete.get_by_text("Lunedì", exact=True)).to_be_visible()
        expect(athlete.get_by_role("button", name="Pianifica allenamento", exact=True)).to_have_count(0)

        _view(athlete, "Le mie schede")
        athlete.get_by_role("button", name="Nuova scheda", exact=True).click()
        editor = athlete.get_by_role("dialog", name="Nuova scheda personale", exact=True)
        editor.get_by_label("Nome della scheda").fill(PERSONAL)
        _choose_exercise(editor, 0, "Panca di prova")
        monday = _day(editor, "Lunedì")
        expect(monday).to_have_attribute("aria-pressed", "false")
        monday.press("Space")
        expect(monday).to_have_attribute("aria-pressed", "true")
        _day(editor, "Venerdì").click()
        editor.get_by_role("button", name="Salva scheda", exact=True).click()
        expect(athlete.get_by_role("heading", name=PERSONAL, exact=True)).to_be_visible()
        personal = next(w for w in gym(athlete.context)["workouts"] if w["title"] == PERSONAL)
        personal_id = personal["id"]
        assert personal["schedule"]["days"] == [1, 5]
        assert not saved(admin.context, personal_id, {"member": MEMBER}).get("schedule")

        _view(athlete, "Le mie schede")
        expect(athlete.locator(".workout-card").first).to_contain_text("Oggi")
        expect(athlete.locator(f"#workout-card-{personal_id}")).to_contain_text("Oggi")
        _view(athlete, "Panoramica")
        expect(today.get_by_role("heading", level=3)).to_have_text([OFFICIAL, PERSONAL])
        assert athlete.evaluate("document.documentElement.scrollWidth === document.documentElement.clientWidth")

        # The device stays on Sunday on both sides of Rome's midnight after DST.
        athlete.clock.set_fixed_time(MONDAY_IN_ROME - timedelta(seconds=30))
        athlete.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(today).to_have_count(0)
        athlete.clock.set_fixed_time(MONDAY_IN_ROME)
        athlete.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(today.get_by_role("heading", level=3)).to_have_text([OFFICIAL, PERSONAL])

        enable_personal_copy(athlete)
        launch = today.get_by_role("button", name=f"Avvia allenamento {PERSONAL}", exact=True)
        launch.tap()
        expect(athlete.get_by_role("heading", name=f"Avvia {PERSONAL}", exact=True)).to_be_visible()
        expect(athlete.get_by_role("timer")).to_have_count(0)
        athlete.get_by_role("button", name="Indietro", exact=True).tap()
        expect(launch).to_be_focused()
        launch.tap()
        athlete.get_by_role("button", name="Inizia", exact=True).tap()
        expect(athlete.get_by_role("timer")).to_be_visible(timeout=10000)
        athlete.get_by_role("button", name="Indietro", exact=True).tap()
        expect(today.get_by_role("button", name=f"Riprendi allenamento {PERSONAL}", exact=True)).to_be_visible()
        expect(today.get_by_role("heading", level=3)).to_have_text([PERSONAL, OFFICIAL])

        # A quick schedule edit takes effect in the offline cold shell and then syncs.
        independent = browser.new_context()
        independent.add_cookies(athlete.context.cookies())
        athlete.context.set_offline(True)
        athlete.goto(origin + "/offline")
        expect(today.get_by_role("heading", name=OFFICIAL, exact=True)).to_be_visible(timeout=20000)
        today.get_by_role("button", name=f"Apri scheda {PERSONAL}", exact=True).click()
        quick = _quick_edit(athlete)
        _day(quick, "Mercoledì").click()
        quick.get_by_role("button", name="Salva giorni", exact=True).click()
        expect(quick).to_be_hidden()
        expect(athlete.get_by_text("1 modifica in attesa di sincronizzazione", exact=False)).to_be_visible()
        assert saved(independent, personal_id)["schedule"]["days"] == [1, 5]
        athlete.context.set_offline(False)
        expect(athlete.get_by_text("Sincronizzato", exact=True)).to_be_visible(timeout=20000)
        assert saved(independent, personal_id)["schedule"]["days"] == [1, 3, 5]

        _check_composite_conflict(athlete, independent, personal_id, gym, saved)
        independent.close()


def _check_composite_conflict(athlete, independent, personal_id, gym, saved):
    revision = saved(independent, personal_id)["schedule"]["revision"]
    athlete.context.set_offline(True)
    athlete.get_by_role("button", name="Modifica scheda", exact=True).click()
    editor = athlete.get_by_role("dialog", name="Modifica scheda", exact=True)
    _day(editor, "Giovedì").click()
    _choose_exercise(editor, 1, "Spinning di prova")
    editor.get_by_role("button", name="Salva scheda", exact=True).click()
    expect(editor).to_be_hidden()
    remote_days = [2, 5]
    gym(independent, data={
        "action": "workout-schedule", "workoutId": personal_id, "days": remote_days,
        "expectedRevision": revision, "expectedMemberId": MEMBER, "operationId": str(uuid4()),
    })
    existing_note = "Serie su esercizio confermato"
    new_note = "Serie su esercizio ancora locale"
    _register(athlete, "Panca di prova", existing_note, weight=44)
    _register(athlete, "Spinning di prova", new_note, minutes=8)
    athlete.context.set_offline(False)

    status = athlete.get_by_role("region", name="Disponibilità offline", exact=True).get_by_role("status")
    expect(status).to_contain_text("2 modifiche in attesa di sincronizzazione", timeout=20000)
    entries = gym(independent)["entries"]
    assert any(e["note"] == existing_note for e in entries)
    assert not any(e["note"] == new_note for e in entries)
    assert saved(independent, personal_id)["schedule"]["days"] == remote_days
    athlete.get_by_role("button", name="Usa i giorni online", exact=True).click()
    expect(status).to_have_text("Sincronizzato", timeout=20000)
    final = gym(independent)
    assert sum(e["note"] == existing_note for e in final["entries"]) == 1
    assert sum(e["note"] == new_note for e in final["entries"]) == 1
    assert any(item["exercise_id"] == "bike" and item["workout_id"] == personal_id for item in final["items"])
    assert next(w for w in final["workouts"] if w["id"] == personal_id)["schedule"]["days"] == remote_days
