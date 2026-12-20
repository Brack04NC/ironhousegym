"""Use the local Worker and synthetic players for session and install regressions."""
import os
import shutil

from playwright.sync_api import expect


def interrupted_install(browser, origin):
    with browser.new_context() as context:
        page = context.new_page()
        shell = origin + "/offline"
        held = []
        context.route(shell, lambda route: held.append(route) if route.request.service_worker else route.continue_())
        with context.expect_event("request", predicate=lambda r: r.url == shell and r.service_worker is not None):
            page.goto(origin, wait_until="domcontentloaded")
        page.wait_for_function("async () => !!(await navigator.serviceWorker.getRegistration())?.installing")
        assert len(held) == 1
        context.set_offline(True)
        held.pop().abort("internetdisconnected")
        page.wait_for_function("async () => !(await navigator.serviceWorker.getRegistration())")
        assert not page.evaluate("!!navigator.serviceWorker.controller")
        context.unroute(shell)
        # Reconnect without a refresh or an explicit retry. The dead registration
        # must be replaced and the new worker must control the existing document.
        page.evaluate("window.originalDocument = true")
        context.set_offline(False)
        page.wait_for_function("!!navigator.serviceWorker.controller", timeout=30000)
        assert page.evaluate("window.originalDocument")
        assert page.evaluate("""() => new Promise(resolve => {
          const channel = new MessageChannel();
          channel.port1.onmessage = event => resolve(event.data?.ready);
          setTimeout(() => resolve(false), 5000);
          navigator.serviceWorker.controller.postMessage({type:'CHECK_OFFLINE_CACHE'}, [channel.port2]);
        })""")
        context.set_offline(True)
        page.reload()
        expect(page.get_by_role("heading", name="Schede offline non disponibili")).to_be_visible()


def session_revocation(browser, origin, password, login, api_headers, enable_personal_copy):
    with browser.new_context(viewport={"width": 1360, "height": 900}, reduced_motion="reduce") as context:
        context.grant_permissions(["notifications"], origin=origin)
        page = context.new_page()
        page.goto(origin)
        login(page, 3, password)
        workout = page.get_by_role("heading", name="Cronometro di prova", exact=True).first
        edit = page.get_by_role("button", name="Modifica scheda")
        access = origin + "/api/gym?access=1"

        def recheck(status):
            with page.expect_response(access) as response:
                page.evaluate("window.dispatchEvent(new Event('focus'))")
            assert response.value.status == status

        for status in (403, 200, 401):
            expect(workout).to_be_visible()
            if status == 200:
                enable_personal_copy(page)
            workout.click()
            expect(edit).to_be_visible()
            # A temporary outage must never end the session.
            page.route(access, lambda route: route.fulfill(status=503, body="Unavailable"), times=1)
            recheck(503)
            expect(edit).to_be_visible()
            edit.click()
            expect(page.get_by_role("dialog")).to_be_visible()
            if status == 401:
                assert page.evaluate("""async () => {
                  const registration = await navigator.serviceWorker.ready;
                  const options = {tag: 'iron-house-training'};
                  await registration.showNotification('Cronometro di prova', options);
                  return (await registration.getNotifications(options)).length === 1;
                }""")
                revoked = context.request.get(origin + "/api/auth/logout", headers=api_headers(context, origin), max_redirects=0)
                assert revoked.status == 303
            else:
                response = {"memberId": "athlete-1"} if status == 200 else {"error": "Accesso sospeso"}
                page.route(access, lambda route: route.fulfill(status=status, json=response), times=1)
            recheck(status)
            expect(page.get_by_role("heading", name="Sessione scaduta")).to_be_visible()
            expect(workout).to_have_count(0)
            expect(edit).to_have_count(0)
            expect(page.get_by_role("dialog")).to_have_count(0)
            if status == 401:
                page.wait_for_function("""async () => {
                  const registration = await navigator.serviceWorker.ready;
                  return !(await registration.getNotifications({tag: 'iron-house-training'})).length;
                }""")
            if status != 403:
                context.set_offline(True)
                page.reload()
                expect(page.get_by_role("heading", name="Schede offline non disponibili")).to_be_visible()
                expect(page.get_by_text("Atleta cronometro", exact=True)).to_have_count(0)
                context.set_offline(False)
            if status != 401:
                page.goto(origin)


def check_access_recovery(playwright, origin, password, login, api_headers, enable_personal_copy):
    executable = os.environ.get("CHROMIUM_EXECUTABLE") or shutil.which("chromium")
    with playwright.chromium.launch(executable_path=executable) as browser:
        interrupted_install(browser, origin)
        print("OK: primo avvio PWA interrotto e ripristino automatico alla riconnessione", flush=True)
        session_revocation(browser, origin, password, login, api_headers, enable_personal_copy)
        print("OK: revoca, sospensione e cambio account nel dettaglio scheda con e senza copia locale", flush=True)
