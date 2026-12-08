"""Exercise appunti, variant loads, online retry and complete history in the workout UI."""

import os
import shutil
from datetime import date, timedelta

from playwright.sync_api import expect

from workout_variants_browser import _gym, _login


def open_sheet(page, title):
    page.get_by_role("button", name="Le mie schede", exact=True).click()
    page.get_by_role("heading", name=title, exact=True).click()


def exercise_card(page, name):
    return page.locator("article.exercise-item").filter(has=page.get_by_role("button", name=name, exact=True))


def start_log(page, card):
    card.get_by_role("button", name="Registra allenamento", exact=True).click()
    return page.get_by_role("dialog", name="Registra progressione", exact=True)


def confirm_log(dialog):
    dialog.get_by_role("button", name="Registra prestazione", exact=True).click()
    expect(dialog).to_be_hidden()


def check_retry_after_lost_reply(page, origin):
    writes = {}

    def intercept(route):
        request = route.request
        if request.method != "POST" or request.post_data_json["action"] not in ("entry", "workout"):
            route.continue_()
            return
        body = request.post_data_json
        attempts = writes.setdefault(body["action"], [])
        attempts.append(body)
        if body["action"] == "entry" and len(attempts) == 2:
            route.fulfill(status=429, json={"error": "Connessione temporaneamente limitata."})
            return
        if len(attempts) != 1:
            route.continue_()
            return
        response = route.fetch()
        assert response.status == 201
        route.abort("failed")

    page.route("**/api/gym", intercept)
    try:
        page.get_by_role("button", name="Esercizi e record", exact=True).click()
        page.locator(".exercise-card").filter(has_text="Panca di prova").click()
        dialog = page.get_by_role("dialog", name="Registra progressione", exact=True)
        note = "Tentativo dopo una risposta persa"

        def fill_log():
            page.get_by_role("button", name="Registra progressione", exact=True).click()
            dialog.get_by_label("Carico (kg)", exact=True).fill("37.25")
            dialog.get_by_label("Ripetizioni", exact=True).fill("8")
            dialog.get_by_label("Note dell’allenamento").fill(note)

        def matching_entries():
            return [entry for entry in _gym(page, origin)["entries"] if entry["note"] == note]

        fill_log()
        submit = dialog.get_by_role("button", name="Registra prestazione", exact=True)
        submit.click()
        expect(page.get_by_text("Salvataggio da confermare. Riprova con gli stessi dati.")).to_be_visible()
        assert len(matching_entries()) == 1

        dialog.get_by_label("Carico (kg)", exact=True).fill("38.25")
        submit.click()
        expect(page.get_by_text("Il salvataggio precedente è ancora da confermare.", exact=False)).to_be_visible()
        assert len(writes["entry"]) == 1

        dialog.get_by_label("Carico (kg)", exact=True).fill("37.25")
        submit.click()
        expect(page.get_by_text("Connessione temporaneamente limitata.")).to_be_visible()
        assert len(matching_entries()) == 1

        confirm_log(dialog)
        assert len(matching_entries()) == 1
        first, limited, replay = writes["entry"]
        assert first == limited == replay and first["operationId"] and first["expectedMemberId"] == "athlete-3"

        fill_log()
        confirm_log(dialog)
        assert len(matching_entries()) == 2
        deliberate = writes["entry"][3]
        assert deliberate.pop("operationId") != first["operationId"]
        assert deliberate == {key: value for key, value in first.items() if key != "operationId"}

        page.get_by_role("button", name="Le mie schede", exact=True).click()
        page.get_by_role("button", name="Nuova scheda", exact=True).click()
        editor = page.get_by_role("dialog", name="Nuova scheda personale", exact=True)
        title = "Scheda salvata con risposta interrotta"
        editor.get_by_label("Nome della scheda").fill(title)
        editor.get_by_role("button", name="Aggiungi esercizio").click()
        save = editor.get_by_role("button", name="Salva scheda", exact=True)
        save.click()
        expect(page.get_by_text("Salvataggio da confermare. Riprova con gli stessi dati.").last).to_be_visible()
        save.click()
        expect(editor).to_be_hidden()
        expect(page.get_by_role("heading", name=title, exact=True)).to_be_visible()
        assert [row["title"] for row in _gym(page, origin)["workouts"]].count(title) == 1
        first, replay = writes["workout"]
        assert first == replay and first["operationId"] and first["expectedMemberId"] == "athlete-3"
    finally:
        page.unroute("**/api/gym", intercept)


def check_draft_and_decimal(page, origin):
    title = "Scheda per appunti e carichi decimali"
    _gym(page, origin, expected=201, data={
        "action": "workout", "memberId": "athlete-3", "official": False, "title": title,
        "items": [{"exerciseId": "bench", "sets": 3, "reps": "8", "weight": 40}],
    })
    page.reload()
    open_sheet(page, title)
    page.get_by_role("button", name="Modifica scheda", exact=True).click()
    editor = page.get_by_role("dialog", name="Modifica scheda", exact=True)
    editor.get_by_label("Carico (kg)", exact=True).first.fill("12.3")
    editor.get_by_role("button", name="Salva scheda", exact=True).click()
    expect(editor).to_be_hidden()

    card = exercise_card(page, "Panca di prova")
    note = "Mantieni la pausa tra le ripetizioni"
    card.get_by_label("Le tue note").fill(note)
    dialog = start_log(page, card)
    expect(dialog.get_by_label("Carico (kg)", exact=True)).to_have_value("12.3")
    expect(dialog.get_by_label("Note dell’allenamento")).to_have_value(note)
    dialog.get_by_role("button", name="Annulla", exact=True).click()
    expect(dialog).to_be_hidden()
    expect(card.get_by_label("Le tue note")).to_have_value(note)

    card.get_by_label("Peso di riferimento (kg)").fill("12.35")
    dialog = start_log(page, card)
    expect(dialog.get_by_label("Carico (kg)", exact=True)).to_have_value("12.35")
    dialog.get_by_label("Carico (kg)", exact=True).fill("12.3")
    dialog.get_by_label("Ripetizioni", exact=True).fill("")
    dialog.get_by_role("button", name="Registra prestazione", exact=True).click()
    expect(dialog).to_be_visible()
    expect(dialog.get_by_label("Note dell’allenamento")).to_have_value(note)
    dialog.get_by_label("Ripetizioni", exact=True).fill("8")
    note += " e controlla la discesa"
    dialog.get_by_label("Note dell’allenamento").fill(note)
    confirm_log(dialog)
    expect(card.get_by_label("Le tue note")).to_have_value(note)
    expect(card.get_by_label("Peso di riferimento (kg)")).to_have_value("12.3")
    expect(card.get_by_role("button", name="Salva appunti")).to_be_disabled()
    page.reload()
    expect(card.get_by_label("Le tue note")).to_have_value(note)
    assert any(row["weight"] == 12.3 and row["note"] == note for row in _gym(page, origin)["entries"])


def check_latest_variant_load(page, admin, origin):
    title = "Ufficiale per cronologia dei carichi"
    repeated = _gym(admin, origin, expected=201, data={
        "action": "exercise", "name": "Affondo per prova variante", "muscle": "Gambe", "shared": True,
    })["id"]
    workout = _gym(admin, origin, expected=201, data={
        "action": "workout", "memberId": "athlete-3", "official": True, "title": title,
        "items": [
            {"exerciseId": "bench", "sets": 3, "reps": "8", "weight": 25},
            {"exerciseId": repeated, "sets": 2, "reps": "8", "weight": 18},
            {"exerciseId": repeated, "sets": 2, "reps": "8", "weight": 24},
        ],
    })
    _gym(page, origin, expected=201, data={
        "action": "entry", "workoutId": workout["id"], "exerciseId": repeated, "itemId": workout["itemIds"][1],
        "weight": 0, "sets": 2, "reps": 8, "date": "2025-01-03", "annotationRevision": None,
    })
    _gym(page, origin, expected=201, data={
        "action": "entry", "workoutId": workout["id"], "exerciseId": repeated,
        "weight": 77, "sets": 2, "reps": 8, "date": "2025-01-04",
    })
    page.reload()
    open_sheet(page, title)
    card = exercise_card(page, "Panca di prova")
    dialog = start_log(page, card)
    dialog.get_by_label("Carico (kg)", exact=True).fill("42")
    confirm_log(dialog)

    card.get_by_role("button", name="Panca di prova", exact=True).click()
    page.get_by_role("button", name="Registra progressione", exact=True).click()
    dialog.get_by_role("combobox", name="Scheda", exact=True).click()
    page.get_by_role("option", name=title, exact=True).click()
    dialog.get_by_label("Carico (kg)", exact=True).fill("57")
    dialog.get_by_label("Ripetizioni", exact=True).fill("8")
    confirm_log(dialog)
    page.evaluate("window.history.back()")

    dialog = start_log(page, card)
    dialog.get_by_label("Carico (kg)", exact=True).fill("66")
    dialog.get_by_label("Data allenamento", exact=True).fill("2025-01-02")
    confirm_log(dialog)

    def expect_variant_weights(first):
        page.get_by_role("button", name="Crea variante", exact=True).click()
        editor = page.get_by_role("dialog", name="Crea variante", exact=True)
        for index, value in enumerate((first, "0", "24")):
            expect(editor.get_by_label("Carico (kg)", exact=True).nth(index)).to_have_value(value)
        editor.get_by_role("button", name="Annulla", exact=True).click()
        expect(editor).to_be_hidden()

    expect_variant_weights("57")
    card.get_by_label("Le tue note").fill("Appunto senza modificare il carico")
    card.get_by_role("button", name="Salva appunti", exact=True).click()
    expect(card.get_by_role("status")).to_have_text("Appunti sincronizzati.")
    expect_variant_weights("57")

    expect(card.get_by_text("Registra allenamento per aggiornare storico e record.", exact=True)).to_be_visible()
    before_saving_reference = {row["id"] for row in _gym(page, origin)["entries"]}
    card.get_by_label("Peso di riferimento (kg)").fill("62")
    card.get_by_role("button", name="Salva appunti", exact=True).click()
    expect(card.get_by_role("status")).to_have_text("Appunti sincronizzati.")
    assert {row["id"] for row in _gym(page, origin)["entries"]} == before_saving_reference
    expect_variant_weights("62")


def check_pagination_and_archived_history(page, origin):
    name = "Esercizio personale nello storico"
    exercise = _gym(page, origin, expected=201, data={"action": "exercise", "name": name, "muscle": "Gambe"})["id"]
    _gym(page, origin, expected=201, data={
        "action": "entry", "workoutId": None, "exerciseId": exercise,
        "weight": 35, "sets": 2, "reps": 8, "note": "Allenamento di storico", "date": "2025-01-01",
    })
    _gym(page, origin, data={"action": "delete-exercise", "id": exercise})

    older_types = [
        ("Record di carico in categoria cardio", "Cardio", "weight", 17.5, None),
        ("Progressione cardio in categoria forza", "Petto", "cardio", 0, 600),
    ]
    older_ids = []
    for exercise_name, muscle, kind, weight, duration in older_types:
        older_exercise = _gym(page, origin, expected=201, data={
            "action": "exercise", "name": exercise_name, "muscle": muscle,
        })["id"]
        older_ids.append(older_exercise)
        _gym(page, origin, expected=201, data={
            "action": "entry", "workoutId": None, "exerciseId": older_exercise, "kind": kind,
            "weight": weight, "sets": 1, "reps": 1, "duration": duration, "date": "2025-01-03",
        })

    paged_name = "Esercizio per lo storico paginato"
    paged_exercise = _gym(page, origin, expected=201, data={
        "action": "exercise", "name": paged_name, "muscle": "Gambe",
    })["id"]
    recordings = [{
        "action": "entry", "workoutId": None, "exerciseId": paged_exercise,
        "weight": 93.75 if index == 0 else 20, "sets": 2, "reps": 8,
        "note": f"Registrazione paginata {index + 1:03}",
        "date": (date(2025, 2, 1) + timedelta(days=index)).isoformat(),
    } for index in range(109)]
    page.evaluate("""async recordings => {
      for (let offset = 0; offset < recordings.length; offset += 6) {
        await Promise.all(recordings.slice(offset, offset + 6).map(async entry => {
          const response = await fetch('/api/gym', {
            method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(entry),
          });
          if (response.status !== 201) throw new Error(`Storico di prova: ${response.status}`);
        }));
      }
    }""", recordings)
    page.reload()
    page.get_by_role("button", name="Panoramica", exact=True).click()
    page.get_by_role("button", name="RECORD DI CARICO", exact=False).click()

    bootstrap_entries = page.evaluate("""async () => {
      const {entries} = await (await fetch('/api/gym?compact=1')).json();
      return entries;
    }""")
    assert len(bootstrap_entries) == 100
    assert all(row["exercise_id"] != exercise and row["note"] != "Registrazione paginata 001" for row in bootstrap_entries)

    assert all(row["exercise_id"] not in older_ids for row in bootstrap_entries)
    old_weight_name, old_cardio_name = (row[0] for row in older_types)
    page.locator(".exercise-card").filter(has_text=old_weight_name).click()
    expect(page.locator(".pr-value")).to_contain_text("17,5")
    expect(page.get_by_role("heading", name="Progressione del carico", exact=True)).to_be_visible()
    page.get_by_role("button", name="Esercizi e record", exact=True).click()
    page.locator(".exercise-card").filter(has_text=old_cardio_name).click()
    expect(page.get_by_role("heading", name="Progressione cardio", exact=True)).to_be_visible()
    expect(page.locator(".cardio-chart")).to_have_attribute("aria-label", "Progressione cardio: durata in min, 1 registrazioni")
    page.get_by_role("button", name="Panoramica", exact=True).click()
    page.get_by_role("button", name="RECORD DI CARICO", exact=False).click()

    paged_card = page.locator(".exercise-card").filter(has_text=paged_name)
    expect(paged_card).to_contain_text("93,75")
    paged_card.click()
    expect(page.locator(".pr-value")).to_contain_text("93,75")
    history = page.get_by_role("table", name="Storico delle progressioni", exact=True)
    rows = history.locator("tbody tr")
    load_more = page.get_by_role("button", name="Mostra registrazioni precedenti", exact=True)
    expect(rows).to_have_count(50)
    expect(rows.first).to_contain_text("Registrazione paginata 109")
    expect(rows.last).to_contain_text("Registrazione paginata 060")
    load_more.click()
    expect(rows).to_have_count(100)
    expect(rows.first).to_contain_text("Registrazione paginata 109")
    expect(rows.last).to_contain_text("Registrazione paginata 010")
    load_more.click()
    expect(rows).to_have_count(109)
    expect(rows.last).to_contain_text("Registrazione paginata 001")
    expect(rows.last).to_contain_text("93,75 kg")
    expect(load_more).to_have_count(0)
    page.get_by_role("button", name="Tutti i record", exact=True).click()

    history_card = page.locator(".exercise-card").filter(has_text=name)
    expect(history_card).to_contain_text("Archiviato")
    expect(history_card).to_contain_text("35")
    history_card.click()
    expect(page.get_by_role("cell", name="Allenamento di storico", exact=True)).to_be_visible()
    expect(page.get_by_role("button", name="Registra progressione", exact=True)).to_have_count(0)
    page.get_by_role("button", name="Esercizi e record", exact=True).click()
    expect(page.locator(".exercise-card").filter(has_text=name)).to_be_visible()


def check_admin_pagination_on_back(admin):
    admin.evaluate("""async () => {
      for (let offset = 0; offset < 42; offset += 6) {
        await Promise.all(Array.from({length: 6}, async (_, index) => {
          const suffix = String(offset + index + 1).padStart(2, '0');
          const response = await fetch('/api/gym', {
            method: 'POST', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({
              action: 'member', name: 'Iscritto per paginazione ' + suffix,
              email: 'paginazione-' + suffix + '@example.test', role: 'user', status: 'active',
            }),
          });
          if (!response.ok) throw new Error('Iscritto di prova: ' + response.status);
        }));
      }
    }""")
    admin.get_by_role("button", name="Gestione palestra", exact=True).click()
    admin.get_by_role("button", name="Iscritti", exact=True).click()
    search = admin.get_by_role("textbox", name="Cerca un iscritto", exact=True)
    search.fill("Iscritto per paginazione")
    rows = admin.get_by_role("table").locator("tbody tr")
    more = admin.get_by_role("button", name="Carica altri", exact=True)
    expect(rows).to_have_count(40)
    more.click()
    expect(rows).to_have_count(42)
    expect(more).to_have_count(0)
    profile = rows.last.get_by_role("button", name="Apri profilo", exact=True)
    profile_id = profile.get_attribute("id")
    assert profile_id
    profile.click()
    expect(admin.locator(".member-banner")).to_contain_text("Iscritto per paginazione")
    admin.evaluate("window.history.back()")
    expect(admin.get_by_role("heading", name="Iscritti", exact=True)).to_be_visible()
    expect(search).to_have_value("Iscritto per paginazione")
    expect(rows).to_have_count(42)
    expect(admin.locator(f'[id="{profile_id}"]')).to_be_focused()


def check_workout_audit(playwright, origin, passwords):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    with playwright.chromium.launch(executable_path=executable) as browser:
        admin = _login(browser, origin, 2, passwords[2])
        athlete = _login(browser, origin, 3, passwords[3])
        check_retry_after_lost_reply(athlete, origin)
        check_draft_and_decimal(athlete, origin)
        check_latest_variant_load(athlete, admin, origin)
        check_pagination_and_archived_history(athlete, origin)
        check_admin_pagination_on_back(admin)
