"""Serve only the bundled demo, opening the browser after the first successful GET."""
import errno
import http.client
import http.server
from pathlib import Path
import subprocess
import threading

PAGE = Path(__file__).resolve().with_name("3D-Anything.html")
HOST = "127.0.0.1"

class Demo(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/" or self.headers.get("Host") != self.server.authority:
            return self.send_error(404)
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", "frame-ancestors 'none'")
        self.send_header("Content-Length", str(len(self.server.page)))
        self.end_headers()
        self.wfile.write(self.server.page)

def launch(page, server_factory=http.server.ThreadingHTTPServer, opener=None):
    if opener is None:
        opener = lambda target: subprocess.run(["/usr/bin/open", target], check=True)
    data = page.read_bytes()
    try:
        try:
            server = server_factory((HOST, 4189), Demo)
        except OSError as exc:
            if exc.errno != errno.EADDRINUSE:
                raise
            server = server_factory((HOST, 0), Demo)
    except OSError as exc:
        print("Local server unavailable:", exc, "Opening standalone HTML instead.")
        return opener(str(page))
    with server:
        server.page = data
        server.authority = f"{HOST}:{server.server_port}"
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        connection = http.client.HTTPConnection(HOST, server.server_port, timeout=3)
        try:
            try:
                connection.request("GET", "/")
                response = connection.getresponse()
                if response.status != 200 or response.read() != data:
                    raise OSError("HTML verification failed")
            except (OSError, http.client.HTTPException) as exc:
                print("Verification failed:", exc, "Opening standalone HTML instead.")
                return opener(str(page))
            finally:
                connection.close()
            url = "http://" + server.authority + "/"
            print("3D Anything ready:", url, "Keep this window open. Ctrl+C to stop.")
            opener(url)
            while thread.is_alive():
                thread.join(1)
        except KeyboardInterrupt:
            pass
        finally:
            server.shutdown()

if __name__ == "__main__":
    launch(PAGE)
