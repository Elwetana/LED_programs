"""State and HTTP routes for the LED Painter source."""

import base64
from colorsys import hls_to_rgb
from datetime import datetime, timedelta
from http import HTTPStatus
import json
import logging
import os
import random
from threading import Lock
from typing import Dict, List, TypedDict

import numpy as np
from PIL import Image
from scipy.stats import entropy


logger = logging.getLogger(__name__)
N_LEDS = 200
N_THUMB_SIZE = 16


def _query_arguments(query):
    arguments = {}
    if query:
        for field in query.split("&"):
            key, separator, value = field.partition("=")
            arguments[key] = value if separator else None
    return arguments

class PolybiusSquare:
    def __init__(self, polybius, hsl_colours):
        """
        Initialize the Polybius square and precompute character coordinates.

        Args:
            polybius: List of lists representing the Polybius square.
        """
        self.polybius = polybius
        # Precompute the coordinates for each character in the Polybius square
        self.coordinate_map = {
            char: (row_index, col_index)
            for row_index, row in enumerate(polybius)
            for col_index, char in enumerate(row)
        }
        self.hsl_colours = hsl_colours

    def get_coordinates(self, text):
        """
        Find coordinates of characters in the Polybius square using the precomputed dictionary.

        Args:
            text: String to find the coordinates for.

        Returns:
            List of tuples where each tuple is the (row, column) of a character in the square.
        """
        # Normalize the text to uppercase
        text = text.upper()

        # Replace "CH" with a unique placeholder
        text = text.replace("CH", "X")

        # Lookup coordinates for each character in the text
        return [self.coordinate_map[char] for char in text if char in self.coordinate_map]

    def encode_to_colors(self, text, dim_factor, length):
        """
        Encode a string into a sequence of colors based on a Polybius square.

        Args:
            text: String to encode.
            dim_factor: Float (0 to 1) to dim the colors (0 = black, 1 = original colors).
            length: Integer total number of leds to return

        Returns:
            List of colors representing the encoded string with separators.
        """
        # Get coordinates for the input text
        coordinates = self.get_coordinates(text)

        # Create the dimmed color palette in RGB
        dimmed_colors = []
        for h, s, l in self.hsl_colours:
            dimmed_lightness = l * dim_factor
            r, g, b = hls_to_rgb(h, dimmed_lightness, s)
            dimmed_colors.append((int(r * 255), int(g * 255), int(b * 255)))

        # Dimmed white separator
        white_hsl = (0, 0, 1)  # White in HSL
        dimmed_white_l = 1 * dim_factor
        dimmed_white_rgb = tuple(int(c * 255) for c in hls_to_rgb(white_hsl[0], dimmed_white_l, white_hsl[1]))

        # Encode the coordinates into colors
        result = []
        for row, col in coordinates:
            result.append(dimmed_colors[row])  # Row color
            result.append(dimmed_colors[col])  # Column color
            result.append(dimmed_white_rgb)  # Separator

        # Remove the last separator
        if result and result[-1] == dimmed_white_rgb:
            result.pop()

        # Truncate or pad the result to match the length
        if len(result) > length:
            result = result[:length]
        elif len(result) < length:
            result.extend([dimmed_white_rgb] * (length - len(result)))

        # Flatten the RGB tuples into a byte array
        flat_result = [component for rgb in result for component in rgb]

        # Encode the byte array as Base64
        return base64.b64encode(bytes(flat_result)).decode('ascii')


class KeyFrameData:
    keyframe: str  # base64 encoded states
    frame_time: int
    beauty_score: float
    client: str

    def __init__(self, keyframe, frame_time, client):
        self.keyframe = keyframe
        self.frame_time = frame_time
        self.client = client
        self.evaluate_beauty()

    def update_keyframe(self, keyframe, client):
        self.keyframe = keyframe
        self.client = client
        self.evaluate_beauty()

    def evaluate_beauty(self, optimal_distance=0.1):
        np_hues: np.array
        np_saturations: np.array
        np_lightness: np.array

        def process_colors(colors):
            hues, saturations, lightness = [], [], []
            for r, g, b in colors:
                r, g, b = r / 255.0, g / 255.0, b / 255.0
                max_c, min_c = max(r, g, b), min(r, g, b)
                delta = max_c - min_c
                # Hue
                if delta == 0:
                    h = 0
                elif max_c == r:
                    h = (g - b) / delta % 6
                elif max_c == g:
                    h = (b - r) / delta + 2
                else:
                    h = (r - g) / delta + 4
                h /= 6
                # Saturation and Lightness
                l = (max_c + min_c) / 2
                s = delta / (1 - abs(2 * l - 1)) if delta != 0 else 0
                hues.append(h)
                saturations.append(s)
                lightness.append(l)
            return np.array(hues), np.array(saturations), np.array(lightness)

        def compute_proximity_score():
            hue_diffs = np.abs(np.diff(np_hues, append=np_hues[0]))
            hue_diffs = np.minimum(hue_diffs, 1 - hue_diffs)
            proximity_scores = 1 - ((hue_diffs - optimal_distance) ** 2) / (optimal_distance * (1 - optimal_distance))
            weights = np_saturations[:-1] * np_saturations[1:]
            if np.sum(weights) > 0:
                return np.sum(proximity_scores[:-1] * weights) / np.sum(weights)
            return 0

        def compute_diversity_score():
            hist, _ = np.histogram(np_hues, bins=10, range=(0, 1), density=True)
            return entropy(hist) / np.log(len(hist))

        def compute_lightness_score():
            std = np.std(np_lightness)
            return max(0.0, 1 - abs(std - 0.2) / 0.2)

        def compute_saturation_score():
            mean = np.mean(np_saturations)
            return max(0.0, 1 - abs(mean - 0.6) / 0.4)

        def compute_pattern_entropy():
            hist_hue, _ = np.histogram(np_hues, bins=10, range=(0, 1), density=True)
            hist_sat, _ = np.histogram(np_saturations, bins=10, range=(0, 1), density=True)
            hist_light, _ = np.histogram(np_lightness, bins=10, range=(0, 1), density=True)
            return (entropy(hist_hue) + entropy(hist_sat) + entropy(hist_light)) / (3 * np.log(10))

        def decode_base64_pattern():
            decoded_bytes = base64.b64decode(self.keyframe)
            if len(decoded_bytes) % 3 != 0:
                raise ValueError("The decoded bytes do not represent valid RGB values.")
            return [(decoded_bytes[i], decoded_bytes[i + 1], decoded_bytes[i + 2]) for i in range(0, len(decoded_bytes), 3)]

        np_hues, np_saturations, np_lightness = process_colors(decode_base64_pattern())
        proximity_score = compute_proximity_score()
        diversity_score = compute_diversity_score()
        lightness_score = compute_lightness_score()
        saturation_score = compute_saturation_score()
        pattern_entropy = compute_pattern_entropy()

        # print("prox %s, divers %s, light %s, satur %s, entropy %s" % (proximity_score, diversity_score, lightness_score, saturation_score, pattern_entropy))

        self.beauty_score = max(0, min(1, (
                                            0.4 * proximity_score +
                                            0.2 * diversity_score +
                                            0.2 * lightness_score +
                                            0.1 * saturation_score +
                                            0.1 * pattern_entropy
                                )))


class KeyFrameState:
    kf_data: List[KeyFrameData]
    last_client: str
    client_times: Dict[str, datetime]
    last_beauty: float

    def __init__(self):
        self.kf_data = []
        self.last_client = ""
        self.client_times = {}
        self.last_beauty = 0.0

    def add_keyframe(self, keyframe, client):
        self.kf_data.append(KeyFrameData(keyframe=keyframe, frame_time=100, client=client))
        self.update_clients(client)
        return True

    def update_keyframe(self, position, keyframe, client):
        if not (position < len(self.kf_data)):
            return False
        self.kf_data[position].update_keyframe(keyframe=keyframe, client=client)
        self.update_clients(client)
        return True

    def update_time(self, position, time, client):
        if not (position < len(self.kf_data)):
            return False
        self.kf_data[position].frame_time = time
        self.update_clients(client)
        return True

    def delete_keyframe(self, position, client):
        if not (position < len(self.kf_data)):
            return False
        del self.kf_data[position]
        self.update_clients(client)
        return True

    def swap_keyframes(self, position_from, position_to, client):
        if not (position_from < len(self.kf_data)):
            return False
        if not (position_to < len(self.kf_data)):
            return False
        self.kf_data[position_to], self.kf_data[position_from] = self.kf_data[position_from], self.kf_data[position_to]
        self.update_clients(client)
        return True

    def update_clients(self, client):
        self.last_client = client
        self.client_times[client] = datetime.now()
        cutoff_time = datetime.now() - timedelta(hours=1)
        self.client_times = {client: time for client, time in self.client_times.items() if time >= cutoff_time}

    def load_from_json(self, save_data, client):
        self.kf_data = []
        for i in range(len(save_data["keyframes"])):
            self.kf_data.append(KeyFrameData(keyframe=save_data["keyframes"][i],
                                             frame_time=save_data["frame_times"][i],
                                             client=client))
        self.update_clients(client)

    def save_to_json(self, client):
        return {
            "keyframes": [d.keyframe for d in self.kf_data],
            "frame_times": [d.frame_time for d in self.kf_data]
        }

    def get_total_time(self):
        return sum([d.frame_time for d in self.kf_data])

    def get_total_beauty(self) -> tuple[float, float, int]:
        total_score = 0.0
        for kf in self.kf_data:
            # print(kf.beauty_score, kf.keyframe, kf.client)
            total_score += kf.beauty_score
        # result is average beauty multiplied by the number of clients (so adding new client has great impact)
        res = (self.last_beauty, 0 if len(self.kf_data) == 0 else (total_score / len(self.kf_data)), len(self.client_times))
        self.last_beauty = res[1]
        return res


class SaveInfo(TypedDict):
    saves: Dict[str, str]
    folders: List[str]
    result: str


class TreePainter:
    save_names = {
        "Sunshine": "nature", "Mountain": "nature", "Ocean": "nature", "Butterfly": "nature",
        "Rainbow": "nature", "Garden": "nature", "Stream": "nature", "Bird": "nature",
        "Breeze": "nature", "Orchard": "nature", "Star": "nature", "Meadow": "nature",
        "Forest": "nature", "Beach": "nature", "Valley": "nature", "Flower": "nature",
        "Hill": "nature", "Glacier": "nature", "Waterfall": "nature", "River": "nature",
        "Balloon": "object", "Sunrise": "nature", "Sunset": "nature", "Fountain": "object",
        "Park": "nature", "Raindrop": "nature", "Rainforest": "nature", "Puppy": "animal",
        "Kitten": "animal", "Book": "object", "Bridge": "object", "Fireplace": "object",
        "Lighthouse": "object", "Sandbox": "object", "VanGogh": "painter", "Rembrandt": "painter",
        "DaVinci": "painter", "Michelangelo": "painter", "Picasso": "painter", "Monet": "painter",
        "Dali": "painter", "Cezanne": "painter", "Raphael": "painter", "Titian": "painter",
        "Caravaggio": "painter", "Vermeer": "painter", "Hokusai": "painter", "Goya": "painter",
        "Turner": "painter", "Constable": "painter", "Rodin": "painter", "Klimt": "painter",
        "Manet": "painter", "Matisse": "painter", "Renoir": "painter", "Degas": "painter",
        "Botticelli": "painter", "Bruegel": "painter", "ElGreco": "painter", "Gauguin": "painter",
        "Magritte": "painter", "Pillow": "object", "Cushion": "object", "Blanket": "object",
        "Quilt": "object", "Mug": "object", "Sweater": "object", "Scarf": "object",
        "Firework": "object", "Lantern": "object", "Candle": "object", "Gift": "object",
        "Snowflake": "nature", "Reindeer": "animal", "Sleigh": "object", "Ornament": "object",
        "Mistletoe": "nature", "Gingerbread": "food", "Chocolate": "food", "Eggnog": "food",
        "Bell": "object", "Carols": "music", "Snowman": "nature", "Ice": "nature",
        "Ski": "object", "Snowboard": "object", "Pinecone": "nature", "Holly": "nature",
        "Tinsel": "object", "Cherry": "fruit", "Strawberry": "fruit", "Apple": "fruit",
        "Pear": "fruit", "Peach": "fruit", "Banana": "fruit", "Blueberry": "fruit",
        "Raspberry": "fruit", "Blackberry": "fruit", "Pineapple": "fruit", "Coconut": "fruit",
        "Lemon": "fruit", "Orange": "fruit", "Melon": "fruit", "Apricot": "fruit",
        "Fig": "fruit", "Plum": "fruit", "Guitar": "music", "Piano": "music",
        "Violin": "music", "Flute": "music", "Saxophone": "music", "Trumpet": "music",
        "Lion": "animal", "Giraffe": "animal",
    }

    def __init__(self):
        self.paint_state = {"leds": bytearray(3 * N_LEDS)}
        self.keyframes = KeyFrameState()
        self.polybius = PolybiusSquare([
            ['A', 'B', 'C', 'D', 'E'],
            ['F', 'G', 'H', 'X', 'I'],  # "Ch" replaced with "X"
            ['J', 'K', 'L', 'M', 'N'],
            ['O', 'P', 'R', 'S', 'T'],
            ['U', 'V', 'X', 'Y', 'Z']
        ], [
            (0.0, 1.0, 0.5),    # Red
            (0.043, 1.0, 0.5),  # Orange
            (0.111, 1.0, 0.5),  # Yellow
            (0.333, 1.0, 0.5),  # Green
            (0.667, 1.0, 0.5)   # Blue
        ])
        self.lock = Lock()

    def activate(self):
        with self.lock:
            self.keyframes = KeyFrameState()

    def serve_get(self, handler):
        path, _, query = handler.path.partition("?")
        if path not in ("/paint", "/kf", "/save"):
            return False

        arguments = _query_arguments(query)
        client = handler.client_address[0]
        with self.lock:
            if path == "/save":
                result = self.save_request(arguments, handler.path)
            elif handler.server.state["source"] != "paint":
                result = {"result": "error", "error": "Not in the paint mode"}
            elif path == "/paint":
                result = self.paint_request(arguments, client, handler.server.publish)
            else:
                result = self.keyframe_request(arguments, client, handler.server.publish)

        body = json.dumps(result).encode("utf-8")
        handler.send_response(HTTPStatus.OK)
        handler.send_header("Content-Type", "application/json")
        handler.send_header("Content-Length", str(len(body)))
        handler.end_headers()
        handler.wfile.write(body)
        return True

    def paint_request(self, arguments, client, publish):
        leds = self.paint_state["leds"]
        previous = self.paint_state.get(client, bytes(3 * N_LEDS))
        if "state" in arguments:
            try:
                state = base64.b64decode(arguments["state"])
            except (TypeError, ValueError):
                return {"result": "error", "error": "Invalid paint data"}
            if len(state) < 3 * N_LEDS:
                return {"result": "error", "error": "Invalid paint data"}
            for led in range(N_LEDS):
                offset = 3 * led
                if state[offset:offset + 3] != previous[offset:offset + 3]:
                    leds[offset:offset + 3] = state[offset:offset + 3]

        self.paint_state[client] = bytearray(leds)
        base64_state = base64.b64encode(leds).decode("ascii")
        publish("LED MSG set?%s" % base64_state)
        return {"result": "ok", "state": base64_state}

    def keyframes_process_command(self, qq: Dict[str, str], client: str) -> str:
        """
        kf?command=add&state=<base64 encoded RGB values>
        kf?command=del&position=<int position in linked list>
        kf?command=update&position=<pos>&state=<base 64 encoded>
        kf?command=time&position=<pos>&time=<int timing>
        kf?command=swap&from=<pos1>&to=<pos2>
        kf?command=get

        :return: message to send to server
        """

        if qq["command"] == "add":
            self.keyframes.add_keyframe(keyframe=qq["state"], client=client)
            return "LED MSG add?%s" % qq["state"]

        # for all commands but add, client needs to be updated first if the kf data were modified
        if self.keyframes.last_client != client:
            self.keyframes.update_clients(client)
            return ""

        if qq["command"] == "del":
            position = int(qq["position"])
            if self.keyframes.delete_keyframe(position=position, client=client):
                return "LED MSG del?%s" % position
        elif qq["command"] == "update":
            position = int(qq["position"])
            if self.keyframes.update_keyframe(position=position, keyframe=qq["state"], client=client):
                return "LED MSG update?%s&%s" % (position, qq["state"])
        elif qq["command"] == "time":
            position = int(qq["position"])
            timing = int(qq["time"])
            if self.keyframes.update_time(position=position, time=timing, client=client):
                return "LED MSG time?%s&%s" % (position, timing)
        elif qq["command"] == "swap":
            from_position = int(qq["from"])
            to_position = int(qq["to"])
            if self.keyframes.swap_keyframes(position_from=from_position, position_to=to_position, client=client):
                return "LED MSG swap?%s&%s" % (from_position, to_position)
        elif qq["command"] == "get":
            self.keyframes.update_clients(client=client)
            return ""
        else:
            logger.error("Unknown command for keyframes %s" % qq["command"])
            return ""
        logger.error("Invalid parameter for command %s" % qq["command"])
        return ""

    def save_keyframes(self, arguments, client):
        if self.keyframes.last_client != client:
            return None
        save_folder = self.create_save_folder(arguments["folder"])
        save_name = "%sfr_%ss-%s" % (len(self.keyframes.kf_data),
                                     round(self.keyframes.get_total_time() / 1000, 0),
                                     random.choice(list(self.save_names)))
        save_data = self.keyframes.save_to_json(client=client)
        with open(os.path.join(save_folder, save_name + ".json"), "w", encoding="utf-8") as file:
            json.dump(save_data, file)
        return self.list_keyframe_saves(arguments["folder"])

    def load_keyframes(self, arguments, client, publish):
        path = os.path.join("saves/%s" % arguments["folder"], arguments["file"] + ".json")
        if not os.path.exists(path):
            return
        old_count = len(self.keyframes.kf_data)
        with open(path, encoding="utf-8") as file:
            self.keyframes.load_from_json(json.load(file), client)
        for _ in range(old_count):
            publish("LED MSG del?0")
        for index, frame in enumerate(self.keyframes.kf_data):
            publish("LED MSG add?%s" % frame.keyframe)
            publish("LED MSG time?%s&%s" % (index, frame.frame_time))

    def list_keyframe_saves(self, folder):
        save_folder = "saves/%s" % folder
        names = []
        if os.path.isdir(save_folder):
            for filename in os.listdir(save_folder):
                path = os.path.join(save_folder, filename)
                if os.path.isfile(path):
                    name, extension = os.path.splitext(filename)
                    if extension == ".json":
                        names.append(name)
        return {"result": "ok", "names": names}

    def keyframe_request(self, arguments, client, publish):
        command = arguments.get("command")
        if not command:
            return {"result": "error", "error": "Invalid request"}
        if command == "save":
            saved = self.save_keyframes(arguments, client)
            if saved is not None:
                return saved
        elif command == "load":
            self.load_keyframes(arguments, client, publish)
        elif command == "list":
            return self.list_keyframe_saves(arguments["folder"])
        else:
            message = self.keyframes_process_command(arguments, client)
            if message:
                publish(message)
                self.check_secret(publish)
        return {
            "result": "ok",
            "keyframes": [frame.keyframe for frame in self.keyframes.kf_data],
            "frame_times": [frame.frame_time for frame in self.keyframes.kf_data],
        }

    @staticmethod
    def create_save_folder(folder):
        path = "saves/%s" % folder
        os.makedirs(path, exist_ok=True)
        return path

    def check_secret(self, publish):
        message = "hledetevpokojikteryjezdrojemvsehotepla"
        beauty_threshold = 1.0
        last_beauty, beauty, n_clients = self.keyframes.get_total_beauty()
        if beauty * n_clients > beauty_threshold:
            dimness = min(1.0, beauty * n_clients - beauty_threshold)
            msg_state = self.polybius.encode_to_colors(message, dimness, N_LEDS)
            msg = "LED MSG sct?%s" % msg_state
            publish(msg)
            msg = "LED MSG stt?%s" % (n_clients * 1000)
            publish(msg)
        elif last_beauty > beauty_threshold > beauty:
            msg = "LED MSG tcs?0"
            publish(msg)

    def get_save_names(self, folder_name, n):
        """
        Tries to get n name candidates, excluding the names already used
        Tries to balance the names from different categories
        :param folder_name:
        :param n:
        :return:
        """
        names = self.save_names.copy()
        save_folder = "saves/%s" % folder_name
        if os.path.exists(save_folder) and os.path.isdir(save_folder):
            all_stuff = os.listdir(save_folder)
            for stuff in all_stuff:
                file_name = os.path.join(save_folder, stuff)
                if os.path.isfile(file_name):
                    name, ext = os.path.splitext(stuff)
                    if ext == ".png" and name in names:
                        del names[name]
        categories: Dict[str, List[str]] = {}
        for name, category in names.items():
            if category not in categories:
                categories[category] = []
            categories[category].append(name)
        while True:
            max_names = 0
            max_category = ""
            total = 0
            for category, cat_names in categories.items():
                total += len(cat_names)
                if len(cat_names) > max_names:
                    max_category = category
                    max_names = len(cat_names)
            if total <= n:
                break
            del categories[max_category][random.randrange(max_names)]
        result = []
        for x in categories.values():
            result.extend(x)
        return {"result": "ok", "names": result}

    def save_state(self, folder, name, state):
        save_folder = self.create_save_folder(folder)
        self.save_state_as_png(state, os.path.join(save_folder, name + ".png"))
        return {"result": "ok"}

    def load_saves(self, folder):
        result: SaveInfo = {"result": "ok", "saves": {}, "folders": []}
        save_folder = "saves/%s" % folder
        if os.path.isdir(save_folder):
            for filename in os.listdir(save_folder):
                path = os.path.join(save_folder, filename)
                name, extension = os.path.splitext(path)
                if extension == ".png" and os.path.isfile(path):
                    result["saves"][name] = self.load_state_from_png(path)
        if os.path.isdir("saves"):
            result["folders"] = [folder for folder in os.listdir("saves")
                                 if os.path.isdir("saves/%s" % folder)]
        return result

    def save_request(self, arguments, path):
        folder = arguments.get("folder")
        name = arguments.get("name")
        if folder:
            if "get_names" in arguments:
                return self.get_save_names(folder, 9)
            if "save_as" in arguments and name:
                return self.save_state(folder, name, arguments["state"])
            if "load" in arguments:
                return self.load_saves(folder)
        return {"result": "error", "reason": "Unknown save command or missing parameters %s" % path}

    @staticmethod
    def save_state_as_png(base64_state, file_name):
        state = base64.b64decode(base64_state)
        missing_bytes = (N_THUMB_SIZE * N_THUMB_SIZE - N_LEDS) * 3
        png = Image.frombytes("RGB", (N_THUMB_SIZE, N_THUMB_SIZE), state + bytes(missing_bytes))
        png.save(file_name, "PNG")

    @staticmethod
    def load_state_from_png(file_name):
        with Image.open(file_name) as png:
            state = png.tobytes()[:N_LEDS * 3]
        return base64.b64encode(state).decode("ascii")
