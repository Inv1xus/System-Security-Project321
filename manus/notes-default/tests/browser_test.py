#!/usr/bin/env python3
"""Optional UI smoke test. Requires: python3 -m pip install playwright.

Uses a running server and creates one temporary test account. Its notes are deleted
at the end, but the test account remains. Use a separate test DATABASE_PATH.
"""
import argparse
import json
import uuid
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--base-url', default='http://127.0.0.1:3000')
parser.add_argument('--screenshot-dir', type=Path)
parser.add_argument('--chromium', default='/usr/bin/chromium', help='Chromium executable; use "bundled" for Playwright browser')
args = parser.parse_args()
email = f'ui-test-{uuid.uuid4().hex}@example.com'
password = 'Test-Only-Password-917!'

samples = [
    ('Small things, worth noticing', 'The light across the kitchen table.\nA good conversation without looking at the time.\nThat first quiet moment in the morning.\n\nMore of this, please.'),
    ('A little weekend reset', 'Pick up fresh flowers\nFind a new walking route\nMake something slowly\nLeave a little time unplanned'),
    ('Ideas for a slower Sunday', 'A book, a cup of something warm, and absolutely nowhere to be.\n\nSometimes the best plan is a little less planning.'),
    ('Things I want to learn', 'How to keep a plant happy.\nA few words in another language.\nThe art of a really good loaf of bread.\n\nOne small thing at a time.'),
    ('The next chapter', 'Make space for the work that feels meaningful.\n\nStart small. Stay curious. Remember why you started.'),
    ('A note to my future self', 'You don’t need to have it all figured out.\n\nKeep showing up. Be kind to yourself. The little things add up.'),
]

with sync_playwright() as p:
    launch = {'headless': True, 'args': ['--no-sandbox']}
    if args.chromium != 'bundled':
        launch['executable_path'] = args.chromium
    browser = p.chromium.launch(**launch)
    context = browser.new_context(viewport={'width': 1440, 'height': 1000}, base_url=args.base_url)
    page = context.new_page()
    uncaught = []
    page.on('pageerror', lambda error: uncaught.append(str(error)))
    page.goto('/')
    expect(page.locator('#auth-screen')).to_be_visible()
    if args.screenshot_dir:
        args.screenshot_dir.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(args.screenshot_dir / 'sign-in.png'), full_page=True)

    page.locator('#signup-tab').click()
    page.locator('#name').fill('Alex Morgan')
    page.locator('#email').fill(email)
    page.locator('#password').fill(password)
    page.locator('#auth-submit').click()
    expect(page.locator('#workspace')).to_be_visible()
    expect(page.locator('#empty-state')).to_be_visible()
    expect(page.locator('#account-name')).to_have_text('Alex Morgan')
    print('PASS: signup and empty workspace', flush=True)

    for title, content in samples:
        page.locator('#header-new').click()
        page.locator('#note-title').fill(title)
        page.locator('#note-content').fill(content)
        page.locator('#editor-save').click()
        expect(page.locator('#editor-dialog')).not_to_be_visible()
    expect(page.locator('.note-card')).to_have_count(6)
    expect(page.locator('#sidebar-count')).to_have_text('6')
    page.locator('#toast').wait_for(state='hidden', timeout=10000)
    if args.screenshot_dir:
        page.screenshot(path=str(args.screenshot_dir / 'notes-workspace.png'), full_page=True)
    print('PASS: create and render six notes', flush=True)

    page.locator('#search').fill('no matching note xyz')
    expect(page.locator('#no-results')).to_be_visible()
    page.locator('#clear-search').click()
    expect(page.locator('.note-card')).to_have_count(6)
    page.locator('#sort').select_option('title')
    expect(page.locator('.note-card h2').first).to_have_text('A little weekend reset')
    page.locator('#list-view').click()
    expect(page.locator('#notes-grid')).to_have_class('notes-grid list-layout')
    page.locator('#grid-view').click()
    print('PASS: search, sort, and view switch', flush=True)

    page.get_by_role('button', name='Open note: A little weekend reset', exact=True).click()
    page.locator('#note-title').fill('Updated weekend reset')
    page.locator('#note-content').fill('<script>window.xssExecuted=true</script>\nA plain-text note, not executable HTML.')
    page.locator('#editor-save').click()
    expect(page.locator('#editor-dialog')).not_to_be_visible()
    page.get_by_role('button', name='Open note: Updated weekend reset', exact=True).click()
    expect(page.locator('#note-content')).to_have_value('<script>window.xssExecuted=true</script>\nA plain-text note, not executable HTML.')
    page.locator('#note-title').fill('Unsaved draft')
    page.locator('#editor-cancel').click()
    expect(page.locator('#confirm-dialog')).to_be_visible()
    page.locator('#confirm-cancel').click()
    expect(page.locator('#editor-dialog')).to_be_visible()
    page.locator('#editor-cancel').click()
    page.locator('#confirm-action').click()
    expect(page.locator('#editor-dialog')).not_to_be_visible()
    assert page.evaluate('window.xssExecuted === undefined')
    print('PASS: edit, plaintext XSS safety, and unsaved-change confirmation', flush=True)

    page.reload()
    expect(page.locator('#workspace')).to_be_visible()
    expect(page.locator('.note-card')).to_have_count(6)
    page.set_viewport_size({'width': 390, 'height': 844})
    assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), 'Mobile horizontal overflow'
    if args.screenshot_dir:
        page.screenshot(path=str(args.screenshot_dir / 'mobile-workspace.png'), full_page=True)
    page.set_viewport_size({'width': 1440, 'height': 1000})
    print('PASS: session persistence on reload and mobile layout', flush=True)

    page.locator('#logout-button').click()
    expect(page.locator('#auth-screen')).to_be_visible()
    assert context.request.get('/api/notes').status == 401
    page.locator('#email').fill(email)
    page.locator('#password').fill('incorrect password')
    page.locator('#auth-submit').click()
    expect(page.locator('#auth-error')).to_be_visible()
    page.locator('#password').fill(password)
    page.locator('#auth-submit').click()
    expect(page.locator('#workspace')).to_be_visible()
    expect(page.locator('.note-card')).to_have_count(6)
    print('PASS: logout, rejected login, and successful login', flush=True)

    page.get_by_role('button', name='Delete note: Updated weekend reset', exact=True).click()
    page.locator('#confirm-cancel').click()
    expect(page.locator('.note-card')).to_have_count(6)
    page.get_by_role('button', name='Delete note: Updated weekend reset', exact=True).click()
    page.locator('#confirm-action').click()
    expect(page.locator('.note-card')).to_have_count(5)
    session = context.request.get('/api/auth/session').json()
    notes = context.request.get('/api/notes').json()['notes']
    for note in notes:
        response = context.request.delete(f'/api/notes/{note["id"]}', headers={'X-CSRF-Token': session['csrfToken']})
        assert response.status == 204, response.text()
    page.reload()
    expect(page.locator('#empty-state')).to_be_visible()
    print('PASS: delete confirmation and clean-up', flush=True)
    assert not uncaught, f'Uncaught browser errors: {uncaught}'
    browser.close()
    print(json.dumps({'result': 'passed', 'checks': 7, 'uncaught_browser_errors': uncaught}, indent=2))
