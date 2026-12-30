"""The packaged add-on in a real Firefox, against the servers of servers.py."""
import functools, http.cookiejar, http.server, json, os, pathlib, subprocess, sys, threading, time, traceback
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
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))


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
(ROOT / 'saved').mkdir(exist_ok=True)
for key, value in (('folderList', 2), ('dir', str(ROOT / 'saved')), ('useDownloadDir', True)):
    options.set_preference(f'browser.download.{key}', value)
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


def add_file(name, **fields):
    """A torrent put on the server without the add-on"""
    subprocess.run(['curl', '-fsS', '-b', f'{cookie.name}={cookie.value}', '-F', f'torrents=@{ROOT}/{name}.torrent',
                    *[part for key, value in fields.items() for part in ('-F', f'{key}={value}')],
                    f'{SERVER}/api/v2/torrents/add'], check=True)
    print()
    return until(f'{name} on the server', lambda: torrent(name))


def menu_on(name):
    ActionChains(driver).context_click(text(name)).perform()


def add_rule():
    driver.get(f'{PAGE}/options.html#/ctx')
    driver.refresh()
    panel = text('Rules by site or tracker', 'h2').find_element(By.XPATH, './ancestor::section')
    fields = panel.find_elements(By.CSS_SELECTOR, '.add-form input')
    for field, value in zip(fields, ('http://tracker:6969/announce', 'films', 'from-rule')):
        field.send_keys(value)
    panel.find_element(By.CSS_SELECTOR, '.add-form button[type=submit]').click()
    settings_save()
    driver.save_screenshot(str(SHOTS / 'rules.png'))
    time.sleep(1)
    # The add window starts with it
    driver.get(f'{PAGE}/index.html')
    text('first')
    find('.btn.add_magnet').click()
    shown('input[name=url]').send_keys(f"magnet:?xt=urn:btih:{HASHES['second']}&tr=http://tracker:6969/announce")
    text('Filled in by your rule for tracker')
    assert find('select[name=category]').get_attribute('value') == 'films'
    assert find('input[name=labels]').get_attribute('value') == 'from-rule'
    driver.save_screenshot(str(SHOTS / 'add-rule.png'))


def rule_was_followed():
    entry = torrent('second')
    assert (entry['category'], entry['tags']) == ('films', 'from-rule'), entry


def filters():
    add_file('gone', savepath='/data', skip_checking='true', seedMode='true')
    driver.get(f'{PAGE}/index.html')
    text('gone')
    find('.rc-select').click()
    options = until('the filters', lambda: driver.find_elements(By.CSS_SELECTOR, '.rc-select-item-option'))
    print('  filters:', [o.text.replace('\n', ' ') for o in options])
    driver.save_screenshot(str(SHOTS / 'filters.png'))
    option = lambda name: next(o for o in driver.find_elements(By.CSS_SELECTOR, '.rc-select-item-option') if o.text.split('\n')[0] == name)
    until('the tracker disowning it', lambda: option('Not on its tracker').text.endswith('1'), 60)
    option('Not on its tracker').click()
    names = lambda: [n for n in ('first', 'second', 'gone') if driver.find_elements(By.XPATH, f'//*[@id="root"]//*[text()="{n}"]')]
    until('only that one', lambda: names() == ['gone'])
    option('All').click()
    option('tracker').click()
    until('all of the tracker', lambda: names() == ['first', 'second', 'gone'])
    option('All').click()


def shared_files():
    add_file('second-twin', savepath='/downloads', skip_checking='true', seedMode='true')
    driver.get(f'{PAGE}/index.html')
    until('both', lambda: len(driver.find_elements(By.XPATH, '//*[@id="root"]//*[text()="second"]')) == 2)
    # Which of the two is on top does not matter: each is the other's twin
    ActionChains(driver).context_click(driver.find_elements(By.XPATH, '//*[@id="root"]//*[text()="second"]')[0]).perform()
    text('Remove And').click()
    text('Delete .torrent + Data').click()
    text('Other torrents use the same files')
    driver.save_screenshot(str(SHOTS / 'shared.png'))
    text('Keep the files', 'button').click()
    left = until('one of them left', lambda: [n for n in ('second', 'second-twin') if torrent(n)] and
                 sum(bool(torrent(n)) for n in ('second', 'second-twin')) == 1 and True)
    assert left and (ROOT / 'downloads-a/second/film.bin').stat().st_size == 3_000_000


def page_torrents():
    driver.get('http://127.0.0.1:9000/links.html')
    page = driver.current_window_handle
    driver.switch_to.new_window('tab')
    driver.get(f'{PAGE}/index.html')
    text('first')
    with driver.context('chrome'):
        tab = driver.execute_script('''const {tabManager} = WebExtensionPolicy.getByID(arguments[0]).extension;
          const tabs = [...Services.wm.getEnumerator("navigator:browser")].flatMap(w => [...w.gBrowser.tabs]);
          return tabManager.getWrapper(tabs.find(t => /links/.test(t.linkedBrowser.currentURI.spec))).id''', ADDON)
    driver.get(f'{PAGE}/index.html?page={tab}')
    text('Torrents on this page', 'h2')
    rows = until('the links', lambda: driver.find_elements(By.CSS_SELECTOR, '.page-links li'))
    print('  links:', [r.text for r in rows])
    assert [r.text for r in rows] == ['first', 'second', 'Third one']
    find('.page-links').find_element(By.XPATH, './/li[contains(., "Third one")]//input').click()
    driver.save_screenshot(str(SHOTS / 'page.png'))
    find('.dialog-foot button[type=submit]').click()
    text('Added: 1, failed: 0')
    until('it on the server', lambda: torrent('live-two'))
    driver.close()
    driver.switch_to.window(page)


def search():
    driver.get(f'{PAGE}/index.html?search=words')
    text("There aren't any search plugins installed.")
    find('.search-plugins form input').send_keys('http://tracker:6969/files/e2efake.py')
    text('Install', 'button').click()
    driver.save_screenshot(str(SHOTS / 'plugins.png'))
    until('the plugin', lambda: any(o.text == 'E2E engine' for o in driver.find_elements(By.CSS_SELECTOR, '.search-bar option')), 40)
    find('.search-bar button[type=submit]').click()
    rows = until('the results', lambda: driver.find_elements(By.CSS_SELECTOR, '.search-results tbody tr'), 60)
    print('  results:', [r.text for r in rows])
    text('Results: 2')
    assert rows[0].text.startswith('live-two words'), 'most seeds first'
    driver.save_screenshot(str(SHOTS / 'search.png'))
    rows[1].find_element(By.CSS_SELECTOR, 'button').click()
    value = until('its link', lambda: find('input[name=url]').get_attribute('value'))
    assert value.endswith('live-one.torrent')
    find('.dialog-foot button[type=submit]').click()
    entry = until('the torrent on the server', lambda: torrent('live-one'))
    print('  category:', repr(entry['category']))


def rss():
    driver.get(f'{PAGE}/index.html')
    shown('.btn.rss').click()
    text('Enable fetching RSS feeds').click()
    until('the reader on', lambda: api('app/preferences')['rss_processing_enabled'])
    shown('.rss-dialog input[type=url]').send_keys('http://tracker:6969/files/feed.xml', Keys.ENTER)
    text('From.The.Feed.S01E02.1080p-GRP')
    text('E2E feed')
    driver.save_screenshot(str(SHOTS / 'rss.png'))
    text('Create rule', 'button').click()
    form = shown('.rss-rule')
    assert form.find_element(By.CSS_SELECTOR, 'input').get_attribute('value') == 'From The Feed'
    Select(form.find_element(By.CSS_SELECTOR, 'select')).select_by_value('films')
    driver.save_screenshot(str(SHOTS / 'rss-rule.png'))
    text('Enable auto downloading of RSS torrents').click()
    until('the downloader on', lambda: api('app/preferences')['rss_auto_downloading_enabled'])
    form.find_element(By.CSS_SELECTOR, 'button[type=submit]').click()
    rules = until('the rule', lambda: api('rss/rules'))
    print('  rules:', rules)
    entry = until('what it matched', lambda: torrent('from-feed'), 60)
    assert entry['category'] == 'films'


def save_file_and_comment():
    driver.get(f'{PAGE}/index.html')
    menu_on('first')
    text('Extra').click()
    text('Save as .torrent file').click()
    saved = until('the file', lambda: list((ROOT / 'saved').glob('*.torrent')))
    print('  saved:', saved[0].name)
    assert b'4:name5:first' in saved[0].read_bytes()
    menu_on('first')
    text('Extra').click()
    text('Comment').click()
    until('it can be edited', lambda: find('textarea.dialog-text').is_enabled())
    find('textarea.dialog-text').send_keys('seen by e2e')
    text('Save', 'button').click()
    until('the comment', lambda: api('torrents/properties?hash=' + HASHES['first'])['comment'] == 'seen by e2e')


def peers():
    driver.get(f'{PAGE}/index.html')
    menu_on('first')
    text('Properties').click()
    text('Peers', 'button').click()
    text('Add peers', 'button').click()
    find('.peer-add textarea').send_keys('192.0.2.77:6881')
    find('.peer-add button').click()
    text('Peers added: 1')
    driver.save_screenshot(str(SHOTS / 'peers.png'))


def speed_shortcut():
    before = api('transfer/speedLimitsMode')
    with driver.context('chrome'):
        driver.execute_script('WebExtensionPolicy.getByID(arguments[0]).extension.shortcuts.onCommand("toggle-alt-speed")', ADDON)
    until('the limits switched', lambda: api('transfer/speedLimitsMode') != before)
    print('  speed limits:', before, '->', api('transfer/speedLimitsMode'))


def sidebar():
    driver.set_window_size(500, 900)
    driver.get(f'{PAGE}/index.html#sidebar')
    # Only the hash is new: without this the page stays as it was
    driver.refresh()
    text('first')
    assert 'sidebar' in find('body').get_attribute('class')
    assert driver.find_elements(By.CSS_SELECTOR, '.torrent-card') and find('.btn.page_torrents').is_displayed()
    driver.save_screenshot(str(SHOTS / 'sidebar.png'))
    driver.set_window_size(1280, 900)
    # And in Firefox's own sidebar
    with driver.context('chrome'):
        print('  opened:', driver.execute_script('''
          const {SidebarController} = Services.wm.getMostRecentWindow("navigator:browser");
          const id = [...SidebarController.sidebars.keys()].find(key => key.includes("qbittorrent"));
          if (id) SidebarController.show(id);
          return id || [...SidebarController.sidebars.keys()].join()'''))
        address = until('the sidebar', lambda: driver.execute_script('''
          const win = Services.wm.getMostRecentWindow("navigator:browser"), doc = win.document.getElementById("sidebar").contentDocument;
          const inner = doc && doc.querySelector("browser");
          const uri = inner && inner.currentURI && inner.currentURI.spec;
          return uri && uri.startsWith("moz-extension") ? uri : null'''))
        print('  sidebar:', address)
        assert address.endswith('/index.html#sidebar')
        time.sleep(2)
        driver.save_screenshot(str(SHOTS / 'firefox-sidebar.png'))


def two_servers():
    driver.get(f'{PAGE}/options.html#/')
    driver.refresh()
    panel = text('Servers', 'h2').find_element(By.XPATH, './ancestor::section')
    panel.find_element(By.CSS_SELECTOR, '.add-form:last-child input').send_keys('Seeder')
    panel.find_element(By.CSS_SELECTOR, '.add-form:last-child button').click()
    until('the new one at work', lambda: 'In use' in find('form[aria-label=Seeder]').text)
    address = find('input[aria-label="IP/Host"]')
    address.send_keys('http://127.0.0.1:8081', Keys.TAB)
    settings_save()
    driver.save_screenshot(str(SHOTS / 'servers.png'))
    time.sleep(3)
    driver.get(f'{PAGE}/index.html')
    select = Select(shown('.server-select select'))
    print('  servers:', [o.text for o in select.options])
    print('  rows on Seeder:', find('#root').text[:200].replace('\n', ' | '))
    here = lambda name: driver.find_elements(By.XPATH, f'//*[@id="root"]//*[text()="{name}"]')
    until('its list', lambda: here('second') and not here('gone'))
    select.select_by_visible_text('127.0.0.1')
    until('the first server again', lambda: here('gone'))
    driver.save_screenshot(str(SHOTS / 'switched.png'))


STEPS = [first_run, magnet_registered, magnet_to_window, list_shows_it, share_limit, global_share_limit,
         add_rule, magnet_at_once, rule_was_followed, filters, shared_files, page_torrents, search, rss,
         save_file_and_comment, peers, speed_shortcut, sidebar, two_servers, languages]

(ROOT / 'www').mkdir(exist_ok=True)
(ROOT / 'www/links.html').write_text('<title>links</title>' + ''.join(
    f'<p><a id="{n}" href="magnet:?xt=urn:btih:{HASHES[n]}&dn={n}&tr={urllib.parse.quote("http://tracker:6969/announce", safe="")}">{n}</a></p>'
    for n in ('first', 'second')) + '<p><b>Third one, in a list</b></p><ul><li><a href="/live-two.torrent" title="Third one">dl</a></li></ul>')
(ROOT / 'www/live-two.torrent').write_bytes((ROOT / 'live-two.torrent').read_bytes())
web = http.server.ThreadingHTTPServer(('127.0.0.1', 9000), functools.partial(
    http.server.SimpleHTTPRequestHandler, directory=str(ROOT / 'www')))
threading.Thread(target=web.serve_forever, daemon=True).start()

print('login', api('auth/login', username='admin', password='e2e-password'))
cookie = next(iter(jar))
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
