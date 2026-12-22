import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT=Path("training/import_human_annotations.py").resolve()

class ImportHumanAnnotationsTests(unittest.TestCase):
    def test_confirmed_and_teacher_rows_keep_separate_status(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);(root/"page.png").write_bytes(b"test")
            payload={
                "images":[{"id":"p1","file_name":"page.png","width":100,"height":200,"split_group":"book/ch1"}],
                "annotations":[
                    {"id":"manual","image_id":"p1","kind":"speech_bubble","polygon":[[0,0],[100,0],[100,100]],
                     "text":"Привет","confirmed_by_user":True,"source_kind":"user_annotation","source_reference":"review-1"},
                    {"id":"teacher","image_id":"p1","kind":"speech_bubble","polygon":[[0,0],[100,0],[100,100]],
                     "text":"Предположение","confirmed_by_user":True,"source_kind":"teacher_proposal","source_reference":"model-1"}
                ]}
            inp=root/"annotations.json";out=root/"manifest.jsonl"
            inp.write_text(json.dumps(payload,ensure_ascii=False),encoding="utf-8")
            run=subprocess.run([sys.executable,str(SCRIPT),"--input",str(inp),"--output",str(out),"--image-root",str(root)],capture_output=True,text=True)
            self.assertEqual(run.returncode,0,run.stderr)
            rows=[json.loads(x) for x in out.read_text(encoding="utf-8").splitlines()]
            self.assertEqual(rows[0]["transcript"]["status"],"confirmed")
            self.assertEqual(rows[1]["transcript"]["status"],"prediction")
            self.assertFalse(rows[1]["source"]["confirmed_by_user"])
            self.assertEqual(rows[0]["region"]["polygon"][1],[1.0,0.0])
    def test_embedded_image_is_written_before_manifest_import(self):
        import base64
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            png=b"\x89PNG\r\n\x1a\n"+b"embedded-test"
            payload={
                "images":[{
                    "id":"embedded-page","file_name":"pages/embedded.png","width":100,"height":200,
                    "split_group":"book/ch1","data_url":"data:image/png;base64,"+base64.b64encode(png).decode("ascii")
                }],
                "annotations":[{
                    "id":"manual-embedded","image_id":"embedded-page","kind":"speech_bubble",
                    "polygon":[[0,0],[50,0],[50,50]],"text":"Проверенная реплика",
                    "confirmed_by_user":True,"source_kind":"user_annotation","source_reference":"ui-pack"
                }]
            }
            inp=root/"annotations.json";out=root/"manifest.jsonl"
            inp.write_text(json.dumps(payload,ensure_ascii=False),encoding="utf-8")
            run=subprocess.run([sys.executable,str(SCRIPT),"--input",str(inp),"--output",str(out),"--image-root",str(root)],capture_output=True,text=True)
            self.assertEqual(run.returncode,0,run.stderr)
            self.assertEqual((root/"pages/embedded.png").read_bytes(),png)
            row=json.loads(out.read_text(encoding="utf-8").splitlines()[0])
            self.assertEqual(row["image"],"pages/embedded.png")
            self.assertEqual(row["transcript"]["status"],"confirmed")

    def test_confirmed_face_region_can_have_empty_transcript(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);(root/"face.png").write_bytes(b"test")
            payload={
                "images":[{"id":"p1","file_name":"face.png","width":100,"height":100,"split_group":"book/ch1"}],
                "annotations":[{
                    "id":"face-1","image_id":"p1","kind":"face","polygon":[[10,10],[40,10],[40,40]],
                    "text":"","confirmed_by_user":True,"source_kind":"user_annotation","source_reference":"face-review"
                }]
            }
            inp=root/"annotations.json";out=root/"manifest.jsonl"
            inp.write_text(json.dumps(payload),encoding="utf-8")
            run=subprocess.run([sys.executable,str(SCRIPT),"--input",str(inp),"--output",str(out),"--image-root",str(root)],capture_output=True,text=True)
            self.assertEqual(run.returncode,0,run.stderr)
            row=json.loads(out.read_text(encoding="utf-8").splitlines()[0])
            self.assertEqual(row["transcript"]["status"],"confirmed")
            self.assertEqual(row["region"]["kind"],"face")

    def test_rejects_path_traversal(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            payload={"images":[{"id":"p1","file_name":"../outside.png","width":10,"height":10,"split_group":"book/ch1"}],"annotations":[]}
            inp=root/"annotations.json";out=root/"manifest.jsonl"
            inp.write_text(json.dumps(payload),encoding="utf-8")
            run=subprocess.run([sys.executable,str(SCRIPT),"--input",str(inp),"--output",str(out),"--image-root",str(root)],capture_output=True,text=True)
            self.assertNotEqual(run.returncode,0)
            self.assertIn("Unsafe image path",run.stderr)

if __name__=="__main__": unittest.main()
