"""Browser regression for gym navigation and personal notes."""
from datetime import datetime, timedelta
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from playwright.sync_api import expect


def check_navigation_and_notes(page, title):
    workout = page.get_by_role("heading", name=title, exact=True)
    notes = page.get_by_label("Le tue note").first

    page.get_by_role("button", name="Tutte le schede").click()
    expect(page.get_by_role("heading", name="Le mie schede", exact=True)).to_be_visible()
    workout.click()
    expect(notes).to_be_visible()

    parsed = urlsplit(page.url)
    origin = f"{parsed.scheme}://{parsed.netloc}"
    headers = {
        "Origin": origin,
        "Cookie": "; ".join(f"{cookie['name']}={cookie['value']}" for cookie in page.context.cookies()),
    }

    def snapshot():
        response = page.context.request.get(origin + "/api/gym", headers=headers)
        assert response.ok
        return response.json()

    before = snapshot()
    notes.fill("Appunto sincronizzato automaticamente")
    expect(page.get_by_text("Appunti sincronizzati.", exact=True)).to_be_visible()
    expect(page.get_by_role("button", name="Salva appunti", exact=True).first).to_be_disabled()
    notes.fill("Appunto conservato prima di cambiare scheda")
    page.get_by_label("Peso di riferimento (kg)").first.fill("47.5")
    page.get_by_role("button", name="Tutte le schede").click()
    expect(page.get_by_role("heading", name="Le mie schede", exact=True)).to_be_visible()
    workout.click()
    expect(notes).to_have_value("Appunto conservato prima di cambiare scheda")
    expect(page.get_by_label("Peso di riferimento (kg)").first).to_have_value("47.5")
    saved = snapshot()
    assert {row["id"] for row in saved["entries"]} == {row["id"] for row in before["entries"]}
    sheet = next(row for row in saved["workouts"] if row["title"] == title)
    item = next(row for row in saved["items"] if row["workout_id"] == sheet["id"])
    annotation = next(row for row in saved["annotations"] if row["item_id"] == item["id"])
    assert annotation["weight"] == 47.5

    # A second device saves a newer annotation while this card is open.
    original_note = "Nota più recente"
    remote = page.context.request.post(origin + "/api/gym", headers=headers, data={
        "action": "annotation", "expectedMemberId": saved["member"]["id"], "itemId": item["id"],
        "workoutId": sheet["id"], "exerciseId": item["exercise_id"], "annotationRevision": annotation["revision"],
        "weight": annotation["weight"], "note": original_note,
    })
    assert remote.ok
    notes.fill("Bozza da conservare")
    dialogs = []

    def keep_draft(dialog):
        dialogs.append(dialog.message)
        dialog.dismiss()

    page.once("dialog", keep_draft)
    with page.expect_event("dialog"):
        page.get_by_role("button", name="Tutte le schede").click()
    expect(notes).to_have_value("Bozza da conservare")
    assert len(dialogs) == 1 and "appunti" in dialogs[0]
    expect(page.get_by_text("La scheda o gli appunti sono cambiati. Ricarica prima di riprovare.", exact=True)).to_be_visible()

    position = page.evaluate("history.state.gymVisit.position")
    page.once("dialog", keep_draft)
    with page.expect_event("dialog"):
        page.evaluate("history.back()")
    page.wait_for_function("p => history.state?.gymVisit?.position === p", arg=position)
    expect(notes).to_have_value("Bozza da conservare")
    assert len(dialogs) == 2

    page.once("dialog", lambda dialog: dialog.accept())
    page.evaluate("history.back()")
    expect(page.get_by_role("heading", name="Le mie schede", exact=True)).to_be_visible()
    page.evaluate("history.forward()")
    expect(workout).to_be_visible()
    expect(notes).to_have_value(original_note)


def check_admin_mobile(page):
    manage = page.get_by_role("button", name="Gestione palestra", exact=True)
    expect(manage).to_be_visible()
    expect(page.locator(".stat-card").filter(has_text="RECORD DI CARICO").locator("strong")).to_have_text("02")
    expect(page.locator(".stat-card").filter(has_text="GIORNI DI ALLENAMENTO").locator("strong")).to_have_text("02")
    for width in (320, 390, 430):
        page.set_viewport_size({"width": width, "height": 844})
        assert page.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth")
    page.get_by_role("button", name="GIORNI DI ALLENAMENTO", exact=False).tap()
    expect(page.get_by_role("heading", name="Statistiche", exact=True)).to_be_visible()
    expect(page.get_by_role("heading", name="Ultimi 6 mesi")).to_be_visible()
    expect(page.locator(".training-days li time")).to_have_count(2)
    page.set_viewport_size({"width": 320, "height": 844})
    assert page.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth")
    page.go_back()
    page.get_by_role("button", name="RECORD DI CARICO", exact=False).tap()
    expect(page.get_by_role("heading", name="Record attivi", exact=True)).to_be_visible()
    expect(page.locator(".exercise-card")).to_have_count(2)
    expect(page.locator(".exercise-card").filter(has_text="Panca archiviata")).to_contain_text("Archiviato")
    page.locator(".exercise-card").filter(has_text="Panca di prova").tap()
    expect(page.get_by_role("heading", name="Panca di prova", exact=True)).to_be_visible()
    expect(page.locator(".pr-value")).to_contain_text("20")
    page.get_by_role("button", name="Tutti i record", exact=True).tap()
    expect(page.get_by_role("heading", name="Record attivi", exact=True)).to_be_visible()
    page.reload()
    expect(page.get_by_role("heading", name="Record attivi", exact=True)).to_be_visible()
    page.get_by_role("button", name="Menu", exact=True).tap()
    page.get_by_role("dialog", name="Menu di navigazione").get_by_role("button", name="Panoramica", exact=True).tap()
    manage.tap()
    expect(page.get_by_role("heading", name="La tua palestra")).to_be_visible()

    def open_admin_view(name):
        page.get_by_role("button", name="Menu", exact=True).tap()
        page.get_by_role("dialog", name="Menu di navigazione").get_by_role("button", name=name, exact=True).tap()

    page.get_by_role("button", name="Iscritti attivi").tap()
    expect(page.get_by_role("heading", name="Iscritti", exact=True)).to_be_visible()
    filters = page.get_by_role("region", name="Filtri iscritti")
    expect(filters.get_by_label("Stato iscritto", exact=True)).to_have_value("active")
    expect(filters.get_by_label("Ruolo iscritto", exact=True)).to_have_value("user")
    filters.get_by_role("button", name="Azzera filtri", exact=True).tap()
    member = page.get_by_role("row").filter(has_text="Secondo atleta")
    expect(member).to_contain_text("In attesa di attivazione")
    invitation = member.get_by_role("button", name="Gestisci invito e accesso di Secondo atleta")
    for width in (320, 390):
        page.set_viewport_size({"width": width, "height": 844})
        invitation.scroll_into_view_if_needed()
        box = invitation.bounding_box()
        assert box and 0 <= box["x"] and box["x"] + box["width"] <= width
        assert member.evaluate("row => row.closest('[data-slot=table-container]').scrollLeft === 0")
    invitation.tap()
    dialog = page.get_by_role("dialog", name="Invito e accesso")
    expect(dialog).to_be_visible()
    dialog.get_by_role("button", name="Chiudi", exact=True).first.tap()
    expect(dialog).not_to_be_visible()

    member.get_by_role("button", name="Modifica Secondo atleta").tap()
    editor = page.get_by_role("dialog", name="Modifica iscritto")
    editor.get_by_label("Tipo di abbonamento").fill("Mensile")
    today = datetime.now(ZoneInfo("Europe/Rome")).date()
    expired = (today - timedelta(days=1)).isoformat()
    upcoming = (today + timedelta(days=7)).isoformat()
    editor.get_by_label("Scadenza abbonamento", exact=True).fill(expired)
    editor.get_by_label("Scadenza certificato medico", exact=True).fill(upcoming)
    editor.get_by_label("Codice badge").fill("Badge-T00061")
    expect(editor.get_by_role("checkbox", name="Badge attivo")).to_be_checked()
    with page.expect_request(lambda request: request.method == "POST" and request.url.endswith("/api/gym")) as save:
        editor.get_by_role("button", name="Salva iscritto").tap()
    payload = save.value.post_data_json
    assert payload["changes"] == {
        "subscription_type": "Mensile",
        "subscription_expires_on": expired,
        "medical_certificate_expires_on": upcoming,
        "badge_code": "Badge-T00061",
    }
    assert payload["expected"]["badge_code"] is None
    assert payload["expected"]["subscription_expires_on"] is None
    expect(editor).not_to_be_visible()
    expect(member).to_contain_text("Mensile")
    expect(member.locator('[data-tone="expired"]')).to_have_text("Scaduto")
    expect(member.locator('[data-tone="soon"]')).to_have_text("In scadenza")
    expect(member.locator(f'time[datetime="{expired}"]')).to_be_visible()
    expect(member.locator(f'time[datetime="{upcoming}"]')).to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth")

    filters = page.get_by_role("region", name="Filtri iscritti")
    filters.get_by_label("Scadenza abbonamento", exact=True).select_option("expired")
    filters.get_by_label("Scadenza certificato medico", exact=True).select_option("soon")
    filters.get_by_label("Stato badge", exact=True).select_option("active")
    filters.get_by_label("Ruolo iscritto", exact=True).select_option("user")
    expect(member).to_be_visible()
    filters.get_by_label("Blocco WebApp", exact=True).select_option("blocked")
    expect(page.get_by_text("Nessun iscritto trovato", exact=True)).to_be_visible()
    filters.get_by_role("button", name="Azzera filtri", exact=True).click()
    search = page.get_by_label("Cerca un iscritto", exact=True)
    search.fill("badge-t00061")
    expect(page.get_by_role("status").filter(has_text="1 iscritto")).to_be_visible()
    expect(member).to_be_visible()
    search.fill("")

    member.get_by_role("button", name="Modifica Secondo atleta").tap()
    expect(editor.get_by_label("Scadenza abbonamento", exact=True)).to_have_value(expired)
    expect(editor.get_by_label("Scadenza certificato medico", exact=True)).to_have_value(upcoming)
    expect(editor.get_by_label("Codice badge")).to_have_value("Badge-T00061")
    block = editor.get_by_role("checkbox", name="Blocca accesso alla WebApp")
    expect(block).not_to_be_checked()
    block.check()
    expect(editor.get_by_label("La tua password attuale", exact=True)).to_be_visible()
    block.uncheck()
    editor.get_by_label("Scadenza abbonamento", exact=True).fill("")
    editor.get_by_label("Scadenza certificato medico", exact=True).fill("")
    editor.get_by_label("Codice badge").fill("")
    editor.get_by_role("button", name="Salva iscritto").tap()
    expect(editor).not_to_be_visible()
    expect(member).to_contain_text("Senza badge")

    member.get_by_role("button", name="Apri profilo").tap()
    page.get_by_role("button", name="Assegna scheda ufficiale").tap()
    editor = page.get_by_role("dialog", name="Nuova scheda ufficiale")
    expect(editor.get_by_label("Assegna a")).to_have_value("athlete-1")
    editor.get_by_role("button", name="Annulla").tap()
    expect(editor).not_to_be_visible()

    open_admin_view("Schede ufficiali")
    page.get_by_role("button", name="Nuova scheda ufficiale", exact=True).tap()
    editor = page.get_by_role("dialog", name="Nuova scheda ufficiale")
    recipient = editor.get_by_label("Assegna a")
    expect(recipient).to_have_value("")
    expect(editor.get_by_role("button", name="Salva scheda")).to_be_disabled()
    recipient.select_option("athlete-0")
    expect(recipient).to_have_value("athlete-0")
    page.once("dialog", lambda prompt: prompt.accept())
    editor.get_by_role("button", name="Annulla").tap()
    expect(editor).not_to_be_visible()
