#!/usr/bin/env python3
"""Browser proof of the AI step in the first-start wizard (slice T2).

The wizard only reaches the AI step after the installation is claimed with the
one-time credential, so the run needs a reachable setup service:

    ASSET_URL=http://127.0.0.1:5173 \
    SETUP_CLAIM_CREDENTIAL=<one-time credential> \
    python3 tests/setup-ai.browser.py

The defer path ("Continue without AI") runs, checks that the wizard resumes at
storage with the AI step skipped, and reloads to prove the state is the
server's. The verified-provider path and its provider/model receipt are covered
end to end by scratch/e2e-fixture/walk-full.browser.py against the fake provider.
"""

import os
import sys

try:
    from playwright.sync_api import sync_playwright, TimeoutError as PlaywrightTimeout
except ImportError:  # pragma: no cover - environment guard
    print('SKIP: playwright is not installed for this interpreter', file=sys.stderr)
    raise SystemExit(77)

BASE = os.environ.get('ASSET_URL', 'http://127.0.0.1:5173').rstrip('/')
CREDENTIAL = os.environ.get('SETUP_CLAIM_CREDENTIAL', '')
AI_FIXTURE_URL = os.environ.get('AI_FIXTURE_URL', '').strip()
AI_FIXTURE_MODEL = os.environ.get('AI_FIXTURE_MODEL', 'fixture-model').strip()
AI_FIXTURE_KEY = os.environ.get('AI_FIXTURE_KEY', 'fixture-key').strip()
SESSION_PATH = '/api/setup/v1/session'


def fail(message):
    print('FAIL ' + message, file=sys.stderr)
    raise SystemExit(1)


def wait(page, selector, timeout=15000):
    try:
        page.wait_for_selector(selector, timeout=timeout)
    except PlaywrightTimeout:
        fail('timed out waiting for ' + selector)


def text_of(page, selector):
    node = page.query_selector(selector)
    return node.inner_text().strip() if node else ''


def step_state(page, name):
    node = page.query_selector('[data-setup-progress="%s"]' % name)
    return node.get_attribute('data-setup-step') if node else None


def main():
    if not CREDENTIAL:
        print('SETUP_CLAIM_CREDENTIAL is empty; refusing to guess a credential', file=sys.stderr)
        raise SystemExit(2)

    errors = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        context = browser.new_context(viewport={'width': 1440, 'height': 1000}, locale='es-ES')
        context.add_init_script("localStorage.setItem('itsm.locale', 'es')")
        page = context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))

        page.goto(BASE, wait_until='networkidle')
        wait(page, '[data-setup-wizard="claim"]')
        # The AI form cannot exist before the installation is claimed.
        if page.query_selector('[data-setup-ai]') is not None:
            fail('the AI step is visible before the installation is claimed')

        page.fill('#setup-credential', CREDENTIAL)
        page.click('#setup-claim-submit')
        wait(page, '[data-setup-wizard="claimed"]')
        wait(page, '[data-setup-ai="form"]')

        if text_of(page, '#setup-ai-title') != 'Proveedor de IA':
            fail('the AI step lost its heading: ' + repr(text_of(page, '#setup-ai-title')))
        if page.get_attribute('#setup-ai-api-key', 'type') != 'password':
            fail('the API key field is not masked')
        if page.get_attribute('#setup-ai-api-key', 'autocomplete') != 'new-password':
            fail('the API key field invites the browser to remember the secret')
        if page.query_selector('[data-setup-ai="deferred"]') is not None:
            fail('a fresh claim already shows the AI pending notice')
        if page.query_selector('[data-setup-assistant]') is not None:
            fail('the assistant panel is visible before a provider is configured')

        # A wrong provider must surface one sanitized diagnosis, focused, and
        # never the service's or the provider's own error text.
        # A model name is never typed by hand: the select stays empty and
        # verification stays unavailable until a model is chosen.
        if page.get_attribute('#setup-ai-model', 'disabled') is None:
            fail('the model select is usable before any model was found')
        if page.get_attribute('#setup-ai-verify', 'disabled') is None:
            fail('verification is offered before a model is chosen')
        page.fill('#setup-ai-base-url', 'https://127.0.0.1:9/v1')
        page.fill('#setup-ai-api-key', 'not-a-real-key')
        page.click('#setup-ai-discover')
        wait(page, '#setup-ai-error')
        summary = text_of(page, '#setup-ai-error')
        if 'Traceback' in summary or 'not-a-real-key' in summary:
            fail('the error summary echoed raw provider or service text: ' + repr(summary))
        if '127.0.0.1' in summary:
            fail('the error summary echoed the connection address: ' + repr(summary))
        if not summary:
            fail('the error summary is empty')
        if page.query_selector('#setup-ai-model:not([disabled])') is not None:
            fail('an unreachable provider left a usable model list')

        # One sentence per failure, with what to do next and nothing else.
        page.click('#setup-ai-verify')
        wait(page, '#setup-ai-error')
        summary = text_of(page, '#setup-ai-error')
        if not summary:
            fail('the error summary is empty')
        if page.evaluate('document.activeElement !== null && document.activeElement.id') != 'setup-ai-error':
            fail('focus did not move to the error summary')
        if page.input_value('#setup-ai-api-key') != '':
            fail('the rejected API key is still in the form')

        # Defer: the honest "continue" path when no provider is verified. The
        # wizard moves on to storage; the AI step stays skipped, not pending.
        page.click('#setup-ai-defer')
        wait(page, '[data-setup-panel="storage"]', timeout=30000)
        if step_state(page, 'ai') != 'skipped':
            fail('the deferred AI step is not marked skipped: ' + repr(step_state(page, 'ai')))
        if page.query_selector('[data-setup-assistant]') is not None:
            fail('the wizard kept an assistant panel after deferring')

        # A wide page must not scroll sideways at phone width.
        page.set_viewport_size({'width': 390, 'height': 844})
        page.wait_for_timeout(150)
        overflow = page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
        if overflow > 1:
            fail('the storage step overflows a 390px viewport by %spx' % overflow)

        # The deferred state is the server's, not a local flag: a reload
        # resumes at storage with the AI step still skipped.
        page.reload(wait_until='networkidle')
        wait(page, '[data-setup-panel="storage"]')
        if step_state(page, 'ai') != 'skipped':
            fail('the deferred state did not survive a reload')

        if errors:
            fail('the page raised ' + '; '.join(errors))
        browser.close()

    print('PASS setup AI step: form, diagnosis, defer and reload checked')


if __name__ == '__main__':
    main()
