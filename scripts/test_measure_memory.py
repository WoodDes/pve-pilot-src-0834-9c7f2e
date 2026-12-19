"""Synthetic process trees only. Never launch Pilot or query a live process."""
import unittest
from dataclasses import replace

from measure_memory import Counters, InvalidSample, Process, capture, statistics_for, totals


class MemoryTests(unittest.TestCase):
    def setUp(self):
        self.exe = r"C:\isolated\tarkov-pve-pilot.exe"
        self.web = r"C:\runtime\msedgewebview2.exe"
        self.rows = [
            Process(11, 10, "msedgewebview2.exe"),
            Process(12, 11, "msedgewebview2.exe"),
            Process(10, 1, "TARKOV-PVE-PILOT.EXE"),
            Process(99, 3, "msedgewebview2.exe"),
        ]
        self.values = {
            10: Counters(10, self.exe, 1 << 20, 2 << 20, 90000),
            11: Counters(12, self.web, 2 << 20, 4 << 20, 10000),
            12: Counters(13, self.web, 3 << 20, 6 << 20, 20000),
        }

    def read(self, previous=None):
        return capture(10, self.exe, lambda: self.rows, self.values.__getitem__, previous)

    def test_exact_subtree_and_cpu_deltas(self):
        before = self.read()
        self.assertEqual(set(before), {10, 11, 12})
        self.assertEqual(totals(before), {"wsMiB": 6, "privateMiB": 12, "cpuMs": None})
        self.values[11] = replace(self.values[11], cpu=30000)
        self.assertEqual(totals(self.read(before), before)["cpuMs"], 2)
        self.rows.pop(1)
        self.assertIsNone(totals(self.read(before), before)["cpuMs"])

    def test_reject_wrong_path_duplicate_pilot_and_ambiguous_parent(self):
        self.assertRaises(InvalidSample, capture, 10, r"D:\tarkov-pve-pilot.exe",
                          lambda: self.rows, self.values.__getitem__)
        self.rows.append(Process(30, 1, "tarkov-pve-pilot.exe"))
        self.assertRaises(InvalidSample, self.read)
        self.rows.pop()
        self.values[12] = replace(self.values[12], born=11)
        self.assertRaises(InvalidSample, self.read)

    def test_pid_reuse_and_changes_in_flight_invalidate_sample(self):
        first = self.read()
        self.values[10] = replace(self.values[10], born=11)
        self.assertRaises(InvalidSample, self.read, first)
        snapshots = iter([self.rows, self.rows[1:]])
        self.assertRaises(InvalidSample, capture, 10, self.exe, lambda: next(snapshots), self.values.__getitem__)

    def test_no_webview_and_unreadable_process_are_not_zero(self):
        self.assertRaises(InvalidSample, capture, 10, self.exe, lambda: self.rows[2:], self.values.__getitem__)
        def denied(_):
            raise PermissionError()
        self.assertRaises(InvalidSample, capture, 10, self.exe, lambda: self.rows, denied)

    def test_nearest_rank_p95(self):
        self.assertEqual(statistics_for(list(range(30, 0, -1))), {"median": 15.5, "p95": 29, "max": 30})


if __name__ == "__main__":
    unittest.main()
