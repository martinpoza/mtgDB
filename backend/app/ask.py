"""Turns a question in plain English or Spanish into card filters.

It runs on this PC with word lists and the card database: no AI service, no account, no cost.
Each step takes the words it understands out of the question. What is left is looked up in
card names and rules text, and words that match nothing are reported back.
"""

import re
import sqlite3
from difflib import get_close_matches
from functools import lru_cache

from . import collection, db, replies
from .finder import CardQuery, find, matches_any
from .text import normalize

FEW = 12  # With fewer suggestions than this, more general ones are added.
MIN_CARDS = 5  # Words on fewer cards than this are jokes or one-off abilities.

COLORS = {
    "white": "W", "blue": "U", "black": "B", "red": "R", "green": "G",
    "blanco": "W", "blanca": "W", "azul": "U", "azule": "U", "negro": "B", "negra": "B",
    "rojo": "R", "roja": "R", "verde": "G",
}
COLOR_NAMES = {"W": "white", "U": "blue", "B": "black", "R": "red", "G": "green"}
RARITIES = [
    ("uncommon", "uncommons?|infrecuentes?|poco comun(?:es)?"),
    ("common", "commons?|comun(?:es)?"),
    ("mythic", "mythics?(?: rares?)?|miticas?"),
    ("rare", "rares?|raras?"),
]
FORMATS = ("standard", "pioneer", "modern", "legacy", "vintage", "pauper", "brawl", "commander")
SPANISH_TYPES = {
    "criatura": "Creature", "conjuro": "Sorcery", "instantaneo": "Instant", "artefacto": "Artifact",
    "encantamiento": "Enchantment", "tierra": "Land", "batalla": "Battle", "equipo": "Equipment",
    "vehiculo": "Vehicle", "ficha": "Token", "legendaria": "Legendary", "legendario": "Legendary",
    "basica": "Basic", "elfo": "Elf", "elfa": "Elf", "trasgo": "Goblin", "demonio": "Demon",
    "zombi": "Zombie", "vampiro": "Vampire", "humano": "Human", "soldado": "Soldier",
    "caballero": "Knight", "hechicero": "Wizard", "guerrero": "Warrior", "clerigo": "Cleric",
    "picaro": "Rogue", "chaman": "Shaman", "druida": "Druid", "bestia": "Beast",
    "elemental": "Elemental", "espiritu": "Spirit", "triton": "Merfolk", "gigante": "Giant",
    "hidra": "Hydra", "enano": "Dwarf", "lobo": "Wolf", "gato": "Cat", "perro": "Dog",
    "pajaro": "Bird", "ave": "Bird", "rata": "Rat", "serpiente": "Snake", "arana": "Spider",
    "dinosaurio": "Dinosaur", "pirata": "Pirate", "hada": "Faerie", "esfinge": "Sphinx",
    "sliver": "Sliver", "esqueleto": "Skeleton", "diablo": "Devil", "muro": "Wall", "dio": "God",
    "bosque": "Forest", "isla": "Island", "pantano": "Swamp", "montana": "Mountain",
    "llanura": "Plains", "plain": "Plains",
}
KEYWORD_WORDS = {
    "fly": "Flying", "flies": "Flying", "flyers": "Flying", "fliers": "Flying",
    "vuela": "Flying", "vuelan": "Flying", "vuelen": "Flying", "vuele": "Flying",
    "volar": "Flying", "voladoras": "Flying", "vigilancia": "Vigilance", "prisa": "Haste",
    "arrollar": "Trample", "toque mortal": "Deathtouch", "vinculo vital": "Lifelink",
    "alcance": "Reach", "danar primero": "First strike", "dana primero": "First strike",
    "danar dos veces": "Double strike", "dana dos veces": "Double strike",
    "amenaza": "Menace", "antimaleficio": "Hexproof", "destello": "Flash",
    "defensor": "Defender", "indestructibles": "Indestructible", "velo": "Shroud",
}
# What a card does, as phrases of the English rules text.
EFFECTS = [
    ("draws cards", r"(?:card )?draws?(?: (?:a |\w+ )?cards?)?|drawing(?: cards)?|rob\w+(?: (?:una )?cartas?)?",
     [["draw"]]),
    ("counters spells", r"counterspells?|counters? (?:target )?spells?|contrahechizos?|"
     r"contrarrest\w+(?: hechizos?)?", [["counter target", "counter that", "counter it"]]),
    ("removes creatures", r"removals?|(?:destroy|kill|exile|remove)s? (?:target |a )?creatures?|"
     r"(?:destru|mat|exili)\w+ (?:una )?criaturas?",
     [["destroy target creature", "exile target creature", "destroy all creatures",
       "exile all creatures", "destroy target nonland permanent", "exile target nonland permanent",
       "destroy target permanent", "exile target permanent"]]),
    ("deals damage", r"burn|deals? damage|hac\w+ dano", [["damage to"]]),
    ("gains life", r"gains? life|life ?gain|gan\w+ vidas?", [["gain"], [" life"]]),
    ("makes mana", r"ramp|(?:adds?|makes?|produces?|gives?) mana|(?:anad|produc|d)\w+ mana", [["add {", "add one mana"]]),
    ("makes tokens", r"(?:makes?|creates?|making|creating) tokens?|cre\w+ fichas?", [["create"], [" token"]]),
    ("searches the library", r"tutors?|search(?:es)? (?:my |your |the )?(?:library|deck)|busc\w+ en (?:la|mi|tu) biblioteca",
     [["search your library"]]),
    ("makes opponents discard", r"discards?|descart\w+", [["discard"]]),
    ("+1/+1 counters", r"plusone(?: counters?)?|(?:contadores )plusone", [["+1/+1 counter"]]),
]
SORTS = [
    ("price_high", r"(?:most )?(?:expensive|valuable)|(?:mas )?(?:caras?|caros?|valiosas?)"),
    ("price_low", r"cheap(?:est|er)?|(?:mas )?(?:baratas?|baratos?)"),
    ("newest", r"newest|latest|most recent|mas (?:nuevas?|recientes?)"),
    ("power", r"strongest|biggest|most powerful|mas (?:fuertes?|grandes?)"),
]
SORT_NAMES = {"price_high": "most expensive first", "price_low": "cheapest first",
              "newest": "newest first", "power": "strongest first"}
# Asks for ideas, and not for a list.
ADVICE = (r"(?:what|which)(?: \w+){0,2} (?:can|could|should|do) (?:i|you) (?:add|put|include|buy|recommend|suggest|use)|"
          r"what to (?:add|buy)|recommend\w*|suggest\w*|upgrades?|improve\w*|go(?:es)? (?:well |good )?with|"
          r"good (?:cards? )?(?=(?:for|in|with)\b)|best|"
          r"(?:que|cuales)(?: \w+){0,2} (?:puedo|podria|deberia) (?:anadir|meter|poner|comprar|usar)|"
          r"recom[ie]+nd\w*|sug[ie]+r\w*|mejor(?:ar|es)?")
# 'For commander' is the format, and 'commander masters' an edition.
LEADER = (r"(?:(?:that |which |que )?(?:can|could|pueden?) (?:be|ser) (?:(?:my|a|your|the|mi|un) )?)?"
          r"(?<!in )(?<!for )(?<!en )(?<!para )(?<!legal )(?:commanders?|comandantes?)"
          r"(?! (?:legends|masters|anthology|collection|decks?|legal|editions?|sets?|\d{4}))")
JOINERS = {"and", "or", "y", "o", "u", "e"}
STOP = JOINERS | set("""
a an the of in on at to for from with that which who whose what where are is be been was it its they them
this these those there i me my mine we you your do does did have has had having got own owned may can could
would like want need give show find get see look looking search tell list let please some any all every each
only just also but how many much there card cards one ones edition editions set sets expansion color colors
colour colours colored type types kind mana cost costs costing price prices value worth named called name
name text deck decks mazo mazos baraja barajas belong belongs pertenece pertenecen esten thing things stuff collection page website app database here total altogether pagina aqui says say saying legal format rarity ability abilities effect effects something anything algo as by if than more less same
el la los las lo un una unos unas de del al en con sin que cual cuales quien es son sea sean ser esta estan
hay me mi mis tu tus su sus yo se tengo tienes tiene tienen tengan tenga tener quiero necesito dame da
muestra muestrame ensename busca buscame encuentra ver por para favor todo toda todos todas algun alguna
algunos algunas cuanto cuantos cuantas carta cartas edicion ediciones coleccion expansion como solo
cuesta cuestan cuesten cueste coste costes precio vale valen valgan tipo tipos llamada llamadas llama
llaman nombre texto dice habilidad habilidades legales rareza no non not
""".split())
# With the usual slips: haw many, hw many, how may.
HOW_MANY = r"h\w{1,2} ma?n{0,2}y|number of|cu?ant[oa]s"
MARKERS = "from|of|in|de|del|en"
EDITION = "editions?|sets?|expansions?|edicion(?:es)?|expansion(?:es)?"

WORD_NUMBERS = {w: n for n, words in enumerate(
    ("zero cero", "one uno", "two dos", "three tres", "four cuatro", "five cinco", "six seis",
     "seven siete", "eight ocho", "nine nueve", "ten diez")) for w in words.split()}
N = r"(?:\d+(?:p\d+)?|" + "|".join(WORD_NUMBERS) + ")"
FIELDS = [
    ("mana_value", r"(?:converted )?mana (?:value|cost)|valor de mana|coste de mana|cmc|manas?|"
     r"cost(?:s|ing|es|e)?|cuest\w*"),
    ("price", r"euros?|eur|dollars?|dolares|usd|pric(?:e|ed|es)|precio|worth|valued?|val(?:e|en|ga|gan)"),
    ("power", r"power|fuerza"),
    ("toughness", r"toughness|resistencia"),
]
FIELD = "|".join(pattern for _, pattern in FIELDS)
FILL = r"(?: (?:is|are|of|de|es|sea|sean|that|a|the|el|with|equal to|igual a|exactly|exactamente|only|solo))*"
AMOUNT = re.compile(
    rf"\b(?:(?P<lead>{FIELD}){FILL} )?(?:"
    rf"(?:between|entre) (?P<low>{N}) (?:and|y) (?P<high>{N})"
    rf"|(?:less than or equal to|at most|up to|no more than|maximum|max|como mucho|como maximo|hasta|maximo) (?P<le>{N})"
    rf"|(?:at least|minimum|min|al menos|como minimo|minimo) (?P<ge>{N})"
    rf"|(?:less than|lower than|fewer than|under|below|cheaper than|menos de|menor que|menor a) (?P<lt>{N})"
    rf"|(?:more than|greater than|higher than|bigger than|over|above|mas de|mayor que|mayor a) (?P<gt>{N})"
    rf"|(?P<le2>{N})(?: (?P<unit2>{FIELD}))? (?:or|o) (?:less|lower|fewer|under|below|menos|menor)"
    rf"|(?P<ge2>{N})(?: (?P<unit3>{FIELD}))? (?:or|o) (?:more|higher|greater|over|above|mas|mayor)"
    rf"|(?P<eq>{N}))(?:(?: of| de)? (?P<unit>{FIELD}))?\b")


def _forms(word: str) -> list[str]:
    """The word and its possible singulars: elves -> elf, sorceries -> sorcery."""
    forms = [word]
    for ending, singular in (("ies", "y"), ("ves", "f"), ("ves", "fe"), ("es", ""), ("s", "")):
        if word.endswith(ending) and len(word) - len(ending) >= 2:
            forms.append(word[: -len(ending)] + singular)
    return forms


class Vocabulary:
    def __init__(self, conn: sqlite3.Connection):
        self.types, self.keywords = {}, {}
        for column, separator, found in (("type_line", " ", self.types), ("keywords", ",", self.keywords)):
            counts: dict[str, int] = {}
            rows = conn.execute(f"SELECT {column}, COUNT(DISTINCT oracle_id) FROM cards "
                                f"WHERE {column} > '' AND layout != 'planar' GROUP BY {column}")
            for value, cards in rows:
                for word in filter(None, value.split(separator)):
                    counts[word] = counts.get(word, 0) + cards
            for word, cards in counts.items():
                key = normalize(word)
                if cards >= MIN_CARDS and key and key not in STOP:
                    found[key] = word
        # '+' reads the table in order; following the index of set_code is much slower.
        self.sets = [(code, normalize(name)) for code, name in
                     conn.execute("SELECT DISTINCT +set_code, set_name FROM cards")]
        self.set_names = {name for _, name in self.sets}

    def type(self, word: str) -> str | None:
        for form in _forms(word):
            if found := self.types.get(form) or SPANISH_TYPES.get(form):
                return found
        return None

    def knows(self, word: str) -> bool:
        """Whether a word already means something, so it is not part of a name."""
        return (word in STOP or word in FORMATS or word in self.keywords or word in KEYWORD_WORDS
                or any(f in COLORS for f in _forms(word)) or self.type(word) is not None
                or any(re.fullmatch(p, word) for _, p in RARITIES))

    def spellings(self) -> list[str]:
        singular = [*self.types, *self.keywords, *SPANISH_TYPES, *KEYWORD_WORDS, *COLORS, *FORMATS]
        return singular + [f"{word}s" for word in singular] + ["uncommon", "common", "mythic", "rare"]

    def sets_with(self, phrase: str) -> list[str]:
        return [code for code, name in self.sets if f" {phrase} " in f" {name} "]


@lru_cache(maxsize=1)
def _vocabulary(path: str, version: str) -> Vocabulary:
    conn = db.connect()
    try:
        return Vocabulary(conn)
    finally:
        conn.close()


def vocabulary(conn: sqlite3.Connection) -> Vocabulary:
    version = f"{db.get_meta(conn, 'full_updated_at')} {db.get_meta(conn, 'prices_updated_at')}"
    return _vocabulary(str(db.DATA_DIR), version)


class Reader:
    """Reads one question. `query` has the filters and `labels` says them in words."""

    def __init__(self, conn: sqlite3.Connection, question: str):
        self.conn = conn
        self.words = vocabulary(conn)
        self.query = CardQuery()
        self.labels: list[str] = []
        self.ignored: list[str] = []
        self.notes: list[str] = []
        self.whole_name = ""
        self.advice = self.leader = False

        text = re.sub(r'["“”«»]([^"“”«»]+)["“”«»]', self._quoted, question)
        text = re.sub(r"\+1\s*/\s*\+1", " plusone ", text)
        text = re.sub(r"(?<![\d/])(\d+)\s*/\s*(\d+)(?![\d/])", r" power \1 and toughness \2 ", text)
        text = re.sub(r"(\d)[.,](\d{1,2})\b", r"\1p\2", text)
        text = re.sub(r"(\d)\+", r"\1 or more ", text)
        text = re.sub(r"[€$]\s*(\d+(?:p\d+)?)", r"\1€", text) if "$" not in text else \
            re.sub(r"\$\s*(\d+(?:p\d+)?)", r"\1$", text)
        text = text.replace("€", " euros ").replace("$", " dollars ")
        text = re.sub(r"[,;]\s", " and ", text)
        self.text = normalize(text)

        self._take(HOW_MANY)
        self._deck()
        owned = re.search(r"\bi (?:already )?(?:own|have)\b|\bmy (?:singles|collection)\b|\bque (?:ya )?tengo\b", self.text)
        while not self._is_name(self.text) and self._take(ADVICE):
            self.advice = True
        if (self.query.deck or 0) > 0 and self._take(
                r"(?:what|que)(?: \w+){0,3} (?:missing|faltan?)|(?:que )?(?:me|le) faltan?|missing(?! (?:an? )?editions?)"):
            self.advice = True
        # 'The best card in my deck' is one it already has.
        self.inside = bool((self.query.deck or 0) > 0 and re.search(
            r"\b(?:best|mejor(?:es)?)(?: \w+){0,3} (?:in|of|inside|from|en|de|del)\b", normalize(question))
            and not re.search(r"\b(?:for|para|add|put|include|buy|anadir|meter|poner|comprar)\b", normalize(question)))
        if self._take(LEADER):
            self.leader = self.query.leader = True
            self.labels.append("can be a commander")
        if self._take(r"(?:missing|without|no|needs?)(?: an?| the)?(?: confirmed)? editions?|unconfirmed(?: editions?)?|"
                      r"editions? to (?:check|confirm)|sin (?:confirmar|edicion)"):
            self.query.unconfirmed = True
            self.labels.append("edition to check")
        self._scope()
        if self.advice and not owned and not self.inside:
            self.query.scope = "all_cards"
        self._location()
        self._amounts()
        self._finish_and_language()
        if not self._card_name():
            self._sets()
            self._years()
            self._negations()
            for label, pattern, groups in EFFECTS:
                if self._take(pattern):
                    self.query.text += groups
                    self.labels.append(label)
            self._sort()
            self._keywords()
            self._formats()
            self._rarities()
            self._colors()
            self._types()
            self._leftovers()

    def _take(self, pattern: str) -> re.Match | None:
        match = re.search(rf"\b(?:{pattern})\b", self.text)
        if match:
            self._cut(*match.span())
        return match

    def _cut(self, start: int, end: int):
        self.text = f"{self.text[:start].rstrip()} | {self.text[end:].lstrip()}".strip()

    def _quoted(self, match: re.Match) -> str:
        if normalize(match[1]):
            self.query.words.append(match[1].strip())
            self.labels.append(f'"{match[1].strip()}"')
        return " "

    def _scope(self):
        self._take(r"(?:in|from|en|de) (?:my|mi) (?:collection|coleccion)|"
                   r"(?:that |which )?i (?:already )?(?:have|own)|que (?:ya )?tengo")
        if self._take(r"(?:that |which )?i (?:do not|dont|do nt) (?:already |yet )?(?:have|own)(?: yet)?|"
                      r"(?:am |i am |im )?missing|(?:que )?(?:aun |todavia )?no tengo|(?:que )?me faltan"):
            self.query.scope, self.query.missing = "all_cards", True
        if self._take(r"(?:that |do these |which )?exists?|ever printed|in all (?:of )?magic|"
                      r"(?:all|every) magic cards?|(?:que )?existen?|(?:de|en) todo magic"):
            self.query.scope = "all_cards"

    def _deck(self):
        word = "(?:decks?|mazos?|barajas?)"
        near = r"(?:(?:in|from|of|inside|en|de|del) )?(?:(?:the|my|el|la|mi|a) )?"
        for deck in sorted(collection.decks(self.conn), key=lambda d: -len(d["name"])):
            name = re.escape(normalize(deck["name"]))
            # A deck can be called 'Elves', so it needs the word deck, or 'in' before it.
            if name and self._take(rf"{near}{word} (?:(?:called|named|llamad[oa]|de|del) )?{name}|"
                                   rf"{near}{name} {word}|(?:in|inside|en)(?: my| mi)? {name}"):
                self.query.deck = deck["id"]
                self.labels.append(f"deck: {deck['name']}")
                return
        if self._deck_by_part_of_its_name(near, word):
            return
        any_deck = rf"(?:in|en) (?:(?:a|any|some|my|the|un|una|algun|alguna|ningun|ninguna|mi|mis) )?{word}"
        if self._take(rf"(?:that |which |que )?(?:are |is |do |does )?(?:not|arent|isnt|no|dont|doesnt)"
                      rf"(?: (?:are|is|esta|estan|esten|belong|pertenecen?))?(?: to| a)? (?:{any_deck}|any {word}|a {word})|"
                      rf"(?:without|sin)(?: a| any| un)? {word}|loose|singles|sueltas?"):
            self.query.deck = 0
            self.labels.append("singles")
        # 'Is Sol Ring in a deck?' asks about it; 'red cards in a deck' filters.
        elif not re.match(r"(?:is|are|does|do|which|what|where|esta|estan|en que|que|cual|donde)\b", self.text) \
                and self._take(any_deck):
            self.query.deck = -1
            self.labels.append("in a deck")

    def _deck_by_part_of_its_name(self, near: str, word: str) -> bool:
        """'My slivers deck' when it is called 'Slivers 2024', or a name that can only be a deck."""
        decks = [(d, normalize(d["name"])) for d in collection.decks(self.conn)]
        for match in re.finditer(rf"\b(\w{{4,}}) {word}\b|\b{word} (?:(?:de|del|of|called) )?(\w{{4,}})\b", self.text):
            part = match[1] or match[2]
            likely = [d for d, name in decks if part not in STOP and any(
                w.startswith(f) for f in _forms(part) if len(f) > 3 for w in name.split())]
            if len(likely) == 1 and self._take(rf"{near}{re.escape(match[0])}"):
                self.query.deck = likely[0]["id"]
                self.labels.append(f"deck: {likely[0]['name']}")
                return True
        for deck, name in decks:
            if (name and not all(self.words.knows(w) for w in name.split()) and not self._is_name(name)
                    and self._take(near + re.escape(name))):
                self.query.deck = deck["id"]
                self.labels.append(f"deck: {deck['name']}")
                return True
        return False

    def _location(self):
        rows = self.conn.execute("SELECT DISTINCT location FROM collection WHERE location > ''")
        for (location,) in sorted(rows, key=lambda r: -len(r[0])):
            if (key := normalize(location)) and self._take(
                    rf"(?:in|from|inside|en|de|del)(?: the| my| el| la| mi)? {re.escape(key)}"):
                self.query.location = location
                self.labels.append(f"in {location}")
                return

    def _amounts(self):
        position = 0
        while match := AMOUNT.search(self.text, position):
            found = match.groupdict()
            unit = found["unit"] or found["unit2"] or found["unit3"] or found["lead"]
            if not unit:
                position = match.end()
                continue
            field = next(name for name, pattern in FIELDS if re.fullmatch(pattern, unit))

            def number(*keys):
                value = next((found[k] for k in keys if found[k] is not None), None)
                if value is None:
                    return None
                return float(WORD_NUMBERS.get(value, value) if value in WORD_NUMBERS else value.replace("p", "."))

            low, high = number("low", "ge", "ge2", "eq"), number("high", "le", "le2", "eq")
            name = field.replace("_", " ") + (" in euros" if field == "price" else "")
            if (value := number("lt")) is not None:
                high, label = value - 0.001, f"{name} under {value:g}"
            elif (value := number("gt")) is not None:
                low, label = value + 0.001, f"{name} over {value:g}"
            elif low is None:
                label = f"{name} {high:g} or less"
            elif high is None:
                label = f"{name} {low:g} or more"
            else:
                label = f"{name} {low:g}" + (f" to {high:g}" if high != low else "")
            setattr(self.query, f"{field}_min", low)
            setattr(self.query, f"{field}_max", high)
            if field == "price":
                if re.search(r"dollar|dolar|usd", match[0]):
                    self.notes.append("I can only compare prices in euros, so I read the amount as euros.")
            self.labels.append(label)
            self._cut(*match.span())
            position = 0

    def _finish_and_language(self):
        for finish, pattern in (("nonfoil", r"(?:non|not|no) ?foils?|sin foil"), ("etched", "etched"),
                                ("foil", "foils?")):
            if self._take(pattern):
                self.query.finish = finish
                self.labels.append(finish)
                break
        for code, name, pattern in (("es", "in Spanish", r"(?:in |en )?(?:spanish|espanol)"),
                                    ("en", "in English", r"(?:in |en )?(?:english|ingles)")):
            if self._take(pattern):
                self.query.language = code
                self.labels.append(name)
                break

    def _card_name(self) -> bool:
        """When the rest of the question is exactly a card name, that is what they want."""
        words = self.text.replace("|", " ").split()
        while words and words[0] in STOP:
            # 'The One Ring' starts with words that otherwise mean nothing.
            if self._is_name(" ".join(words)):
                break
            words.pop(0)
        while words and words[-1] in STOP and not self._is_name(" ".join(words)):
            words.pop()
        phrase = " ".join(words)
        for form in dict.fromkeys((phrase, phrase.removesuffix("s"))):
            if form and self._is_name(form):
                if all(self.words.knows(w) for w in words):
                    self.whole_name = form  # 'Red dragons': only a name if nothing else fits.
                    return False
                self._use_name(form)
                return True
        return False

    def _is_name(self, phrase: str) -> bool:
        return self.conn.execute("SELECT 1 FROM names WHERE norm = ?", (phrase,)).fetchone() is not None

    def _use_name(self, name: str):
        self.query.name = name
        self.labels.append(f'"{name}"')

    def _sets(self):
        words = self.text.split()
        best: tuple[int, int, list[str]] | None = None
        for start in range(len(words)):
            for end in range(min(len(words), start + 7), start, -1):
                phrase = words[start:end]
                if (phrase[0] in STOP and phrase[0] != "the" or "|" in phrase
                        or len(phrase) == 1 and re.fullmatch(r"(?:19|20)\d\d", phrase[0])):
                    continue
                before = " ".join(words[max(0, start - 3):start])
                after = words[end] if end < len(words) else ""
                explicit = re.fullmatch(EDITION, after) or re.search(
                    rf"\b(?:{EDITION})(?: (?:of|de|del|called|llamada))?(?: (?:the|la|el|los|las))?$", before)
                marked = re.search(rf"\b(?:{MARKERS})(?: (?:the|la|el|los|las))?$", before)
                text = " ".join(phrase)
                if all(self.words.knows(w) for w in phrase) and not (explicit and phrase[0] not in STOP):
                    continue
                codes = self.words.sets_with(text) if explicit or marked or text in self.words.set_names else []
                if explicit and not codes:
                    codes = [code for code, _ in self.words.sets if code == text]
                if codes and (best is None or end - start > best[1] - best[0]):
                    best = (start, end, codes)
        if best:
            start, end, codes = best
            phrase = " ".join(words[start:end])
            self.query.sets = codes
            self.labels.append(f"edition: {phrase}")
            rest = [w for w in words[end:] if w not in codes]  # 'Warhammer 40k': 40k is its code.
            self.text = " ".join([*words[:start], "|", *rest])

    def _years(self):
        year = r"((?:19|20)\d\d)"
        if m := self._take(rf"(?:before|antes de|antes del) {year}"):
            self.query.released_to = f"{int(m[1]) - 1}-12-31"
            self.labels.append(f"before {m[1]}")
        elif m := self._take(rf"(?:after|despues de|despues del) {year}"):
            self.query.released_from = f"{int(m[1]) + 1}-01-01"
            self.labels.append(f"after {m[1]}")
        elif m := self._take(rf"(?:since|desde) {year}"):
            self.query.released_from = f"{m[1]}-01-01"
            self.labels.append(f"since {m[1]}")
        elif m := self._take(year):
            self.query.released_from, self.query.released_to = f"{m[1]}-01-01", f"{m[1]}-12-31"
            self.labels.append(f"from {m[1]}")

    def _negations(self):
        """Turns every way of saying no into 'non', which goes right before the word."""
        self.text = re.sub(
            r"\b(?:that |which |que )?(?:are not|is not|arent|isnt|not|without|except|excluding|"
            r"(?:do|does) ?n[o]?t have|no sean?|no tengan?|no tienen?|no son|sin|excepto|menos|no|non)\b"
            r"(?: (?:a|an|any|un|una|the|de color))?", "non", self.text)
        # 'nonblue', 'noncreature'
        self.text = re.sub(r"\bnon(\w{3,})\b", lambda m: f"non {m[1]}" if self.words.knows(m[1]) else m[0], self.text)

    def _sort(self):
        for sort, pattern in SORTS:
            if self._take(rf"(?:the )?(?:{pattern})"):
                self.query.sort = sort
                self.labels.append(SORT_NAMES[sort])
                return

    def _formats(self):
        if m := self._take(rf"(?:legal(?:es)? )?(?:in|for|en|para) (?P<f>{'|'.join(FORMATS)}|estandar)|"
                           rf"(?P<g>{'|'.join(FORMATS[:-1])}|estandar)(?: legal)?"):
            name = m["f"] or m["g"]
            self.query.format = "standard" if name == "estandar" else name
            self.labels.append(f"legal in {self.query.format}")

    def _rarities(self):
        for rarity, pattern in RARITIES:
            if self._take(pattern):
                self.query.rarities.append(rarity)
        if self.query.rarities:
            self.labels.append(" or ".join(self.query.rarities))

    def _groups(self, tokens: list[str], found: dict[int, str], single=()) -> list[list[str]]:
        """'Elves and goblins' is one group of two; 'artifact creatures', two groups of one."""
        groups, last = [], None
        for i in sorted(found):
            between = set(tokens[last + 1:i]) if last is not None else set()
            if (between & JOINERS and between <= JOINERS | {"|"}
                    and found[i] not in single and found[last] not in single):
                groups[-1].append(found[i])
            else:
                groups.append([found[i]])
            last = i
        return groups

    def _pick(self, lookup) -> tuple[list[str], dict[int, str], list[str]]:
        """Takes the words `lookup` knows, apart from those that follow 'non'."""
        tokens, found, excluded = self.text.split(), {}, []
        before = tokens[:]
        for i, token in enumerate(before):
            if token != "|" and (value := lookup(token)):
                if i and before[i - 1] == "non":
                    excluded.append(value)
                    tokens[i - 1] = "|"
                else:
                    found[i] = value
                tokens[i] = "|"
        self.text = " ".join(tokens)
        return before, found, excluded

    def _keywords(self):
        lookup = {k: v for k, v in (self.words.keywords | KEYWORD_WORDS).items() if not self.words.type(k)}
        # Join 'first strike' into one token, so that it can be handled like the others.
        for key in sorted((k for k in lookup if " " in k), key=len, reverse=True):
            joined = key.replace(" ", "_")
            self.text = re.sub(rf"\b{re.escape(key)}\b", joined, self.text)
            lookup[joined] = lookup[key]
        tokens, found, excluded = self._pick(lookup.get)
        # Someone who asks for 'flying and vigilance' wants both.
        for group, positions in self._keyword_groups(tokens, found):
            self.query.keywords.append(group)
            self.labels.append(" or ".join(group))
        self.query.exclude_keywords = excluded
        self.labels += [f"without {k}" for k in excluded]

    def _keyword_groups(self, tokens, found):
        groups, last = [], None
        for i in sorted(found):
            if last is not None and i - last == 2 and tokens[last + 1] in ("or", "o", "u"):
                groups[-1][0].append(found[i])
            else:
                groups.append(([found[i]], i))
            last = i
        return groups

    def _colors(self):
        query = self.query
        if self._take("colorless|incolor[oa]s?"):
            query.color_match = "exactly"
            self.labels.append("colorless")
            return
        if self._take("multi ?colou?r(?:ed|es)?|gold"):
            query.multicolor = True
            self.labels.append("multicolor")
        # 'monoblue', 'only blue'
        self.text = re.sub(r"\bmono(?=\w{3})", "mono ", self.text)
        tokens, found, excluded = self._pick(
            lambda w: next((COLORS[f] for f in _forms(w) if f in COLORS), None))
        query.exclude_colors = excluded
        self.labels += [f"not {COLOR_NAMES[c]}" for c in excluded]
        if not found:
            return
        query.colors = list(dict.fromkeys(found.values()))
        first, last = min(found), max(found)
        joiner = " and "
        if {"or", "o", "u"} & set(tokens[first:last]):
            query.color_match, joiner = "any", " or "
        elif first and tokens[first - 1] in ("mono", "only", "just", "solo", "solamente"):
            query.color_match = "exactly"
            self.text = re.sub(r"\bmono\b", "|", self.text)
        only = "only " if query.color_match == "exactly" else ""
        self.labels.append(only + joiner.join(COLOR_NAMES[c] for c in query.colors))

    def _types(self):
        tokens, found, excluded = self._pick(self.words.type)
        for group in self._groups(tokens, found, single=("Legendary", "Basic", "Snow", "Token")):
            self.query.types.append(group)
            self.labels.append(" or ".join(group))
        self.query.exclude_types = excluded
        self.labels += [f"not {t}" for t in excluded]

    def _leftovers(self):
        for chunk in self.text.split("|"):
            phrase: list[str] = []
            for word in [*chunk.split(), "and"]:
                if word not in STOP:
                    phrase.append(word)
                    continue
                if phrase and not self._look_up(" ".join(phrase)) and len(phrase) > 1:
                    for single in phrase:
                        self._look_up(single)
                        # Only words that match nothing on their own are reported.
                    self.ignored = [w for w in self.ignored if " " not in w]
                phrase = []

    def _look_up(self, phrase: str) -> bool:
        for form in _forms(phrase):
            probe = CardQuery(scope="all_cards", words=[form])
            if len(form) > 2 and matches_any(self.conn, probe):
                self.query.words.append(form)
                self.labels.append(f'"{form}"')
                return True
        self.ignored.append(phrase)
        return False


def _count(number: int, word: str) -> str:
    return f"{number:,} {word}{'' if number == 1 else 's'}"


def _list_decks(conn: sqlite3.Connection) -> str:
    decks = collection.decks(conn)
    if not decks:
        return "You have no decks yet. You can create one when you add or edit a card."
    lines = [f"{d['name']}: {_count(d['cards'], 'card')}, {d['eur']:,.2f} euros" for d in decks]
    return "\n".join([f"You have {_count(len(decks), 'deck')}.", *lines])


def _advise(conn: sqlite3.Connection, reader: Reader) -> dict:
    """The most played cards that suit what they ask about."""
    query = reader.query
    deck = next((d["name"] for d in collection.decks(conn) if d["id"] == query.deck), None)
    about = deck or (query.name and reader.labels[-1].strip('"').title())
    filters = [label for label in reader.labels if not label.startswith(("deck: ", '"'))] if about else reader.labels
    wanted = filters + ([] if reader.inside else replies.suit(conn, query, bool(filters)))
    if not wanted and not reader.inside:
        return {"text": "Tell me what for: a deck, a creature type or a card. For example: "
                        "what can I add to my Elves deck?", "groups": []}
    if query.sort == "name":
        query.sort = "played"
    query.format = query.format or "commander"
    query.exclude_types.append("Basic")
    result = find(conn, query)
    groups = [{"title": "Suggestions", **result}] if result["total"] else []
    if query.theme and query.identity and result["total"] < FEW:  # Small tribes run out of cards.
        others = find(conn, query.model_copy(update={"theme": ""}))
        if others["total"] > result["total"]:
            groups.append({"title": "Popular in these colors", **others})
    if not groups:
        return {"text": f"I found nothing to suggest. I searched for: {', '.join(wanted)}.", "groups": []}
    known = conn.execute("SELECT 1 FROM cards WHERE played != '' LIMIT 1").fetchone()
    order = "the most played in Commander" if known else "cards that fit"
    if reader.inside:
        text = f"These are {order if known else 'the cards'} in {deck}{': ' + ', '.join(wanted) if wanted else ''}."
        groups[0]["title"] = deck
    else:
        text = f"{f'For {about}, these' if about else 'These'} are {order}: {', '.join(wanted)}."
    if not known:
        text += " I will sort them by popularity when the card data has been updated."
    if query.scope == "collection" and not reader.inside:
        text = f"From the cards you own. {text}"
    return {"text": " ".join([text, *reader.notes]), "groups": groups}


def answer(conn: sqlite3.Connection, question: str) -> dict:
    asked = normalize(question)
    if replies.HELLO.fullmatch(asked):
        return {"text": replies.help_text(conn), "groups": []}
    reader = Reader(conn, question)
    if replies.CUT.search(asked) and not reader.query.name:
        return replies.cut(conn, reader.query.deck if (reader.query.deck or 0) > 0 else None)
    if reader.ignored:  # Perhaps a typing mistake: 'vigilence', 'creaturs'.
        known = reader.words.spellings()
        fixes = {w: close[0] for w in reader.ignored if (close := get_close_matches(w, known, 1, 0.8))}
        if fixes:
            corrected = " ".join(fixes.get(normalize(w), w) for w in question.split())
            reader = Reader(conn, corrected)
            reader.notes += [f"I read {wrong} as {right}." for wrong, right in fixes.items()]
    query, notes = reader.query, reader.notes
    if reader.advice:
        if reader.ignored:
            notes.append("I did not understand: " + ", ".join(reader.ignored) + ".")
        return _advise(conn, reader)
    if reader.leader and (query.deck or re.search(r"\b(?:who|quien|my commanders?|mis? comandantes?)\b", asked)):
        return replies.commanders(conn, query.deck or None)
    if not reader.labels and not reader.ignored and re.search(r"\b(?:decks|mazos|barajas)\b", asked):
        return {"text": _list_decks(conn), "groups": []}
    if reader.ignored:
        notes.append("I did not understand: " + ", ".join(reader.ignored) + ".")
        if not reader.labels:
            return {"text": " ".join(notes) + " Try a type, color, ability, edition, cost or card name.",
                    "groups": []}

    result = find(conn, query)
    if (not result["total"] and reader.whole_name
            and not find(conn, query.model_copy(update={"scope": "all_cards"}))["total"]):
        query = CardQuery(scope=query.scope, missing=query.missing, name=reader.whole_name)
        reader.labels = [f'"{reader.whole_name}"']
        result = find(conn, query)
    wanted = ", ".join(reader.labels) or "every card"
    groups = [{"title": "Your collection" if query.scope == "collection" else "All Magic cards", **result}]
    if result["total"]:
        found = _count(result["copies"], "card") if query.scope == "collection" else _count(result["total"], "card")
        text = f"{found} found. I searched for: {wanted}."
        about = f" I searched for: {wanted}." if reader.labels else ""
        one = None
        if query.sort in SORT_NAMES and query.scope == "collection" and not re.search(r"\b(?:cards|cartas|cuales|are|all)\b", asked):
            others = [label for label in reader.labels if label != SORT_NAMES[query.sort]]
            one = replies.superlative(result, query.sort, others)
        if one:
            return {"text": " ".join([one, *notes]), "groups": groups}
        if re.search(r"\b(?:how much|total value|what is my collection worth|cuanto (?:vale|valen|cuesta|cuestan))\b", asked):
            text = f"{found} worth {result['eur']:,.2f} euros in total.{about}"
        elif re.search(rf"\b(?:{HOW_MANY})\b", asked):
            different = f", {result['different']:,} different" if result["copies"] > result["different"] else ""
            text = f"You have {found}{different}.{about}" if query.scope == "collection" else f"There are {found}.{about}"
    else:
        text, groups = f"No cards found. I searched for: {wanted}.", []
        # Location, finish and language only mean something for cards that are owned.
        if query.scope == "collection" and not (
                query.location or query.finish or query.language or query.unconfirmed or query.deck is not None):
            text = f"You have none of these. I searched for: {wanted}."
            others = find(conn, query.model_copy(update={"scope": "all_cards"}))
            if reader.labels and others["total"]:
                text += " These are the ones that exist."
                groups = [{"title": "All Magic cards", **others}]
            elif len(query.words) > 2:  # A sentence, and not a list of filters.
                return {"text": replies.help_text(conn, "I did not understand that question. I can answer ones like:"),
                        "groups": []}
    if query.scope == "collection" and any(p["name"] for p in result["places"]):
        text += "\n" + ", ".join(
            f"{p['cards']:,} in {p['name']}" if p["name"] else _count(p['cards'], 'single')
            for p in result["places"]) + "."
    return {"text": " ".join([text, *notes]), "groups": groups}
