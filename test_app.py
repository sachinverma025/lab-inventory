import tempfile
import unittest
from pathlib import Path

import db
import excel_io
import seed_data


class LabInventoryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp.name) / "test.db"
        self.conn = db.get_conn(self.db_path)
        db.init_db(self.conn)
        seed_data.seed_if_empty(self.conn)

        # Synthetic dummy items & BOM for testing (no real inventory data)
        db.create_item(
            self.conn,
            {
                "item_code": "CON-GEN-001",
                "item_name": "Demo Connector A",
                "category_code": "CON",
                "unit": "PCS",
                "opening_stock": 0,
                "min_stock": 5,
            },
        )
        db.create_item(
            self.conn,
            {
                "item_code": "CON-GEN-002",
                "item_name": "Demo Connector B",
                "category_code": "CON",
                "unit": "PCS",
                "opening_stock": 3,
                "min_stock": 5,
            },
        )
        db.create_item(
            self.conn,
            {
                "item_code": "ELC-GEN-001",
                "item_name": "Demo Indicator LED",
                "category_code": "ELC",
                "unit": "PCS",
                "opening_stock": 20,
                "min_stock": 5,
            },
        )
        db.create_item(
            self.conn,
            {
                "item_code": "MEC-GEN-001",
                "item_name": "Demo Enclosure",
                "category_code": "MEC",
                "unit": "PCS",
                "opening_stock": 10,
                "min_stock": 2,
            },
        )
        db.create_bom(self.conn, "DEMO-A", "Demo Assembly A")
        db.set_bom_item(self.conn, "DEMO-A", "CON-GEN-001", 2)
        db.set_bom_item(self.conn, "DEMO-A", "ELC-GEN-001", 4)
        db.set_bom_item(self.conn, "DEMO-A", "MEC-GEN-001", 1)

        db.add_transaction(
            self.conn,
            {"tx_type": "IN", "item_code": "ELC-GEN-001", "quantity": 5, "entered_by": "ADMIN"},
        )
        db.add_transaction(
            self.conn,
            {"tx_type": "OUT", "item_code": "MEC-GEN-001", "quantity": 2, "entered_by": "ADMIN"},
        )

    def tearDown(self):
        self.conn.close()
        self.tmp.cleanup()

    def test_clean_seed_and_dashboard_counts(self):
        # Fresh seed_if_empty starts with 0 real items/transactions
        fresh_path = Path(self.tmp.name) / "fresh.db"
        fresh_conn = db.get_conn(fresh_path)
        db.init_db(fresh_conn)
        seed_data.seed_if_empty(fresh_conn)
        self.assertEqual(len(db.get_inventory_rows(fresh_conn)), 0)
        fresh_conn.close()

        dash = db.get_dashboard_summary(self.conn)
        self.assertEqual(dash["registered_items"], 4)
        self.assertEqual(dash["low_stock_items"], 1)
        self.assertEqual(dash["out_of_stock_items"], 1)
        self.assertEqual(dash["total_in_tx"], 1)
        self.assertEqual(dash["total_out_tx"], 1)

        bom_map = {c["crpa"]: c for c in dash["crpa_status"]}
        self.assertEqual(bom_map["DEMO-A"]["bom_items"], 3)

    def test_coding_rules_and_item_creation(self):
        coding = db.get_coding_system(self.conn)
        gen = next(p for p in coding["prefixes"] if p["prefix"] == "CON-GEN")
        self.assertEqual(gen["next_code"], "CON-GEN-003")

        created = db.create_item(
            self.conn,
            {
                "item_code": "CON-GEN-003",
                "item_name": "Demo Connector C",
                "category_code": "CON",
                "unit": "PCS",
                "opening_stock": 10,
                "min_stock": 4,
            },
        )
        self.assertEqual(created["current_stock"], 10)
        coding2 = db.get_coding_system(self.conn)
        gen2 = next(p for p in coding2["prefixes"] if p["prefix"] == "CON-GEN")
        self.assertEqual(gen2["next_code"], "CON-GEN-004")

        # Retiring item must NOT allow code reuse
        db.deactivate_item(self.conn, "CON-GEN-003")
        with self.assertRaises(ValueError):
            db.create_item(
                self.conn,
                {"item_code": "CON-GEN-003", "item_name": "Duplicate attempt", "category_code": "CON"},
            )

    def test_plan_shortages_and_1click_build(self):
        db.set_bom_plan(self.conn, "DEMO-A", 2)
        shortages = db.get_shortage_list(self.conn)
        self.assertGreater(len(shortages), 0)

        before_out = db.get_dashboard_summary(self.conn)["total_out_tx"]
        res = db.execute_crpa_build(self.conn, "DEMO-A", 1, "ADMIN", "Test batch", allow_negative=True)
        self.assertEqual(res["transactions_created"], 3)
        after_out = db.get_dashboard_summary(self.conn)["total_out_tx"]
        self.assertEqual(after_out, before_out + 3)

    def test_po_lifecycle_and_xlsx_roundtrip(self):
        self.conn.execute(
            "INSERT INTO vendors (vendor_id, name, created_at) VALUES ('VND-001', 'Demo Supplier', '2026-11-30')"
        )
        self.conn.commit()
        po = db.create_purchase_order(
            self.conn,
            {
                "vendor_id": "VND-001",
                "created_by": "ADMIN",
                "items": [{"item_code": "CON-GEN-001", "qty_ordered": 25, "unit_price": 120}],
            },
        )
        rcv = db.receive_purchase_order(self.conn, po["po_id"], "ADMIN")
        self.assertEqual(rcv["status"], "RECEIVED")
        inv = {x["item_code"]: x for x in db.get_inventory_rows(self.conn)}
        self.assertEqual(inv["CON-GEN-001"]["current_stock"], 25)
        self.assertEqual(inv["CON-GEN-001"]["unit_price"], 120)

        xlsx_path = Path(self.tmp.name) / "export.xlsx"
        excel_io.export_full_xlsx(self.conn, xlsx_path)
        self.assertTrue(xlsx_path.exists())
        sheets = excel_io.read_xlsx_sheets(xlsx_path)
        self.assertIn("Inventory", sheets)
        self.assertIn("BOM - DEMO-A", sheets)
        self.assertIn("Transactions", sheets)
        self.assertEqual(len(sheets["Inventory"]), 5)  # 1 header + 4 items

    def test_dynamic_bom_creation_clone_and_build(self):
        before_bom_count = len(db.list_boms(self.conn))
        demo_b = db.create_bom(self.conn, "DEMO-B", "Cloned Demo BOM", clone_from="DEMO-A")
        self.assertEqual(demo_b["total_bom_items"], 3)

        db.set_bom_item(self.conn, "DEMO-B", "CON-GEN-002", 2)
        demo_b = db.get_bom_for_crpa(self.conn, "DEMO-B")
        self.assertEqual(demo_b["total_bom_items"], 4)

        db.set_bom_plan(self.conn, "DEMO-B", 2)
        inv = {x["item_code"]: x for x in db.get_inventory_rows(self.conn)}
        self.assertIn("DEMO-B", inv["CON-GEN-002"]["used_in"])
        self.assertGreater(len(db.get_shortage_list(self.conn)), 0)

        build_res = db.execute_crpa_build(self.conn, "DEMO-B", 1, "ADMIN", "Demo Proto", allow_negative=True)
        self.assertEqual(build_res["transactions_created"], 4)

        xlsx_path = Path(self.tmp.name) / "export_dynamic.xlsx"
        excel_io.export_full_xlsx(self.conn, xlsx_path)
        sheets = excel_io.read_xlsx_sheets(xlsx_path)
        self.assertIn("BOM - DEMO-B", sheets)

        db.delete_bom(self.conn, "DEMO-B")
        self.assertEqual(len(db.list_boms(self.conn)), before_bom_count)
        self.assertEqual(len(db.get_inventory_rows(self.conn)), 4)

    def test_edit_category_prefix_and_undo_build(self):
        db.update_category(self.conn, "CON", "CON", "RF Connectors")
        inv = {x["item_code"]: x for x in db.get_inventory_rows(self.conn)}
        self.assertEqual(inv["CON-GEN-001"]["category_name"], "RF Connectors")

        db.update_category(self.conn, "CON", "CNT", "RF Connectors")
        inv2 = {x["item_code"]: x for x in db.get_inventory_rows(self.conn)}
        self.assertNotIn("CON-GEN-001", inv2)
        self.assertIn("CNT-GEN-001", inv2)
        self.assertEqual(inv2["CNT-GEN-001"]["category_code"], "CNT")
        self.assertEqual(inv2["CNT-GEN-001"]["category_name"], "RF Connectors")

        db.update_prefix(self.conn, "CNT-GEN", "ELC-TST", "Moved Prefix")
        inv3 = {x["item_code"]: x for x in db.get_inventory_rows(self.conn)}
        self.assertIn("ELC-TST-001", inv3)
        self.assertEqual(inv3["ELC-TST-001"]["category_code"], "ELC")

        updated = db.update_item(self.conn, "ELC-TST-001", {"category_code": "CNT"})
        self.assertEqual(updated["category_code"], "CNT")

        before_out = db.get_dashboard_summary(self.conn)["total_out_tx"]
        before_stock = {x["item_code"]: x["current_stock"] for x in db.get_inventory_rows(self.conn)}
        build_res = db.execute_crpa_build(self.conn, "DEMO-A", 1, "ADMIN", "Accidental build", allow_negative=True)
        self.assertEqual(db.get_dashboard_summary(self.conn)["total_out_tx"], before_out + 3)

        undo_res = db.delete_build_log(self.conn, build_res["build_log_id"])
        self.assertEqual(undo_res["transactions_deleted"], 3)
        self.assertEqual(db.get_dashboard_summary(self.conn)["total_out_tx"], before_out)
        after_stock = {x["item_code"]: x["current_stock"] for x in db.get_inventory_rows(self.conn)}
        self.assertEqual(after_stock, before_stock)

    def test_item_photo_save_rename_and_delete(self):
        photos_dir = Path(self.tmp.name) / "photos"
        fake_png = b"\x89PNG\r\n\x1a\nfakeimagedata"

        updated = db.save_item_photo(self.conn, "CON-GEN-001", fake_png, ".png", photos_dir=photos_dir)
        first_file = updated["photo_path"]
        self.assertTrue(first_file.endswith(".png"))
        self.assertEqual(updated["photo_url"], f"/photos/{first_file}")
        self.assertTrue((photos_dir / first_file).exists())

        db.update_prefix(self.conn, "CON-GEN", "CON-RFX", "Renamed Prefix")
        inv = {x["item_code"]: x for x in db.get_inventory_rows(self.conn)}
        self.assertEqual(inv["CON-RFX-001"]["photo_path"], first_file)

        fake_jpg = b"\xff\xd8\xff\xe0fakejpg"
        updated2 = db.save_item_photo(self.conn, "CON-RFX-001", fake_jpg, ".jpg", photos_dir=photos_dir)
        second_file = updated2["photo_path"]
        self.assertNotEqual(first_file, second_file)
        self.assertFalse((photos_dir / first_file).exists())
        self.assertTrue((photos_dir / second_file).exists())

        cleared = db.delete_item_photo(self.conn, "CON-RFX-001", photos_dir=photos_dir)
        self.assertEqual(cleared["photo_path"], "")
        self.assertEqual(cleared["photo_url"], "")
        self.assertFalse((photos_dir / second_file).exists())

    def test_delete_category_and_prefix(self):
        with self.assertRaises(ValueError):
            db.delete_category(self.conn, "CON")
        with self.assertRaises(ValueError):
            db.delete_prefix(self.conn, "CON-GEN")

        db.add_category(self.conn, "TMP", "Temporary Cat")
        db.add_prefix(self.conn, "TMP-ONE", "Temporary Prefix")
        db.delete_prefix(self.conn, "TMP-ONE")
        coding = db.get_coding_system(self.conn)
        self.assertFalse(any(p["prefix"] == "TMP-ONE" for p in coding["prefixes"]))

        db.add_prefix(self.conn, "TMP-TWO", "Another Temp Prefix")
        res = db.delete_category(self.conn, "TMP")
        self.assertEqual(res["deleted"], "TMP")
        self.assertEqual(res["prefixes_deleted"], 1)
        coding2 = db.get_coding_system(self.conn)
        self.assertFalse(any(c["code"] == "TMP" for c in coding2["categories"]))
        self.assertFalse(any(p["prefix"] == "TMP-TWO" for p in coding2["prefixes"]))

    def test_backup_restore_and_delete(self):
        bdir = Path(self.tmp.name) / "backups"
        backup_path = db.create_backup("manual", conn=self.conn, backup_dir=bdir)
        self.assertTrue(backup_path.exists())

        db.create_item(
            self.conn,
            {"item_code": "CON-GEN-003", "item_name": "After Backup Item", "category_code": "CON"},
        )
        self.assertEqual(len(db.get_inventory_rows(self.conn)), 5)

        res = db.restore_backup(self.conn, backup_path.name, backup_dir=bdir)
        self.assertEqual(res["restored"], backup_path.name)
        self.assertTrue((bdir / res["safety_backup"]).exists())
        self.assertEqual(len(db.get_inventory_rows(self.conn)), 4)

        with self.assertRaises(ValueError):
            db.delete_backup("../lab_inventory.db", backup_dir=bdir)

        del_res = db.delete_backup(backup_path.name, backup_dir=bdir)
        self.assertEqual(del_res["deleted"], backup_path.name)
        self.assertFalse(backup_path.exists())

    def test_transaction_date_dmy_and_xlsx_roundtrip(self):
        self.assertEqual(db.format_date_dmy("2026-12-02"), "02-12-26")
        self.assertEqual(db.normalize_date_iso("02-12-26"), "2026-12-02")

        tx = db.add_transaction(
            self.conn,
            {"tx_type": "IN", "item_code": "CON-GEN-001", "quantity": 5, "tx_date": "02-12-26", "purpose": "DMY Test"},
        )
        self.assertEqual(tx["tx_date"], "2026-12-02")

        xlsx_path = Path(self.tmp.name) / "tx_dmy.xlsx"
        excel_io.export_full_xlsx(self.conn, xlsx_path)
        sheets = excel_io.read_xlsx_sheets(xlsx_path)
        tx_dates = [r[0] for r in sheets["Transactions"][1:]]
        self.assertIn("02-12-26", tx_dates)


if __name__ == "__main__":
    unittest.main(verbosity=2)
