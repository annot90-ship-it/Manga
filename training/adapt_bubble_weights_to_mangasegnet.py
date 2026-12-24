#!/usr/bin/env python3
"""Distill pretrained YOLO11n manga bubble masks into MangaSegNet-v1."""
import argparse, json
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
import torch
from torch import nn
from torch.utils.data import Dataset, DataLoader
from ultralytics import YOLO
try:
    from train_shared_model import MangaSegNet, SEG_CLASSES
except ModuleNotFoundError:
    from training.train_shared_model import MangaSegNet, SEG_CLASSES

TEACHER = "https://huggingface.co/huyvux3005/manga109-segmentation-bubble/resolve/main/best.pt"

class PseudoBubbleDataset(Dataset):
    def __init__(self, paths, masks, size): self.paths, self.masks, self.size = paths, masks, size
    def __len__(self): return len(self.paths)
    def __getitem__(self, i):
        im = Image.open(self.paths[i]).convert("RGB"); mask = self.masks[i]; w,h = im.size
        scale = min(self.size/w, self.size/h); nw,nh = max(1,round(w*scale)),max(1,round(h*scale))
        im=im.resize((nw,nh),Image.Resampling.BILINEAR); mask=mask.resize((nw,nh),Image.Resampling.NEAREST)
        canvas=Image.new("RGB",(self.size,self.size),(128,128,128)); target=Image.new("L",(self.size,self.size),0)
        x,y=(self.size-nw)//2,(self.size-nh)//2; canvas.paste(im,(x,y)); target.paste(mask,(x,y))
        return torch.from_numpy(np.asarray(canvas,dtype=np.float32).transpose(2,0,1)/255), torch.from_numpy(np.asarray(target,dtype=np.int64))

def main():
    p=argparse.ArgumentParser(); p.add_argument("--images",required=True); p.add_argument("--output",default="training/bubble_distill/output")
    p.add_argument("--epochs",type=int,default=30); p.add_argument("--size",type=int,default=256); p.add_argument("--batch-size",type=int,default=4); p.add_argument("--conf",type=float,default=0.25)
    a=p.parse_args()
    if a.size<16 or a.size%16: raise SystemExit("--size must be divisible by 16")
    d,o=Path(a.images),Path(a.output); o.mkdir(parents=True,exist_ok=True)
    paths=sorted([*d.glob("*.jpg"),*d.glob("*.jpeg"),*d.glob("*.png"),*d.glob("*.webp")])
    if len(paths)<3: raise SystemExit("Provide at least 3 page images")
    teacher=YOLO(TEACHER); masks=[]; summary=[]
    for path in paths:
        with Image.open(path) as im: w,h=im.size
        mask=Image.new("L",(w,h),0); draw=ImageDraw.Draw(mask); result=teacher.predict(source=str(path),imgsz=1600,conf=a.conf,retina_masks=True,verbose=False)[0]; count=0
        if result.masks is not None:
            for poly in result.masks.xy:
                pts=[(float(x),float(y)) for x,y in poly]
                if len(pts)>=3: draw.polygon(pts,fill=1); count+=1
        masks.append(mask); summary.append({"image":path.name,"pseudo_bubble_count":count})
    del teacher
    loader=DataLoader(PseudoBubbleDataset(paths,masks,a.size),batch_size=a.batch_size,shuffle=True,num_workers=0)
    device="cuda" if torch.cuda.is_available() else "cpu"; model=MangaSegNet(num_classes=len(SEG_CLASSES)).to(device); opt=torch.optim.AdamW(model.parameters(),lr=5e-4,weight_decay=1e-4)
    weights=torch.ones(len(SEG_CLASSES),device=device); weights[0]=0.25; weights[2:]=0.0; loss_fn=nn.CrossEntropyLoss(weight=weights); history=[]
    for epoch in range(1,a.epochs+1):
        model.train(); total=0.; n=0
        for x,y in loader:
            x,y=x.to(device),y.to(device); opt.zero_grad(); loss=loss_fn(model(x),y); loss.backward(); opt.step(); total+=float(loss.item())*x.size(0); n+=x.size(0)
        avg=total/max(1,n); history.append({"epoch":epoch,"train_loss":avg}); print("epoch",epoch,"loss",round(avg,5))
    torch.save({"state_dict":model.cpu().state_dict(),"class_labels":SEG_CLASSES,"kind_labels":SEG_CLASSES[1:],"image_size":a.size,"architecture":"MangaSegNet-v1","transfer":"YOLO11n manga bubble pseudo-mask distillation","teacher":TEACHER,"trained_classes":["background","speech_bubble"],"epochs":a.epochs,"train_images":len(paths),"note":"Other classes are not trained by this pseudo-label run; validate on held-out manual masks."},o/"manga-ai-seg-checkpoint.pt")
    (o/"pseudo-label-summary.json").write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding="utf-8")
    (o/"training-report.json").write_text(json.dumps({"history":history,"device":device,"images":len(paths),"classes_trained":["background","speech_bubble"]},ensure_ascii=False,indent=2),encoding="utf-8")
    print("Student checkpoint:",o/"manga-ai-seg-checkpoint.pt")
if __name__=="__main__": main()
