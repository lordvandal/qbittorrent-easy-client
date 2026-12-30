"""The smallest HTTP tracker that brings two clients together.

It also serves what a site would: the files under /files (a feed, .torrents, a
search plugin). Anything announced on /gone/ is not registered here.
"""
import http.server, os, socket, struct, urllib.parse

SWARMS = {}


class Tracker(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if path.startswith('/files/'):
            return self.answer(open('/files/' + os.path.basename(path), 'rb').read())
        if path.startswith('/gone/'):
            return self.answer(b'd14:failure reason20:Unregistered torrente')
        query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query, encoding='latin1')
        swarm = SWARMS.setdefault(query['info_hash'][0], set())
        swarm.add((self.client_address[0], int(query['port'][0])))
        peers = b''.join(socket.inet_aton(ip) + struct.pack('>H', port) for ip, port in swarm)
        self.answer(b'd8:intervali5e5:peers%d:%se' % (len(peers), peers))

    def answer(self, body):
        self.send_response(200)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)


http.server.ThreadingHTTPServer(('', 6969), Tracker).serve_forever()
