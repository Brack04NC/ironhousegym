"""Exercise offline exercise-note persistence, retries and conflict choices."""

from contextlib import contextmanager
import os
import shutil

from playwright.sync_api import expect

from workout_audit_browser import exercise_card, open_sheet
from workout_variants_browser import _gym, _login


@contextmanager
def lose_annotation_confirmation(page):
    writes = []

    def intercept(route):
        request = route.request
        if request.method != "POST" or request.post_data_json.get("action") != "annotation":
            route.continue_()
            return
        writes.append(request.post_data_json)
        if len(writes) == 1:
            # Commit through the real Worker and drop only the browser's receipt.
            assert route.fetch().status == 200
            route.abort("failed")
        else:
            route.continue_()

    page.route("**/api/gym", intercept)
    try:
        yield writes
    finally:
        page.unroute("**/api/gym", intercept)


def check_annotation_offline(playwright, origin, password, enable_personal_copy, open_settings):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    title = "Scheda con appunti da sincronizzare"
    initial_note = "Appunto già confermato online"
    saved_note = "Appunto registrato senza connessione"
    shared_recovered = "Bozza condivisa sincronizzata al ritorno della rete"
    shared_draft = "Bozza aperta sul dispositivo condiviso"
    member_id = "athlete-0"

    with playwright.chromium.launch(executable_path=executable) as browser:
        page = _login(browser, origin, 0, password)
        context = page.context
        workout = _gym(page, origin, expected=201, data={
            "action": "workout", "memberId": member_id, "official": False, "title": title,
            "items": [{"exerciseId": "bench", "sets": 3, "reps": "8", "weight": 40}],
        })
        item_id = workout["itemIds"][0]
        page.reload()
        open_sheet(page, title)

        card = exercise_card(page, "Panca di prova")
        note = card.get_by_role("textbox", name="Le tue note", exact=True)
        weight = card.get_by_role("spinbutton", name="Peso di riferimento (kg)", exact=True)
        save = card.get_by_role("button", name="Salva appunti", exact=True)
        panel = page.get_by_role("region", name="Disponibilità offline")

        def annotation():
            records = [row for row in _gym(page, origin)["annotations"] if row["item_id"] == item_id]
            assert len(records) == 1, records
            return records[0]

        def set_notes(value, load, *, autosave=False):
            note.fill(value)
            weight.fill(load)
            if not autosave:
                save.click()

        def expect_synced():
            expect(panel.get_by_text("Sincronizzato", exact=True)).to_be_visible(timeout=20000)

        def take_offline():
            context.set_offline(True)
            page.wait_for_function("!navigator.onLine")

        def accept_reload(dialog):
            dialog.accept()

        with lose_annotation_confirmation(page) as direct_writes:
            set_notes(initial_note, "41.25")
            expect(card.get_by_role("alert")).to_contain_text("Gli appunti sono ancora da verificare.")
            baseline = annotation()
            assert (baseline["note"], baseline["weight"]) == (initial_note, 41.25)
            page.evaluate("window.dispatchEvent(new Event('focus'))")
            expect(card.get_by_role("status")).to_have_text("Appunti sincronizzati.")
            assert len(direct_writes) == 2
            assert annotation() == baseline, "Il tentativo diretto non deve creare una nuova revisione"

        page.wait_for_function("!!navigator.serviceWorker.controller")

        # A shared device can hold a draft until the open window reconnects.
        take_offline()
        expect(note).to_be_editable()
        note.fill(shared_recovered)
        expect(save).to_be_disabled()
        assert annotation() == baseline
        context.set_offline(False)
        expect(card.get_by_role("status")).to_have_text("Appunti sincronizzati.")
        baseline = annotation()
        assert baseline["note"] == shared_recovered

        # A second draft stays in the open form and cannot reopen offline.
        take_offline()
        expect(note).to_be_editable()
        note.fill(shared_draft)
        expect(note).to_have_value(shared_draft)
        page.on("dialog", accept_reload)
        try:
            page.reload()
        finally:
            page.remove_listener("dialog", accept_reload)
        expect(page.get_by_role("heading", name="Schede offline non disponibili")).to_be_visible()
        context.set_offline(False)
        page.goto(origin)
        open_sheet(page, title)
        expect(note).to_have_value(shared_recovered)
        assert annotation() == baseline

        enable_personal_copy(page)
        expect(note).to_have_value(shared_recovered)
        take_offline()
        set_notes(saved_note, "46.5", autosave=True)
        expect(card.get_by_role("status")).to_have_text("Appunti salvati sul dispositivo.")
        expect(panel).to_contain_text("1 modifica in attesa di sincronizzazione")
        assert annotation() == baseline

        response = page.reload()
        assert response and response.from_service_worker
        open_sheet(page, title)
        expect(note).to_have_value(saved_note)
        expect(weight).to_have_value("46.5")
        expect(panel).to_contain_text("1 modifica in attesa di sincronizzazione")

        with lose_annotation_confirmation(page) as writes:
            # The offline shell can already show a connection warning. Wait
            # for the annotation POST that committed and lost its receipt.
            with page.expect_event("requestfailed", predicate=lambda request: (
                request.method == "POST"
                and request.url == origin + "/api/gym"
                and request.post_data_json.get("action") == "annotation"
            ), timeout=20000):
                context.set_offline(False)
            expect(panel.get_by_role("alert")).to_contain_text("Sincronizzazione sospesa", timeout=20000)
            committed = annotation()
            assert (committed["note"], committed["weight"]) == (saved_note, 46.5)
            assert committed["revision"] != baseline["revision"]
            other_window = browser.new_page()
            try:
                other_window.bring_to_front()
                page.bring_to_front()
                expect_synced()
            finally:
                other_window.context.close()
            first, replay = writes
            assert first == replay and first["operationId"]
            assert first["expectedMemberId"] == member_id
            assert first["annotationRevision"] == baseline["revision"]
            assert annotation() == committed, "Il replay non deve creare una nuova revisione"

        # Return from the offline shell before exercising the next two conflicts.
        panel.get_by_role("button", name="Torna all’app online", exact=True).click()
        open_sheet(page, title)
        expect(note).to_have_value(saved_note)

        def conflict(local_note, online_note, choice, local_weight, online_weight):
            base = annotation()
            take_offline()
            set_notes(local_note, str(local_weight))
            expect(card.get_by_role("status")).to_have_text("Appunti salvati sul dispositivo.")

            # The API client's request models an independent writer with the same account.
            _gym(page, origin, data={
                "action": "annotation", "expectedMemberId": member_id, "itemId": item_id,
                "workoutId": workout["id"], "exerciseId": "bench", "annotationRevision": base["revision"],
                "weight": online_weight, "note": online_note,
            })
            updated_online = annotation()
            context.set_offline(False)
            keep_local = panel.get_by_role("button", name="Mantieni i miei appunti", exact=True)
            keep_online = panel.get_by_role("button", name="Usa la versione online", exact=True)
            expect(keep_local).to_be_visible(timeout=20000)
            expect(keep_online).to_be_visible()
            comparison = panel.locator("details").filter(has_text="Confronta gli appunti")
            comparison.get_by_text("Confronta gli appunti", exact=True).click()
            expect(comparison.get_by_text(local_note, exact=True)).to_be_visible()
            expect(comparison.get_by_text(online_note, exact=True)).to_be_visible()
            expect(comparison.get_by_text(f"{local_weight}".replace(".", ",") + " kg", exact=True)).to_be_visible()
            expect(comparison.get_by_text(f"{online_weight}".replace(".", ",") + " kg", exact=True)).to_be_visible()
            assert annotation() == updated_online, "Il conflitto richiede una decisione esplicita"

            if choice == "local":
                keep_local.click()
                target_note, target_weight = local_note, local_weight
            else:
                keep_online.click()
                target_note, target_weight = online_note, online_weight

            expect_synced()
            expect(keep_local).to_have_count(0)
            expect(note).to_have_value(target_note)
            expect(weight).to_have_value(str(target_weight))
            final = annotation()
            assert (final["note"], final["weight"]) == (target_note, target_weight)
            assert (final["revision"] == updated_online["revision"]) == (choice == "online")

        conflict("Prima alternativa salvata sul dispositivo", "Prima alternativa arrivata online", "local", 51.5, 58.5)
        conflict("Seconda alternativa salvata sul dispositivo", "Seconda alternativa arrivata online", "online", 61.5, 66.5)
        assert not any(row["workout_id"] == workout["id"] for row in _gym(page, origin)["entries"])

        open_settings(page)
        copy = page.get_by_role("region", name="Copia locale")
        page.once("dialog", lambda dialog: dialog.accept())
        copy.get_by_role("button", name="Rimuovi la copia offline", exact=True).click()
        expect(copy).to_contain_text("Copia offline disattivata")
        assert page.evaluate("""async owner => {
          const db = await new Promise((resolve, reject) => {
            const opening = indexedDB.open('iron-house-workouts', 1);
            opening.onsuccess = () => resolve(opening.result);
            opening.onerror = () => reject(opening.error);
          });
          try {
            const record = await new Promise((resolve, reject) => {
              const reading = db.transaction('athlete').objectStore('athlete').get('member:' + owner);
              reading.onsuccess = () => resolve(reading.result);
              reading.onerror = () => reject(reading.error);
            });
            return !record || (!record.snapshot && record.queue.length === 0);
          } finally {
            db.close();
          }
        }""", member_id)
        take_offline()
        page.reload()
        expect(page.get_by_role("heading", name="Schede offline non disponibili")).to_be_visible()
