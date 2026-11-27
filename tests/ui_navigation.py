"""Browser regression for gym navigation and unsaved exercise notes."""
from playwright.sync_api import expect


def check_navigation_and_notes(page, title):
    workout = page.get_by_role("heading", name=title, exact=True)
    notes = page.get_by_label("Le tue note").first

    page.get_by_role("button", name="Tutte le schede").click()
    expect(page.get_by_role("heading", name="Le mie schede", exact=True)).to_be_visible()
    workout.click()
    expect(notes).to_be_visible()

    original_note = notes.input_value()
    notes.fill("Bozza da conservare")
    dialogs = []

    def keep_draft(dialog):
        dialogs.append(dialog.message)
        dialog.dismiss()

    page.once("dialog", keep_draft)
    page.get_by_role("button", name="Tutte le schede").click()
    expect(notes).to_have_value("Bozza da conservare")
    assert len(dialogs) == 1 and "appunti" in dialogs[0]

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
