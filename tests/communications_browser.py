"""Last scenario in the isolated local Worker. Its temporary D1 is discarded on exit."""

import os
import shutil
from datetime import datetime
from uuid import uuid4
from zoneinfo import ZoneInfo

from playwright.sync_api import expect

from workout_variants_browser import _login


def communication_fixtures():
    # Keep the timestamps identical to force pagination by ID, even at the boundary.
    return """
        DELETE FROM auth_rate_limits;
        WITH RECURSIVE seq(i) AS (VALUES (1) UNION ALL SELECT i+1 FROM seq WHERE i<101)
        INSERT INTO workout_templates (id,creator_id,title,description,program_json,revision,updated_at)
        SELECT printf('b1100000-0000-4000-8000-%012d',i),'athlete-2','Modello di prova '||i,'',
          '[{"exerciseId":"bench","machineId":null,"sets":3,"reps":"8","weight":null,"notes":"","description":""}]',
          1,'2024-01-01T10:00:00Z' FROM seq;
        WITH RECURSIVE seq(i) AS (VALUES (1) UNION ALL SELECT i+1 FROM seq WHERE i<33)
        INSERT INTO gym_announcements (id,title,body,category,starts_on,created_by,created_at)
        SELECT printf('c1100000-0000-4000-8000-%012d',i),'Avviso di prova '||i,'Comunicazione','info',
          '2024-01-01','athlete-2','2024-01-01T10:00:00Z' FROM seq;
    """


def check_communications(playwright, origin, passwords, api_headers):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    with playwright.chromium.launch(executable_path=executable) as browser:
        athlete = _login(browser, origin, 4, passwords[4])
        athlete.set_viewport_size({"width": 390, "height": 844})
        feed = athlete.get_by_role("region", name="Comunicazioni della palestra")
        feed.get_by_role("button", name="Mostra altre comunicazioni").click()
        oldest = feed.get_by_role("heading", name="Avviso di prova 1", exact=True)
        expect(oldest).to_be_visible()
        trainer = _login(browser, origin, 2, passwords[2])
        notice = {
            "action": "publish-announcement", "id": str(uuid4()), "title": "Avviso urgente da verificare",
            "body": "Avviso appena pubblicato", "category": "urgent", "push": False,
            "startsOn": datetime.now(ZoneInfo("Europe/Rome")).date().isoformat(), "endsOn": None,
        }
        try:
            response = trainer.context.request.post(
                origin + "/api/gym/management", data=notice, headers=api_headers(trainer.context, origin),
            )
            assert response.ok, response.status
            athlete.bring_to_front()
            athlete.evaluate("window.dispatchEvent(new Event('focus'))")
            expect(feed.get_by_role("heading", name=notice["title"])).to_be_visible()
            expect(oldest).to_be_visible()
            expect(feed.get_by_role("heading", name="Avviso di prova 33", exact=True)).to_have_count(1)
            trainer.get_by_role("button", name="Gestione palestra", exact=True).first.click()
            trainer.get_by_text("Schede ufficiali", exact=True).first.click()
            trainer.get_by_role("button", name="Apri libreria").click()
            trainer.get_by_role("button", name="Mostra altri modelli").click()
            model = trainer.get_by_text("Modello di prova 1 · 1 esercizio", exact=True)
            expect(model).to_be_visible()
            model.locator("..").get_by_role("button", name="Assegna", exact=True).click()
            expect(trainer.get_by_role("dialog", name="Assegna Modello di prova 1", exact=True)).to_be_visible()
        finally:
            trainer.context.request.post(
                origin + "/api/gym/management", data={"action": "archive-announcement", "id": notice["id"]},
                headers=api_headers(trainer.context, origin),
            )
