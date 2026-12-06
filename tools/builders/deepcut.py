"""Deep Cut builder.

Source: data/deepcut/*.json, one file per domain:

    {"domain": "science",
     "prompts": [{"id": "planets", "q": "Name a planet in the Solar System",
                  "a": [["Earth", 4], ["Jupiter", 30, "jove"], ...]}]}

Each answer row is [display form, points 1-100, alias, alias, ...]. Points are authored:
low = the answer most people reach for first, high = correct but rarely thought of.
A prompt may also carry "x": ["Gambia", ...] - wrong answers that sit one typo away from a
right one and must never be accepted by the page's typo tolerance.

Output: one puzzle per day, seven prompts from seven different domains:

    {"prompts": [{"id": ..., "domain": ..., "q": ..., "a": [[display, points, [keys...]], ...], "x": [keys...]}]}

where keys are the normalised strings the page compares typed answers against
(normalise() here must stay in step with dcNorm() in games/deepcut/game.js).

Scheduling runs in rounds. Inside a round every prompt in the bank is used at most once and
no prompt comes back before the round is over; a day never holds two prompts of one domain.
When the bank size is not a multiple of seven the few prompts left over at the end of a round
simply sit that round out (a different handful each time).
"""
import json
import random
import re
import unicodedata

SEED = 20260107
PER_DAY = 7
ROUNDS = 9
MIN_DAYS = 120
MIN_ANSWERS = 5
MAX_ANSWERS = 60

_SPECIAL = {
    u"ß": "ss", u"æ": "ae", u"œ": "oe", u"ø": "o", u"đ": "d",
    u"ł": "l", u"þ": "th", u"ð": "d", u"ı": "i",
}
_ARTICLES = ("the", "a", "an")


def normalise(text):
    """Lower-case, strip accents and punctuation, drop a leading article, remove spaces."""
    s = unicodedata.normalize("NFD", text.lower())
    s = "".join(_SPECIAL.get(ch, ch) for ch in s if unicodedata.category(ch) != "Mn")
    s = s.replace("&", " and ")
    s = re.sub(u"['’‘`´]", "", s)
    words = [w for w in re.split(r"[^a-z0-9]+", s) if w]
    if len(words) > 1 and words[0] in _ARTICLES:
        words = words[1:]
    return "".join(words)


def _words(text):
    """The words of a phrase, each normalised the way answers are, with a leading article dropped."""
    s = unicodedata.normalize("NFD", text.lower())
    s = "".join(_SPECIAL.get(ch, ch) for ch in s if unicodedata.category(ch) != "Mn")
    s = re.sub(u"['’‘`´]", "", s.replace("&", " and "))
    words = [w for w in re.split(r"[^a-z0-9]+", s) if w]
    if len(words) > 1 and words[0] in _ARTICLES:
        words = words[1:]
    return words


def _singular(word):
    return word[:-1] if len(word) > 3 and word.endswith("s") else word


def leaked(question, forms):
    """The first answer form that can be read straight out of the prompt text, or None."""
    q = [_singular(w) for w in _words(question)]
    for form in forms:
        f = [_singular(w) for w in _words(form)]
        if not f or (len(f) == 1 and len(f[0]) < 2 and not f[0].isdigit()):
            continue
        for i in range(len(q) - len(f) + 1):
            if q[i:i + len(f)] == f:
                return form
    return None


def _fail(msg):
    raise SystemExit("deepcut: " + msg)


def load_bank(data_dir):
    files = sorted(p for p in data_dir.glob("*.json"))
    if not files:
        _fail("no JSON files in %s" % data_dir)
    bank = []
    seen_ids = {}
    seen_q = {}
    for path in files:
        try:
            doc = json.loads(path.read_text(encoding="utf-8"))
        except ValueError as exc:
            _fail("%s is not valid JSON: %s" % (path.name, exc))
        domain = doc.get("domain")
        if not isinstance(domain, str) or not domain:
            _fail("%s: missing \"domain\"" % path.name)
        for raw in doc.get("prompts", []):
            pid = raw.get("id")
            where = "%s/%s" % (path.name, pid)
            if not isinstance(pid, str) or not re.match(r"^[a-z0-9-]+$", pid):
                _fail("%s: bad prompt id" % where)
            if pid in seen_ids:
                _fail("duplicate prompt id %r (%s and %s)" % (pid, seen_ids[pid], path.name))
            seen_ids[pid] = path.name
            q = raw.get("q")
            if not isinstance(q, str) or len(q.strip()) < 8:
                _fail("%s: missing prompt text" % where)
            if q in seen_q:
                _fail("%s: same prompt text as %s" % (where, seen_q[q]))
            seen_q[q] = pid
            rows = raw.get("a")
            if not isinstance(rows, list) or not (MIN_ANSWERS <= len(rows) <= MAX_ANSWERS):
                _fail("%s: needs %d-%d answers, has %s" % (where, MIN_ANSWERS, MAX_ANSWERS, len(rows) if isinstance(rows, list) else "none"))
            owner = {}
            answers = []
            for row in rows:
                if not isinstance(row, list) or len(row) < 2 or not isinstance(row[0], str):
                    _fail("%s: malformed answer row %r" % (where, row))
                display, points = row[0], row[1]
                if isinstance(points, bool) or not isinstance(points, int) or not (1 <= points <= 100):
                    _fail("%s: %r has points %r (must be an integer 1-100)" % (where, display, points))
                keys = []
                for form in [display] + list(row[2:]):
                    if not isinstance(form, str):
                        _fail("%s: non-text alias under %r" % (where, display))
                    key = normalise(form)
                    if not key:
                        _fail("%s: alias %r of %r normalises to nothing" % (where, form, display))
                    if key in owner and owner[key] != display:
                        _fail("%s: %r (from %r) collides between %r and %r" % (where, key, form, owner[key], display))
                    if key not in owner:
                        owner[key] = display
                        keys.append(key)
                answers.append([display, points, keys])
            # a prompt must not hand over one of its own answers
            for row in rows:
                hit = leaked(q, [f for f in [row[0]] + list(row[2:])])
                if hit:
                    _fail("%s: the prompt text contains its own answer %r; reword the prompt" % (where, hit))
            # optional "x": near-miss wrong answers that the typo tolerance must never accept
            rejects = []
            for form in raw.get("x", []):
                key = normalise(form) if isinstance(form, str) else ""
                if not key:
                    _fail("%s: bad entry in \"x\"" % where)
                if key in owner:
                    _fail("%s: %r is both an answer and a reject" % (where, form))
                rejects.append(key)
            pts = [a[1] for a in answers]
            if min(pts) > 20 or max(pts) < 80:
                _fail("%s: points should span the scale (lowest %d, highest %d)" % (where, min(pts), max(pts)))
            answers.sort(key=lambda a: (a[1], a[0]))
            entry = {"id": pid, "domain": domain, "q": q.strip(), "a": answers}
            if rejects:
                entry["x"] = rejects
            bank.append(entry)
    return bank


def schedule(bank, rng):
    """Return a list of days, each a list of PER_DAY prompts from distinct domains."""
    domains = sorted(set(p["domain"] for p in bank))
    if len(domains) < PER_DAY:
        _fail("need at least %d domains, have %d" % (PER_DAY, len(domains)))
    days_per_round = len(bank) // PER_DAY
    biggest = max(sum(1 for p in bank if p["domain"] == d) for d in domains)
    if biggest > days_per_round:
        _fail("a domain has %d prompts but a round is only %d days; add prompts elsewhere" % (biggest, days_per_round))
    days = []
    sat_out = set()
    recent = set()
    for _ in range(ROUNDS):
        pools = {}
        for d in domains:
            items = [p for p in bank if p["domain"] == d]
            rng.shuffle(items)
            # prompts that sat the last round out go first so they are certain to play this time
            # and prompts from the last few days go to the back so they do not return straight away
            items.sort(key=lambda p: 0 if p["id"] in sat_out else (2 if p["id"] in recent else 1))
            pools[d] = items
        for _day in range(days_per_round):
            order = domains[:]
            rng.shuffle(order)
            # fullest domains first: keeps the round feasible down to its last day
            order.sort(key=lambda d: -len(pools[d]))
            picked = [pools[d].pop(0) for d in order[:PER_DAY] if pools[d]]
            if len(picked) != PER_DAY:
                _fail("could not fill a day (domains too uneven)")
            rng.shuffle(picked)
            days.append(picked)
        sat_out = set(p["id"] for d in domains for p in pools[d])
        recent = set(p["id"] for day in days[-4:] for p in day)
    return days, days_per_round


def build(data_dir, out_dir):
    bank = load_bank(data_dir)
    if len(bank) < PER_DAY:
        _fail("bank too small")
    rng = random.Random(SEED)
    days, per_round = schedule(bank, rng)
    if len(days) < MIN_DAYS:
        _fail("only %d days from %d prompts; raise ROUNDS" % (len(days), len(bank)))
    # self-check the promises made in the docstring
    for n, day in enumerate(days):
        if len(set(p["domain"] for p in day)) != PER_DAY:
            _fail("day %d repeats a domain" % n)
    for r in range(0, len(days), per_round):
        ids = [p["id"] for day in days[r:r + per_round] for p in day]
        if len(ids) != len(set(ids)):
            _fail("a prompt repeats inside the round starting at day %d" % r)
    seen_at = {}
    for n, day in enumerate(days):
        for p in day:
            if p["id"] in seen_at and n - seen_at[p["id"]] < 4:
                _fail("prompt %s returns after only %d days" % (p["id"], n - seen_at[p["id"]]))
            seen_at[p["id"]] = n
    return [{"prompts": day} for day in days]
