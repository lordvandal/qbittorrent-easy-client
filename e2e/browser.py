"""The packaged add-on in a real Firefox, against the servers of servers.py."""
import functools, http.cookiejar, http.server, json, os, pathlib, re, subprocess, sys, threading, time, traceback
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
# With a screen (e2e/desktop.sh) the steps are those that need one
DESKTOP = bool(os.environ.get('E2E_DESKTOP'))
if not DESKTOP:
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
options.accept_insecure_certs = False
if os.environ.get('FIREFOX'):
    # Fetched by Selenium when it is not the one installed
    options.browser_version = os.environ['FIREFOX']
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
    if API < (2, 11, 9):
        # An older server cannot list the files of a magnet: added as it is
        find('.dialog-foot button[type=submit]').click()
        until('the download', lambda: torrent('first')['progress'] == 1, 90)
        return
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
    # Greyed out while the save before it is running
    until('the Save button', lambda: find('.page > :last-child .button.primary').is_enabled())
    find('.page > :last-child .button.primary').click()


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
    if API < (2, 11, 7):
        return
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
    # With what is here already told apart
    assert [r.text for r in rows] == ['first\n✓ 100%', 'second\n✓ 100%', 'ctx', 'Third one']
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
    # Greyed out while the switch is being stored
    until('Save again', lambda: not driver.find_elements(By.CSS_SELECTOR, '.rss-off') and find('.rss-rule button[type=submit]').is_enabled())
    find('.rss-rule button[type=submit]').click()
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
    if API < (2, 12, 1):
        return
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
    until('its list', lambda: here('second') and not here('renamed'))
    select.select_by_visible_text('127.0.0.1')
    until('the first server again', lambda: here('renamed'))
    driver.save_screenshot(str(SHOTS / 'switched.png'))
    # With a server to choose the bar is at its fullest: the popup is 800 wide, and no wider
    layout = lambda name: driver.execute_async_script('chrome.storage.local.set({layout: arguments[0]}, arguments[1])', name)
    for name in ('modern', 'classic'):
        layout(name)
        driver.get('about:blank')
        driver.get(f'{PAGE}/index.html#popup')
        shown('.server-select select')
        time.sleep(1)
        outside = driver.execute_script('''return [...document.querySelectorAll(".menu > li")]
          .filter(li => { const box = li.getBoundingClientRect(); return box.width && (box.right > 800 || box.left < 0); }).map(li => li.className + li.innerHTML.slice(0, 80))''')
        driver.save_screenshot(str(SHOTS / f'popup-{name}.png'))
        assert not outside, outside


def item(label):
    """An entry of the add-on's own menus, by its whole text"""
    path = f'//*[starts-with(@role, "menuitem")][normalize-space(translate(., "\u25b8\u203a", "")) = "{label}" or normalize-space(.) = "\u2713 {label}"]'
    return until(label, lambda: next(e for e in driver.find_elements(By.XPATH, path) if e.is_displayed()))


def do(name, *labels):
    menu_on(name)
    for label in labels:
        item(label).click()
        time.sleep(0.2)


def is_now(what, name, check):
    until(f'{name}: {what}', lambda: check(torrent(name)))


def open_list():
    driver.get('about:blank')
    driver.get(f'{PAGE}/index.html')
    text('first')


def upload_file():
    open_list()
    driver.find_element(By.CSS_SELECTOR, 'input[type=file]').send_keys(str(ROOT / 'file.torrent'))
    time.sleep(1.5)
    submit = driver.find_elements(By.CSS_SELECTOR, '.dialog-foot button[type=submit]')
    print('  asked first:', bool(submit))
    if submit:
        assert find('select[name=category]').get_attribute('value') == 'films', 'the rule of its tracker'
        submit[0].click()
    entry = until('it on the server', lambda: torrent('file'))
    assert entry['category'] == 'films', entry
    until('the download', lambda: torrent('file')['progress'] == 1, 90)


def start_and_stop():
    open_list()
    do('file', 'Stop')
    is_now('stopped', 'file', lambda t: t['state'] in ('stoppedUP', 'pausedUP'))
    do('file', 'Start')
    is_now('running', 'file', lambda t: t['state'] not in ('stoppedUP', 'pausedUP'))
    do('file', 'Force start')
    is_now('forced', 'file', lambda t: t['force_start'])
    do('file', 'Force start')
    is_now('not forced', 'file', lambda t: not t['force_start'])
    do('file', 'Force Re-Check')
    is_now('checked', 'file', lambda t: t['progress'] == 1 and not t['state'].startswith('checking'))


def its_settings():
    open_list()
    do('file', 'Extra', 'Category', 'Uncategorized')
    is_now('no category', 'file', lambda t: t['category'] == '')
    do('file', 'Extra', 'Category', 'films')
    is_now('its category', 'file', lambda t: t['category'] == 'films')
    do('file', 'Extra', 'Tags')
    field = shown('input[name=labels]')
    field.send_keys(Keys.CONTROL, 'a')
    field.send_keys('one, two')
    find('.dialog-foot .primary').click()
    is_now('its tags', 'file', lambda t: sorted(x.strip() for x in t['tags'].split(',')) == ['one', 'two'])
    for label, key in (('Sequential download', 'seq_dl'), ('Download first and last pieces first', 'f_l_piece_prio')):
        before = torrent('file')[key]
        do('file', 'Extra', label)
        is_now(label, 'file', lambda t: t[key] != before)
    do('file', 'Extra', 'Ask more peers')
    do('file', 'Extra', 'Move')
    field = shown('input[name=location]')
    field.send_keys(Keys.CONTROL, 'a')
    field.send_keys('/downloads/moved')
    find('.dialog-foot .primary').click()
    is_now('moved', 'file', lambda t: t['save_path'].rstrip('/') == '/downloads/moved' and t['state'] != 'moving')
    assert (ROOT / 'downloads-a/moved/file/chosen.bin').exists()
    do('file', 'Extra', 'Rename')
    field = shown('input[name=name]')
    field.send_keys(Keys.CONTROL, 'a')
    field.send_keys('renamed')
    find('.dialog-foot .primary').click()
    is_now('renamed', 'file', lambda t: t['name'] == 'renamed')
    text('renamed')


def its_files():
    open_list()
    do('second', 'List of files')
    row = lambda: until('the file', lambda: next(e for e in driver.find_elements(By.XPATH, '//*[contains(@class, "file-list")]//td//*[contains(text(), "film.bin")]') if e.is_displayed()))
    level = lambda: next(f for f in api('torrents/files?hash=' + torrent_hash) if 'film' in f['name'])['priority']
    torrent_hash = HASHES['second'] if torrent('second') else HASHES['second-twin']
    print('  priority:', level())
    ActionChains(driver).context_click(row()).perform()
    item('High').click()
    until('high', lambda: level() == 6)
    ActionChains(driver).context_click(row()).perform()
    path = '//*[starts-with(@role, "menuitem")][contains(., "Normal")]'
    until('Normal', lambda: driver.find_element(By.XPATH, path)).click()
    until('normal', lambda: level() == 1)
    driver.save_screenshot(str(SHOTS / 'files.png'))


def its_trackers():
    open_list()
    do('first', 'Properties')
    text('Trackers', 'button').click()
    area = shown('.tracker-list-edit textarea')
    area.send_keys(Keys.CONTROL, Keys.END)
    area.send_keys(Keys.ENTER, Keys.ENTER, 'http://added.e2e.test/announce')
    find('.dialog-foot .primary').click()
    urls = lambda: [t['url'] for t in api('torrents/trackers?hash=' + HASHES['first'])]
    until('the tracker', lambda: 'http://added.e2e.test/announce' in urls())
    area = shown('.tracker-list-edit textarea')
    driver.save_screenshot(str(SHOTS / 'trackers.png'))
    area.send_keys(Keys.CONTROL, 'a')
    area.send_keys('http://tracker:6969/announce')
    time.sleep(0.5)
    find('.dialog-foot .primary').click()
    until('it gone again', lambda: 'http://added.e2e.test/announce' not in urls())


def server_settings():
    driver.get('about:blank')
    driver.get(f'{PAGE}/options.html#/downloads')
    panel = text('Categories', 'h2').find_element(By.XPATH, './ancestor::section')
    fields = panel.find_elements(By.CSS_SELECTOR, '.add-form:last-of-type input')[-2:]
    fields[0].send_keys('made-here')
    fields[1].send_keys('/downloads/made')
    panel.find_elements(By.CSS_SELECTOR, 'button[type=submit]')[-1].click()
    until('the category', lambda: api('torrents/categories').get('made-here', {}).get('savePath') == '/downloads/made')
    before = api('app/preferences')
    stopped = lambda prefs: prefs.get('add_stopped_enabled', prefs.get('start_paused_enabled'))
    text('Start added torrents', 'label').click()
    settings_save()
    until('the switch', lambda: stopped(api('app/preferences')) != stopped(before))
    text('Start added torrents', 'label').click()
    settings_save()
    until('it back', lambda: stopped(api('app/preferences')) == stopped(before))
    driver.get('about:blank')
    driver.get(f'{PAGE}/options.html#/speed')
    toggle = until('the download limit', lambda: driver.find_elements(By.CSS_SELECTOR, 'input[role=switch]'))[0]
    toggle.find_element(By.XPATH, './..').click()
    field = until('its value', lambda: driver.find_elements(By.CSS_SELECTOR, '.panel input:not([type=checkbox])'))[0]
    field.send_keys(Keys.CONTROL, 'a')
    field.send_keys('5000')
    settings_save()
    until('the limit on the server', lambda: api('app/preferences')['dl_limit'] == 5000 * 1024)
    driver.save_screenshot(str(SHOTS / 'speed.png'))
    api('app/setPreferences', json=json.dumps({'dl_limit': 0}))


def every_number(path):
    """Each number on the page one higher, read back after a reload, then put back"""
    fields = lambda: [f for f in driver.find_elements(By.CSS_SELECTOR, '.page .row input:not([type=checkbox]):not([type=search])')
                      if f.is_displayed() and not f.find_elements(By.XPATH, './ancestor::form') and re.fullmatch(r'\d+([.,]\d+)?', f.get_attribute('value') or '')]
    names = lambda: [(f.get_attribute('name') or f.get_attribute('aria-label') or
                      f.find_element(By.XPATH, './ancestor::*[contains(@class, "row")][1]').text.split('\n')[0]) for f in fields()]
    read = lambda: [f.get_attribute('value') for f in fields()]
    before, called = read(), names()
    if not before:
        return []

    def write(values):
        for field, value in zip(fields(), values):
            field.send_keys(Keys.CONTROL, 'a')
            field.send_keys(value)
        ActionChains(driver).send_keys(Keys.TAB).perform()
        settings_save()
        time.sleep(3)
        said = [e.text for e in driver.find_elements(By.CSS_SELECTOR, '.page [role=alert]') if e.text]
        driver.get('about:blank')
        driver.get(f'{PAGE}/options.html#{path}')
        until('the settings', fields)
        time.sleep(1.5)
        return said

    wanted = [str(int(v) + 1) if v.isdigit() else v[:-1] + ('1' if v[-1] != '1' else '2') for v in before]
    said = write(wanted)
    now = read()
    bad = [f'{name}: {old} -> {want}, read {got}' for name, old, want, got in zip(called, before, wanted, now) if want != got]
    print('    numbers:', len(before) - len(bad), 'kept', '| NOT kept: ' + '; '.join(bad) if bad or len(now) != len(before) else '', said or '')
    write(before)
    return bad


def every_switch():
    def switches(path):
        driver.get('about:blank')
        driver.get(f'{PAGE}/options.html#{path}')
        until('the settings', lambda: driver.find_elements(By.CSS_SELECTOR, 'input[role=switch]'))
        time.sleep(1.5)
        found = {}
        for box in driver.find_elements(By.CSS_SELECTOR, '.page input[role=switch]'):
            row = box.find_element(By.XPATH, './ancestor::*[contains(concat(" ", @class, " "), " row ")][1]')
            found[row.find_element(By.CSS_SELECTOR, '.text').text.split('\n')[0]] = box
        return found

    # The schedule, once on, sets the alternative limits by the clock: all day, or the result depends on the hour
    api('app/setPreferences', json=json.dumps({'schedule_from_hour': 0, 'schedule_from_min': 0, 'schedule_to_hour': 23,
                                               'schedule_to_min': 59, 'scheduler_days': 0}))
    wrong = []
    for path in ('/downloads', '/seeding', '/network', '/speed', '/scripts'):
        before = {name: box.is_selected() for name, box in switches(path).items()}
        for turn in (True, False):
            boxes = switches(path)
            for name in before:
                if name in boxes and boxes[name].is_selected() != (before[name] != turn):
                    driver.execute_script('arguments[0].click()', boxes[name])
            settings_save()
            time.sleep(3)
            problems = [e.text for e in driver.find_elements(By.CSS_SELECTOR, '.page [role=alert]') if e.text]
            now = {name: box.is_selected() for name, box in switches(path).items()}
            bad = [name for name in before if name in now and now[name] != (before[name] != turn)]
            print(f'  {path}, {"flipped" if turn else "back"}:', len(before) - len(bad), 'kept', '| NOT kept: ' + ', '.join(bad) if bad else '', problems or '')
            wrong += [f'{path} {name}' for name in bad]
            if turn:
                wrong += every_number(path)
    assert not wrong, wrong


def firefox_menu(target, label):
    """Right-click in the page, then Firefox's own menu"""
    ActionChains(driver).context_click(target).perform()
    with driver.context('chrome'):
        found = until(f'{label} in the menu', lambda: driver.execute_script('''
          const menu = document.getElementById("contentAreaContextMenu");
          if (menu.state !== "open") return null;
          const items = [...menu.querySelectorAll("menuitem, menu")].filter(i => !i.hidden && /qbittorrent/i.test(i.id + (i.closest("menu") || {id: ""}).id));
          const hit = items.find(i => i.localName === "menuitem" && i.label === arguments[0]) || items.find(i => i.label === arguments[0]);
          if (!hit) return null;
          const seen = items.map(i => i.localName + ":" + i.label).join(", ");
          let entry = hit;
          if (hit.localName === "menu") {
            // Folders under it: the first one is not what is meant, the default is
            entry = [...hit.querySelectorAll("menuitem")].find(i => i.label.startsWith("Default directory"));
          }
          entry.doCommand();
          menu.hidePopup();
          return seen''', label))
    print('  menu:', found)


def on_links():
    driver.get('about:blank')
    driver.get('http://127.0.0.1:9000/links.html')
    return driver.current_window_handle


def new_tab_of_addon(known):
    handle = until('a tab of the add-on', lambda: next(iter(set(driver.window_handles) - known), None))
    driver.switch_to.window(handle)
    until('its page', lambda: driver.current_url.startswith(PAGE))


def back_to(page):
    driver.close()
    driver.switch_to.window(page)


def right_click():
    page, known = on_links(), set(driver.window_handles)
    firefox_menu(find('#ctx'), 'Add in qBittorrent')
    entry = until('the link on the server', lambda: torrent('ctx'))
    print('  category, tags:', entry['category'], entry['tags'])
    assert entry['tags'] == 'from-rule', entry
    until('the download', lambda: torrent('ctx')['progress'] == 1, 60)

    firefox_menu(find('#empty'), 'Torrents on this page')
    new_tab_of_addon(known)
    rows = until('the links', lambda: driver.find_elements(By.CSS_SELECTOR, '.page-links li'))
    assert len(rows) == 4, [r.text for r in rows]
    back_to(page)

    words = find('#words')
    ActionChains(driver).double_click(words).perform()
    driver.execute_script('getSelection().selectAllChildren(arguments[0])', words)
    firefox_menu(words, 'Search torrents: “wanted words”')
    new_tab_of_addon(known)
    until('the words', lambda: find('.search-bar input').get_attribute('value') == 'wanted words')
    until('results', lambda: driver.find_elements(By.CSS_SELECTOR, '.search-results tbody tr'), 60)
    back_to(page)


def press(*keys):
    """Pressed in Firefox's window, as a hand would, whatever page is shown"""
    with driver.context('chrome'):
        chain = ActionChains(driver)
        for key in keys[:-1]:
            chain.key_down(key)
        chain.send_keys(keys[-1])
        for key in reversed(keys[:-1]):
            chain.key_up(key)
        chain.perform()


def clipboard(value=None):
    with driver.context('chrome'):
        if value is not None:
            driver.execute_script('Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString(arguments[0])', value)
        return driver.execute_async_script('navigator.clipboard.readText().then(arguments[0], e => arguments[0]("ERROR " + e))')


def shortcuts():
    page, known = on_links(), set(driver.window_handles)
    # Why the shortcuts are not letters
    for letter in 'vb':
        press(Keys.ALT, Keys.SHIFT, letter)
        time.sleep(1)
        with driver.context('chrome'):
            print(f'  Alt+Shift+{letter} opens:', driver.execute_script('''
              const open = [...document.querySelectorAll("menupopup, panel")].filter(m => m.state === "open" || m.state === "showing");
              const names = open.map(m => m.id);
              open.forEach(m => m.hidePopup());
              return names'''))
    before = api('transfer/speedLimitsMode')
    press(Keys.ALT, Keys.SHIFT, '4')
    until('the speed limits switched', lambda: api('transfer/speedLimitsMode') != before)
    print('  Alt+Shift+4 ok')

    link = f"magnet:?xt=urn:btih:{'c' * 40}&dn=pasted"
    print('  clipboard:', clipboard(link))
    press(Keys.ALT, Keys.SHIFT, '3')
    new_tab_of_addon(known)
    field = shown('input[name=url]')
    time.sleep(1.5)
    assert field.get_attribute('value') == '', 'not allowed to read the clipboard yet'
    assert driver.switch_to.active_element == field
    field.send_keys(Keys.CONTROL, 'v')
    until('the pasted link', lambda: field.get_attribute('value') == link)
    print('  Alt+Shift+3 ok, pasted by hand')
    back_to(page)

    driver.get(f'{PAGE}/options.html#/shortcuts')
    print('  keys shown:', [k.text for k in until('the keys', lambda: driver.find_elements(By.CSS_SELECTOR, 'kbd'))])
    driver.save_screenshot(str(SHOTS / 'shortcuts.png'))
    find('#clipboard-permission').find_element(By.XPATH, './..').click()
    with driver.context('chrome'):
        print('  Firefox asked:', until('the question', lambda: driver.execute_script('''
          const note = document.querySelector("#notification-popup popupnotification");
          if (!note || document.getElementById("notification-popup").state !== "open") return null;
          const said = note.textContent.replace(/\\s+/g, " ").trim() || note.id;
          note.button.click();
          return said || "?"'''))[:200])
    until('the switch on', lambda: find('#clipboard-permission').is_selected())
    page, known = on_links(), set(driver.window_handles)
    clipboard(link)
    press(Keys.ALT, Keys.SHIFT, '3')
    new_tab_of_addon(known)
    until('the link by itself', lambda: find('input[name=url]').get_attribute('value') == link)
    print('  Alt+Shift+3 ok, filled in by itself')
    back_to(page)

    press(Keys.ALT, Keys.SHIFT, '1')
    with driver.context('chrome'):
        popup = until('the popup', lambda: driver.execute_script('''
          const inner = [...document.querySelectorAll("browser.webextension-popup-browser")].find(b => b.currentURI.spec.startsWith("moz-extension"));
          const panel = inner && inner.closest("panel");
          return panel && panel.state === "open" ? inner.currentURI.spec + " " + inner.clientWidth + "x" + inner.clientHeight : null'''))
        time.sleep(2)
        driver.save_screenshot(str(SHOTS / 'popup.png'))
        print('  Alt+Shift+1 ok:', popup)
        driver.execute_script('for (const p of document.querySelectorAll("panel")) if (p.state === "open") p.hidePopup()')

    is_open = lambda: driver.execute_script('return SidebarController.isOpen')
    with driver.context('chrome'):
        was = is_open()
    press(Keys.ALT, Keys.SHIFT, '2')
    with driver.context('chrome'):
        until('the sidebar toggled', lambda: is_open() != was)
    press(Keys.ALT, Keys.SHIFT, '2')
    with driver.context('chrome'):
        until('and back', lambda: is_open() == was)
    print('  Alt+Shift+2 ok')


def ban_peer():
    add_file('slow', savepath='/downloads', dlLimit='150000')
    until('a peer', lambda: api('sync/torrentPeers?rid=0&hash=' + HASHES['slow']).get('peers'), 60)
    open_list()
    do('slow', 'Properties')
    text('Peers', 'button').click()
    button = until('the peer', lambda: driver.find_elements(By.CSS_SELECTOR, '.peer-ban'), 40)[0]
    peer = button.find_element(By.XPATH, './..').text
    print('  peer:', repr(peer))
    button.click()
    driver.save_screenshot(str(SHOTS / 'ban.png'))
    assert not api('app/preferences')['banned_IPs'], 'banned before it was confirmed'
    find('.peer-ban.asking').click()
    banned = until('it banned', lambda: api('app/preferences')['banned_IPs'])
    print('  banned:', banned)
    assert banned in peer
    text('Banned: ' + banned)
    left = [row.text.split('\n')[-1] for row in driver.find_elements(By.CSS_SELECTOR, '.peer-list-table tbody td:first-child')]
    assert banned not in left, left
    api('app/setPreferences', json=json.dumps({'banned_IPs': ''}))


def remove_for_good():
    open_list()
    do('slow', 'Remove And', 'Delete .torrent + Data')
    text('Remove the torrent and its files')
    until('checked', lambda: find('.dialog-foot .danger').is_enabled())
    assert not driver.find_elements(By.CSS_SELECTOR, '.shared-files')
    find('.dialog-foot .danger').click()
    until('it gone', lambda: not torrent('slow'))
    until('its data too', lambda: not (ROOT / 'downloads-a/slow/slow.bin').exists())
    do('ctx', 'Remove')
    find('.dialog-foot .danger').click()
    until('it gone', lambda: not torrent('ctx'))
    assert (ROOT / 'downloads-a/ctx').exists() or list((ROOT / 'downloads-a').rglob('clicked.bin')), 'its data stays'


def tidy_search_and_rss():
    open_list()
    shown('.btn.search_torrents').click()
    text('Search plugins', 'summary').click()
    box = shown('.search-plugins li input')
    box.click()
    until('it off', lambda: not api('search/plugins')[0]['enabled'])
    until('it can be pressed', lambda: find('.search-plugins li input').is_enabled())
    find('.search-plugins li button').click()
    until('it removed', lambda: not api('search/plugins'))
    find('.dialog-close').click()
    shown('.btn.rss').click()
    text('Download Rules', 'button').click()
    text('Edit', 'button').click()
    name = shown('.rss-rule input')
    name.send_keys(' 2')
    find('.rss-rule button[type=submit]').click()
    until('the rule renamed', lambda: list(api('rss/rules')) == ['From The Feed 2'])
    assert api('rss/rules')['From The Feed 2']['mustContain'] == 'From The Feed'
    for _ in range(2):
        until('the button', lambda: find('.rss-rules li button:last-child').is_enabled())
        find('.rss-rules li button:last-child').click()
    until('the rule removed', lambda: not api('rss/rules'))
    text('RSS feeds', 'button').click()
    for _ in range(2):
        until('the button', lambda: find('.rss-actions button:last-child').is_enabled())
        find('.rss-actions button:last-child').click()
    until('the feed removed', lambda: not api('rss/items'))


def connect(address, login, password):
    driver.get('about:blank')
    driver.get(f'{PAGE}/options.html#/')
    for css, value in (('input[aria-label="IP/Host"]', address), ('input[autocomplete=username], input[name=login]', login),
                       ('input[type=password]', password)):
        field = shown(css) if css.startswith('input[aria') or css.startswith('input[type') else text('Username', 'label').find_element(By.XPATH, './following::input[1]')
        field.send_keys(Keys.CONTROL, 'a')
        field.send_keys(Keys.DELETE)
        if value:
            field.send_keys(value)
    ActionChains(driver).send_keys(Keys.TAB).perform()
    settings_save()
    time.sleep(3)
    ssl = driver.find_elements(By.CSS_SELECTOR, 'input[role=switch]')[0]
    assert ssl.is_selected() == address.startswith('https'), 'the address says which'


def https_behind_a_proxy():
    try:
        through_https()
    finally:
        print('  add-on:', find('body').text[-300:].replace('\n', ' | '))
        print('  proxy said:', subprocess.run(['docker', 'logs', '--tail', '12', 'proxy'], capture_output=True, text=True))
        log = (ROOT / 'a/qBittorrent/logs/qbittorrent.log').read_text()
        print('  qBittorrent said:', '\n    '.join([l for l in log.split('\n') if 'WebUI:' in l or 'WebAPI login' in l][-6:]))
        connect(SERVER, 'admin', 'e2e-password')
        open_list()


def through_https():
    """As on a NAS: https by name, a certificate of a private authority, nginx, then qBittorrent"""
    pem = (ROOT / 'tls/ca.crt').read_text()
    body = ''.join(line for line in pem.splitlines() if '-----' not in line)
    with driver.context('chrome'):
        driver.execute_script('Cc["@mozilla.org/security/x509certdb;1"].getService(Ci.nsIX509CertDB).addCertFromBase64(arguments[0], "CT,,")', body)
    https = 'https://qbt.e2e.test'
    print('  curl:', subprocess.run(['curl', '-sS', '-m', '5', '--cacert', str(ROOT / 'tls/ca.crt'),
                                     https + '/api/v2/app/version', '-w', ' %{http_code}'], capture_output=True, text=True))
    driver.get(https)
    print('  opened in Firefox:', driver.title)
    connect(https, 'admin', 'e2e-password')
    open_list()
    driver.save_screenshot(str(SHOTS / 'https.png'))
    print('  username and password ok')
    do('first', 'Stop')
    is_now('stopped', 'first', lambda t: t['state'] in ('stoppedUP', 'pausedUP'))
    do('first', 'Start')
    if API >= (2, 14, 1):
        key = api('app/rotateAPIKey', _='')['apiKey']
        with driver.context('chrome'):
            driver.execute_script('Services.cookies.removeAll()')
        connect(https, '', key)
        open_list()
        do('first', 'Stop')
        is_now('stopped with the key', 'first', lambda t: t['state'] in ('stoppedUP', 'pausedUP'))
        do('first', 'Start')
        with driver.context('chrome'):
            cookies = driver.execute_script('return Services.cookies.cookies.filter(c => c.host.includes("qbt.e2e.test")).map(c => c.name)')
        print('  API key ok, cookies kept:', cookies)
        connect(https, '', 'qbt_wrong')
        driver.get('about:blank')
        driver.get(f'{PAGE}/index.html')
        said = until('a wrong key refused', lambda: 'Error' in find('body').text and find('body').text)
        print('  wrong key:', next(l for l in said.split('\n') if 'Error' in l))


def remove_server():
    driver.get('about:blank')
    driver.get(f'{PAGE}/options.html#/')
    row = until('the other server', lambda: find('form[aria-label=Seeder]'))
    row.find_element(By.CSS_SELECTOR, 'button.tool').click()
    text('Really remove?', 'button').click()
    until('one left', lambda: not driver.find_elements(By.CSS_SELECTOR, 'form[aria-label=Seeder]'))
    open_list()
    assert not driver.find_elements(By.CSS_SELECTOR, '.server-select')


def backup():
    driver.get('about:blank')
    driver.get(f'{PAGE}/options.html#/backup')
    areas = until('the texts', lambda: driver.find_elements(By.CSS_SELECTOR, 'textarea'))
    saved = until('the settings', lambda: areas[0].get_attribute('value'))
    data = json.loads(saved)
    print('  keys:', len(data), 'rules:', data.get('addRules'))
    assert data['addRules'][0]['site'] == 'tracker'
    data.update(theme='dark', layout='modern')
    driver.execute_script('''Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(arguments[0], arguments[1]);
      arguments[0].dispatchEvent(new Event("input", {bubbles: true}))''', areas[1], json.dumps(data))
    text('Restore', 'button').click()
    for _ in range(3):
        try:
            alert = driver.switch_to.alert
            print('  asked:', alert.text[:120])
            alert.accept()
            time.sleep(0.5)
        except Exception:
            break
    open_list()
    assert driver.find_elements(By.CSS_SELECTOR, '.torrent-card')
    driver.save_screenshot(str(SHOTS / 'dark.png'))


def open_overview(tab=None):
    open_list()
    find('.btn.overview').click()
    if tab:
        text(tab, 'button').click()
    return shown('.overview')


def cell_text(host):
    row = until(host, lambda: next(r for r in driver.find_elements(By.CSS_SELECTOR, '.overview tbody tr') if r.text.split('\n')[0].split(' ')[0] == host))
    return row, [c.text for c in row.find_elements(By.CSS_SELECTOR, 'td')]


def overview_trackers():
    for name in ('pair-a', 'pair-b'):
        add_file(name, savepath='/data', skip_checking='true')
    time.sleep(7)
    open_overview()
    row, cells = cell_text('tracker')
    here = [t for t in api('torrents/info')]
    print('  tracker:', cells, '| other-tracker:', cell_text('other-tracker')[1])
    driver.save_screenshot(str(SHOTS / 'overview-trackers.png'))
    # A new key for all torrents of a tracker
    row, before = cell_text('other-tracker')
    row.find_element(By.CSS_SELECTOR, 'td:last-child button').click()
    fields = until('the form', lambda: driver.find_elements(By.CSS_SELECTOR, '.tracker-form input'))
    assert fields[0].get_attribute('value').startswith('http://other-tracker:6969/'), fields[0].get_attribute('value')
    write(fields[0], '/key/')
    write(fields[1], '/newkey/')
    find('.tracker-form button[type=submit]').click()
    trackers = lambda: [t['url'] for t in api('torrents/trackers?hash=' + HASHES['pair-b']) if t['url'].startswith('http')]
    until('the new address on the server', lambda: trackers() == ['http://other-tracker:6969/newkey/announce'])
    text('Torrents changed: 1')
    # What is no address changes nothing
    row, _ = cell_text('other-tracker')
    row.find_element(By.CSS_SELECTOR, 'td:last-child button').click()
    fields = until('the form', lambda: driver.find_elements(By.CSS_SELECTOR, '.tracker-form input'))
    write(fields[0], 'http://')
    write(fields[1], 'nothing')
    find('.tracker-form button[type=submit]').click()
    until('the refusal', lambda: driver.find_elements(By.CSS_SELECTOR, '.overview > .problem'))
    assert trackers() == ['http://other-tracker:6969/newkey/announce']
    # Its name leads to its torrents
    row, _ = cell_text('other-tracker')
    row.find_element(By.CSS_SELECTOR, '.link').click()
    rows = lambda name: driver.find_elements(By.XPATH, f'//*[@id="root"]//*[text()="{name}"]')
    until('only its torrents', lambda: rows('pair-a') and not rows('first'))
    find('.rc-select').click()
    until('the filters', lambda: next(o for o in driver.find_elements(By.CSS_SELECTOR, '.rc-select-item-option') if o.text.split('\n')[0] == 'All')).click()


def overview_shared():
    open_overview('Shared files')
    group = until('the pair', lambda: next(g for g in driver.find_elements(By.CSS_SELECTOR, '.file-groups > li') if 'pair-a' in g.text))
    print('  ', find('.overview [role=status]').text, '|', group.text.replace('\n', ' | '))
    assert len(group.find_elements(By.CSS_SELECTOR, 'ul li')) == 2 and '2.9 MiB' in group.text
    driver.save_screenshot(str(SHOTS / 'overview-shared.png'))
    group.find_element(By.CSS_SELECTOR, '.head button').click()
    until('the question', lambda: driver.find_elements(By.CSS_SELECTOR, '[role=alertdialog]'))
    time.sleep(1.5)
    assert not driver.find_elements(By.CSS_SELECTOR, '.shared-files'), 'both go: nobody loses a file'
    find('[role=alertdialog] .dialog-foot button').click()
    assert torrent('pair-a') and torrent('pair-b')


def overview_cleanup():
    if not torrent('gone'):
        add_file('gone', savepath='/data', skip_checking='true')
    open_overview('Cleanup')
    listed = lambda: [e.text.split('\n')[0] for e in driver.find_elements(By.CSS_SELECTOR, '.cleanup-list li')]
    if API >= (2, 11, 7):
        until('the one its tracker disowned', lambda: 'gone' in listed(), 60)
        assert 'pair-a' not in listed(), listed()
    fields = driver.find_elements(By.CSS_SELECTOR, '.cleanup-rules input[type=text]')
    write(fields[0], '1000')
    assert 'pair-a' not in listed()
    write(fields[1], '0')
    until('the completed ones', lambda: 'pair-a' in listed())
    print('  found:', listed())
    foot = driver.find_elements(By.CSS_SELECTOR, '.dialog-foot button')
    assert not any(b.is_enabled() for b in foot), 'nothing ticked, nothing to remove'
    for name in ('pair-b', 'gone'):
        next(e for e in driver.find_elements(By.CSS_SELECTOR, '.cleanup-list li') if e.text.split('\n')[0].startswith(name if name != 'pair-b' else 'pair-a')).find_element(By.CSS_SELECTOR, 'input').click()
    driver.save_screenshot(str(SHOTS / 'overview-cleanup.png'))
    foot[1].click()
    until('the warning about shared files', lambda: driver.find_elements(By.CSS_SELECTOR, '.shared-files'))
    assert torrent('gone') and torrent('pair-a'), 'not before it is confirmed'
    text('Keep the files', 'button').click()
    until('them gone', lambda: not torrent('gone') and bool(torrent('pair-a')) != bool(torrent('pair-b')))
    assert (ROOT / 'data/pair-a/film.bin').exists() and (ROOT / 'data/gone/old.bin').exists()


def does_not_fit():
    """300 GiB: more than the machine has"""
    free = api('sync/maindata?rid=0')['server_state']['free_space_on_disk'] / 1024 ** 3
    assert free < 300, free
    open_list()
    driver.find_element(By.CSS_SELECTOR, 'input[type=file]').send_keys(str(ROOT / 'huge.torrent'))
    note = shown('.space-note')
    print('  ', note.text)
    assert '300 GiB' in note.text
    driver.save_screenshot(str(SHOTS / 'does-not-fit.png'))
    find('.dialog-foot button').click()
    time.sleep(1.5)
    assert not torrent('huge')
    # One that does says nothing
    driver.find_element(By.CSS_SELECTOR, 'input[type=file]').send_keys(str(ROOT / 'live-one.torrent'))
    time.sleep(3)
    assert not driver.find_elements(By.CSS_SELECTOR, '.space-note')


def saved_views():
    open_list()
    rows = lambda: [n for n in ('first', 'second', 'file') if driver.find_elements(By.XPATH, f'//*[@id="root"]//*[text()="{n}"]')]
    choose = lambda name: until(name, lambda: next(o for o in driver.find_elements(By.CSS_SELECTOR, '.rc-select-item-option') if o.text.split('\n')[0] == name)).click()
    find('.rc-select').click()
    choose('films')
    ActionChains(driver).send_keys(Keys.ESCAPE).perform()
    narrowed = until('fewer', lambda: rows() if rows() != ['first', 'second', 'file'] else None)
    driver.execute_script('document.querySelector("th.name, th").click()')
    find('.btn.views').click()
    shown('.views-menu form input').send_keys('My films', Keys.ENTER)
    find('.rc-select').click()
    choose('All')
    ActionChains(driver).send_keys(Keys.ESCAPE).perform()
    until('all again', lambda: len(rows()) > len(narrowed))
    open_list()
    find('.btn.views').click()
    driver.save_screenshot(str(SHOTS / 'views.png'))
    text('My films', 'button').click()
    until('the view', lambda: rows() == narrowed)
    find('.btn.views').click()
    find('.views-menu .remove').click()
    until('it gone', lambda: not driver.find_elements(By.CSS_SELECTOR, '.views-menu .view'))
    ActionChains(driver).send_keys(Keys.ESCAPE).perform()
    find('.rc-select').click()
    choose('All')


def marks_on_a_page():
    for name in ('by-page', 'Some.Long.Release.2024-GRP'):
        if not torrent(name):
            add_file(name, savepath='/data', skip_checking='true')
    (ROOT / 'www/marks.html').write_text(f'''<title>marks</title><table>
      <tr><td><a id="a" href="/t/1">Some Long Release 2024-GRP</a></td><td><a href="/dl/1.torrent">dl</a></td></tr>
      <tr><td><a id="b" href="/details.html?id=7&hit=1">Another title</a></td></tr>
      <tr><td><a id="c" href="magnet:?xt=urn:btih:{HASHES['first']}">the first</a></td></tr>
      <tr><td><a id="d" href="magnet:?xt=urn:btih:{'d' * 40}">not here</a></td></tr></table>
      <button onclick="document.querySelector('table').insertAdjacentHTML('beforeend', '<tr><td><a id=e href=/t/2>Some.Long.Release.2024-GRP</a></td></tr>')">more</button>''')
    marked = lambda: {m.find_element(By.XPATH, './preceding-sibling::a[1]').get_attribute('id'): m.text for m in driver.find_elements(By.CSS_SELECTOR, '[data-qbt-mark]')}
    go = lambda: (driver.get('about:blank'), driver.get('http://127.0.0.1:9000/marks.html'))
    go()
    time.sleep(3)
    assert not marked(), 'a site not listed is left alone'
    page = driver.current_window_handle
    driver.switch_to.new_window('tab')
    driver.get(f'{PAGE}/options.html#/ctx')
    panel = text('Mark torrents you already have', 'h2').find_element(By.XPATH, './ancestor::section')
    panel.find_element(By.CSS_SELECTOR, '.add-form input').send_keys('http://127.0.0.1:9000/browse')
    panel.find_element(By.CSS_SELECTOR, '.add-form button[type=submit]').click()
    settings_save()
    time.sleep(1)
    print('  registered:', driver.execute_async_script('chrome.scripting.getRegisteredContentScripts({}, r => arguments[0](JSON.stringify(r) + (chrome.runtime.lastError || {message: ""}).message))'))
    driver.close()
    driver.switch_to.window(page)
    # The page that was open already, then after a reload
    wanted = {'a', 'c'} | ({'b'} if torrent('by-page').get('comment') else set())
    print('  comment in the list:', torrent('by-page').get('comment'))
    time.sleep(4)
    print('  DEBUG open page:', marked())
    go()
    time.sleep(4)
    print('  DEBUG reloaded:', marked())
    driver.switch_to.new_window('tab')
    driver.get(f'{PAGE}/options.html#/ctx')
    print('  DEBUG inside:', driver.execute_async_script('''const done = arguments[0];
      chrome.tabs.query({url: "*://127.0.0.1/*"}, tabs => {
        const out = [JSON.stringify(tabs.map(t => [t.id, t.url, t.discarded]))];
        const target = {tabId: tabs[0].id};
        chrome.scripting.executeScript({target, files: ["markPage.js"]}, r => {
          out.push("file " + JSON.stringify(r) + (chrome.runtime.lastError || {}).message);
          chrome.scripting.executeScript({target, func: async () => {
            const say = [String(window.__qbtMarks), document.links.length];
            try { say.push(JSON.stringify(await new Promise(r => chrome.runtime.sendMessage({action: "markPage", links: [...document.links].map(a => ({href: a.href, text: a.textContent}))}, x => r([x, (chrome.runtime.lastError || {}).message]))))); } catch (e) { say.push("threw " + e); }
            return say; }}, r => { out.push("func " + JSON.stringify(r) + (chrome.runtime.lastError || {}).message); done(out); });
        });
      });'''))
    with driver.context('chrome'):
        print('  DEBUG console:', driver.execute_script('return Services.console.getMessageArray().slice(-25).map(m => String(m.message || m).slice(0, 300)).filter(m => /moz-ext|markPage|bg.js|rror/i.test(m))'))
    driver.close()
    driver.switch_to.window(page)
    until('the marks', lambda: set(marked()) == wanted)
    go()
    until('them again', lambda: set(marked()) == wanted)
    print('  marks:', marked())
    find('button').click()
    until('the row that came later', lambda: 'e' in marked())
    driver.save_screenshot(str(SHOTS / 'marks.png'))
    driver.get('http://localhost:9000/marks.html')
    time.sleep(3)
    assert not marked(), 'another host is another site'
    driver.get(f'{PAGE}/options.html#/ctx')
    panel = text('Mark torrents you already have', 'h2').find_element(By.XPATH, './ancestor::section')
    panel.find_element(By.CSS_SELECTOR, 'li button').click()
    settings_save()
    time.sleep(1)
    go()
    time.sleep(3)
    assert not marked(), 'taken off the list'


def cloud():
    """Firefox's synced storage: saved there, read back over other settings, emptied"""
    def page():
        driver.get('about:blank')
        driver.get(f'{PAGE}/options.html#/backup')
        return until('the texts', lambda: driver.find_elements(By.CSS_SELECTOR, 'textarea'))

    def press_button(key):
        words = json.loads((pathlib.Path(__file__).parent / '../src/_locales/en/messages.json').read_text())[key]['message']
        until(words, lambda: text(words, 'button').is_enabled())
        text(words, 'button').click()

    def yes():
        time.sleep(0.5)
        for _ in range(3):
            try:
                driver.switch_to.alert.accept()
                time.sleep(0.5)
            except Exception:
                return

    areas = page()
    before = json.loads(until('the settings', lambda: areas[0].get_attribute('value')))
    press_button('optSaveInCloud')
    time.sleep(2)
    driver.get(f'{PAGE}/options.html#/display')
    other = 'light' if before.get('theme') != 'light' else 'dark'
    driver.execute_async_script('chrome.storage.local.set({theme: arguments[0]}, arguments[1])', other)
    areas = page()
    until('the change', lambda: json.loads(areas[0].get_attribute('value') or '{}').get('theme') == other)
    press_button('optGetFromCloud')
    kept = json.loads(until('what was saved', lambda: areas[1].get_attribute('value')))
    different = {k for k in before if before[k] != kept.get(k)}
    print('  keys saved:', len(kept), '| different:', different or 'none')
    assert not different, different
    press_button('toRestore')
    yes()
    time.sleep(1)
    areas = page()
    until('the first settings again', lambda: json.loads(areas[0].get_attribute('value') or '{}').get('theme') == before.get('theme'))
    press_button('optClearCloudStorage')
    yes()
    until('nothing left', lambda: driver.execute_async_script('chrome.storage.sync.get(null, arguments[0])') == {})


# --- on a desktop: a real notification service (dunst) and a real pointer (xdotool)
def toasts():
    """What the notification service was asked to show, from the script it runs for each"""
    log = ROOT / 'toasts.log'
    return [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []


def forget_toasts():
    (ROOT / 'toasts.log').write_text('')
    subprocess.run(['dunstctl', 'close-all'], check=True)


def toast(what, *words, seconds=30):
    found = until(what, lambda: next((t for t in toasts() if all(w in t['title'] + '\n' + t['text'] for w in words)), None), seconds)
    print('  shown:', found)
    return found


def x(*args):
    return subprocess.run(['xdotool', *map(str, args)], check=True, capture_output=True, text=True).stdout.strip()


def screen(name):
    subprocess.run(['import', '-window', 'root', str(SHOTS / f'{name}.png')], check=True)


def drag_in(*names, drop=True):
    """Files taken from another window and let go over the add-on's, as from a file manager"""
    source = subprocess.Popen(['/usr/bin/python3', str(pathlib.Path(__file__).parent / 'drag_source.py'),
                               *[str(ROOT / name) for name in names]])
    try:
        window = until('the other window', lambda: x('search', '--onlyvisible', '--name', '^E2E files$').split('\n')[0])
        x('windowmove', window, 1350, 200)
        x('windowraise', window)
        time.sleep(1)
        box = dict(line.split('=') for line in x('getwindowgeometry', '--shell', window).split('\n'))
        left, top = int(box['X']) + 40, int(box['Y']) + 40
        x('mousemove', left, top)
        x('mousedown', 1)
        for step in range(1, 30):
            x('mousemove', left - step * 25, top + step * 8)
            time.sleep(0.04)
        for step in range(10):
            # Kept moving over the page: it takes its cue from that
            x('mousemove', 600 + step % 2 * 5, 440)
            time.sleep(0.05)
        layer = driver.find_elements(By.CSS_SELECTOR, '.drop_layer')
        print('  over the page:', bool(layer))
        screen('drag-over')
        if not drop:
            x('mousemove', left, top)
            time.sleep(0.3)
        x('mouseup', 1)
        return bool(layer)
    finally:
        time.sleep(1)
        source.kill()


def submit_drop(must_ask=False):
    """With no folder to choose from, the files are added at once"""
    time.sleep(2)
    submit = driver.find_elements(By.CSS_SELECTOR, '.dialog-foot button[type=submit]')
    print('  asked first:', bool(submit))
    assert submit or not must_ask
    screen('dropped')
    if submit:
        submit[0].click()


def drop_files():
    open_list()
    forget_toasts()
    assert drag_in('dropped-one.torrent', 'dropped-two.torrent'), 'the page did not show that it takes them'
    submit_drop()
    for name in ('dropped-one', 'dropped-two'):
        until(f'{name} on the server', lambda: torrent(name))
        toast('the notification', name, 'Torrent was added!')
    screen('toasts')
    for name in ('dropped-one', 'dropped-two'):
        until('the download', lambda: torrent(name)['progress'] == 1, 90)


def drop_again():
    """One already there, with the add window; and one taken back out of the window"""
    if 'chosen' not in api('torrents/categories'):
        api('torrents/createCategory', category='chosen', savePath='/downloads/chosen')
    open_list()
    time.sleep(7)
    forget_toasts()
    assert drag_in('dropped-one.torrent')
    submit_drop(must_ask=True)
    toast('that it is there', 'Torrent was added before')
    drag_in('live-one.torrent', drop=False)
    time.sleep(1)
    assert not driver.find_elements(By.CSS_SELECTOR, '.drop_layer, .dialog-foot'), 'left as it was'
    assert driver.current_url.startswith(PAGE)


def number_field(label):
    row = text(label, 'label').find_element(By.XPATH, './ancestor::*[contains(concat(" ", @class, " "), " row ")][1]')
    return row.find_element(By.CSS_SELECTOR, 'input:not([type=checkbox])')


def write(field, value):
    field.send_keys(Keys.CONTROL, 'a')
    field.send_keys(value, Keys.TAB)


def told_when_done():
    """Every page of the add-on closed: only its background can notice"""
    driver.get('about:blank')
    driver.get(f'{PAGE}/options.html#/notify')
    write(number_field('Background refresh interval'), '1')
    settings_save()
    time.sleep(1)
    add_file('watched', dlLimit=2048)
    open_list()
    text('watched')
    time.sleep(7)
    driver.get('about:blank')
    forget_toasts()
    assert torrent('watched')['progress'] < 1
    api('torrents/setDownloadLimit', hashes=HASHES['watched'], limit=0)
    until('the download', lambda: torrent('watched')['progress'] == 1, 90)
    toast('the notification', 'watched', 'Status', seconds=100)
    time.sleep(1)
    screen('done')


def click_on_it():
    known = set(driver.window_handles)
    window = x('search', '--onlyvisible', '--class', 'dunst').split('\n')[0]
    box = dict(line.split('=') for line in x('getwindowgeometry', '--shell', window).split('\n'))
    x('mousemove', int(box['X']) + int(box['WIDTH']) // 2, int(box['Y']) + 25, 'click', 1)

    def opened():
        if set(driver.window_handles) - known:
            return 'a tab'
        with driver.context('chrome'):
            return driver.execute_script("""
              const panel = [...document.querySelectorAll("panel")].find(p => p.state === "open" && p.querySelector("browser[src^='moz-extension'], .webextension-popup-browser"));
              return panel ? "the popup" : null""")
    print('  the click opened', until('the list', opened))
    time.sleep(2)
    screen('clicked')
    x('key', 'Escape')
    time.sleep(1)
    for handle in set(driver.window_handles) - known:
        driver.switch_to.window(handle)
        driver.close()
    driver.switch_to.window(next(iter(known)))


def speed_toast():
    page = on_links()
    forget_toasts()
    for said in ('Yes', 'No') if not api('transfer/speedLimitsMode') else ('No', 'Yes'):
        press(Keys.ALT, Keys.SHIFT, '4')
        toast('the notification', 'Temporary Speed Limits', said)
    driver.switch_to.window(page)


def disk_space():
    free = api('sync/maindata?rid=0')['server_state']['free_space_on_disk'] / 1024 ** 3
    print(f'  free: {free:.1f} GiB')

    def limits(low, critical, on):
        driver.get('about:blank')
        driver.get(f'{PAGE}/options.html#/notify')
        write(number_field('Low disk space'), str(low))
        write(number_field('Disk almost full'), str(critical))
        label = text('Notify when space runs out', 'label')
        box = label.find_element(By.XPATH, './ancestor::*[contains(concat(" ", @class, " "), " row ")][1]').find_element(By.CSS_SELECTOR, 'input[role=switch]')
        if box.is_selected() != on:
            label.click()
        if find('.page > :last-child .button.primary').is_enabled():
            settings_save()
        time.sleep(1)
        open_list()
        return shown('button.space.disk')

    forget_toasts()
    bar = limits(1, 0, True)
    time.sleep(8)
    assert not toasts() and 'low' not in bar.get_attribute('class').split(), toasts()
    limits(int(free) + 20, 0, True)
    toast('the warning', 'Low disk space', 'Free space')
    until('it in orange', lambda: 'low' in find('button.space.disk').get_attribute('class').split())
    screen('disk')
    limits(int(free) + 40, int(free) + 20, True)
    toast('the second one', 'Disk almost full', 'Free space')
    until('it in red', lambda: 'critical' in find('button.space.disk').get_attribute('class').split())
    limits(1, 0, False)


def told_it_does_not_fit():
    """Added at once, with no window to say so"""
    open_list()
    forget_toasts()
    (ROOT / 'www/huge.torrent').write_bytes((ROOT / 'huge.torrent').read_bytes())
    driver.execute_script("chrome.runtime.sendMessage({action: 'sendFiles', urls: ['http://127.0.0.1:9000/huge.torrent']})")
    until('it on the server', lambda: torrent('huge'))
    toast('the notification', 'huge', 'It may not fit: it needs 300 GiB', seconds=60)
    api('torrents/delete', hashes=HASHES['huge'], deleteFiles='true')


def sign_in():
    until('the server', lambda: api('auth/login', username='admin', password='e2e-password') is not None and api('app/version'), 60)


def seeding_time():
    """A rule of one hour: two torrents have seeded two, another a moment"""
    global cookie
    for name in ('seeded', 'second-tracker', 'newer'):
        add_file(name, savepath='/data', skip_checking='true')
        until('it seeds', lambda: torrent(name)['state'] in ('stalledUP', 'uploading'))
    # Two hours take two hours: what qBittorrent remembers of it is written while it is not running
    subprocess.run(['docker', 'stop', '-t', '60', 'qbt-a'], check=True, capture_output=True)
    for name in ('seeded', 'second-tracker'):
        kept = ROOT / f'a/qBittorrent/BT_backup/{HASHES[name]}.fastresume'
        data = kept.read_bytes()
        changed = re.sub(rb'(12:seeding_time|13:finished_time|11:active_time)i\d+e', rb'\1i7300e', data)
        assert changed != data, 'no seeding time in it'
        if name == 'seeded':
            changed = re.sub(rb'(14:total_uploaded)i\d+e', rb'\1i135000e', changed)
            changed = re.sub(rb'(16:total_downloaded)i\d+e', rb'\1i90000e', changed)
        kept.write_bytes(changed)
    subprocess.run(['docker', 'start', 'qbt-a'], check=True, capture_output=True)
    sign_in()
    cookie = next(iter(jar))
    until('all seed again', lambda: all(torrent(n)['state'] in ('stalledUP', 'uploading') for n in ('seeded', 'second-tracker', 'newer')), 60)
    print('  seconds seeded:', torrent('seeded')['seeding_time'], torrent('newer')['seeding_time'])
    assert torrent('seeded')['seeding_time'] >= 7200 > 3600 > torrent('newer')['seeding_time']

    forget_toasts()
    driver.get('about:blank')
    driver.get(f'{PAGE}/options.html#/seeding')
    panel = text('Stop seeding after a time, by tracker', 'h2').find_element(By.XPATH, './ancestor::section')
    fields = panel.find_elements(By.CSS_SELECTOR, '.add-form input')
    offered = until('its tracker offered', lambda: [o.get_attribute('value') for o in panel.find_elements(By.CSS_SELECTOR, 'datalist option')])
    assert 'seed-rule' in offered, offered
    fields[0].send_keys('seed-rule')
    write(fields[1], '1')
    panel.find_element(By.CSS_SELECTOR, '.add-form button[type=submit]').click()
    asked = until('the question', lambda: driver.switch_to.alert)
    print('  asked:', asked.text)
    assert ': 2.' in asked.text, asked.text
    asked.accept()
    until('the rule', lambda: 'seed-rule' in panel.find_element(By.CSS_SELECTOR, 'ul').text)
    settings_save()
    time.sleep(1)
    driver.save_screenshot(str(SHOTS / 'seeding.png'))
    driver.get('about:blank')
    stopped = lambda name: torrent(name)['state'] in ('stoppedUP', 'pausedUP')
    # By the background alone, at its next look
    until('those past their time stopped', lambda: stopped('seeded') and stopped('second-tracker'), 100)
    toast('the notification', 'Seeding stopped: time limit reached', 'seeded', 'second-tracker')
    assert not any('newer' in t['text'] for t in toasts())
    assert not stopped('newer'), 'the other one goes on'
    others = [t['name'] for t in api('torrents/info') if t['state'] in ('stoppedUP', 'pausedUP')]
    print('  stopped on the server:', others)

    # Started again by hand, it is left alone, even by a check made at once
    open_list()
    do('seeded', 'Start')
    is_now('running', 'seeded', lambda t: t['state'] in ('stalledUP', 'uploading'))
    forget_toasts()
    for _ in range(2):
        driver.get('about:blank')
        driver.get(f'{PAGE}/options.html#/seeding')
        until('its switch', lambda: driver.find_elements(By.CSS_SELECTOR, 'input[aria-label="seed-rule"]'))
        driver.execute_script('arguments[0].click()', find('input[aria-label="seed-rule"]'))
        time.sleep(1.5)
        settings_save()
        time.sleep(1)
    open_list()
    time.sleep(15)
    assert not stopped('seeded') and not toasts(), toasts()


STEPS = [first_run, magnet_registered, magnet_to_window, list_shows_it, share_limit, global_share_limit,
         add_rule, magnet_at_once, rule_was_followed, filters, shared_files, upload_file, start_and_stop,
         its_settings, its_files, its_trackers, server_settings, every_switch, page_torrents, search, rss, right_click,
         save_file_and_comment, peers, ban_peer, overview_trackers, overview_shared, overview_cleanup, does_not_fit,
         saved_views, marks_on_a_page, remove_for_good, tidy_search_and_rss, speed_shortcut, sidebar,
         shortcuts, two_servers, https_behind_a_proxy, remove_server, backup, cloud, languages]
def cleanup_by_ratio():
    """Of the torrents seeding_time left, one has sent half as much again as it took"""
    print('  ratios:', {t['name']: round(t['ratio'], 2) for t in api('torrents/info')})
    assert 1.4 < torrent('seeded')['ratio'] < 1.6
    open_overview('Cleanup')
    listed = lambda: [e.text.split('\n')[0] for e in driver.find_elements(By.CSS_SELECTOR, '.cleanup-list li')]
    field = find('.cleanup-rules input[type=text]')
    write(field, '1.4')
    until('the one', lambda: 'seeded' in listed())
    assert 'second-tracker' not in listed() and 'first' not in listed(), listed()
    write(field, '1,6')
    until('none', lambda: 'seeded' not in listed())


ON_DESKTOP = [first_run, drop_files, drop_again, told_when_done, click_on_it, speed_toast, disk_space, told_it_does_not_fit, seeding_time, cleanup_by_ratio]
if DESKTOP:
    STEPS = ON_DESKTOP
if os.environ.get('E2E_STEPS'):
    # Those of this run, of the two there are
    asked = [globals()[name] for name in os.environ['E2E_STEPS'].split()]
    STEPS = [step for step in asked if step in STEPS or not DESKTOP and step not in ON_DESKTOP]

(ROOT / 'www').mkdir(exist_ok=True)
(ROOT / 'www/links.html').write_text('<title>links</title>' + ''.join(
    f'<p><a id="{n}" href="magnet:?xt=urn:btih:{HASHES[n]}&dn={n}&tr={urllib.parse.quote("http://tracker:6969/announce", safe="")}">{n}</a></p>'
    for n in ('first', 'second', 'ctx')) + '<p id="words">wanted words</p><p id="empty" style="height:60px"></p><p><b>Third one, in a list</b></p><ul><li><a href="/live-two.torrent" title="Third one">dl</a></li></ul>')
(ROOT / 'www/live-two.torrent').write_bytes((ROOT / 'live-two.torrent').read_bytes())
web = http.server.ThreadingHTTPServer(('', 9000), functools.partial(
    http.server.SimpleHTTPRequestHandler, directory=str(ROOT / 'www')))
threading.Thread(target=web.serve_forever, daemon=True).start()

print('login', api('auth/login', username='admin', password='e2e-password'))
cookie = next(iter(jar))
API = tuple(int(n) for n in api('app/webapiVersion').split('.')) if isinstance(api('app/webapiVersion'), str) else (int(api('app/webapiVersion')),)
print('Web API', API)
api('app/setPreferences', json=json.dumps({'queueing_enabled': False}))
if magnet_to_window not in STEPS and not torrent('first'):
    # The steps that bring them were left out, and the others count on them
    add_file('first', savepath='/data', skip_checking='true')
    if not DESKTOP:
        for name in ('second', 'file'):
            add_file(name, savepath='/data', skip_checking='true', category='films')
# By its path: from install_addon Firefox gets a copy, which is gone once installed, and until some version after
# 140 the pages' processes then find no script to load
driver.execute('INSTALL_ADDON', {'path': os.path.abspath(sys.argv[1]), 'temporary': True})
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
        if DESKTOP:
            screen(f'FAILED-{step.__name__}-screen')
            print('  toasts:', toasts())
        print('  at', driver.current_url, '\n  page:', driver.execute_script('return document.body.innerText')[:1500], flush=True)
driver.quit()
print('FAILED: ' + ', '.join(failed) if failed else 'all passed')
sys.exit(bool(failed))
