import errno
import json
import math
import os
import re
import sys
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock
from urllib.parse import urlsplit


if getattr(sys, "frozen", False):
    ROOT = Path(sys.executable).resolve().parent
    RESOURCE_ROOT = Path(getattr(sys, "_MEIPASS", ROOT))
else:
    ROOT = Path(__file__).resolve().parent
    RESOURCE_ROOT = ROOT
PLACES_FILE = ROOT / "places.json"
LEGACY_BOUNDS_FILE = ROOT / "map_bounds.json"
HOST = "127.0.0.1"
PORT = int(os.environ.get("PORT", "8000"))
MAX_REQUEST_SIZE = 1_000_000
DEFAULT_MAP_BOUNDS = {
    "south": 49.9904,
    "west": 36.2252,
    "north": 49.9960,
    "east": 36.2372,
}
DEFAULT_PLACE_APPEARANCE = {
    "markerColor": "#c4583e",
    "activeMode": "invert",
    "activeColor": "#263b45",
    "activeScale": 1.17,
}
DATA_LOCK = Lock()


def validate_bounds(bounds):
    if not isinstance(bounds, dict):
        raise ValueError("Map bounds must be a JSON object.")

    for field in ("south", "west", "north", "east"):
        value = bounds.get(field)
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError("Map bound '{}' must be a number.".format(field))

    if not -90 <= bounds["south"] < bounds["north"] <= 90:
        raise ValueError("South and north bounds must be valid latitudes with south below north.")
    if not -180 <= bounds["west"] < bounds["east"] <= 180:
        raise ValueError("West and east bounds must be valid longitudes with west below east.")


def validate_place_appearance(appearance):
    for field in ("markerColor", "activeColor"):
        color = appearance.get(field)
        if not isinstance(color, str) or re.fullmatch(r"#[0-9a-fA-F]{6}", color) is None:
            raise ValueError("Place field '{}' must be a six-digit hex color.".format(field))

    if appearance.get("activeMode") not in ("invert", "custom"):
        raise ValueError("Place activeMode must be 'invert' or 'custom'.")

    scale = appearance.get("activeScale")
    if isinstance(scale, bool) or not isinstance(scale, (int, float)) or not 1 <= scale <= 3:
        raise ValueError("Place activeScale must be between 1 and 3.")


def validate_places(places, bounds):
    if not isinstance(places, list):
        raise ValueError("The places document must be a JSON array.")

    ids = set()
    numbers = set()
    for place in places:
        if not isinstance(place, dict):
            raise ValueError("Each place must be a JSON object.")

        string_limits = {
            "id": 80,
            "number": 8,
            "title": 100,
            "category": 60,
            "location": 120,
            "description": 1000,
            "image": 2000,
        }
        for field, max_length in string_limits.items():
            value = place.get(field)
            if not isinstance(value, str) or len(value) > max_length:
                raise ValueError("Place field '{}' is missing or invalid.".format(field))
            if field != "image" and not value.strip():
                raise ValueError("Place field '{}' cannot be empty.".format(field))

        validate_place_appearance(place)

        if place["id"] in ids:
            raise ValueError("Place IDs must be unique.")
        if place["number"] in numbers:
            raise ValueError("Place numbers must be unique.")
        ids.add(place["id"])
        numbers.add(place["number"])

        coordinates = place.get("coordinates")
        if not isinstance(coordinates, list) or len(coordinates) != 2:
            raise ValueError("Coordinates must contain latitude and longitude.")

        latitude, longitude = coordinates
        if (
            isinstance(latitude, bool)
            or isinstance(longitude, bool)
            or not isinstance(latitude, (int, float))
            or not isinstance(longitude, (int, float))
            or not math.isfinite(latitude)
            or not math.isfinite(longitude)
        ):
            raise ValueError("Place coordinates must be finite numbers.")
        if not (
            bounds["south"] <= latitude <= bounds["north"]
            and bounds["west"] <= longitude <= bounds["east"]
        ):
            raise ValueError(
                "Place {} ({}) is outside the new map bounds.".format(
                    place["number"], place["title"]
                )
            )


def validate_app_data(data):
    if not isinstance(data, dict):
        raise ValueError("The places.json document must be a JSON object.")

    bounds = data.get("mapBounds")
    validate_bounds(bounds)
    validate_places(data.get("places"), bounds)


def normalize_app_data(data):
    needs_migration = isinstance(data, list)
    if needs_migration:
        bounds = DEFAULT_MAP_BOUNDS.copy()
        if LEGACY_BOUNDS_FILE.is_file():
            with LEGACY_BOUNDS_FILE.open("r", encoding="utf-8") as bounds_file:
                bounds = json.load(bounds_file)
        data = {
            "places": data,
            "mapBounds": bounds,
        }
    elif not isinstance(data, dict):
        raise ValueError("The places.json document must be a JSON object.")

    default_appearance = DEFAULT_PLACE_APPEARANCE.copy()
    if "markerStyle" in data:
        legacy_style = data.pop("markerStyle")
        if not isinstance(legacy_style, dict):
            raise ValueError("Marker style must be a JSON object.")
        legacy_fields = {
            "color": "markerColor",
            "activeMode": "activeMode",
            "activeColor": "activeColor",
            "activeScale": "activeScale",
        }
        for legacy_field, place_field in legacy_fields.items():
            if legacy_field in legacy_style:
                default_appearance[place_field] = legacy_style[legacy_field]
        validate_place_appearance(default_appearance)
        needs_migration = True

    places = data.get("places")
    if isinstance(places, list):
        for place in places:
            if isinstance(place, dict):
                for field, default in default_appearance.items():
                    if field not in place:
                        place[field] = default
                        needs_migration = True

    return data, needs_migration


def load_app_data():
    if not PLACES_FILE.exists():
        data = {
            "places": [],
            "mapBounds": DEFAULT_MAP_BOUNDS.copy(),
        }
        validate_app_data(data)
        write_json_file(PLACES_FILE, data)
        return data

    with PLACES_FILE.open("r", encoding="utf-8") as data_file:
        data = json.load(data_file)

    data, needs_migration = normalize_app_data(data)

    validate_app_data(data)
    if needs_migration:
        write_json_file(PLACES_FILE, data)
    if LEGACY_BOUNDS_FILE.is_file():
        LEGACY_BOUNDS_FILE.unlink()
    return data


def write_json_file(path, value):
    temporary_file = path.with_suffix(path.suffix + ".tmp")
    serialized = json.dumps(value, ensure_ascii=False, indent=2) + "\n"
    with temporary_file.open("w", encoding="utf-8", newline="\n") as data_file:
        data_file.write(serialized)
    os.replace(temporary_file, path)


class SiteHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(RESOURCE_ROOT), **kwargs)

    def end_headers(self):
        if urlsplit(self.path).path in ("/", "/index.html", "/main.js", "/style.css"):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def translate_path(self, path):
        resource_path = Path(super().translate_path(path))
        try:
            relative_path = resource_path.relative_to(RESOURCE_ROOT)
        except ValueError:
            return str(resource_path)

        external_path = ROOT / relative_path
        if external_path.is_file():
            return str(external_path)
        return str(resource_path)

    def send_json(self, status, value):
        body = json.dumps(value, ensure_ascii=False, indent=2).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if urlsplit(self.path).path == "/api/data":
            try:
                with DATA_LOCK:
                    data = load_app_data()
                self.send_json(200, data)
            except (OSError, json.JSONDecodeError, ValueError) as error:
                self.send_json(500, {"error": str(error)})
            return

        super().do_GET()

    def do_PUT(self):
        path = urlsplit(self.path).path
        if path != "/api/data":
            self.send_json(404, {"error": "Not found."})
            return

        try:
            content_length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            self.send_json(400, {"error": "A valid Content-Length header is required."})
            return

        if content_length < 0 or content_length > MAX_REQUEST_SIZE:
            self.send_json(413, {"error": "The data document is too large."})
            return

        try:
            value = json.loads(self.rfile.read(content_length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError, ValueError) as error:
            self.send_json(400, {"error": str(error)})
            return

        try:
            value, _ = normalize_app_data(value)
            validate_app_data(value)
            with DATA_LOCK:
                write_json_file(PLACES_FILE, value)
        except OSError as error:
            self.send_json(500, {"error": "Could not save places.json: {}".format(error)})
            return
        except (json.JSONDecodeError, ValueError) as error:
            self.send_json(400, {"error": str(error)})
            return

        self.send_json(200, {"saved": len(value["places"])})


class SiteServer(ThreadingHTTPServer):
    allow_reuse_address = False


def main():
    server = None
    for port in range(PORT, min(PORT + 20, 65536)):
        try:
            server = SiteServer((HOST, port), SiteHandler)
            break
        except OSError as error:
            if error.errno != errno.EADDRINUSE and getattr(error, "winerror", None) != 10048:
                raise
            print("Port {} is already in use; trying the next port.".format(port))

    if server is None:
        raise OSError("No available port found between {} and {}.".format(PORT, min(PORT + 19, 65535)))

    address = "http://localhost:{}/index.html".format(server.server_port)
    print("Serving the site at {}".format(address))
    print("Press Ctrl+C to stop the server.")
    if "--no-browser" not in sys.argv[1:]:
        webbrowser.open(address)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
