"""The packaged add-on in a real Firefox, against the servers of servers.py."""
import functools, http.cookiejar, http.server, json, os, pathlib, sys, threading, time, traceback
import urllib.parse, urllib.request
from selenium import webdriver
from selenium.common.exceptions import NoSuchWindowException
from selenium.webdriver import ActionChains, Keys
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import Select

ROOT = pathlib.Path(os.environ.get('E2E_DIR', '/tmp/e2e'))
SERVER = 'http://127.0.0.1:8080'
ADDON = 'qbittorrent-easy-client@lordvandal.github.io'
UUID = '11111111-2222-4333-8444-555555555555'
PAGE = f'moz-extension://{UUID}'
HASHES = json.loads((ROOT / 'hashes.json').read_text())
SHOTS = ROOT / 'shots'
SHOTS.mkdir(exist_ok=True)

# --- the server, seen without the add-on
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))


def api(path, **form):
    data = urllib.parse.urlencode(form).encode() if form else None
    text = opener.open(f'{SERVER}/api/v2/{path}', data).read().decode()
    try:
        return json.loads(text)
    except ValueError:
        return text


def torrent(name):
    return next((t for t in api('torrents/info') if t['hash'] == HASHES[name]), None)


def until(what, check, seconds=30):
    end = time.time() + seconds
    error = None
    while time.time() < end:
        try:
            value = check()
            if value:
                return value
        except Exception as err:
            error = err
        time.sleep(0.3)
    raise AssertionError(f'timed out: {what} ({error})')


# --- the browser
options = webdriver.FirefoxOptions()
options.add_argument('-headless')
options.add_argument('--width=1280')
options.add_argument('--height=900')
options.set_preference('extensions.webextensions.uuids', json.dumps({ADDON: UUID}))
options.set_preference('intl.locale.requested', 'en-US')
# Lets the test read and set Firefox's own choice of application for magnets
service = webdriver.FirefoxService(service_args=['--allow-system-access'])
driver = webdriver.Firefox(options=options, service=service)
print('Firefox', driver.capabilities['browserVersion'])

find = lambda css: driver.find_element(By.CSS_SELECTOR, css)
shown = lambda css: until(css, lambda: find(css).is_displayed() and find(css))


def text(words, tag='*'):
    path = f'//{tag}[contains(normalize-space(.), "{words}")][not(.//{tag}[contains(normalize-space(.), "{words}")])]'
    return until(words, lambda: next(e for e in driver.find_elements(By.XPATH, path) if e.is_displayed()))


def on_addon():
    # A page moving to the add-on's process changes its handle: skip the stale one
    for handle in driver.window_handles:
        try:
            driver.switch_to.window(handle)
            if driver.current_url.startswith(PAGE):
                return True
        except NoSuchWindowException:
            pass
    return False


def answer_firefox(remember):
    """Firefox asks, as it does the first time: pick the add-on, then Open Link"""
    def once():
        with driver.context('chrome'):
            return driver.execute_script('''
              for (const frame of document.querySelectorAll(".dialogFrame")) {
                const doc = frame.contentDocument, dialog = doc && doc.querySelector("dialog");
                if (!dialog || !doc.documentURI.includes("/protocolhandler/") && !/appChooser|permissionDialog/.test(doc.documentURI)) continue;
                const said = doc.documentURI.split("/").pop() + ": " + (doc.body || doc.documentElement).textContent.replace(/\\s+/g, " ").trim();
                const item = [...doc.querySelectorAll("richlistitem")].find(i => (i.outerHTML + i.textContent).includes("qBittorrent"));
                if (item) item.click();
                const box = doc.getElementById("remember");
                if (box && box.checked !== arguments[0]) box.click();
                const accept = dialog.getButton("accept");
                if (accept.disabled) return null;
                accept.click();
                return said + " | items: " + [...doc.querySelectorAll("richlistitem")].map(i => i.textContent.trim() || i.getAttribute("name")).join(", ") + " | " + accept.label;
              }
              return null;''', remember)
    end = time.time() + 15
    while time.time() < end and not on_addon():
        said = once()
        if said:
            print('  Firefox asked:', said)
            time.sleep(1)
        time.sleep(0.5)


def tabs():
    with driver.context('chrome'):
        return driver.execute_script('''return [...Services.wm.getEnumerator("navigator:browser")].flatMap(w =>
          [...w.gBrowser.tabs].map(t => t.linkedBrowser.currentURI.spec + " " + t.linkedBrowser.remoteType)
            .concat([...w.document.querySelectorAll("dialog, .dialogFrame, notification, panel[panelopen]")].map(d => d.id + d.className)))''')


def first_run():
    driver.get(f'{PAGE}/index.html#popup')
    shown('#setup-address').send_keys(SERVER, Keys.ENTER)
    shown('#setup-login').send_keys('admin')
    find('#setup-password').send_keys('wrong', Keys.ENTER)
    text('Wrong username or password')
    find('#setup-password').send_keys(Keys.CONTROL, 'a')
    find('#setup-password').send_keys('e2e-password', Keys.ENTER)
    text('You are connected')
    find('button[type=submit]').click()


def magnet_registered():
    with driver.context('chrome'):
        handlers = driver.execute_script('''
          const info = Cc["@mozilla.org/uriloader/external-protocol-service;1"]
            .getService(Ci.nsIExternalProtocolService).getProtocolHandlerInfo("magnet");
          const list = info.possibleApplicationHandlers, found = [];
          for (let i = 0; i < list.length; i++) {
            const app = list.queryElementAt(i, Ci.nsIHandlerApp);
            found.push(app.name);
          }
          return found;''')
    print('  magnet handlers:', handlers)
    assert any('qBittorrent' in name for name in handlers)


def click_magnet(name):
    driver.get('http://127.0.0.1:9000/links.html')
    driver.find_element(By.ID, name).click()


def magnet_to_window():
    click_magnet('first')
    answer_firefox(remember=True)
    print('  tabs:', tabs())
    until('the add window', on_addon)
    value = until('the link in it', lambda: find('input[name=url]').get_attribute('value'))
    assert value.startswith('magnet:?xt=urn:btih:' + HASHES['first']), value
    text('Choose files', 'button').click()
    rows = until('the file list', lambda: driver.find_elements(By.CSS_SELECTOR, '.file-picker li'), 90)
    names = [row.text.split('\n')[0] for row in rows]
    print('  files:', names)
    assert len(rows) == 3
    index = next(i for i, name in enumerate(names) if 'readme' in name)
    rows[index].find_element(By.CSS_SELECTOR, 'input').click()
    driver.save_screenshot(str(SHOTS / 'add.png'))
    field = find('input[name=uploadLimit]')
    driver.execute_script('arguments[0].scrollIntoView()', field)
    field.send_keys('77')
    find('.dialog-foot button[type=submit]').click()
    entry = until('the torrent on the server', lambda: torrent('first'))
    done = until('its files', lambda: api('torrents/files?hash=' + entry['hash']))
    priorities = {f['name']: f['priority'] for f in done}
    print('  priorities:', priorities)
    assert priorities['first/readme.txt'] == 0 and priorities['first/film.bin'] > 0
    assert torrent('first')['up_limit'] == 77 * 1024
    until('the download', lambda: torrent('first')['progress'] == 1, 90)


def list_shows_it():
    driver.get(f'{PAGE}/index.html')
    text('first')
    until('its state', lambda: 'Seeding' in find('body').text or 'Finished' in find('body').text)
    driver.save_screenshot(str(SHOTS / 'list.png'))


def share_limit():
    ActionChains(driver).context_click(text('first')).perform()
    text('Properties').click()
    text('Limits').click()
    select = shown('select[aria-label="When ratio reaches"]')
    Select(select).select_by_value('1')
    field = find('input[aria-label="When ratio reaches"]')
    field.send_keys(Keys.CONTROL, 'a')
    field.send_keys('3.5')
    driver.save_screenshot(str(SHOTS / 'limits.png'))
    find('.dialog-foot .primary, .dialog button.primary').click()
    until('the ratio limit', lambda: torrent('first')['ratio_limit'] == 3.5)


def settings_save():
    text('Save', 'button').click()


def global_share_limit():
    before = api('app/preferences')
    print('  before:', before['max_ratio_enabled'], before['max_ratio'])
    driver.get(f'{PAGE}/options.html#/seeding')
    label = text('When ratio reaches')
    label.find_element(By.XPATH, './following::input[@type="checkbox"][1]').click()
    settings_save()
    after = until('the global limit', lambda: api('app/preferences')['max_ratio_enabled'] and api('app/preferences'))
    print('  after:', after['max_ratio_enabled'], after['max_ratio'])
    assert after['max_ratio'] > 0


def magnet_at_once():
    driver.get(f'{PAGE}/options.html#/ctx')
    driver.refresh()
    text('Add at once', 'label').click()
    settings_save()
    time.sleep(1)
    click_magnet('second')
    time.sleep(3)
    print('  tabs:', tabs())
    until('the torrent on the server', lambda: torrent('second'))
    until('back on the page', lambda: any(
        driver.switch_to.window(h) or driver.current_url.startswith('http://127.0.0.1:9000') for h in driver.window_handles))
    until('the download', lambda: torrent('second')['progress'] == 1, 90)


def languages():
    for code, word in (('hu', 'Keresés'), ('ar', 'البحث'), ('ltg', 'All')):
        driver.get(f'{PAGE}/options.html')
        until('the language list', lambda: driver.find_elements(By.CSS_SELECTOR, 'option[value=hu]'))
        driver.execute_script('''const s = [...document.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === 'hu'));
          s.value = arguments[0]; s.dispatchEvent(new Event('change', {bubbles: true}))''', code)
        time.sleep(1)
        driver.get(f'{PAGE}/index.html')
        text('first')
        driver.save_screenshot(str(SHOTS / f'{code}.png'))
        if code != 'ltg':
            assert find('html').get_attribute('dir') == ('rtl' if code == 'ar' else 'ltr') or code == 'hu'
            assert word in driver.page_source, code


STEPS = [first_run, magnet_registered, magnet_to_window, list_shows_it, share_limit, global_share_limit,
         magnet_at_once, languages]

(ROOT / 'www').mkdir(exist_ok=True)
(ROOT / 'www/links.html').write_text('<title>links</title>' + ''.join(
    f'<p><a id="{n}" href="magnet:?xt=urn:btih:{HASHES[n]}&dn={n}&tr={urllib.parse.quote("http://tracker:6969/announce", safe="")}">{n}</a></p>'
    for n in ('first', 'second')))
web = http.server.ThreadingHTTPServer(('127.0.0.1', 9000), functools.partial(
    http.server.SimpleHTTPRequestHandler, directory=str(ROOT / 'www')))
threading.Thread(target=web.serve_forever, daemon=True).start()

print('login', api('auth/login', username='admin', password='e2e-password'))
driver.install_addon(sys.argv[1], temporary=True)
time.sleep(2)
failed = []
for step in STEPS:
    print('*', step.__name__, flush=True)
    try:
        step()
        print('  ok', flush=True)
    except Exception:
        failed.append(step.__name__)
        traceback.print_exc(file=sys.stdout)
        print('  server:', [(t['name'], t['state'], t['progress'], t['num_seeds'], t['save_path']) for t in api('torrents/info')])
        driver.save_screenshot(str(SHOTS / f'FAILED-{step.__name__}.png'))
        print('  at', driver.current_url, '\n  page:', driver.execute_script('return document.body.innerText')[:1500], flush=True)
driver.quit()
print('FAILED: ' + ', '.join(failed) if failed else 'all passed')
sys.exit(bool(failed))
