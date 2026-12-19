"""Read Windows process counters of one already isolated Pilot. No launch, file I/O or sampling agent."""
import argparse
import ctypes as c
from ctypes import wintypes as w
from dataclasses import dataclass
import json
import math
import ntpath
import statistics
import time

PILOT = "tarkov-pve-pilot.exe"
WEBVIEW = "msedgewebview2.exe"


class InvalidSample(Exception):
    pass


@dataclass(frozen=True)
class Process:
    pid: int
    parent: int
    name: str


@dataclass(frozen=True)
class Counters:
    born: int
    exe: str
    ws: int
    private: int
    cpu: int


def subtree(rows, pid):
    roots = [p for p in rows if p.name.lower() == PILOT]
    if len(roots) != 1 or roots[0].pid != pid:
        raise InvalidSample("Нужен единственный экземпляр Pilot с указанным PID")
    selected = {pid: roots[0]}
    children = {}
    for row in rows:
        children.setdefault(row.parent, []).append(row)
    todo = [pid]
    while todo:
        parent = todo.pop()
        for row in children.get(parent, []):
            if row.pid in selected or row.name.lower() != WEBVIEW:
                raise InvalidSample("Неоднозначное дерево процессов Pilot")
            selected[row.pid] = row
            todo.append(row.pid)
    if len(selected) < 2:
        raise InvalidSample("Нет дочерних процессов WebView2")
    return selected


def capture(pid, exe, snapshot, read, previous=None):
    try:
        tree = subtree(snapshot(), pid)
        counters = {}
        for key, proc in tree.items():
            item = read(key)
            if key == pid:
                if ntpath.normcase(item.exe) != ntpath.normcase(exe):
                    raise InvalidSample("Путь к Pilot не совпадает")
                if previous and previous[pid].born != item.born:
                    raise InvalidSample("PID Pilot использован повторно")
            elif ntpath.basename(item.exe).lower() != WEBVIEW or item.born < counters[proc.parent].born:
                raise InvalidSample("Не подтверждена связь WebView2 с родителем")
            counters[key] = item
        if subtree(snapshot(), pid) != tree or any(read(k).born != v.born for k, v in counters.items()):
            raise InvalidSample("Состав дерева изменился во время отсчёта")
        return counters
    except OSError as error:
        raise InvalidSample(f"Нет доступа к счётчикам Windows ({error})") from error


def totals(counters, previous=None):
    cpu_ms = None
    if previous and previous.keys() == counters.keys() and all(
            previous[k].born == v.born and v.cpu >= previous[k].cpu for k, v in counters.items()):
        cpu_ms = sum(v.cpu - previous[k].cpu for k, v in counters.items()) / 10_000
    return {"wsMiB": sum(v.ws for v in counters.values()) / 2**20,
            "privateMiB": sum(v.private for v in counters.values()) / 2**20, "cpuMs": cpu_ms}


def statistics_for(values):
    values = sorted(values)
    return {"median": statistics.median(values), "p95": values[math.ceil(len(values) * .95) - 1], "max": values[-1]}


class ProcessEntry(c.Structure):
    _fields_ = [
        ("size", w.DWORD), ("usage", w.DWORD), ("pid", w.DWORD), ("heap", c.c_size_t),
        ("module", w.DWORD), ("threads", w.DWORD), ("parent", w.DWORD),
        ("priority", w.LONG), ("flags", w.DWORD), ("name", w.WCHAR * 260),
    ]


class MemoryCountersEx(c.Structure):
    _fields_ = [("cb", w.DWORD), ("faults", w.DWORD)] + [(name, c.c_size_t) for name in (
        "peakWS", "workingSetSize", "peakPaged", "paged", "peakNonPaged", "nonPaged",
        "pagefile", "peakPagefile", "privateUsage")]


class Windows:
    def __init__(self):
        lib = c.WinDLL("kernel32", use_last_error=True)

        def bind(name, result, *args):
            func = getattr(lib, name)
            func.restype = result
            func.argtypes = args
            return func

        self.open = bind("OpenProcess", w.HANDLE, w.DWORD, w.BOOL, w.DWORD)
        self.close = bind("CloseHandle", w.BOOL, w.HANDLE)
        self.listing = bind("CreateToolhelp32Snapshot", w.HANDLE, w.DWORD, w.DWORD)
        self.first = bind("Process32FirstW", w.BOOL, w.HANDLE, c.POINTER(ProcessEntry))
        self.next = bind("Process32NextW", w.BOOL, w.HANDLE, c.POINTER(ProcessEntry))
        self.image = bind("QueryFullProcessImageNameW", w.BOOL, w.HANDLE, w.DWORD, w.LPWSTR, c.POINTER(w.DWORD))
        self.times = bind("GetProcessTimes", w.BOOL, w.HANDLE, *([c.POINTER(w.FILETIME)] * 4))
        self.memory = bind("K32GetProcessMemoryInfo", w.BOOL, w.HANDLE, c.POINTER(MemoryCountersEx), w.DWORD)

    def snapshot(self):
        handle = self.listing(2, 0)  # TH32CS_SNAPPROCESS
        if handle == c.c_void_p(-1).value:
            raise c.WinError(c.get_last_error())
        try:
            entry = ProcessEntry(c.sizeof(ProcessEntry))
            rows = []
            ok = self.first(handle, c.byref(entry))
            while ok:
                rows.append(Process(entry.pid, entry.parent, entry.name))
                ok = self.next(handle, c.byref(entry))
            if c.get_last_error() != 18:  # ERROR_NO_MORE_FILES
                raise c.WinError(c.get_last_error())
            return rows
        finally:
            self.close(handle)

    def read(self, pid):
        handle = self.open(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not handle:
            raise c.WinError(c.get_last_error())
        try:
            path = c.create_unicode_buffer(32768)
            length = w.DWORD(len(path))
            stamps = [w.FILETIME() for _ in range(4)]
            memory = MemoryCountersEx(c.sizeof(MemoryCountersEx))
            if not (self.image(handle, 0, path, c.byref(length))
                    and self.times(handle, *(c.byref(t) for t in stamps))
                    and self.memory(handle, c.byref(memory), memory.cb)):
                raise c.WinError(c.get_last_error())
            born, exit_time, kernel, user = [(t.dwHighDateTime << 32) | t.dwLowDateTime for t in stamps]
            if exit_time:
                raise InvalidSample("Процесс уже завершён")
            return Counters(born, path.value, memory.workingSetSize, memory.privateUsage, kernel + user)
        finally:
            self.close(handle)


def main():
    parser = argparse.ArgumentParser(description="Счётчики уже запущенного Pilot только в изолированной среде")
    parser.add_argument("--pid", type=int, required=True)
    parser.add_argument("--exe", required=True, help="Абсолютный путь к измеряемому exe")
    parser.add_argument("--warmup", type=int, default=30)
    parser.add_argument("--samples", type=int, default=30)
    args = parser.parse_args()
    if (not ntpath.isabs(args.exe) or ntpath.basename(args.exe).lower() != PILOT
            or args.pid <= 0 or args.warmup < 0 or args.samples <= 0):
        parser.error("Проверьте путь, PID и длительность")
    win = Windows()
    try:
        identity = capture(args.pid, args.exe, win.snapshot, win.read)
        previous = None
        rows = []
        start = time.monotonic() + args.warmup
        for index in range(args.samples):
            time.sleep(max(0, start + index - time.monotonic()))
            current = capture(args.pid, args.exe, win.snapshot, win.read, previous or identity)
            row = totals(current, previous)
            rows.append(row)
            print(json.dumps({"sec": round(time.monotonic() - start, 3), **row,
                              "processes": {k: [v.born, v.ws, v.private] for k, v in current.items()}}), flush=True)
            previous = current
        print(json.dumps({key: statistics_for([r[key] for r in rows]) for key in ("wsMiB", "privateMiB")}))
    except InvalidSample as error:
        parser.error(f"Серия недействительна. {error}")


if __name__ == "__main__":
    main()
