"""Verify official workout variants using the browser suite's local accounts."""
import os
import shutil

from playwright.sync_api import expect


def _login(browser, origin, user, password):
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    page.goto(origin)
    page.get_by_label("Nome utente o email").fill(f"user{user}@example.test")
    page.get_by_label("Password", exact=True).fill(password)
    page.locator(".password-form button[type=submit], .password-form button.btn-primary").click()
    expect(page.get_by_role("heading", name="Il tuo allenamento", exact=True)).to_be_visible()
    return page


def _gym(page, origin, *, data=None, expected=200, member=None):
    cookies = page.context.cookies()
    headers = {"Cookie": "; ".join(f"{cookie['name']}={cookie['value']}" for cookie in cookies), "Origin": origin}
    request = page.context.request
    url = origin + "/api/gym" + (f"?member={member}" if member else "")
    response = request.get(url, headers=headers) if data is None else request.post(url, headers=headers, data=data)
    assert response.status == expected, response.text()
    return response.json()


def check_workout_variants(playwright, origin, passwords):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    official_title = "Programma ufficiale per le varianti"
    badge = "Variante di scheda ufficiale"
    member_id = "athlete-3"
    with playwright.chromium.launch(executable_path=executable) as browser:
        admin = _login(browser, origin, 2, passwords[2])
        official = _gym(admin, origin, expected=201, data={
            "action": "workout", "memberId": member_id, "official": True,
            "title": official_title, "description": "Programma assegnato dal trainer",
            "items": [
                {"exerciseId": "bench", "sets": 3, "reps": "8–12", "weight": 40, "notes": "Indicazione trainer"},
                {"exerciseId": "bike", "sets": 2, "reps": "15", "weight": 20},
            ],
        })
        athlete = _login(browser, origin, 3, passwords[3])
        athlete.get_by_role("button", name="Impostazioni", exact=True).click()
        copy = athlete.get_by_role("region", name="Copia locale")
        copy.get_by_role("checkbox", name="Questo è il mio dispositivo personale").check()
        copy.get_by_role("button", name="Attiva la copia offline").click()
        expect(copy).to_contain_text("App pronta offline", timeout=20000)
        official_item = official["itemIds"][0]
        _gym(athlete, origin, expected=201, data={
            "action": "entry", "kind": "weight", "workoutId": official["id"], "itemId": official_item,
            "exerciseId": "bench", "sets": 3, "reps": 8, "weight": 50, "date": "2026-01-10",
        })
        annotation = next(row for row in _gym(athlete, origin)["annotations"] if row["item_id"] == official_item)
        _gym(athlete, origin, data={
            "action": "annotation", "workoutId": official["id"], "exerciseId": "bench", "itemId": official_item,
            "annotationRevision": annotation.get("revision") or annotation["updated_at"],
            "weight": 52.5, "note": "Appunto personale della fonte",
        })
        athlete.reload()

        def open_official():
            athlete.get_by_role("button", name="Le mie schede", exact=True).click()
            athlete.get_by_role("heading", name=official_title, exact=True).click()
            expect(athlete.get_by_role("button", name="Modifica scheda", exact=True)).to_have_count(0)
            expect(athlete.get_by_role("button", name="Avvia scheda", exact=True)).to_be_visible()

        def open_variant_editor(number):
            athlete.get_by_role("button", name="Crea variante", exact=True).click()
            editor = athlete.get_by_role("dialog", name="Crea variante")
            expect(editor.get_by_label("Nome della scheda")).to_have_value(f"Variante {number} - {official_title}")
            expect(editor.get_by_label("Carico (kg)").first).to_have_value("52.5")
            expect(editor.get_by_label("Carico (kg)").nth(1)).to_have_value("20")
            expect(editor.get_by_label("Note della scheda").first).to_have_value("Indicazione trainer")
            return editor

        open_official()
        editor = open_variant_editor(1)
        editor.get_by_role("button", name="Annulla", exact=True).click()
        expect(editor).to_be_hidden()
        assert not any(w.get("variant_of_workout_id") == official["id"] for w in _gym(athlete, origin)["workouts"])

        editor = open_variant_editor(1)
        editor.get_by_role("button", name="Sposta esercizio in basso").first.click()
        editor.get_by_label("Serie", exact=True).first.fill("4")
        editor.get_by_role("button", name="Salva scheda", exact=True).click()
        expect(athlete.get_by_role("heading", name=f"Variante 1 - {official_title}", exact=True)).to_be_visible()
        expect(athlete.get_by_text(badge, exact=True)).to_be_visible()

        open_official()
        editor = open_variant_editor(2)
        editor.get_by_role("button", name="Salva scheda", exact=True).click()
        expect(athlete.get_by_role("heading", name=f"Variante 2 - {official_title}", exact=True)).to_be_visible()
        expect(athlete.get_by_text("App pronta offline", exact=True)).to_be_visible(timeout=20000)

        athlete.context.set_offline(True)
        athlete.get_by_role("button", name="Modifica scheda", exact=True).click()
        editor = athlete.get_by_role("dialog", name="Modifica scheda")
        new_title = "Variante modificata offline"
        editor.get_by_label("Nome della scheda").fill(new_title)
        editor.get_by_role("button", name="Salva scheda", exact=True).click()
        expect(athlete.get_by_role("heading", name=new_title, exact=True)).to_be_visible()
        expect(athlete.get_by_text(badge, exact=True)).to_be_visible()
        expect(athlete.get_by_text("1 modifica in attesa di sincronizzazione", exact=False)).to_be_visible()
        athlete.context.set_offline(False)
        expect(athlete.get_by_text("Sincronizzato", exact=True)).to_be_visible(timeout=20000)
        athlete.get_by_role("button", name="Le mie schede", exact=True).click()
        expect(athlete.locator(".workout-card").filter(has_text=new_title)).to_contain_text(badge)

        own_data = _gym(athlete, origin)
        variants = sorted(
            (row for row in own_data["workouts"] if row.get("variant_of_workout_id") == official["id"]),
            key=lambda row: row["variant_number"],
        )
        assert [(row["variant_number"], row["official"], row["title"]) for row in variants] == [
            (1, 0, f"Variante 1 - {official_title}"), (2, 0, new_title),
        ]
        first_items = sorted(
            (row for row in own_data["items"] if row["workout_id"] == variants[0]["id"]),
            key=lambda row: row["position"],
        )
        assert [(row["exercise_id"], row["sets"], row["target_weight"]) for row in first_items] == [
            ("bike", 4, 20), ("bench", 3, 52.5),
        ]
        assert {row["id"] for row in first_items}.isdisjoint(official["itemIds"])
        original_item = next(row for row in own_data["items"] if row["id"] == official_item)
        assert (original_item["sets"], original_item["target_weight"]) == (3, 40)
        assert any(row["workout_id"] == official["id"] and row["weight"] == 50 for row in own_data["entries"])
        assert not any(row["workout_id"] in {variant["id"] for variant in variants} for row in own_data["entries"])

        trainer_view = _gym(admin, origin, member=member_id)
        assert not trainer_view["annotations"]
        assert not any(row["kind"] == "weight" for row in trainer_view["entries"])
        assert next(row for row in trainer_view["items"] if row["id"] == official_item)["target_weight"] == 40
        assert all(row["target_weight"] is None for row in trainer_view["items"] if row["workout_id"] == variants[0]["id"])

        retired_name = "Rematore ritirato di prova"
        retired = _gym(admin, origin, expected=201, data={
            "action": "exercise", "name": retired_name, "muscle": "Dorso", "shared": True,
        })
        retained_title = "Scheda con esercizio ritirato"
        retained = _gym(admin, origin, expected=201, data={
            "action": "workout", "memberId": member_id, "official": True, "title": retained_title,
            "items": [{"exerciseId": retired["id"], "sets": 3, "reps": "8", "weight": 20}],
        })
        _gym(admin, origin, data={"action": "delete-exercise", "id": retired["id"]})
        athlete.reload()
        athlete.get_by_role("button", name="Le mie schede", exact=True).click()
        athlete.get_by_role("heading", name=retained_title, exact=True).click()
        expect(athlete.get_by_role("button", name=retired_name, exact=True)).to_be_visible()
        athlete.get_by_role("button", name="Crea variante", exact=True).click()
        editor = athlete.get_by_role("dialog", name="Crea variante")
        expect(editor.get_by_role("combobox", name="Seleziona o cerca un esercizio")).to_have_value(retired_name)
        editor.get_by_role("button", name="Salva scheda", exact=True).click()
        expect(athlete.get_by_role("heading", name=f"Variante 1 - {retained_title}", exact=True)).to_be_visible()
        expect(athlete.get_by_role("button", name=retired_name, exact=True)).to_be_visible()
        current = _gym(athlete, origin)
        copied = next(row for row in current["workouts"] if row.get("variant_of_workout_id") == retained["id"])
        assert any(row["workout_id"] == copied["id"] and row["exercise_id"] == retired["id"] for row in current["items"])

        athlete.get_by_role("button", name="Le mie schede", exact=True).click()
        athlete.get_by_role("button", name="Nuova scheda", exact=True).click()
        editor = athlete.get_by_role("dialog", name="Nuova scheda personale")
        editor.get_by_role("button", name="Aggiungi esercizio").click()
        picker = editor.get_by_role("combobox", name="Seleziona o cerca un esercizio").first
        picker.fill(retired_name)
        expect(editor.get_by_text("Nessun esercizio corrispondente.")).to_be_visible()
        expect(editor.get_by_role("option").filter(has_text=retired_name)).to_have_count(0)
