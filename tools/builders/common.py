"""Helpers shared by the builders."""


def write_if_changed(path, text, encoding="utf-8"):
    """Write text only when it differs from what is on disk.

    Rewriting identical files makes sync tools (iCloud, Dropbox) create conflict
    copies and adds noise to git, so builders use this for their static outputs.
    """
    if path.exists() and path.read_text(encoding=encoding) == text:
        return False
    path.write_text(text, encoding=encoding)
    return True
