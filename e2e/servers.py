"""Two real qBittorrent servers and a tracker, in Docker, for e2e/browser.py.

`a` (port 8080) asks for a password and keeps its cross-site protection: the
browser test works it. `b` (port 8081) lets everyone in: it seeds what `a`
downloads, and the transport's live test runs against it.
"""
import base64, hashlib, json, os, pathlib, subprocess, time, urllib.request

IMAGE = os.environ.get('QBT_IMAGE', 'linuxserver/qbittorrent:libtorrentv1')
ROOT = pathlib.Path(os.environ.get('E2E_DIR', '/tmp/e2e'))
PASSWORD = 'e2e-password'
TRACKER = 'http://tracker:6969/announce'


def bencode(value):
    if isinstance(value, int):
        return b'i%de' % value
    if isinstance(value, str):
        value = value.encode()
    if isinstance(value, bytes):
        return b'%d:%s' % (len(value), value)
    if isinstance(value, list):
        return b'l' + b''.join(map(bencode, value)) + b'e'
    return b'd' + b''.join(bencode(k) + bencode(value[k]) for k in sorted(value)) + b'e'


PLUGIN = """#VERSION: 1.00
# AUTHORS: e2e
from novaprinter import prettyPrinter


class e2efake(object):
    url = 'http://tracker:6969'
    name = 'E2E engine'
    supported_categories = {'all': '0', 'movies': '1'}

    def search(self, what, cat='all'):
        for name, seeds in (('live-one', 7), ('live-two', 9)):
            prettyPrinter({'link': f'http://tracker:6969/files/{name}.torrent', 'name': f'{name} {what}',
                           'size': '3040500', 'seeds': seeds, 'leech': 1, 'engine_url': self.url,
                           'desc_link': f'http://tracker:6969/{name}', 'pub_date': 1700000000})
"""

FEED = """<?xml version="1.0"?><rss version="2.0"><channel><title>E2E feed</title><link>http://tracker:6969/</link>
<item><title>From.The.Feed.S01E02.1080p-GRP</title><guid>feed-1</guid><link>http://tracker:6969/feed-1</link>
<enclosure type="application/x-bittorrent" length="1" url="http://tracker:6969/files/from-feed.torrent"/></item>
</channel></rss>"""


def torrent(name, files, announce=TRACKER, twin_of=None, backup=None, comment=None):
    """Writes the data under data/ and the .torrent beside it; returns its hash.

    A twin has the files of another one: cross-seeding, with a hash of its own
    """
    file = name
    if twin_of:
        name = twin_of
    data = b''
    listed = []
    for path, size in files:
        target = ROOT / 'data' / name / path
        content = target.read_bytes() if twin_of else os.urandom(size)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
        data += content
        listed.append({'length': size, 'path': path.split('/')})
    piece = 65536
    info = {
        'name': name,
        'piece length': piece,
        'pieces': b''.join(hashlib.sha1(data[i:i + piece]).digest() for i in range(0, len(data), piece)),
        'files': listed,
    }
    if twin_of:
        info['source'] = 'elsewhere'
    for folder in (ROOT, ROOT / 'site'):
        (folder / f'{file}.torrent').write_bytes(bencode(
            {'announce': announce, 'info': info, **({'announce-list': [[announce], [backup]]} if backup else {}),
             **({'comment': comment} if comment else {})}))
    return hashlib.sha1(bencode(info)).hexdigest()


def huge(name, size):
    """A torrent that says it is that large. Nobody has it, and nobody needs to"""
    piece = 16 * 1024 ** 2
    info = {'name': f'{name}.bin', 'piece length': piece, 'pieces': os.urandom(20 * -(-size // piece)), 'length': size}
    (ROOT / f'{name}.torrent').write_bytes(bencode({'announce': TRACKER, 'info': info}))
    return hashlib.sha1(bencode(info)).hexdigest()


def config(name, port, extra):
    salt = os.urandom(16)
    key = hashlib.pbkdf2_hmac('sha512', PASSWORD.encode(), salt, 100000, 64)
    stored = f'{base64.b64encode(salt).decode()}:{base64.b64encode(key).decode()}'
    folder = ROOT / name / 'qBittorrent'
    folder.mkdir(parents=True)
    (folder / 'qBittorrent.conf').write_text(f'''[BitTorrent]
Session\\DefaultSavePath=/downloads
Session\\Port=6881

[LegalNotice]
Accepted=true

[Preferences]
WebUI\\Port={port}
WebUI\\Username=admin
WebUI\\Password_PBKDF2="@ByteArray({stored})"
{extra}
''')


def docker(*args):
    subprocess.run(['docker', *args], check=True)


PROXY = """log_format seen '$status $request_method $uri host=$http_host origin=$http_origin referer=$http_referer site=$http_sec_fetch_site auth=$http_authorization';
server {
  listen 443 ssl;
  access_log /dev/stdout seen;
  ssl_certificate /tls/site.crt;
  ssl_certificate_key /tls/site.key;
  location / {
    proxy_pass http://qbt-a:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
"""


def https_proxy():
    """nginx before `a`, as a NAS sets it up, with a certificate of our own authority"""
    tls = ROOT / 'tls'
    tls.mkdir()
    openssl = lambda *args: subprocess.run(['openssl', *args], check=True, cwd=tls, capture_output=True)
    openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-keyout', 'ca.key', '-out', 'ca.crt',
            '-subj', '/CN=E2E authority', '-addext', 'keyUsage=critical,keyCertSign,cRLSign')
    openssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'site.key', '-out', 'site.csr', '-subj', '/CN=qbt.e2e.test')
    (tls / 'site.ext').write_text('subjectAltName=DNS:qbt.e2e.test\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n')
    openssl('x509', '-req', '-in', 'site.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '30',
            '-extfile', 'site.ext', '-out', 'site.crt')
    (tls / 'default.conf').write_text(PROXY)
    docker('run', '-d', '--name', 'proxy', '--restart', 'on-failure:5', '--network', 'e2e', '-v', f'{tls}:/tls:ro',
           '-v', f'{tls}/default.conf:/etc/nginx/conf.d/default.conf:ro', 'nginx:alpine')
    # By its own address: a machine of GitHub's can have its port 443 taken
    address = subprocess.run(['docker', 'inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', 'proxy'],
                             check=True, capture_output=True, text=True).stdout.strip()
    subprocess.run(['sudo', 'tee', '-a', '/etc/hosts'], input=f'{address} qbt.e2e.test\n', text=True, check=True)


def main():
    big = [('film.bin', 3_000_000), ('Subs/English.srt', 40_000), ('readme.txt', 500)]
    (ROOT / 'site').mkdir(parents=True)
    (ROOT / 'site/e2efake.py').write_text(PLUGIN)
    (ROOT / 'site/feed.xml').write_text(FEED)
    hashes = {name: torrent(name, big) for name in ('first', 'second', 'live-one', 'live-two')}
    hashes['from-feed'] = torrent('from-feed', [('episode.bin', 90_000)])
    hashes['gone'] = torrent('gone', [('old.bin', 90_000)], 'http://tracker:6969/gone/announce')
    hashes['second-twin'] = torrent('second-twin', big, 'http://other-tracker:6969/announce', twin_of='second')
    # For the overview and for the marks on a site's pages
    hashes['pair-a'] = torrent('pair-a', big)
    hashes['pair-b'] = torrent('pair-b', big, 'http://other-tracker:6969/key/announce', twin_of='pair-a')
    hashes['by-page'] = torrent('by-page', [('p.bin', 90_000)], comment='http://127.0.0.1:9000/details.html?id=7')
    hashes['Some.Long.Release.2024-GRP'] = torrent('Some.Long.Release.2024-GRP', [('n.bin', 90_000)])
    hashes['huge'] = huge('huge', 300 * 1024 ** 3)
    hashes['ctx'] = torrent('ctx', [('clicked.bin', 200_000)])
    hashes['file'] = torrent('file', [('chosen.bin', 200_000)])
    # For the test on a desktop: dropped on the window, watched to the end, seeded too long
    for name in ('dropped-one', 'dropped-two'):
        hashes[name] = torrent(name, [(f'{name}.bin', 200_000)])
    hashes['watched'] = torrent('watched', [('watched.bin', 3_000_000)])
    hashes['seeded'] = torrent('seeded', [('seeded.bin', 90_000)], 'http://seed-rule:6969/announce')
    hashes['second-tracker'] = torrent('second-tracker', [('two.bin', 90_000)], backup='http://seed-rule:6969/announce')
    hashes['newer'] = torrent('newer', [('newer.bin', 90_000)], 'http://seed-rule:6969/announce')
    hashes['slow'] = torrent('slow', [('slow.bin', 40_000_000)])
    (ROOT / 'hashes.json').write_text(json.dumps(hashes))
    config('a', 8080, '')
    config('b', 8081, 'WebUI\\AuthSubnetWhitelistEnabled=true\nWebUI\\AuthSubnetWhitelist=0.0.0.0/0')
    here = pathlib.Path(__file__).parent.resolve()
    docker('network', 'create', 'e2e')
    docker('run', '-d', '--name', 'tracker', '--network', 'e2e', '-v', f'{here}/tracker.py:/tracker.py:ro',
           '-v', f'{ROOT}/site:/files:ro',
           'python:3-alpine', 'python', '/tracker.py')
    for name, port in (('a', 8080), ('b', 8081)):
        (ROOT / f'downloads-{name}').mkdir()
        docker('run', '-d', '--name', f'qbt-{name}', '--network', 'e2e', '-p', f'{port}:{port}', '-e', f'PUID={os.getuid()}',
               '-e', f'PGID={os.getgid()}', '-e', f'WEBUI_PORT={port}', '-v', f'{ROOT / name}:/config',
               '-v', f'{ROOT}/downloads-{name}:/downloads', '-v', f'{ROOT}/data:/data', IMAGE)
    for port in (8080, 8081):
        for _ in range(60):
            try:
                urllib.request.urlopen(f'http://127.0.0.1:{port}/', timeout=2)
                break
            except OSError:
                time.sleep(1)
        else:
            raise SystemExit(f'no answer on {port}')
    # After them: nginx gives up at once on a name it cannot find
    https_proxy()
    call = lambda path: urllib.request.urlopen(f'http://127.0.0.1:8081/api/v2/{path}').read().decode()
    print('qBittorrent', call('app/version'), 'Web API', call('app/webapiVersion'))
    subprocess.run(['curl', '-fsS', '--data-urlencode', 'json={"queueing_enabled":false}',
                    'http://127.0.0.1:8081/api/v2/app/setPreferences'], check=True)
    for name in ('first', 'second', 'ctx', 'file', 'slow', 'dropped-one', 'dropped-two', 'watched'):
        subprocess.run(['curl', '-fsS', '-F', f'torrents=@{ROOT}/{name}.torrent', '-F', 'savepath=/data',
                        '-F', 'stopped=false', 'http://127.0.0.1:8081/api/v2/torrents/add'], check=True)
    for _ in range(60):
        time.sleep(1)
        entries = json.loads(call('torrents/info'))
        if len(entries) == 8 and all(entry['progress'] == 1 for entry in entries):
            break
    else:
        raise SystemExit(f'the seeder does not have the data: {[(e["name"], e["state"], e["progress"]) for e in entries]}')
    print('seeding:', [entry['name'] for entry in entries])


main()
