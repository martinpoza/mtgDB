import re
import unicodedata


def normalize(text: str) -> str:
    """Lowercase without accents or punctuation, so 'Relampago' finds 'Relámpago'."""
    text = text.lower().replace("æ", "ae").replace("œ", "oe")
    text = unicodedata.normalize("NFKD", text)
    text = "".join(c for c in text if not unicodedata.combining(c))
    text = re.sub(r"['’]", "", text)
    return " ".join(re.sub(r"[^\w]+", " ", text).split())
