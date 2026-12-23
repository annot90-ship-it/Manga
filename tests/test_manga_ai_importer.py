import json
import subprocess
import sys
import tempfile
import io
from PIL import Image
import unittest
from pathlib import Path

SCRIPT=Path("training/import_human_annotations.py").resolve()

def png_bytes(size):
    buffer=io.BytesIO()
    Image.new("RGB",size,"white").save(buffer,format="PNG")
    return buffer.getvalue()

def write_png(path,size):
    path.parent.mkdir(parents=True,exist_ok=True)
    Image.new("RGB",size,"white").save(path,format="PNG")

class ImportHumanAnnotationsTests(unittest.TestCase):
    def test_ocr_corrections_backup_is_rejected_with_export_instructions(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            inp=root/"ocr-corrections.json";out=root/"manifest.jsonl"
            inp.write_text(json.dumps({
                "version":2,"textRules":[],"missedBubbles":[],"frameTemplates":[],
                "ignoredRegions":[],"pageSnapshots":{"page-1":{"blocks":[]}}
            }),encoding="utf-8")
            run=subprocess.run([sys.executable,str(SCRIPT),"--input",str(inp),"--output",str(out),"--image-root",str(root)],capture_output=True,text=True)
            self.assertNotEqual(run.returncode,0)
            self.assertIn("Detected ocr-corrections.json",run.stderr)
            self.assertIn("Export dataset",run.stderr)

    def test_confirmed_and_teacher_rows_keep_separate_status(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);write_png(root/"page.png",(100,200))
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
            png=png_bytes((100,200))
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
            root=Path(tmp);write_png(root/"face.png",(100,100))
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

    def test_face_and_ignore_regions_are_confirmed_without_transcript(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);write_png(root/"page.png",(100,100))
            payload={"images":[{"id":"p1","file_name":"page.png","width":100,"height":100,"split_group":"book/ch1"}],"annotations":[
                {"id":"face-1","image_id":"p1","kind":"face","polygon":[[5,5],[40,5],[40,40]],"text":"","confirmed_by_user":True,"source_kind":"user_annotation"},
                {"id":"ignore-1","image_id":"p1","kind":"ignore_region","polygon":[[50,50],[90,50],[90,90]],"text":"","confirmed_by_user":True,"source_kind":"user_annotation"},
                {"id":"glyphs-1","image_id":"p1","kind":"text_glyphs","polygon":[[10,50],[40,50],[40,70]],"text":"Проверка","confirmed_by_user":True,"source_kind":"user_annotation"}]}
            inp=root/"annotations.json";out=root/"manifest.jsonl"
            inp.write_text(json.dumps(payload,ensure_ascii=False),encoding="utf-8")
            run=subprocess.run([sys.executable,str(SCRIPT),"--input",str(inp),"--output",str(out),"--image-root",str(root)],capture_output=True,text=True)
            self.assertEqual(run.returncode,0,run.stderr)
            rows=[json.loads(x) for x in out.read_text(encoding="utf-8").splitlines()]
            self.assertEqual([row["transcript"]["status"] for row in rows],["confirmed","confirmed","confirmed"])
            self.assertEqual([row["region"]["kind"] for row in rows],["face","ignore_region","text_glyphs"])

    def test_annotation_pack_runs_through_dataset_validator(self):
        import base64
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            png=png_bytes((100,100))
            images=[];annotations=[]
            for index in range(3):
                page_id=f"page-{index+1}"
                images.append({
                    "id":page_id,"file_name":f"pages/{page_id}.png","width":100,"height":100,
                    "split_group":f"book/chapter-{index+1}",
                    "data_url":"data:image/png;base64,"+base64.b64encode(png).decode("ascii")
                })
                annotations.append({
                    "id":f"region-{index+1}","image_id":page_id,"kind":"speech_bubble",
                    "polygon":[[5,5],[50,5],[50,50]],"text":"Подтверждённый текст",
                    "confirmed_by_user":True,"source_kind":"user_annotation","source_reference":"ui-pack-test"
                })
            inp=root/"annotation-pack.json";out=root/"manifest.jsonl"
            inp.write_text(json.dumps({"images":images,"annotations":annotations},ensure_ascii=False),encoding="utf-8")
            imported=subprocess.run([sys.executable,str(SCRIPT),"--input",str(inp),"--output",str(out),"--image-root",str(root)],capture_output=True,text=True)
            self.assertEqual(imported.returncode,0,imported.stderr)
            validated=subprocess.run(["node","scripts/validate-manga-ai-dataset.mjs",str(out),str(root)],capture_output=True,text=True,cwd=Path.cwd())
            self.assertEqual(validated.returncode,0,validated.stderr+validated.stdout)

    def test_rejects_declared_dimensions_that_do_not_match_image(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);write_png(root/"page.png",(100,200))
            payload={"images":[{"id":"p1","file_name":"page.png","width":200,"height":100,"split_group":"book/ch1"}],"annotations":[]}
            inp=root/"annotations.json";out=root/"manifest.jsonl"
            inp.write_text(json.dumps(payload),encoding="utf-8")
            run=subprocess.run([sys.executable,str(SCRIPT),"--input",str(inp),"--output",str(out),"--image-root",str(root)],capture_output=True,text=True)
            self.assertNotEqual(run.returncode,0)
            self.assertIn("do not match annotation pack",run.stderr)

    def test_rejects_corrupt_image_even_when_file_exists(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);(root/"page.png").write_bytes(b"not-an-image")
            payload={"images":[{"id":"p1","file_name":"page.png","width":100,"height":100,"split_group":"book/ch1"}],"annotations":[]}
            inp=root/"annotations.json";out=root/"manifest.jsonl"
            inp.write_text(json.dumps(payload),encoding="utf-8")
            run=subprocess.run([sys.executable,str(SCRIPT),"--input",str(inp),"--output",str(out),"--image-root",str(root)],capture_output=True,text=True)
            self.assertNotEqual(run.returncode,0)
            self.assertIn("Image is corrupt or unsupported",run.stderr)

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
