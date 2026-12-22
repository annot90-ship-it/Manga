#!/usr/bin/env python3
"""Import explicit human annotations into Manga AI JSONL.

Input JSON:
{
  "images":[{"id":"p1","file_name":"pages/p1.png","width":1200,"height":1800,"split_group":"book-a/ch-01"}],
  "annotations":[
    {"id":"a1","image_id":"p1","kind":"speech_bubble",
     "polygon":[[10,20],[300,20],[300,180],[10,180]],
     "text":"Пример текста","confirmed_by_user":true,
     "source_kind":"user_annotation","source_reference":"annotation-session-001",
     "speaker":{"kind":"character","id":"person-1","status":"confirmed"},
     "person":{"id":"person-1","status":"confirmed","age_category":"unknown"}}
  ]
}
Coordinates are pixel coordinates in the source image. No predictions are auto-confirmed.
"""
import argparse, json, sys
from pathlib import Path

KINDS={"speech_bubble","spiky_bubble","narrator_panel","system_panel","free_text","face","unknown"}
SOURCE_KINDS={"user_annotation","user_correction","imported_annotation","teacher_proposal"}
def norm_poly(poly,w,h,where):
    if not isinstance(poly,list) or len(poly)<3: raise ValueError(f"{where}: polygon needs at least 3 points")
    out=[]
    for p in poly:
        if not isinstance(p,list) or len(p)!=2: raise ValueError(f"{where}: each point must be [x,y]")
        x,y=p
        if not isinstance(x,(int,float)) or not isinstance(y,(int,float)) or not (0<=x<=w and 0<=y<=h):
            raise ValueError(f"{where}: point outside image bounds")
        out.append([round(x/w,7),round(y/h,7)])
    return out
def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--input",required=True);ap.add_argument("--output",required=True)
    ap.add_argument("--image-root",default=".")
    a=ap.parse_args()
    source=json.loads(Path(a.input).read_text(encoding="utf-8"))
    if not isinstance(source.get("images"),list) or not isinstance(source.get("annotations"),list):
        raise SystemExit("Input must contain images[] and annotations[]")
    root=Path(a.image_root).resolve(); images={}
    for im in source["images"]:
        iid=im.get("id"); name=im.get("file_name"); w=im.get("width"); h=im.get("height"); group=im.get("split_group")
        if not iid or not name or not group or not isinstance(w,int) or not isinstance(h,int) or w<=0 or h<=0:
            raise SystemExit(f"Invalid image entry: {iid}")
        rel=Path(name)
        if rel.is_absolute() or ".." in rel.parts: raise SystemExit(f"Unsafe image path: {name}")
        if not (root/rel).is_file(): raise SystemExit(f"Image does not exist: {root/rel}")
        images[iid]=(im,w,h)
    output=[]
    for ann in source["annotations"]:
        aid=ann.get("id"); iid=ann.get("image_id")
        if iid not in images: raise SystemExit(f"Annotation {aid}: unknown image_id {iid}")
        im,w,h=images[iid]; kind=ann.get("kind","unknown")
        if kind not in KINDS: raise SystemExit(f"Annotation {aid}: unsupported kind {kind}")
        source_kind=ann.get("source_kind","user_annotation")
        if source_kind not in SOURCE_KINDS: raise SystemExit(f"Annotation {aid}: invalid source_kind")
        confirmed=ann.get("confirmed_by_user") is True and source_kind in {"user_annotation","user_correction","imported_annotation"}
        text=ann.get("text","")
        if not isinstance(text,str): raise SystemExit(f"Annotation {aid}: text must be a string")
        status="confirmed" if confirmed and text.strip() else ("prediction" if source_kind=="teacher_proposal" else "needs_review")
        row={"schema_version":"1.0.0","sample_id":str(aid),"page_id":str(iid),
             "image":im["file_name"],"split_group":im["split_group"],
             "region":{"kind":kind,"polygon":norm_poly(ann.get("polygon"),w,h,f"annotation {aid}")},
             "transcript":{"text":text,"status":status,"language":"ru"},
             "speaker":ann.get("speaker"),"person":ann.get("person"),
             "source":{"kind":source_kind,"reference":str(ann.get("source_reference","")),
                       "confirmed_by_user":confirmed}}
        if ann.get("tail_polygon"): row["region"]["tail_polygon"]=norm_poly(ann["tail_polygon"],w,h,f"annotation {aid} tail")
        if ann.get("text_polygon"): row["region"]["text_polygon"]=norm_poly(ann["text_polygon"],w,h,f"annotation {aid} text")
        output.append(row)
    out=Path(a.output);out.parent.mkdir(parents=True,exist_ok=True)
    out.write_text("".join(json.dumps(r,ensure_ascii=False)+"\n" for r in output),encoding="utf-8")
    confirmed=sum(r["transcript"]["status"]=="confirmed" for r in output)
    print(json.dumps({"rows":len(output),"confirmed":confirmed,"needs_review":sum(r["transcript"]["status"]=="needs_review" for r in output),
                      "predictions":sum(r["transcript"]["status"]=="prediction" for r in output),"output":str(out)},ensure_ascii=False,indent=2))
if __name__=="__main__": main()
