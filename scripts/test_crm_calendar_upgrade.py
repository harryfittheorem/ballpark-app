"""Regression coverage for calendar-only upgrades; no real database or provider."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location(
    'crm_preview', Path(__file__).with_name('crm-preview.py'))
preview = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(preview)


class CalendarUpgradeTests(unittest.TestCase):
    def run_upgrade(self, marker_present):
        calls = []

        def sql(query):
            calls.append(query)
            if "current_setting('data_directory')" in query:
                return str(preview.DATA)
            if query == "SELECT to_regprocedure('public.crm_calendar_snapshot(uuid)') IS NOT NULL;":
                return 't'
            if query.startswith('SELECT '):
                return 't' if marker_present else 'f'
            return ''

        with patch.object(Path, 'exists', return_value=True), \
                patch.object(preview, 'sql', side_effect=sql), \
                patch.object(preview, 'start') as start, \
                patch('builtins.print'):
            preview.upgrade_calendars()
            start.assert_not_called()
        return calls

    def test_missing_schema_applies_only_ordered_calendar_migrations(self):
        calls = self.run_upgrade(False)
        writes = [query for query in calls if not query.startswith('SELECT ')]
        expected = [(preview.ROOT/'supabase/migrations'/name).read_text()
                    for name, _ in preview.CALENDAR_UPGRADES]
        self.assertEqual(writes, expected)
        self.assertEqual(len(writes), 6)

    def test_repeated_upgrade_skips_applied_migrations(self):
        calls = self.run_upgrade(True)
        self.assertTrue(all(query.startswith('SELECT ') for query in calls))

    def test_missing_rehearsal_never_bootstraps_or_connects(self):
        with patch.object(Path, 'exists', return_value=False), \
                patch.object(preview, 'sql') as sql:
            with self.assertRaisesRegex(RuntimeError, 'existing running private'):
                preview.upgrade_calendars()
            sql.assert_not_called()

    def test_wrong_database_directory_rejects_before_schema_writes(self):
        with patch.object(Path, 'exists', return_value=True), \
                patch.object(preview, 'sql', return_value='/not/this/profile') as sql:
            with self.assertRaisesRegex(RuntimeError, 'target does not match'):
                preview.upgrade_calendars()
            self.assertEqual(sql.call_count, 1)


if __name__ == '__main__':
    unittest.main()
