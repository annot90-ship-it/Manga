#!/usr/bin/env python3
"""Shared-encoder multi-task baseline. Requires torch, numpy and Pillow."""
import argparse,json,random
from pathlib import Path
import numpy as np
from PIL import Image,ImageDraw
import torch
from torch import nn
from torch.utils.data import Dataset,DataLoader
try:
 from evaluation_metrics import binary_mask_iou,character_error_counts,greedy_ctc_decode
except ModuleNotFoundError:
 from training.evaluation_metrics import binary_mask_iou,character_error_counts,greedy_ctc_decode

KINDS=["speech_bubble","spiky_bubble","narrator_panel","system_panel","free_text","text_glyphs","face","ignore_region","unknown"]
CHARS=list(" абвгдеёжзийклмнопрстуфхцчшщъыьэюя0123456789.,!?…:;—-()«»")
CHAR={c:i+1 for i,c in enumerate(CHARS)}
def validate_ctc_lengths(lengths, sequence_length, sample_ids=None, targets=None):
 offset=0;invalid=[]
 for i,length in enumerate(lengths):
  length=int(length);required=length
  if targets is not None:
   target=targets[offset:offset+length]
   required+=sum(int(target[j])==int(target[j-1]) for j in range(1,length))
  if required>int(sequence_length):invalid.append(i)
  offset+=length
 if invalid:
  labels=[sample_ids[i] if sample_ids and i<len(sample_ids) else str(i) for i in invalid]
  raise ValueError(f"CTC target requires more than {sequence_length} steps (including repeated-label blanks): {labels}")
def encode_transcript(text,sample_id):
 normalized=text.lower()
 unsupported=sorted(set(c for c in normalized if c not in CHAR))
 if unsupported: raise ValueError(f"Unsupported CTC characters in {sample_id}: {unsupported}")
 return [CHAR[c] for c in normalized]
def fit_without_distortion(image, size, resample):
 w,h=image.size
 scale=min(size/max(1,w),size/max(1,h))
 nw=max(1,round(w*scale));nh=max(1,round(h*scale))
 resized=image.resize((nw,nh),resample=resample)
 canvas=Image.new(image.mode,(size,size),0)
 canvas.paste(resized,((size-nw)//2,(size-nh)//2))
 return canvas
def load_rows(manifest,root):
 rows=[]
 for line in Path(manifest).read_text(encoding="utf-8").splitlines():
  if not line.strip() or line.lstrip().startswith("#"): continue
  r=json.loads(line)
  if r.get("transcript",{}).get("status")!="confirmed" or not r.get("source",{}).get("confirmed_by_user") or r.get("source",{}).get("kind")=="teacher_proposal": continue
  if r.get("transcript",{}).get("text","").strip() or r.get("region",{}).get("kind") in {"face","ignore_region"}:
   r["_path"]=(Path(root)/r["image"]).resolve()
   if not r["_path"].is_file(): raise FileNotFoundError(r["_path"])
   rows.append(r)
 return rows
def split(rows,seed):
 groups=sorted({r["split_group"] for r in rows})
 if len(groups)<3: raise ValueError("Need at least 3 independent split_group values to prevent chapter/page leakage.")
 random.Random(seed).shuffle(groups); n=len(groups); a=max(1,int(n*.8)); b=max(1,int(n*.1))
 if a+b>=n: a=n-2;b=1
 labels={g:("train" if i<a else "validation" if i<a+b else "test") for i,g in enumerate(groups)}
 return {s:[r for r in rows if labels[r["split_group"]]==s] for s in ("train","validation","test")}
def build_label_maps(rows):
 sp=sorted({r["speaker"]["id"] for r in rows if r.get("speaker") and r["speaker"].get("status")=="confirmed" and r["speaker"].get("id")})
 pe=sorted({r["person"]["id"] for r in rows if r.get("person") and r["person"].get("status")=="confirmed" and r["person"].get("id")})
 return sp,pe
class Samples(Dataset):
 def __init__(self,rows,size,sp,pe): self.rows=rows;self.size=size;self.sp=sp;self.pe=pe
 def __len__(self): return len(self.rows)
 def __getitem__(self,i):
  r=self.rows[i]; im=Image.open(r["_path"]).convert("RGB"); w,h=im.size; pts=r["region"]["polygon"]
  xs=[p[0]*w for p in pts];ys=[p[1]*h for p in pts];x0=max(0,int(min(xs)));y0=max(0,int(min(ys)));x1=min(w,int(max(xs))+1);y1=min(h,int(max(ys))+1)
  if x1<=x0 or y1<=y0: raise ValueError("Degenerate polygon: "+r["sample_id"])
  crop=im.crop((x0,y0,x1,y1))
  crop=fit_without_distortion(crop,self.size,Image.Resampling.LANCZOS)
  arr=np.asarray(crop,dtype=np.float32).transpose(2,0,1)/255
  mask=Image.new("L",(w,h),0);ImageDraw.Draw(mask).polygon(list(zip(xs,ys)),fill=255)
  mask=fit_without_distortion(mask.crop((x0,y0,x1,y1)),self.size,Image.Resampling.NEAREST)
  text=encode_transcript(r["transcript"]["text"],r["sample_id"])
  s=r.get("speaker") or {};p=r.get("person") or {}
  sid=self.sp.get(s.get("id"),-1) if s.get("status")=="confirmed" else -1
  pid=self.pe.get(p.get("id"),-1) if p.get("status")=="confirmed" else -1
  return torch.tensor(arr),torch.tensor(np.asarray(mask,dtype=np.float32)[None]/255),torch.tensor(KINDS.index(r["region"]["kind"])),torch.tensor(text,dtype=torch.long),torch.tensor(sid),torch.tensor(pid),r["sample_id"]
def collate(batch):
 x,m,k,t,s,p,ids=zip(*batch);lens=torch.tensor([len(v) for v in t]);return torch.stack(x),torch.stack(m),torch.stack(k),torch.cat(t),lens,torch.stack(s),torch.stack(p),list(ids)
class MangaNet(nn.Module):
 def __init__(self,ns,npers):
  super().__init__()
  self.encoder=nn.Sequential(nn.Conv2d(3,24,3,2,1),nn.BatchNorm2d(24),nn.ReLU(),nn.Conv2d(24,48,3,2,1),nn.BatchNorm2d(48),nn.ReLU(),nn.Conv2d(48,96,3,2,1),nn.BatchNorm2d(96),nn.ReLU(),nn.Conv2d(96,128,3,2,1),nn.BatchNorm2d(128),nn.ReLU())
  self.mask=nn.Conv2d(128,1,1);self.kind=nn.Linear(128,len(KINDS));self.text=nn.Linear(128,len(CHARS)+1)
  self.speaker=nn.Linear(128,max(1,ns));self.person=nn.Linear(128,max(1,npers))
 def forward(self,x):
  f=self.encoder(x); pooled=f.mean((2,3));seq=f.mean(2).permute(2,0,1)
  return {"mask":nn.functional.interpolate(self.mask(f),size=x.shape[-2:],mode="bilinear",align_corners=False),"kind":self.kind(pooled),"text":self.text(seq),"speaker":self.speaker(pooled),"person":self.person(pooled)}
def main():
 a=argparse.ArgumentParser();a.add_argument("--manifest",required=True);a.add_argument("--root",default=".");a.add_argument("--output",default="training/output");a.add_argument("--epochs",type=int,default=30);a.add_argument("--batch-size",type=int,default=4);a.add_argument("--size",type=int,default=256);a.add_argument("--seed",type=int,default=42);args=a.parse_args()
 random.seed(args.seed);np.random.seed(args.seed);torch.manual_seed(args.seed)
 rows=load_rows(args.manifest,args.root)
 if len(rows)<3: raise SystemExit("Need at least 3 confirmed labeled regions.")
 parts=split(rows,args.seed);sp,pe=build_label_maps(parts["train"])
 sm={v:i for i,v in enumerate(sp)};pm={v:i for i,v in enumerate(pe)};device="cuda" if torch.cuda.is_available() else "cpu"
 loaders={k:DataLoader(Samples(v,args.size,sm,pm),batch_size=args.batch_size,shuffle=k=="train",num_workers=0,collate_fn=collate) for k,v in parts.items()}
 model=MangaNet(len(sp),len(pe)).to(device);opt=torch.optim.AdamW(model.parameters(),lr=2e-4);ctc=nn.CTCLoss(blank=0,zero_infinity=True);ce=nn.CrossEntropyLoss();bce=nn.BCEWithLogitsLoss()
 out=Path(args.output);out.mkdir(parents=True,exist_ok=True);best=float("inf");history=[]
 for epoch in range(1,args.epochs+1):
  for phase in ("train","validation"):
   model.train(phase=="train");total=0;count=0
   for x,mask,kind,text,lens,speaker,person,sample_ids in loaders[phase]:
    x=x.to(device);mask=mask.to(device);kind=kind.to(device);text=text.to(device);speaker=speaker.to(device);person=person.to(device)
    with torch.set_grad_enabled(phase=="train"):
     y=model(x);loss=bce(y["mask"],mask)+ce(y["kind"],kind)
     lp=y["text"].log_softmax(2);validate_ctc_lengths(lens.tolist(),lp.size(0),sample_ids,text.tolist());il=torch.full((x.size(0),),lp.size(0),dtype=torch.long)
     loss=loss+ctc(lp,text,il,lens)
     vs=speaker>=0;vp=person>=0
     if vs.any():loss=loss+ce(y["speaker"][vs],speaker[vs])
     if vp.any():loss=loss+ce(y["person"][vp],person[vp])
     if phase=="train":opt.zero_grad();loss.backward();opt.step()
    total+=loss.item()*x.size(0);count+=x.size(0)
   avg=total/max(1,count);print("epoch",epoch,phase,"loss",round(avg,5))
   if phase=="validation":
    history.append({"epoch":epoch,"validation_loss":avg})
    if avg<best:
     best=avg;torch.save({"state_dict":model.state_dict(),"kind_labels":KINDS,"alphabet":CHARS,"speaker_ids":sp,"person_ids":pe,"image_size":args.size,"seed":args.seed,"epoch":epoch,"validation_loss":best,"architecture":"MangaNet-shared-v1"},out/"manga-ai-checkpoint.pt")
 model.load_state_dict(torch.load(out/"manga-ai-checkpoint.pt",map_location=device,weights_only=False)["state_dict"]);model.eval()
 test_total=0;test_count=0;cer_errors_total=0;cer_characters_total=0;cer_count=0;mask_iou_total=0;kind_correct=0;kind_count=0;speaker_correct=0;speaker_count=0;person_correct=0;person_count=0
 with torch.no_grad():
  for x,mask,kind,text,lens,speaker,person,sample_ids in loaders["test"]:
   x=x.to(device);mask=mask.to(device);kind=kind.to(device);text=text.to(device);speaker=speaker.to(device);person=person.to(device)
   y=model(x);loss=bce(y["mask"],mask)+ce(y["kind"],kind)
   lp=y["text"].log_softmax(2);validate_ctc_lengths(lens.tolist(),lp.size(0),sample_ids,text.tolist());il=torch.full((x.size(0),),lp.size(0),dtype=torch.long)
   loss=loss+ctc(lp,text,il,lens)
   vs=speaker>=0;vp=person>=0
   if vs.any():loss=loss+ce(y["speaker"][vs],speaker[vs])
   if vp.any():loss=loss+ce(y["person"][vp],person[vp])
   test_total+=loss.item()*x.size(0);test_count+=x.size(0)
   mask_iou_total+=sum(binary_mask_iou(torch.sigmoid(y["mask"][i]),mask[i]) for i in range(x.size(0)))
   kind_correct+=int((y["kind"].argmax(1)==kind).sum().item());kind_count+=x.size(0)
   speaker_correct+=int((y["speaker"][vs].argmax(1)==speaker[vs]).sum().item());speaker_count+=int(vs.sum().item())
   person_correct+=int((y["person"][vp].argmax(1)==person[vp]).sum().item());person_count+=int(vp.sum().item())
   offset=0
   for i,length in enumerate(lens.tolist()):
    target="".join(CHARS[int(index)-1] for index in text[offset:offset+length].tolist() if 0<int(index)<=len(CHARS))
    errors,characters=character_error_counts(target,greedy_ctc_decode(y["text"][:,i,:],CHARS));cer_errors_total+=errors;cer_characters_total+=characters;cer_count+=1;offset+=length
 test_loss=test_total/max(1,test_count)
 metrics={"character_error_rate":cer_errors_total/max(1,cer_characters_total),"character_errors":cer_errors_total,"reference_characters":cer_characters_total,"text_samples":cer_count,"region_mask_iou":mask_iou_total/max(1,test_count),"region_kind_accuracy":kind_correct/max(1,kind_count),"region_kind_samples":kind_count,"speaker_accuracy":speaker_correct/max(1,speaker_count) if speaker_count else None,"speaker_samples":speaker_count,"person_accuracy":person_correct/max(1,person_count) if person_count else None,"person_samples":person_count}
 checkpoint=torch.load(out/"manga-ai-checkpoint.pt",map_location=device,weights_only=False);checkpoint["held_out_test_loss"]=test_loss;checkpoint["held_out_test_samples"]=test_count;checkpoint["held_out_metrics"]=metrics;torch.save(checkpoint,out/"manga-ai-checkpoint.pt")
 (out/"training-report.json").write_text(json.dumps({"seed":args.seed,"device":device,"samples":len(rows),"splits":{k:len(v) for k,v in parts.items()},"history":history,"best_validation_loss":best,"held_out_test_loss":test_loss,"held_out_test_samples":test_count,"held_out_metrics":metrics,"test_status":"EVALUATED_WITH_TASK_METRICS"},ensure_ascii=False,indent=2),encoding="utf-8")
 print("Checkpoint saved. Held-out loss, CER, mask IoU and labeled class accuracies evaluated; ONNX export and production quality gates are still required.")
if __name__=="__main__":main()
