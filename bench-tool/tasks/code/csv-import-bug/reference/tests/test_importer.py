"""Tests for CSV importer."""

import unittest
import tempfile
import os

from csv_import.importer import CSVImporter, ImportError


class TestCSVImporter(unittest.TestCase):
    def test_import_basic_csv(self):
        """Import a simple CSV file."""
        with tempfile.NamedTemporaryFile(mode="w", suffix=".csv", delete=False) as f:
            f.write("email,name,age\n")
            f.write("test@example.com,Test User,30\n")
            f.flush()

            try:
                importer = CSVImporter(f.name)
                records = list(importer.parse())
                self.assertEqual(len(records), 1)
                self.assertEqual(records[0]["email"], "test@example.com")
                self.assertEqual(records[0]["name"], "Test User")
                self.assertEqual(records[0]["age"], "30")
            finally:
                os.unlink(f.name)

    def test_import_missing_file(self):
        """Error on missing file."""
        importer = CSVImporter("/nonexistent/path.csv")
        with self.assertRaises(ImportError):
            list(importer.parse())

    def test_import_empty_file(self):
        """Empty file yields no records."""
        with tempfile.NamedTemporaryFile(mode="w", suffix=".csv", delete=False) as f:
            f.write("")
            f.flush()

            try:
                importer = CSVImporter(f.name)
                records = list(importer.parse())
                self.assertEqual(len(records), 0)
            finally:
                os.unlink(f.name)

    def test_import_header_only(self):
        """File with header only yields no records."""
        with tempfile.NamedTemporaryFile(mode="w", suffix=".csv", delete=False) as f:
            f.write("email,name\n")
            f.flush()

            try:
                importer = CSVImporter(f.name)
                records = list(importer.parse())
                self.assertEqual(len(records), 0)
            finally:
                os.unlink(f.name)

    def test_quoted_field_with_comma(self):
        """Fields with commas inside quotes should not be split."""
        with tempfile.NamedTemporaryFile(mode="w", suffix=".csv", delete=False) as f:
            f.write('email,name,department\n')
            f.write('user@example.com,"Smith, John",Engineering\n')
            f.flush()

            try:
                importer = CSVImporter(f.name)
                records = list(importer.parse())
                self.assertEqual(len(records), 1)
                self.assertEqual(records[0]["name"], "Smith, John")
            finally:
                os.unlink(f.name)

    def test_bom_handling(self):
        """UTF-8 BOM should be stripped from first column name."""
        with tempfile.NamedTemporaryFile(mode="wb", suffix=".csv", delete=False) as f:
            # UTF-8 BOM + content
            f.write(b'\xef\xbb\xbfemail,name,department\n')
            f.write(b'user@example.com,Test User,Engineering\n')
            f.flush()

            try:
                importer = CSVImporter(f.name)
                records = list(importer.parse())
                self.assertEqual(len(records), 1)
                self.assertIn("email", records[0])
                self.assertNotIn("\ufeffemail", records[0])
            finally:
                os.unlink(f.name)


if __name__ == "__main__":
    unittest.main()
