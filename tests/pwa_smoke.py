"""Short cross-browser PWA regression with a local Worker and synthetic D1."""

from playwright.sync_api import expect

from workout_schedule_browser import MONDAY_IN_ROME, schedule_smoke_workout


def check_pwa_smoke(playwright, engines, origin, directory, password, start_server, stop_server,
                    login, enable_personal_copy, server_data):
    for engine_name in engines:
        engine = getattr(playwright, engine_name)
        print(f"Collaudo PWA su {engine_name}")
        with engine.launch_persistent_context(directory / f"smoke-{engine_name}",
                                              viewport={"width": 390, "height": 844},
                                              reduced_motion="reduce",
                                              ignore_https_errors=True) as context:
            page = context.pages[0] if context.pages else context.new_page()
            script_violations = []
            page.on("console", lambda message: script_violations.append(message.text[:200])
                    if "script-src" in message.text and "eval" in message.text.lower() else None)
            page.clock.set_fixed_time(MONDAY_IN_ROME)
            page.goto(origin)
            help_button = page.get_by_role("button", name="Prima volta o password dimenticata?")
            help_button.click()
            expect(help_button).to_have_attribute("aria-expanded", "true", timeout=15000)
            # Keep the first document open until the service worker claims it.
            # Signing in immediately navigates away while installation is in flight.
            assert page.evaluate("""() => new Promise(resolve => {
                const workers = navigator.serviceWorker;
                if (workers.controller) return resolve(true);
                const timeout = setTimeout(() => resolve(false), 20000);
                workers.addEventListener('controllerchange', () => {
                    clearTimeout(timeout);
                    resolve(Boolean(workers.controller));
                }, {once: true});
            })"""), f"Service worker non attivato su {engine_name}"
            login(page, 3, password)
            expect(page.get_by_role("heading", name="Il tuo allenamento", exact=True)).to_be_visible()
            today = schedule_smoke_workout(page)
            assert not script_violations, script_violations
            enable_personal_copy(page)
            expect(page.get_by_text("App pronta offline", exact=True)).to_be_visible(timeout=20000)

            stop_server()
            try:
                # WebKit's network emulation on a page does not cut transport
                # for service-worker fetches. Stop our local origin itself.
                page.goto(origin)
                expect(page.get_by_role("button", name="Torna all’app online")).to_be_visible()
                today.get_by_role("button", name="Apri scheda Cronometro di prova", exact=True).click()
                expect(page.get_by_role("button", name="Avvia scheda", exact=True)).to_be_visible()
                page.get_by_role("button", name="Registra allenamento", exact=True).first.click()
                dialog = page.get_by_role("dialog")
                dialog.get_by_label("Carico (kg)").fill("42.5")
                note = f"Sincronizzazione da {engine_name}"
                dialog.get_by_label("Note").fill(note)
                dialog.get_by_role("button", name="Registra prestazione").click()
                expect(page.get_by_text("1 modifica in attesa di sincronizzazione", exact=False)).to_be_visible()
            finally:
                start_server()

            page.get_by_role("button", name="Torna all’app online").click()
            expect(page.get_by_role("button", name="Torna all’app online")).to_have_count(0)
            expect(page.get_by_text("Sincronizzato", exact=True)).to_be_visible(timeout=20000)
            entries = [entry for entry in server_data(context, origin)["entries"] if entry["note"] == note]
            assert len(entries) == 1 and entries[0]["weight"] == 42.5
            print(f"OK ({engine_name}): scheda di oggi, apertura offline e sincronizzazione unica")
