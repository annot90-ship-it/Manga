import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
test("validator rejects one page assigned to multiple split groups",()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"manga-ai-"));
 try{
  fs.writeFileSync(path.join(dir,"page.png"),"x");
  const rows=["a","b"].map((id,i)=>({schema_version:"1.0.0",sample_id:id,page_id:"same-page",image:"page.png",split_group:i?"chapter-b":"chapter-a",region:{kind:"speech_bubble",polygon:[[0,0],[1,0],[1,1]]},transcript:{text:"текст",status:"confirmed"},source:{kind:"user_annotation",reference:"test",confirmed_by_user:true}}));
  const file=path.join(dir,"data.jsonl");fs.writeFileSync(file,rows.map(row=>JSON.stringify(row)).join("\n"));
  const run=spawnSync(process.execPath,["scripts/validate-manga-ai-dataset.mjs",file,dir],{encoding:"utf8"});
  assert.equal(run.status,1);assert.match(run.stderr,/page_id appears in multiple split_group/);
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
test("validator refuses to treat unconfirmed predictions as training data",()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"manga-ai-"));
 try{
  fs.writeFileSync(path.join(dir,"page.png"),"x");
  const row={schema_version:"1.0.0",sample_id:"a",page_id:"p",image:"page.png",split_group:"ch1",region:{kind:"speech_bubble",polygon:[[0,0],[1,0],[1,1]]},transcript:{text:"предположение",status:"prediction"},source:{kind:"teacher_proposal",reference:"teacher",confirmed_by_user:false}};
  const file=path.join(dir,"data.jsonl");fs.writeFileSync(file,JSON.stringify(row));
  const run=spawnSync(process.execPath,["scripts/validate-manga-ai-dataset.mjs",file,dir],{encoding:"utf8"});
  assert.equal(run.status,3);assert.match(run.stderr,/NOT TRAINING READY/);
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
