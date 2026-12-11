"""Verify duration-only warmup from the catalog, sheet and training screen."""

import os
import re
import shutil

from playwright.sync_api import expect

from workout_variants_browser import _gym, _login


EXERCISE = "Riscaldamento"
WARMUP_ID = "cardio-warmup"
DURATION = "Durata (minuti)"
UNNEEDED_FIELDS = re.compile(r"Distanza|Velocità|Ripetizioni|Carico|Serie svolte")


def check_warmup(playwright, origin, password, enable_personal_copy):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    title = "Scheda collaudo riscaldamento"

    with playwright.chromium.launch(executable_path=executable) as browser:
        page = _login(browser, origin, 3, password)

        def warmup_entries():
            return [entry for entry in _gym(page, origin)["entries"] if entry["exercise_id"] == WARMUP_ID]

        def assert_entry(entry, minutes, workout_id=None):
            assert entry["kind"] == "cardio" and entry["duration"] == minutes * 60, entry
            assert entry["distance"] is None and entry["speed"] is None, entry
            assert entry["workout_id"] == workout_id, entry

        def open_exercise():
            page.get_by_role("button", name="Esercizi e record", exact=True).click()
            page.locator(".exercise-card").filter(has_text=EXERCISE).click()
            expect(page.get_by_role("heading", name=EXERCISE, exact=True)).to_be_visible()

        def open_sheet():
            page.get_by_role("button", name="Le mie schede", exact=True).click()
            page.get_by_role("heading", name=title, exact=True).click()

        def save_progress(minutes, note):
            dialog = page.get_by_role("dialog", name="Registra progressione", exact=True)
            expect(dialog).to_be_visible()
            expect(dialog.get_by_label(UNNEEDED_FIELDS)).to_have_count(0)
            dialog.get_by_label(DURATION, exact=True).fill(str(minutes))
            dialog.get_by_label("Note dell’allenamento").fill(note)
            dialog.get_by_role("button", name="Registra prestazione", exact=True).click()
            expect(dialog).to_be_hidden()

        seeded = [exercise for exercise in _gym(page, origin)["exercises"] if exercise["id"] == WARMUP_ID]
        assert len(seeded) == 1 and seeded[0]["name"] == EXERCISE and seeded[0]["owner_id"] is None
        open_exercise()
        page.get_by_role("button", name="Registra progressione", exact=True).click()
        save_progress(4.5, "Riscaldamento libero")
        free = next(entry for entry in warmup_entries() if entry["note"] == "Riscaldamento libero")
        assert_entry(free, 4.5)

        history = page.get_by_role("table", name="Storico delle progressioni")
        row = history.get_by_role("row").filter(has_text="Riscaldamento libero")
        expect(row).to_be_visible()
        expect(history.get_by_role("columnheader", name=re.compile("Distanza|Velocità"))).to_have_count(0)
        row.get_by_role("button", name=re.compile("Modifica registrazione")).click()
        correction = page.get_by_role("dialog", name="Modifica registrazione")
        expect(correction).to_be_visible()
        expect(correction.get_by_label(UNNEEDED_FIELDS)).to_have_count(0)
        minutes = correction.get_by_label(DURATION, exact=True)
        expect(minutes).to_have_value("4.5")
        minutes.fill("6.25")
        correction.get_by_role("button", name="Salva modifica", exact=True).click()
        expect(correction).to_be_hidden()
        assert_entry(next(entry for entry in warmup_entries() if entry["id"] == free["id"]), 6.25)

        page.get_by_role("button", name="Le mie schede", exact=True).click()
        page.get_by_role("button", name="Nuova scheda", exact=True).click()
        editor = page.get_by_role("dialog", name="Nuova scheda personale", exact=True)
        editor.get_by_label("Nome della scheda").fill(title)
        editor.get_by_role("button", name="Aggiungi esercizio").click()
        picker = editor.get_by_role("combobox", name="Seleziona o cerca un esercizio")
        picker.fill(EXERCISE)
        editor.get_by_role("option", name=re.compile(EXERCISE)).click()
        expect(editor.get_by_label(re.compile("^(Serie|Ripetizioni|Carico)"))).to_have_count(0)
        editor.get_by_label(DURATION, exact=True).fill("5")
        editor.get_by_role("button", name="Salva scheda", exact=True).click()
        expect(editor).to_be_hidden()
        expect(page.get_by_role("heading", name=title, exact=True)).to_be_visible()
        workout = next(workout for workout in _gym(page, origin)["workouts"] if workout["title"] == title)
        workout_id = workout["id"]
        warmup = page.locator("article.exercise-item").filter(has=page.get_by_role("button", name=EXERCISE, exact=True))
        expect(warmup).to_contain_text(re.compile(r"5\s*(min|minuti)", re.I))
        expect(warmup.get_by_label("Peso di riferimento (kg)")).to_have_count(0)
        warmup.get_by_role("button", name="Registra allenamento", exact=True).click()
        save_progress(7, "Riscaldamento dalla scheda")
        linked = next(entry for entry in warmup_entries() if entry["note"] == "Riscaldamento dalla scheda")
        assert_entry(linked, 7, workout_id)

        page.get_by_role("button", name="Avvia scheda", exact=True).click()
        page.get_by_role("button", name="Inizia", exact=True).click()
        timer = page.get_by_role("timer", include_hidden=True)
        expect(timer).to_be_visible(timeout=10000)
        expect(page.get_by_role("button", name="Tempo", exact=True)).to_have_count(0)
        page.get_by_role("button", name="Registra durata", exact=True).click()
        timer_dialog = page.get_by_role("dialog", name="Registra durata", exact=True)
        expect(timer_dialog).to_be_visible()
        expect(timer_dialog.get_by_label(UNNEEDED_FIELDS)).to_have_count(0)
        planned = timer_dialog.get_by_label(DURATION, exact=True)
        expect(planned).to_have_value("5")
        planned.fill("8.5")
        elapsed = timer.inner_text()
        timer_dialog.get_by_role("button", name="Salva durata", exact=True).click()
        expect(timer_dialog).to_be_hidden()
        expect(timer).to_have_text(elapsed)
        expect(page.get_by_role("button", name="Avvia", exact=True)).to_be_visible()
        timed = next(entry for entry in warmup_entries() if entry["id"] not in {free["id"], linked["id"]})
        assert_entry(timed, 8.5, workout_id)
        page.get_by_role("button", name="Indietro", exact=True).click()

        enable_personal_copy(page)
        open_sheet()
        page.context.set_offline(True)
        warmup.get_by_role("button", name="Registra allenamento", exact=True).click()
        save_progress(9, "Riscaldamento offline")
        expect(page.get_by_text("1 modifica in attesa di sincronizzazione", exact=False)).to_be_visible()
        page.context.set_offline(False)
        expect(page.get_by_text("Sincronizzato", exact=True)).to_be_visible(timeout=20000)
        queued = [entry for entry in warmup_entries() if entry["note"] == "Riscaldamento offline"]
        assert len(queued) == 1
        assert_entry(queued[0], 9, workout_id)
