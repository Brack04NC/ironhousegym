"""Verify CSV import with independent athlete and administrator browser sessions."""

import json
import os
from pathlib import Path
import re
import shutil
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

from playwright.sync_api import expect


COLUMNS = "titolo;descrizione_scheda;tipo;nome;serie;ripetizioni;carico_kg;note;descrizione_esercizio"
FIRST_EXERCISE = "Panca di prova"
SECOND_EXERCISE = "Spinning di prova"


def sign_in(page, origin, user, password):
    page.goto(origin)
    page.get_by_label("Nome utente o email").fill(f"user{user}@example.test")
    page.get_by_label("Password", exact=True).fill(password)
    page.locator(".password-form button[type=submit], .password-form button.btn-primary").click()
    expect(page.get_by_role("heading", name="Il tuo allenamento", exact=True)).to_be_visible()


def open_import(page):
    page.get_by_role("button", name="Menu", exact=True).click()
    page.get_by_role("dialog", name="Menu di navigazione").get_by_role("button", name="Impostazioni", exact=True).click()
    settings = page.get_by_role("region", name="Importa scheda", exact=True)
    settings.get_by_role("button", name="Importa scheda", exact=True).click()
    return page.get_by_role("dialog", name="Importa scheda", exact=True)


def upload_sheet(dialog, title, first_set_count="3"):
    source = "\r\n".join((
        COLUMNS,
        (f"{title};Programma importato;esercizio;{FIRST_EXERCISE};{first_set_count};8–12;12,3;"
         '"Pausa; poi riprendi";Esecuzione controllata'),
        f"{title};;esercizio;{SECOND_EXERCISE};2;15;;;",
        f"{title};;esercizio;Riscaldamento;1;7,5 min;;;",
    )) + "\r\n"
    dialog.get_by_label("File CSV").set_input_files({
        "name": "scheda-di-prova.csv",
        "mimeType": "text/csv",
        "buffer": source.encode("utf-8-sig"),
    })


def confirm_import(page, dialog, title, official=False):
    expect(dialog.get_by_role("heading", name=title, exact=True)).to_be_visible()
    rows = dialog.get_by_role("list", name="Abbinamenti esercizi").get_by_role("listitem")
    expect(rows).to_have_count(3)
    expect(rows.nth(0)).to_contain_text(f"Abbinato a {FIRST_EXERCISE}")
    expect(rows.nth(0)).to_contain_text("3 × 8–12 · 12,3 kg")
    expect(rows.nth(1)).to_contain_text(f"Abbinato a {SECOND_EXERCISE}")
    expect(rows.nth(2)).to_contain_text("7,5 min")
    dialog.get_by_role("button", name=re.compile("Apri nell.editor")).click()
    heading = "Nuova scheda ufficiale" if official else "Nuova scheda personale"
    editor = page.get_by_role("dialog", name=heading, exact=True)
    expect(editor.get_by_label("Nome della scheda")).to_have_value(title)
    if official:
        expect(editor.get_by_label("Assegna a")).to_have_value("athlete-1")
    expect(editor.get_by_label("Carico (kg)", exact=True).first).to_have_value("12.3")
    warmup = editor.locator(".editor-item").nth(2)
    expect(warmup.get_by_label("Durata (minuti)", exact=True)).to_have_value("7.5")
    expect(warmup.get_by_label("Serie", exact=True)).to_have_count(0)
    expect(warmup.get_by_label("Carico (kg)", exact=True)).to_have_count(0)
    expect(warmup.get_by_label("Ripetizioni", exact=True)).to_have_count(0)
    warmup.get_by_label("Durata (minuti)", exact=True).fill("8.5")
    first_item = editor.locator(".editor-item").first
    expect(first_item.get_by_label("Note della scheda")).to_have_value("Pausa; poi riprendi")
    workout, _ = read_workout(page, title, official)
    assert workout is None, "L’anteprima e l’editor lasciano la scheda in bozza"
    editor.get_by_role("button", name="Salva scheda", exact=True).click()
    expect(editor).to_be_hidden()
    expect(page.get_by_role("heading", name=title, level=1, exact=True)).to_be_visible()


def read_workout(page, title, official):
    path = "/api/gym?member=athlete-1" if official else "/api/gym"
    return page.evaluate("""async ({path, title}) => {
        const response = await fetch(path);
        if (!response.ok) throw new Error('Lettura della scheda fallita: ' + response.status);
        const {workouts, items} = await response.json();
        const workout = workouts.find(row => row.title === title);
        return [workout ?? null, items.filter(row => row.workout_id === workout?.id)];
    }""", {"path": path, "title": title})


def verify_saved_sheet(page, title, official=False):
    workout, items = read_workout(page, title, official)
    assert workout["member_id"] == "athlete-1"
    assert workout["official"] == int(official)
    assert workout["description"] == "Programma importato"
    assert [(item["exercise_id"], item["position"], item["sets"], item["reps"], item["target_weight"])
            for item in items] == [("bench", 0, 3, "8–12", 12.3), ("bike", 1, 2, "15", None),
                                   ("cardio-warmup", 2, 1, "8.5 min", None)]
    assert items[0]["notes"] == "Pausa; poi riprendi"
    assert items[0]["description"] == "Esecuzione controllata"


def verify_advanced_program(page):
    title = "Superset con serie differenziate"
    block = {"id": str(uuid4()), "kind": "superset", "rounds": 2, "restAfterRound": 45}
    payload = {
        "format": "iron-house-gym-workout", "version": 1, "title": title, "description": "",
        "items": [
            {"type": "free", "name": name, "sets": 2, "reps": "8", "weight": 20,
             "notes": "", "description": "", "advanced": {"version": 1, "block": block}}
            for name in (FIRST_EXERCISE, SECOND_EXERCISE)
        ],
    }
    dialog = open_import(page)
    dialog.get_by_label("File CSV o JSON").set_input_files({
        "name": "programma.json", "mimeType": "application/json",
        "buffer": json.dumps(payload).encode(),
    })
    editor_button = dialog.get_by_role("button", name=re.compile("Apri nell.editor"))
    expect(editor_button).to_be_enabled()
    editor_button.click()
    editor = page.get_by_role("dialog", name="Nuova scheda personale", exact=True)
    expect(editor.get_by_label("Nome della scheda")).to_have_value(title)
    series = editor.locator(".editor-item").first.locator(".advanced-series-editor")
    series.locator("summary").click()
    series.get_by_role("button", name="Personalizza serie", exact=True).click()
    series.get_by_label("Carico (kg) · Giro 1", exact=True).fill("22.5")
    series.get_by_role("button", name="Aggiungi passaggio drop", exact=True).click()
    expect(series.get_by_label("Carico (%) · Giro 1 · Drop 1", exact=True)).to_have_value("-20")
    editor.get_by_role("button", name="Salva scheda", exact=True).click()
    expect(editor).to_be_hidden()
    expect(page.get_by_role("heading", name=title, level=1, exact=True)).to_be_visible()
    page.get_by_role("button", name="Esporta scheda", exact=True).click()
    export = page.get_by_role("dialog", name="Esporta scheda", exact=True)
    with page.expect_download() as downloaded:
        export.get_by_role("link", name="Scarica JSON", exact=True).click()
    program = json.loads(downloaded.value.path().read_text(encoding="utf-8"))
    assert program["items"][0]["weight"] is None
    plan = program["items"][0]["advanced"]
    assert plan["block"] == block and plan["series"] == [{"series": 1, "drops": [{}]}]
    page.keyboard.press("Escape")
    page.get_by_role("button", name="Avvia scheda", exact=True).click()
    page.get_by_role("button", name="Inizia", exact=True).click()
    expect(page.get_by_text("Superset · Giro 1/2", exact=True)).to_be_visible(timeout=12_000)
    page.get_by_role("button", name="Registra questa serie", exact=True).click()
    record = page.get_by_role("dialog", name="Registra questa serie", exact=True)
    expect(record.get_by_label("Peso (kg)", exact=True)).to_have_value("22.5")
    record.get_by_role("button", name="Salva serie", exact=True).click()
    page.get_by_role("button", name="Vai al prossimo passaggio", exact=True).click()
    expect(page.get_by_text("Drop set · Passaggio 2", exact=True)).to_be_visible()
    page.get_by_role("button", name="Registra questa serie", exact=True).click()
    expect(record.get_by_label("Peso (kg)", exact=True)).to_have_value("18")
    record.get_by_role("button", name="Salva serie", exact=True).click()
    page.get_by_role("button", name="Vai al prossimo passaggio", exact=True).click()
    expect(page.get_by_role("heading", name=SECOND_EXERCISE, exact=True)).to_be_visible()
    page.get_by_role("button", name="Stop", exact=True).click()
    page.get_by_role("button", name="Termina", exact=True).click()
    expect(page.get_by_role("heading", name="Allenamento concluso", exact=True)).to_be_visible()


def check_workout_csv_import(playwright, origin, passwords):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    with playwright.chromium.launch(executable_path=executable) as browser:
        athlete = browser.new_page(viewport={"width": 390, "height": 700})
        sign_in(athlete, origin, 1, passwords[1])
        dialog = open_import(athlete)
        dialog.get_by_role("button", name="Annulla", exact=True).click()
        with athlete.expect_download() as downloaded:
            athlete.get_by_role("link", name="Scarica modello CSV", exact=True).click()
        download = downloaded.value
        assert download.suggested_filename.endswith(".csv")
        model = Path(download.path()).read_text(encoding="utf-8-sig").splitlines()
        assert model[0] == COLUMNS and len(model) > 1
        athlete.get_by_role("button", name="Importa scheda", exact=True).click()
        expect(dialog.get_by_label("Tipo di scheda")).to_have_count(0)
        title = "Importazione CSV personale di prova"
        upload_sheet(dialog, title, first_set_count="0")
        expect(dialog.get_by_role("alert")).to_contain_text("Riga 2")
        expect(dialog.get_by_role("button", name=re.compile("Apri nell.editor"))).to_be_disabled()
        upload_sheet(dialog, title)
        confirm_import(athlete, dialog, title)
        verify_saved_sheet(athlete, title)
        first_card = athlete.locator("article.exercise-item").filter(has_text=FIRST_EXERCISE)
        first_card.get_by_role("button", name="Registra allenamento", exact=True).click()
        progress = athlete.get_by_role("dialog", name="Registra progressione", exact=True)
        expect(progress.get_by_label("Carico (kg)", exact=True)).to_have_value("12.3")
        progress.get_by_role("button", name="Registra prestazione", exact=True).click()
        expect(progress).to_be_hidden()
        first_card.get_by_role("button", name=FIRST_EXERCISE, exact=True).click()
        expect(athlete.get_by_role("heading", name="Storico delle progressioni")).to_be_visible()
        history = athlete.get_by_role("table", name="Storico delle progressioni", exact=True)
        expect(history.get_by_role("row").filter(has_text=title)).to_contain_text("12,3 kg")
        verify_advanced_program(athlete)

        admin = browser.new_page(viewport={"width": 390, "height": 700})
        sign_in(admin, origin, 2, passwords[2])
        admin.get_by_role("button", name="Gestione palestra", exact=True).click()
        expect(admin.get_by_role("heading", name="La tua palestra", exact=True)).to_be_visible()
        recipient_requests = []
        def capture_recipients(request):
            params = parse_qs(urlparse(request.url).query)
            if params.get("adminList") == ["recipients"]:
                recipient_requests.append(params)
        admin.on("request", capture_recipients)
        dialog = open_import(admin)
        expect(dialog.get_by_label("Tipo di scheda")).to_have_value("personal")
        assert not recipient_requests, "Impostazioni e import personale non caricano i destinatari"
        dialog.get_by_label("Tipo di scheda").select_option("official")
        title = "Importazione CSV ufficiale di prova"
        upload_sheet(dialog, title)
        expect(dialog.get_by_role("button", name=re.compile("Apri nell.editor"))).to_be_disabled()
        search = dialog.get_by_role("searchbox", name="Cerca destinatario")
        with admin.expect_response(lambda response: "paged=1" in response.url and "query=user1" in response.url):
            search.fill("user1")
        expect(dialog.get_by_label("Assegna a").locator("option[value='athlete-2']")).to_have_count(0)
        dialog.get_by_label("Assegna a").select_option("athlete-1")
        with admin.expect_response(lambda response: "paged=1" in response.url and "query=user2" in response.url):
            search.fill("user2")
        expect(dialog.get_by_label("Assegna a").locator("option[value='athlete-2']")).to_have_count(1)
        expect(dialog.get_by_label("Assegna a")).to_have_value("athlete-1")
        assert all(params.get("paged") == ["1"] for params in recipient_requests)
        confirm_import(admin, dialog, title, official=True)
        verify_saved_sheet(admin, title, official=True)
