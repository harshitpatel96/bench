"""Hidden tests for CSV importer."""

import unittest
import tempfile
import os

from csv_import.importer import CSVImporter, ImportError


class TestQuotedFields(unittest.TestCase):
    """Test handling of quoted fields with special characters."""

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
                self.assertEqual(records[0]["department"], "Engineering")
            finally:
                os.unlink(f.name)

    def test_multiple_quoted_fields(self):
        """Multiple quoted fields in one row."""
        with tempfile.NamedTemporaryFile(mode="w", suffix=".csv", delete=False) as f:
            f.write('first,last,address\n')
            f.write('"John","Doe, Jr.","123 Main St, Apt 4"\n')
            f.flush()

            try:
                importer = CSVImporter(f.name)
                records = list(importer.parse())
                self.assertEqual(records[0]["first"], "John")
                self.assertEqual(records[0]["last"], "Doe, Jr.")
                self.assertEqual(records[0]["address"], "123 Main St, Apt 4")
            finally:
                os.unlink(f.name)

    def test_quoted_field_with_embedded_quotes(self):
        """Quotes inside quoted fields are escaped as double quotes."""
        with tempfile.NamedTemporaryFile(mode="w", suffix=".csv", delete=False) as f:
            f.write('name,message\n')
            f.write('Alice,"She said ""hello"" to me"\n')
            f.flush()

            try:
                importer = CSVImporter(f.name)
                records = list(importer.parse())
                self.assertEqual(records[0]["name"], "Alice")
                self.assertEqual(records[0]["message"], 'She said "hello" to me')
            finally:
                os.unlink(f.name)


class TestBOMHandling(unittest.TestCase):
    """Test handling of UTF-8 BOM from Excel exports."""

    def test_bom_in_file(self):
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
                # The header should be "email", not "\ufeffemail"
                self.assertIn("email", records[0])
                self.assertNotIn("\ufeffemail", records[0])
                self.assertEqual(records[0]["email"], "user@example.com")
            finally:
                os.unlink(f.name)

    def test_bom_with_quoted_fields(self):
        """BOM handling works with quoted fields."""
        with tempfile.NamedTemporaryFile(mode="wb", suffix=".csv", delete=False) as f:
            # UTF-8 BOM + content with quoted field
            f.write(b'\xef\xbb\xbfemail,name,department\n')
            f.write(b'user@example.com,"Smith, John",Engineering\n')
            f.flush()

            try:
                importer = CSVImporter(f.name)
                records = list(importer.parse())
                self.assertEqual(records[0]["name"], "Smith, John")
                self.assertEqual(records[0]["email"], "user@example.com")
            finally:
                os.unlink(f.name)


class TestEdgeCases(unittest.TestCase):
    """Test various edge cases."""

    def test_empty_field_at_start(self):
        """Empty field at the start of a row."""
        with tempfile.NamedTemporaryFile(mode="w", suffix=".csv", delete=False) as f:
            f.write('email,name,department\n')
            f.write(',John,Engineering\n')  # Empty email
            f.flush()

            try:
                importer = CSVImporter(f.name)
                records = list(importer.parse())
                self.assertEqual(records[0]["email"], "")
                self.assertEqual(records[0]["name"], "John")
            finally:
                os.unlink(f.name)

    def test_empty_field_in_middle(self):
        """Empty field in the middle of a row."""
        with tempfile.NamedTemporaryFile(mode="w", suffix=".csv", delete=False) as f:
            f.write('email,name,department\n')
            f.write('user@example.com,,Engineering\n')  # Empty name
            f.flush()

            try:
                importer = CSVImporter(f.name)
                records = list(importer.parse())
                self.assertEqual(records[0]["name"], "")
            finally:
                os.unlink(f.name)

    def test_no_bom_regular_csv(self):
        """Regular CSV without BOM still works."""
        with tempfile.NamedTemporaryFile(mode="w", suffix=".csv", delete=False) as f:
            f.write('email,name\n')
            f.write('user@example.com,Test User\n')
            f.flush()

            try:
                importer = CSVImporter(f.name)
                records = list(importer.parse())
                self.assertEqual(records[0]["email"], "user@example.com")
                self.assertEqual(records[0]["name"], "Test User")
            finally:
                os.unlink(f.name)

    def test_multiple_rows(self):
        """Multiple data rows."""
        with tempfile.NamedTemporaryFile(mode="w", suffix=".csv", delete=False) as f:
            f.write('email,name\n')
            f.write('a@example.com,Alice\n')
            f.write('b@example.com,Bob\n')
            f.write('c@example.com,Carol\n')
            f.flush()

            try:
                importer = CSVImporter(f.name)
                records = list(importer.parse())
                self.assertEqual(len(records), 3)
                names = [r["name"] for r in records]
                self.assertEqual(names, ["Alice", "Bob", "Carol"])
            finally:
                os.unlink(f.name)


if __name__ == "__main__":
    unittest.main()
