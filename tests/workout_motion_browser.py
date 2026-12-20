"""Touch targets, gesture feedback and per-step prescriptions on a local workout."""

from playwright.sync_api import expect


def check_workout_motion(page, origin, api_headers, swipe_touch):
    context = page.context
    result = context.request.post(origin + "/api/gym", headers=api_headers(context, origin), data={
        "action": "workout", "memberId": "athlete-3", "official": False,
        "title": "Allenamento progressivo", "advancedFormat": 1,
        "items": [
            {"exerciseId": "bench", "sets": 3, "reps": "8", "weight": 20,
             "advanced": {"version": 1, "series": [
                 {"series": 1, "reps": "10", "load": {"kg": 40}},
                 {"series": 2, "reps": "6", "load": {"percent": 10},
                  "drops": [{"reps": "12", "load": {"percent": -25}}]},
             ]}},
            {"exerciseId": "bike", "sets": 1, "reps": "20 min", "weight": None},
        ],
    })
    assert result.status == 201, result.text()

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def viewport(width, height):
        page.set_viewport_size({"width": width, "height": height})
        page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")

    def tap(name):
        control = button(name)
        expect(control).to_be_enabled()
        rect = control.bounding_box()
        assert min(rect["width"], rect["height"]) >= 44, (name, rect)
        page.touchscreen.tap(rect["x"] + rect["width"] / 2, rect["y"] + rect["height"] / 2)

    viewport(1280, 900)
    page.goto(origin)
    button("Impostazioni").click()
    page.get_by_role("checkbox", name="Timer di recupero automatico").check()
    page.get_by_label("Tra le serie (sec)").fill("300")
    button("Le mie schede").click()
    page.locator("#workout-card-" + result.json()["id"]).click()
    button("Avvia scheda").click()
    expect(page.locator(".training-target")).to_have_text("40 kg × 10 rip.")
    viewport(375, 812)
    button("Inizia").click()
    timer = page.get_by_role("timer", name="Tempo trascorso")
    expect(timer).to_be_visible(timeout=12000)
    page.evaluate("""() => {
        const original = Element.prototype.animate;
        window.workoutAnimations = [];
        Element.prototype.animate = function(frames, options) {
            if (this.closest('.training-body')) {
                window.workoutAnimations.push([this.className, frames[0].transform, options.duration]);
            }
            return original.apply(this, arguments);
        };
    }""")

    def swipe(dx, dy):
        rect = timer.bounding_box()
        x, y = rect["x"] + rect["width"] / 2, rect["y"] + rect["height"] / 2
        # Send motion across several rendered frames, as on a touchscreen.
        swipe_touch(page, (x, y), (x + dx, y + dy), frame_ms=30)

    dialog = page.get_by_role("dialog", name="Registra questa serie")
    weight = dialog.get_by_label("Peso (kg)")
    reps = dialog.get_by_label("Ripetizioni", exact=True)
    target = page.locator(".training-exercise .training-target")
    swipe(0, -80)
    expect(target).to_have_text("6 rip.")
    button("Registra questa serie").click()
    expect(weight).to_have_value("")
    expect(reps).to_have_value("6")
    button("Chiudi").click()
    expect(dialog).to_be_hidden()
    button("Serie precedente").click()
    expect(target).to_have_text("40 kg × 10 rip.")
    assert page.evaluate("window.workoutAnimations") == []  # reduced motion
    page.emulate_media(reduced_motion="no-preference")
    play_y = page.locator(".training-play").bounding_box()["y"]
    clock_y = timer.bounding_box()["y"]
    swipe(-90, 0)
    expect(page.locator(".training-exercise h1")).to_have_text("Spinning di prova")
    assert page.locator(".training-play").bounding_box()["y"] == play_y
    assert abs(timer.bounding_box()["y"] - clock_y) < 1
    swipe(90, 0)
    expect(target).to_have_text("20 kg × 8 rip.")
    button("Serie precedente").click()
    expect(page.get_by_text("Drop set · Passaggio 2", exact=True)).to_be_visible()
    button("Serie precedente").click()
    button("Serie precedente").click()
    expect(target).to_have_text("40 kg × 10 rip.")
    history = page.evaluate("window.workoutAnimations")
    assert ["training-exercise", "translateX(36px)", 240] in history
    assert ["training-exercise", "translateX(-36px)", 240] in history
    assert ["training-series", "translateY(-14px)", 160] in history
    assert ["training-series", "translateY(-14px)", 180] in history
    button("Registra questa serie").click()
    expect(weight).to_have_value("40")
    expect(reps).to_have_value("10")
    weight.fill("50")
    button("Salva serie").click()
    expect(dialog).to_be_hidden()
    expect(button("Pausa recupero")).to_be_enabled()
    expect(page.locator(".training-markers [data-done=true]")).to_have_count(1)
    swipe(0, -80)
    expect(target).to_have_text("55 kg × 6 rip.")
    # Chromium suppresses a new tap immediately after a fast CDP swipe. Use the same
    # exercise but a separate touch sequence, after the 300 ms gesture window.
    page.wait_for_timeout(350)
    for width, height in ((375, 812), (360, 706), (360, 760), (320, 760), (320, 568), (568, 320)):
        viewport(width, height)
        # Check the first rendered frame without Playwright auto-scrolling the buttons.
        expect(target).to_be_in_viewport(ratio=0.95)
        assert page.locator(".training-screen").evaluate("el => el.scrollWidth <= el.clientWidth")
        for selector in (".training-recovery button", ".training-buttons button"):
            assert page.locator(selector).evaluate_all("""buttons => buttons.every(button => {
                const r = button.getBoundingClientRect();
                const target = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                return Math.min(r.width, r.height) >= 44 && button.contains(target);
            })"""), (width, height, selector)
        tap("Registra questa serie")
        expect(dialog).to_contain_text("Serie 2")
        expect(weight).to_have_value("55")
        expect(reps).to_have_value("6")
        button("Chiudi").click()
        expect(dialog).to_be_hidden()
    viewport(320, 568)
    tap("Pausa recupero")
    expect(button("Riprendi recupero")).to_be_enabled()
    tap("Salta recupero")
    expect(button("Salta recupero")).to_be_hidden()
    viewport(375, 812)
    tap("Registra questa serie")
    weight.fill("60")
    button("Salva serie").click()
    expect(dialog).to_be_hidden()
    button("Serie successiva").click()
    expect(target).to_have_text("45 kg × 12 rip.")
    tap("Registra questa serie")
    expect(weight).to_have_value("45")
    expect(reps).to_have_value("12")
    button("Chiudi").click()
    expect(dialog).to_be_hidden()
    button("Stop").click()
    button("Termina").click()
    expect(page.get_by_role("heading", name="Allenamento concluso", level=1)).to_be_visible()
    expect(page.locator(".training-summary h3")).to_have_count(0)
