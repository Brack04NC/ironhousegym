"""Keyboard, reflow and accessible-control regressions on the local Worker."""

import os
import re
import shutil

from playwright.sync_api import expect


def open_view(page, name):
    if page.viewport_size["width"] < 768:
        page.get_by_role("button", name="Menu", exact=True).click()
        page.get_by_role("dialog", name="Menu di navigazione").get_by_role("button", name=name, exact=True).click()
    else:
        page.get_by_role("navigation", name="Navigazione principale").get_by_role("button", name=name, exact=True).click()
    expect(page.get_by_role("heading", name=name, exact=True)).to_be_visible()


def sign_in(page, user, password):
    page.get_by_label("Nome utente o email").fill(f"user{user}@example.test")
    page.get_by_label("Password", exact=True).fill(password)
    page.get_by_role("button", name="Accedi", exact=True).press("Enter")
    expect(page.get_by_role("heading", name="Il tuo allenamento", exact=True)).to_be_visible()


def create_record(page, data):
    response = page.evaluate("""async body => {
      const request = await fetch('/api/gym', {
        method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body),
      });
      return {status: request.status, result: await request.json()};
    }""", data)
    assert response["status"] == 201, response
    return response["result"]["id"]


def action_inside_table(action):
    box = action.bounding_box()
    container = action.evaluate("""button => {
      const element = button.closest('[data-slot=table-container]');
      const rect = element.getBoundingClientRect();
      return {left: rect.left, right: rect.right, offset: element.scrollLeft};
    }""")
    assert box and container["offset"] == 0 and box["height"] >= 44 and box["width"] >= 36, (box, container)
    assert box["x"] >= container["left"] and box["x"] + box["width"] <= container["right"], (box, container)


def check_ui_accessibility(playwright, origin, passwords):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    with playwright.chromium.launch(executable_path=executable) as browser:
        athlete = browser.new_page(viewport={"width": 390, "height": 844}, reduced_motion="reduce")
        athlete.goto(origin)
        expect(athlete.get_by_role("main").get_by_role("heading", name="Entra nella tua area", exact=True)).to_be_visible()
        login = athlete.get_by_role("button", name="Accedi", exact=True)
        for width, height in ((320, 760), (390, 844)):
            athlete.set_viewport_size({"width": width, "height": height})
            box = login.bounding_box()
            assert box and box["y"] >= 0 and box["y"] + box["height"] <= height, box
            username = athlete.get_by_label("Nome utente o email")
            expect(username).to_have_attribute("placeholder", "Nome utente o email")
            assert username.evaluate("""async input => {
              await document.fonts.ready;
              const style = getComputedStyle(input, '::placeholder');
              const canvas = document.createElement('canvas').getContext('2d');
              canvas.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
              const field = getComputedStyle(input);
              return canvas.measureText(input.placeholder).width <=
                input.clientWidth - parseFloat(field.paddingLeft) - parseFloat(field.paddingRight);
            }""")
        athlete.set_viewport_size({"width": 568, "height": 320})
        login.scroll_into_view_if_needed()
        box = login.bounding_box()
        assert box and box["y"] >= 0 and box["y"] + box["height"] <= 320, box
        assert athlete.evaluate("document.documentElement.scrollWidth === document.documentElement.clientWidth")
        athlete.set_viewport_size({"width": 390, "height": 844})
        athlete.evaluate("window.scrollTo(0, 0)")
        athlete.keyboard.press("Tab")
        expect(athlete.get_by_label("Nome utente o email")).to_be_focused()

        title = "Scheda con navigazione accessibile"
        prescription = {"exerciseId": "bench", "sets": 3, "reps": "8–12", "weight": 40}
        admin = browser.new_page(viewport={"width": 1440, "height": 900}, reduced_motion="reduce")
        admin.goto(origin)
        sign_in(admin, 2, passwords[2])
        workout = create_record(admin, {"action": "workout", "memberId": "athlete-3", "official": True,
                                         "title": title, "items": [prescription]})
        mode = admin.get_by_role("group", name="Area di lavoro")
        mode.get_by_role("button", name="Admin", exact=True).press("Enter")
        expect(mode.get_by_role("button", name="Admin", exact=True)).to_have_attribute("aria-pressed", "true")
        open_view(admin, "Iscritti")
        for width in (1440, 768, 320):
            admin.set_viewport_size({"width": width, "height": 900})
            row = admin.get_by_role("table", name="Iscritti").get_by_role("row").filter(has_text="Atleta cronometro")
            expect(row).to_be_visible()
            action_inside_table(row.get_by_role("button", name="Gestisci invito e accesso di Atleta cronometro"))
            action_inside_table(row.get_by_role("button", name="Modifica Atleta cronometro"))

        sign_in(athlete, 3, passwords[3])
        for index in range(7):
            create_record(athlete, {"action": "workout", "memberId": "athlete-3", "official": False,
                                    "title": f"Scheda di prova della navigazione {index + 1}", "items": [prescription]})
        create_record(athlete, {"action": "entry", "kind": "weight", "workoutId": workout, "exerciseId": "bench",
                                "weight": 40, "reps": 8, "sets": 3, "date": "2025-12-01", "note": "Prova dello storico"})
        athlete.reload()
        open_view(athlete, "Le mie schede")
        tablist = athlete.get_by_role("tablist", name="Filtra schede")
        tab = tablist.get_by_role("tab", name="Tutte", exact=True)
        expect(tab).to_have_attribute("aria-selected", "true")
        for control in tablist.get_by_role("tab").all():
            target = control.get_attribute("aria-controls")
            assert target and athlete.evaluate("id => document.getElementById(id)?.getAttribute('role')", target) == "tabpanel"
        panel = athlete.get_by_role("tabpanel", name="Tutte")
        card = panel.get_by_role("button", name=re.compile(title))
        card.scroll_into_view_if_needed()
        card.focus()
        previous_scroll = athlete.evaluate("window.scrollY")
        assert previous_scroll > 24
        athlete.keyboard.press("Enter")
        heading = athlete.get_by_role("heading", name=title, exact=True)
        expect(heading).to_be_focused()
        assert athlete.evaluate("window.scrollY") == 0

        workout_actions = athlete.locator(".workout-actions")
        assert workout_actions.evaluate("""actions => {
          const boxes = [...actions.querySelectorAll('button')].map(button => button.getBoundingClientRect());
          return boxes.length === 3 && boxes.slice(1).every((box, index) => {
            const previous = boxes[index];
            return box.left >= previous.right + 7 || box.top >= previous.bottom + 7;
          });
        }""")
        variant = athlete.get_by_role("button", name="Crea variante", exact=True)
        variant.press("Enter")
        editor = athlete.get_by_role("dialog", name="Crea variante", exact=True)
        expect(editor).to_be_visible()
        close = editor.get_by_role("button", name="Chiudi", exact=True).bounding_box()
        assert close and min(close["width"], close["height"]) >= 44, close
        athlete.keyboard.press("Escape")
        expect(editor).to_be_hidden()
        expect(variant).to_be_focused()

        athlete.go_back()
        expect(card).to_be_focused()
        assert abs(athlete.evaluate("window.scrollY") - previous_scroll) <= 2
        athlete.set_viewport_size({"width": 320, "height": 760})
        open_view(athlete, "Esercizi e record")
        athlete.get_by_role("button", name=re.compile("Panca di prova")).first.click()
        progression = athlete.get_by_role("region", name="Analisi della progressione")
        expect(progression.get_by_role("group", name="Carico migliore nel tempo")).to_be_visible()
        progression.get_by_label("Misura del grafico").select_option("volume")
        expect(progression.get_by_role("group", name="Volume nel tempo")).to_be_visible()
        measurements = progression.locator("summary")
        measurements.press("Enter")
        expect(progression.get_by_role("list")).to_contain_text("960 kg")
        measurements.press("Enter")
        history = athlete.get_by_role("table", name="Storico delle progressioni")
        record = history.get_by_role("row").filter(has_text="Prova dello storico")
        expect(record).to_be_visible()
        action_inside_table(record.get_by_role("button", name=re.compile("Elimina registrazione")))
        edit_record = record.get_by_role("button", name=re.compile("Modifica registrazione"))
        action_inside_table(edit_record)
        edit_record.press("Enter")
        correction = athlete.get_by_role("dialog", name="Modifica registrazione")
        weight = correction.get_by_label("Carico (kg)")
        expect(weight).to_be_focused()
        expect(weight).to_have_value("40")
        weight.fill("1750")
        athlete.context.set_offline(True)
        save_correction = correction.get_by_role("button", name="Salva modifica")
        expect(save_correction).to_be_disabled()
        expect(correction.get_by_role("status")).to_contain_text("Torna online per modificare")
        athlete.context.set_offline(False)
        expect(save_correction).to_be_enabled()
        save_correction.click()
        expect(correction).to_have_count(0)
        expect(record).to_contain_text("1750 kg")
        expect(athlete.locator(".pr-value")).to_contain_text("1750")
        record.get_by_role("button", name=re.compile("Elimina registrazione")).click()
        athlete.get_by_role("alertdialog", name="Eliminare questa registrazione?").get_by_role("button", name="Conferma").click()
        expect(record).to_have_count(0)

        open_view(athlete, "Impostazioni")
        assert athlete.evaluate("document.documentElement.scrollWidth === document.documentElement.clientWidth")
        photo = athlete.get_by_label("Scegli foto")
        assert photo.evaluate("input => input.getBoundingClientRect().width === 1")
        athlete.get_by_role("heading", name="Impostazioni", exact=True).focus()
        for _ in range(10):
            athlete.keyboard.press("Tab")
            if photo.evaluate("input => input === document.activeElement"):
                break
        expect(photo).to_be_focused()

        athlete.get_by_role("button", name="Importa scheda", exact=True).click()
        importer = athlete.get_by_role("dialog", name="Importa scheda", exact=True)
        file_input = importer.get_by_label("File CSV o JSON", exact=True)
        file_input.set_input_files({"name": "errore.csv", "mimeType": "text/csv", "buffer": b"errore"})
        expect(importer.get_by_role("alert").get_by_role("list")).to_be_visible()
        csv = ("titolo;descrizione_scheda;tipo;nome;serie;ripetizioni;carico_kg;note;descrizione_esercizio\n"
               "Esempio;;esercizio;Da abbinare;3;8;12,3;;\n")
        file_input.set_input_files({"name": "scheda.csv", "mimeType": "text/csv", "buffer": csv.encode()})
        expect(importer.get_by_role("status").filter(has_text="scheda.csv")).to_be_visible()
        expect(importer.get_by_role("button", name="Mostra le opzioni")).to_be_visible()
