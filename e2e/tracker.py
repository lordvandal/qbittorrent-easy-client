"""The smallest HTTP tracker that brings two clients together."""
import http.server, socket, struct, urllib.parse

SWARMS = {}


class Tracker(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query, encoding='latin1')
        swarm = SWARMS.setdefault(query['info_hash'][0], set())
        swarm.add((self.client_address[0], int(query['port'][0])))
        peers = b''.join(socket.inet_aton(ip) + struct.pack('>H', port) for ip, port in swarm)
        body = b'd8:intervali5e5:peers%d:%se' % (len(peers), peers)
        self.send_response(200)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)


http.server.ThreadingHTTPServer(('', 6969), Tracker).serve_forever()
