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


def torrent(name, files):
    """Writes the data under data/ and the .torrent beside it; returns its hash"""
    data = b''
    listed = []
    for path, size in files:
        content = os.urandom(size)
        target = ROOT / 'data' / name / path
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


def main():
    big = [('film.bin', 3_000_000), ('Subs/English.srt', 40_000), ('readme.txt', 500)]
    hashes = {name: torrent(name, big) for name in ('first', 'second', 'live-one', 'live-two')}
    (ROOT / 'hashes.json').write_text(json.dumps(hashes))
    config('a', 8080, '')
    config('b', 8081, 'WebUI\\AuthSubnetWhitelistEnabled=true\nWebUI\\AuthSubnetWhitelist=0.0.0.0/0')
    here = pathlib.Path(__file__).parent.resolve()
    docker('network', 'create', 'e2e')
    docker('run', '-d', '--name', 'tracker', '--network', 'e2e', '-v', f'{here}/tracker.py:/tracker.py:ro',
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
    call = lambda path: urllib.request.urlopen(f'http://127.0.0.1:8081/api/v2/{path}').read().decode()
    print('qBittorrent', call('app/version'), 'Web API', call('app/webapiVersion'))
    for name in ('first', 'second'):
        subprocess.run(['curl', '-fsS', '-F', f'torrents=@{ROOT}/{name}.torrent', '-F', 'savepath=/data',
                        '-F', 'stopped=false', 'http://127.0.0.1:8081/api/v2/torrents/add'], check=True)
    time.sleep(8)
    for entry in json.loads(call('torrents/info')):
        print(entry['name'], entry['state'], entry['progress'])
        assert entry['progress'] == 1, 'the seeder does not have the data'


main()
