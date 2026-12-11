"""Verify exclusive access per account, window handoff, offline shell and the IndexedDB fallback."""

import os
import shutil

from playwright.sync_api import expect


def check_single_window(playwright, origin, password, login, enable_personal_copy):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    waiting = "Iron House è aperta in un’altra finestra"

    def wait_for_home(page):
        expect(page.get_by_role("heading", name="Il tuo allenamento", exact=True)).to_be_visible(timeout=15000)

    def expect_waiting(page):
        expect(page.get_by_role("heading", name=waiting)).to_be_visible(timeout=15000)
        expect(page.get_by_role("button", name="Nuova scheda", exact=True)).to_have_count(0)

    with playwright.chromium.launch(executable_path=executable) as browser:
        independent = browser.new_context()
        other = independent.new_page()
        other.goto(origin)
        login(other, 3, password)
        wait_for_home(other)

        for fallback in (False, True):
            context = browser.new_context(viewport={"width":390, "height":844})
            context.add_cookies(independent.cookies())
            if fallback:
                context.add_init_script("Object.defineProperty(navigator,'locks',{value:undefined})")
            primary = context.new_page()
            primary.goto(origin)
            wait_for_home(primary)
            assert primary.evaluate("typeof navigator.locks?.request === 'function'") != fallback
            wait_for_home(other)

            handoff = context.new_page()
            handoff.goto(origin)
            expect_waiting(handoff)
            primary.goto(origin + "/privacy")
            wait_for_home(handoff)
            primary.go_back()
            expect_waiting(primary)
            handoff.close()
            wait_for_home(primary)
            enable_personal_copy(primary)

            cancelled = context.new_page()
            cancelled.goto(origin)
            expect_waiting(cancelled)
            context.set_offline(True)
            survivor = context.new_page()
            survivor.goto(origin + "/offline")
            expect_waiting(survivor)
            cancelled.close()
            primary.close()
            expect(survivor.get_by_role("button", name="Menu", exact=True)).to_be_visible(timeout=15000)
            expect(survivor.get_by_role("heading", name=waiting)).to_have_count(0)
            wait_for_home(other)
            context.close()
        independent.close()
