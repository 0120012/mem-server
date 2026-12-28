import tomllib
from pathlib import Path
from pydantic import BaseModel, ConfigDict, Field
import threading

CONFIG_PATH = Path(__file__).resolve().parent.parent / "config.toml"


class ConfigLoader:
    def __init__(self):
        self._lock = threading.Lock()
        self._cached_sig = ""
        self.config = None

    def load(self):
        with self._lock:
            unchanged = self.check_config_stat()
            if unchanged is None or unchanged:
                return

            self.load_config()


    def check_config_stat(self):
        path = CONFIG_PATH
        try:
            if not path.is_file():
                return None
            if not path.read_text(encoding="utf-8").strip():
                return None

            stat = path.stat()
            sig = (stat.st_mtime_ns, stat.st_size)
            return self._cached_sig == sig
        except (OSError, UnicodeError):
            return None



    def load_config(self):
        with CONFIG_PATH.open("rb") as f:
            self.config = tomllib.load(f)
            stat = CONFIG_PATH.stat()
            self._cached_sig = (stat.st_mtime_ns, stat.st_size)




class Config(BaseModel):
    pass


loader = ConfigLoader()