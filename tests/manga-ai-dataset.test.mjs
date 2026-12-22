import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
function runValidator(rows){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"manga-ai-"));
 try{
  fs.writeFileSync(path.join(dir,"page.png"),"x");
  const file=path.join(dir,"data.jsonl");fs.writeFileSync(file,rows.map(row=>JSON.stringify(row)).join("\n"));
  return spawnSync(process.execPath,["scripts/validate-manga-ai-dataset.mjs",file,dir],{encoding:"utf8"});
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
}
function row(id,overrides={}){
 return {schema_version:"1.0.0",sample_id:id,page_id:"page-"+id,image:"page.png",split_group:"chapter-"+id,region:{kind:"speech_bubble",polygon:[[0,0],[1,0],[1,1]]},transcript:{text:"текст",status:"confirmed"},source:{kind:"user_annotation",reference:"test",confirmed_by_user:true},...overrides};
}
test("validator rejects one page assigned to multiple split groups",()=>{
 const rows=[row("a",{page_id:"same-page",split_group:"chapter-a"}),row("b",{page_id:"same-page",split_group:"chapter-b"})];
 const run=runValidator(rows);
 assert.equal(run.status,1);assert.match(run.stderr,/page_id appears in multiple split_group/);
});
test("validator refuses to treat unconfirmed predictions as training data",()=>{
 const run=runValidator([row("a",{transcript:{text:"предположение",status:"prediction"},source:{kind:"teacher_proposal",reference:"teacher",confirmed_by_user:false}})]);
 assert.equal(run.status,3);assert.match(run.stderr,/NOT TRAINING READY/);
});
test("one confirmed chapter is not a trainable dataset",()=>{
 const run=runValidator([row("a",{split_group:"single-chapter"})]);
 assert.equal(run.status,3);
 const report=JSON.parse(run.stdout);
 assert.equal(report.independent_split_groups,1);assert.equal(report.trainable,false);
 assert.match(run.stderr,/at least 3 independent split_group/);
});
test("three independent confirmed groups pass the training readiness gate",()=>{
 const run=runValidator([row("a",{split_group:"chapter-a"}),row("b",{split_group:"chapter-b"}),row("c",{split_group:"chapter-c"})]);
 assert.equal(run.status,0,run.stderr);
 const report=JSON.parse(run.stdout);
 assert.equal(report.independent_split_groups,3);assert.equal(report.trainable_samples,3);assert.equal(report.trainable,true);
});
test("confirmed face-only annotations count as trainable visual samples",()=>{
 const run=runValidator(["chapter-a","chapter-b","chapter-c"].map((group,i)=>row("face-"+i,{split_group:group,region:{kind:"face",polygon:[[0,0],[1,0],[1,1]]},transcript:{text:"",status:"confirmed"}})));
 assert.equal(run.status,0,run.stderr);
 const report=JSON.parse(run.stdout);
 assert.equal(report.confirmed_transcripts,0);assert.equal(report.trainable_samples,3);assert.equal(report.trainable,true);
});

test("confirmed ignore regions count as trainable visual samples without transcript",()=>{
 const run=runValidator(["chapter-a","chapter-b","chapter-c"].map((group,i)=>row("ignore-"+i,{split_group:group,region:{kind:"ignore_region",polygon:[[0,0],[1,0],[1,1]]},transcript:{text:"",status:"confirmed"}})));
 assert.equal(run.status,0,run.stderr);
 assert.equal(JSON.parse(run.stdout).trainable_samples,3);
});

test("validator rejects teacher proposals forged as user-confirmed ground truth",()=>{
 const run=runValidator([row("forged",{source:{kind:"teacher_proposal",reference:"teacher",confirmed_by_user:true}})]);
 assert.equal(run.status,1);
 assert.match(run.stderr,/teacher_proposal cannot be marked as user-confirmed ground truth/);
 assert.equal(JSON.parse(run.stdout).trainable_samples,0);
});
