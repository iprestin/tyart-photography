"""Local preview server: the same as `python3 -m http.server`, but tells the browser not to cache anything,
so an edited file always shows on reload (Chrome otherwise kept serving an old candy.js).
Run from the site folder:  python3 tools/serve.py   (http://localhost:8090, and the Mac's address on the LAN)"""
import http.server, sys

class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

port = int(sys.argv[1]) if len(sys.argv) > 1 else 8090
http.server.ThreadingHTTPServer(('0.0.0.0', port), NoCache).serve_forever()
