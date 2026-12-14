"""
Multi-City Indian Public Transit Registry for UC-053 Quantum Bus Scheduling Optimizer.
Supports 7 major Indian transit cities with verified hub/depot coordinates, bus RTO prefixes,
auto-detection from uploaded CSV/JSON/GeoJSON datasets, and default demo corridors:
  1. Visakhapatnam (APSRTC)
  2. Bengaluru (BMTC)
  3. Chennai (MTC)
  4. Hyderabad (TGSRTC)
  5. Mumbai (BEST)
  6. Delhi (DTC)
  7. Kolkata (WBTC)
"""
from __future__ import annotations

from typing import Dict, List, Tuple

from .qubo_builder import BENGALURU_NODES, DEFAULT_NODES, DEFAULT_ROUTES

CHENNAI_NODES: Dict[str, dict] = {
    "CMBT": {"id": "CMBT", "name": "Koyambedu Bus Terminus (CMBT Depot)", "type": "depot",    "lat": 13.0675, "lng": 80.2057, "fleet_cap": 30},
    "MAS":  {"id": "MAS",  "name": "Chennai Central / Broadway Depot",    "type": "depot",    "lat": 13.0827, "lng": 80.2707, "fleet_cap": 26},
    "GND":  {"id": "GND",  "name": "Guindy Industrial Estate Depot",      "type": "depot",    "lat": 13.0101, "lng": 80.2206, "fleet_cap": 22},
    "TNG":  {"id": "TNG",  "name": "T. Nagar / Saidapet Hub",             "type": "hub",      "lat": 13.0418, "lng": 80.2341},
    "ADY":  {"id": "ADY",  "name": "Adyar / Thiruvanmiyur",               "type": "hub",      "lat": 13.0012, "lng": 80.2565},
    "TBM":  {"id": "TBM",  "name": "Tambaram Bus Terminus",               "type": "terminal", "lat": 12.9229, "lng": 80.1275},
}

HYDERABAD_NODES: Dict[str, dict] = {
    "MGBS": {"id": "MGBS", "name": "Mahatma Gandhi Bus Station (MGBS Depot)", "type": "depot",    "lat": 17.3782, "lng": 78.4800, "fleet_cap": 30},
    "SCB":  {"id": "SCB",  "name": "Secunderabad / Jubilee Bus Depot",        "type": "depot",    "lat": 17.4399, "lng": 78.4983, "fleet_cap": 24},
    "HTC":  {"id": "HTC",  "name": "HITEC City / Gachibowli Depot",           "type": "depot",    "lat": 17.4435, "lng": 78.3772, "fleet_cap": 24},
    "AMP":  {"id": "AMP",  "name": "Ameerpet / Kukatpally Hub",               "type": "hub",      "lat": 17.4375, "lng": 78.4483},
    "UPL":  {"id": "UPL",  "name": "Uppal / LB Nagar Terminal",               "type": "terminal", "lat": 17.3984, "lng": 78.5583},
}

MUMBAI_NODES: Dict[str, dict] = {
    "CSMT": {"id": "CSMT", "name": "CSMT / Colaba BEST Depot",    "type": "depot",    "lat": 18.9397, "lng": 72.8353, "fleet_cap": 28},
    "DDR":  {"id": "DDR",  "name": "Dadar TT / Wadala Depot",     "type": "depot",    "lat": 19.0178, "lng": 72.8478, "fleet_cap": 26},
    "BND":  {"id": "BND",  "name": "Bandra / BKC Kurla Depot",    "type": "depot",    "lat": 19.0760, "lng": 72.8777, "fleet_cap": 24},
    "AND":  {"id": "AND",  "name": "Andheri / Airport Hub",       "type": "hub",      "lat": 19.0886, "lng": 72.8681},
    "BOR":  {"id": "BOR",  "name": "Borivali Station Terminal",   "type": "terminal", "lat": 19.2221, "lng": 72.8646},
}

DELHI_NODES: Dict[str, dict] = {
    "ISBT": {"id": "ISBT", "name": "Kashmere Gate ISBT Depot",    "type": "depot",    "lat": 28.6666, "lng": 77.2288, "fleet_cap": 30},
    "ANV":  {"id": "ANV",  "name": "Anand Vihar ISBT Depot",      "type": "depot",    "lat": 28.6469, "lng": 77.3160, "fleet_cap": 24},
    "NPL":  {"id": "NPL",  "name": "Nehru Place Terminal Depot",  "type": "depot",    "lat": 28.5497, "lng": 77.2529, "fleet_cap": 24},
    "CP":   {"id": "CP",   "name": "Connaught Place / Central",   "type": "hub",      "lat": 28.6139, "lng": 77.2089},
    "DWK":  {"id": "DWK",  "name": "Dwarka Sector 21 Terminal",   "type": "terminal", "lat": 28.5522, "lng": 77.0586},
}

KOLKATA_NODES: Dict[str, dict] = {
    "ESP":  {"id": "ESP",  "name": "Esplanade Bus Terminus Depot",  "type": "depot",    "lat": 22.5650, "lng": 88.3463, "fleet_cap": 28},
    "HWH":  {"id": "HWH",  "name": "Howrah Station / Maidan Depot", "type": "depot",    "lat": 22.5839, "lng": 88.3426, "fleet_cap": 26},
    "SL5":  {"id": "SL5",  "name": "Salt Lake Sector V IT Depot",   "type": "depot",    "lat": 22.5735, "lng": 88.4331, "fleet_cap": 24},
    "SL1":  {"id": "SL1",  "name": "Salt Lake Sector I / Ultadanga","type": "hub",      "lat": 22.5911, "lng": 88.4040},
    "GAR":  {"id": "GAR",  "name": "Garia / Jadavpur Terminal",     "type": "terminal", "lat": 22.4660, "lng": 88.3928},
}


def _make_default_routes(city_key: str) -> List[dict]:
    if city_key == "visakhapatnam":
        return [{**r, "city": "visakhapatnam", "bus_prefix": "AP31-Z"} for r in DEFAULT_ROUTES]
    if city_key == "bengaluru":
        return [
            {"id": "500-B", "name": "Yeshwanthpur - Marathahalli ORR", "depot": "YPR", "stops": ["YPR", "HBL", "MRH"], "active": True, "base_demand": [510, 260, 540, 170], "manual_headways": [15, 14, 15, 16], "city": "bengaluru", "bus_prefix": "KA01-F"},
            {"id": "360-B", "name": "Kempegowda Bus Stn - Attibele", "depot": "KBS", "stops": ["KBS", "BSK", "SRJ"], "active": True, "base_demand": [470, 230, 500, 150], "manual_headways": [16, 14, 16, 16], "city": "bengaluru", "bus_prefix": "KA01-F"},
            {"id": "335-E", "name": "Kempegowda Bus Stn - Whitefield ITPL", "depot": "KBS", "stops": ["KBS", "SHV", "MRH", "WFD"], "active": True, "base_demand": [490, 250, 520, 165], "manual_headways": [15, 14, 15, 16], "city": "bengaluru", "bus_prefix": "KA01-F"},
            {"id": "226-M", "name": "K R Market - Kengeri TTMC", "depot": "KRM", "stops": ["KRM", "BSK", "KNG"], "active": True, "base_demand": [360, 190, 380, 120], "manual_headways": [16, 14, 16, 18], "city": "bengaluru", "bus_prefix": "KA01-F"},
            {"id": "248",   "name": "K R Market - Rajajinagar - Yeshwanthpur", "depot": "KRM", "stops": ["KRM", "RJR", "YPR"], "active": True, "base_demand": [340, 175, 360, 110], "manual_headways": [15, 14, 15, 18], "city": "bengaluru", "bus_prefix": "KA01-F"},
        ]
    if city_key == "chennai":
        return [
            {"id": "21G",  "name": "Broadway - Guindy - Tambaram", "depot": "MAS", "stops": ["MAS", "TNG", "GND", "TBM"], "active": True, "base_demand": [510, 265, 540, 175], "manual_headways": [15, 14, 15, 16], "city": "chennai", "bus_prefix": "TN01-N"},
            {"id": "70V",  "name": "Koyambedu CMBT - Guindy - Tambaram", "depot": "CMBT", "stops": ["CMBT", "GND", "TBM"], "active": True, "base_demand": [480, 240, 510, 160], "manual_headways": [16, 14, 16, 16], "city": "chennai", "bus_prefix": "TN01-N"},
            {"id": "23C",  "name": "Chennai Central - T. Nagar - Adyar", "depot": "MAS", "stops": ["MAS", "TNG", "ADY"], "active": True, "base_demand": [390, 210, 420, 130], "manual_headways": [15, 14, 15, 16], "city": "chennai", "bus_prefix": "TN01-N"},
            {"id": "M70",  "name": "Koyambedu CMBT - Guindy - Adyar", "depot": "CMBT", "stops": ["CMBT", "GND", "ADY"], "active": True, "base_demand": [410, 215, 440, 140], "manual_headways": [15, 14, 15, 18], "city": "chennai", "bus_prefix": "TN01-N"},
            {"id": "51J",  "name": "Guindy - Adyar - Tambaram Ring", "depot": "GND", "stops": ["GND", "ADY", "TBM"], "active": True, "base_demand": [320, 165, 350, 105], "manual_headways": [16, 14, 16, 18], "city": "chennai", "bus_prefix": "TN01-N"},
        ]
    if city_key == "hyderabad":
        return [
            {"id": "218",  "name": "MGBS - Ameerpet - HITEC City", "depot": "MGBS", "stops": ["MGBS", "AMP", "HTC"], "active": True, "base_demand": [520, 270, 550, 180], "manual_headways": [15, 14, 15, 16], "city": "hyderabad", "bus_prefix": "TS09-Z"},
            {"id": "10H",  "name": "Secunderabad - Ameerpet - HITEC City", "depot": "SCB", "stops": ["SCB", "AMP", "HTC"], "active": True, "base_demand": [490, 250, 515, 165], "manual_headways": [16, 14, 16, 16], "city": "hyderabad", "bus_prefix": "TS09-Z"},
            {"id": "290U", "name": "MGBS - Secunderabad - Uppal", "depot": "MGBS", "stops": ["MGBS", "SCB", "UPL"], "active": True, "base_demand": [410, 210, 430, 135], "manual_headways": [15, 14, 15, 18], "city": "hyderabad", "bus_prefix": "TS09-Z"},
            {"id": "195",  "name": "Uppal - Ameerpet - HITEC Express", "depot": "HTC", "stops": ["UPL", "AMP", "HTC"], "active": True, "base_demand": [380, 195, 405, 125], "manual_headways": [16, 14, 16, 18], "city": "hyderabad", "bus_prefix": "TS09-Z"},
        ]
    if city_key == "mumbai":
        return [
            {"id": "A-1",   "name": "CSMT - Dadar TT - Bandra BKC", "depot": "CSMT", "stops": ["CSMT", "DDR", "BND"], "active": True, "base_demand": [530, 280, 560, 185], "manual_headways": [14, 13, 14, 16], "city": "mumbai", "bus_prefix": "MH01-L"},
            {"id": "C-51",  "name": "Dadar - Bandra - Andheri - Borivali", "depot": "DDR", "stops": ["DDR", "BND", "AND", "BOR"], "active": True, "base_demand": [495, 255, 520, 170], "manual_headways": [15, 14, 15, 16], "city": "mumbai", "bus_prefix": "MH01-L"},
            {"id": "AS-4",  "name": "CSMT - Dadar - Andheri Express", "depot": "CSMT", "stops": ["CSMT", "DDR", "AND"], "active": True, "base_demand": [420, 215, 445, 140], "manual_headways": [15, 14, 15, 18], "city": "mumbai", "bus_prefix": "MH01-L"},
            {"id": "A-203", "name": "Bandra BKC - Andheri - Borivali", "depot": "BND", "stops": ["BND", "AND", "BOR"], "active": True, "base_demand": [390, 200, 415, 130], "manual_headways": [16, 14, 16, 18], "city": "mumbai", "bus_prefix": "MH01-L"},
        ]
    if city_key == "delhi":
        return [
            {"id": "405", "name": "Kashmere Gate ISBT - CP - Nehru Place", "depot": "ISBT", "stops": ["ISBT", "CP", "NPL"], "active": True, "base_demand": [510, 265, 535, 175], "manual_headways": [15, 14, 15, 16], "city": "delhi", "bus_prefix": "DL1P-C"},
            {"id": "534", "name": "Anand Vihar ISBT - Nehru Place", "depot": "ANV", "stops": ["ANV", "CP", "NPL"], "active": True, "base_demand": [470, 240, 495, 155], "manual_headways": [16, 14, 16, 16], "city": "delhi", "bus_prefix": "DL1P-C"},
            {"id": "764", "name": "Nehru Place - CP - Dwarka Sec 21", "depot": "NPL", "stops": ["NPL", "CP", "DWK"], "active": True, "base_demand": [430, 220, 460, 145], "manual_headways": [15, 14, 15, 18], "city": "delhi", "bus_prefix": "DL1P-C"},
            {"id": "729", "name": "Kashmere Gate ISBT - Dwarka Express", "depot": "ISBT", "stops": ["ISBT", "CP", "DWK"], "active": True, "base_demand": [380, 195, 405, 125], "manual_headways": [16, 14, 16, 18], "city": "delhi", "bus_prefix": "DL1P-C"},
        ]
    # kolkata
    return [
        {"id": "S-12", "name": "Howrah Station - Esplanade - Salt Lake Sec V", "depot": "HWH", "stops": ["HWH", "ESP", "SL1", "SL5"], "active": True, "base_demand": [500, 260, 530, 170], "manual_headways": [15, 14, 15, 16], "city": "kolkata", "bus_prefix": "WB04-H"},
        {"id": "AC-9", "name": "Esplanade - Garia / Jadavpur", "depot": "ESP", "stops": ["ESP", "GAR"], "active": True, "base_demand": [430, 220, 455, 145], "manual_headways": [15, 14, 15, 16], "city": "kolkata", "bus_prefix": "WB04-H"},
        {"id": "ST-6", "name": "Salt Lake Sec V - Esplanade - Garia", "depot": "SL5", "stops": ["SL5", "SL1", "ESP", "GAR"], "active": True, "base_demand": [450, 230, 480, 150], "manual_headways": [16, 14, 16, 18], "city": "kolkata", "bus_prefix": "WB04-H"},
        {"id": "E-1",  "name": "Howrah - Esplanade - Garia Express", "depot": "HWH", "stops": ["HWH", "ESP", "GAR"], "active": True, "base_demand": [390, 200, 415, 130], "manual_headways": [16, 14, 16, 18], "city": "kolkata", "bus_prefix": "WB04-H"},
    ]


CITY_CATALOG: Dict[str, dict] = {
    "visakhapatnam": {
        "key": "visakhapatnam",
        "label": "Visakhapatnam (APSRTC)",
        "bus_prefix": "AP31-Z",
        "festival_hub": "SIM",
        "nodes": DEFAULT_NODES,
        "keywords": ["vizag", "visakhapatnam", "apsrtc", "gajuwaka", "maddilapalem", "simhachalam", "dwaraka", "rushikonda", "madhurawada", "kommadi"],
    },
    "bengaluru": {
        "key": "bengaluru",
        "label": "Bengaluru (BMTC)",
        "bus_prefix": "KA01-F",
        "festival_hub": "KBS",
        "nodes": BENGALURU_NODES,
        "keywords": ["bmtc", "bangalore", "bengaluru", "kempegowda", "majestic", "yeshwanthpur", "marathahalli", "marathhalli", "whitefield", "kengeri", "banashankari", "attibele", "shivajinagar", "jalahalli"],
    },
    "chennai": {
        "key": "chennai",
        "label": "Chennai (MTC)",
        "bus_prefix": "TN01-N",
        "festival_hub": "CMBT",
        "nodes": CHENNAI_NODES,
        "keywords": ["chennai", "mtc", "koyambedu", "cmbt", "tambaram", "guindy", "adyar", "t.nagar", "t nagar", "broadway", "velachery", "anna nagar", "egmore", "thiruvanmiyur"],
    },
    "hyderabad": {
        "key": "hyderabad",
        "label": "Hyderabad (TGSRTC)",
        "bus_prefix": "TS09-Z",
        "festival_hub": "MGBS",
        "nodes": HYDERABAD_NODES,
        "keywords": ["hyderabad", "tsrtc", "tgsrtc", "mgbs", "secunderabad", "hitec", "gachibowli", "kukatpally", "ameerpet", "uppal", "lb nagar", "charminar", "miyapur"],
    },
    "mumbai": {
        "key": "mumbai",
        "label": "Mumbai (BEST)",
        "bus_prefix": "MH01-L",
        "festival_hub": "CSMT",
        "nodes": MUMBAI_NODES,
        "keywords": ["mumbai", "best bus", "brihanmumbai", "best undertaking", "csmt", "dadar", "bandra", "andheri", "borivali", "kurla", "colaba", "churchgate", "goregaon", "thane"],
    },
    "delhi": {
        "key": "delhi",
        "label": "Delhi (DTC)",
        "bus_prefix": "DL1P-C",
        "festival_hub": "ISBT",
        "nodes": DELHI_NODES,
        "keywords": ["delhi", "dtc", "kashmere", "isbt", "anand vihar", "nehru place", "connaught", "dwarka", "rohini", "uttam nagar", "karol bagh", "saket"],
    },
    "kolkata": {
        "key": "kolkata",
        "label": "Kolkata (WBTC)",
        "bus_prefix": "WB04-H",
        "festival_hub": "ESP",
        "nodes": KOLKATA_NODES,
        "keywords": ["kolkata", "wbtc", "cstc", "esplanade", "howrah", "salt lake", "garia", "jadavpur", "sealdah", "ultadanga", "ballygunge", "new town"],
    },
}


def get_city_bundle(city_key: str) -> Tuple[str, str, Dict[str, dict], List[dict]]:
    c = CITY_CATALOG.get(city_key.lower(), CITY_CATALOG["visakhapatnam"])
    return c["key"], c["label"], c["nodes"], _make_default_routes(c["key"])


def detect_city_from_text(filename: str, sample_text: str) -> str:
    """Detects which of the 7 supported Indian cities an uploaded file belongs to."""
    haystack = f"{filename} {sample_text[:12000]}".lower()
    best_city = "visakhapatnam"
    best_score = 0
    for key, meta in CITY_CATALOG.items():
        score = sum(haystack.count(kw) for kw in meta["keywords"])
        if score > best_score:
            best_score = score
            best_city = key
    return best_city


def map_place_to_city_node(place: str, city_key: str, fallback_idx: int = 0) -> str:
    """Maps a stop/origin/destination string to the closest hub ID in the detected city."""
    nodes = CITY_CATALOG[city_key]["nodes"]
    p = place.lower()
    for nid, n in nodes.items():
        tokens = [w for w in n["name"].lower().replace("/", " ").replace("(", " ").replace(")", " ").split() if len(w) >= 4]
        if nid.lower() in p or any(tok in p for tok in tokens):
            return nid
    keys = list(nodes.keys())
    return keys[fallback_idx % len(keys)]


def list_supported_cities() -> List[dict]:
    return [{"key": c["key"], "label": c["label"], "bus_prefix": c["bus_prefix"]} for c in CITY_CATALOG.values()]
